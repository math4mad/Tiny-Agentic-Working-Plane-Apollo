import { apolloClient } from '@/apollo/client'
import { CREATE_TASK_RECURRENCE_MUTATION, DELETE_TASK_RECURRENCE_MUTATION, RUN_TASK_RECURRENCE_MUTATION, TASK_RECURRENCES_QUERY, UPDATE_TASK_RECURRENCE_MUTATION } from '@/apollo/recurrencesGraphql'
export interface TaskRecurrence { id: string; name: string; cron: string; timezone: string; frequency: string; action: string; enabled: boolean; nextRunAt: string | null; lastRunAt: string | null; lastCreatedTaskId: string | null; lastRunError: string | null; template: { title: string; notes: string; projectId: string | null; priority: string; tags: string[]; assigneeId: string | null }; version: number }
export async function fetchTaskRecurrences(projectId?: string | null): Promise<TaskRecurrence[]> {
  const r = await apolloClient.query<{ taskRecurrences: TaskRecurrence[] }, { projectId?: string | null }>({ query: TASK_RECURRENCES_QUERY, variables: { projectId: projectId ?? null }, fetchPolicy: 'network-only' })
  return r.data?.taskRecurrences ?? []
}
export async function createTaskRecurrence(input: { name?: string; frequency: string; cron?: string; timezone?: string; action?: string; template: { title: string; notes?: string; projectId?: string | null; priority?: string; tags?: string[] } }): Promise<TaskRecurrence> {
  const r = await apolloClient.mutate<{ createTaskRecurrence: TaskRecurrence }, { input: typeof input }>({ mutation: CREATE_TASK_RECURRENCE_MUTATION, variables: { input } })
  if (!r.data?.createTaskRecurrence) throw new Error('创建循环任务失败')
  return r.data.createTaskRecurrence
}
export async function updateTaskRecurrence(input: { id: string; expectedVersion?: number; enabled?: boolean; nextRunAt?: string | null; action?: string }): Promise<TaskRecurrence> {
  const r = await apolloClient.mutate<{ updateTaskRecurrence: TaskRecurrence }, { input: typeof input }>({ mutation: UPDATE_TASK_RECURRENCE_MUTATION, variables: { input } })
  if (!r.data?.updateTaskRecurrence) throw new Error('更新循环任务失败')
  return r.data.updateTaskRecurrence
}
export async function deleteTaskRecurrence(id: string): Promise<void> { await apolloClient.mutate({ mutation: DELETE_TASK_RECURRENCE_MUTATION, variables: { id } }) }
export async function runTaskRecurrence(id: string): Promise<{ taskId: string | null; error?: string | null }> {
  const r = await apolloClient.mutate<{ runTaskRecurrence: { taskId: string | null; error?: string | null } }, { id: string }>({ mutation: RUN_TASK_RECURRENCE_MUTATION, variables: { id } })
  return r.data?.runTaskRecurrence ?? { taskId: null }
}
