import { gql } from '@apollo/client'

export const TASK_COMMENT_FIELDS = gql`
  fragment TaskCommentFields on TaskComment {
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
`

export const TASK_COMMENTS_QUERY = gql`
  ${TASK_COMMENT_FIELDS}
  query TaskComments($taskId: ID!, $limit: Int, $cursor: String) {
    taskComments(taskId: $taskId, limit: $limit, cursor: $cursor) {
      comments {
        ...TaskCommentFields
      }
      totalCount
      nextCursor
    }
  }
`

export const CREATE_TASK_COMMENT_MUTATION = gql`
  ${TASK_COMMENT_FIELDS}
  mutation CreateTaskComment($input: CreateTaskCommentInput!) {
    createTaskComment(input: $input) {
      ...TaskCommentFields
    }
  }
`

export const UPDATE_TASK_COMMENT_MUTATION = gql`
  ${TASK_COMMENT_FIELDS}
  mutation UpdateTaskComment($input: UpdateTaskCommentInput!) {
    updateTaskComment(input: $input) {
      ...TaskCommentFields
    }
  }
`

export const DELETE_TASK_COMMENT_MUTATION = gql`
  mutation DeleteTaskComment($id: ID!, $expectedVersion: Int) {
    deleteTaskComment(id: $id, expectedVersion: $expectedVersion)
  }
`

export const TASK_COMMENT_CHANGED_SUBSCRIPTION = gql`
  ${TASK_COMMENT_FIELDS}
  subscription TaskCommentChanged($taskId: ID) {
    taskCommentChanged(taskId: $taskId) {
      type
      taskId
      at
      comment {
        ...TaskCommentFields
      }
    }
  }
`
