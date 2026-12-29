import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-modules-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createProject } from '../../server/workspaceOrg'
import { createTask, updateTask } from '../../server/tasks'
import {
  assertModulesForTask,
  createModule,
  deleteModule,
  getModule,
  listModules,
  updateModule,
} from '../../server/modules'
import { createCycle } from '../../server/cycles'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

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
  workspaceId = `ws-modules-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Modules Test',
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
      users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Modules Test',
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
  projectId = (await createProject({ name: 'Project A' })).id
  otherProjectId = (await createProject({ name: 'Project B' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Module storage', () => {
  it('creates, validates, enforces unique title and updates with optimistic lock', async () => {
    const m1 = await createModule({
      projectId,
      title: '  Checkout  ',
      description: ' scope ',
      leadId: 'u1',
      memberIds: ['u2', 'u2'],
      status: 'in_progress',
      startDate: '2026-02-01',
      targetDate: '2026-02-14',
    })
    expect(m1).toMatchObject({
      projectId,
      title: 'Checkout',
      description: 'scope',
      leadId: 'u1',
      memberIds: ['u2'],
      status: 'in_progress',
      startDate: '2026-02-01',
      targetDate: '2026-02-14',
      version: 1,
    })
    const m2 = await createModule({ projectId, title: 'Search' })
    expect(m2).toMatchObject({
      status: 'planned',
      leadId: null,
      memberIds: [],
      startDate: null,
      targetDate: null,
    })
    const other = await createModule({ projectId: otherProjectId, title: 'Checkout' })
    expect((await listModules(projectId)).map((module) => module.id)).toEqual([m1.id, m2.id])
    expect((await listModules(otherProjectId)).map((module) => module.id)).toEqual([other.id])

    await expect(createModule({ projectId, title: ' checkout ' })).rejects.toThrow('同名模块')
    const updated = await updateModule(
      m1.id,
      { title: 'Checkout v2', status: 'completed', targetDate: '2026-02-20' },
      { expectedVersion: 1 },
    )
    expect(updated).toMatchObject({
      title: 'Checkout v2',
      status: 'completed',
      targetDate: '2026-02-20',
      version: 2,
    })
    // 自身重命名不触发唯一冲突。
    await expect(
      updateModule(m1.id, { title: 'Checkout v2' }, { expectedVersion: 2 }),
    ).resolves.toMatchObject({ version: 3 })
    await expect(
      updateModule(m1.id, { title: 'conflict' }, { expectedVersion: 1 }),
    ).rejects.toThrow('版本冲突')
    await expect(updateModule('missing', { title: 'x' })).rejects.toThrow('模块不存在')

    await expect(createModule({ projectId, title: ' ' })).rejects.toThrow('模块名称不能为空')
    await expect(createModule({ projectId: 'missing', title: 'x' })).rejects.toThrow('项目不存在')
    await expect(createModule({ projectId, title: 'x', status: 'active' })).rejects.toThrow(
      '模块状态不合法',
    )
    await expect(createModule({ projectId, title: 'x', leadId: 'missing' })).rejects.toThrow(
      '模块负责人不存在',
    )
    await expect(createModule({ projectId, title: 'x', memberIds: ['missing'] })).rejects.toThrow(
      '模块成员不存在',
    )
    await expect(
      createModule({ projectId, title: 'x', startDate: '2026-01-01', targetDate: null }),
    ).rejects.toThrow('必须同时填写或同时留空')
    await expect(
      createModule({ projectId, title: 'x', startDate: '2026-02-10', targetDate: '2026-02-01' }),
    ).rejects.toThrow('不能晚于目标日期')
    await expect(
      createModule({ projectId, title: 'x', startDate: '2026/02/01', targetDate: '2026-02-02' }),
    ).rejects.toThrow('yyyy-mm-dd')
  })

  it('enforces same-project guard on task moduleIds and clears on delete', async () => {
    const module = await createModule({ projectId, title: 'M1' })
    const otherModule = await createModule({ projectId: otherProjectId, title: 'Other' })
    const task = await createTask(
      { title: 'Task in module', projectId, moduleIds: [module.id, module.id] },
      'u1',
    )
    expect(task.moduleIds).toEqual([module.id])
    await assertModulesForTask([module.id], projectId)
    await expect(assertModulesForTask([otherModule.id], projectId)).rejects.toThrow(
      '不属于当前项目',
    )
    await expect(assertModulesForTask([module.id], null)).rejects.toThrow('必须先为任务指定项目')

    // 一个任务可以属于多个模块，列表替换并去重。
    const module2 = await createModule({ projectId, title: 'M2' })
    const actor = { actor: { id: 'u1', kind: 'human' as const, name: 'Alice' } }
    const moved = await updateTask(task.id, { moduleIds: [module2.id, module.id] }, actor)
    expect(moved.moduleIds).toEqual([module2.id, module.id])
    const cleared = await updateTask(task.id, { moduleIds: [] }, actor)
    expect(cleared.moduleIds).toEqual([])

    await updateTask(task.id, { moduleIds: [module.id, module2.id] }, actor)
    const before = await readTasks()
    const beforeVersion = before.find((item) => item.id === task.id)!.version
    await deleteModule(module.id)
    expect(await getModule(module.id)).toBeNull()
    expect((await readTasks()).find((item) => item.id === task.id)?.moduleIds).toEqual([
      module2.id,
    ])
    expect((await readTasks()).find((item) => item.id === task.id)?.version).toBe(beforeVersion + 1)
    await expect(deleteModule(module.id)).rejects.toThrow('模块不存在')
  })
})

describe('Module GraphQL API, progress and audit', () => {
  const createModuleMutation = `
    mutation($input: CreateModuleInput!) {
      createModule(input: $input) { id projectId title status leadId memberIds startDate targetDate version }
    }
  `
  const updateModuleMutation = `
    mutation($input: UpdateModuleInput!) {
      updateModule(input: $input) { id title status targetDate version }
    }
  `
  const deleteModuleMutation = `mutation($id: ID!) { deleteModule(id: $id) }`
  const modulesQuery = `
    query($projectId: ID!) {
      projectModules(projectId: $projectId) {
        id projectId title description leadId memberIds status startDate targetDate version
        progress { total todo inProgress review done percent }
      }
    }
  `
  const createTaskMutation = `
    mutation($input: CreateTaskInput!) {
      createTask(input: $input) { id title projectId moduleIds }
    }
  `
  const updateTaskMutation = `
    mutation($input: UpdateTaskInput!) {
      updateTask(input: $input) { id moduleIds projectId }
    }
  `

  it('supports GraphQL create/update/delete, task moduleIds, progress visibility and audit', async () => {
    const alice = fakeContext('u1')
    const created = await runGql(createModuleMutation, alice, {
      input: {
        projectId,
        title: 'GraphQL Module',
        description: ' deliver ',
        leadId: 'u2',
        memberIds: ['u1'],
        status: 'in_progress',
        startDate: '2026-03-01',
        targetDate: '2026-03-31',
      },
    })
    expect(created.errors).toBeUndefined()
    const moduleId = created.data?.createModule.id as string
    expect(created.data?.createModule).toMatchObject({
      projectId,
      title: 'GraphQL Module',
      status: 'in_progress',
      leadId: 'u2',
      memberIds: ['u1'],
      version: 1,
    })

    // 跨项目模块被拒绝；同项目任务可创建/更新 moduleIds。
    const otherModule = await runGql(createModuleMutation, alice, {
      input: { projectId: otherProjectId, title: 'Other Module' },
    })
    const deniedTask = await runGql(createTaskMutation, alice, {
      input: { title: 'Cross project', projectId, moduleIds: [otherModule.data?.createModule.id] },
    })
    expect(deniedTask.errors?.[0]?.message).toContain('不属于当前项目')
    const taskCreated = await runGql(createTaskMutation, alice, {
      input: { title: 'Module task', projectId, moduleIds: [moduleId] },
    })
    expect(taskCreated.errors).toBeUndefined()
    const taskId = taskCreated.data?.createTask.id as string
    expect(taskCreated.data?.createTask.moduleIds).toEqual([moduleId])

    // 更换项目且未显式传 moduleIds 时自动清空。
    const movedProject = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, projectId: otherProjectId },
    })
    expect(movedProject.data?.updateTask.moduleIds).toEqual([])
    const restored = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, projectId, moduleIds: [moduleId] },
    })
    expect(restored.data?.updateTask.moduleIds).toEqual([moduleId])

    // 进度实时派生；private 任务对不可见成员不计入。
    const progress = (
      await runGql(modulesQuery, alice, { projectId })
    ).data?.projectModules.find((item: { id: string }) => item.id === moduleId).progress
    expect(progress).toEqual({
      total: 1,
      todo: 1,
      inProgress: 0,
      review: 0,
      done: 0,
      percent: 0,
    })
    const privateTask = await createTask(
      {
        title: 'Private Module Task',
        projectId,
        visibility: 'private',
        visibleUserIds: ['u1'],
        moduleIds: [moduleId],
      },
      'u1',
    )
    const aliceProgress = (
      await runGql(modulesQuery, alice, { projectId })
    ).data?.projectModules.find((item: { id: string }) => item.id === moduleId).progress
    expect(aliceProgress.total).toBe(2)
    const bobProgress = (
      await runGql(modulesQuery, fakeContext('u2'), { projectId })
    ).data?.projectModules.find((item: { id: string }) => item.id === moduleId).progress
    expect(bobProgress.total).toBe(1)

    // 完成任务后进度更新为 done / 100%（仅可见的普通任务）。
    await updateTask(
      taskId,
      { status: 'in_progress' },
      { actor: { id: 'u1', kind: 'human', name: 'Alice' } },
    )
    await updateTask(
      taskId,
      { status: 'review' },
      { actor: { id: 'u1', kind: 'human', name: 'Alice' } },
    )
    await updateTask(
      taskId,
      { status: 'completed' },
      { actor: { id: 'u1', kind: 'human', name: 'Alice' } },
    )
    const bobAfter = (
      await runGql(modulesQuery, fakeContext('u2'), { projectId })
    ).data?.projectModules.find((item: { id: string }) => item.id === moduleId).progress
    expect(bobAfter).toMatchObject({ total: 1, done: 1, percent: 100 })

    // 更新 / 删除 + 审计。
    const updated = await runGql(updateModuleMutation, alice, {
      input: { id: moduleId, title: 'Renamed Module', status: 'completed', expectedVersion: 1 },
    })
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateModule).toMatchObject({
      title: 'Renamed Module',
      status: 'completed',
      version: 2,
    })
    const deleted = await runGql(deleteModuleMutation, alice, { id: moduleId })
    expect(deleted.data?.deleteModule).toBe(true)
    expect((await readTasks()).find((task) => task.id === taskId)?.moduleIds).toEqual([])
    expect(
      (await readTasks()).find((task) => task.id === privateTask.id)?.moduleIds,
    ).toEqual([])

    const actions = (await listAuditEvents({ workspaceId, limit: 50 })).events.map(
      (event) => event.action,
    )
    expect(actions).toContain('module.created')
    expect(actions).toContain('module.updated')
    expect(actions).toContain('module.deleted')
  })

  it('persists SavedView cycleId/moduleId filters and groupBy', async () => {
    const alice = fakeContext('u1')
    const cycle = await createCycle({ projectId, title: 'Sprint 1' })
    const module = await createModule({ projectId, title: 'M1' })
    const mutation = `
      mutation($input: CreateSavedViewInput!) {
        createSavedView(input: $input) {
          id
          filters { cycleId moduleId }
          groupBy
        }
      }
    `
    const result = await runGql(mutation, alice, {
      input: {
        scope: 'project',
        projectId,
        name: 'Module view',
        filters: { cycleId: cycle.id, moduleId: module.id },
        groupBy: 'module',
        isShared: true,
      },
    })
    expect(result.errors).toBeUndefined()
    expect(result.data?.createSavedView).toMatchObject({
      filters: { cycleId: cycle.id, moduleId: module.id },
      groupBy: 'module',
    })
  })
})
