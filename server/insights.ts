/**
 * Insights 只读聚合服务（Linear P1-6）：按当前主体可见性过滤任务，再用纯函数计算指标。
 * 不修改任何任务 / 协作数据，也不需要新的存储文件。
 */
import { buildReviewTiming, computeInsights, type InsightsMetrics } from '../src/domain/insights'
import { filterTasks, normalizeTaskViewFilters, type TaskViewFilters } from '../src/domain/savedView'
import type { Task } from '../src/domain/task'
import { activitySnapshot } from './activity'
import { readTasks } from './storage'
import { canViewTask, type AccessContext } from './taskAccess'

/** 读取当前主体可见的 Insights 聚合（可选复用 SavedView 筛选条件）。 */
export async function getTaskInsights(
  access: AccessContext,
  rawFilters: TaskViewFilters = {},
  options: { now?: Date } = {},
): Promise<InsightsMetrics> {
  const [allTasks, activity] = await Promise.all([readTasks(), activitySnapshot()])
  const visibleTasks: Task[] = allTasks.filter((task) => canViewTask(task, access))
  const filters = normalizeTaskViewFilters(rawFilters)
  const filtered = filterTasks(visibleTasks, filters, { now: options.now })
  const reviewTiming = buildReviewTiming(
    activity.reviews.map((review) => ({ taskId: review.taskId, createdAt: review.createdAt })),
  )
  return computeInsights(filtered, { reviewTiming, now: options.now })
}
