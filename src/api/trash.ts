/**
 * 任务垃圾箱客户端 API：列表 / 设置 / 恢复 / 永久删除。
 */
import { apolloClient } from '@/apollo/client'
import {
  PURGE_TRASH_TASK_MUTATION,
  RESTORE_TASK_MUTATION,
  TRASH_SETTINGS_QUERY,
  TRASH_TASKS_QUERY,
  UPDATE_TRASH_SETTINGS_MUTATION,
} from '@/apollo/trashGraphql'
import type { Actor } from '@/domain/activity'
import type { TaskBucket, TaskPriority, TaskStatus } from '@/domain/task'

export interface TrashTaskItem {
  id: string
  title: string
  notes: string
  status: TaskStatus
  priority: TaskPriority
  bucket: TaskBucket
  projectId: string | null
  tags: string[]
  deletedAt: string
  expiresAt: string
  retentionDays: number
  deletedBy: Actor
}

export interface TrashSettingsData {
  retentionDays: number
  updatedAt: string
}

interface TrashTasksData {
  trashTasks: TrashTaskItem[]
}

interface TrashSettingsResult {
  trashSettings: TrashSettingsData
}

interface UpdateTrashSettingsResult {
  updateTrashSettings: TrashSettingsData
}

interface RestoreTaskResult {
  restoreTask: {
    id: string
    title: string
    status: TaskStatus
    priority: TaskPriority
    bucket: TaskBucket
    projectId: string | null
    parentId: string | null
    version: number
    updatedAt: string
  }
}

interface PurgeTrashTaskResult {
  purgeTrashTask: boolean
}

function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

/** 读取垃圾箱中的任务卡（服务端按可见性过滤，并先清理到期条目）。 */
export async function fetchTrashTasks(): Promise<TrashTaskItem[]> {
  try {
    const result = await apolloClient.query<TrashTasksData>({
      query: TRASH_TASKS_QUERY,
      fetchPolicy: 'network-only',
    })
    return result.data?.trashTasks ?? []
  } catch (cause) {
    throw new Error(errorText(cause, '读取垃圾箱失败'))
  }
}

/** 读取工作区垃圾箱保留设置。 */
export async function fetchTrashSettings(): Promise<TrashSettingsData> {
  try {
    const result = await apolloClient.query<TrashSettingsResult>({
      query: TRASH_SETTINGS_QUERY,
      fetchPolicy: 'network-only',
    })
    return result.data?.trashSettings ?? { retentionDays: 30, updatedAt: '' }
  } catch (cause) {
    throw new Error(errorText(cause, '读取垃圾箱设置失败'))
  }
}

/** 更新保留天数（1–365）。 */
export async function updateTrashSettings(input: {
  retentionDays: number
}): Promise<TrashSettingsData> {
  try {
    const result = await apolloClient.mutate<UpdateTrashSettingsResult, { retentionDays: number }>({
      mutation: UPDATE_TRASH_SETTINGS_MUTATION,
      variables: { retentionDays: input.retentionDays },
    })
    const settings = result.data?.updateTrashSettings
    if (!settings) throw new Error('更新垃圾箱设置失败：服务端未返回设置')
    return settings
  } catch (cause) {
    throw new Error(errorText(cause, '更新垃圾箱设置失败'))
  }
}

/** 从垃圾箱恢复任务卡。 */
export async function restoreTrashTask(id: string): Promise<RestoreTaskResult['restoreTask']> {
  try {
    const result = await apolloClient.mutate<RestoreTaskResult, { id: string }>({
      mutation: RESTORE_TASK_MUTATION,
      variables: { id },
    })
    const task = result.data?.restoreTask
    if (!task) throw new Error('恢复任务失败：服务端未返回任务')
    return task
  } catch (cause) {
    throw new Error(errorText(cause, '恢复任务失败'))
  }
}

/** 永久删除垃圾箱中的任务卡（清理关联记录）。 */
export async function purgeTrashTask(id: string): Promise<boolean> {
  try {
    const result = await apolloClient.mutate<PurgeTrashTaskResult, { id: string }>({
      mutation: PURGE_TRASH_TASK_MUTATION,
      variables: { id },
    })
    return result.data?.purgeTrashTask === true
  } catch (cause) {
    throw new Error(errorText(cause, '永久删除任务失败'))
  }
}
