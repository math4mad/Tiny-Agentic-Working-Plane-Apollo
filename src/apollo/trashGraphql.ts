/**
 * 任务垃圾箱 GraphQL 文档：垃圾箱列表 / 设置与恢复 / 永久删除。
 */
import { gql } from '@apollo/client'

export const TRASH_TASK_FIELDS = gql`
  fragment TrashTaskFields on TaskTrashEntry {
    id
    title
    notes
    status
    priority
    bucket
    projectId
    tags
    deletedAt
    expiresAt
    retentionDays
    deletedBy {
      kind
      name
      modelId
    }
  }
`

export const TRASH_TASKS_QUERY = gql`
  ${TRASH_TASK_FIELDS}
  query TrashTasks {
    trashTasks {
      ...TrashTaskFields
    }
  }
`

export const TRASH_SETTINGS_QUERY = gql`
  query TrashSettings {
    trashSettings {
      retentionDays
      updatedAt
    }
  }
`

export const UPDATE_TRASH_SETTINGS_MUTATION = gql`
  mutation UpdateTrashSettings($retentionDays: Int!) {
    updateTrashSettings(retentionDays: $retentionDays) {
      retentionDays
      updatedAt
    }
  }
`

export const RESTORE_TASK_MUTATION = gql`
  mutation RestoreTask($id: ID!) {
    restoreTask(id: $id) {
      id
      title
      status
      priority
      bucket
      projectId
      parentId
      version
      updatedAt
    }
  }
`

export const PURGE_TRASH_TASK_MUTATION = gql`
  mutation PurgeTrashTask($id: ID!) {
    purgeTrashTask(id: $id)
  }
`
