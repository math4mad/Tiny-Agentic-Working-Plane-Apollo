import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-project-branches-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  readTasks,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject, getWorkspaceOrg } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import {
  abandonProjectBranch,
  createProjectBranch,
  listProjectBranches,
  listProjectRevisions,
} from '../../server/projectBranches'
import {
  cloneProjectTaskConfig,
  createCustomField,
  createTaskType,
  listCustomFields,
  listTaskTypes,
} from '../../server/customFields'
import { setProjectMember } from '../../server/projectMembers'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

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

function fakeContext(userId: string): GraphQLContext {
  const user = userId === 'u1' ? makeUser('u1', 'alice', 'Alice') : makeUser('u2', 'bob', 'Bob')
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

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-branches-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Branches Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const user = (id: string, username: string, name: string) => ({
    ...makeUser(id, username, name),
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({
      users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Branches Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectId = (await createProject({ name: 'Main Project', description: '主干' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Project Branch container', () => {
  it('creates a branch project, clones config and copies task snapshots with lineage', async () => {
    const type = await createTaskType({ projectId, name: 'Feature', isDefault: true })
    const field = await createCustomField({
      projectId,
      name: 'Risk',
      type: 'select',
      options: ['low', 'high'],
      appliesToTypeIds: [type.id],
    })
    const t1 = await createTask({
      title: 'Task one',
      projectId,
      priority: 'high',
      typeId: type.id,
      customFields: { [field.id]: 'high' },
      tags: ['a'],
    })
    const t2 = await createTask({ title: 'Task two', projectId, blockedBy: [t1.id] })

    const branch = await createProjectBranch(
      { projectId, name: 'feature/project-branch', purpose: '探索分支设想' },
      'u1',
    )
    expect(branch).toMatchObject({
      name: 'feature/project-branch',
      kind: 'branch',
      parentProjectId: projectId,
      areaId: null,
      estimateSystem: 'none',
    })
    expect(branch.branch).toMatchObject({
      name: 'feature/project-branch',
      slug: 'feature-project-branch',
      status: 'active',
      purpose: '探索分支设想',
      createdBy: 'u1',
      reopenedCount: 0,
    })
    expect(branch.branch?.baseRevisionHash).toMatch(/^sha256:/)
    expect(branch.branch?.baseRevisionId).toBeTruthy()

    // main 项目仍为主项目，分支项目独立存在。
    const org = await getWorkspaceOrg()
    const main = org.projects.find((p) => p.id === projectId)
    expect(main).toMatchObject({ kind: 'main', parentProjectId: null, branch: null })
    expect(org.projects.some((p) => p.id === branch.id)).toBe(true)

    // 分支列表与 base revision。
    expect((await listProjectBranches(projectId)).map((p) => p.id)).toEqual([branch.id])
    const revisions = await listProjectRevisions(projectId)
    expect(revisions).toHaveLength(1)
    expect(revisions[0]).toMatchObject({
      id: branch.branch?.baseRevisionId,
      source: 'branch_created',
      createdBy: 'u1',
    })
    expect(revisions[0].snapshot.tasks).toHaveLength(2)

    // clone 后的项目配置：类型与字段拥有新 id，字段选项保留。
    const branchTypes = await listTaskTypes(branch.id)
    const branchFields = await listCustomFields(branch.id)
    expect(branchTypes).toHaveLength(1)
    expect(branchTypes[0].name).toBe('Feature')
    expect(branchTypes[0].id).not.toBe(type.id)
    expect(branchFields).toHaveLength(1)
    expect(branchFields[0]).toMatchObject({ name: 'Risk', options: ['low', 'high'] })
    expect(branchFields[0].id).not.toBe(field.id)
    expect(branchFields[0].appliesToTypeIds).toEqual([branchTypes[0].id])

    // 任务复制：新 id、独立 projectId、originTaskId 溯源、类型/字段 id 重映射。
    const tasks = await readTasks()
    const branchTasks = tasks.filter((task) => task.projectId === branch.id)
    expect(branchTasks).toHaveLength(2)
    const copyOne = branchTasks.find((task) => task.title === 'Task one')
    const copyTwo = branchTasks.find((task) => task.title === 'Task two')
    expect(copyOne).toBeDefined()
    expect(copyTwo).toBeDefined()
    expect(copyOne?.id).not.toBe(t1.id)
    expect(copyOne?.branchMeta).toMatchObject({
      originTaskId: t1.id,
      baseVersion: 1,
      mergedFromBranchId: null,
      rolledBackBy: null,
    })
    expect(copyOne?.typeId).toBe(branchTypes[0].id)
    expect(copyOne?.customFields).toEqual({ [branchFields[0].id]: 'high' })
    expect(copyTwo?.branchMeta?.originTaskId).toBe(t2.id)
    expect(copyTwo?.blockedBy).toEqual([copyOne?.id])
    // main 任务不受影响。
    const mainTasks = tasks.filter((task) => task.projectId === projectId)
    expect(mainTasks.map((task) => task.id).sort()).toEqual([t1.id, t2.id].sort())
  })

  it('supports empty branch and selected task copy', async () => {
    const t1 = await createTask({ title: 'Only one', projectId })
    await createTask({ title: 'Other', projectId })

    const empty = await createProjectBranch({ projectId, name: 'empty', copyTasks: false }, 'u1')
    const emptyTasks = (await readTasks()).filter((task) => task.projectId === empty.id)
    expect(emptyTasks).toHaveLength(0)
    expect((await listProjectRevisions(projectId)).some((r) => r.id === empty.branch?.baseRevisionId)).toBe(true)

    const selected = await createProjectBranch(
      { projectId, name: 'selected', taskIds: [t1.id] },
      'u1',
    )
    const selectedTasks = (await readTasks()).filter((task) => task.projectId === selected.id)
    expect(selectedTasks).toHaveLength(1)
    expect(selectedTasks[0].title).toBe('Only one')
    expect(selectedTasks[0].branchMeta?.originTaskId).toBe(t1.id)

    await expect(
      createProjectBranch({ projectId, name: 'selected' }, 'u1'),
    ).rejects.toThrow('已存在同名分支')
    await expect(
      createProjectBranch({ projectId, name: 'bad-selection', taskIds: ['missing'] }, 'u1'),
    ).rejects.toThrow('taskIds')
    await expect(createProjectBranch({ projectId, name: '   ' }, 'u1')).rejects.toThrow(
      '分支名称不能为空',
    )
  })

  it('abandons a branch without affecting main and rejects nested/invalid operations', async () => {
    const branch = await createProjectBranch({ projectId, name: 'feature-x' }, 'u1')
    const abandoned = await abandonProjectBranch(branch.id)
    expect(abandoned.branch?.status).toBe('abandoned')
    // 幂等。
    const again = await abandonProjectBranch(branch.id)
    expect(again.branch?.status).toBe('abandoned')
    // main 不受影响。
    const main = (await getWorkspaceOrg()).projects.find((p) => p.id === projectId)
    expect(main).toMatchObject({ kind: 'main', branch: null })
    await expect(abandonProjectBranch(projectId)).rejects.toThrow('分支不存在')
    await expect(
      createProjectBranch({ projectId: branch.id, name: 'nested' }, 'u1'),
    ).rejects.toThrow('只能在 main 项目上创建分支')
  })

  it('exposes branch fields through GraphQL, enforces project role permissions and inherits guest access', async () => {
    const alice = fakeContext('u1')
    const created = await runGql(
      `mutation CreateBranch($input: CreateProjectBranchInput!) {
        createProjectBranch(input: $input) {
          id
          name
          kind
          parentProjectId
          uri
          branch { name slug status baseRevisionId baseRevisionHash purpose reopenedCount }
        }
      }`,
      alice,
      { input: { projectId, name: 'feature-gql', purpose: 'gql', copyTasks: false } },
    )
    expect(created.errors).toBeUndefined()
    const branch = created.data?.createProjectBranch
    expect(branch).toMatchObject({
      kind: 'branch',
      parentProjectId: projectId,
      name: 'feature-gql',
    })
    expect(branch.uri).toContain(`/project/${projectId}/branch/${branch.id}`)
    expect(branch.branch.status).toBe('active')

    const branches = await runGql(
      `query ($projectId: ID!) {
        projectBranches(projectId: $projectId) { id name kind branch { name status } }
        projectRevisions(projectId: $projectId) { id source summary hash }
      }`,
      alice,
      { projectId },
    )
    expect(branches.errors).toBeUndefined()
    expect(branches.data?.projectBranches).toHaveLength(1)
    expect(branches.data?.projectBranches[0].id).toBe(branch.id)
    expect(branches.data?.projectRevisions[0]).toMatchObject({ source: 'branch_created' })

    // 分支任务在 GraphQL 中返回 branchMeta。
    const t = await createTask({ title: 'GQL task', projectId })
    const branchWithTask = await createProjectBranch(
      { projectId, name: 'feature-task', taskIds: [t.id] },
      'u1',
    )
    const branchTasks = await runGql(
      `query { tasks { id title projectId branchMeta { originTaskId baseVersion } } }`,
      alice,
    )
    expect(branchTasks.errors).toBeUndefined()
    const copy = branchTasks.data?.tasks.find((item: { projectId: string }) => item.projectId === branchWithTask.id)
    expect(copy?.branchMeta).toEqual({ originTaskId: t.id, baseVersion: 1 })

    // bob 被设为 main 项目的 commenter：无法创建分支，但分支继承可见性。
    await setProjectMember({ projectId, userId: 'u2', role: 'commenter' }, 'u1')
    const bob = fakeContext('u2')
    const denied = await runGql(
      `mutation ($input: CreateProjectBranchInput!) { createProjectBranch(input: $input) { id } }`,
      bob,
      { input: { projectId, name: 'bob-branch', copyTasks: false } },
    )
    expect(denied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const bobOrg = await runGql(`query { workspaceOrg { projects { id kind parentProjectId } } }`, bob)
    expect(bobOrg.errors).toBeUndefined()
    const branchIds = new Set(
      bobOrg.data?.workspaceOrg.projects
        .filter((p: { kind: string }) => p.kind === 'branch')
        .map((p: { id: string }) => p.id),
    )
    expect(branchIds.has(branch.id)).toBe(true)
    expect(branchIds.has(branchWithTask.id)).toBe(true)
    const bobBranches = await runGql(
      `query ($projectId: ID!) { projectBranches(projectId: $projectId) { id } }`,
      bob,
      { projectId },
    )
    expect(bobBranches.errors).toBeUndefined()
    expect(bobBranches.data?.projectBranches.length).toBeGreaterThanOrEqual(2)
  })

  it('normalizes legacy projects.json without branch fields as main projects', async () => {
    const orgFile = join(runtime.dataDir, 'projects.json')
    const parsed = JSON.parse(readFileSync(orgFile, 'utf8')) as {
      areas: unknown[]
      projects: Array<Record<string, unknown>>
    }
    parsed.projects = parsed.projects.map((project) => {
      const next = { ...project }
      delete next.kind
      delete next.parentProjectId
      delete next.branch
      return next
    })
    writeFileSync(orgFile, JSON.stringify(parsed, null, 2))
    const org = await getWorkspaceOrg()
    const main = org.projects.find((p) => p.id === projectId)
    expect(main).toMatchObject({ kind: 'main', parentProjectId: null, branch: null })
  })

  it('cloneProjectTaskConfig returns branch id -> main id mapping', async () => {
    const type = await createTaskType({ projectId, name: 'Bug' })
    const field = await createCustomField({ projectId, name: 'Severity', type: 'text' })
    const target = await createProject({ name: 'Target' })
    const mapping = await cloneProjectTaskConfig(projectId, target.id)
    const clonedTypes = await listTaskTypes(target.id)
    const clonedFields = await listCustomFields(target.id)
    expect(mapping.taskTypeIds[clonedTypes[0].id]).toBe(type.id)
    expect(mapping.customFieldIds[clonedFields[0].id]).toBe(field.id)
  })
})
