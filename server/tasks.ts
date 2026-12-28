// FP: fp-ts (Either) - 复用领域校验，把校验错误转成 GraphQL 异常。
import * as E from 'fp-ts/Either'
import { todayIso } from '../src/domain/date'
import {
  activeClaim,
  applyTaskPatch,
  applyTaskReviewResult,
  blockerCount,
  clearExpiredClaim,
  makeTask,
  sortTasks,
  type ReviewConclusion,
  type Task,
  type TaskDraft,
  type TaskId,
  type TaskOrigin,
  type TaskPatch,
} from '../src/domain/task'
import { validateTeam } from '../src/domain/team'
import { validateTaskDraft } from '../src/domain/validation'
import { tasksForView } from '../src/domain/views'
import type { TaskListQuery } from '../src/shared/taskApi'
import type { Actor } from '../src/domain/activity'
import { deleteActivityForTask } from './activity'
import { deleteTaskEngagement } from './taskEngagement'
import { enqueue, readTasks, writeTasks } from './storage'
import { evaluateTriageRulesForInput, resolveInitialTriageFields } from './triage'
import { cleanupTaskRelations } from './taskRelations'
import { getProjectWorkflowSettings } from './workflowSettings'

/**
 * B/S 模式的任务服务：领域规则与纯 TS 的 `src/domain` 保持一致，
 * 并在 Step 4 增加多用户字段：负责人 / 上报人 / 版本 / 认领超时 / 动态阻塞数。
 */

/** 按条件读取任务；`view` 过滤与界面使用同一套规则。 */
export async function listTasks(query: TaskListQuery = {}): Promise<Task[]> {
  const tasks = (await readTasks()).map((task) => clearExpiredClaim(task))
  const filtered = tasks.filter((task) => {
    if (query.status !== undefined && task.status !== query.status) return false
    if (query.bucket !== undefined && task.bucket !== query.bucket) return false
    return true
  })

  if (query.view !== undefined) {
    return tasksForView(filtered, query.view, query.today ?? todayIso())
  }
  return sortTasks(filtered)
}

/** 按 id 读取单个任务，不存在时返回 null。 */
export async function getTask(id: TaskId): Promise<Task | null> {
  const tasks = await readTasks()
  const task = tasks.find((item) => item.id === id)
  return task ? clearExpiredClaim(task) : null
}

/**
 * 校验任务父卡（关联卡片）关系：父任务必须存在、不能指向自己、不能形成环。
 * 返回规范化后的父任务 id（空值归一化为 null）。
 */
export function validateTaskParentId(
  tasks: readonly Task[],
  taskId: string,
  parentId: string | null | undefined,
): string | null {
  if (parentId === undefined || parentId === null) return null
  const normalized = parentId.trim()
  if (normalized.length === 0) return null
  if (normalized === taskId) throw new Error('任务不能关联为自己')
  const byId = new Map(tasks.map((task) => [task.id, task]))
  if (!byId.has(normalized)) throw new Error('关联的父任务不存在或已被删除')
  const seen = new Set<string>([taskId])
  let cursor: string | null = normalized
  while (cursor !== null && cursor.length > 0) {
    if (seen.has(cursor)) throw new Error('任务关联不能形成环')
    seen.add(cursor)
    cursor = byId.get(cursor)?.parentId ?? null
  }
  return normalized
}

/** 创建任务时的可选来源 / 触发主体（Linear P1-1 Triage）。 */
export interface CreateTaskOptions {
  /** 任务来源；省略时按 reporter / draft.origin 推断。 */
  origin?: TaskOrigin
  /** 触发主体类型（Agent 创建默认 origin=agent）。 */
  actorKind?: 'human' | 'agent'
  /** 命中 Triage 规则后的回调（由 resolver 写审计）。 */
  onRuleMatch?: (ruleIds: string[]) => void
}

/** 校验并创建任务（一次写入任务卡、Team 配置与上报人；执行 Triage 规则并决定是否进入分诊队列）。 */
export async function createTask(
  draft: TaskDraft,
  reporterId: string | null = null,
  options: CreateTaskOptions = {},
): Promise<Task> {
  const validated = validateTaskDraft(draft)
  if (E.isLeft(validated)) throw new Error(validated.left[0].message)

  const origin: TaskOrigin =
    options.origin ??
    draft.origin ??
    (options.actorKind === 'agent' || (options.actorKind === undefined && reporterId === null)
      ? 'agent'
      : 'manual')
  const ruleResult = await evaluateTriageRulesForInput({
    title: validated.right.title,
    notes: validated.right.notes,
    tags: validated.right.tags,
    origin,
    priority: validated.right.priority,
    projectId: validated.right.projectId,
  })
  if (ruleResult.matchedRuleIds.length > 0) options.onRuleMatch?.(ruleResult.matchedRuleIds)
  const rulePatch = ruleResult.taskPatch
  const finalProjectId =
    rulePatch.projectId !== undefined ? rulePatch.projectId : validated.right.projectId
  const triage = await resolveInitialTriageFields(origin, finalProjectId)
  const mergedDraft: TaskDraft = {
    ...validated.right,
    title: validated.right.title,
    notes: rulePatch.notes ?? validated.right.notes,
    parentId: validated.right.parentId,
    milestoneId: validated.right.milestoneId,
    proposalId: validated.right.proposalId,
    tags: rulePatch.tags ?? validated.right.tags,
    priority: rulePatch.priority ?? validated.right.priority,
    projectId: finalProjectId,
    assigneeId:
      rulePatch.assigneeId !== undefined
        ? rulePatch.assigneeId
        : (draft.assigneeId ?? validated.right.assigneeId ?? null),
    delegate: rulePatch.delegate ?? validated.right.delegate,
    blockedBy: draft.blockedBy ?? [],
    visibility: validated.right.visibility,
    visibleUserIds: validated.right.visibleUserIds,
    origin: triage.origin,
    triageState: draft.triageState ?? triage.triageState,
  }

  return enqueue(async () => {
    const tasks = await readTasks()
    const id = crypto.randomUUID()
    const parentId = validateTaskParentId(tasks, id, mergedDraft.parentId)
    const task = makeTask(id, {
      ...mergedDraft,
      parentId,
      reporterId,
    })
    await writeTasks([task, ...tasks])
    return task
  })
}

/** 局部更新任务；标题被清空、Team 配置非法或版本冲突时拒绝写入。 */
export async function updateTask(
  id: TaskId,
  patch: TaskPatch,
  options: { expectedVersion?: number; actor?: Actor } = {},
): Promise<Task> {
  const title = patch.title?.trim()
  if (title !== undefined && title.length === 0) throw new Error('任务标题不能为空')
  if (title !== undefined) patch = { ...patch, title }

  const teamError = validateTeam(patch.team)
  if (teamError !== null) throw new Error(teamError)

  return enqueue(async () => {
    const tasks = await readTasks()
    const current = tasks.find((task) => task.id === id)
    if (!current) throw new Error('任务不存在或已被删除')

    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`任务版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }

    const normalizedPatch: TaskPatch =
      patch.parentId !== undefined
        ? { ...patch, parentId: validateTaskParentId(tasks, id, patch.parentId) }
        : patch
    const updated = applyTaskPatch(clearExpiredClaim(current), normalizedPatch)
    let nextTasks = tasks.map((task) => (task.id === id ? updated : task))

    // 父子自动完成规则：仅在项目显式开启对应开关时生效（Linear P1-2b）。
    if (patch.status === 'completed' && current.status !== 'completed' && updated.projectId !== null) {
      const settings = await getProjectWorkflowSettings(updated.projectId)
      if (settings.autoCompleteChildrenOnParentDone) {
        const now = new Date()
        const stamp = now.toISOString()
        nextTasks = nextTasks.map((task) => {
          if (task.parentId !== id || task.status === 'completed') return task
          if (task.bucket === 'pending') return task
          return {
            ...task,
            status: 'completed',
            completedAt: stamp,
            version: task.version + 1,
            updatedAt: stamp,
          }
        })
      }
      if (settings.autoCompleteParentOnAllChildrenDone && updated.parentId !== null) {
        const parent = nextTasks.find((task) => task.id === updated.parentId)
        if (parent !== undefined && parent.status !== 'completed') {
          const children = nextTasks.filter((task) => task.parentId === parent.id)
          if (children.length > 0 && children.every((child) => child.status === 'completed')) {
            const stamp = new Date().toISOString()
            const parentUpdated: Task = {
              ...parent,
              status: 'completed',
              completedAt: stamp,
              version: parent.version + 1,
              updatedAt: stamp,
            }
            nextTasks = nextTasks.map((task) => (task.id === parent.id ? parentUpdated : task))
          }
        }
      }
    }

    await writeTasks(nextTasks)
    return updated
  })
}

/**
 * 认领任务：已被他人有效认领时拒绝；超过 TTL 的旧认领允许接管。
 * 认领时若任务仍为待办（open），自动进入进行中（in_progress），对应 todo -> doing；
 * 调用方（resolver）据此触发 task status hooks。
 */
export async function claimTask(id: TaskId, userId: string): Promise<Task> {
  return enqueue(async () => {
    const tasks = await readTasks()
    const current = tasks.find((task) => task.id === id)
    if (!current) throw new Error('任务不存在或已被删除')

    const claim = activeClaim(current)
    if (claim !== null && claim.claimedBy !== userId) {
      throw new Error(`任务已被 ${claim.claimedBy} 认领`)
    }
    const base = clearExpiredClaim(current, new Date())
    // 同一认领人重复认领且已不在待办：保持幂等，不再递增版本。
    if (claim !== null && claim.claimedBy === userId && base.status !== 'open') return base

    const now = new Date()
    const updated: Task = {
      ...base,
      status: base.status === 'open' ? 'in_progress' : base.status,
      claimedBy: userId,
      claimedAt: now.toISOString(),
      version: current.version + 1,
      updatedAt: now.toISOString(),
    }
    await writeTasks(tasks.map((task) => (task.id === id ? updated : task)))
    return updated
  })
}

/** 释放认领：只有当前认领人可以释放。 */
export async function releaseTask(id: TaskId, userId: string): Promise<Task> {
  return enqueue(async () => {
    const tasks = await readTasks()
    const current = tasks.find((task) => task.id === id)
    if (!current) throw new Error('任务不存在或已被删除')

    const claim = activeClaim(current)
    if (claim !== null && claim.claimedBy !== userId) {
      throw new Error('只有认领人可以释放该任务')
    }

    const now = new Date()
    const updated: Task = {
      ...clearExpiredClaim(current, now),
      claimedBy: null,
      claimedAt: null,
      version: current.version + 1,
      updatedAt: now.toISOString(),
    }
    await writeTasks(tasks.map((task) => (task.id === id ? updated : task)))
    return updated
  })
}

/** 记录一次任务验收结果：更新 reviewStatus / reviewedBy / reviewedAt / reviewCommit 并递增版本。 */
export async function recordTaskAcceptanceResult(
  id: TaskId,
  input: {
    conclusion: ReviewConclusion
    reviewer: Actor
    commit?: string | null
    at?: string
  },
): Promise<Task> {
  return enqueue(async () => {
    const tasks = await readTasks()
    const current = tasks.find((task) => task.id === id)
    if (!current) throw new Error('任务不存在或已被删除')
    const updated = applyTaskReviewResult(clearExpiredClaim(current), input)
    await writeTasks(tasks.map((task) => (task.id === id ? updated : task)))
    return updated
  })
}

/** 动态计算某任务当前的阻塞数。 */
export async function blockersForTask(task: Task): Promise<number> {
  const tasks = await readTasks()
  return blockerCount(task, tasks)
}

/** 删除任务并联动清理其协作记录（与协作服务保持一致）；子卡解除关联后保留。 */
export async function deleteTask(id: TaskId): Promise<void> {
  await enqueue(async () => {
    const tasks = await readTasks()
    const now = new Date().toISOString()
    const nextTasks = tasks
      .filter((task) => task.id !== id)
      .map((task) =>
        task.parentId === id
          ? { ...task, parentId: null, version: task.version + 1, updatedAt: now }
          : task,
      )
    await writeTasks(nextTasks)
  })
  await deleteActivityForTask(id)
  await deleteTaskEngagement(id)
  await cleanupTaskRelations(id)
}
