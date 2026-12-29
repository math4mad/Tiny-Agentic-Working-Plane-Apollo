/**
 * Linear P1-3：Automations 最小平台化领域模型与纯函数。
 *
 * 触发器：
 * - schedule：5 段 cron（分 时 日 月 周）+ IANA 时区；
 * - task_event：任务创建 / 状态变化 / 被分配，可带项目 / 状态 / 优先级 / 标签过滤；
 * - webhook：入站 HTTP webhook，用共享 secret 校验。
 *
 * 执行复用 AgentRun / Expert / 审批；禁止自动化把任务直接置为 completed（仅写回 Memo / Review / Submission）。
 */
import type { Task, TaskPriority, TaskStatus } from './task'

export const AUTOMATION_TRIGGER_TYPES = ['schedule', 'task_event', 'webhook'] as const
export type AutomationTriggerType = (typeof AUTOMATION_TRIGGER_TYPES)[number]

export const AUTOMATION_TASK_EVENTS = [
  'created',
  'status_changed',
  'assigned',
  'comment_mention',
  'assigned_to_agent',
] as const
export type AutomationTaskEventName = (typeof AUTOMATION_TASK_EVENTS)[number]

export const AUTOMATION_APPROVAL_POLICIES = ['inherit', 'deny_high_risk'] as const
export type AutomationApprovalPolicy = (typeof AUTOMATION_APPROVAL_POLICIES)[number]

export interface AutomationTaskEventFilters {
  projectId?: string | null
  fromStatus?: TaskStatus | null
  toStatus?: TaskStatus | null
  priority?: TaskPriority | null
  tag?: string | null
}

export type AutomationTrigger =
  | { type: 'schedule'; cron: string; timezone: string }
  | { type: 'task_event'; event: AutomationTaskEventName; filters: AutomationTaskEventFilters }
  | { type: 'webhook'; secret: string }

export const AI_STEP_ACTIONS = ['classify', 'route', 'summarize', 'draft', 'check'] as const
export type AiStepAction = (typeof AI_STEP_ACTIONS)[number]
export const AI_STEP_OUTPUT_TARGETS = ['comment', 'field', 'assignee', 'none'] as const
export type AiStepOutputTarget = (typeof AI_STEP_OUTPUT_TARGETS)[number]

export interface AutomationAiStep {
  action: AiStepAction
  outputTarget: AiStepOutputTarget
  fieldId: string | null
}

export function normalizeAutomationAiStep(raw: unknown): AutomationAiStep | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object') throw new Error('AI 步骤配置必须为对象')
  const item = raw as Record<string, unknown>
  if (typeof item.action !== 'string' || !(AI_STEP_ACTIONS as readonly string[]).includes(item.action)) {
    throw new Error('AI 步骤 action 不合法（classify/route/summarize/draft/check）')
  }
  const outputTarget = typeof item.outputTarget === 'string' && (AI_STEP_OUTPUT_TARGETS as readonly string[]).includes(item.outputTarget)
    ? (item.outputTarget as AiStepOutputTarget)
    : 'comment'
  const fieldId = typeof item.fieldId === 'string' && item.fieldId.trim().length > 0 ? item.fieldId.trim() : null
  if (outputTarget === 'field' && fieldId === null) throw new Error('AI 步骤输出到字段时必须提供 fieldId')
  return { action: item.action as AiStepAction, outputTarget, fieldId }
}

export interface AutomationCapabilities {
  allowedTools: string[]
  approvalPolicy: AutomationApprovalPolicy
  allowedModels: string[]
}

export interface Automation {
  id: string
  name: string
  description: string
  projectId: string | null
  enabled: boolean
  trigger: AutomationTrigger
  role: string
  expertId: string | null
  instructions: string
  aiStep: AutomationAiStep | null
  capabilities: AutomationCapabilities
  version: number
  createdBy: string
  createdAt: string
  updatedAt: string
  lastRunAt: string | null
  lastRunId: string | null
  /** 最近一次定时触发的分钟键（YYYY-MM-DDTHH:mm，按触发时区），避免同一分钟重复触发。 */
  lastScheduledFor: string | null
}

export interface AutomationDraft {
  name: string
  description?: string | null
  projectId?: string | null
  enabled?: boolean | null
  trigger: AutomationTrigger
  role?: string | null
  expertId?: string | null
  instructions: string
  aiStep?: AutomationAiStep | null
  capabilities?: Partial<AutomationCapabilities> | null
}

export interface AutomationPatch {
  name?: string | null
  description?: string | null
  projectId?: string | null
  enabled?: boolean | null
  trigger?: AutomationTrigger | null
  role?: string | null
  expertId?: string | null
  instructions?: string | null
  aiStep?: AutomationAiStep | null
  capabilities?: Partial<AutomationCapabilities> | null
  expectedVersion?: number | null
}

export interface AutomationTaskCommentEvent {
  id: string
  body: string
  authorKind: 'human' | 'agent'
  authorName: string
  mentionedAgentIds: string[]
}

export interface AutomationTaskEvent {
  type: AutomationTaskEventName
  task: Task
  fromStatus?: TaskStatus | null
  toStatus?: TaskStatus | null
  /** 触发事件的参与者类型；Agent 触发的事件不再触发 Agent（防循环）。 */
  actorKind?: 'human' | 'agent' | 'system'
  /** comment_mention 事件上下文。 */
  comment?: AutomationTaskCommentEvent | null
}

const CRON_RANGES: ReadonlyArray<[number, number]> = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 6],
]

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

function parseCronField(field: string, min: number, max: number, isDow = false): Set<number> | null {
  const values = new Set<number>()
  const parts = field.split(',')
  for (const part of parts) {
    const [rangePart, stepPart] = part.split('/')
    if (rangePart === undefined || rangePart.length === 0) return null
    let step = 1
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) return null
      step = Number.parseInt(stepPart, 10)
      if (step <= 0) return null
    }
    let start: number
    let end: number
    if (rangePart === '*') {
      start = min
      end = max
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-')
      if (a === undefined || b === undefined || !/^\d+$/.test(a) || !/^\d+$/.test(b)) return null
      start = Number.parseInt(a, 10)
      end = Number.parseInt(b, 10)
      if (isDow && end === 7) end = 7
      if (start > end) return null
    } else {
      if (!/^\d+$/.test(rangePart)) return null
      start = Number.parseInt(rangePart, 10)
      end = stepPart !== undefined ? max : start
    }
    for (let value = start; value <= end; value += step) {
      const normalized = isDow && value === 7 ? 0 : value
      if (normalized < min || normalized > max) return null
      values.add(normalized)
    }
  }
  return values.size > 0 ? values : null
}

/** 解析 5 段 cron；非法返回 null。 */
export function parseCronExpression(
  expression: string,
): { minute: Set<number>; hour: Set<number>; dayOfMonth: Set<number>; month: Set<number>; dayOfWeek: Set<number>; domWildcard: boolean; dowWildcard: boolean } | null {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) return null
  const [minuteRaw, hourRaw, domRaw, monthRaw, dowRaw] = fields
  const minute = parseCronField(minuteRaw, ...CRON_RANGES[0])
  const hour = parseCronField(hourRaw, ...CRON_RANGES[1])
  const dayOfMonth = parseCronField(domRaw, ...CRON_RANGES[2])
  const month = parseCronField(monthRaw, ...CRON_RANGES[3])
  const dayOfWeek = parseCronField(dowRaw, ...CRON_RANGES[4], true)
  if (!minute || !hour || !dayOfMonth || !month || !dayOfWeek) return null
  return {
    minute,
    hour,
    dayOfMonth,
    month,
    dayOfWeek,
    domWildcard: domRaw === '*',
    dowWildcard: dowRaw === '*',
  }
}

/** 校验 cron 表达式是否合法。 */
export function isValidCronExpression(expression: string): boolean {
  return parseCronExpression(expression) !== null
}

/** 校验 IANA 时区是否可用。 */
export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date())
    return true
  } catch {
    return false
  }
}

interface ZonedDateParts {
  minute: number
  hour: number
  day: number
  month: number
  weekday: number
}

function zonedParts(date: Date, timezone: string): ZonedDateParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    minute: '2-digit',
    hour: '2-digit',
    day: '2-digit',
    month: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  })
  const parts = formatter.formatToParts(date)
  const map = new Map(parts.map((part) => [part.type, part.value]))
  const hour = Number.parseInt(map.get('hour') ?? '0', 10) % 24
  return {
    minute: Number.parseInt(map.get('minute') ?? '0', 10),
    hour,
    day: Number.parseInt(map.get('day') ?? '1', 10),
    month: Number.parseInt(map.get('month') ?? '1', 10),
    weekday: WEEKDAY_INDEX[map.get('weekday') ?? 'Sun'] ?? 0,
  }
}

/** 判断某一时刻是否命中 5 段 cron（考虑时区；标准 dom/dow 二选一语义）。 */
export function cronMatches(expression: string, date: Date, timezone = 'UTC'): boolean {
  const parsed = parseCronExpression(expression)
  if (!parsed) return false
  if (!isValidTimezone(timezone)) return false
  const parts = zonedParts(date, timezone)
  if (!parsed.minute.has(parts.minute)) return false
  if (!parsed.hour.has(parts.hour)) return false
  if (!parsed.month.has(parts.month)) return false
  const domMatch = parsed.dayOfMonth.has(parts.day)
  const dowMatch = parsed.dayOfWeek.has(parts.weekday)
  if (parsed.domWildcard && parsed.dowWildcard) return true
  if (parsed.domWildcard) return dowMatch
  if (parsed.dowWildcard) return domMatch
  return domMatch || dowMatch
}

/** 按触发时区生成分钟键（同一分钟只触发一次）。 */
export function zonedMinuteKey(date: Date, timezone: string): string {
  const parts = zonedParts(date, timezone)
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
}

function normalizeTimeZone(raw: unknown): string {
  const timezone = typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : 'UTC'
  if (!isValidTimezone(timezone)) throw new Error('时区不合法（需 IANA 时区，如 Asia/Shanghai）')
  return timezone
}

function normalizeCron(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('cron 表达式不能为空')
  const expr = raw.trim().replace(/\s+/g, ' ')
  if (!isValidCronExpression(expr)) {
    throw new Error('cron 表达式不合法（需 5 段：分 时 日 月 周，例如 0 9 * * 1-5）')
  }
  return expr
}

function normalizeTaskEventName(raw: unknown): AutomationTaskEventName {
  return typeof raw === 'string' && (AUTOMATION_TASK_EVENTS as readonly string[]).includes(raw)
    ? (raw as AutomationTaskEventName)
    : 'created'
}

export function isAutomationTaskEventName(value: unknown): value is AutomationTaskEventName {
  return typeof value === 'string' && (AUTOMATION_TASK_EVENTS as readonly string[]).includes(value)
}

/** 归一化触发器（非法输入抛错）。 */
export function normalizeAutomationTrigger(raw: unknown): AutomationTrigger {
  if (typeof raw !== 'object' || raw === null) throw new Error('自动化触发器不能为空')
  const input = raw as Record<string, unknown>
  if (input.type === 'schedule') {
    return {
      type: 'schedule',
      cron: normalizeCron(input.cron),
      timezone: normalizeTimeZone(input.timezone),
    }
  }
  if (input.type === 'task_event') {
    const filtersRaw =
      typeof input.filters === 'object' && input.filters !== null
        ? (input.filters as Record<string, unknown>)
        : {}
    const filters: AutomationTaskEventFilters = {}
    if (typeof filtersRaw.projectId === 'string' && filtersRaw.projectId.trim().length > 0) {
      filters.projectId = filtersRaw.projectId.trim()
    }
    if (
      filtersRaw.fromStatus === 'open' ||
      filtersRaw.fromStatus === 'in_progress' ||
      filtersRaw.fromStatus === 'review' ||
      filtersRaw.fromStatus === 'completed'
    ) {
      filters.fromStatus = filtersRaw.fromStatus
    }
    if (
      filtersRaw.toStatus === 'open' ||
      filtersRaw.toStatus === 'in_progress' ||
      filtersRaw.toStatus === 'review' ||
      filtersRaw.toStatus === 'completed'
    ) {
      filters.toStatus = filtersRaw.toStatus
    }
    if (
      filtersRaw.priority === 'high' ||
      filtersRaw.priority === 'medium' ||
      filtersRaw.priority === 'low'
    ) {
      filters.priority = filtersRaw.priority
    }
    if (typeof filtersRaw.tag === 'string' && filtersRaw.tag.trim().length > 0) {
      filters.tag = filtersRaw.tag.trim().slice(0, 24)
    }
    return { type: 'task_event', event: normalizeTaskEventName(input.event), filters }
  }
  if (input.type === 'webhook') {
    const secret = typeof input.secret === 'string' ? input.secret.trim() : ''
    if (secret.length < 8) throw new Error('webhook secret 至少需要 8 个字符')
    if (secret.length > 200) throw new Error('webhook secret 不能超过 200 个字符')
    return { type: 'webhook', secret }
  }
  throw new Error('不支持的自动化触发器类型（schedule / task_event / webhook）')
}

/** 归一化能力配置。 */
export function normalizeAutomationCapabilities(raw: unknown): AutomationCapabilities {
  if (typeof raw !== 'object' || raw === null) {
    return { allowedTools: [], approvalPolicy: 'inherit', allowedModels: [] }
  }
  const input = raw as Record<string, unknown>
  const allowedTools = Array.isArray(input.allowedTools)
    ? [
        ...new Set(
          input.allowedTools
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter((item) => item.length > 0)
            .slice(0, 20),
        ),
      ]
    : []
  const allowedModels = Array.isArray(input.allowedModels)
    ? [
        ...new Set(
          input.allowedModels
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter((item) => item.length > 0)
            .slice(0, 10),
        ),
      ]
    : []
  return {
    allowedTools,
    approvalPolicy: input.approvalPolicy === 'deny_high_risk' ? 'deny_high_risk' : 'inherit',
    allowedModels,
  }
}

/** 任务事件是否命中自动化触发器（纯函数）。 */
export function taskEventMatchesAutomation(
  automation: Pick<Automation, 'trigger' | 'enabled'> & { projectId?: string | null },
  event: AutomationTaskEvent,
): boolean {
  if (!automation.enabled) return false
  if (automation.trigger.type !== 'task_event') return false
  if (automation.trigger.event !== event.type) return false
  // 分支作用域：自动化只接受所属项目的任务事件（分支自动化不会响应 main 任务，反之亦然）。
  if (
    automation.projectId !== undefined &&
    automation.projectId !== null &&
    event.task.projectId !== automation.projectId
  ) {
    return false
  }
  // 防循环：Agent 触发的事件不再触发 Agent（Automation 运行本身也不会再触发 task_event 递归）。
  if (event.actorKind === 'agent') return false
  if (event.type === 'assigned_to_agent' && event.task.delegate === null) return false
  if (event.type === 'comment_mention') {
    const mentioned = event.comment?.mentionedAgentIds ?? []
    if (mentioned.length === 0) return false
  }
  const filters = automation.trigger.filters
  if (filters.projectId !== undefined && filters.projectId !== null) {
    if (event.task.projectId !== filters.projectId) return false
  }
  if (filters.fromStatus !== undefined && filters.fromStatus !== null) {
    if ((event.fromStatus ?? null) !== filters.fromStatus) return false
  }
  if (filters.toStatus !== undefined && filters.toStatus !== null) {
    const to = event.toStatus ?? event.task.status
    if (to !== filters.toStatus) return false
  }
  if (filters.priority !== undefined && filters.priority !== null) {
    if (event.task.priority !== filters.priority) return false
  }
  if (filters.tag !== undefined && filters.tag !== null) {
    if (!event.task.tags.some((tag) => tag.toLowerCase() === filters.tag!.toLowerCase())) {
      return false
    }
  }
  return true
}

/** 归一化持久化自动化记录。 */
export function normalizeAutomation(raw: unknown): Automation | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<Automation>
  if (typeof item.id !== 'string' || item.id.length === 0) return null
  if (typeof item.name !== 'string' || item.name.trim().length === 0) return null
  let trigger: AutomationTrigger
  try {
    trigger = normalizeAutomationTrigger(item.trigger)
  } catch {
    return null
  }
  return {
    id: item.id,
    name: item.name.trim().slice(0, 80),
    description: typeof item.description === 'string' ? item.description.slice(0, 300) : '',
    projectId:
      typeof item.projectId === 'string' && item.projectId.length > 0 ? item.projectId : null,
    enabled: item.enabled === true,
    trigger,
    role: typeof item.role === 'string' && item.role.length > 0 ? item.role : 'research',
    expertId:
      typeof item.expertId === 'string' && item.expertId.length > 0 ? item.expertId : null,
    instructions: typeof item.instructions === 'string' ? item.instructions : '',
    aiStep: (() => { try { return normalizeAutomationAiStep((item as { aiStep?: unknown }).aiStep) } catch { return null } })(),
    capabilities: normalizeAutomationCapabilities(item.capabilities),
    version: typeof item.version === 'number' && item.version > 0 ? Math.floor(item.version) : 1,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt.length > 0
        ? item.createdAt
        : new Date(0).toISOString(),
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : new Date(0).toISOString(),
    lastRunAt: typeof item.lastRunAt === 'string' && item.lastRunAt.length > 0 ? item.lastRunAt : null,
    lastRunId:
      typeof item.lastRunId === 'string' && item.lastRunId.length > 0 ? item.lastRunId : null,
    lastScheduledFor:
      typeof item.lastScheduledFor === 'string' && item.lastScheduledFor.length > 0
        ? item.lastScheduledFor
        : null,
  }
}
