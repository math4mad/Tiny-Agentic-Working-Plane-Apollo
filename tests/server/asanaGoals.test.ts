import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-goals-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask, updateTask } from '../../server/tasks'
import { listAuditEvents } from '../../server/audit'
import { computeGoalProgress, keyResultPercent, normalizeKeyResults } from '../../src/domain/goal'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

function makeUser(id: 'u1' | 'u2') {
  return {
    id,
    username: id === 'u1' ? 'alice' : 'bob',
    name: id === 'u1' ? 'Alice' : 'Bob',
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
    passwordSalt: 'x',
    passwordHash: 'x',
  }
}
function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user = makeUser(userId)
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
async function runGql(source: string, ctx: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: ctx, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

const GOAL_FIELDS = `id title description status priority ownerId periodStart periodEnd parentId projectIds milestoneIds initiativeIds progress version keyResults { id title current target unit percent }`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-goals-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Goals Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Goals Test',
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
  projectId = (await createProject({ name: 'Goal Project' })).id
  const t1 = await createTask({ title: 'Done', projectId }, 'u1')
  await updateTask(t1.id, { status: 'completed' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
  await createTask({ title: 'Open', projectId }, 'u1')
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P1-9 Goals / OKR', () => {
  it('domain helpers compute KR and goal progress', () => {
    const krs = normalizeKeyResults([
      { title: 'A', current: 3, target: 10, unit: '个' },
      { title: 'B', current: 1, target: 2, unit: '' },
    ])
    expect(krs).toHaveLength(2)
    expect(keyResultPercent(krs[0])).toBe(30)
    expect(keyResultPercent(krs[1])).toBe(50)
    expect(computeGoalProgress({ keyResults: krs, projectIds: [] })).toBe(40)
    expect(computeGoalProgress({ keyResults: [], projectIds: ['p1', 'p2'] }, { p1: 100, p2: 50 })).toBe(75)
    expect(() => normalizeKeyResults([{ title: 'Bad', target: 0 }])).toThrow('非零')
  })

  it('creates/updates goals with KR progress, auto project progress, cycle guard and audit', async () => {
    const owner = context('u1')
    const member = context('u2')
    const createMutation = `mutation($input: CreateGoalInput!) { createGoal(input: $input) { ${GOAL_FIELDS} } }`
    const updateMutation = `mutation($input: UpdateGoalInput!) { updateGoal(input: $input) { ${GOAL_FIELDS} } }`

    const created = await runGql(createMutation, owner, {
      input: {
        title: '提升交付效率',
        description: '季度 OKR',
        status: 'active',
        priority: 'high',
        periodStart: '2026-01-01',
        periodEnd: '2026-03-31',
        projectIds: [projectId],
        keyResults: [
          { title: '发布频率', current: 3, target: 10, unit: '次' },
          { title: '满意度', current: 1, target: 2, unit: '' },
        ],
      },
    })
    expect(created.errors).toBeUndefined()
    const goal = created.data?.createGoal
    expect(goal).toMatchObject({ title: '提升交付效率', status: 'active', progress: 40, version: 1 })
    expect(goal.keyResults[0].percent).toBe(30)

    // 无 KR 时按关联项目完成率自动推导（1/2 = 50%）。
    const auto = await runGql(createMutation, owner, {
      input: { title: '项目进度目标', status: 'active', projectIds: [projectId] },
    })
    expect(auto.data?.createGoal.progress).toBe(50)

    const updated = await runGql(updateMutation, owner, {
      input: {
        id: goal.id,
        expectedVersion: 1,
        keyResults: [{ id: goal.keyResults[0].id, title: '发布频率', current: 10, target: 10, unit: '次' }],
        status: 'completed',
      },
    })
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateGoal).toMatchObject({ status: 'completed', progress: 100, version: 2 })

    // 版本冲突与父子循环。
    const stale = await runGql(updateMutation, owner, { input: { id: goal.id, expectedVersion: 1, title: 'x' } })
    expect(stale.errors?.[0]?.message).toContain('版本冲突')
    const child = await runGql(createMutation, owner, { input: { title: '子目标', parentId: goal.id } })
    const cycle = await runGql(updateMutation, owner, { input: { id: goal.id, parentId: child.data?.createGoal.id } })
    expect(cycle.errors?.[0]?.message).toContain('循环')

    // 成员无写权限；owner 可查询并筛选。
    const denied = await runGql(createMutation, member, { input: { title: '无权限' } })
    expect(denied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const listed = await runGql(`query($projectId: ID) { goals(projectId: $projectId) { ${GOAL_FIELDS} } }`, member, { projectId })
    expect(listed.errors).toBeUndefined()
    expect(listed.data?.goals.map((item: any) => item.title)).toEqual(
      expect.arrayContaining(['提升交付效率', '项目进度目标']),
    )

    const deleted = await runGql(`mutation($id: ID!) { deleteGoal(id: $id) }`, owner, { id: goal.id })
    expect(deleted.data?.deleteGoal).toBe(true)
    const afterDelete = await runGql(`query($id: ID!) { goal(id: $id) { id parentId } }`, owner, { id: child.data?.createGoal.id })
    expect(afterDelete.data?.goal.parentId).toBeNull()

    const audit = await listAuditEvents({ workspaceId, limit: 30 })
    expect(audit.events.map((event) => event.action)).toEqual(
      expect.arrayContaining(['goal.created', 'goal.updated', 'goal.deleted']),
    )
  })
})
