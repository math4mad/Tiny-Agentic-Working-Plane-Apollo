import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-recurring-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, readTasks, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { tickTaskRecurrences } from '../../server/taskRecurrences'
import { computeNextRunAt, buildRecurringTaskDraft } from '../../src/domain/taskRecurrence'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

// dummy alias to avoid importing nonexistent name in production build (replaced below)

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
function makeUser() {
  return { id: 'u1', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null, passwordSalt: 'x', passwordHash: 'x' }
}
function context(): GraphQLContext {
  const user = makeUser()
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}
async function runGql(source: string, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: context(), variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}
beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-recurring-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Recurring Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser()] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Recurring Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  projectId = (await createProject({ name: 'Recurring Project' })).id
})
afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P1-16 Recurring Tasks', () => {
  it('computes next run from cron/frequency', () => {
    const next = computeNextRunAt('0 9 * * *', 'UTC', new Date('2026-01-05T08:30:00.000Z'))
    expect(next).toBe('2026-01-05T09:00:00.000Z')
    const weekly = computeNextRunAt('0 9 * * 1', 'UTC', new Date('2026-01-05T09:00:00.000Z'))
    expect(weekly).toBe('2026-01-12T09:00:00.000Z')
    expect(computeNextRunAt('bad', 'UTC', new Date())).toBeNull()
    const draft = buildRecurringTaskDraft({ title: 'T', notes: 'N', projectId: 'p', priority: 'high', tags: ['x'], assigneeId: null }, '2026-01-05')
    expect(draft).toMatchObject({ title: 'T', projectId: 'p', priority: 'high', tags: ['x'], dueDate: '2026-01-05', origin: 'import' })
  })

  it('creates, updates, runs, ticks and deletes recurrence rules via GraphQL/service with audit', async () => {
    const created = await runGql(
      `mutation($input: CreateTaskRecurrenceInput!) { createTaskRecurrence(input: $input) { id name cron timezone frequency enabled nextRunAt template { title tags priority projectId } version } }`,
      { input: { name: '每周同步', frequency: 'weekly', timezone: 'UTC', template: { title: '周会准备', notes: '整理议程', projectId, priority: 'high', tags: ['ops'] } } },
    )
    expect(created.errors).toBeUndefined()
    const rule = created.data?.createTaskRecurrence
    expect(rule.cron).toBe('0 9 * * 1')
    expect(rule.nextRunAt).toContain('T09:00:00.000Z')

    const ran = await runGql(`mutation($id: ID!) { runTaskRecurrence(id: $id) { taskId recurrence { version nextRunAt lastCreatedTaskId } } }`, { id: rule.id })
    expect(ran.errors).toBeUndefined()
    const createdTaskId = ran.data?.runTaskRecurrence.taskId
    const task = (await readTasks()).find((item) => item.id === createdTaskId)
    expect(task).toMatchObject({ title: '周会准备', projectId, priority: 'high', tags: ['ops'] })

    // tick：nextRunAt 在未来时不触发；把 nextRunAt 改到过去后触发一次。
    expect((await tickTaskRecurrences(new Date('2026-01-01T00:00:00.000Z'))).triggered).toHaveLength(0)
    const updated = await runGql(
      `mutation($input: UpdateTaskRecurrenceInput!) { updateTaskRecurrence(input: $input) { id nextRunAt enabled version } }`,
      { input: { id: rule.id, expectedVersion: 2, nextRunAt: '2026-01-01T00:00:00.000Z', enabled: true } },
    )
    expect(updated.errors).toBeUndefined()
    const tick = await tickTaskRecurrences(new Date('2026-01-02T00:00:00.000Z'))
    expect(tick.triggered).toEqual([rule.id])
    expect((await readTasks()).filter((item) => item.title === '周会准备')).toHaveLength(2)

    const listed = await runGql(`query($projectId: ID) { taskRecurrences(projectId: $projectId) { id } }`, { projectId })
    expect(listed.data?.taskRecurrences).toHaveLength(1)
    const deleted = await runGql(`mutation($id: ID!) { deleteTaskRecurrence(id: $id) }`, { id: rule.id })
    expect(deleted.data?.deleteTaskRecurrence).toBe(true)
    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((e) => e.action)).toEqual(expect.arrayContaining(['task_recurrence.created', 'task_recurrence.run', 'task_recurrence.updated', 'task_recurrence.deleted']))
  })
})
