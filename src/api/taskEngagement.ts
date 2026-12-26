/**
 * 任务卡互动计数 API（客户端契约层）：记录 Human 的点击与阅读次数。
 *
 * - 点击：打开任务卡时由列表 / 看板 / Chat 侧栏调用 recordTaskClick；
 * - 阅读：打开任务详情或卡片浮层时调用 recordTaskRead；
 * - 计数失败不应阻塞浏览，调用方自行 catch 忽略错误。
 */
import { apolloClient } from '@/apollo/client'
import {
  RECORD_TASK_CLICK_MUTATION,
  RECORD_TASK_READ_MUTATION,
} from '@/apollo/tasksGraphql'
import type { TaskEngagement } from '@/domain/task'

interface RecordTaskClickData {
  recordTaskClick: TaskEngagement
}

interface RecordTaskReadData {
  recordTaskRead: TaskEngagement
}

/** 记录一次任务卡点击（当前登录主体为 Human）。 */
export async function recordTaskClick(taskId: string): Promise<TaskEngagement> {
  const result = await apolloClient.mutate<RecordTaskClickData, { taskId: string }>({
    mutation: RECORD_TASK_CLICK_MUTATION,
    variables: { taskId },
  })
  const engagement = result.data?.recordTaskClick
  if (!engagement) throw new Error('记录任务卡点击失败')
  return engagement
}

/** 记录一次任务卡阅读（当前登录主体为 Human）。 */
export async function recordTaskRead(taskId: string): Promise<TaskEngagement> {
  const result = await apolloClient.mutate<RecordTaskReadData, { taskId: string }>({
    mutation: RECORD_TASK_READ_MUTATION,
    variables: { taskId },
  })
  const engagement = result.data?.recordTaskRead
  if (!engagement) throw new Error('记录任务卡阅读失败')
  return engagement
}
