import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-status-update-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask, updateTask } from '../../server/tasks'
import { createMilestone } from '../../server/milestones'
import { listAuditEvents } from '../../server/audit'
import { listInboxNotifications } from '../../server/inbox'
import { tickProjectUpdateReminders } from '../../server/projectUpdateDraft'
import {
  applyProjectUpdateReminderPatch,
  buildProjectUpdateDraft,
  defaultProjectUpdateReminder,
} from '../../src/domain/projectUpdateDraft'
import { makeTask } from '../../src/domain/task'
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

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-status-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Status Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Status Test',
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
  projectId = (await createProject({ name: 'Status Project' })).id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P0-5 status update draft & reminders', () => {
  it('builds deterministic draft, infers health, highlights and reminder validation', () => {
    const now = new Date('2026-01-07T12:00:00.000Z')
    const tasks = [
      { ...makeTask('done', { title: 'Ship login', projectId }), status: 'completed' as const, completedAt: '2026-01-06T10:00:00.000Z' },
      { ...makeTask('overdue', { title: 'Write docs', dueDate: '2026-01-05', projectId }), status: 'in_progress' as const },
      { ...makeTask('review', { title: 'Review API', projectId }), status: 'review' as const },
      makeTask('blocked', { title: 'Blocked task', projectId, blockedBy: ['x'] }),
    ]
    const draft = buildProjectUpdateDraft({
      projectId,
      projectName: 'Status Project',
      tasks,
      milestones: [
        {
          id: 'm1',
          projectId,
          title: 'M1',
          description: '',
          targetDate: null,
          order: 0,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          version: 1,
          progress: { total: 1, todo: 0, inProgress: 0, review: 0, done: 1, percent: 100 },
        },
      ],
      now,
    })
    expect(draft.health).toBe('at_risk')
    expect(draft.source).toBe('deterministic')
    expect(draft.body).toContain('近期完成')
    expect(draft.body).toContain('Ship login')
    expect(draft.body).toContain('风险与阻塞')
    expect(draft.body).toContain('Write docs')
    expect(draft.highlights.join(' ')).toContain('已逾期')
    expect(draft.highlights.join(' ')).toContain('里程碑 1/1')
    expect(draft.stats.completedRecent).toBe(1)

    const offTrack = buildProjectUpdateDraft({
      projectId,
      tasks: [
        makeTask('o1', { title: 'O1', dueDate: '2026-01-01', projectId }),
        makeTask('o2', { title: 'O2', dueDate: '2026-01-01', projectId }),
        makeTask('o3', { title: 'O3', dueDate: '2026-01-01', projectId }),
      ],
      now,
    })
    expect(offTrack.health).toBe('off_track')

    const base = defaultProjectUpdateReminder(projectId)
    expect(base.enabled).toBe(false)
    const updated = applyProjectUpdateReminderPatch(base, { enabled: true, cron: '0 9 * * 1-5', timezone: 'Asia/Shanghai' })
    expect(updated).toMatchObject({ enabled: true, cron: '0 9 * * 1-5', timezone: 'Asia/Shanghai' })
    expect(() => applyProjectUpdateReminderPatch(base, { cron: 'bad' })).toThrow('cron')
    expect(() => applyProjectUpdateReminderPatch(base, { timezone: 'Not/AZone' })).toThrow('时区')
  })

  it('generates draft with visibility filtering, saves reminder and ticks inbox notification', async () => {
    const owner = context('u1')
    const bob = context('u2')
    const overdue = await createTask(
      { title: 'Visible overdue', projectId, dueDate: '2026-01-05' },
      'u1',
    )
    const privateTask = await createTask(
      { title: 'Bob secret task', projectId, reporterId: 'u2', visibility: 'private', visibleUserIds: [] },
      'u2',
    )
    const done = await createTask({ title: 'Completed item', projectId }, 'u1')
    await updateTask(done.id, { status: 'completed' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
    const milestone = await createMilestone({ projectId, title: 'Launch' })
    expect(milestone.id).toBeTruthy()
    expect(overdue.id).toBeTruthy()
    expect(privateTask.id).toBeTruthy()

    const draftQuery = `query($projectId: ID!) {
      projectUpdateDraft(projectId: $projectId) { projectId health body highlights source stats }
    }`
    const ownerDraft = await runGql(draftQuery, owner, { projectId })
    expect(ownerDraft.errors).toBeUndefined()
    expect(ownerDraft.data?.projectUpdateDraft.body).toContain('Visible overdue')
    expect(ownerDraft.data?.projectUpdateDraft.body).not.toContain('Bob secret task')
    expect(ownerDraft.data?.projectUpdateDraft.body).toContain('Completed item')

    const bobDraft = await runGql(draftQuery, bob, { projectId })
    expect(bobDraft.errors).toBeUndefined()
    expect(bobDraft.data?.projectUpdateDraft.body).toContain('Bob secret task')

    const invalid = await runGql(
      `mutation($input: UpdateProjectUpdateReminderInput!) { updateProjectUpdateReminder(input: $input) { enabled cron timezone } }`,
      owner,
      { input: { projectId, enabled: true, cron: 'not a cron' } },
    )
    expect(invalid.errors?.[0]?.message).toContain('cron')

    const saved = await runGql(
      `mutation($input: UpdateProjectUpdateReminderInput!) { updateProjectUpdateReminder(input: $input) { projectId enabled cron timezone } }`,
      owner,
      { input: { projectId, enabled: true, cron: '0 9 * * *', timezone: 'UTC' } },
    )
    expect(saved.errors).toBeUndefined()
    expect(saved.data?.updateProjectUpdateReminder).toMatchObject({
      projectId,
      enabled: true,
      cron: '0 9 * * *',
      timezone: 'UTC',
    })

    const now = new Date('2026-01-05T09:00:15.000Z')
    const tick = await tickProjectUpdateReminders(now)
    expect(tick.triggered).toContain(projectId)
    const inbox = await listInboxNotifications('u1')
    expect(inbox.some((item) => item.kind === 'project_update_reminder' && item.projectId === projectId)).toBe(true)
    // 同一分钟不重复提醒。
    expect((await tickProjectUpdateReminders(now)).triggered).not.toContain(projectId)

    const audit = await listAuditEvents({ workspaceId, limit: 30 })
    expect(audit.events.map((event) => event.action)).toEqual(
      expect.arrayContaining(['project_update.reminder_updated', 'project_update.reminder_triggered']),
    )
  })
})
