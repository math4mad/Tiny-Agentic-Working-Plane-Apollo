/**
 * 任务级评论客户端 API（Plane P0-1b）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_TASK_COMMENT_MUTATION,
  DELETE_TASK_COMMENT_MUTATION,
  TASK_COMMENTS_QUERY,
  UPDATE_TASK_COMMENT_MUTATION,
} from '@/apollo/taskCommentGraphql'
import type { TaskComment, TaskCommentPage } from '@/domain/taskComment'

export async function fetchTaskComments(
  taskId: string,
  options: { limit?: number; cursor?: string | null } = {},
): Promise<TaskCommentPage> {
  const result = await apolloClient.query<
    { taskComments: TaskCommentPage },
    { taskId: string; limit?: number; cursor?: string | null }
  >({
    query: TASK_COMMENTS_QUERY,
    variables: { taskId, limit: options.limit ?? 200, cursor: options.cursor ?? null },
    fetchPolicy: 'network-only',
  })
  return result.data?.taskComments ?? { comments: [], totalCount: 0, nextCursor: null }
}

export async function addTaskComment(input: {
  taskId: string
  parentCommentId?: string | null
  body: string
  mentions?: string[] | null
}): Promise<TaskComment> {
  const result = await apolloClient.mutate<
    { createTaskComment: TaskComment },
    {
      input: {
        taskId: string
        parentCommentId?: string | null
        body: string
        mentions?: string[] | null
      }
    }
  >({
    mutation: CREATE_TASK_COMMENT_MUTATION,
    variables: { input },
  })
  const comment = result.data?.createTaskComment
  if (!comment) throw new Error('发表评论失败：服务端未返回结果')
  return comment
}

export async function saveTaskComment(input: {
  id: string
  body: string
  mentions?: string[] | null
  expectedVersion?: number | null
}): Promise<TaskComment> {
  const result = await apolloClient.mutate<
    { updateTaskComment: TaskComment },
    {
      input: {
        id: string
        body: string
        mentions?: string[] | null
        expectedVersion?: number | null
      }
    }
  >({
    mutation: UPDATE_TASK_COMMENT_MUTATION,
    variables: { input },
  })
  const comment = result.data?.updateTaskComment
  if (!comment) throw new Error('更新评论失败：服务端未返回结果')
  return comment
}

export async function removeTaskComment(id: string, expectedVersion?: number): Promise<boolean> {
  const result = await apolloClient.mutate<
    { deleteTaskComment: boolean },
    { id: string; expectedVersion?: number }
  >({
    mutation: DELETE_TASK_COMMENT_MUTATION,
    variables: { id, expectedVersion },
  })
  return result.data?.deleteTaskComment ?? false
}
