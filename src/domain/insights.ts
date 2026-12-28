/**
 * Linear P1-6：Insights 只读任务与 Agent 度量（纯函数）。
 *
 * 口径说明：
 * - Lead Time：createdAt → completedAt（已完成任务）；
 * - Cycle Time：认领 / 开始执行时间（claimedAt，缺失回退 createdAt）→ completedAt；
 * - Review Wait：首次评论（Review）时间 → completedAt（仅统计已完成且有评论的任务）；
 * - 完成率按 0–100 的百分比返回（保留一位小数）。
 */
import type { Task, TaskPriority, TaskStatus } from './task'

export interface InsightsReviewTiming {
  firstReviewAt: string | null
  lastReviewAt: string | null
}

export interface InsightsByDelegate {
  key: string
  label: string
  kind: 'agent' | 'expert' | 'unassigned'
  count: number
  completed: number
  inProgress: number
}

export interface InsightsByAssignee {
  key: string
  count: number
  completed: number
}

export interface InsightsMetrics {
  total: number
  open: number
  inProgress: number
  review: number
  completed: number
  pending: number
  blocked: number
  overdue: number
  completionRate: number
  avgLeadTimeHours: number | null
  avgCycleTimeHours: number | null
  avgReviewWaitHours: number | null
  byStatus: Array<{ status: TaskStatus; count: number }>
  byPriority: Array<{ priority: TaskPriority; count: number }>
  byDelegate: InsightsByDelegate[]
  byAssignee: InsightsByAssignee[]
}

function hoursBetween(startIso: string | null, endIso: string | null): number | null {
  if (startIso === null || endIso === null) return null
  const start = Date.parse(startIso)
  const end = Date.parse(endIso)
  if (Number.isNaN(start) || Number.isNaN(end)) return null
  if (end < start) return null
  return (end - start) / 3_600_000
}

function average(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sum = values.reduce((acc, value) => acc + value, 0)
  return Math.round((sum / values.length) * 100) / 100
}

function delegateKey(task: Task): { key: string; label: string; kind: 'agent' | 'expert' | 'unassigned' } {
  if (task.delegate === null) {
    return { key: 'unassigned', label: '未委派', kind: 'unassigned' }
  }
  return {
    key: `${task.delegate.kind}:${task.delegate.id}`,
    label: task.delegate.name,
    kind: task.delegate.kind,
  }
}

/**
 * 聚合任务 Insights。
 * @param tasks 已按可见性过滤后的任务集合
 * @param options.reviewTiming 按 taskId 的评论时间信息（可选，用于 Review Wait）
 * @param options.now 计算逾期使用的当前时间
 */
export function computeInsights(
  tasks: readonly Task[],
  options: {
    reviewTiming?: ReadonlyMap<string, InsightsReviewTiming>
    now?: Date
  } = {},
): InsightsMetrics {
  const now = options.now ?? new Date()
  const todayIsoDate = now.toISOString().slice(0, 10)
  const statusCounts: Record<TaskStatus, number> = {
    open: 0,
    in_progress: 0,
    review: 0,
    completed: 0,
  }
  const priorityCounts: Record<TaskPriority, number> = { high: 0, medium: 0, low: 0 }
  const delegateMap = new Map<string, InsightsByDelegate>()
  const assigneeMap = new Map<string, InsightsByAssignee>()
  const leadTimes: number[] = []
  const cycleTimes: number[] = []
  const reviewWaits: number[] = []
  let pending = 0
  let blocked = 0
  let overdue = 0

  for (const task of tasks) {
    statusCounts[task.status] += 1
    priorityCounts[task.priority] += 1
    if (task.bucket === 'pending' && task.status !== 'completed') pending += 1
    if (task.blockedBy.length > 0) blocked += 1
    if (
      task.status !== 'completed' &&
      task.bucket !== 'pending' &&
      task.dueDate !== null &&
      task.dueDate < todayIsoDate
    ) {
      overdue += 1
    }

    if (task.status === 'completed' && task.completedAt !== null) {
      const lead = hoursBetween(task.createdAt, task.completedAt)
      if (lead !== null) leadTimes.push(lead)
      const cycle = hoursBetween(task.claimedAt ?? task.createdAt, task.completedAt)
      if (cycle !== null) cycleTimes.push(cycle)
      const timing = options.reviewTiming?.get(task.id)
      if (timing?.firstReviewAt != null) {
        const wait = hoursBetween(timing.firstReviewAt, task.completedAt)
        if (wait !== null) reviewWaits.push(wait)
      }
    }

    const delegate = delegateKey(task)
    const existingDelegate = delegateMap.get(delegate.key) ?? {
      key: delegate.key,
      label: delegate.label,
      kind: delegate.kind,
      count: 0,
      completed: 0,
      inProgress: 0,
    }
    existingDelegate.count += 1
    if (task.status === 'completed') existingDelegate.completed += 1
    if (task.status === 'in_progress') existingDelegate.inProgress += 1
    delegateMap.set(delegate.key, existingDelegate)

    const assigneeKey = task.assigneeId ?? 'unassigned'
    const existingAssignee = assigneeMap.get(assigneeKey) ?? {
      key: assigneeKey,
      count: 0,
      completed: 0,
    }
    existingAssignee.count += 1
    if (task.status === 'completed') existingAssignee.completed += 1
    assigneeMap.set(assigneeKey, existingAssignee)
  }

  const total = tasks.length
  const completed = statusCounts.completed
  return {
    total,
    open: statusCounts.open,
    inProgress: statusCounts.in_progress,
    review: statusCounts.review,
    completed,
    pending,
    blocked,
    overdue,
    completionRate: total === 0 ? 0 : Math.round((completed / total) * 1000) / 10,
    avgLeadTimeHours: average(leadTimes),
    avgCycleTimeHours: average(cycleTimes),
    avgReviewWaitHours: average(reviewWaits),
    byStatus: (['open', 'in_progress', 'review', 'completed'] as TaskStatus[]).map((status) => ({
      status,
      count: statusCounts[status],
    })),
    byPriority: (['high', 'medium', 'low'] as TaskPriority[]).map((priority) => ({
      priority,
      count: priorityCounts[priority],
    })),
    byDelegate: [...delegateMap.values()].sort(
      (a, b) => b.count - a.count || a.key.localeCompare(b.key),
    ),
    byAssignee: [...assigneeMap.values()].sort(
      (a, b) => b.count - a.count || a.key.localeCompare(b.key),
    ),
  }
}

/** 从协作记录（reviews）派生每任务首次 / 最后评论时间。 */
export function buildReviewTiming(
  reviews: ReadonlyArray<{ taskId: string; createdAt: string }>,
): Map<string, InsightsReviewTiming> {
  const map = new Map<string, InsightsReviewTiming>()
  for (const review of reviews) {
    const existing = map.get(review.taskId)
    if (existing === undefined) {
      map.set(review.taskId, {
        firstReviewAt: review.createdAt,
        lastReviewAt: review.createdAt,
      })
    } else {
      if (existing.firstReviewAt === null || review.createdAt < existing.firstReviewAt) {
        existing.firstReviewAt = review.createdAt
      }
      if (existing.lastReviewAt === null || review.createdAt > existing.lastReviewAt) {
        existing.lastReviewAt = review.createdAt
      }
    }
  }
  return map
}
