/**
 * 任务实时同步：订阅 `taskChanged`，把其他用户的创建 / 更新 / 删除 / 认领 / 释放
 * 同步到 Redux 实体表与 Apollo 缓存。
 */
import { useEffect } from 'react'
import { apolloClient } from '@/apollo/client'
import {
  TASK_CHANGED_SUBSCRIPTION,
  TASK_ENGAGEMENT_CHANGED_SUBSCRIPTION,
  TASKS_QUERY,
} from '@/apollo/tasksGraphql'
import { WORKSPACE_ORG_CHANGED_SUBSCRIPTION } from '@/apollo/workspaceOrgGraphql'
import { fetchWorkspaceOrg } from '@/api/workspaceOrg'
import { sortTasks, type Task } from '@/domain/task'
import type { TaskEngagement } from '@/domain/task'
import type { WorkspaceOrganization } from '@/domain/workspace'
import { useAppDispatch } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'
import { workspaceActions } from '@/store/workspaceSlice'

type TaskChangeType = 'CREATED' | 'UPDATED' | 'DELETED' | 'CLAIMED' | 'RELEASED'

interface TaskChangedEvent {
  taskChanged: {
    type: TaskChangeType
    task: Task
  }
}

interface TaskEngagementChangedEvent {
  taskEngagementChanged: {
    taskId: string
    engagement: TaskEngagement
    actorKind: string
    event: string
    at: string
  }
}

interface TasksCacheData {
  tasks: Task[]
}

/** 在根布局挂载一次：订阅任务变更并写回本地状态。 */
export function useRealtimeSync(): void {
  const dispatch = useAppDispatch()

  useEffect(() => {
    const subscription = apolloClient
      .subscribe<TaskChangedEvent>({ query: TASK_CHANGED_SUBSCRIPTION })
      .subscribe({
        next: ({ data }) => {
          const event = data?.taskChanged
          if (!event) return
          const task = event.task

          if (event.type === 'DELETED') {
            dispatch(todoActions.deleteSucceeded({ requestId: 'realtime', id: task.id }))
            apolloClient.cache.updateQuery<TasksCacheData>({ query: TASKS_QUERY }, (cache) =>
              cache ? { tasks: cache.tasks.filter((item) => item.id !== task.id) } : cache,
            )
            const cacheId = apolloClient.cache.identify({ __typename: 'Task', id: task.id })
            if (cacheId !== undefined) apolloClient.cache.evict({ id: cacheId })
            return
          }

          dispatch(todoActions.taskSynced(task))
          apolloClient.cache.updateQuery<TasksCacheData>({ query: TASKS_QUERY }, (cache) => {
            if (!cache) return cache
            const exists = cache.tasks.some((item) => item.id === task.id)
            const next = exists
              ? cache.tasks.map((item) => (item.id === task.id ? task : item))
              : [task, ...cache.tasks]
            return { tasks: sortTasks(next) }
          })
        },
        // 断线重连由 graphql-ws 自动处理；这里避免未处理的订阅错误中断界面。
        error: () => undefined,
      })

    const orgSubscription = apolloClient
      .subscribe<{ workspaceOrgChanged: WorkspaceOrganization }>({
        query: WORKSPACE_ORG_CHANGED_SUBSCRIPTION,
      })
      .subscribe({
        next: ({ data }) => {
          const org = data?.workspaceOrgChanged
          if (org) dispatch(workspaceActions.orgLoaded(org))
        },
        error: () => undefined,
      })

    const engagementSubscription = apolloClient
      .subscribe<TaskEngagementChangedEvent>({
        query: TASK_ENGAGEMENT_CHANGED_SUBSCRIPTION,
      })
      .subscribe({
        next: ({ data }) => {
          const event = data?.taskEngagementChanged
          if (!event) return
          dispatch(
            todoActions.engagementUpdated({
              taskId: event.taskId,
              engagement: event.engagement,
            }),
          )
          apolloClient.cache.updateQuery<TasksCacheData>({ query: TASKS_QUERY }, (cache) => {
            if (!cache) return cache
            return {
              tasks: cache.tasks.map((item) =>
                item.id === event.taskId ? { ...item, engagement: event.engagement } : item,
              ),
            }
          })
        },
        error: () => undefined,
      })

    // WebSocket 重连 / 窗口重新获得焦点时主动对齐最新数据：
    // 修复服务端重启或 Agent 通过 MCP 修改任务后页面缓存 version 过期导致的写入失败。
    const refresh = (): void => {
      dispatch(todoActions.loadRequested())
      void fetchWorkspaceOrg()
        .then((org) => dispatch(workspaceActions.orgLoaded(org)))
        .catch(() => undefined)
    }
    const onReconnected = (): void => refresh()
    const onFocus = (): void => {
      if (document.visibilityState === 'visible') refresh()
    }
    window.addEventListener('working-plane:ws-reconnected', onReconnected)
    window.addEventListener('focus', onFocus)

    return () => {
      window.removeEventListener('working-plane:ws-reconnected', onReconnected)
      window.removeEventListener('focus', onFocus)
      subscription.unsubscribe()
      orgSubscription.unsubscribe()
      engagementSubscription.unsubscribe()
    }
  }, [dispatch])
}
