import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-skills-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import {
  createSkill,
  deleteSkill,
  getSkill,
  listApplicableSkills,
  listSkills,
  resolveExpertSkillsForRun,
  setSkillEnabled,
  updateSkill,
  type SkillActor,
} from '../../server/skills'
import {
  createExpert,
  getExpertById,
  removeSkillFromExperts,
  updateExpert,
  type ExpertActor,
} from '../../server/experts'
import { composeAgentInstructions } from '../../server/agent/expertRuntime'
import { normalizeAgentRunRecord } from '../../server/agent/runs'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let otherProjectId: string

function makeUser(id: string, username: string, name: string) {
  return {
    id,
    username,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
  }
}

function fakeContext(userId: 'u1' | 'u2' | 'u3'): GraphQLContext {
  const users = {
    u1: makeUser('u1', 'alice', 'Alice'),
    u2: makeUser('u2', 'bob', 'Bob'),
    u3: makeUser('u3', 'carol', 'Carol'),
  }
  const user = users[userId]
  return {
    account: user,
    user,
    agent: null,
    actor: { kind: 'human', name: user.name, modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

function fakeAgentContext(
  scopes: PublicAgent['scopes'] = ['TASKS_READ', 'WORKSPACE_WRITE'],
  readOnly = false,
  allowedProjectIds: string[] = [],
): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-1',
    name: 'Skill Bot',
    modelId: null,
    description: '',
    scopes,
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
    allowedProjectIds,
    readOnly,
  }
  return {
    account: null,
    user: null,
    agent,
    actor: { kind: 'agent', name: 'Skill Bot', modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

async function runGql(
  source: string,
  context: GraphQLContext,
  variables: Record<string, unknown> = {},
) {
  const result = await graphql({ schema, source, contextValue: context, variableValues: variables })
  return result as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

function humanSkillActor(id: string, role: 'owner' | 'admin' | 'member'): SkillActor {
  return {
    userId: id,
    role,
    auditActor: { id, name: id, kind: 'human' },
  }
}

let ownerActor: SkillActor
let adminActor: SkillActor
let memberActor: SkillActor

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-skills-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Skills Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const { writeFileSync } = await import('node:fs')
  const user = (id: string, username: string, name: string) => ({
    ...makeUser(id, username, name),
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({
      users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob'), user('u3', 'carol', 'Carol')],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Skills Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2', 'u3'],
          admins: ['u3'],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectId = (await createProject({ name: 'Project A' })).id
  otherProjectId = (await createProject({ name: 'Project B' })).id
  ownerActor = humanSkillActor('u1', 'owner')
  adminActor = humanSkillActor('u3', 'admin')
  memberActor = humanSkillActor('u2', 'member')
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

function expertActor(id: string, role: 'owner' | 'admin' | 'member'): ExpertActor {
  return {
    userId: id,
    role,
    auditActor: { id, name: id, kind: 'human' },
  }
}

describe('Skill storage and permissions', () => {
  it('creates, validates, updates with optimistic lock, toggles and audits without instructions text', async () => {
    const created = await createSkill(
      {
        name: '  Idea Refine  ',
        description: '  refine ideas  ',
        instructions: '1. Ask questions\n2. Produce one-pager',
      },
      ownerActor,
      workspaceId,
    )
    expect(created).toMatchObject({
      workspaceId,
      projectId: null,
      name: 'Idea Refine',
      description: 'refine ideas',
      instructions: '1. Ask questions\n2. Produce one-pager',
      enabled: true,
      version: 1,
      createdBy: 'u1',
    })
    expect(readFileSync(join(runtime.dataDir, 'skills.json'), 'utf8')).toContain('Idea Refine')

    // Admin 可写；成员只读。
    const projectSkill = await createSkill(
      {
        name: 'Project Skill',
        instructions: 'Only for Project A',
        projectId,
        enabled: true,
      },
      adminActor,
      workspaceId,
    )
    expect(projectSkill.projectId).toBe(projectId)
    await expect(
      createSkill({ name: 'Member Skill', instructions: 'x' }, memberActor, workspaceId),
    ).rejects.toThrow('只有工作区所有者或管理员可以管理 Skills')

    await expect(
      createSkill({ name: 'idea refine', instructions: 'dup' }, ownerActor, workspaceId),
    ).rejects.toThrow('名称已存在')
    await expect(
      createSkill({ name: ' ', instructions: 'x' }, ownerActor, workspaceId),
    ).rejects.toThrow('名称不能为空')
    await expect(
      createSkill({ name: 'No Body', instructions: '  ' }, ownerActor, workspaceId),
    ).rejects.toThrow('指令不能为空')
    await expect(
      createSkill({ name: 'x'.repeat(81), instructions: 'x' }, ownerActor, workspaceId),
    ).rejects.toThrow('不能超过 80')
    await expect(
      createSkill(
        { name: 'Long desc', description: 'x'.repeat(501), instructions: 'x' },
        ownerActor,
        workspaceId,
      ),
    ).rejects.toThrow('描述不能超过 500')
    await expect(
      createSkill({ name: 'Bad Project', instructions: 'x', projectId: 'missing' }, ownerActor, workspaceId),
    ).rejects.toThrow('项目不存在')
    await expect(
      createSkill({ name: 'Bad Enabled', instructions: 'x', enabled: 'yes' as unknown as boolean }, ownerActor, workspaceId),
    ).rejects.toThrow('启用状态必须为布尔值')

    const updated = await updateSkill(
      created.id,
      { name: 'Idea Refine v2', description: 'updated', instructions: 'New body', projectId },
      ownerActor,
      workspaceId,
      { expectedVersion: 1 },
    )
    expect(updated).toMatchObject({
      name: 'Idea Refine v2',
      description: 'updated',
      instructions: 'New body',
      projectId,
      version: 2,
    })
    await expect(
      updateSkill(created.id, { name: 'conflict' }, ownerActor, workspaceId, { expectedVersion: 1 }),
    ).rejects.toThrow('版本冲突')
    await expect(
      updateSkill('missing', { name: 'x' }, ownerActor, workspaceId),
    ).rejects.toThrow('Skill 不存在')
    await expect(
      updateSkill(created.id, { name: 'Project Skill' }, ownerActor, workspaceId),
    ).rejects.toThrow('名称已存在')

    const disabled = await setSkillEnabled(created.id, false, ownerActor, workspaceId, {
      expectedVersion: 2,
    })
    expect(disabled).toMatchObject({ enabled: false, version: 3 })
    const noop = await setSkillEnabled(created.id, false, ownerActor, workspaceId)
    expect(noop.version).toBe(3)
    await expect(
      setSkillEnabled(created.id, true, memberActor, workspaceId),
    ).rejects.toThrow('只有工作区所有者或管理员可以管理 Skills')

    const skills = await listSkills()
    expect(skills.map((skill) => skill.id).sort()).toEqual([created.id, projectSkill.id].sort())
    expect((await listApplicableSkills(projectId)).map((skill) => skill.id)).toContain(projectSkill.id)
    expect((await listApplicableSkills(otherProjectId)).map((skill) => skill.id)).not.toContain(projectSkill.id)

    const audit = await listAuditEvents({ targetId: created.id, limit: 50 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toContain('skill.created')
    expect(actions).toContain('skill.updated')
    expect(actions).toContain('skill.disabled')
    const rawAudit = readFileSync(join(testHome, '.agentworking-plane', 'audit-log.jsonl'), 'utf8')
    expect(rawAudit).not.toContain('Ask questions')
    expect(rawAudit).not.toContain('New body')

    await deleteSkill(created.id, ownerActor, workspaceId)
    expect(await getSkill(created.id)).toBeNull()
    await expect(deleteSkill(created.id, ownerActor, workspaceId)).rejects.toThrow('Skill 不存在')
  })

  it('binds enabled same-workspace skills to experts, resolves runtime order and cleans refs on delete', async () => {
    const workspaceSkill = await createSkill(
      { name: 'Workspace Skill', instructions: 'Workspace body' },
      ownerActor,
      workspaceId,
    )
    const projectSkill = await createSkill(
      { name: 'Project Skill', instructions: 'Project body', projectId },
      ownerActor,
      workspaceId,
    )
    const otherSkill = await createSkill(
      { name: 'Other Project Skill', instructions: 'Other body', projectId: otherProjectId },
      ownerActor,
      workspaceId,
    )
    const disabledSkill = await createSkill(
      { name: 'Disabled Skill', instructions: 'Disabled body', enabled: false },
      ownerActor,
      workspaceId,
    )

    const expert = await createExpert(
      {
        name: 'Skill Expert',
        job: 'Use skills.',
        baseRole: 'coding',
        tools: ['read_file'],
        skillIds: [workspaceSkill.id, projectSkill.id, otherSkill.id],
      },
      expertActor('u1', 'owner'),
      workspaceId,
    )
    expect(expert.skillIds).toEqual([workspaceSkill.id, projectSkill.id, otherSkill.id])

    await expect(
      createExpert(
        {
          name: 'Bad Expert',
          job: 'x',
          baseRole: 'coding',
          skillIds: ['missing'],
        },
        expertActor('u1', 'owner'),
        workspaceId,
      ),
    ).rejects.toThrow('Skill 不存在')
    await expect(
      createExpert(
        {
          name: 'Disabled Expert',
          job: 'x',
          baseRole: 'coding',
          skillIds: [disabledSkill.id],
        },
        expertActor('u1', 'owner'),
        workspaceId,
      ),
    ).rejects.toThrow('已停用')

    // 运行时按项目过滤（工作区级 + 当前项目）并保持绑定的顺序。
    expect((await resolveExpertSkillsForRun(expert, projectId)).map((skill) => skill.id)).toEqual([
      workspaceSkill.id,
      projectSkill.id,
    ])
    expect((await resolveExpertSkillsForRun(expert, otherProjectId)).map((skill) => skill.id)).toEqual([
      workspaceSkill.id,
      otherSkill.id,
    ])
    expect(await resolveExpertSkillsForRun(null, projectId)).toEqual([])

    // 禁用 Skill 后运行时跳过；已有绑定在更新专家其他字段时仍保留。
    await setSkillEnabled(projectSkill.id, false, ownerActor, workspaceId)
    expect((await resolveExpertSkillsForRun(expert, projectId)).map((skill) => skill.id)).toEqual([
      workspaceSkill.id,
    ])
    const renamed = await updateExpert(
      expert.id,
      { name: 'Skill Expert 2' },
      expertActor('u1', 'owner'),
      workspaceId,
    )
    expect(renamed.skillIds).toContain(projectSkill.id)

    // 注入顺序：基础角色 → Skills → guidance → memory。
    const composed = composeAgentInstructions({
      base: 'BASE_ROLE',
      skillsSection: `SKILLS:${workspaceSkill.id}`,
      guidanceSection: 'GUIDANCE',
      memorySection: 'MEMORY',
    })
    expect(composed.indexOf('BASE_ROLE')).toBeLessThan(composed.indexOf('SKILLS:'))
    expect(composed.indexOf('SKILLS:')).toBeLessThan(composed.indexOf('GUIDANCE'))
    expect(composed.indexOf('GUIDANCE')).toBeLessThan(composed.indexOf('MEMORY'))

    // 删除 Skill 清理专家引用并递增专家版本。
    const before = (await getExpertById(expert.id))!
    await removeSkillFromExperts(workspaceSkill.id)
    const after = (await getExpertById(expert.id))!
    expect(after.skillIds).toEqual([projectSkill.id, otherSkill.id])
    expect(after.version).toBe(before.version + 1)

    // 运行记录只保存 skillIds / skillVersions，不保存 instructions 全文。
    const record = normalizeAgentRunRecord({
      runId: 'run-skills',
      taskId: 'task-1',
      workspaceId,
      role: 'coding',
      actorName: 'Skill Expert',
      model: 'opencode-go/deepseek-v4.1-flash',
      status: 'completed',
      startedAt: '2026-12-29T00:00:00.000Z',
      skillIds: [workspaceSkill.id],
      skillVersions: [{ skillId: workspaceSkill.id, name: workspaceSkill.name, version: workspaceSkill.version }],
    })
    expect(record?.skillIds).toEqual([workspaceSkill.id])
    expect(record?.skillVersions).toEqual([
      { skillId: workspaceSkill.id, name: workspaceSkill.name, version: workspaceSkill.version },
    ])
    expect(JSON.stringify(record)).not.toContain('Workspace body')
    const legacy = normalizeAgentRunRecord({
      runId: 'run-legacy',
      taskId: 'task-1',
      workspaceId,
      role: 'coding',
      actorName: 'coding-agent',
      model: 'm',
      status: 'completed',
      startedAt: '2026-12-29T00:00:00.000Z',
    })
    expect(legacy?.skillIds).toEqual([])
    expect(legacy?.skillVersions).toEqual([])
  })
})

describe('Skills GraphQL and MCP scopes', () => {
  const createSkillMutation = `
    mutation($input: CreateSkillInput!) {
      createSkill(input: $input) {
        id workspaceId projectId name description instructions enabled version createdBy
      }
    }
  `
  const updateSkillMutation = `
    mutation($input: UpdateSkillInput!) {
      updateSkill(input: $input) { id name instructions projectId enabled version }
    }
  `
  const setEnabledMutation = `
    mutation($id: ID!, $enabled: Boolean!, $expectedVersion: Int) {
      setSkillEnabled(id: $id, enabled: $enabled, expectedVersion: $expectedVersion) {
        id enabled version
      }
    }
  `
  const deleteSkillMutation = `mutation($id: ID!) { deleteSkill(id: $id) }`
  const skillsQuery = `
    query($projectId: ID) {
      skills(projectId: $projectId) { id name projectId enabled version }
    }
  `
  const skillQuery = `query($id: ID!) { skill(id: $id) { id name instructions enabled } }`

  it('supports GraphQL CRUD, member read-only, Agent scopes, project filter and delete cleanup', async () => {
    const owner = fakeContext('u1')
    const created = await runGql(createSkillMutation, owner, {
      input: {
        name: 'GraphQL Skill',
        description: 'via graphql',
        instructions: 'Do the thing',
        projectId,
      },
    })
    expect(created.errors).toBeUndefined()
    const skillId = created.data?.createSkill.id as string
    expect(created.data?.createSkill).toMatchObject({
      projectId,
      name: 'GraphQL Skill',
      enabled: true,
      version: 1,
      createdBy: 'u1',
    })

    // 成员可读不可写。
    expect((await runGql(skillsQuery, fakeContext('u2'), { projectId })).data?.skills).toEqual([
      expect.objectContaining({ id: skillId, name: 'GraphQL Skill' }),
    ])
    const memberDenied = await runGql(createSkillMutation, fakeContext('u2'), {
      input: { name: 'Member Skill', instructions: 'x' },
    })
    expect(memberDenied.errors?.[0]?.message).toContain('只有工作区所有者或管理员')

    // Agent Token：TASKS_READ 可读，写需要 WORKSPACE_WRITE，只读 Token 拒绝写。
    const readAgent = fakeAgentContext(['TASKS_READ'])
    expect((await runGql(skillQuery, readAgent, { id: skillId })).data?.skill).toMatchObject({
      id: skillId,
      name: 'GraphQL Skill',
    })
    const scopeDenied = await runGql(updateSkillMutation, readAgent, {
      input: { id: skillId, name: 'Denied' },
    })
    expect(scopeDenied.errors?.[0]?.message).toContain('WORKSPACE_WRITE')
    const readOnlyAgent = fakeAgentContext(['TASKS_READ', 'WORKSPACE_WRITE'], true)
    const readOnlyDenied = await runGql(updateSkillMutation, readOnlyAgent, {
      input: { id: skillId, name: 'Denied' },
    })
    expect(readOnlyDenied.errors?.[0]?.message).toContain('只读 Agent Token')
    const writeAgent = fakeAgentContext(['TASKS_READ', 'WORKSPACE_WRITE'])
    const agentCreated = await runGql(createSkillMutation, writeAgent, {
      input: { name: 'Agent Skill', instructions: 'from agent' },
    })
    expect(agentCreated.errors).toBeUndefined()
    const agentSkillId = agentCreated.data?.createSkill.id as string
    expect(agentCreated.data?.createSkill.createdBy).toBe('agent-1')

    // Agent allowedProjectIds 限制：项目专属 Skill 对受限 Agent 不可见，查询项目 Skills 也拒绝。
    const restrictedAgent = fakeAgentContext(['TASKS_READ', 'WORKSPACE_WRITE'], false, [otherProjectId])
    expect((await runGql(skillQuery, restrictedAgent, { id: skillId })).data?.skill).toBeNull()
    const restrictedList = await runGql(skillsQuery, restrictedAgent, { projectId })
    expect(restrictedList.errors?.[0]?.message).toContain('项目不存在或无权访问')
    // 全量列表仍包含工作区级 Skill（projectId = null 时正常返回）。
    expect((await runGql(skillsQuery, owner)).data?.skills.map((s: { id: string }) => s.id)).toContain(
      agentSkillId,
    )

    // update / enable / disable / delete + optimistic lock。
    const updated = await runGql(updateSkillMutation, owner, {
      input: { id: skillId, name: 'GraphQL Skill 2', instructions: 'Updated body', expectedVersion: 1 },
    })
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateSkill).toMatchObject({ name: 'GraphQL Skill 2', version: 2 })
    const conflict = await runGql(updateSkillMutation, owner, {
      input: { id: skillId, name: 'Conflict', expectedVersion: 1 },
    })
    expect(conflict.errors?.[0]?.message).toContain('版本冲突')
    // 绑定到专家（启用状态）后再停用并删除：GraphQL deleteSkill 清理 Expert.skillIds。
    const expert = await createExpert(
      {
        name: 'Cleanup Expert',
        job: 'cleanup',
        baseRole: 'coding',
        skillIds: [skillId],
      },
      expertActor('u1', 'owner'),
      workspaceId,
    )
    expect(
      (await runGql(setEnabledMutation, owner, { id: skillId, enabled: false, expectedVersion: 2 }))
        .data?.setSkillEnabled,
    ).toMatchObject({ enabled: false, version: 3 })
    const deleted = await runGql(deleteSkillMutation, owner, { id: skillId })
    expect(deleted.data?.deleteSkill).toBe(true)
    const cleaned = await getExpertById(expert.id)
    expect(cleaned?.skillIds).toEqual([])

    const actions = (await listAuditEvents({ workspaceId, limit: 100 })).events.map(
      (event) => event.action,
    )
    expect(actions).toContain('skill.created')
    expect(actions).toContain('skill.updated')
    expect(actions).toContain('skill.disabled')
    expect(actions).toContain('skill.deleted')
  })
})
