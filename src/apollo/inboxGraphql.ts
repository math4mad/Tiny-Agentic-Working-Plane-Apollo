import { gql } from '@apollo/client'

export const NOTIFICATION_FIELDS = gql`
  fragment NotificationFields on Notification {
    id
    userId
    kind
    priority
    title
    summary
    taskId
    activityId
    runId
    projectId
    actorKind
    actorName
    createdAt
    readAt
    snoozedUntil
  }
`

export const INBOX_QUERY = gql`
  ${NOTIFICATION_FIELDS}
  query Inbox($filter: InboxFilterInput) {
    inbox(filter: $filter) {
      ...NotificationFields
    }
  }
`

export const INBOX_UNREAD_COUNT_QUERY = gql`
  query InboxUnreadCount {
    inboxUnreadCount
  }
`

export const MARK_NOTIFICATION_READ_MUTATION = gql`
  ${NOTIFICATION_FIELDS}
  mutation MarkNotificationRead($id: ID!, $read: Boolean) {
    markNotificationRead(id: $id, read: $read) {
      ...NotificationFields
    }
  }
`

export const MARK_ALL_NOTIFICATIONS_READ_MUTATION = gql`
  mutation MarkAllNotificationsRead {
    markAllNotificationsRead
  }
`

export const SNOOZE_NOTIFICATION_MUTATION = gql`
  ${NOTIFICATION_FIELDS}
  mutation SnoozeNotification($id: ID!, $until: String!) {
    snoozeNotification(id: $id, until: $until) {
      ...NotificationFields
    }
  }
`

export const TASK_SUBSCRIPTIONS_QUERY = gql`
  query TaskSubscriptions {
    taskSubscriptions
  }
`

export const SUBSCRIBE_TASK_MUTATION = gql`
  mutation SubscribeTask($taskId: ID!) {
    subscribeTask(taskId: $taskId)
  }
`

export const UNSUBSCRIBE_TASK_MUTATION = gql`
  mutation UnsubscribeTask($taskId: ID!) {
    unsubscribeTask(taskId: $taskId)
  }
`

export const INBOX_CHANGED_SUBSCRIPTION = gql`
  ${NOTIFICATION_FIELDS}
  subscription InboxChanged {
    inboxChanged {
      type
      userId
      unreadCount
      at
      notification {
        ...NotificationFields
      }
    }
  }
`
