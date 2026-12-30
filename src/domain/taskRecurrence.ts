/**
 * Asana 吸纳 P1-16：Recurring Tasks 领域模型、cron 下次时间计算与 tick 纯函数。
 */
import { cronMatches, isValidCronExpression, isValidTimezone } from './automation'
import { todayIso } from './date'
import type { TaskPriority } from './task'

export const RECURRENCE_FREQUENCIES = ['daily', 'weekly', 'monthly', 'cron'] as const
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number]

export const TASK_RECURRENCE_ACTIONS = ['create_task', 'sync_opencode_go_usage'] as const
export type TaskRecurrenceAction = (typeof TASK_RECURRENCE_ACTIONS)[number]

export function normalizeRecurrenceAction(raw: unknown): TaskRecurrenceAction {
  return typeof raw === 'string' && (TASK_RECURRENCE_ACTIONS as readonly string[]).includes(raw)
    ? (raw as TaskRecurrenceAction)
    : 'create_task'
}

export interface RecurrenceTemplate {
  title: string
  notes: string
  projectId: string | null
  priority: TaskPriority
  tags: string[]
  assigneeId: string | null
}

export interface TaskRecurrence {
  id: string
  name: string
  cron: string
  timezone: string
  frequency: RecurrenceFrequency
  /** 触发动作：create_task（默认，创建任务卡）或 sync_opencode_go_usage（同步月度剩余用量到项目标题 chips）。 */
  action: TaskRecurrenceAction
  template: RecurrenceTemplate
  enabled: boolean
  nextRunAt: string | null
  lastRunAt: string | null
  lastCreatedTaskId: string | null
  /** 最近一次运行失败原因；成功后清空。 */
  lastRunError: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}

export interface TaskRecurrenceDraft {
  name?: string | null
  frequency?: RecurrenceFrequency | string | null
  cron?: string | null
  timezone?: string | null
  action?: TaskRecurrenceAction | string | null
  template: { title: string; notes?: string | null; projectId?: string | null; priority?: TaskPriority | string | null; tags?: string[] | null; assigneeId?: string | null }
  enabled?: boolean | null
  startAt?: string | null
}

export const FREQUENCY_CRON: Record<Exclude<RecurrenceFrequency, 'cron'>, string> = {
  daily: '0 9 * * *',
  weekly: '0 9 * * 1',
  monthly: '0 9 1 * *',
}

export function normalizeRecurrenceFrequency(raw: unknown): RecurrenceFrequency {
  return typeof raw === 'string' && (RECURRENCE_FREQUENCIES as readonly string[]).includes(raw)
    ? (raw as RecurrenceFrequency)
    : 'daily'
}

export function normalizeRecurrenceCron(frequency: RecurrenceFrequency, raw: unknown): string {
  if (frequency !== 'cron') return FREQUENCY_CRON[frequency]
  if (typeof raw !== 'string' || raw.trim().length === 0) throw new Error('自定义重复需要 cron 表达式')
  const expr = raw.trim().replace(/\s+/g, ' ')
  if (!isValidCronExpression(expr)) throw new Error('cron 表达式不合法（需 5 段：分 时 日 月 周）')
  return expr
}

export function normalizeRecurrenceTimezone(raw: unknown): string {
  const timezone = typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : 'UTC'
  if (!isValidTimezone(timezone)) throw new Error('时区不合法（需 IANA 时区，如 Asia/Shanghai）')
  return timezone
}

export function normalizeRecurrenceTemplate(raw: unknown): RecurrenceTemplate {
  if (typeof raw !== 'object' || raw === null) throw new Error('循环任务模板不能为空')
  const item = raw as Record<string, unknown>
  if (typeof item.title !== 'string' || item.title.trim().length === 0) throw new Error('循环任务标题不能为空')
  const title = item.title.trim().slice(0, 140)
  const notes = typeof item.notes === 'string' ? item.notes.slice(0, 5000) : ''
  const projectId = typeof item.projectId === 'string' && item.projectId.trim().length > 0 ? item.projectId.trim() : null
  const priority: TaskPriority = item.priority === 'high' || item.priority === 'low' ? item.priority : 'medium'
  const tags = Array.isArray(item.tags) ? [...new Set(item.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0).map((tag) => tag.trim().slice(0, 24)))].slice(0, 8) : []
  const assigneeId = typeof item.assigneeId === 'string' && item.assigneeId.trim().length > 0 ? item.assigneeId.trim() : null
  return { title, notes, projectId, priority, tags, assigneeId }
}

/** 从给定时间起查找下一次 cron 命中时间（分钟级，最多向后扫描 366 天）。 */
export function computeNextRunAt(cron: string, timezone: string, from: Date = new Date()): string | null {
  if (!isValidCronExpression(cron) || !isValidTimezone(timezone)) return null
  const cursor = new Date(from)
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)
  const limit = 366 * 24 * 60
  for (let i = 0; i < limit; i += 1) {
    if (cronMatches(cron, cursor, timezone)) return cursor.toISOString()
    cursor.setMinutes(cursor.getMinutes() + 1)
  }
  return null
}

export function normalizeRecurrenceStored(raw: unknown): TaskRecurrence | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<TaskRecurrence>
  if (typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.createdAt !== 'string') return null
  let template: RecurrenceTemplate
  try { template = normalizeRecurrenceTemplate(item.template) } catch { return null }
  const frequency = normalizeRecurrenceFrequency(item.frequency)
  let cron: string
  try { cron = normalizeRecurrenceCron(frequency, item.cron) } catch { return null }
  let timezone = 'UTC'
  try { timezone = normalizeRecurrenceTimezone(item.timezone) } catch { timezone = 'UTC' }
  const action = normalizeRecurrenceAction(item.action)
  return {
    id: item.id,
    name: item.name.trim().slice(0, 120),
    cron,
    timezone,
    frequency,
    action,
    template,
    enabled: item.enabled !== false,
    nextRunAt: typeof item.nextRunAt === 'string' && item.nextRunAt.length > 0 ? item.nextRunAt : null,
    lastRunAt: typeof item.lastRunAt === 'string' && item.lastRunAt.length > 0 ? item.lastRunAt : null,
    lastCreatedTaskId: typeof item.lastCreatedTaskId === 'string' && item.lastCreatedTaskId.length > 0 ? item.lastCreatedTaskId : null,
    lastRunError: typeof item.lastRunError === 'string' && item.lastRunError.length > 0 ? item.lastRunError : null,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : item.createdAt,
    version: typeof item.version === 'number' && item.version >= 1 ? Math.trunc(item.version) : 1,
  }
}

/** 由模板生成任务草稿（dueDate 使用触发当天日期）。 */
export function buildRecurringTaskDraft(template: RecurrenceTemplate, runDate: string = todayIso()) {
  return {
    title: template.title,
    notes: template.notes,
    projectId: template.projectId,
    priority: template.priority,
    tags: [...template.tags],
    assigneeId: template.assigneeId,
    bucket: 'inbox' as const,
    dueDate: runDate,
    origin: 'import' as const,
  }
}
