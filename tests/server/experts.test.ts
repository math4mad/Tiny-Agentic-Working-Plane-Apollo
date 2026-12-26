/**
 * 工作区持久化专家（Assistant）配置与助手市场模板测试：
 * - 存储归一化 / CRUD / 乐观锁 / 重名 / 审计（不写提示词全文）；
 * - 权限（owner/admin/member）、可见性、Agent Token 运行限制；
 * - 安全校验：模型 allowlist、工具白名单子集、审批策略、权限、项目/工作区、canCall 环；
 * - 删除清理引用、模板校验与一键添加、模型静态检查、工作区隔离；
 * - 运行时合并（只收窄工具/审批，Job/skills 追加在安全规则之后）与 policy modelSource。
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-experts-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { register, type PublicUser } from '../../server/auth'
import { auditActorFromUser, listAuditEvents } from '../../server/audit'
import {
  addExpertFromTemplate,
  canEditExpertByRole,
  canUseExpertByRole,
  checkExpertModelAvailability,
  createExpert,
  deleteExpert,
  getExpertById,
  getExpertForRole,
  getUsableExpertForRun,
  listExpertsForRole,
  normalizeExpertRecord,
  readAllExperts,
  resolveExpertWorkspaceRole,
  setExpertEnabled,
  updateExpert,
  type ExpertActor,
} from '../../server/experts'
import { getExpertTemplate, listExpertTemplates } from '../../server/expertTemplates'
import { applyExpertToResolvedAgent } from '../../server/agent/expertRuntime'
import { resolveEffectiveAgentConfig, updateWorkspaceAgentPolicy } from '../../server/agent/policy'
import { normalizeAgentRunRecord } from '../../server/agent/runs'
import { resolveDefaultAgent } from '../../server/agent/team'
import { createProject } from '../../server/workspaceOrg'
import {
  initWorkspaceData,
  runWithWorkspace,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import {
  initWorkspaceRegistry,
  joinDefaultWorkspace,
  updateWorkspaceMemberRole,
} from '../../server/workspaces'
import type { ExpertDraft } from '../../src/domain/expert'

function fakeResponse(): ServerResponse {
  return { setHeader() {} } as unknown as ServerResponse
}

async function registerUser(username: string): Promise<PublicUser> {
  return register({ username, password: 'secret1' }, fakeResponse())
}

function actorFor(user: PublicUser, role: 'owner' | 'admin' | 'member'): ExpertActor {
  return { userId: user.id, role, auditActor: auditActorFromUser(user) }
}

let runtime: WorkspaceRuntime
let alice: PublicUser
let bobMember: PublicUser
let carolAdmin: PublicUser
let aliceActor: ExpertActor
let memberActor: ExpertActor
let adminActor: ExpertActor

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: 'ws-expert-test',
    name: 'Expert Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  await initWorkspaceRegistry()
  alice = await registerUser('alice')
  bobMember = await registerUser('bob')
  carolAdmin = await registerUser('carol')
  await joinDefaultWorkspace(alice.id)
  await joinDefaultWorkspace(bobMember.id)
  await joinDefaultWorkspace(carolAdmin.id)
  await updateWorkspaceMemberRole(runtime.workspaceId, alice.id, carolAdmin.id, 'admin')
  aliceActor = actorFor(alice, 'owner')
  memberActor = actorFor(bobMember, 'member')
  adminActor = actorFor(carolAdmin, 'admin')
  delete process.env.WORKING_PLANE_AGENT_APPROVED_TOOLS
  delete process.env.WORKING_PLANE_AGENT_MODEL
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

function baseDraft(overrides: Partial<ExpertDraft> = {}): ExpertDraft {
  return {
    name: '代码助手',
    job: '你负责根据任务卡完成最小代码改动。',
    baseRole: 'coding',
    avatar: '🛠️',
    description: '研发助手',
    tools: ['read_file', 'search_files', 'write_file', 'run_command'],
    approvalPolicy: 'inherit',
    skills: ['先读后写'],
    permissions: { editRoles: ['owner', 'admin'], useRoles: ['owner', 'admin', 'member'] },
    ...overrides,
  }
}

describe('normalizeExpertRecord', () => {
  it('normalizes optional fields and filters invalid tools while dropping invalid records', () => {
    const normalized = normalizeExpertRecord({
      id: 'expert-1',
      name: '  归一化专家  ',
      baseRole: 'reviewer',
      job: '  审查代码  ',
      tools: ['read_file', 'write_file', 'read_file', 'not_a_tool'],
      skills: [' 检查 ', '检查', '', 'x'.repeat(300)],
      permissions: { editRoles: ['member'], useRoles: ['member', 'bad-role'] },
      version: 2,
    })
    expect(normalized).not.toBeNull()
    expect(normalized?.name).toBe('归一化专家')
    expect(normalized?.avatar).toBe('🤖')
    expect(normalized?.tools).toEqual(['read_file'])
    expect(normalized?.skills).toEqual(['检查'])
    // editRoles 必须包含 owner 或 admin，否则回退默认
    expect(normalized?.permissions.editRoles).toEqual(['owner', 'admin'])
    expect(normalized?.permissions.useRoles).toEqual(['member'])
    expect(normalized?.enabled).toBe(true)
    expect(normalized?.version).toBe(2)
    expect(normalizeExpertRecord({ id: 'bad', name: 'x', baseRole: 'unknown', job: 'x' })).toBeNull()
    expect(normalizeExpertRecord(null)).toBeNull()
  })
})

describe('CRUD, persistence, audit', () => {
  it('creates, updates with optimistic lock, toggles enabled and audits without prompt text', async () => {
    const created = await createExpert(baseDraft(), aliceActor, runtime.workspaceId)
    expect(created.id).toMatch(/[0-9a-f-]{36}/)
    expect(created.version).toBe(1)
    expect(created.createdBy).toBe(alice.id)
    expect(existsSync(join(runtime.dataDir, 'experts.json'))).toBe(true)
    expect(created.model).toBeNull()

    const updated = await updateExpert(
      created.id,
      {
        name: '代码助手 2',
        model: 'deepseek-v4.1-flash',
        skills: ['先读后写', '运行相关测试', '先读后写'],
        canCallExpertIds: [],
      },
      aliceActor,
      runtime.workspaceId,
      { expectedVersion: 1 },
    )
    expect(updated.version).toBe(2)
    expect(updated.name).toBe('代码助手 2')
    // bare model id 自动补全 provider 前缀
    expect(updated.model).toBe('opencode-go/deepseek-v4.1-flash')
    expect(updated.skills).toEqual(['先读后写', '运行相关测试'])

    await expect(
      updateExpert(created.id, { name: '旧版本' }, aliceActor, runtime.workspaceId, {
        expectedVersion: 1,
      }),
    ).rejects.toThrow(/版本冲突/)

    const disabled = await setExpertEnabled(created.id, false, aliceActor, runtime.workspaceId, {
      expectedVersion: 2,
    })
    expect(disabled.enabled).toBe(false)
    expect(disabled.version).toBe(3)
    // 相同状态不递增版本
    const noop = await setExpertEnabled(created.id, false, aliceActor, runtime.workspaceId)
    expect(noop.version).toBe(3)

    await expect(
      createExpert(baseDraft({ name: '代码助手 2' }), aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/名称已存在/)
    await expect(
      createExpert(baseDraft({ name: 'CODE ASSISTANT' }), aliceActor, runtime.workspaceId),
    ).resolves.toBeTruthy()
    await expect(
      createExpert(baseDraft({ name: 'code assistant' }), aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/名称已存在/)

    const audit = await listAuditEvents({ targetId: created.id, limit: 50 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toContain('expert.created')
    expect(actions).toContain('expert.updated')
    expect(actions).toContain('expert.disabled')
    const rawAudit = readFileSync(join(testHome, '.agentworking-plane', 'audit-log.jsonl'), 'utf8')
    expect(rawAudit).not.toContain('你负责根据任务卡完成最小代码改动。')
    expect(rawAudit).not.toContain('运行相关测试')
  })

  it('deletes an expert and cleans references in other experts', async () => {
    const a = await createExpert(baseDraft({ name: '专家 A' }), aliceActor, runtime.workspaceId)
    const b = await createExpert(
      baseDraft({ name: '专家 B', canCallExpertIds: [a.id] }),
      aliceActor,
      runtime.workspaceId,
    )
    expect(b.canCallExpertIds).toEqual([a.id])
    await deleteExpert(a.id, aliceActor, runtime.workspaceId)
    expect(await getExpertById(a.id)).toBeNull()
    const bAfter = await getExpertById(b.id)
    expect(bAfter?.canCallExpertIds).toEqual([])
    expect(bAfter?.version).toBe(2)
    await expect(getExpertById(a.id)).resolves.toBeNull()
  })
})

describe('permissions and visibility', () => {
  it('resolves workspace roles and enforces create/edit/use permissions', async () => {
    expect(await resolveExpertWorkspaceRole(runtime.workspaceId, alice.id)).toBe('owner')
    expect(await resolveExpertWorkspaceRole(runtime.workspaceId, carolAdmin.id)).toBe('admin')
    expect(await resolveExpertWorkspaceRole(runtime.workspaceId, bobMember.id)).toBe('member')
    expect(await resolveExpertWorkspaceRole(runtime.workspaceId, 'missing')).toBeNull()

    await expect(
      createExpert(baseDraft(), memberActor, runtime.workspaceId),
    ).rejects.toThrow(/所有者或管理员/)
    await expect(
      createExpert(baseDraft({ name: '管理员专家' }), adminActor, runtime.workspaceId),
    ).resolves.toBeTruthy()

    const ownerOnly = await createExpert(
      baseDraft({
        name: '仅所有者可编辑',
        permissions: { editRoles: ['owner'], useRoles: ['owner', 'admin', 'member'] },
      }),
      aliceActor,
      runtime.workspaceId,
    )
    expect(canEditExpertByRole(ownerOnly, 'owner')).toBe(true)
    expect(canEditExpertByRole(ownerOnly, 'admin')).toBe(false)
    expect(canEditExpertByRole(ownerOnly, 'member')).toBe(false)
    await expect(
      updateExpert(ownerOnly.id, { name: '被拒' }, adminActor, runtime.workspaceId),
    ).rejects.toThrow(/权限/)
    await expect(
      setExpertEnabled(ownerOnly.id, false, adminActor, runtime.workspaceId),
    ).rejects.toThrow(/权限/)
    await expect(
      deleteExpert(ownerOnly.id, memberActor, runtime.workspaceId),
    ).rejects.toThrow(/权限/)

    const adminOnlyUse = await createExpert(
      baseDraft({
        name: '会员不可用',
        permissions: { editRoles: ['owner', 'admin'], useRoles: ['owner', 'admin'] },
      }),
      aliceActor,
      runtime.workspaceId,
    )
    // owner/admin 列表可见全部；member 仅见启用且 useRoles 含 member 的专家
    expect((await listExpertsForRole('owner')).length).toBeGreaterThanOrEqual(2)
    const memberList = await listExpertsForRole('member')
    expect(memberList.some((expert) => expert.id === adminOnlyUse.id)).toBe(false)
    expect(await getExpertForRole(adminOnlyUse.id, 'member')).toBeNull()
    expect(await getExpertForRole(adminOnlyUse.id, 'owner')).not.toBeNull()
    await expect(
      getUsableExpertForRun(adminOnlyUse.id, { kind: 'human', role: 'member' }),
    ).rejects.toThrow(/无权使用/)
    await expect(
      getUsableExpertForRun(adminOnlyUse.id, { kind: 'human', role: 'admin' }),
    ).resolves.toMatchObject({ id: adminOnlyUse.id })
    // Agent Token 运行仅要求启用
    await expect(
      getUsableExpertForRun(adminOnlyUse.id, { kind: 'agent' }),
    ).resolves.toMatchObject({ id: adminOnlyUse.id })

    const disabled = await setExpertEnabled(adminOnlyUse.id, false, aliceActor, runtime.workspaceId)
    expect(disabled.enabled).toBe(false)
    expect(canUseExpertByRole(disabled, 'owner')).toBe(false)
    await expect(
      getUsableExpertForRun(disabled.id, { kind: 'human', role: 'owner' }),
    ).rejects.toThrow(/停用/)
    await expect(getUsableExpertForRun(disabled.id, { kind: 'agent' })).rejects.toThrow(/停用/)
    expect(await getExpertById(disabled.id)).not.toBeNull()
  })
})

describe('validation and security boundaries', () => {
  it('rejects model ids outside the workspace allowlist and invalid providers', async () => {
    await updateWorkspaceAgentPolicy(alice, {
      allowedModels: ['opencode-go/other-model'],
    })
    await expect(
      createExpert(
        baseDraft({ model: 'opencode-go/deepseek-v4.1-flash' }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/allowlist/)
    const allowed = await createExpert(
      baseDraft({ name: '允许模型', model: 'opencode-go/other-model' }),
      aliceActor,
      runtime.workspaceId,
    )
    expect(allowed.model).toBe('opencode-go/other-model')
    await expect(
      createExpert(
        baseDraft({ name: '非法 provider', model: 'unknown-provider/model' }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/未配置/)

    const checkBad = await checkExpertModelAvailability('opencode-go/deepseek-v4.1-flash')
    expect(checkBad.available).toBe(false)
    expect(checkBad.reason).toMatch(/allowlist/)
    const checkGood = await checkExpertModelAvailability('other-model')
    expect(checkGood).toEqual({
      model: 'opencode-go/other-model',
      available: true,
      reason: null,
    })
    const checkEmpty = await checkExpertModelAvailability('  ')
    expect(checkEmpty.available).toBe(false)
  })

  it('validates tools subset, approval policy, skills, permissions, project and workdir', async () => {
    await expect(
      createExpert(
        baseDraft({ baseRole: 'reviewer', tools: ['write_file'] }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/不能用于角色 reviewer/)
    await expect(
      createExpert(baseDraft({ baseRole: 'coding', tools: ['nope'] }), aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/不能用于角色 coding/)
    await expect(
      createExpert(baseDraft({ approvalPolicy: 'bypass' as never }), aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/审批策略不合法/)
    await expect(
      createExpert(
        baseDraft({ skills: ['x'.repeat(201)] }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/技能/)
    await expect(
      createExpert(baseDraft({ skills: Array.from({ length: 21 }, (_, index) => `s${index}`) }), aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/不能超过 20/)
    await expect(
      createExpert(
        baseDraft({
          permissions: { editRoles: ['member'], useRoles: ['owner'] },
        }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/可编辑角色至少需要包含 owner 或 admin/)
    await expect(
      createExpert(
        baseDraft({
          permissions: { editRoles: ['owner'], useRoles: [] },
        }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/可使用角色不能为空/)
    await expect(
      createExpert(
        baseDraft({
          permissions: {
            editRoles: ['owner', 'ghost' as never],
            useRoles: ['owner'],
          },
        }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/非法角色/)
    await expect(
      createExpert(baseDraft({ name: '' }), aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/名称不能为空/)
    await expect(
      createExpert(baseDraft({ job: '   ' }), aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/Job 不能为空/)
    await expect(
      createExpert(
        baseDraft({ defaultProjectId: 'missing-project' }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/默认项目不存在/)
    const project = await createProject({ name: '研发项目' })
    const withProject = await createExpert(
      baseDraft({ name: '带项目', defaultProjectId: project.id }),
      aliceActor,
      runtime.workspaceId,
    )
    expect(withProject.defaultProjectId).toBe(project.id)
    await expect(
      createExpert(
        baseDraft({ defaultWorkdir: '/tmp/not-registered' }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/已注册的工作区目录/)
    const withWorkdir = await createExpert(
      baseDraft({ name: '带目录', defaultWorkdir: runtime.rootDir }),
      aliceActor,
      runtime.workspaceId,
    )
    expect(withWorkdir.defaultWorkdir).toBe(runtime.rootDir)

    // 技能/提示片段数量与工具过滤也体现在 create 中
    const trimmed = await createExpert(
      baseDraft({
        name: '裁剪专家',
        tools: ['read_file', 'read_file', 'search_files'],
        skills: ['  技能一  ', '技能一', ''],
      }),
      aliceActor,
      runtime.workspaceId,
    )
    expect(trimmed.tools).toEqual(['read_file', 'search_files'])
    expect(trimmed.skills).toEqual(['技能一'])
  })

  it('rejects self/circular canCall references and missing targets', async () => {
    const a = await createExpert(baseDraft({ name: '专家 A' }), aliceActor, runtime.workspaceId)
    const b = await createExpert(
      baseDraft({ name: '专家 B', canCallExpertIds: [a.id] }),
      aliceActor,
      runtime.workspaceId,
    )
    await expect(
      updateExpert(a.id, { canCallExpertIds: [a.id] }, aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/不能调用自身/)
    await expect(
      updateExpert(a.id, { canCallExpertIds: ['missing-id'] }, aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/不存在/)
    await expect(
      updateExpert(a.id, { canCallExpertIds: [b.id] }, aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/循环/)
    // 合法：B -> A 保持无环
    const aUpdated = await updateExpert(
      a.id,
      { canCallExpertIds: [] },
      aliceActor,
      runtime.workspaceId,
    )
    expect(aUpdated.canCallExpertIds).toEqual([])
    const c = await createExpert(
      baseDraft({ name: '专家 C', canCallExpertIds: [b.id] }),
      aliceActor,
      runtime.workspaceId,
    )
    expect(c.canCallExpertIds).toEqual([b.id])
  })

  it('isolates experts per workspace dataDir', async () => {
    await createExpert(baseDraft({ name: '工作区一专家' }), aliceActor, runtime.workspaceId)
    const secondRuntime = await initWorkspaceData(join(testHome, 'second-ws'), {
      workspaceId: 'ws-second',
      name: 'Second',
    })
    const secondExperts = await runWithWorkspace(secondRuntime, () => readAllExperts())
    expect(secondExperts).toEqual([])
    const firstExperts = await readAllExperts()
    expect(firstExperts.map((expert) => expert.name)).toEqual(['工作区一专家'])
  })
})

describe('templates and model check', () => {
  it('exposes six static templates with valid security boundaries', () => {
    const templates = listExpertTemplates()
    expect(templates).toHaveLength(6)
    expect(new Set(templates.map((template) => template.id)).size).toBe(6)
    for (const template of templates) {
      expect(getExpertTemplate(template.id)?.name).toBe(template.name)
      expect(template.job.trim().length).toBeGreaterThan(0)
      expect(template.permissions.editRoles.some((role) => role === 'owner' || role === 'admin')).toBe(
        true,
      )
      expect(template.approvalPolicy === 'inherit' || template.approvalPolicy === 'deny_high_risk').toBe(
        true,
      )
    }
    expect(getExpertTemplate('missing-template')).toBeNull()
  })

  it('adds experts from templates and rejects unknown templates or invalid overrides', async () => {
    await expect(
      addExpertFromTemplate('missing-template', {}, aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/模板不存在/)

    const created = await addExpertFromTemplate(
      'qa-tester',
      { name: '我的测试助手', model: 'deepseek-v4.1-flash' },
      aliceActor,
      runtime.workspaceId,
    )
    expect(created.templateId).toBe('qa-tester')
    expect(created.name).toBe('我的测试助手')
    expect(created.baseRole).toBe('test')
    expect(created.model).toBe('opencode-go/deepseek-v4.1-flash')
    expect(created.tools).toEqual(getExpertTemplate('qa-tester')?.tools)
    await expect(
      addExpertFromTemplate('qa-tester', { name: '我的测试助手' }, aliceActor, runtime.workspaceId),
    ).rejects.toThrow(/名称已存在/)
    await expect(
      createExpert(
        baseDraft({ name: '非法模板引用', templateId: 'missing-template' }),
        aliceActor,
        runtime.workspaceId,
      ),
    ).rejects.toThrow(/模板不存在/)
  })
})

describe('runtime expert merge', () => {
  it('only narrows tools/approval and appends Job/skills after base safety instructions', async () => {
    const created = await createExpert(
      baseDraft({
        name: '安全研发助手',
        job: '只做最小改动并运行测试。',
        tools: ['read_file', 'write_file', 'run_command'],
        approvalPolicy: 'deny_high_risk',
        skills: ['最小改动', '先读后写'],
        model: 'deepseek-v4.1-flash',
      }),
      aliceActor,
      runtime.workspaceId,
    )
    const base = resolveDefaultAgent('coding')
    const merged = applyExpertToResolvedAgent(base, created)
    expect(merged.actorName).toBe('安全研发助手')
    expect(merged.model).toBe('opencode-go/deepseek-v4.1-flash')
    expect(merged.expertModelOverride).toBe(true)
    // write_file / run_command 为高风险工具，被 deny_high_risk 移除
    expect(merged.tools).toEqual(['read_file'])
    expect(merged.instructions.startsWith(base.instructions)).toBe(true)
    expect(merged.instructions).toContain('## 专家职责（Job）')
    expect(merged.instructions).toContain('只做最小改动并运行测试。')
    expect(merged.instructions).toContain('- 最小改动')
    expect(merged.instructions).toContain('- 先读后写')
    expect(merged.maxSteps).toBe(base.maxSteps)
    expect(() => applyExpertToResolvedAgent(resolveDefaultAgent('plan'), created)).toThrow(
      /基础角色为 coding/,
    )

    const effective = resolveEffectiveAgentConfig(merged, null)
    expect(effective.modelSource).toBe('expert')
    expect(effective.definition.model).toBe('opencode-go/deepseek-v4.1-flash')
    expect(effective.definition.tools).toEqual(['read_file'])

    // 无专家覆盖时保持原行为
    const plain = applyExpertToResolvedAgent(base, null)
    expect(plain).toBe(base)
    expect(resolveEffectiveAgentConfig(base, null).modelSource).toBe('instance_default')

    // 工作区 allowlist 对专家模型同样生效
    const policy = {
      allowedModels: ['opencode-go/other-model'],
      defaultModel: null,
      roleModels: {},
      roleMaxSteps: {},
      disabledRoles: [],
      approval: { approvedTools: [], perRole: {} },
    }
    expect(() => resolveEffectiveAgentConfig(merged, policy)).toThrow(/allowlist/)
  })

  it('records expertId / expertName on new run records and normalizes legacy records', () => {
    const record = normalizeAgentRunRecord({
      runId: 'run-expert',
      taskId: 'task-1',
      workspaceId: 'ws-expert-test',
      role: 'coding',
      actorName: '安全研发助手',
      model: 'opencode-go/deepseek-v4.1-flash',
      status: 'running',
      startedAt: '2026-12-26T10:00:00.000Z',
      expertId: 'expert-1',
      expertName: '安全研发助手',
    })
    expect(record?.expertId).toBe('expert-1')
    expect(record?.expertName).toBe('安全研发助手')
    const legacy = normalizeAgentRunRecord({
      runId: 'run-legacy',
      taskId: 'task-1',
      workspaceId: 'ws-expert-test',
      role: 'coding',
      actorName: 'coding-agent',
      model: 'opencode-go/deepseek-v4.1-flash',
      status: 'completed',
      startedAt: '2026-12-26T10:00:00.000Z',
    })
    expect(legacy?.expertId).toBeNull()
    expect(legacy?.expertName).toBeNull()
  })
})
