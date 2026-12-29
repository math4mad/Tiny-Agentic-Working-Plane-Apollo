/**
 * Asana 吸纳 P1-10：自定义 Reporting Dashboard 领域模型与聚合纯函数。
 */
import { compareIso, todayIso } from './date'
import type { Task } from './task'
import { parseEstimateMinutes } from './workload'

export const DASHBOARD_CHART_TYPES = ['column', 'line', 'donut', 'number', 'burnUp', 'lollipop'] as const
export type DashboardChartType = (typeof DASHBOARD_CHART_TYPES)[number]
export const DASHBOARD_METRICS = [
  'taskCount',
  'completed',
  'overdue',
  'trackedMinutes',
  'estimateMinutes',
  'completionRate',
] as const
export type DashboardMetric = (typeof DASHBOARD_METRICS)[number]
export const DASHBOARD_GROUP_BYS = ['status', 'priority', 'bucket', 'assignee', 'project', 'dueMonth', 'none'] as const
export type DashboardGroupBy = (typeof DASHBOARD_GROUP_BYS)[number]

export interface DashboardWidget {
  id: string
  title: string
  type: DashboardChartType
  metric: DashboardMetric
  groupBy: DashboardGroupBy
  projectId: string | null
}

export interface Dashboard {
  id: string
  name: string
  description: string
  /** 为空表示工作区级；否则限定项目。 */
  projectId: string | null
  widgets: DashboardWidget[]
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}

export interface DashboardSeriesPoint {
  label: string
  value: number
}

export interface DashboardWidgetData {
  widgetId: string
  title: string
  type: DashboardChartType
  metric: DashboardMetric
  groupBy: DashboardGroupBy
  total: number
  series: DashboardSeriesPoint[]
}

export interface DashboardData {
  generatedAt: string
  dashboardId: string
  name: string
  widgets: DashboardWidgetData[]
}

export function isValidDashboardChartType(value: unknown): value is DashboardChartType {
  return typeof value === 'string' && (DASHBOARD_CHART_TYPES as readonly string[]).includes(value)
}
export function isValidDashboardMetric(value: unknown): value is DashboardMetric {
  return typeof value === 'string' && (DASHBOARD_METRICS as readonly string[]).includes(value)
}
export function isValidDashboardGroupBy(value: unknown): value is DashboardGroupBy {
  return typeof value === 'string' && (DASHBOARD_GROUP_BYS as readonly string[]).includes(value)
}

export function validateDashboardName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Dashboard 名称不能为空')
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name.length === 0) throw new Error('Dashboard 名称不能为空')
  if (name.length > 120) throw new Error('Dashboard 名称不能超过 120 个字符')
  return name
}

export function normalizeWidgets(raw: unknown, idFactory: () => string = () => crypto.randomUUID()): DashboardWidget[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error('widgets 必须为数组')
  if (raw.length > 30) throw new Error('Dashboard widgets 最多 30 个')
  return raw.map((item) => {
    if (typeof item !== 'object' || item === null) throw new Error('Dashboard widget 必须为对象')
    const record = item as Record<string, unknown>
    const title = typeof record.title === 'string' && record.title.trim().length > 0 ? record.title.trim().slice(0, 120) : '未命名图表'
    const type = isValidDashboardChartType(record.type) ? record.type : 'column'
    const metric = isValidDashboardMetric(record.metric) ? record.metric : 'taskCount'
    const groupBy = isValidDashboardGroupBy(record.groupBy) ? record.groupBy : 'status'
    const id = typeof record.id === 'string' && record.id.trim().length > 0 ? record.id.trim() : idFactory()
    const projectId = typeof record.projectId === 'string' && record.projectId.trim().length > 0 ? record.projectId.trim() : null
    return { id, title, type, metric, groupBy, projectId }
  })
}

function metricValue(
  task: Task,
  metric: DashboardMetric,
  today: string,
  trackedByTask: ReadonlyMap<string, number>,
): number {
  const estimate = parseEstimateMinutes(task.estimate) ?? 0
  switch (metric) {
    case 'taskCount':
      return 1
    case 'completed':
      return task.status === 'completed' ? 1 : 0
    case 'overdue':
      return task.status !== 'completed' && task.dueDate !== null && compareIso(task.dueDate, today) < 0 ? 1 : 0
    case 'trackedMinutes':
      return trackedByTask.get(task.id) ?? 0
    case 'estimateMinutes':
      return estimate
    case 'completionRate':
      return task.status === 'completed' ? 100 : 0
  }
}

function groupKey(task: Task, groupBy: DashboardGroupBy): string {
  switch (groupBy) {
    case 'status':
      return task.status
    case 'priority':
      return task.priority
    case 'bucket':
      return task.bucket
    case 'assignee':
      return task.assigneeId ?? 'unassigned'
    case 'project':
      return task.projectId ?? 'none'
    case 'dueMonth':
      return task.dueDate !== null ? task.dueDate.slice(0, 7) : 'no_date'
    case 'none':
      return 'total'
  }
}

/** 按 widget 配置聚合图数据（输入任务已按可见性过滤）。 */
export function buildDashboardData(
  dashboard: Dashboard,
  tasks: readonly Task[],
  options: { trackedMinutesByTask?: ReadonlyMap<string, number>; now?: Date } = {},
): DashboardData {
  const now = options.now ?? new Date()
  const today = todayIso(now)
  const widgets = dashboard.widgets.map((widget) => {
    const scoped = tasks.filter((task) => {
      if (dashboard.projectId !== null && task.projectId !== dashboard.projectId) return false
      if (widget.projectId !== null && task.projectId !== widget.projectId) return false
      return true
    })
    const buckets = new Map<string, { sum: number; count: number }>()
    let total = 0
    for (const task of scoped) {
      const value = metricValue(task, widget.metric, today, options.trackedMinutesByTask ?? new Map())
      total += value
      const key = groupKey(task, widget.groupBy)
      const bucket = buckets.get(key) ?? { sum: 0, count: 0 }
      bucket.sum += value
      // completionRate 需要除以分组任务数（平均完成率）；其他指标求和。
      bucket.count += 1
      buckets.set(key, bucket)
    }
    let series: DashboardSeriesPoint[]
    if (widget.type === 'number') {
      const value = widget.metric === 'completionRate' && scoped.length > 0 ? Math.round(total / scoped.length) : total
      series = [{ label: 'total', value }]
    } else if (widget.metric === 'completionRate') {
      series = [...buckets.entries()].map(([label, bucket]) => ({
        label,
        value: bucket.count === 0 ? 0 : Math.round(bucket.sum / bucket.count),
      }))
    } else {
      series = [...buckets.entries()].map(([label, bucket]) => ({ label, value: Math.round(bucket.sum) }))
    }
    series.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
    const finalTotal = widget.metric === 'completionRate' && scoped.length > 0 ? Math.round(total / scoped.length) : total
    return {
      widgetId: widget.id,
      title: widget.title,
      type: widget.type,
      metric: widget.metric,
      groupBy: widget.groupBy,
      total: finalTotal,
      series,
    }
  })
  return {
    generatedAt: now.toISOString(),
    dashboardId: dashboard.id,
    name: dashboard.name,
    widgets,
  }
}

export function normalizeDashboardStored(raw: unknown): Dashboard | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (typeof item.id !== 'string' || typeof item.name !== 'string' || item.name.trim().length === 0) return null
  if (typeof item.createdAt !== 'string') return null
  let widgets: DashboardWidget[] = []
  try {
    widgets = normalizeWidgets(item.widgets)
  } catch {
    widgets = []
  }
  return {
    id: item.id,
    name: item.name.trim(),
    description: typeof item.description === 'string' ? item.description : '',
    projectId: typeof item.projectId === 'string' && item.projectId.length > 0 ? item.projectId : null,
    widgets,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : item.createdAt,
    version: typeof item.version === 'number' && item.version >= 1 ? Math.trunc(item.version) : 1,
  }
}
