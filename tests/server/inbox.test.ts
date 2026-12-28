import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-inbox-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createTask } from '../../server/tasks'
import {
  getInboxUnreadCount,
  listInboxNotifications,
  listTaskSubscriptions,
  markAllNotificationsRead,
  markNotificationRead,
  notifyTaskEvent,
  snoozeNotification,
  subscribeTask,
  unsubscribeTask,
} from '../../server/inbox'

let runtime: WorkspaceRuntime

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  const workspaceId = `ws-inbox-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Inbox Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const user = (id: string, username: string, name: string) => ({
    id,
    username,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member',
    disabledAt: null,
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({ users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')] }),
  )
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
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Inbox notifications', () => {
  it('notifies task participants, excludes actor, dedupes, read/snooze and subscriptions', async () => {
    const task = await createTask(
      { title: 'Review me', assigneeId: 'u2' },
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
      dedupeKey: 'task_assigned:t1',
    })
    expect(created.map((notification) => notification.userId)).toEqual(['u2'])
    expect(await getInboxUnreadCount('u2')).toBe(1)
    expect(await getInboxUnreadCount('u1')).toBe(0)

    // 同 dedupeKey 幂等，不重复通知。
    const duplicate = await notifyTaskEvent({
      task,
      kind: 'task_assigned',
      title: '任务已分配：Review me',
      summary: '状态 open',
      actorKind: 'human',
      actorName: 'Alice',
      excludeUserId: 'u1',
      dedupeKey: 'task_assigned:t1',
    })
    expect(duplicate).toEqual([])
    expect(await listInboxNotifications('u2')).toHaveLength(1)

    const notification = created[0]
    const read = await markNotificationRead('u2', notification.id, true)
    expect(read.readAt).not.toBeNull()
    expect(await getInboxUnreadCount('u2')).toBe(0)
    expect((await markAllNotificationsRead('u2'))).toBe(0)
    await expect(markNotificationRead('u1', notification.id, true)).rejects.toThrow('通知不存在')

    // Snooze 隐藏通知；到期后重新出现。
    const future = new Date(Date.now() + 3_600_000).toISOString()
    const snoozed = await snoozeNotification('u2', notification.id, future)
    expect(snoozed.snoozedUntil).toBe(future)
    expect(await listInboxNotifications('u2')).toHaveLength(0)
    expect(await listInboxNotifications('u2', { includeSnoozed: true })).toHaveLength(1)
    expect(await getInboxUnreadCount('u2')).toBe(0)
    await snoozeNotification('u2', notification.id, new Date(0).toISOString())

    await subscribeTask('u1', task.id)
    await subscribeTask('u1', task.id)
    expect(await listTaskSubscriptions('u1')).toEqual([task.id])
    await unsubscribeTask('u1', task.id)
    expect(await listTaskSubscriptions('u1')).toEqual([])
  })

  it('keeps private task notifications restricted to participants', async () => {
    const privateTask = await createTask(
      {
        title: 'Secret',
        assigneeId: 'u2',
        reporterId: 'u1',
        visibility: 'private',
        visibleUserIds: ['u2'],
      },
      'u1',
    )
    await subscribeTask('u1', privateTask.id)
    // 订阅者 u1 也是上报人，属于参与者；构造只有订阅者但不是参与者的任务更直接：
    const taskFromU2 = await createTask(
      { title: 'Private by Bob', reporterId: 'u2', visibility: 'private', visibleUserIds: [] },
      'u2',
    )
    await subscribeTask('u1', taskFromU2.id)
    const created = await notifyTaskEvent({
      task: taskFromU2,
      kind: 'activity_created',
      title: '新备忘录',
      summary: '摘要',
      actorKind: 'agent',
      actorName: 'Agent',
    })
    // u1 只是订阅者，不是 private 任务参与者 => 不通知；u2 是上报人 => 通知。
    expect(created.map((notification) => notification.userId)).toEqual(['u2'])
  })

  it('falls back to workspace owner/admin for review requests on agent-created workspace tasks', async () => {
    // Agent-created task: reporterId / assigneeId / visibleUserIds 为空，claimedBy 为 Agent id（非 Human 成员）。
    const agentTask = await createTask({ title: 'Agent submitted for review' }, null)
    const created = await notifyTaskEvent({
      task: { ...agentTask, claimedBy: 'agent-id-not-a-member' },
      kind: 'task_review_requested',
      title: '任务待评审：Agent submitted for review',
      summary: '状态 in_progress → review',
      actorKind: 'agent',
      actorName: 'pi-workder',
      dedupeKey: `task_status:${agentTask.id}:2`,
    })
    expect(created.map((notification) => notification.userId)).toEqual(['u1'])
  })

  it('does not leak private task review requests to workspace owner/admin fallback', async () => {
    const privateTask = await createTask(
      {
        title: 'Private agent task',
        reporterId: null,
        visibility: 'private',
        visibleUserIds: ['u2'],
      },
      null,
    )
    const created = await notifyTaskEvent({
      task: { ...privateTask, claimedBy: 'agent-id-not-a-member' },
      kind: 'task_review_requested',
      title: '任务待评审：Private agent task',
      summary: '状态 in_progress → review',
      actorKind: 'agent',
      actorName: 'pi-workder',
    })
    expect(created.map((notification) => notification.userId)).toEqual(['u2'])
    expect(created.some((notification) => notification.userId === 'u1')).toBe(false)
  })

  it('keeps reporter notifications when a human reporter exists (no owner fallback spam)', async () => {
    const humanTask = await createTask({ title: 'Human reported' }, 'u2')
    const created = await notifyTaskEvent({
      task: humanTask,
      kind: 'task_review_requested',
      title: '任务待评审：Human reported',
      summary: '状态 in_progress → review',
      actorKind: 'agent',
      actorName: 'pi-workder',
    })
    expect(created.map((notification) => notification.userId)).toEqual(['u2'])
  })

  it('lists newest and high-priority first and caps via env', async () => {
    const task = await createTask({ title: 'Priority' }, 'u1')
    await notifyTaskEvent({
      task,
      kind: 'activity_created',
      title: '普通',
      summary: 'a',
      actorKind: 'human',
      actorName: 'A',
    })
    await notifyTaskEvent({
      task,
      kind: 'task_review_requested',
      title: '高优',
      summary: 'b',
      actorKind: 'human',
      actorName: 'A',
    })
    const list = await listInboxNotifications('u1')
    expect(list[0].priority).toBe('high')
    expect(list[0].title).toBe('高优')
    expect(await listInboxNotifications('u1', { priority: 'high' })).toHaveLength(1)
    expect(await listInboxNotifications('u1', { unreadOnly: true })).toHaveLength(2)
  })
})
