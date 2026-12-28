/**
 * Linear P1-1：轻量 Triage 分诊领域模型。
 *
 * - 任务来源（origin）与 triage 状态独立于既有 bucket/status 语义；
 * - 规则引擎为纯函数：条件（来源 / 标签 / 关键词 / 项目 / 优先级）→ 动作（负责人 / 标签 / 优先级 / 项目 / 专家）；
 * - 分诊动作（accept / decline / duplicate / snooze）由服务端执行并写审计，不绕过任务状态硬门禁。
 */
import {
  normalizeTaskOrigin,
  TASK_ORIGINS,
  TASK_PRIORITIES,
  type Task,
  type TaskOrigin,
  type TaskPriority,
  type TriageState,
} from './task'

/** 需要先进入 Triage 队列的来源（manual 永远直接创建）。 */
export const TRIAGE_ORIGINS: readonly TaskOrigin[] = ['agent', 'form', 'webhook', 'import']

/** 某来源的新任务是否默认进入待分诊。 */
export function shouldEnterTriage(origin: TaskOrigin, triageEnabled: boolean): boolean {
  return triageEnabled && TRIAGE_ORIGINS.includes(origin)
}

/** 规则匹配条件；空条件匹配所有任务。 */
export interface TriageRuleConditions {
  origins?: TaskOrigin[]
  priorities?: TaskPriority[]
  tags?: string[]
  /** 标题 / 备注包含任一关键词（大小写不敏感）。 */
  keywords?: string[]
  projectId?: string | null
}

/** 规则动作；只覆盖显式给出的字段。 */
export interface TriageRuleActions {
  assigneeId?: string | null
  addTags?: string[]
  priority?: TaskPriority
  projectId?: string | null
  expertId?: string | null
}

/** 一条 Triage 规则。 */
export interface TriageRule {
  id: string
  name: string
  description: string
  enabled: boolean
  order: number
  conditions: TriageRuleConditions
  actions: TriageRuleActions
  createdAt: string
  updatedAt: string
  version: number
}

export interface TriageRuleDraft {
  name: string
  description?: string | null
  enabled?: boolean | null
  order?: number | null
  conditions?: TriageRuleConditions | null
  actions?: TriageRuleActions | null
}

export interface TriageRulePatch {
  name?: string | null
  description?: string | null
  enabled?: boolean | null
  order?: number | null
  conditions?: TriageRuleConditions | null
  actions?: TriageRuleActions | null
  expectedVersion?: number | null
}

/** 规则求值输入。 */
export interface TriageRuleInput {
  title: string
  notes: string
  tags: string[]
  origin: TaskOrigin
  priority: TaskPriority
  projectId: string | null
}

/** 规则求值输出：合并后的补丁与命中规则 id。 */
export interface TriageRuleResult {
  matchedRuleIds: string[]
  patch: {
    assigneeId?: string | null
    tags?: string[]
    priority?: TaskPriority
    projectId?: string | null
    expertId?: string | null
  }
}

function isTaskPriority(value: unknown): value is TaskPriority {
  return typeof value === 'string' && (TASK_PRIORITIES as readonly string[]).includes(value)
}

function normalizeStringArray(value: unknown, maxItems: number, maxLength: number): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = [
    ...new Set(
      value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .map((item) => item.slice(0, maxLength)),
    ),
  ].slice(0, maxItems)
  return items.length > 0 ? items : undefined
}

/** 归一化规则条件。 */
export function normalizeTriageConditions(raw: unknown): TriageRuleConditions {
  if (typeof raw !== 'object' || raw === null) return {}
  const input = raw as Record<string, unknown>
  const conditions: TriageRuleConditions = {}
  if (Array.isArray(input.origins)) {
    const origins = [
      ...new Set(
        input.origins.filter((item): item is TaskOrigin => normalizeTaskOrigin(item) === item),
      ),
    ]
    if (origins.length > 0) conditions.origins = origins
  }
  if (Array.isArray(input.priorities)) {
    const priorities = [...new Set(input.priorities.filter(isTaskPriority))]
    if (priorities.length > 0) conditions.priorities = priorities
  }
  const tags = normalizeStringArray(input.tags, 20, 24)
  if (tags !== undefined) conditions.tags = tags
  const keywords = normalizeStringArray(input.keywords, 20, 60)
  if (keywords !== undefined) conditions.keywords = keywords
  if (typeof input.projectId === 'string' && input.projectId.trim().length > 0) {
    conditions.projectId = input.projectId.trim().slice(0, 80)
  } else if (input.projectId === null) {
    conditions.projectId = null
  }
  return conditions
}

/** 归一化规则动作。 */
export function normalizeTriageActions(raw: unknown): TriageRuleActions {
  if (typeof raw !== 'object' || raw === null) return {}
  const input = raw as Record<string, unknown>
  const actions: TriageRuleActions = {}
  if (typeof input.assigneeId === 'string' && input.assigneeId.trim().length > 0) {
    actions.assigneeId = input.assigneeId.trim().slice(0, 80)
  } else if (input.assigneeId === null) {
    actions.assigneeId = null
  }
  const addTags = normalizeStringArray(input.addTags, 8, 24)
  if (addTags !== undefined) actions.addTags = addTags
  if (isTaskPriority(input.priority)) actions.priority = input.priority
  if (typeof input.projectId === 'string' && input.projectId.trim().length > 0) {
    actions.projectId = input.projectId.trim().slice(0, 80)
  } else if (input.projectId === null) {
    actions.projectId = null
  }
  if (typeof input.expertId === 'string' && input.expertId.trim().length > 0) {
    actions.expertId = input.expertId.trim().slice(0, 80)
  } else if (input.expertId === null) {
    actions.expertId = null
  }
  return actions
}

/** 规范化规则名称 / 说明；非法输入抛错。 */
export function validateTriageRuleName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('规则名称不能为空')
  const name = raw.trim()
  if (name.length === 0) throw new Error('规则名称不能为空')
  if (name.length > 80) throw new Error('规则名称不能超过 80 个字符')
  return name
}

/** 规范化规则说明。 */
export function normalizeTriageRuleDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('规则说明不合法')
  const text = raw.trim()
  if (text.length > 300) throw new Error('规则说明不能超过 300 个字符')
  return text
}

/** 归一化外部传入的规则草稿为完整规则（id/timestamps 由调用方补齐）。 */
export function normalizeTriageRule(raw: unknown): TriageRule | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<TriageRule>
  if (typeof item.id !== 'string' || item.id.length === 0) return null
  if (typeof item.name !== 'string' || item.name.trim().length === 0) return null
  return {
    id: item.id,
    name: item.name.trim().slice(0, 80),
    description: typeof item.description === 'string' ? item.description.trim().slice(0, 300) : '',
    enabled: item.enabled !== false,
    order: typeof item.order === 'number' && Number.isFinite(item.order) ? Math.trunc(item.order) : 0,
    conditions: normalizeTriageConditions(item.conditions),
    actions: normalizeTriageActions(item.actions),
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt.length > 0
        ? item.createdAt
        : new Date(0).toISOString(),
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : new Date(0).toISOString(),
    version: typeof item.version === 'number' && item.version > 0 ? Math.floor(item.version) : 1,
  }
}

/** 判断单条规则是否命中任务输入。 */
export function triageRuleMatches(rule: TriageRule, input: TriageRuleInput): boolean {
  const c = rule.conditions
  if (c.origins !== undefined && c.origins.length > 0 && !c.origins.includes(input.origin)) {
    return false
  }
  if (
    c.priorities !== undefined &&
    c.priorities.length > 0 &&
    !c.priorities.includes(input.priority)
  ) {
    return false
  }
  if (c.tags !== undefined && c.tags.length > 0) {
    const taskTags = new Set(input.tags.map((tag) => tag.toLowerCase()))
    if (!c.tags.some((tag) => taskTags.has(tag.toLowerCase()))) return false
  }
  if (c.keywords !== undefined && c.keywords.length > 0) {
    const haystack = `${input.title}\n${input.notes}`.toLowerCase()
    if (!c.keywords.some((keyword) => haystack.includes(keyword.toLowerCase()))) return false
  }
  if (c.projectId !== undefined) {
    if (c.projectId === null ? input.projectId !== null : input.projectId !== c.projectId) {
      return false
    }
  }
  return true
}

/**
 * 按 order 顺序求值启用规则并合并动作（纯函数）。
 * 标签累加去重；其他字段后者覆盖前者；最终 projectId 仅在动作显式给出时改变。
 */
export function applyTriageRules(input: TriageRuleInput, rules: readonly TriageRule[]): TriageRuleResult {
  const enabled = rules
    .filter((rule) => rule.enabled)
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt))
  const matchedRuleIds: string[] = []
  const patch: TriageRuleResult['patch'] = {}
  let tags = [...input.tags]
  for (const rule of enabled) {
    if (!triageRuleMatches(rule, { ...input, tags })) continue
    matchedRuleIds.push(rule.id)
    if (rule.actions.assigneeId !== undefined) patch.assigneeId = rule.actions.assigneeId
    if (rule.actions.priority !== undefined) patch.priority = rule.actions.priority
    if (rule.actions.projectId !== undefined) patch.projectId = rule.actions.projectId
    if (rule.actions.expertId !== undefined) patch.expertId = rule.actions.expertId
    if (rule.actions.addTags !== undefined && rule.actions.addTags.length > 0) {
      const merged = [...tags]
      for (const tag of rule.actions.addTags) {
        if (!merged.some((item) => item.toLowerCase() === tag.toLowerCase())) merged.push(tag)
      }
      tags = merged.slice(0, 8)
      patch.tags = tags
    }
  }
  return { matchedRuleIds, patch }
}

/** 计算有效 Triage 状态：snooze 到期后自动回到 pending（读路径惰性恢复）。 */
export function effectiveTriageState(
  task: Pick<Task, 'triageState' | 'triageSnoozedUntil'>,
  now: Date = new Date(),
): TriageState {
  if (task.triageState !== 'snoozed') return task.triageState
  const until = task.triageSnoozedUntil
  if (until === null) return 'pending'
  const at = Date.parse(until)
  if (Number.isNaN(at)) return 'pending'
  return now.getTime() >= at ? 'pending' : 'snoozed'
}

/** 某任务当前是否在待分诊队列中（含 snooze 到期恢复）。 */
export function isInTriageQueue(task: Task, now: Date = new Date()): boolean {
  return effectiveTriageState(task, now) === 'pending'
}

/** Triage 来源是否合法。 */
export function isTaskOriginValue(value: unknown): value is TaskOrigin {
  return typeof value === 'string' && (TASK_ORIGINS as readonly string[]).includes(value)
}
