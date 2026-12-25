/**
 * 任务状态变化 Hook：订阅 GraphQL `taskStatusChanged`，在任务状态迁移
 * （例如认领任务触发的 todo->doing：open -> in_progress）时回调使用者。
 *
 * - `useTaskStatusChange(filter, onEvent)`：按项目 / 源状态 / 目标状态 / 触发原因过滤；
 * - `useTodoToDoingHook(onEvent, options)`：只监听认领导致的 todo->doing；
 * - `useDoingToReviewHook(onEvent, options)`：只监听 Agent 完成后提交评审的 doing->review。
 */
import { useEffect, useRef } from 'react'
import { apolloClient } from '@/apollo/client'
import { TASK_STATUS_CHANGED_SUBSCRIPTION } from '@/apollo/tasksGraphql'
import type { Task, TaskStatus } from '@/domain/task'

/** 一次任务状态迁移事件。 */
export interface TaskStatusChangeEvent {
  taskId: string
  projectId: string | null
  from: TaskStatus
  to: TaskStatus
  /** 语义迁移名，如 `todo->doing`。 */
  transition: string
  /** 触发原因：claim 或 update。 */
  reason: string
  task: Task
  actorKind: 'human' | 'agent'
  actorId: string
  actorName: string
  at: string
}

/** 订阅过滤条件。 */
export interface TaskStatusChangeFilter {
  projectId?: string
  from?: TaskStatus
  to?: TaskStatus
  reason?: 'claim' | 'update'
  /** 设为 false 暂停订阅，默认 true。 */
  enabled?: boolean
}

/** 订阅任务状态变化；回调始终使用最新引用，不会因回调函数变化重连 WebSocket。 */
export function useTaskStatusChange(
  filter: TaskStatusChangeFilter,
  onEvent: (event: TaskStatusChangeEvent) => void,
): void {
  const handlerRef = useRef(onEvent)
  handlerRef.current = onEvent

  const { enabled = true, projectId, from, to, reason } = filter

  useEffect(() => {
    if (!enabled) return
    const subscription = apolloClient
      .subscribe<{ taskStatusChanged: TaskStatusChangeEvent }>({
        query: TASK_STATUS_CHANGED_SUBSCRIPTION,
        variables: {
          projectId: projectId ?? null,
          from: from ?? null,
          to: to ?? null,
          reason: reason ?? null,
        },
      })
      .subscribe({
        next: ({ data }) => {
          const event = data?.taskStatusChanged
          if (event) handlerRef.current(event)
        },
        // 断线重连由 graphql-ws 自动处理；这里避免未处理的订阅错误中断界面。
        error: () => undefined,
      })
    return () => subscription.unsubscribe()
  }, [enabled, projectId, from, to, reason])
}

/** 仅监听 todo->doing（认领任务时 open -> in_progress）的便捷 Hook。 */
export function useTodoToDoingHook(
  onEvent: (event: TaskStatusChangeEvent) => void,
  options: { projectId?: string; enabled?: boolean } = {},
): void {
  useTaskStatusChange(
    {
      from: 'open',
      to: 'in_progress',
      reason: 'claim',
      projectId: options.projectId,
      enabled: options.enabled,
    },
    onEvent,
  )
}

/** 仅监听 doing->review（Agent 执行完成，in_progress -> review 等待评审）的便捷 Hook。 */
export function useDoingToReviewHook(
  onEvent: (event: TaskStatusChangeEvent) => void,
  options: { projectId?: string; enabled?: boolean } = {},
): void {
  useTaskStatusChange(
    {
      from: 'in_progress',
      to: 'review',
      projectId: options.projectId,
      enabled: options.enabled,
    },
    onEvent,
  )
}
