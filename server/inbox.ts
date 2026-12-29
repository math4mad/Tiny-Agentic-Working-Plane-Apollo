/**
 * Inbox 通知中心 B/S 服务端：
 *
 * 存储布局 `<workspace dataDir>/inbox.json`：
 *   { notifications: Notification[], subscriptions: InboxSubscription[] }
 *
 * - 所有写入走 enqueue + 原子写；读取时调用方按用户隔离；
 * - 通知生成 best-effort：任何通知失败都不阻断任务 / Activity / AgentRun 主流程；
 * - 保留策略：最多保留 WORKING_PLANE_INBOX_MAX_NOTIFICATIONS（默认 2000）条通知；
 * - 每次创建 / 已读 / 稍后提醒变化都通过 PubSub 发布 INBOX_CHANGED 供实时订阅。
 */
import { join } from 'node:path'
import {
  clipNotificationText,
  countUnreadNotifications,
  defaultPriorityForKind,
  filterInboxNotifications,
  type InboxFilter,
  type InboxSubscription,
  type Notification,
  type NotificationKind,
  type NotificationPriority,
} from '../src/domain/inbox'
import type { Task } from '../src/domain/task'
import { listUsers } from './auth'
import { publish } from './pubsub'
import { emitWebhookEventSafe } from './webhooks'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  workspaceInfo,
  writeTextAtomic,
} from './storage'
import { getTask } from './tasks'
import { enqueueNotificationEmailSafe, getNotificationQuietUntil } from './notificationEmail'
import { getWorkspaceMemberIds, getWorkspaceRecord } from './workspaces'

export const INBOX_CHANGED = 'INBOX_CHANGED'
const INDEX_FILE = 'inbox.json'
const DEFAULT_MAX_NOTIFICATIONS = 2000

/** 发布到 GraphQL Subscription 的 Inbox 变化事件。 */
export interface InboxChangePayload {
  workspaceId: string
  userId: string
  type: 'CREATED' | 'UPDATED' | 'READ_ALL'
  notification: Notification | null
  unreadCount: number
  at: string
}

interface InboxIndex {
  notifications: Notification[]
  subscriptions: InboxSubscription[]
}

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}

function maxNotifications(): number {
  return parsePositiveIntEnv('WORKING_PLANE_INBOX_MAX_NOTIFICATIONS', DEFAULT_MAX_NOTIFICATIONS)
}

function isNotification(value: unknown): value is Notification {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<Notification>
  return (
    typeof item.id === 'string' &&
    typeof item.userId === 'string' &&
    typeof item.kind === 'string' &&
    typeof item.priority === 'string' &&
    typeof item.title === 'string' &&
    typeof item.createdAt === 'string'
  )
}

function isSubscription(value: unknown): value is InboxSubscription {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<InboxSubscription>
  return typeof item.userId === 'string' && typeof item.taskId === 'string' && typeof item.createdAt === 'string'
}

async function readIndex(): Promise<InboxIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<InboxIndex> | null
  if (parsed === null || typeof parsed !== 'object') {
    return { notifications: [], subscriptions: [] }
  }
  return {
    notifications: Array.isArray(parsed.notifications)
      ? parsed.notifications.filter(isNotification).map((notification) => ({
          ...notification,
          archivedAt:
            typeof notification.archivedAt === 'string' && notification.archivedAt.length > 0
              ? notification.archivedAt
              : null,
          bookmarkedAt:
            typeof notification.bookmarkedAt === 'string' && notification.bookmarkedAt.length > 0
              ? notification.bookmarkedAt
              : null,
        }))
      : [],
    subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions.filter(isSubscription) : [],
  }
}

async function writeIndex(index: InboxIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function pruneNotifications(notifications: Notification[]): Notification[] {
  const max = maxNotifications()
  if (notifications.length <= max) return notifications
  // 保留最新（createdAt 大）的记录；同时间按插入顺序靠后优先。
  const keep = new Set(
    notifications
      .map((notification, index) => ({ notification, index }))
      .sort((a, b) => b.notification.createdAt.localeCompare(a.notification.createdAt) || b.index - a.index)
      .slice(0, max)
      .map((item) => item.notification.id),
  )
  return notifications.filter((notification) => keep.has(notification.id))
}

function publishInboxChange(payload: InboxChangePayload): void {
  publish(INBOX_CHANGED, payload)
}

/** 列出某用户可见的通知（已按 filter 过滤，新 → 旧，snooze 隐藏）。 */
export async function listInboxNotifications(
  userId: string,
  filter: InboxFilter = {},
): Promise<Notification[]> {
  const index = await readIndex()
  return filterInboxNotifications(index.notifications, userId, filter)
}

/** 某用户未读通知数量（snooze 隐藏中不计入）。 */
export async function getInboxUnreadCount(userId: string): Promise<number> {
  const index = await readIndex()
  return countUnreadNotifications(index.notifications, userId)
}

/** 某用户订阅的任务 id 列表。 */
export async function listTaskSubscriptions(userId: string): Promise<string[]> {
  const index = await readIndex()
  return index.subscriptions
    .filter((subscription) => subscription.userId === userId)
    .map((subscription) => subscription.taskId)
    .sort()
}

/** 订阅任务。 */
export async function subscribeTask(userId: string, taskId: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readIndex()
    const exists = index.subscriptions.some(
      (subscription) => subscription.userId === userId && subscription.taskId === taskId,
    )
    if (exists) return true
    index.subscriptions.push({ userId, taskId, createdAt: new Date().toISOString() })
    await writeIndex(index)
    return true
  })
}

/** 退订任务。 */
export async function unsubscribeTask(userId: string, taskId: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readIndex()
    index.subscriptions = index.subscriptions.filter(
      (subscription) => !(subscription.userId === userId && subscription.taskId === taskId),
    )
    await writeIndex(index)
    return true
  })
}

async function markReadImpl(
  userId: string,
  id: string,
  read: boolean,
): Promise<Notification> {
  const { workspaceId } = await workspaceInfo()
  const result = await enqueue(async () => {
    const index = await readIndex()
    const current = index.notifications.find(
      (notification) => notification.id === id && notification.userId === userId,
    )
    if (current === undefined) throw new Error('通知不存在或无权访问')
    const updated: Notification = {
      ...current,
      readAt: read ? (current.readAt ?? new Date().toISOString()) : null,
    }
    index.notifications = index.notifications.map((notification) =>
      notification.id === id ? updated : notification,
    )
    await writeIndex(index)
    return { updated, unreadCount: countUnreadNotifications(index.notifications, userId) }
  })
  publishInboxChange({
    workspaceId,
    userId,
    type: 'UPDATED',
    notification: result.updated,
    unreadCount: result.unreadCount,
    at: new Date().toISOString(),
  })
  return result.updated
}

/** 标记单条通知已读 / 未读。 */
export async function markNotificationRead(
  userId: string,
  id: string,
  read: boolean,
): Promise<Notification> {
  return markReadImpl(userId, id, read)
}

/** 全部标记为已读；返回被标记的数量。 */
export async function markAllNotificationsRead(userId: string): Promise<number> {
  const { workspaceId } = await workspaceInfo()
  const result = await enqueue(async () => {
    const index = await readIndex()
    const now = new Date().toISOString()
    let marked = 0
    index.notifications = index.notifications.map((notification) => {
      if (notification.userId !== userId || notification.readAt !== null || notification.archivedAt !== null) return notification
      marked += 1
      return { ...notification, readAt: now }
    })
    if (marked > 0) await writeIndex(index)
    return { marked, unreadCount: countUnreadNotifications(index.notifications, userId) }
  })
  if (result.marked > 0) {
    publishInboxChange({
      workspaceId,
      userId,
      type: 'READ_ALL',
      notification: null,
      unreadCount: result.unreadCount,
      at: new Date().toISOString(),
    })
  }
  return result.marked
}

/** 按用户 + id 读取单条通知（用于 action 校验）。 */
export async function getInboxNotification(
  userId: string,
  id: string,
): Promise<Notification | null> {
  const index = await readIndex()
  return (
    index.notifications.find(
      (notification) => notification.id === id && notification.userId === userId,
    ) ?? null
  )
}

async function setNotificationFlag(
  userId: string,
  id: string,
  patch: Partial<Pick<Notification, 'archivedAt' | 'bookmarkedAt'>>,
): Promise<Notification> {
  const { workspaceId } = await workspaceInfo()
  const result = await enqueue(async () => {
    const index = await readIndex()
    const current = index.notifications.find(
      (notification) => notification.id === id && notification.userId === userId,
    )
    if (current === undefined) throw new Error('通知不存在或无权访问')
    const updated: Notification = { ...current, ...patch }
    index.notifications = index.notifications.map((notification) =>
      notification.id === id ? updated : notification,
    )
    await writeIndex(index)
    return { updated, unreadCount: countUnreadNotifications(index.notifications, userId) }
  })
  publishInboxChange({
    workspaceId,
    userId,
    type: 'UPDATED',
    notification: result.updated,
    unreadCount: result.unreadCount,
    at: new Date().toISOString(),
  })
  return result.updated
}

/** 归档 / 取消归档通知。 */
export async function archiveNotification(
  userId: string,
  id: string,
  archived = true,
): Promise<Notification> {
  return setNotificationFlag(userId, id, {
    archivedAt: archived ? new Date().toISOString() : null,
  })
}

/** 收藏 / 取消收藏通知。 */
export async function bookmarkNotification(
  userId: string,
  id: string,
  bookmarked = true,
): Promise<Notification> {
  return setNotificationFlag(userId, id, {
    bookmarkedAt: bookmarked ? new Date().toISOString() : null,
  })
}

/** 批量归档通知（清空收件箱）；onlyRead=true 时仅归档已读通知。 */
export async function archiveAllNotifications(
  userId: string,
  onlyRead = false,
): Promise<number> {
  const { workspaceId } = await workspaceInfo()
  const result = await enqueue(async () => {
    const index = await readIndex()
    const now = new Date().toISOString()
    let archived = 0
    index.notifications = index.notifications.map((notification) => {
      if (notification.userId !== userId || notification.archivedAt !== null) return notification
      if (onlyRead && notification.readAt === null) return notification
      archived += 1
      return { ...notification, archivedAt: now }
    })
    if (archived > 0) await writeIndex(index)
    return { archived, unreadCount: countUnreadNotifications(index.notifications, userId) }
  })
  if (result.archived > 0) {
    publishInboxChange({
      workspaceId,
      userId,
      type: 'READ_ALL',
      notification: null,
      unreadCount: result.unreadCount,
      at: new Date().toISOString(),
    })
  }
  return result.archived
}

/** 设置稍后提醒时间（ISO；传空字符串或过去时间表示取消 snooze）。 */
export async function snoozeNotification(
  userId: string,
  id: string,
  untilRaw: string,
): Promise<Notification> {
  const until = untilRaw.trim()
  const parsed = Date.parse(until)
  if (until.length === 0 || !Number.isFinite(parsed)) {
    throw new Error('稍后提醒时间格式不合法')
  }
  const { workspaceId } = await workspaceInfo()
  const now = new Date()
  const snoozedUntil = parsed <= now.getTime() ? null : new Date(parsed).toISOString()
  const result = await enqueue(async () => {
    const index = await readIndex()
    const current = index.notifications.find(
      (notification) => notification.id === id && notification.userId === userId,
    )
    if (current === undefined) throw new Error('通知不存在或无权访问')
    const updated: Notification = { ...current, snoozedUntil }
    index.notifications = index.notifications.map((notification) =>
      notification.id === id ? updated : notification,
    )
    await writeIndex(index)
    return { updated, unreadCount: countUnreadNotifications(index.notifications, userId) }
  })
  publishInboxChange({
    workspaceId,
    userId,
    type: 'UPDATED',
    notification: result.updated,
    unreadCount: result.unreadCount,
    at: new Date().toISOString(),
  })
  return result.updated
}

export interface NotifyTaskEventInput {
  task: Task
  kind: NotificationKind
  title: string
  summary: string
  priority?: NotificationPriority
  actorKind: 'human' | 'agent' | 'system'
  actorName: string
  /** 触发动作的 Human userId（不通知自己）；Agent 可不传。 */
  excludeUserId?: string | null
  /** 额外排除的接收者 id 列表（例如已在 @提及通知中提醒的用户）。 */
  excludeUserIds?: string[] | null
  /** 显式指定接收者 id 列表（如评论 @提及，可包含 Agent id）；提供时不再套用自动参与者规则。 */
  recipientUserIds?: string[] | null
  activityId?: string | null
  runId?: string | null
  dedupeKey?: string | null
}

/**
 * 为任务事件生成通知：自动参与者（上报人 / 负责人 / 认领人 / visibleUserIds / 团队人类成员）
 * + 显式订阅者；private 任务只通知有权限的参与者（不让订阅越权）；
 * 只发给当前工作区成员，排除触发者本人；同 dedupeKey 幂等。
 */
export async function notifyTaskEvent(input: NotifyTaskEventInput): Promise<Notification[]> {
  const { task } = input
  const { workspaceId } = await workspaceInfo()
  const memberIds = new Set(await getWorkspaceMemberIds(workspaceId))
  const [users, allSubscriptions] = await Promise.all([
    listUsers(),
    readIndex().then((index) => index.subscriptions),
  ])
  const userNameMatches = new Set<string>()
  if (input.task.visibility === 'private') {
    const names = new Set(
      task.team
        .filter((member) => member.kind === 'human')
        .map((member) => member.assignee.trim().toLowerCase()),
    )
    for (const user of users) {
      if (names.has(user.username.toLowerCase()) || names.has(user.name.toLowerCase())) {
        userNameMatches.add(user.id)
      }
    }
  }
  const hasExplicitRecipients = Array.isArray(input.recipientUserIds)
  const recipients = new Set<string>()
  if (hasExplicitRecipients) {
    for (const raw of input.recipientUserIds ?? []) {
      if (typeof raw === 'string' && raw.trim().length > 0) recipients.add(raw.trim())
    }
  } else {
    const autoIds = new Set<string>()
    for (const raw of [task.reporterId, task.assigneeId, task.claimedBy, ...task.visibleUserIds]) {
      if (typeof raw === 'string' && raw.length > 0 && memberIds.has(raw)) autoIds.add(raw)
    }
    for (const id of userNameMatches) autoIds.add(id)

    const subscriberIds = new Set(
      allSubscriptions
        .filter((subscription) => subscription.taskId === task.id && memberIds.has(subscription.userId))
        .map((subscription) => subscription.userId),
    )
    for (const id of autoIds) recipients.add(id)
    if (task.visibility !== 'private') {
      for (const id of subscriberIds) recipients.add(id)
    } else {
      for (const id of subscriberIds) if (autoIds.has(id)) recipients.add(id)
    }
  }
  if (input.excludeUserId !== undefined && input.excludeUserId !== null) {
    recipients.delete(input.excludeUserId)
  }
  if (Array.isArray(input.excludeUserIds)) {
    for (const id of input.excludeUserIds) {
      if (typeof id === 'string') recipients.delete(id)
    }
  }
  // 待评审提醒需要有 Human 接收：Agent 创建的任务通常没有 reporter / assignee / Human 认领人，
  // 若按参与者规则没有找到任何接收人，则回退通知工作区所有者 / 管理员（仅 workspace 可见任务）。
  if (
    !hasExplicitRecipients &&
    recipients.size === 0 &&
    input.kind === 'task_review_requested' &&
    task.visibility !== 'private'
  ) {
    const record = await getWorkspaceRecord(workspaceId)
    if (record !== null) {
      for (const id of [record.ownerId, ...record.admins]) {
        if (memberIds.has(id)) recipients.add(id)
      }
    }
    if (input.excludeUserId !== undefined && input.excludeUserId !== null) {
      recipients.delete(input.excludeUserId)
    }
    if (Array.isArray(input.excludeUserIds)) {
      for (const id of input.excludeUserIds) {
        if (typeof id === 'string') recipients.delete(id)
      }
    }
  }
  if (recipients.size === 0) return []

  const created = await enqueue(async () => {
    const index = await readIndex()
    const now = new Date().toISOString()
    const dedupeKey = input.dedupeKey ?? null
    const fresh: Notification[] = []
    for (const userId of recipients) {
      if (
        dedupeKey !== null &&
        index.notifications.some(
          (notification) => notification.userId === userId && notification.dedupeKey === dedupeKey,
        )
      ) {
        continue
      }
      const quietUntil = await getNotificationQuietUntil(userId)
      const notification: Notification = {
        id: crypto.randomUUID(),
        userId,
        kind: input.kind,
        priority: input.priority ?? defaultPriorityForKind(input.kind),
        title: clipNotificationText(input.title, 160) || '工作区通知',
        summary: clipNotificationText(input.summary, 280),
        taskId: task.id,
        activityId: input.activityId ?? null,
        runId: input.runId ?? null,
        projectId: task.projectId,
        actorKind: input.actorKind,
        actorName: clipNotificationText(input.actorName, 80) || '系统',
        createdAt: now,
        readAt: null,
        snoozedUntil: quietUntil,
        archivedAt: null,
        bookmarkedAt: null,
        dedupeKey,
      }
      index.notifications.push(notification)
      fresh.push(notification)
    }
    if (fresh.length > 0) {
      index.notifications = pruneNotifications(index.notifications)
      await writeIndex(index)
    }
    const counts = new Map<string, number>()
    for (const notification of fresh) {
      counts.set(notification.userId, countUnreadNotifications(index.notifications, notification.userId))
    }
    return { fresh, counts }
  })

  for (const notification of created.fresh) {
    publishInboxChange({
      workspaceId,
      userId: notification.userId,
      type: 'CREATED',
      notification,
      unreadCount: created.counts.get(notification.userId) ?? 0,
      at: notification.createdAt,
    })
    await enqueueNotificationEmailSafe({
      userId: notification.userId,
      kind: notification.kind,
      title: notification.title,
      summary: notification.summary,
      taskId: notification.taskId,
    })
  }
  return created.fresh
}

/** 通知失败不影响主流程的安全包装。 */
export async function notifyTaskEventSafe(input: NotifyTaskEventInput): Promise<void> {
  try {
    await notifyTaskEvent(input)
  } catch (cause) {
    console.warn(
      '[inbox] 通知生成失败（不影响主流程）:',
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

export interface NotifyWorkspaceManagersInput {
  kind: NotificationKind
  title: string
  summary: string
  priority?: NotificationPriority
  actorKind: 'human' | 'agent' | 'system'
  actorName: string
  taskId?: string | null
  runId?: string | null
  projectId?: string | null
  dedupeKey?: string | null
}

/** 直接通知当前工作区所有者 / 管理员（如月度预算告警）；不依赖任务参与者关系。 */
export async function notifyWorkspaceManagers(
  input: NotifyWorkspaceManagersInput,
): Promise<Notification[]> {
  const { workspaceId } = await workspaceInfo()
  const [record, memberIds] = await Promise.all([
    getWorkspaceRecord(workspaceId),
    getWorkspaceMemberIds(workspaceId),
  ])
  if (record === null) return []
  const memberSet = new Set(memberIds)
  const recipients = [...new Set([record.ownerId, ...record.admins])].filter(
    (id) => typeof id === 'string' && id.length > 0 && memberSet.has(id),
  )
  if (recipients.length === 0) return []
  const created = await enqueue(async () => {
    const index = await readIndex()
    const now = new Date().toISOString()
    const dedupeKey = input.dedupeKey ?? null
    const fresh: Notification[] = []
    for (const userId of recipients) {
      if (
        dedupeKey !== null &&
        index.notifications.some(
          (notification) => notification.userId === userId && notification.dedupeKey === dedupeKey,
        )
      ) {
        continue
      }
      const quietUntil = await getNotificationQuietUntil(userId)
      const notification: Notification = {
        id: crypto.randomUUID(),
        userId,
        kind: input.kind,
        priority: input.priority ?? defaultPriorityForKind(input.kind),
        title: clipNotificationText(input.title, 160) || '工作区通知',
        summary: clipNotificationText(input.summary, 280),
        taskId: input.taskId ?? null,
        activityId: null,
        runId: input.runId ?? null,
        projectId: input.projectId ?? null,
        actorKind: input.actorKind,
        actorName: clipNotificationText(input.actorName, 80) || '系统',
        createdAt: now,
        readAt: null,
        snoozedUntil: quietUntil,
        archivedAt: null,
        bookmarkedAt: null,
        dedupeKey,
      }
      index.notifications.push(notification)
      fresh.push(notification)
    }
    if (fresh.length > 0) {
      index.notifications = pruneNotifications(index.notifications)
      await writeIndex(index)
    }
    const counts = new Map<string, number>()
    for (const notification of fresh) {
      counts.set(notification.userId, countUnreadNotifications(index.notifications, notification.userId))
    }
    return { fresh, counts }
  })
  for (const notification of created.fresh) {
    publishInboxChange({
      workspaceId,
      userId: notification.userId,
      type: 'CREATED',
      notification,
      unreadCount: created.counts.get(notification.userId) ?? 0,
      at: notification.createdAt,
    })
    await enqueueNotificationEmailSafe({
      userId: notification.userId,
      kind: notification.kind,
      title: notification.title,
      summary: notification.summary,
      taskId: notification.taskId,
    })
  }
  return created.fresh
}

/** 预算告警通知 best-effort 包装。 */
export async function notifyWorkspaceManagersSafe(
  input: NotifyWorkspaceManagersInput,
): Promise<void> {
  try {
    await notifyWorkspaceManagers(input)
  } catch (cause) {
    console.warn(
      '[inbox] 管理员通知生成失败（不影响主流程）:',
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

/** Agent 运行生命周期进入需要用户关注的状态时发通知（best-effort）。 */
export async function notifyAgentRunLifecycleSafe(run: {
  runId: string
  taskId: string
  role: string
  lifecycleState: string
  actorName?: string
}): Promise<void> {
  if (run.taskId.startsWith('project:')) return
  let kind: NotificationKind | null = null
  if (run.lifecycleState === 'waiting_approval' || run.lifecycleState === 'waiting_input') {
    kind = 'agent_run_waiting'
  } else if (run.lifecycleState === 'failed') {
    kind = 'agent_run_failed'
  } else if (run.lifecycleState === 'completed') {
    kind = 'agent_run_completed'
  }
  const webhookEventByState: Record<string, string> = {
    completed: 'agent_run.completed',
    failed: 'agent_run.failed',
    cancelled: 'agent_run.cancelled',
    waiting_approval: 'agent_run.waiting_approval',
    waiting_input: 'agent_run.waiting_input',
  }
  const webhookEvent = webhookEventByState[run.lifecycleState]
  try {
    const task = await getTask(run.taskId)
    if (task === null) return
    if (webhookEvent !== undefined) {
      emitWebhookEventSafe({
        event: webhookEvent,
        projectId: task.projectId,
        data: {
          task,
          run: {
            runId: run.runId,
            taskId: run.taskId,
            role: run.role,
            lifecycleState: run.lifecycleState,
            actorName: run.actorName ?? 'Agent',
          },
        },
      })
    }
    if (kind === null) return
    const labels: Record<string, string> = {
      waiting_approval: '等待审批',
      waiting_input: '等待输入',
      failed: '运行失败',
      completed: '运行完成',
    }
    await notifyTaskEventSafe({
      task,
      kind,
      priority: kind === 'agent_run_completed' ? 'normal' : 'high',
      title: `Agent ${labels[run.lifecycleState] ?? run.lifecycleState}：${task.title}`,
      summary: `角色 ${run.role} · run ${run.runId.slice(0, 8)} · ${labels[run.lifecycleState] ?? run.lifecycleState}`,
      actorKind: 'agent',
      actorName: run.actorName ?? 'Agent',
      runId: run.runId,
      dedupeKey: `agent_run:${run.runId}:${run.lifecycleState}`,
    })
  } catch (cause) {
    console.warn(
      '[inbox] Agent 运行通知生成失败（不影响主流程）:',
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}
