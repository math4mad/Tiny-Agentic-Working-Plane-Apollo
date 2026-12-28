/**
 * Linear P1-2：通用任务关系领域模型（blocking / blocked_by / related / duplicate）。
 *
 * 关系独立存储，不改变既有 `Task.blockedBy` 字段语义（服务端同步维护 blockedBy）；
 * duplicate 关系与 Triage 的 duplicate 动作 / 合并操作联动。
 */
export const TASK_RELATION_TYPES = ['blocking', 'blocked_by', 'related', 'duplicate'] as const

export type TaskRelationType = (typeof TASK_RELATION_TYPES)[number]

/** 一条任务关系：taskId 对 relatedTaskId 声明 type。 */
export interface TaskRelation {
  id: string
  taskId: string
  relatedTaskId: string
  type: TaskRelationType
  createdBy: string | null
  createdAt: string
}

/** 新建关系的入参。 */
export interface TaskRelationDraft {
  taskId: string
  relatedTaskId: string
  type?: TaskRelationType | null
}

/** 视图层展示的一条关系（含对端任务 id 与反向类型）。 */
export interface TaskRelationView extends TaskRelation {
  /** 从当前任务视角看的关系类型（blocked_by 的反向为 blocking）。 */
  direction: 'outgoing' | 'incoming'
}

export function isTaskRelationType(value: unknown): value is TaskRelationType {
  return typeof value === 'string' && (TASK_RELATION_TYPES as readonly string[]).includes(value)
}

export function normalizeTaskRelationType(value: unknown): TaskRelationType {
  return isTaskRelationType(value) ? value : 'related'
}

/** 反向关系类型（用于出链 / 反链展示）。 */
export function inverseRelationType(type: TaskRelationType): TaskRelationType {
  if (type === 'blocking') return 'blocked_by'
  if (type === 'blocked_by') return 'blocking'
  return type
}

/** 归一化持久化关系。 */
export function normalizeTaskRelation(raw: unknown): TaskRelation | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<TaskRelation>
  if (
    typeof item.id !== 'string' ||
    typeof item.taskId !== 'string' ||
    typeof item.relatedTaskId !== 'string' ||
    item.id.length === 0 ||
    item.taskId.length === 0 ||
    item.relatedTaskId.length === 0 ||
    item.taskId === item.relatedTaskId
  ) {
    return null
  }
  return {
    id: item.id,
    taskId: item.taskId,
    relatedTaskId: item.relatedTaskId,
    type: normalizeTaskRelationType(item.type),
    createdBy: typeof item.createdBy === 'string' && item.createdBy.length > 0 ? item.createdBy : null,
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt.length > 0
        ? item.createdAt
        : new Date(0).toISOString(),
  }
}

/** 规范化关系草稿（校验自指与空值）。 */
export function normalizeTaskRelationDraft(draft: TaskRelationDraft): {
  taskId: string
  relatedTaskId: string
  type: TaskRelationType
} {
  const taskId = typeof draft.taskId === 'string' ? draft.taskId.trim() : ''
  const relatedTaskId = typeof draft.relatedTaskId === 'string' ? draft.relatedTaskId.trim() : ''
  if (taskId.length === 0 || relatedTaskId.length === 0) throw new Error('任务关系缺少任务 id')
  if (taskId === relatedTaskId) throw new Error('任务不能与自己建立关系')
  return { taskId, relatedTaskId, type: normalizeTaskRelationType(draft.type) }
}

/** 判断两条关系是否指向同一对任务（忽略方向，用于去重）。 */
export function isSameTaskPair(
  a: Pick<TaskRelation, 'taskId' | 'relatedTaskId' | 'type'>,
  b: Pick<TaskRelation, 'taskId' | 'relatedTaskId' | 'type'>,
): boolean {
  if (a.type !== b.type) return false
  return (
    (a.taskId === b.taskId && a.relatedTaskId === b.relatedTaskId) ||
    (a.taskId === b.relatedTaskId && a.relatedTaskId === b.taskId)
  )
}

/** 从某任务视角列出相关关系（出向 + 入向）。 */
export function relationsForTask(
  taskId: string,
  relations: readonly TaskRelation[],
): TaskRelationView[] {
  const items: TaskRelationView[] = []
  for (const relation of relations) {
    if (relation.taskId === taskId) items.push({ ...relation, direction: 'outgoing' })
    else if (relation.relatedTaskId === taskId) items.push({ ...relation, direction: 'incoming' })
  }
  return items.sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  )
}
