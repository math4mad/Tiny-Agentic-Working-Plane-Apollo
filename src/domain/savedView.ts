/**
 * 自定义保存视图（Saved View）领域模型与纯函数。
 *
 * - SavedView 只保存视图元数据与筛选/分组/排序/展示配置，不复制任务数据；
 * - 任务可见性（private）由服务端按当前主体过滤后再传入这里；
 * - 同一套 filter/sort/group 纯函数同时用于：已保存视图、URL 分享状态与前端即时预览。
 */
import { addDays, todayIso } from './date'
import { autoPartitionTasks } from './views'
import {
  blockerCount,
  TASK_BUCKETS,
  TASK_PRIORITIES,
  type Task,
  type TaskBucket,
  type TaskPriority,
  type TaskStatus,
} from './task'

export const SAVED_VIEW_SCOPES = ['workspace', 'project'] as const
export type SavedViewScope = (typeof SAVED_VIEW_SCOPES)[number]

export const SAVED_VIEW_GROUP_BYS = [
  'none',
  'status',
  'priority',
  'bucket',
  'assignee',
  'project',
  'proposal',
  'milestone',
  'cycle',
  'module',
  'auto',
] as const
export type SavedViewGroupBy = (typeof SAVED_VIEW_GROUP_BYS)[number]

export const SAVED_VIEW_SORT_BYS = [
  'priority',
  'status',
  'dueDate',
  'createdAt',
  'updatedAt',
  'title',
] as const
export type SavedViewSortBy = (typeof SAVED_VIEW_SORT_BYS)[number]

export const SAVED_VIEW_SORT_DIRECTIONS = ['asc', 'desc'] as const
export type SavedViewSortDirection = (typeof SAVED_VIEW_SORT_DIRECTIONS)[number]

export const SAVED_VIEW_LAYOUTS = ['list', 'board'] as const
export type SavedViewLayout = (typeof SAVED_VIEW_LAYOUTS)[number]

export const TASK_VIEW_DUE_FILTERS = ['overdue', 'today', 'week', 'none'] as const
export type TaskViewDueFilter = (typeof TASK_VIEW_DUE_FILTERS)[number]

/** 任务视图的筛选条件；所有字段都是可选且按 AND 组合。 */
export interface TaskViewFilters {
  statuses?: TaskStatus[]
  priorities?: TaskPriority[]
  buckets?: TaskBucket[]
  /** 负责人 User / Agent id；特殊值 `unassigned` 表示未分配。 */
  assigneeId?: string
  projectId?: string
  /** 提案 id；特殊值 `none` 表示无提案。 */
  proposalId?: string
  /** 里程碑 id；特殊值 `none` 表示无里程碑。 */
  milestoneId?: string
  /** 周期（Cycle）id；特殊值 `none` 表示未加入周期。 */
  cycleId?: string
  /** 交付模块（Module）id；特殊值 `none` 表示未加入任何模块。 */
  moduleId?: string
  /** 标签（忽略大小写、任一命中）。 */
  tag?: string
  visibility?: 'workspace' | 'private'
  due?: TaskViewDueFilter
  /** true 表示仅显示有未完成前置依赖的任务。 */
  blocked?: boolean
  /** 标题 / 备注 / 标签的包含搜索。 */
  query?: string
}

/** 视图状态的统一形状（SavedView 与 URL 查询参数共用）。 */
export interface TaskViewQueryState {
  filters: TaskViewFilters
  groupBy: SavedViewGroupBy
  sortBy: SavedViewSortBy
  sortDirection: SavedViewSortDirection
  layout: SavedViewLayout
}

/** 保存的视图实体。 */
export interface SavedView extends TaskViewQueryState {
  id: string
  /** workspace：可跨项目；project：限定到 projectId。 */
  scope: SavedViewScope
  projectId: string | null
  name: string
  description: string
  visibleFields: string[]
  /** 共享视图对工作区成员可见；个人视图仅 ownerId 可见。 */
  isShared: boolean
  pinned: boolean
  ownerId: string | null
  createdAt: string
  updatedAt: string
  version: number
}

export interface SavedViewDraft {
  scope?: SavedViewScope
  projectId?: string | null
  name: string
  description?: string | null
  filters?: TaskViewFilters | null
  groupBy?: SavedViewGroupBy | null
  sortBy?: SavedViewSortBy | null
  sortDirection?: SavedViewSortDirection | null
  layout?: SavedViewLayout | null
  visibleFields?: string[] | null
  isShared?: boolean | null
  pinned?: boolean | null
}

export interface SavedViewPatch {
  name?: string
  description?: string | null
  filters?: TaskViewFilters | null
  groupBy?: SavedViewGroupBy | null
  sortBy?: SavedViewSortBy | null
  sortDirection?: SavedViewSortDirection | null
  layout?: SavedViewLayout | null
  visibleFields?: string[] | null
  isShared?: boolean | null
  pinned?: boolean | null
  projectId?: string | null
  scope?: SavedViewScope | null
}

/** 默认视图状态：等价于未设置任何筛选的列表（按更新时间倒序）。 */
export const DEFAULT_TASK_VIEW_STATE: TaskViewQueryState = {
  filters: {},
  groupBy: 'status',
  sortBy: 'updatedAt',
  sortDirection: 'desc',
  layout: 'list',
}

const STATUS_VALUES: readonly TaskStatus[] = ['open', 'in_progress', 'review', 'completed']
const PRIORITY_VALUES: readonly TaskPriority[] = TASK_PRIORITIES
const BUCKET_VALUES: readonly TaskBucket[] = TASK_BUCKETS
const MAX_QUERY_LENGTH = 120
const MAX_TAG_LENGTH = 40
const MAX_ID_LENGTH = 80
const MAX_VISIBLE_FIELDS = 30

function normalizeString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined
  return trimmed.slice(0, maxLength)
}

function normalizeEnumArray<T extends string>(
  raw: unknown,
  allowed: readonly T[],
): T[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const values = [...new Set(raw.filter((item): item is T => typeof item === 'string' && (allowed as readonly string[]).includes(item)))]
  return values.length > 0 ? values : undefined
}

/** 归一化任意来源的筛选条件：丢弃非法字段 / 空值，限制长度。 */
export function normalizeTaskViewFilters(raw: unknown): TaskViewFilters {
  if (typeof raw !== 'object' || raw === null) return {}
  const input = raw as Record<string, unknown>
  const filters: TaskViewFilters = {}
  const statuses = normalizeEnumArray(input.statuses, STATUS_VALUES)
  if (statuses !== undefined) filters.statuses = statuses
  const priorities = normalizeEnumArray(input.priorities, PRIORITY_VALUES)
  if (priorities !== undefined) filters.priorities = priorities
  const buckets = normalizeEnumArray(input.buckets, BUCKET_VALUES)
  if (buckets !== undefined) filters.buckets = buckets

  const assigneeId = normalizeString(input.assigneeId, MAX_ID_LENGTH)
  if (assigneeId !== undefined) filters.assigneeId = assigneeId
  const projectId = normalizeString(input.projectId, MAX_ID_LENGTH)
  if (projectId !== undefined) filters.projectId = projectId
  const proposalId = normalizeString(input.proposalId, MAX_ID_LENGTH)
  if (proposalId !== undefined) filters.proposalId = proposalId
  const milestoneId = normalizeString(input.milestoneId, MAX_ID_LENGTH)
  if (milestoneId !== undefined) filters.milestoneId = milestoneId
  const cycleId = normalizeString(input.cycleId, MAX_ID_LENGTH)
  if (cycleId !== undefined) filters.cycleId = cycleId
  const moduleId = normalizeString(input.moduleId, MAX_ID_LENGTH)
  if (moduleId !== undefined) filters.moduleId = moduleId
  const tag = normalizeString(input.tag, MAX_TAG_LENGTH)
  if (tag !== undefined) filters.tag = tag
  if (input.visibility === 'workspace' || input.visibility === 'private') {
    filters.visibility = input.visibility
  }
  if (
    typeof input.due === 'string' &&
    (TASK_VIEW_DUE_FILTERS as readonly string[]).includes(input.due)
  ) {
    filters.due = input.due as TaskViewDueFilter
  }
  if (input.blocked === true) filters.blocked = true
  const query = normalizeString(input.query, MAX_QUERY_LENGTH)
  if (query !== undefined) filters.query = query
  return filters
}

export function hasActiveTaskViewFilters(filters: TaskViewFilters): boolean {
  return Object.keys(filters).length > 0
}

export interface TaskFilterOptions {
  /** 计算 due 过滤器使用的今天（yyyy-mm-dd）；缺省取本地今天。 */
  today?: string
  /** 计算 overdue 的当前日期，缺省与服务端一致取本地当前时间。 */
  now?: Date
}

function dueMatches(task: Task, due: TaskViewDueFilter, today: string): boolean {
  if (due === 'none') return task.dueDate === null
  if (task.dueDate === null) return false
  if (due === 'overdue') {
    return task.status !== 'completed' && task.dueDate < today
  }
  if (due === 'today') return task.dueDate === today
  return task.dueDate >= today && task.dueDate <= addDays(today, 7)
}

/** 按筛选条件过滤任务（纯函数，不修改入参）。 */
export function filterTasks(
  tasks: readonly Task[],
  rawFilters: TaskViewFilters,
  options: TaskFilterOptions = {},
): Task[] {
  const filters = normalizeTaskViewFilters(rawFilters)
  const today = options.today ?? todayIso(options.now ?? new Date())
  const query = filters.query?.toLowerCase()
  return tasks.filter((task) => {
    if (filters.statuses !== undefined && !filters.statuses.includes(task.status)) return false
    if (filters.priorities !== undefined && !filters.priorities.includes(task.priority)) return false
    if (filters.buckets !== undefined && !filters.buckets.includes(task.bucket)) return false
    if (filters.assigneeId !== undefined) {
      if (filters.assigneeId === 'unassigned') {
        if (task.assigneeId !== null) return false
      } else if (task.assigneeId !== filters.assigneeId) return false
    }
    if (filters.projectId !== undefined && task.projectId !== filters.projectId) return false
    if (filters.proposalId !== undefined) {
      if (filters.proposalId === 'none') {
        if (task.proposalId !== null) return false
      } else if (task.proposalId !== filters.proposalId) return false
    }
    if (filters.milestoneId !== undefined) {
      const milestoneId = task.milestoneId ?? null
      if (filters.milestoneId === 'none') {
        if (milestoneId !== null) return false
      } else if (milestoneId !== filters.milestoneId) return false
    }
    if (filters.cycleId !== undefined) {
      const cycleId = task.cycleId ?? null
      if (filters.cycleId === 'none') {
        if (cycleId !== null) return false
      } else if (cycleId !== filters.cycleId) return false
    }
    if (filters.moduleId !== undefined) {
      const moduleIds = task.moduleIds ?? []
      if (filters.moduleId === 'none') {
        if (moduleIds.length > 0) return false
      } else if (!moduleIds.includes(filters.moduleId)) {
        return false
      }
    }
    if (
      filters.tag !== undefined &&
      !task.tags.some((tag) => tag.toLowerCase() === filters.tag!.toLowerCase())
    ) {
      return false
    }
    if (filters.visibility !== undefined && task.visibility !== filters.visibility) return false
    if (filters.due !== undefined && !dueMatches(task, filters.due, today)) return false
    if (filters.blocked === true && blockerCount(task, tasks) <= 0) return false
    if (query !== undefined) {
      const haystack = `${task.title}\n${task.notes}\n${task.tags.join(' ')}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    return true
  })
}

const STATUS_ORDER: Record<TaskStatus, number> = {
  open: 0,
  in_progress: 1,
  review: 2,
  completed: 3,
}

const PRIORITY_ORDER: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 }

function dateValue(value: string | null): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** 按指定字段与方向排序（纯函数；空日期始终排在最后，同值按标题/id 稳定排序）。 */
export function sortTasksForView(
  tasks: readonly Task[],
  sortBy: SavedViewSortBy,
  direction: SavedViewSortDirection = 'asc',
): Task[] {
  const factor = direction === 'desc' ? -1 : 1
  const compareNullable = (a: string | null, b: string | null): number => {
    if (a === b) return 0
    if (a === null) return 1
    if (b === null) return -1
    return a.localeCompare(b) * factor
  }
  const copy = [...tasks]
  copy.sort((a, b) => {
    let result = 0
    switch (sortBy) {
      case 'priority':
        result = (PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]) * factor
        break
      case 'status':
        result = (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) * factor
        break
      case 'dueDate':
        result = compareNullable(dateValue(a.dueDate), dateValue(b.dueDate))
        break
      case 'createdAt':
        result = a.createdAt.localeCompare(b.createdAt) * factor
        break
      case 'updatedAt':
        result = a.updatedAt.localeCompare(b.updatedAt) * factor
        break
      case 'title':
        result = a.title.localeCompare(b.title) * factor
        break
    }
    if (result !== 0) return result
    return a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
  })
  return copy
}

/** 单个分组结果：key 为原始字段值（含 `unassigned` / `none`），便于调用方做展示映射。 */
export interface TaskViewGroup {
  key: string
  tasks: Task[]
}

/** 按指定维度分组；组内保持传入顺序，返回顺序固定/按 key 排序。 */
export function groupTasksForView(
  tasks: readonly Task[],
  groupBy: SavedViewGroupBy,
): TaskViewGroup[] {
  if (groupBy === 'none') return [{ key: 'all', tasks: [...tasks] }]
  if (groupBy === 'auto') {
    return autoPartitionTasks(tasks, { today: todayIso(), dimension: 'due' }).map((section) => ({
      key: section.key,
      tasks: section.tasks,
    }))
  }
  const buckets = new Map<string, Task[]>()
  const keysFor = (task: Task): string[] => {
    switch (groupBy) {
      case 'status':
        return [task.status]
      case 'priority':
        return [task.priority]
      case 'bucket':
        return [task.bucket]
      case 'assignee':
        return [task.assigneeId ?? 'unassigned']
      case 'project':
        return [task.projectId ?? 'none']
      case 'proposal':
        return [task.proposalId ?? 'none']
      case 'milestone':
        return [task.milestoneId ?? 'none']
      case 'cycle':
        return [task.cycleId ?? 'none']
      case 'module':
        return task.moduleIds.length > 0 ? [...task.moduleIds] : ['none']
      default:
        return ['all']
    }
  }
  for (const task of tasks) {
    for (const key of keysFor(task)) {
      const existing = buckets.get(key)
      if (existing) existing.push(task)
      else buckets.set(key, [task])
    }
  }
  const orderedKeys = (): string[] => {
    if (groupBy === 'status') {
      return [...STATUS_VALUES, ...[...buckets.keys()].filter((key) => !STATUS_VALUES.includes(key as TaskStatus))]
    }
    if (groupBy === 'priority') {
      return [...PRIORITY_VALUES, ...[...buckets.keys()].filter((key) => !PRIORITY_VALUES.includes(key as TaskPriority))]
    }
    if (groupBy === 'bucket') {
      return [...BUCKET_VALUES, ...[...buckets.keys()].filter((key) => !BUCKET_VALUES.includes(key as TaskBucket))]
    }
    return [...buckets.keys()].sort((a, b) => a.localeCompare(b))
  }
  return orderedKeys()
    .filter((key) => buckets.has(key))
    .map((key) => ({ key, tasks: buckets.get(key) ?? [] }))
}

/** 应用筛选 + 排序的便捷组合。 */
export function applyTaskView(
  tasks: readonly Task[],
  state: Pick<TaskViewQueryState, 'filters' | 'sortBy' | 'sortDirection'>,
  options: TaskFilterOptions = {},
): Task[] {
  return sortTasksForView(
    filterTasks(tasks, state.filters, options),
    state.sortBy,
    state.sortDirection,
  )
}

const VALID_GROUP_BYS = new Set<string>(SAVED_VIEW_GROUP_BYS)
const VALID_SORT_BYS = new Set<string>(SAVED_VIEW_SORT_BYS)
const VALID_LAYOUTS = new Set<string>(SAVED_VIEW_LAYOUTS)

export function normalizeSavedViewGroupBy(raw: unknown): SavedViewGroupBy {
  return typeof raw === 'string' && VALID_GROUP_BYS.has(raw)
    ? (raw as SavedViewGroupBy)
    : DEFAULT_TASK_VIEW_STATE.groupBy
}

export function normalizeSavedViewSortBy(raw: unknown): SavedViewSortBy {
  return typeof raw === 'string' && VALID_SORT_BYS.has(raw)
    ? (raw as SavedViewSortBy)
    : DEFAULT_TASK_VIEW_STATE.sortBy
}

export function normalizeSavedViewSortDirection(raw: unknown): SavedViewSortDirection {
  return raw === 'asc' || raw === 'desc' ? raw : DEFAULT_TASK_VIEW_STATE.sortDirection
}

export function normalizeSavedViewLayout(raw: unknown): SavedViewLayout {
  return typeof raw === 'string' && VALID_LAYOUTS.has(raw)
    ? (raw as SavedViewLayout)
    : DEFAULT_TASK_VIEW_STATE.layout
}

export function normalizeSavedViewScope(raw: unknown): SavedViewScope {
  return raw === 'project' ? 'project' : 'workspace'
}

export function normalizeVisibleFields(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))].slice(0, MAX_VISIBLE_FIELDS)
}

/** 把可选字段的视图状态归一化为完整状态。 */
export function normalizeTaskViewState(raw: Partial<TaskViewQueryState>): TaskViewQueryState {
  return {
    filters: normalizeTaskViewFilters(raw.filters),
    groupBy: normalizeSavedViewGroupBy(raw.groupBy),
    sortBy: normalizeSavedViewSortBy(raw.sortBy),
    sortDirection: normalizeSavedViewSortDirection(raw.sortDirection),
    layout: normalizeSavedViewLayout(raw.layout),
  }
}

/** URL 查询参数中与视图相关的键。 */
export interface TaskViewSearchParams {
  /** 筛选条件的 JSON（由 URLSearchParams 编码）。 */
  f?: string
  /** 分组维度。 */
  g?: string
  /** 排序：`sortBy:sortDirection`。 */
  s?: string
  /** 布局：list / board。 */
  layout?: string
}

/** 将视图状态序列化为可分享的 URL 查询字符串（不含 `?`）。 */
export function serializeTaskViewSearch(state: TaskViewQueryState): string {
  const params = new URLSearchParams()
  const normalized = normalizeTaskViewState(state)
  if (hasActiveTaskViewFilters(normalized.filters)) {
    params.set('f', JSON.stringify(normalized.filters))
  }
  if (normalized.groupBy !== DEFAULT_TASK_VIEW_STATE.groupBy) params.set('g', normalized.groupBy)
  if (
    normalized.sortBy !== DEFAULT_TASK_VIEW_STATE.sortBy ||
    normalized.sortDirection !== DEFAULT_TASK_VIEW_STATE.sortDirection
  ) {
    params.set('s', `${normalized.sortBy}:${normalized.sortDirection}`)
  }
  if (normalized.layout !== DEFAULT_TASK_VIEW_STATE.layout) params.set('layout', normalized.layout)
  return params.toString()
}

/** 将对象形式的 URL 搜索参数解析为视图状态；非法内容安全回退默认值。 */
export function parseTaskViewSearch(search: TaskViewSearchParams): TaskViewQueryState {
  let filters: unknown = {}
  if (typeof search.f === 'string' && search.f.length > 0) {
    try {
      filters = JSON.parse(search.f) as unknown
    } catch {
      filters = {}
    }
  }
  let sortBy: unknown
  let sortDirection: unknown
  if (typeof search.s === 'string' && search.s.length > 0) {
    const [rawSortBy, rawDirection] = search.s.split(':')
    sortBy = rawSortBy
    sortDirection = rawDirection
  }
  return normalizeTaskViewState({
    filters: filters as TaskViewFilters,
    groupBy: search.g as SavedViewGroupBy | undefined,
    sortBy: sortBy as SavedViewSortBy | undefined,
    sortDirection: sortDirection as SavedViewSortDirection | undefined,
    layout: search.layout as SavedViewLayout | undefined,
  })
}

/** 默认名称用于 UI 推荐（不参与服务端校验）。 */
export function suggestedSavedViewName(state: TaskViewQueryState): string {
  const normalized = normalizeTaskViewState(state)
  const parts: string[] = []
  if (normalized.filters.statuses !== undefined) parts.push(normalized.filters.statuses.join('/'))
  if (normalized.filters.assigneeId !== undefined) parts.push(`@${normalized.filters.assigneeId}`)
  if (normalized.filters.tag !== undefined) parts.push(`#${normalized.filters.tag}`)
  if (normalized.filters.milestoneId !== undefined) parts.push('milestone')
  if (normalized.filters.cycleId !== undefined) parts.push('cycle')
  if (normalized.filters.moduleId !== undefined) parts.push('module')
  if (normalized.filters.query !== undefined) parts.push(`"${normalized.filters.query}"`)
  return parts.length > 0 ? parts.join(' ') : '自定义视图'
}
