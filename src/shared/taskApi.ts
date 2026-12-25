/**
 * 任务列表查询的前后端共享契约。
 *
 * 服务端 `server/tasks.ts` 与 GraphQL resolver 共用 `TaskListQuery`，
 * 避免两端重复定义过滤条件。
 */
import type { IsoDate } from '../domain/date'
import type { Task, TaskBucket, TaskDraft, TaskId, TaskPatch, TaskStatus } from '../domain/task'
import type { ViewId } from '../domain/views'

/** 列出任务时的可选过滤条件。 */
export interface TaskListQuery {
  status?: TaskStatus
  bucket?: TaskBucket
  /** 视图过滤（与界面六个视图共用规则）。 */
  view?: ViewId
  /** 计算「今天」所用的日期；缺省为服务器本地日期。 */
  today?: IsoDate
}

/** `tasks:list` 的返回。 */
export interface TaskListResult {
  tasks: Task[]
}

/** `tasks:create` 的入参。 */
export interface TaskCreateInput {
  draft: TaskDraft
}

/** `tasks:update` 的入参。 */
export interface TaskUpdateInput {
  id: TaskId
  patch: TaskPatch
}

/** `tasks:delete` 的入参。 */
export interface TaskDeleteInput {
  id: TaskId
}

/** 单任务写操作的返回。 */
export interface TaskMutationResult {
  task: Task
}

/** 删除操作的返回。 */
export interface TaskDeleteResult {
  ok: true
}


