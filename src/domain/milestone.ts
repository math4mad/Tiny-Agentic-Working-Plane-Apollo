/**
 * 项目里程碑（Milestone）与项目健康更新（Project Update）领域模型与纯函数。
 *
 * - Milestone 归属项目；任务通过 `Task.milestoneId` 关联（可选、同项目校验）；
 * - 里程碑进度由任务状态实时派生，不保存冗余计数；
 * - ProjectUpdate 表达「健康度（on track / at risk / off track）+ 富文本说明」，
 *   最新一条的 health 即项目当前健康度。
 */
import type { Task } from './task'

export const PROJECT_HEALTH_VALUES = ['on_track', 'at_risk', 'off_track'] as const
export type ProjectHealth = (typeof PROJECT_HEALTH_VALUES)[number]

export interface Milestone {
  id: string
  projectId: string
  title: string
  description: string
  /** 目标日期 yyyy-mm-dd；未设置为 null。 */
  targetDate: string | null
  order: number
  createdAt: string
  updatedAt: string
  version: number
  /** GraphQL 派生字段：仅读取时返回，存储不保存。 */
  progress?: MilestoneProgress
}

export interface MilestoneProgress {
  total: number
  todo: number
  inProgress: number
  review: number
  done: number
  /** 0–100 整数百分比。 */
  percent: number
}

export interface ProjectUpdate {
  id: string
  projectId: string
  health: ProjectHealth
  /** Markdown 进展说明。 */
  body: string
  authorId: string | null
  authorName: string
  createdAt: string
  updatedAt: string
  version: number
}

/** 统计某里程碑下任务的状态分布与完成百分比。 */
export function milestoneProgress(tasks: readonly Task[]): MilestoneProgress {
  let todo = 0
  let inProgress = 0
  let review = 0
  let done = 0
  for (const task of tasks) {
    if (task.status === 'completed') done += 1
    else if (task.status === 'in_progress') inProgress += 1
    else if (task.status === 'review') review += 1
    else todo += 1
  }
  const total = tasks.length
  return {
    total,
    todo,
    inProgress,
    review,
    done,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
  }
}

export function isValidProjectHealth(value: unknown): value is ProjectHealth {
  return typeof value === 'string' && (PROJECT_HEALTH_VALUES as readonly string[]).includes(value)
}

/** 项目当前健康度：取最新一条 Update 的 health；没有更新时为 null。 */
export function latestProjectHealth(
  updates: readonly ProjectUpdate[],
  projectId?: string,
): ProjectHealth | null {
  const latest = [...updates]
    .filter((update) => projectId === undefined || update.projectId === projectId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  return latest?.health ?? null
}
