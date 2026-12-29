import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-timeline-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import { listAuditEvents } from '../../server/audit'
import { buildTimeline, taskDateRange, validateDependencyReschedule } from '../../src/domain/timeline'
import { makeTask } from '../../src/domain/task'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectA: string
let projectB: string
let taskA: string
let taskB: string

function makeUser(id: 'u1' | 'u2') {
  return { id, username: id === 'u1' ? 'alice' : 'bob', name: id === 'u1' ? 'Alice' : 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null, passwordSalt: 'x', passwordHash: 'x' }
}
function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user = makeUser(userId)
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}
async function runGql(source: string, ctx: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: ctx, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-timeline-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Timeline Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Timeline Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  projectA = (await createProject({ name: 'Timeline A' })).id
  projectB = (await createProject({ name: 'Timeline B' })).id
  const b = await createTask({ title: '前置任务 B', projectId: projectB, dueDate: '2026-02-10' }, 'u1')
  taskB = b.id
  const a = await createTask({ title: '后续任务 A', projectId: projectA, dueDate: '2026-02-20', blockedBy: [taskB] }, 'u1')
  taskA = a.id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P1-12 Timeline & cross-project dependencies', () => {
  it('domain timeline derives ranges, cross-project edges and dependency reschedule checks', () => {
    const now = new Date('2026-02-01T12:00:00.000Z')
    const b = { ...makeTask('b', { title: 'B', projectId: projectB, dueDate: '2026-02-10' }), createdAt: '2026-02-01T00:00:00.000Z' }
    const a = { ...makeTask('a', { title: 'A', projectId: projectA, dueDate: '2026-02-20', blockedBy: ['b'] }), createdAt: '2026-02-02T00:00:00.000Z' }
    expect(taskDateRange(a)).toEqual({ startDate: '2026-02-02', endDate: '2026-02-20' })
    const report = buildTimeline({ tasks: [a], allTasks: [a, b], visibleTaskIds: new Set(['a', 'b']), now })
    expect(report.bars[0].dependencies).toEqual(['b'])
    expect(report.edges).toEqual([{ fromTaskId: 'b', toTaskId: 'a', crossProject: true }])
    const visible = new Set(['a', 'b'])
    expect(() => validateDependencyReschedule(a, '2026-02-05', [a, b], visible)).toThrow('早于前置依赖')
    expect(() => validateDependencyReschedule(b, '2026-02-25', [a, b], visible)).toThrow('晚于后续依赖')
    expect(() => validateDependencyReschedule(a, '2026-02-25', [a, b], visible)).not.toThrow()
  })

  it('GraphQL projectTimeline / portfolioTimeline and reschedule dependency guard', async () => {
    const query = `query($projectId: ID!) { projectTimeline(projectId: $projectId) { today bars { taskId title dependencies blockedByOpen startDate endDate } edges { fromTaskId toTaskId crossProject } } }`
    const timeline = await runGql(query, context('u1'), { projectId: projectA })
    expect(timeline.errors).toBeUndefined()
    expect(timeline.data?.projectTimeline.bars).toHaveLength(1)
    expect(timeline.data?.projectTimeline.bars[0].dependencies).toEqual([taskB])
    expect(timeline.data?.projectTimeline.bars[0].blockedByOpen).toEqual([taskB])
    expect(timeline.data?.projectTimeline.edges).toEqual([
      { fromTaskId: taskB, toTaskId: taskA, crossProject: true },
    ])
    const portfolio = await runGql(
      `query($projectIds: [ID!]) { portfolioTimeline(projectIds: $projectIds) { bars { taskId } edges { fromTaskId toTaskId crossProject } } }`,
      context('u1'),
      { projectIds: [projectA, projectB] },
    )
    expect(portfolio.data?.portfolioTimeline.bars.map((b: any) => b.taskId).sort()).toEqual([taskA, taskB].sort())
    expect(portfolio.data?.portfolioTimeline.edges[0].crossProject).toBe(true)

    const badDate = await runGql(
      `mutation($taskId: ID!, $dueDate: String) { rescheduleTimelineTask(taskId: $taskId, dueDate: $dueDate) { id dueDate } }`,
      context('u1'),
      { taskId: taskA, dueDate: '2026-02-05' },
    )
    expect(badDate.errors?.[0]?.message).toContain('早于前置依赖')
    const ok = await runGql(
      `mutation($taskId: ID!, $dueDate: String) { rescheduleTimelineTask(taskId: $taskId, dueDate: $dueDate) { id dueDate version } }`,
      context('u1'),
      { taskId: taskA, dueDate: '2026-02-25' },
    )
    expect(ok.errors).toBeUndefined()
    expect(ok.data?.rescheduleTimelineTask.dueDate).toBe('2026-02-25')
    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((e) => e.action)).toContain('task.timeline_rescheduled')
  })
})
