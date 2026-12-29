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
    archivedAt
    bookmarkedAt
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

export const ARCHIVE_NOTIFICATION_MUTATION = gql`
  ${NOTIFICATION_FIELDS}
  mutation ArchiveNotification($id: ID!, $archived: Boolean) {
    archiveNotification(id: $id, archived: $archived) {
      ...NotificationFields
    }
  }
`

export const BOOKMARK_NOTIFICATION_MUTATION = gql`
  ${NOTIFICATION_FIELDS}
  mutation BookmarkNotification($id: ID!, $bookmarked: Boolean) {
    bookmarkNotification(id: $id, bookmarked: $bookmarked) {
      ...NotificationFields
    }
  }
`

export const ARCHIVE_ALL_NOTIFICATIONS_MUTATION = gql`
  mutation ArchiveAllNotifications($onlyRead: Boolean) {
    archiveAllNotifications(onlyRead: $onlyRead)
  }
`

export const REPLY_TO_NOTIFICATION_MUTATION = gql`
  mutation ReplyToNotification($id: ID!, $body: String!, $parentCommentId: ID) {
    replyToNotification(id: $id, body: $body, parentCommentId: $parentCommentId) {
      id
      taskId
      parentCommentId
      authorId
      authorKind
      authorName
      body
      mentions
      version
      createdAt
      updatedAt
      deletedAt
    }
  }
`

export const CREATE_FOLLOW_UP_TASK_FROM_NOTIFICATION_MUTATION = gql`
  mutation CreateFollowUpTaskFromNotification($id: ID!, $title: String, $notes: String) {
    createFollowUpTaskFromNotification(id: $id, title: $title, notes: $notes) {
      id
      title
      notes
      projectId
      parentId
      status
      version
    }
  }
`

export const NOTIFICATION_PREFERENCES_QUERY = gql`
  query NotificationPreferences {
    notificationPreferences {
      emailEnabled
      emailAddress
      digestMinutes
      mutedKinds
      quietHoursStart
      quietHoursEnd
      updatedAt
    }
  }
`

export const UPDATE_NOTIFICATION_PREFERENCES_MUTATION = gql`
  mutation UpdateNotificationPreferences($input: UpdateNotificationPreferenceInput!) {
    updateNotificationPreferences(input: $input) {
      emailEnabled
      emailAddress
      digestMinutes
      mutedKinds
      quietHoursStart
      quietHoursEnd
      updatedAt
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
