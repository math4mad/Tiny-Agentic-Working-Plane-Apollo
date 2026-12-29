import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-inbox-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import { notifyTaskEvent, listInboxNotifications } from '../../server/inbox'
import { listAuditEvents } from '../../server/audit'
import {
  isWithinQuietHours,
  normalizeNotificationPreference,
  normalizeQuietHoursRange,
  quietHoursEndIso,
} from '../../src/domain/notificationPreference'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user =
    userId === 'u1'
      ? { id: 'u1', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
      : { id: 'u2', username: 'bob', name: 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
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
  workspaceId = `ws-asana-inbox-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Inbox Test' })
  setDefaultWorkspaceRuntime(runtime)
  const users = ['u1', 'u2'].map((id) => ({
    id,
    username: id === 'u1' ? 'alice' : 'bob',
    name: id === 'u1' ? 'Alice' : 'Bob',
    passwordSalt: 'x',
    passwordHash: 'x',
    role: 'member',
    disabledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  }))
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Inbox Test',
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
  projectId = (await createProject({ name: 'Asana Inbox Project' })).id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

const NOTIFICATION_FIELDS = `id kind title archivedAt bookmarkedAt readAt taskId projectId`

async function seedNotification(): Promise<{ taskId: string; notificationId: string }> {
  const task = await createTask(
    { title: 'Review me', projectId, assigneeId: 'u2' },
    'u1',
  )
  const created = await notifyTaskEvent({
    task,
    kind: 'task_assigned',
    title: '任务已分配：Review me',
    summary: '状态 open',
    actorKind: 'human',
    actorName: 'Alice',
    excludeUserId: 'u1',
    dedupeKey: `task_assigned:${task.id}`,
  })
  const notification = created.find((item) => item.userId === 'u2')
  if (!notification) throw new Error('notification not created')
  return { taskId: task.id, notificationId: notification.id }
}

describe('Asana P0-2 actionable inbox', () => {
  it('validates and evaluates quiet hours including cross-midnight range', () => {
    expect(normalizeQuietHoursRange('22:00', '8:00')).toEqual({ start: '22:00', end: '08:00' })
    expect(() => normalizeQuietHoursRange('22:00', null)).toThrow('同时设置')
    const pref = normalizeNotificationPreference({
      quietHoursStart: '22:00',
      quietHoursEnd: '08:00',
    })
    const at23 = new Date(2026, 0, 7, 23, 0, 0)
    const at7 = new Date(2026, 0, 7, 7, 0, 0)
    const at12 = new Date(2026, 0, 7, 12, 0, 0)
    expect(isWithinQuietHours(pref, at23)).toBe(true)
    expect(isWithinQuietHours(pref, at7)).toBe(true)
    expect(isWithinQuietHours(pref, at12)).toBe(false)
    expect(quietHoursEndIso(pref, at23)).toBe(new Date(2026, 0, 8, 8, 0, 0).toISOString())
    expect(quietHoursEndIso(pref, at12)).toBeNull()
  })

  it('archives/bookmarks notifications, filters archived, bulk archives and audits', async () => {
    const bob = context('u2')
    const { notificationId } = await seedNotification()
    const inboxQuery = `query($filter: InboxFilterInput) { inbox(filter: $filter) { ${NOTIFICATION_FIELDS} } }`
    const initial = await runGql(inboxQuery, bob)
    expect(initial.data?.inbox).toHaveLength(1)
    expect(initial.data?.inbox[0]).toMatchObject({ archivedAt: null, bookmarkedAt: null })

    const bookmarked = await runGql(
      `mutation($id: ID!) { bookmarkNotification(id: $id) { id bookmarkedAt } }`,
      bob,
      { id: notificationId },
    )
    expect(bookmarked.data?.bookmarkNotification.bookmarkedAt).toBeTruthy()
    expect((await runGql(inboxQuery, bob, { filter: { bookmarkedOnly: true } })).data?.inbox).toHaveLength(1)

    const archived = await runGql(
      `mutation($id: ID!) { archiveNotification(id: $id) { id archivedAt } }`,
      bob,
      { id: notificationId },
    )
    expect(archived.data?.archiveNotification.archivedAt).toBeTruthy()
    expect((await runGql(inboxQuery, bob)).data?.inbox).toHaveLength(0)
    expect((await runGql(inboxQuery, bob, { filter: { archivedOnly: true } })).data?.inbox).toHaveLength(1)
    expect(
      (await runGql(inboxQuery, bob, { filter: { includeArchived: true } })).data?.inbox,
    ).toHaveLength(1)

    // 他人不能操作我的通知。
    const stranger = await runGql(
      `mutation($id: ID!) { archiveNotification(id: $id) { id } }`,
      context('u1'),
      { id: notificationId },
    )
    expect(stranger.errors?.[0]?.message).toContain('通知不存在')

    // 取消归档后可再次批量归档。
    await runGql(`mutation($id: ID!) { archiveNotification(id: $id, archived: false) { id } }`, bob, { id: notificationId })
    const bulk = await runGql(`mutation { archiveAllNotifications }`, bob)
    expect(bulk.data?.archiveAllNotifications).toBe(1)
    expect(await listInboxNotifications('u2')).toHaveLength(0)
    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'inbox.notification_bookmarked',
        'inbox.notification_archived',
        'inbox.notifications_archived',
      ]),
    )
  })

  it('persists quiet hours preferences and replies / creates follow-up task from notification', async () => {
    const bob = context('u2')
    const { taskId, notificationId } = await seedNotification()

    const prefs = await runGql(
      `mutation($input: UpdateNotificationPreferenceInput!) {
        updateNotificationPreferences(input: $input) { quietHoursStart quietHoursEnd }
      }`,
      bob,
      { input: { quietHoursStart: '22:00', quietHoursEnd: '08:00' } },
    )
    expect(prefs.data?.updateNotificationPreferences).toEqual({
      quietHoursStart: '22:00',
      quietHoursEnd: '08:00',
    })
    const badPrefs = await runGql(
      `mutation($input: UpdateNotificationPreferenceInput!) { updateNotificationPreferences(input: $input) { quietHoursStart } }`,
      bob,
      { input: { quietHoursStart: '22:00', quietHoursEnd: null } },
    )
    expect(badPrefs.errors?.[0]?.message).toContain('同时设置')

    const reply = await runGql(
      `mutation($id: ID!, $body: String!) {
        replyToNotification(id: $id, body: $body) { id taskId body authorId }
      }`,
      bob,
      { id: notificationId, body: '收到，马上处理' },
    )
    expect(reply.errors).toBeUndefined()
    expect(reply.data?.replyToNotification).toMatchObject({
      taskId,
      body: '收到，马上处理',
      authorId: 'u2',
    })

    const followUp = await runGql(
      `mutation($id: ID!) {
        createFollowUpTaskFromNotification(id: $id) { id title projectId parentId status }
      }`,
      bob,
      { id: notificationId },
    )
    expect(followUp.errors).toBeUndefined()
    expect(followUp.data?.createFollowUpTaskFromNotification).toMatchObject({
      title: '跟进：任务已分配：Review me',
      projectId,
      parentId: taskId,
      status: 'open',
    })
    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((event) => event.action)).toEqual(
      expect.arrayContaining(['inbox.notification_replied', 'inbox.follow_up_created']),
    )
  })
})
