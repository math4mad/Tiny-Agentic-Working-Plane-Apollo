import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-cycles-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
  assertCycleForTask,
  completeCycle,
  createCycle,
  deleteCycle,
  getCycle,
  listCycles,
  updateCycle,
} from '../../server/cycles'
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
  workspaceId = `ws-cycles-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Cycles Test',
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
          name: 'Cycles Test',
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

describe('Cycle storage', () => {
  it('creates, validates, updates with optimistic lock and lists by start date', async () => {
    const c1 = await createCycle({
      projectId,
      title: '  Sprint 1 ',
      description: ' first ',
      startDate: '2026-01-10',
      endDate: '2026-01-20',
      leadId: 'u1',
      status: 'active',
    })
    expect(c1).toMatchObject({
      projectId,
      title: 'Sprint 1',
      description: 'first',
      startDate: '2026-01-10',
      endDate: '2026-01-20',
      status: 'active',
      leadId: 'u1',
      version: 1,
    })
    const c2 = await createCycle({ projectId, title: 'Sprint 2' })
    expect(c2).toMatchObject({
      startDate: null,
      endDate: null,
      status: 'draft',
      leadId: null,
    })
    const other = await createCycle({ projectId: otherProjectId, title: 'Other' })
    expect((await listCycles(projectId)).map((cycle) => cycle.id)).toEqual([c1.id, c2.id])
    expect((await listCycles(otherProjectId)).map((cycle) => cycle.id)).toEqual([other.id])

    const updated = await updateCycle(
      c1.id,
      { title: 'Sprint 1 v2', status: 'active', endDate: '2026-01-25' },
      { expectedVersion: 1 },
    )
    expect(updated).toMatchObject({ title: 'Sprint 1 v2', endDate: '2026-01-25', version: 2 })
    await expect(
      updateCycle(c1.id, { title: 'conflict' }, { expectedVersion: 1 }),
    ).rejects.toThrow('版本冲突')
    await expect(
      updateCycle(c1.id, { startDate: null }),
    ).rejects.toThrow('必须同时填写或同时留空')
    await expect(
      updateCycle(c1.id, { startDate: '2026-02-01', endDate: '2026-01-01' }),
    ).rejects.toThrow('不能晚于结束日期')
    await expect(updateCycle('missing', { title: 'x' })).rejects.toThrow('周期不存在')

    // 非法输入
    await expect(createCycle({ projectId, title: ' ' })).rejects.toThrow('周期名称不能为空')
    await expect(createCycle({ projectId: 'missing', title: 'x' })).rejects.toThrow('项目不存在')
    await expect(
      createCycle({ projectId, title: 'x', startDate: '2026-01-01' }),
    ).rejects.toThrow('同时填写或同时留空')
    await expect(
      createCycle({ projectId, title: 'x', startDate: '2026-01-10', endDate: '2026-01-01' }),
    ).rejects.toThrow('不能晚于结束日期')
    await expect(
      createCycle({ projectId, title: 'x', startDate: '2026/01/01', endDate: '2026-01-02' }),
    ).rejects.toThrow('yyyy-mm-dd')
    await expect(createCycle({ projectId, title: 'x', status: 'paused' })).rejects.toThrow(
      '周期状态不合法',
    )
    await expect(createCycle({ projectId, title: 'x', leadId: 'missing' })).rejects.toThrow(
      '负责人不存在',
    )
  })

  it('enforces same-project guard and clears cycleId on delete', async () => {
    const cycle = await createCycle({ projectId, title: 'Cycle' })
    const otherCycle = await createCycle({ projectId: otherProjectId, title: 'Other' })
    const task = await createTask({ title: 'Task in cycle', projectId, cycleId: cycle.id }, 'u1')
    expect(task.cycleId).toBe(cycle.id)
    await assertCycleForTask(cycle.id, projectId)
    await expect(assertCycleForTask(otherCycle.id, projectId)).rejects.toThrow('不属于当前项目')
    await expect(assertCycleForTask(cycle.id, null)).rejects.toThrow('必须先为任务指定项目')

    // 一个任务只有一个 cycleId：更新覆盖为新值。
    const cycle2 = await createCycle({ projectId, title: 'Cycle 2' })
    const moved = await updateTask(task.id, { cycleId: cycle2.id }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    expect(moved.cycleId).toBe(cycle2.id)
    const cleared = await updateTask(task.id, { cycleId: null }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    expect(cleared.cycleId).toBeNull()

    await updateTask(task.id, { cycleId: cycle.id }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    await deleteCycle(cycle.id)
    expect(await getCycle(cycle.id)).toBeNull()
    const [stored] = await readTasks()
    expect(stored.cycleId).toBeNull()
    await expect(deleteCycle(cycle.id)).rejects.toThrow('周期不存在')
  })

  it('completes cycle keeping or migrating incomplete tasks and rejects bad targets', async () => {
    const c1 = await createCycle({ projectId, title: 'C1' })
    const c2 = await createCycle({ projectId, title: 'C2' })
    const otherCycle = await createCycle({ projectId: otherProjectId, title: 'Other' })
    const doneTask = await createTask({ title: 'Done', projectId, cycleId: c1.id }, 'u1')
    await updateTask(doneTask.id, { status: 'completed' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    const openTask = await createTask({ title: 'Open', projectId, cycleId: c1.id }, 'u1')
    const reviewTask = await createTask({ title: 'Review', projectId, cycleId: c1.id }, 'u1')
    await updateTask(reviewTask.id, { status: 'in_progress' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    await updateTask(reviewTask.id, { status: 'review' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    await updateTask(reviewTask.id, { status: 'review' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })

    await expect(completeCycle(c1.id, { migrateToCycleId: c1.id })).rejects.toThrow(
      '不能将任务迁移到当前',
    )
    await expect(completeCycle(c1.id, { migrateToCycleId: otherCycle.id })).rejects.toThrow(
      '目标周期不存在或不属于当前项目',
    )
    await expect(completeCycle(c1.id, { expectedVersion: 99 })).rejects.toThrow('版本冲突')

    const completed = await completeCycle(c1.id, { migrateToCycleId: c2.id, expectedVersion: 1 })
    expect(completed.status).toBe('completed')
    expect(completed.version).toBe(2)
    const tasks = await readTasks()
    expect(tasks.find((task) => task.id === doneTask.id)?.cycleId).toBe(c1.id)
    expect(tasks.find((task) => task.id === openTask.id)?.cycleId).toBe(c2.id)
    expect(tasks.find((task) => task.id === reviewTask.id)?.cycleId).toBe(c2.id)
    // 已完成周期不能再分配任务。
    await expect(assertCycleForTask(c1.id, projectId)).rejects.toThrow('已完成的周期不能分配任务')
    // 幂等完成。
    expect((await completeCycle(c1.id)).status).toBe('completed')
    // 目标周期已完成时拒绝迁移。
    await completeCycle(c2.id)
    const c3 = await createCycle({ projectId, title: 'C3' })
    const c4 = await createCycle({ projectId, title: 'C4' })
    await completeCycle(c3.id)
    const t3 = await createTask({ title: 'T3', projectId, cycleId: c4.id }, 'u1')
    await expect(completeCycle(c4.id, { migrateToCycleId: c3.id })).rejects.toThrow(
      '目标周期已完成',
    )
    expect(t3.cycleId).toBe(c4.id)
  })
})

describe('Cycle GraphQL API, progress and audit', () => {
  const createCycleMutation = `
    mutation($input: CreateCycleInput!) {
      createCycle(input: $input) { id projectId title status startDate endDate leadId version }
    }
  `
  const updateCycleMutation = `
    mutation($input: UpdateCycleInput!) {
      updateCycle(input: $input) { id title status endDate version }
    }
  `
  const completeCycleMutation = `
    mutation($id: ID!, $migrateToCycleId: ID, $expectedVersion: Int) {
      completeCycle(id: $id, migrateToCycleId: $migrateToCycleId, expectedVersion: $expectedVersion) {
        id status version
      }
    }
  `
  const deleteCycleMutation = `mutation($id: ID!) { deleteCycle(id: $id) }`
  const cyclesQuery = `
    query($projectId: ID!) {
      projectCycles(projectId: $projectId) {
        id projectId title description startDate endDate status leadId version
        progress { total todo inProgress review done percent }
      }
    }
  `
  const createTaskMutation = `
    mutation($input: CreateTaskInput!) {
      createTask(input: $input) { id title projectId cycleId }
    }
  `
  const updateTaskMutation = `
    mutation($input: UpdateTaskInput!) {
      updateTask(input: $input) { id cycleId }
    }
  `
  const taskQuery = `query($id: ID!) { task(id: $id) { id cycleId } }`

  it('supports GraphQL create/update/complete/delete, task cycleId assignment and audit', async () => {
    const alice = fakeContext('u1')
    const created = await runGql(createCycleMutation, alice, {
      input: {
        projectId,
        title: 'GraphQL Sprint',
        startDate: '2026-02-01',
        endDate: '2026-02-14',
        leadId: 'u2',
        status: 'active',
      },
    })
    expect(created.errors).toBeUndefined()
    const cycleId = created.data?.createCycle.id as string
    expect(created.data?.createCycle).toMatchObject({
      projectId,
      title: 'GraphQL Sprint',
      status: 'active',
      leadId: 'u2',
      version: 1,
    })

    // 创建带 cycleId 的任务；跨项目周期被拒绝。
    const otherCycle = await runGql(createCycleMutation, alice, {
      input: { projectId: otherProjectId, title: 'Other Cycle' },
    })
    const deniedTask = await runGql(createTaskMutation, alice, {
      input: { title: 'Cross project', projectId, cycleId: otherCycle.data?.createCycle.id },
    })
    expect(deniedTask.errors?.[0]?.message).toContain('不属于当前项目')
    const taskCreated = await runGql(createTaskMutation, alice, {
      input: { title: 'Cycle task', projectId, cycleId },
    })
    expect(taskCreated.errors).toBeUndefined()
    const taskId = taskCreated.data?.createTask.id as string
    expect(taskCreated.data?.createTask.cycleId).toBe(cycleId)
    expect((await runGql(taskQuery, alice, { id: taskId })).data?.task.cycleId).toBe(cycleId)

    // 更新任务：null 解除周期；项目变更时自动清空 cycleId。
    const cleared = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, cycleId: null },
    })
    expect(cleared.data?.updateTask.cycleId).toBeNull()
    await runGql(updateTaskMutation, alice, { input: { id: taskId, cycleId } })
    const movedProject = await runGql(updateTaskMutation, alice, {
      input: { id: taskId, projectId: otherProjectId },
    })
    expect(movedProject.data?.updateTask.cycleId).toBeNull()
    await runGql(updateTaskMutation, alice, { input: { id: taskId, projectId, cycleId } })

    // 进度实时派生。
    const list = await runGql(cyclesQuery, alice, { projectId })
    expect(list.errors).toBeUndefined()
    const gqlCycle = list.data?.projectCycles.find((item: { id: string }) => item.id === cycleId)
    expect(gqlCycle.progress).toEqual({
      total: 1,
      todo: 1,
      inProgress: 0,
      review: 0,
      done: 0,
      percent: 0,
    })
    await updateTask(taskId, { status: 'in_progress' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    await updateTask(taskId, { status: 'review' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    await updateTask(taskId, { status: 'completed' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    const progressAfter = (await runGql(cyclesQuery, alice, { projectId })).data?.projectCycles.find(
      (item: { id: string }) => item.id === cycleId,
    ).progress
    expect(progressAfter).toEqual({
      total: 1,
      todo: 0,
      inProgress: 0,
      review: 0,
      done: 1,
      percent: 100,
    })

    // 私有任务进度对不可见成员不计入。
    const privateTask = await createTask(
      {
        title: 'Private Cycle Task',
        projectId,
        visibility: 'private',
        visibleUserIds: ['u1'],
      },
      'u1',
    )
    await updateTask(privateTask.id, { cycleId }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    const aliceProgress = (await runGql(cyclesQuery, alice, { projectId })).data?.projectCycles.find(
      (item: { id: string }) => item.id === cycleId,
    ).progress
    expect(aliceProgress.total).toBe(2)
    const bobProgress = (await runGql(cyclesQuery, fakeContext('u2'), { projectId })).data?.projectCycles.find(
      (item: { id: string }) => item.id === cycleId,
    ).progress
    expect(bobProgress.total).toBe(1)

    // update / complete / delete + 审计。
    const updated = await runGql(updateCycleMutation, alice, {
      input: { id: cycleId, title: 'Renamed Sprint', endDate: '2026-02-20', expectedVersion: 1 },
    })
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateCycle).toMatchObject({
      title: 'Renamed Sprint',
      endDate: '2026-02-20',
      version: 2,
    })
    const completed = await runGql(completeCycleMutation, alice, {
      id: cycleId,
      expectedVersion: 2,
    })
    expect(completed.data?.completeCycle).toMatchObject({ status: 'completed', version: 3 })
    const deleted = await runGql(deleteCycleMutation, alice, { id: cycleId })
    expect(deleted.data?.deleteCycle).toBe(true)
    expect((await readTasks()).find((task) => task.id === taskId)?.cycleId).toBeNull()
    expect((await readTasks()).find((task) => task.id === privateTask.id)?.cycleId).toBeNull()

    const actions = (await listAuditEvents({ workspaceId, limit: 50 })).events.map((event) => event.action)
    expect(actions).toContain('cycle.created')
    expect(actions).toContain('cycle.updated')
    expect(actions).toContain('cycle.completed')
    expect(actions).toContain('cycle.deleted')
  })
})
