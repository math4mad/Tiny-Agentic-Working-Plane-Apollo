/**
 * Inbox 通知中心领域模型与纯函数。
 *
 * - 通知按用户隔离；server 负责生成并持久化，读路径按任务可见性再过滤一次；
 * - 通知只保存短摘要与关联 id，不复制 Memo / Review 正文或模型提示词；
 * - Snooze 到期的通知自动重新出现；已读 / 未读与优先级由纯函数计算。
 */
export const NOTIFICATION_KINDS = [
  'task_assigned',
  'task_claimed',
  'task_status_changed',
  'task_review_requested',
  'task_completed',
  'activity_created',
  'comment_created',
  'comment_mention',
  'agent_run_waiting',
  'agent_run_completed',
  'agent_run_failed',
  'agent_budget_alert',
  'intake_form_submitted',
  'project_update_reminder',
] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

export const NOTIFICATION_PRIORITIES = ['high', 'normal', 'low'] as const
export type NotificationPriority = (typeof NOTIFICATION_PRIORITIES)[number]

export interface Notification {
  id: string
  userId: string
  kind: NotificationKind
  priority: NotificationPriority
  title: string
  summary: string
  taskId: string | null
  activityId: string | null
  runId: string | null
  projectId: string | null
  actorKind: 'human' | 'agent' | 'system'
  actorName: string
  createdAt: string
  readAt: string | null
  snoozedUntil: string | null
  /** 归档时间；归档后默认不再出现在收件箱列表，可显式查看。 */
  archivedAt: string | null
  /** 收藏时间；可与归档并存。 */
  bookmarkedAt: string | null
  /** 幂等键：同一用户同一 dedupeKey 只保留一条。 */
  dedupeKey: string | null
}

export interface InboxSubscription {
  userId: string
  taskId: string
  createdAt: string
}

export interface InboxFilter {
  unreadOnly?: boolean | null
  priority?: NotificationPriority | null
  includeSnoozed?: boolean | null
  /** 仅看评论中的 @ 提及通知（Inbox「提及」视图）。 */
  mentionsOnly?: boolean | null
  /** 按通知类型过滤（如 comment_mention / comment_created）。 */
  kind?: NotificationKind | null
  /** 仅看已收藏通知。 */
  bookmarkedOnly?: boolean | null
  /** 仅看已归档通知（默认隐藏已归档）。 */
  archivedOnly?: boolean | null
  /** 包含已归档通知（用于「全部」管理视图）。 */
  includeArchived?: boolean | null
}

/** 未被当前 snooze 隐藏（或 includeSnoozed=true）的通知。 */
export function isNotificationVisible(
  notification: Pick<Notification, 'snoozedUntil'>,
  nowIso: string,
  includeSnoozed = false,
): boolean {
  if (includeSnoozed) return true
  if (notification.snoozedUntil === null) return true
  return notification.snoozedUntil <= nowIso
}

/** 过滤某用户的 Inbox 通知（新 → 旧）；snooze 未到期默认隐藏。 */
export function filterInboxNotifications(
  notifications: readonly Notification[],
  userId: string,
  filter: InboxFilter = {},
  nowIso: string = new Date().toISOString(),
): Notification[] {
  return notifications
    .filter((notification) => notification.userId === userId)
    .filter((notification) => isNotificationVisible(notification, nowIso, filter.includeSnoozed === true))
    .filter((notification) => {
      if (filter.archivedOnly === true) return notification.archivedAt !== null
      if (filter.includeArchived === true) return true
      return notification.archivedAt === null
    })
    .filter((notification) => (filter.bookmarkedOnly === true ? notification.bookmarkedAt !== null : true))
    .filter((notification) => (filter.unreadOnly === true ? notification.readAt === null : true))
    .filter((notification) => (filter.priority ? notification.priority === filter.priority : true))
    .filter((notification) =>
      filter.mentionsOnly === true ? notification.kind === 'comment_mention' : true,
    )
    .filter((notification) => (filter.kind ? notification.kind === filter.kind : true))
    .sort(
      (a, b) =>
        priorityRank(b.priority) - priorityRank(a.priority) ||
        b.createdAt.localeCompare(a.createdAt) ||
        a.id.localeCompare(b.id),
    )
}

/** 优先级排序权重：high > normal > low。 */
export function priorityRank(priority: NotificationPriority): number {
  if (priority === 'high') return 2
  if (priority === 'normal') return 1
  return 0
}

/** 未读数量（不含 snooze 中隐藏的通知）。 */
export function countUnreadNotifications(
  notifications: readonly Notification[],
  userId: string,
  nowIso: string = new Date().toISOString(),
): number {
  return notifications.filter(
    (notification) =>
      notification.userId === userId &&
      notification.readAt === null &&
      notification.archivedAt === null &&
      isNotificationVisible(notification, nowIso, false),
  ).length
}

/** 由通知类型推导建议优先级（调用方可覆盖）。 */
export function defaultPriorityForKind(kind: NotificationKind): NotificationPriority {
  switch (kind) {
    case 'task_assigned':
    case 'task_review_requested':
    case 'comment_mention':
    case 'agent_run_waiting':
    case 'agent_run_failed':
    case 'agent_budget_alert':
      return 'high'
    case 'task_completed':
    case 'agent_run_completed':
    case 'intake_form_submitted':
    case 'project_update_reminder':
      return 'normal'
    case 'task_claimed':
    case 'task_status_changed':
    case 'activity_created':
    case 'comment_created':
      return 'normal'
  }
}

/** 截断标题 / 摘要，避免 Inbox 复制大段正文。 */
export function clipNotificationText(value: string, limit: number): string {
  const text = value.replace(/\s+/g, ' ').trim()
  if (text.length <= limit) return text
  return `${text.slice(0, Math.max(0, limit - 1))}…`
}
