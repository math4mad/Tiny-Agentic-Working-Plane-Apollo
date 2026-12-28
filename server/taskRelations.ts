/**
 * 通用任务关系服务（Linear P1-2）：`<workspace dataDir>/task-relations.json`
 * `{ relations: TaskRelation[] }`。
 *
 * - blocking / blocked_by / related / duplicate 四类关系；
 * - blocked_by / blocking 自动与 Task.blockedBy 双向同步；
 * - mergeDuplicateTasks 将重复任务的协作记录迁移到主任务，并标记 duplicate 关系。
 */
import { join } from 'node:path'
import {
  inverseRelationType,
  normalizeTaskRelation,
  normalizeTaskRelationDraft,
  relationsForTask,
  type TaskRelation,
  type TaskRelationDraft,
  type TaskRelationType,
  type TaskRelationView,
} from '../src/domain/taskRelations'
import { applyTaskPatch, type Task } from '../src/domain/task'
import { reassignActivityForTask } from './activity'
import { enqueue, getDataDir, readJsonOrNull, readTasks, writeTasks, writeTextAtomic } from './storage'

const RELATIONS_FILE = 'task-relations.json'

interface RelationsIndex {
  relations: TaskRelation[]
}

function indexPath(): string {
  return join(getDataDir(), RELATIONS_FILE)
}

async function readIndex(): Promise<RelationsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<RelationsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.relations)) {
    return { relations: [] }
  }
  return {
    relations: parsed.relations
      .map(normalizeTaskRelation)
      .filter((relation): relation is TaskRelation => relation !== null),
  }
}

async function writeIndex(index: RelationsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 列出全部关系（可按任务过滤，返回含 direction 的视图）。 */
export async function listTaskRelations(taskId?: string | null): Promise<TaskRelationView[]> {
  const index = await readIndex()
  if (taskId !== undefined && taskId !== null && taskId.length > 0) {
    return relationsForTask(taskId, index.relations)
  }
  return index.relations.map((relation) => ({ ...relation, direction: 'outgoing' as const }))
}

/** 按 id 读取关系。 */
export async function getTaskRelation(id: string): Promise<TaskRelation | null> {
  const index = await readIndex()
  return index.relations.find((relation) => relation.id === id) ?? null
}

/** 把某条 blocking 关系映射为对方任务 blockedBy 增量。 */
function affectedBlockedBy(
  relation: Pick<TaskRelation, 'taskId' | 'relatedTaskId' | 'type'>,
): Array<{ taskId: string; blockerId: string; add: boolean }> {
  if (relation.type === 'blocked_by') {
    return [{ taskId: relation.taskId, blockerId: relation.relatedTaskId, add: true }]
  }
  if (relation.type === 'blocking') {
    return [{ taskId: relation.relatedTaskId, blockerId: relation.taskId, add: true }]
  }
  return []
}

function withBlockedBy(
  tasks: Task[],
  taskId: string,
  blockerId: string,
  add: boolean,
  relationsAfterChange: readonly TaskRelation[],
): Task[] {
  const target = tasks.find((task) => task.id === taskId)
  if (!target) return tasks
  const hasOtherRelation = relationsAfterChange.some((relation) => {
    if (relation.type !== 'blocked_by' && relation.type !== 'blocking') return false
    return (
      (relation.taskId === taskId && relation.relatedTaskId === blockerId) ||
      (relation.taskId === blockerId && relation.relatedTaskId === taskId)
    )
  })
  let nextBlocked: string[]
  if (add) {
    nextBlocked = target.blockedBy.includes(blockerId)
      ? target.blockedBy
      : [...target.blockedBy, blockerId]
  } else if (hasOtherRelation) {
    nextBlocked = target.blockedBy
  } else {
    nextBlocked = target.blockedBy.filter((id) => id !== blockerId)
  }
  if (
    nextBlocked.length === target.blockedBy.length &&
    nextBlocked.every((id, index) => id === target.blockedBy[index])
  ) {
    return tasks
  }
  return tasks.map((task) => (task.id === taskId ? { ...task, blockedBy: nextBlocked } : task))
}

/** 新建任务关系（校验任务存在 / 非自指 / 不重复 / 不形成 blocking 环）。 */
export async function createTaskRelation(
  draft: TaskRelationDraft,
  createdBy: string | null = null,
): Promise<TaskRelation> {
  const normalized = normalizeTaskRelationDraft(draft)
  return enqueue(async () => {
    const tasks = await readTasks()
    const task = tasks.find((item) => item.id === normalized.taskId)
    const related = tasks.find((item) => item.id === normalized.relatedTaskId)
    if (!task) throw new Error('任务不存在或已被删除')
    if (!related) throw new Error('关联任务不存在或已被删除')
    const index = await readIndex()
    const duplicate = index.relations.some(
      (relation) =>
        relation.type === normalized.type &&
        ((relation.taskId === normalized.taskId && relation.relatedTaskId === normalized.relatedTaskId) ||
          (relation.taskId === normalized.relatedTaskId && relation.relatedTaskId === normalized.taskId)),
    )
    if (duplicate) throw new Error('相同任务关系已存在')
    const relation: TaskRelation = {
      id: crypto.randomUUID(),
      taskId: normalized.taskId,
      relatedTaskId: normalized.relatedTaskId,
      type: normalized.type,
      createdBy,
      createdAt: new Date().toISOString(),
    }
    const nextRelations = [...index.relations, relation]
    await writeIndex({ relations: nextRelations })
    if (relation.type === 'blocked_by' || relation.type === 'blocking') {
      let nextTasks = tasks
      for (const change of affectedBlockedBy(relation)) {
        nextTasks = withBlockedBy(nextTasks, change.taskId, change.blockerId, change.add, nextRelations)
      }
      if (nextTasks !== tasks) await writeTasks(nextTasks)
    }
    return relation
  })
}

/** 删除任务关系并同步清理对应的 blockedBy。 */
export async function deleteTaskRelation(id: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readIndex()
    const relation = index.relations.find((item) => item.id === id)
    if (!relation) throw new Error('任务关系不存在')
    const nextRelations = index.relations.filter((item) => item.id !== id)
    await writeIndex({ relations: nextRelations })
    if (relation.type === 'blocked_by' || relation.type === 'blocking') {
      const tasks = await readTasks()
      let nextTasks = tasks
      for (const change of affectedBlockedBy(relation)) {
        nextTasks = withBlockedBy(
          nextTasks,
          change.taskId,
          change.blockerId,
          false,
          nextRelations,
        )
      }
      if (nextTasks !== tasks) await writeTasks(nextTasks)
    }
    return true
  })
}

/** 删除某任务相关的全部关系（任务删除时调用），返回被删除数量。 */
export async function cleanupTaskRelations(taskId: string): Promise<number> {
  return enqueue(async () => {
    const index = await readIndex()
    const nextRelations = index.relations.filter(
      (relation) => relation.taskId !== taskId && relation.relatedTaskId !== taskId,
    )
    const removed = index.relations.length - nextRelations.length
    if (removed > 0) await writeIndex({ relations: nextRelations })
    return removed
  })
}

export interface MergeDuplicateResult {
  duplicate: Task
  primary: Task
  movedActivity: number
  relation: TaskRelation
}

/**
 * 合并重复任务到主任务：
 * - 迁移重复任务的协作记录（Memo / Submission / Review / Acceptance）到主任务；
 * - 建立 duplicate 关系，标记重复任务 triageState=duplicate / duplicateOf=primaryId；
 * - 不删除原始任务记录，保留可追溯性。
 */
export async function mergeDuplicateTasks(
  duplicateTaskId: string,
  primaryTaskId: string,
  actorId: string | null = null,
): Promise<MergeDuplicateResult> {
  if (duplicateTaskId === primaryTaskId) throw new Error('任务不能合并到自身')
  const movedActivity = await reassignActivityForTask(duplicateTaskId, primaryTaskId)
  const { duplicate, primary, relation } = await enqueue(async () => {
    const tasks = await readTasks()
    const duplicateCurrent = tasks.find((task) => task.id === duplicateTaskId)
    const primaryCurrent = tasks.find((task) => task.id === primaryTaskId)
    if (!duplicateCurrent) throw new Error('重复任务不存在或已被删除')
    if (!primaryCurrent) throw new Error('主任务不存在或已被删除')
    const index = await readIndex()
    let relation = index.relations.find(
      (item) =>
        item.type === 'duplicate' &&
        ((item.taskId === duplicateTaskId && item.relatedTaskId === primaryTaskId) ||
          (item.taskId === primaryTaskId && item.relatedTaskId === duplicateTaskId)),
    )
    if (!relation) {
      relation = {
        id: crypto.randomUUID(),
        taskId: duplicateTaskId,
        relatedTaskId: primaryTaskId,
        type: 'duplicate',
        createdBy: actorId,
        createdAt: new Date().toISOString(),
      }
      await writeIndex({ relations: [...index.relations, relation] })
    }
    const duplicateNext = applyTaskPatch(
      { ...duplicateCurrent, triageState: 'pending' },
      {
        triageState: 'duplicate',
        duplicateOf: primaryTaskId,
        triageReason: `重复于 ${primaryTaskId}`,
        triageSnoozedUntil: null,
      },
    )
    await writeTasks(tasks.map((task) => (task.id === duplicateTaskId ? duplicateNext : task)))
    return { duplicate: duplicateNext, primary: primaryCurrent, relation }
  })
  return { duplicate, primary, movedActivity, relation }
}

/** 归纳某任务的关系统计：blocking/blocked_by/related/duplicate 数量。 */
export function summarizeRelations(
  taskId: string,
  relations: readonly TaskRelation[],
): Record<TaskRelationType, number> {
  const counts: Record<TaskRelationType, number> = {
    blocking: 0,
    blocked_by: 0,
    related: 0,
    duplicate: 0,
  }
  for (const relation of relationsForTask(taskId, relations)) {
    const type = relation.direction === 'incoming' ? inverseRelationType(relation.type) : relation.type
    counts[type] += 1
  }
  return counts
}
