/**
 * Plane 吸纳 P1-1b：项目交付模块（Module）领域模型。
 *
 * - Module 归属单个项目，表达交付范围 / 时间边界（区别于 Proposal 的目标聚合）；
 * - 一个任务可以同时属于多个 Module（Task.moduleIds），且所有 Module 必须与任务同项目；
 * - 模块进度由任务状态实时派生（total / todo / inProgress / review / done / percent），不存冗余计数；
 * - 标题在项目内唯一（忽略大小写与首尾空白）；
 * - 起止日期（startDate / targetDate）必须同时填写或同时留空，且 startDate <= targetDate。
 */
import type { Task } from './task'

export const MODULE_STATUSES = ['planned', 'in_progress', 'paused', 'completed'] as const
export type ModuleStatus = (typeof MODULE_STATUSES)[number]

export interface ModuleProgress {
  total: number
  todo: number
  inProgress: number
  review: number
  done: number
  percent: number
}

export interface Module {
  id: string
  projectId: string
  title: string
  description: string
  leadId: string | null
  memberIds: string[]
  status: ModuleStatus
  startDate: string | null
  targetDate: string | null
  version: number
  createdAt: string
  updatedAt: string
  /** GraphQL 派生字段：仅读取时返回，存储不保存。 */
  progress?: ModuleProgress
}

export function isValidModuleStatus(value: unknown): value is ModuleStatus {
  return typeof value === 'string' && (MODULE_STATUSES as readonly string[]).includes(value)
}

export function normalizeModuleStatus(value: unknown): ModuleStatus {
  return isValidModuleStatus(value) ? value : 'planned'
}

/** 归一化成员 id 列表：去空白、去重、去空字符串。 */
export function normalizeModuleMemberIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [
    ...new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ]
}

/** 模块进度：按任务状态实时统计（completed → done；open → todo）。 */
export function moduleProgress(tasks: readonly Task[]): ModuleProgress {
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

/** 归一化持久化 Module（兼容旧数据 / 损坏字段）。 */
export function normalizeModule(raw: unknown): Module | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<Module>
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
    leadId:
      typeof item.leadId === 'string' && item.leadId.trim().length > 0
        ? item.leadId.trim()
        : null,
    memberIds: normalizeModuleMemberIds(item.memberIds),
    status: normalizeModuleStatus(item.status),
    startDate:
      typeof item.startDate === 'string' && item.startDate.trim().length > 0
        ? item.startDate.trim()
        : null,
    targetDate:
      typeof item.targetDate === 'string' && item.targetDate.trim().length > 0
        ? item.targetDate.trim()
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
