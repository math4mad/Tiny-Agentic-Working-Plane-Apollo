/**
 * Inbox 通知中心客户端 API。
 */
import { apolloClient } from '@/apollo/client'
import {
  ARCHIVE_ALL_NOTIFICATIONS_MUTATION,
  ARCHIVE_NOTIFICATION_MUTATION,
  BOOKMARK_NOTIFICATION_MUTATION,
  CREATE_FOLLOW_UP_TASK_FROM_NOTIFICATION_MUTATION,
  INBOX_QUERY,
  NOTIFICATION_PREFERENCES_QUERY,
  REPLY_TO_NOTIFICATION_MUTATION,
  UPDATE_NOTIFICATION_PREFERENCES_MUTATION,
  INBOX_UNREAD_COUNT_QUERY,
  MARK_ALL_NOTIFICATIONS_READ_MUTATION,
  MARK_NOTIFICATION_READ_MUTATION,
  SNOOZE_NOTIFICATION_MUTATION,
  SUBSCRIBE_TASK_MUTATION,
  TASK_SUBSCRIPTIONS_QUERY,
  UNSUBSCRIBE_TASK_MUTATION,
} from '@/apollo/inboxGraphql'
import type { InboxFilter, Notification } from '@/domain/inbox'

export async function fetchInbox(filter?: InboxFilter): Promise<Notification[]> {
  const result = await apolloClient.query<{ inbox: Notification[] }, { filter?: InboxFilter }>({
    query: INBOX_QUERY,
    variables: { filter: filter ?? undefined },
    fetchPolicy: 'network-only',
  })
  return result.data?.inbox ?? []
}

export async function fetchInboxUnreadCount(): Promise<number> {
  const result = await apolloClient.query<{ inboxUnreadCount: number }>({
    query: INBOX_UNREAD_COUNT_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.inboxUnreadCount ?? 0
}

export async function markNotificationRead(id: string, read = true): Promise<Notification> {
  const result = await apolloClient.mutate<
    { markNotificationRead: Notification },
    { id: string; read: boolean }
  >({
    mutation: MARK_NOTIFICATION_READ_MUTATION,
    variables: { id, read },
  })
  const notification = result.data?.markNotificationRead
  if (!notification) throw new Error('更新通知失败：服务端未返回结果')
  return notification
}

export async function markAllNotificationsRead(): Promise<number> {
  const result = await apolloClient.mutate<{ markAllNotificationsRead: number }>({
    mutation: MARK_ALL_NOTIFICATIONS_READ_MUTATION,
  })
  return result.data?.markAllNotificationsRead ?? 0
}

export async function snoozeNotification(id: string, until: string): Promise<Notification> {
  const result = await apolloClient.mutate<
    { snoozeNotification: Notification },
    { id: string; until: string }
  >({
    mutation: SNOOZE_NOTIFICATION_MUTATION,
    variables: { id, until },
  })
  const notification = result.data?.snoozeNotification
  if (!notification) throw new Error('稍后提醒设置失败：服务端未返回结果')
  return notification
}

export async function fetchTaskSubscriptions(): Promise<string[]> {
  const result = await apolloClient.query<{ taskSubscriptions: string[] }>({
    query: TASK_SUBSCRIPTIONS_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.taskSubscriptions ?? []
}

export async function subscribeTask(taskId: string): Promise<void> {
  await apolloClient.mutate<{ subscribeTask: boolean }, { taskId: string }>({
    mutation: SUBSCRIBE_TASK_MUTATION,
    variables: { taskId },
  })
}

export async function unsubscribeTask(taskId: string): Promise<void> {
  await apolloClient.mutate<{ unsubscribeTask: boolean }, { taskId: string }>({
    mutation: UNSUBSCRIBE_TASK_MUTATION,
    variables: { taskId },
  })
}


export interface NotificationPreference {
  emailEnabled: boolean
  emailAddress: string | null
  digestMinutes: number
  mutedKinds: string[]
  quietHoursStart: string | null
  quietHoursEnd: string | null
  updatedAt: string
}

export async function archiveNotification(id: string, archived = true): Promise<Notification> {
  const result = await apolloClient.mutate<
    { archiveNotification: Notification },
    { id: string; archived: boolean }
  >({
    mutation: ARCHIVE_NOTIFICATION_MUTATION,
    variables: { id, archived },
  })
  const notification = result.data?.archiveNotification
  if (!notification) throw new Error('归档通知失败：服务端未返回结果')
  return notification
}

export async function bookmarkNotification(id: string, bookmarked = true): Promise<Notification> {
  const result = await apolloClient.mutate<
    { bookmarkNotification: Notification },
    { id: string; bookmarked: boolean }
  >({
    mutation: BOOKMARK_NOTIFICATION_MUTATION,
    variables: { id, bookmarked },
  })
  const notification = result.data?.bookmarkNotification
  if (!notification) throw new Error('收藏通知失败：服务端未返回结果')
  return notification
}

export async function archiveAllNotifications(onlyRead = false): Promise<number> {
  const result = await apolloClient.mutate<
    { archiveAllNotifications: number },
    { onlyRead: boolean }
  >({
    mutation: ARCHIVE_ALL_NOTIFICATIONS_MUTATION,
    variables: { onlyRead },
  })
  return result.data?.archiveAllNotifications ?? 0
}

export async function replyToNotification(
  id: string,
  body: string,
  parentCommentId?: string | null,
): Promise<void> {
  await apolloClient.mutate<
    { replyToNotification: { id: string } },
    { id: string; body: string; parentCommentId?: string | null }
  >({
    mutation: REPLY_TO_NOTIFICATION_MUTATION,
    variables: { id, body, parentCommentId: parentCommentId ?? null },
  })
}

export async function createFollowUpTaskFromNotification(
  id: string,
  input: { title?: string; notes?: string } = {},
): Promise<{ id: string; title: string }> {
  const result = await apolloClient.mutate<
    { createFollowUpTaskFromNotification: { id: string; title: string } },
    { id: string; title?: string | null; notes?: string | null }
  >({
    mutation: CREATE_FOLLOW_UP_TASK_FROM_NOTIFICATION_MUTATION,
    variables: { id, title: input.title ?? null, notes: input.notes ?? null },
  })
  const task = result.data?.createFollowUpTaskFromNotification
  if (!task) throw new Error('创建跟进任务失败：服务端未返回结果')
  return task
}

export async function fetchNotificationPreferences(): Promise<NotificationPreference> {
  const result = await apolloClient.query<{ notificationPreferences: NotificationPreference }>({
    query: NOTIFICATION_PREFERENCES_QUERY,
    fetchPolicy: 'network-only',
  })
  const preference = result.data?.notificationPreferences
  if (!preference) throw new Error('加载通知偏好失败')
  return preference
}

export async function updateNotificationPreferences(input: {
  quietHoursStart?: string | null
  quietHoursEnd?: string | null
}): Promise<NotificationPreference> {
  const result = await apolloClient.mutate<
    { updateNotificationPreferences: NotificationPreference },
    { input: { quietHoursStart?: string | null; quietHoursEnd?: string | null } }
  >({
    mutation: UPDATE_NOTIFICATION_PREFERENCES_MUTATION,
    variables: { input },
  })
  const preference = result.data?.updateNotificationPreferences
  if (!preference) throw new Error('更新通知偏好失败')
  return preference
}
