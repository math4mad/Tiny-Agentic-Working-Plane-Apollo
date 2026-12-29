/**
 * Asana 吸纳 P1-17：Rules 触发-条件-动作构建器与规则库领域模型。
 */
import { isValidAutomationTaskEvent } from './ruleHelpers'

export const RULE_EVENTS = ['created', 'status_changed', 'assigned'] as const
export type RuleEventName = (typeof RULE_EVENTS)[number]
export const RULE_ACTION_TYPES = ['assign', 'add_tag', 'remove_tag', 'comment', 'set_field', 'notify'] as const
export type RuleActionType = (typeof RULE_ACTION_TYPES)[number]
export const RULE_STATUSES = ['open', 'in_progress', 'review', 'completed'] as const
export const RULE_PRIORITIES = ['high', 'medium', 'low'] as const

export interface RuleTrigger {
  event: RuleEventName
  fromStatus: string | null
  toStatus: string | null
  priority: string | null
  tag: string | null
}

export interface RuleCondition {
  statuses: string[]
  priorities: string[]
  tags: string[]
  projectId: string | null
  query: string | null
}

export interface RuleAction {
  type: RuleActionType
  value: string | null
  fieldId: string | null
  fieldValue: string | null
}

export interface Rule {
  id: string
  name: string
  description: string
  projectId: string | null
  trigger: RuleTrigger
  conditions: RuleCondition
  actions: RuleAction[]
  enabled: boolean
  templateId: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}

export interface RuleRun {
  id: string
  ruleId: string
  ruleName: string
  taskId: string
  event: string
  actionsApplied: number
  errors: string[]
  summary: string
  createdAt: string
}

export interface RuleTemplate {
  id: string
  name: string
  description: string
  icon: string
  trigger: RuleTrigger
  conditions: RuleCondition
  actions: RuleAction[]
}

export function isRuleEvent(value: unknown): value is RuleEventName {
  return typeof value === 'string' && (RULE_EVENTS as readonly string[]).includes(value)
}
export function isRuleActionType(value: unknown): value is RuleActionType {
  return typeof value === 'string' && (RULE_ACTION_TYPES as readonly string[]).includes(value)
}

export function validateRuleName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Rule 名称不能为空')
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name.length === 0) throw new Error('Rule 名称不能为空')
  if (name.length > 120) throw new Error('Rule 名称不能超过 120 个字符')
  return name
}

function normalizeStringList(raw: unknown, max = 50): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()))].slice(0, max)
}

function normalizeNullableString(raw: unknown, max = 80): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  return text.length > 0 ? text.slice(0, max) : null
}

export function normalizeRuleTrigger(raw: unknown): RuleTrigger {
  if (typeof raw !== 'object' || raw === null) throw new Error('Rule 触发器不能为空')
  const item = raw as Record<string, unknown>
  if (!isRuleEvent(item.event)) throw new Error('Rule 触发事件不合法（created / status_changed / assigned）')
  return {
    event: item.event,
    fromStatus: normalizeNullableString(item.fromStatus),
    toStatus: normalizeNullableString(item.toStatus),
    priority: normalizeNullableString(item.priority),
    tag: normalizeNullableString(item.tag),
  }
}

export function normalizeRuleConditions(raw: unknown): RuleCondition {
  if (raw === undefined || raw === null) return { statuses: [], priorities: [], tags: [], projectId: null, query: null }
  if (typeof raw !== 'object') throw new Error('Rule 条件不合法')
  const item = raw as Record<string, unknown>
  return {
    statuses: normalizeStringList(item.statuses).filter((value) => (RULE_STATUSES as readonly string[]).includes(value)),
    priorities: normalizeStringList(item.priorities).filter((value) => (RULE_PRIORITIES as readonly string[]).includes(value)),
    tags: normalizeStringList(item.tags),
    projectId: normalizeNullableString(item.projectId, 120),
    query: normalizeNullableString(item.query, 200),
  }
}

export function normalizeRuleActions(raw: unknown): RuleAction[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('Rule 至少需要一个动作')
  if (raw.length > 10) throw new Error('Rule 最多 10 个动作')
  return raw.map((item) => {
    if (typeof item !== 'object' || item === null) throw new Error('Rule 动作必须为对象')
    const record = item as Record<string, unknown>
    if (!isRuleActionType(record.type)) throw new Error('Rule 动作类型不合法')
    const value = normalizeNullableString(record.value, 2000)
    const fieldId = normalizeNullableString(record.fieldId, 120)
    const fieldValue = normalizeNullableString(record.fieldValue, 2000)
    if (record.type === 'assign' && value === null) throw new Error('assign 动作需要 userId')
    if ((record.type === 'add_tag' || record.type === 'remove_tag' || record.type === 'comment') && value === null) {
      throw new Error(`${record.type} 动作需要 value`)
    }
    if (record.type === 'set_field' && (fieldId === null || fieldValue === null)) {
      throw new Error('set_field 动作需要 fieldId 与 fieldValue')
    }
    return { type: record.type, value, fieldId, fieldValue }
  })
}

/** 条件匹配（纯函数）。 */
export function ruleMatchesTask(
  rule: Pick<Rule, 'projectId' | 'conditions'>,
  task: { projectId: string | null; status: string; priority: string; tags: string[]; title: string; notes: string },
): boolean {
  if (rule.projectId !== null && rule.projectId !== task.projectId) return false
  const c = rule.conditions
  if (c.projectId !== null && c.projectId !== task.projectId) return false
  if (c.statuses.length > 0 && !c.statuses.includes(task.status)) return false
  if (c.priorities.length > 0 && !c.priorities.includes(task.priority)) return false
  if (c.tags.length > 0 && !c.tags.every((tag) => task.tags.some((item) => item.toLowerCase() === tag.toLowerCase()))) return false
  if (c.query !== null) {
    const needle = c.query.toLowerCase()
    if (!`${task.title}\n${task.notes}`.toLowerCase().includes(needle)) return false
  }
  return true
}

export function ruleTriggerMatches(
  rule: Pick<Rule, 'trigger'>,
  event: { type: string; fromStatus?: string | null; toStatus?: string | null; task: { priority: string; tags: string[] } },
): boolean {
  const trigger = rule.trigger
  if (trigger.event !== event.type) return false
  if (trigger.fromStatus !== null && (event.fromStatus ?? null) !== trigger.fromStatus) return false
  if (trigger.toStatus !== null && (event.toStatus ?? null) !== trigger.toStatus) return false
  if (trigger.priority !== null && event.task.priority !== trigger.priority) return false
  if (trigger.tag !== null && !event.task.tags.some((tag) => tag.toLowerCase() === trigger.tag!.toLowerCase())) return false
  return true
}

void isValidAutomationTaskEvent

export const RULE_TEMPLATES: readonly RuleTemplate[] = [
  {
    id: 'high-priority-assign',
    name: '高优任务自动指派',
    description: '新建高优先级任务时自动指派给指定负责人。',
    icon: '⚡',
    trigger: { event: 'created', fromStatus: null, toStatus: null, priority: 'high', tag: null },
    conditions: { statuses: [], priorities: [], tags: [], projectId: null, query: null },
    actions: [{ type: 'assign', value: 'REPLACE_ME', fieldId: null, fieldValue: null }, { type: 'add_tag', value: '高优', fieldId: null, fieldValue: null }],
  },
  {
    id: 'review-comment',
    name: '进入评审自动评论',
    description: '任务进入 review 时自动补充评审提示评论。',
    icon: '🔍',
    trigger: { event: 'status_changed', fromStatus: null, toStatus: 'review', priority: null, tag: null },
    conditions: { statuses: [], priorities: [], tags: [], projectId: null, query: null },
    actions: [{ type: 'comment', value: '请按验收标准补充证据后再提交评审。', fieldId: null, fieldValue: null }],
  },
  {
    id: 'bug-triage-tag',
    name: 'Bug 自动分诊',
    description: '创建带 bug 标签的任务时补齐 triage 标签并通知。',
    icon: '🐞',
    trigger: { event: 'created', fromStatus: null, toStatus: null, priority: null, tag: 'bug' },
    conditions: { statuses: [], priorities: [], tags: [], projectId: null, query: null },
    actions: [{ type: 'add_tag', value: 'triage', fieldId: null, fieldValue: null }, { type: 'notify', value: '发现新 Bug，请及时分诊。', fieldId: null, fieldValue: null }],
  },
  {
    id: 'completed-summary-comment',
    name: '完成自动记录总结提示',
    description: '任务完成时自动评论提醒沉淀复盘/总结。',
    icon: '✅',
    trigger: { event: 'status_changed', fromStatus: null, toStatus: 'completed', priority: null, tag: null },
    conditions: { statuses: [], priorities: [], tags: [], projectId: null, query: null },
    actions: [{ type: 'comment', value: '任务已完成：请确认证据与复盘记录已归档。', fieldId: null, fieldValue: null }],
  },
  {
    id: 'assigned-cleanup',
    name: '分配后整理标签',
    description: '任务被分配时移除 todo 标签并标记 assigned。',
    icon: '🏷️',
    trigger: { event: 'assigned', fromStatus: null, toStatus: null, priority: null, tag: null },
    conditions: { statuses: [], priorities: [], tags: [], projectId: null, query: null },
    actions: [{ type: 'remove_tag', value: 'todo', fieldId: null, fieldValue: null }, { type: 'add_tag', value: 'assigned', fieldId: null, fieldValue: null }],
  },
]

export function getRuleTemplate(id: string): RuleTemplate | null {
  return RULE_TEMPLATES.find((item) => item.id === id.trim()) ?? null
}

export function buildRuleFromTemplate(templateId: string, projectId: string | null, actor: string): Omit<Rule, 'id' | 'createdAt' | 'updatedAt' | 'version'> | null {
  const template = getRuleTemplate(templateId)
  if (template === null) return null
  return {
    name: template.name,
    description: template.description,
    projectId,
    trigger: template.trigger,
    conditions: template.conditions,
    actions: template.actions.map((action) => ({ ...action })),
    enabled: true,
    templateId: template.id,
    createdBy: actor,
  }
}

export function normalizeRuleStored(raw: unknown): Rule | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<Rule>
  if (typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.createdAt !== 'string') return null
  let trigger: RuleTrigger
  let conditions: RuleCondition
  let actions: RuleAction[]
  try {
    trigger = normalizeRuleTrigger(item.trigger)
    conditions = normalizeRuleConditions(item.conditions)
    actions = normalizeRuleActions(item.actions)
  } catch {
    return null
  }
  return {
    id: item.id,
    name: item.name,
    description: typeof item.description === 'string' ? item.description : '',
    projectId: typeof item.projectId === 'string' && item.projectId.length > 0 ? item.projectId : null,
    trigger, conditions, actions,
    enabled: item.enabled !== false,
    templateId: typeof item.templateId === 'string' && item.templateId.length > 0 ? item.templateId : null,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : item.createdAt,
    version: typeof item.version === 'number' && item.version >= 1 ? Math.trunc(item.version) : 1,
  }
}
