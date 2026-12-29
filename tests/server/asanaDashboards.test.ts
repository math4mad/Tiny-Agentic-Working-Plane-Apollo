import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-dashboards-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask, updateTask } from '../../server/tasks'
import { listAuditEvents } from '../../server/audit'
import { buildDashboardData, type Dashboard } from '../../src/domain/dashboard'
import { makeTask } from '../../src/domain/task'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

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
  workspaceId = `ws-asana-dash-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Dash Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Dash Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  projectId = (await createProject({ name: 'Dash Project' })).id
  const done = await createTask({ title: 'Done', projectId, priority: 'high', estimate: '2h' }, 'u1')
  await updateTask(done.id, { status: 'completed' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
  await createTask({ title: 'Open overdue', projectId, priority: 'high', dueDate: '2026-01-01' }, 'u1')
  await createTask({ title: 'Open low', projectId, priority: 'low' }, 'u1')
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P1-10 Reporting Dashboards', () => {
  it('aggregates six chart types with metrics and grouping', () => {
    const tasks = [
      { ...makeTask('t1', { title: 'A', projectId, priority: 'high', estimate: '2h' }), status: 'completed' as const },
      { ...makeTask('t2', { title: 'B', projectId, priority: 'high', dueDate: '2026-01-01' }), status: 'open' as const },
      { ...makeTask('t3', { title: 'C', projectId, priority: 'low' }), status: 'open' as const },
    ]
    const base: Dashboard = { id: 'd1', name: 'D', description: '', projectId: null, widgets: [], createdBy: 'u1', createdAt: '', updatedAt: '', version: 1 }
    const dashboard: Dashboard = {
      ...base,
      widgets: [
        { id: 'w1', title: 'status', type: 'column', metric: 'taskCount', groupBy: 'status', projectId: null },
        { id: 'w2', title: 'priority', type: 'donut', metric: 'completionRate', groupBy: 'priority', projectId: null },
        { id: 'w3', title: 'number', type: 'number', metric: 'overdue', groupBy: 'none', projectId: null },
        { id: 'w4', title: 'estimate', type: 'lollipop', metric: 'estimateMinutes', groupBy: 'priority', projectId: null },
        { id: 'w5', title: 'line', type: 'line', metric: 'taskCount', groupBy: 'priority', projectId: null },
        { id: 'w6', title: 'burn', type: 'burnUp', metric: 'taskCount', groupBy: 'priority', projectId: null },
      ],
    }
    const data = buildDashboardData(dashboard, tasks, { now: new Date('2026-01-05T12:00:00.000Z') })
    expect(data.widgets.map((w) => w.type)).toEqual(['column', 'donut', 'number', 'lollipop', 'line', 'burnUp'])
    expect(data.widgets[0].series.find((p) => p.label === 'completed')?.value).toBe(1)
    expect(data.widgets[1].series.find((p) => p.label === 'high')?.value).toBe(50)
    expect(data.widgets[2].total).toBe(1)
    expect(data.widgets[3].series.find((p) => p.label === 'high')?.value).toBe(120)
  })

  it('supports GraphQL CRUD, data aggregation, optimistic lock and audit', async () => {
    const owner = context('u1')
    const created = await runGql(
      `mutation($input: CreateDashboardInput!) { createDashboard(input: $input) { id name version widgets { id title type metric groupBy } } }`,
      owner,
      {
        input: {
          name: '交付看板',
          projectId,
          widgets: [
            { title: '按状态任务数', type: 'column', metric: 'taskCount', groupBy: 'status' },
            { title: '完成率数字', type: 'number', metric: 'completionRate', groupBy: 'none' },
          ],
        },
      },
    )
    expect(created.errors).toBeUndefined()
    const dash = created.data?.createDashboard
    expect(dash).toMatchObject({ name: '交付看板', version: 1 })
    expect(dash.widgets).toHaveLength(2)

    const data = await runGql(
      `query($id: ID!) { dashboardData(id: $id) { name widgets { title type total series { label value } } } }`,
      context('u2'),
      { id: dash.id },
    )
    expect(data.errors).toBeUndefined()
    const statusWidget = data.data?.dashboardData.widgets[0]
    expect(statusWidget.series.find((p: any) => p.label === 'completed')?.value).toBe(1)
    expect(data.data?.dashboardData.widgets[1].total).toBe(33)

    const updated = await runGql(
      `mutation($input: UpdateDashboardInput!) { updateDashboard(input: $input) { id name version } }`,
      owner,
      { input: { id: dash.id, expectedVersion: 1, name: '交付看板 v2' } },
    )
    expect(updated.data?.updateDashboard).toMatchObject({ name: '交付看板 v2', version: 2 })
    const stale = await runGql(
      `mutation($input: UpdateDashboardInput!) { updateDashboard(input: $input) { id } }`,
      owner,
      { input: { id: dash.id, expectedVersion: 1, name: '冲突' } },
    )
    expect(stale.errors?.[0]?.message).toContain('版本冲突')

    const listed = await runGql(`query($projectId: ID) { dashboards(projectId: $projectId) { id } }`, owner, { projectId })
    expect(listed.data?.dashboards.map((d: any) => d.id)).toContain(dash.id)
    const deleted = await runGql(`mutation($id: ID!) { deleteDashboard(id: $id) }`, owner, { id: dash.id })
    expect(deleted.data?.deleteDashboard).toBe(true)
    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((e) => e.action)).toEqual(expect.arrayContaining(['dashboard.created', 'dashboard.updated', 'dashboard.deleted']))
  })
})
