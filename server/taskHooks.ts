/**
 * 任务状态变化钩子（task status hooks）。
 *
 * 当任务状态发生迁移（例如 Agent 认领任务触发的 todo -> doing）时：
 * 1. 通过 PubSub 发布 `TASK_STATUS_CHANGED`，供 GraphQL 订阅 `taskStatusChanged` 推送；
 * 2. 调用进程内注册的钩子（`registerTaskStatusHook` / `registerTodoToDoingHook`）；
 * 3. 向 `WORKING_PLANE_TASK_HOOK_URLS`（逗号分隔的 HTTP 地址）发送 webhook POST。
 *
 * 钩子投递失败只记录日志，不影响任务认领 / 更新本身。
 */
import type { Task, TaskStatus } from '../src/domain/task'
import { publish } from './pubsub'
import { workspaceInfo } from './storage'

/** 任务状态变化钩子主题。 */
export const TASK_STATUS_CHANGED = 'TASK_STATUS_CHANGED'

/** 状态迁移的语义名。 */
export type TaskStatusTransition =
  | 'todo->doing'
  | 'doing->review'
  | 'review->done'
  | 'review->doing'
  | 'review->todo'
  | 'todo->review'
  | 'done->review'
  | 'doing->done'
  | 'doing->todo'
  | 'todo->done'
  | 'done->todo'
  | 'done->doing'
  | 'status-changed'

/** 触发原因：claim 表示认领时自动 todo->doing；update 表示显式按状态更新。 */
export type TaskStatusChangeReason = 'claim' | 'update'

/** 操作者信息。 */
export interface TaskStatusActor {
  id: string
  kind: 'human' | 'agent'
  name: string
}

/** 状态变化钩子事件（webhook 请求体 / GraphQL 订阅共用结构）。 */
export interface TaskStatusChangePayload {
  /** 内部过滤用，不直接暴露到 GraphQL。 */
  workspaceId: string
  event: 'task:status-changed'
  taskId: string
  projectId: string | null
  from: TaskStatus
  to: TaskStatus
  transition: TaskStatusTransition
  reason: TaskStatusChangeReason
  task: Task
  actor: TaskStatusActor
  at: string
}

/** 进程序内钩子签名（支持同步或异步）。 */
export type TaskStatusHookListener = (
  payload: TaskStatusChangePayload,
) => void | Promise<void>

const listeners = new Set<TaskStatusHookListener>()

/** 把状态迁移映射为语义名（todo=open / doing=in_progress / review=review / done=completed）。 */
export function transitionForStatusChange(
  from: TaskStatus,
  to: TaskStatus,
): TaskStatusTransition {
  if (from === 'open' && to === 'in_progress') return 'todo->doing'
  if (from === 'in_progress' && to === 'review') return 'doing->review'
  if (from === 'review' && to === 'completed') return 'review->done'
  if (from === 'review' && to === 'in_progress') return 'review->doing'
  if (from === 'review' && to === 'open') return 'review->todo'
  if (from === 'open' && to === 'review') return 'todo->review'
  if (from === 'completed' && to === 'review') return 'done->review'
  if (from === 'in_progress' && to === 'completed') return 'doing->done'
  if (from === 'in_progress' && to === 'open') return 'doing->todo'
  if (from === 'open' && to === 'completed') return 'todo->done'
  if (from === 'completed' && to === 'open') return 'done->todo'
  if (from === 'completed' && to === 'in_progress') return 'done->doing'
  return 'status-changed'
}

/** 注册进程内状态变化钩子；返回取消注册函数。 */
export function registerTaskStatusHook(listener: TaskStatusHookListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 仅监听 todo->doing 的便捷注册函数。 */
export function registerTodoToDoingHook(listener: TaskStatusHookListener): () => void {
  return registerTaskStatusHook((payload) => {
    if (payload.transition === 'todo->doing') return listener(payload)
  })
}

/** 仅监听 doing->review（Agent 执行完成、提交评审）的便捷注册函数。 */
export function registerDoingToReviewHook(listener: TaskStatusHookListener): () => void {
  return registerTaskStatusHook((payload) => {
    if (payload.transition === 'doing->review') return listener(payload)
  })
}

/** 解析外部 webhook 地址列表（环境变量每次读取，便于测试与运行期配置）。 */
function webhookUrls(): string[] {
  const raw = process.env.WORKING_PLANE_TASK_HOOK_URLS ?? ''
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => /^https?:\/\//i.test(item))
}

async function deliverWebhook(url: string, payload: TaskStatusChangePayload): Promise<void> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-working-plane-event': payload.event,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      console.error(
        `task status hook webhook failed: ${url} responded ${response.status} for ${payload.taskId}`,
      )
    }
  } catch (cause) {
    console.error(
      `task status hook webhook failed: ${url} ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

/** 发出一次状态变化事件：PubSub 广播 + 进程内钩子 + 外部 webhook（均为失败不阻断）。 */
export async function emitTaskStatusChange(input: {
  task: Task
  from: TaskStatus
  to: TaskStatus
  reason: TaskStatusChangeReason
  actor: TaskStatusActor
  at?: string
}): Promise<TaskStatusChangePayload> {
  const { workspaceId } = await workspaceInfo()
  const payload: TaskStatusChangePayload = {
    workspaceId,
    event: 'task:status-changed',
    taskId: input.task.id,
    projectId: input.task.projectId,
    from: input.from,
    to: input.to,
    transition: transitionForStatusChange(input.from, input.to),
    reason: input.reason,
    task: input.task,
    actor: input.actor,
    at: input.at ?? new Date().toISOString(),
  }

  void publish(TASK_STATUS_CHANGED, payload)

  for (const listener of [...listeners]) {
    try {
      const result = listener(payload)
      if (result !== undefined) {
        void Promise.resolve(result).catch((cause: unknown) => {
          console.error(
            `task status hook listener failed: ${cause instanceof Error ? cause.message : String(cause)}`,
          )
        })
      }
    } catch (cause) {
      console.error(
        `task status hook listener failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
  }

  for (const url of webhookUrls()) {
    void deliverWebhook(url, payload)
  }

  return payload
}
