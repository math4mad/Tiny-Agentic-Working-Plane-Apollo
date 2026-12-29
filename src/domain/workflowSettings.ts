/**
 * 项目级工作流设置（Linear P1-2）：
 * - Triage 分诊开关（P1-1 共用）；
 * - 父子任务自动完成规则（需 Human 显式启用，遵守证据门禁语义）；
 * - 状态类别映射与展示配置（保留 canonical TaskStatus 枚举，不改状态机契约）。
 */
import type { TaskStatus } from './task'

/** canonical 状态类别：用于展示与统计口径，不改变 TaskStatus 硬门禁枚举。 */
export const TASK_STATUS_CATEGORIES = [
  'backlog',
  'todo',
  'in_progress',
  'review',
  'done',
  'canceled',
  'duplicate',
] as const

export type TaskStatusCategory = (typeof TASK_STATUS_CATEGORIES)[number]

/** canonical TaskStatus → 状态类别。canceled / duplicate 预留给未来独立状态提案。 */
export const TASK_STATUS_CATEGORY_MAP: Record<TaskStatus, TaskStatusCategory> = {
  open: 'todo',
  in_progress: 'in_progress',
  review: 'review',
  completed: 'done',
}

/** 单个 canonical 状态的展示配置（名称 / 颜色 / 顺序）。 */
export interface StatusDisplayConfig {
  label: string
  color: string
  order: number
}

/** 项目级工作流设置。 */
export interface ProjectWorkflowSettings {
  projectId: string
  triageEnabled: boolean
  autoCompleteChildrenOnParentDone: boolean
  autoCompleteParentOnAllChildrenDone: boolean
  /** 项目级轻量 Time Tracking 开关（默认关闭）。 */
  timeTrackingEnabled: boolean
  statusDisplay: Record<TaskStatus, StatusDisplayConfig>
  updatedAt: string
  version: number
}

/** 工作流设置草稿（局部更新）。 */
export interface ProjectWorkflowSettingsPatch {
  triageEnabled?: boolean
  autoCompleteChildrenOnParentDone?: boolean
  autoCompleteParentOnAllChildrenDone?: boolean
  timeTrackingEnabled?: boolean
  statusDisplay?: Partial<Record<TaskStatus, Partial<StatusDisplayConfig>>>
}

const DEFAULT_STATUS_DISPLAY: Record<TaskStatus, StatusDisplayConfig> = {
  open: { label: '待办', color: '#64748b', order: 0 },
  in_progress: { label: '进行中', color: '#0284c7', order: 1 },
  review: { label: '待评审', color: '#7c3aed', order: 2 },
  completed: { label: '已完成', color: '#059669', order: 3 },
}

function isTaskStatus(value: unknown): value is TaskStatus {
  return value === 'open' || value === 'in_progress' || value === 'review' || value === 'completed'
}

/** 返回 canonical 状态所属的展示 / 统计类别。 */
export function statusCategoryFor(status: TaskStatus): TaskStatusCategory {
  return TASK_STATUS_CATEGORY_MAP[status]
}

/** 归一化单个展示配置：空值回退默认。 */
export function normalizeStatusDisplay(
  value: unknown,
  fallback: StatusDisplayConfig,
): StatusDisplayConfig {
  if (typeof value !== 'object' || value === null) return { ...fallback }
  const raw = value as Record<string, unknown>
  const label =
    typeof raw.label === 'string' && raw.label.trim().length > 0
      ? raw.label.trim().slice(0, 40)
      : fallback.label
  const color =
    typeof raw.color === 'string' && raw.color.trim().length > 0
      ? raw.color.trim().slice(0, 32)
      : fallback.color
  const order =
    typeof raw.order === 'number' && Number.isFinite(raw.order) ? Math.trunc(raw.order) : fallback.order
  return { label, color, order }
}

/** 归一化完整状态展示配置。 */
export function normalizeStatusDisplayMap(value: unknown): Record<TaskStatus, StatusDisplayConfig> {
  const source =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  return {
    open: normalizeStatusDisplay(source.open, DEFAULT_STATUS_DISPLAY.open),
    in_progress: normalizeStatusDisplay(source.in_progress, DEFAULT_STATUS_DISPLAY.in_progress),
    review: normalizeStatusDisplay(source.review, DEFAULT_STATUS_DISPLAY.review),
    completed: normalizeStatusDisplay(source.completed, DEFAULT_STATUS_DISPLAY.completed),
  }
}

/** 默认项目工作流设置：所有自动化开关默认关闭，避免隐式行为。 */
export function defaultProjectWorkflowSettings(
  projectId: string,
  now: string = new Date().toISOString(),
): ProjectWorkflowSettings {
  return {
    projectId,
    triageEnabled: false,
    autoCompleteChildrenOnParentDone: false,
    autoCompleteParentOnAllChildrenDone: false,
    timeTrackingEnabled: false,
    statusDisplay: normalizeStatusDisplayMap(undefined),
    updatedAt: now,
    version: 1,
  }
}

/** 归一化持久化 / 外部输入的项目工作流设置。 */
export function normalizeProjectWorkflowSettings(
  projectId: string,
  raw: unknown,
): ProjectWorkflowSettings {
  const base = defaultProjectWorkflowSettings(projectId)
  if (typeof raw !== 'object' || raw === null) return base
  const item = raw as Partial<ProjectWorkflowSettings>
  const statusDisplay: Record<TaskStatus, StatusDisplayConfig> = normalizeStatusDisplayMap(
    item.statusDisplay,
  )
  // 支持外部传入局部状态配置。
  if (typeof item.statusDisplay === 'object' && item.statusDisplay !== null) {
    for (const status of Object.keys(statusDisplay) as TaskStatus[]) {
      if (isTaskStatus(status)) {
        statusDisplay[status] = normalizeStatusDisplay(
          (item.statusDisplay as Record<string, unknown>)[status],
          statusDisplay[status],
        )
      }
    }
  }
  return {
    projectId,
    triageEnabled: item.triageEnabled === true,
    autoCompleteChildrenOnParentDone: item.autoCompleteChildrenOnParentDone === true,
    autoCompleteParentOnAllChildrenDone: item.autoCompleteParentOnAllChildrenDone === true,
    timeTrackingEnabled: item.timeTrackingEnabled === true,
    statusDisplay,
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : base.updatedAt,
    version:
      typeof item.version === 'number' && item.version > 0 ? Math.floor(item.version) : 1,
  }
}

/** 应用局部设置补丁（纯函数，不改变 version/updatedAt）。 */
export function applyProjectWorkflowSettingsPatch(
  current: ProjectWorkflowSettings,
  patch: ProjectWorkflowSettingsPatch,
): ProjectWorkflowSettings {
  const statusDisplay: Record<TaskStatus, StatusDisplayConfig> = {
    open: { ...current.statusDisplay.open },
    in_progress: { ...current.statusDisplay.in_progress },
    review: { ...current.statusDisplay.review },
    completed: { ...current.statusDisplay.completed },
  }
  if (patch.statusDisplay !== undefined) {
    for (const status of Object.keys(statusDisplay) as TaskStatus[]) {
      const partial = patch.statusDisplay[status]
      if (partial !== undefined) {
        statusDisplay[status] = normalizeStatusDisplay(
          { ...statusDisplay[status], ...partial },
          statusDisplay[status],
        )
      }
    }
  }
  return {
    ...current,
    triageEnabled:
      patch.triageEnabled !== undefined ? patch.triageEnabled === true : current.triageEnabled,
    autoCompleteChildrenOnParentDone:
      patch.autoCompleteChildrenOnParentDone !== undefined
        ? patch.autoCompleteChildrenOnParentDone === true
        : current.autoCompleteChildrenOnParentDone,
    autoCompleteParentOnAllChildrenDone:
      patch.autoCompleteParentOnAllChildrenDone !== undefined
        ? patch.autoCompleteParentOnAllChildrenDone === true
        : current.autoCompleteParentOnAllChildrenDone,
    timeTrackingEnabled:
      patch.timeTrackingEnabled !== undefined
        ? patch.timeTrackingEnabled === true
        : current.timeTrackingEnabled,
    statusDisplay,
  }
}

/** 按展示顺序排序的 canonical 状态列表。 */
export function orderedTaskStatuses(
  settings: ProjectWorkflowSettings,
): Array<{ status: TaskStatus; category: TaskStatusCategory; display: StatusDisplayConfig }> {
  return (Object.keys(TASK_STATUS_CATEGORY_MAP) as TaskStatus[])
    .map((status) => ({
      status,
      category: statusCategoryFor(status),
      display: settings.statusDisplay[status],
    }))
    .sort((a, b) => a.display.order - b.display.order || a.status.localeCompare(b.status))
}
