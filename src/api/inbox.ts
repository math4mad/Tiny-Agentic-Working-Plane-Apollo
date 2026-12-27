/**
 * Inbox 通知中心客户端 API。
 */
import { apolloClient } from '@/apollo/client'
import {
  INBOX_QUERY,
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
