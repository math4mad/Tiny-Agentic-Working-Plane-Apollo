/**
 * Plane 吸纳 P1-1a：项目级时间盒（Cycle）领域模型。
 *
 * - Cycle 归属单个项目，状态 draft / active / completed；
 * - 一个任务最多属于一个 Cycle（Task.cycleId），且 Cycle 必须与任务同项目；
 * - 进度由任务实时派生（total / todo / inProgress / review / done / percent），不保存冗余计数；
 * - 完成周期时可选择将未完成任务迁移到同项目另一个未完成周期（默认保留在原周期）。
 */
import type { Task } from './task'

export const CYCLE_STATUSES = ['draft', 'active', 'completed'] as const
export type CycleStatus = (typeof CYCLE_STATUSES)[number]

export interface CycleProgress {
  total: number
  todo: number
  inProgress: number
  review: number
  done: number
  percent: number
}

export interface Cycle {
  id: string
  projectId: string
  title: string
  description: string
  startDate: string | null
  endDate: string | null
  status: CycleStatus
  leadId: string | null
  version: number
  createdAt: string
  updatedAt: string
  /** GraphQL 派生字段：仅读取时返回，存储不保存。 */
  progress?: CycleProgress
}

export function isValidCycleStatus(value: unknown): value is CycleStatus {
  return value === 'draft' || value === 'active' || value === 'completed'
}

export function normalizeCycleStatus(value: unknown): CycleStatus {
  return isValidCycleStatus(value) ? value : 'draft'
}

/** 周期进度：按任务状态实时统计（completed → done；open → todo）。 */
export function cycleProgress(tasks: readonly Task[]): CycleProgress {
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
  const total = todo + inProgress + review + done
  return {
    total,
    todo,
    inProgress,
    review,
    done,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
  }
}

/** 归一化持久化 Cycle（兼容旧数据 / 损坏字段）。 */
export function normalizeCycle(raw: unknown): Cycle | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<Cycle>
  if (typeof item.id !== 'string' || item.id.trim().length === 0) return null
  if (typeof item.projectId !== 'string' || item.projectId.trim().length === 0) return null
  if (typeof item.title !== 'string' || item.title.trim().length === 0) return null
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.length > 0
      ? item.createdAt
      : new Date(0).toISOString()
  return {
    id: item.id.trim(),
    projectId: item.projectId.trim(),
    title: item.title.trim().slice(0, 120),
    description: typeof item.description === 'string' ? item.description : '',
    startDate:
      typeof item.startDate === 'string' && item.startDate.trim().length > 0
        ? item.startDate.trim()
        : null,
    endDate:
      typeof item.endDate === 'string' && item.endDate.trim().length > 0
        ? item.endDate.trim()
        : null,
    status: normalizeCycleStatus(item.status),
    leadId:
      typeof item.leadId === 'string' && item.leadId.trim().length > 0
        ? item.leadId.trim()
        : null,
    version:
      typeof item.version === 'number' && Number.isFinite(item.version) && item.version >= 1
        ? Math.trunc(item.version)
        : 1,
    createdAt,
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : createdAt,
  }
}
