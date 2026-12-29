/**
 * Asana 吸纳 P1-17：Rules 服务（rules.json：{ rules, runs }）。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  buildRuleFromTemplate,
  normalizeRuleActions,
  normalizeRuleConditions,
  normalizeRuleStored,
  normalizeRuleTrigger,
  ruleMatchesTask,
  ruleTriggerMatches,
  validateRuleName,
  type Rule,
  type RuleAction,
  type RuleCondition,
  type RuleRun,
  type RuleTrigger,
} from '../src/domain/rule'
import { createTaskComment } from './taskComments'
import { updateTask } from './tasks'
import { notifyTaskEventSafe } from './inbox'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'
import { appendAuditEvent } from './audit'
import { workspaceInfo } from './storage'

const RULES_FILE = 'rules.json'
interface RulesIndex { rules: Rule[]; runs: RuleRun[] }
function filePath(): string { return join(getDataDir(), RULES_FILE) }
async function readIndex(): Promise<RulesIndex> {
  const parsed = (await readJsonOrNull(filePath())) as Partial<RulesIndex> | null
  if (!parsed || typeof parsed !== 'object') return { rules: [], runs: [] }
  const rules = Array.isArray(parsed.rules) ? parsed.rules.map(normalizeRuleStored).filter((r): r is Rule => r !== null) : []
  const runs = Array.isArray(parsed.runs)
    ? parsed.runs.filter((item): item is RuleRun => typeof item === 'object' && item !== null && typeof (item as RuleRun).id === 'string').slice(-500)
    : []
  return { rules, runs }
}
async function writeIndex(index: RulesIndex): Promise<void> {
  if (index.runs.length > 500) index.runs = index.runs.slice(-500)
  await writeTextAtomic(filePath(), `${JSON.stringify(index, null, 2)}\n`)
}

export async function listRules(projectId?: string | null): Promise<Rule[]> {
  return (await readIndex()).rules
    .filter((rule) => (projectId === undefined || projectId === null || projectId.length === 0 ? true : rule.projectId === projectId))
    .sort((a, b) => a.name.localeCompare(b.name))
}
export async function getRule(id: string): Promise<Rule | null> {
  return (await readIndex()).rules.find((rule) => rule.id === id.trim()) ?? null
}
export async function listRuleRuns(filter: { ruleId?: string | null; taskId?: string | null; limit?: number | null } = {}): Promise<RuleRun[]> {
  const limit = Math.min(200, Math.max(1, Math.trunc(filter.limit ?? 50)))
  return (await readIndex()).runs
    .filter((run) => (filter.ruleId ? run.ruleId === filter.ruleId : true) && (filter.taskId ? run.taskId === filter.taskId : true))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit)
}
export async function createRule(
  input: { name: string; description?: string | null; projectId?: string | null; trigger: unknown; conditions?: unknown; actions: unknown; enabled?: boolean | null; templateId?: string | null },
  createdBy: string,
): Promise<Rule> {
  const name = validateRuleName(input.name)
  const trigger = normalizeRuleTrigger(input.trigger)
  const conditions = normalizeRuleConditions(input.conditions)
  const actions = normalizeRuleActions(input.actions)
  const projectId = typeof input.projectId === 'string' && input.projectId.trim().length > 0 ? input.projectId.trim() : null
  if (projectId !== null) {
    const org = await getWorkspaceOrg()
    if (!org.projects.some((project) => project.id === projectId)) throw new Error('项目不存在或无权访问')
  }
  return enqueue(async () => {
    const index = await readIndex()
    const now = new Date().toISOString()
    const rule: Rule = {
      id: randomUUID(), name, description: typeof input.description === 'string' ? input.description.trim().slice(0, 2000) : '',
      projectId, trigger, conditions, actions, enabled: input.enabled !== false,
      templateId: typeof input.templateId === 'string' && input.templateId.length > 0 ? input.templateId : null,
      createdBy, createdAt: now, updatedAt: now, version: 1,
    }
    index.rules.push(rule)
    await writeIndex(index)
    return rule
  })
}
export async function createRuleFromTemplate(templateId: string, projectId: string | null, actor: string): Promise<Rule> {
  const built = buildRuleFromTemplate(templateId, projectId, actor)
  if (built === null) throw new Error('规则模板不存在')
  return createRule({ ...built, trigger: built.trigger, conditions: built.conditions, actions: built.actions }, actor)
}
export async function updateRule(
  id: string,
  patch: { name?: string | null; description?: string | null; projectId?: string | null; trigger?: unknown; conditions?: unknown; actions?: unknown; enabled?: boolean | null },
  options: { expectedVersion?: number } = {},
): Promise<Rule> {
  const ruleId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.rules.find((rule) => rule.id === ruleId)
    if (!current) throw new Error('Rule 不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`Rule 版本冲突：当前版本为 ${current.version}`)
    }
    const updated: Rule = {
      ...current,
      ...(patch.name !== undefined && patch.name !== null ? { name: validateRuleName(patch.name) } : {}),
      ...(patch.description !== undefined ? { description: typeof patch.description === 'string' ? patch.description.trim().slice(0, 2000) : '' } : {}),
      ...(patch.projectId !== undefined ? { projectId: typeof patch.projectId === 'string' && patch.projectId.trim().length > 0 ? patch.projectId.trim() : null } : {}),
      ...(patch.trigger !== undefined ? { trigger: normalizeRuleTrigger(patch.trigger) } : {}),
      ...(patch.conditions !== undefined ? { conditions: normalizeRuleConditions(patch.conditions) } : {}),
      ...(patch.actions !== undefined ? { actions: normalizeRuleActions(patch.actions) } : {}),
      ...(patch.enabled !== undefined && patch.enabled !== null ? { enabled: patch.enabled === true } : {}),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.rules = index.rules.map((rule) => (rule.id === ruleId ? updated : rule))
    await writeIndex(index)
    return updated
  })
}
export async function deleteRule(id: string): Promise<boolean> {
  const ruleId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    if (!index.rules.some((rule) => rule.id === ruleId)) throw new Error('Rule 不存在或已被删除')
    index.rules = index.rules.filter((rule) => rule.id !== ruleId)
    await writeIndex(index)
    return true
  })
}

export interface RuleTaskEvent {
  type: 'created' | 'status_changed' | 'assigned'
  task: {
    id: string
    title: string
    notes: string
    projectId: string | null
    status: string
    priority: string
    tags: string[]
    assigneeId: string | null
    customFields: Record<string, unknown>
  }
  fromStatus?: string | null
  toStatus?: string | null
  actorKind?: string
}

async function applyRuleActions(rule: Rule, task: RuleTaskEvent['task']): Promise<{ applied: number; errors: string[]; summary: string[] }> {
  let current = task as unknown as import('../src/domain/task').Task
  let applied = 0
  const errors: string[] = []
  const summary: string[] = []
  for (const action of rule.actions) {
    try {
      if (action.type === 'assign') {
        current = await updateTask(current.id, { assigneeId: action.value })
        summary.push(`assign=${action.value}`)
      } else if (action.type === 'add_tag') {
        if (action.value !== null && !current.tags.some((tag) => tag.toLowerCase() === action.value!.toLowerCase())) {
          current = await updateTask(current.id, { tags: [...current.tags, action.value] })
          summary.push(`+tag:${action.value}`)
        }
      } else if (action.type === 'remove_tag') {
        if (action.value !== null) {
          current = await updateTask(current.id, { tags: current.tags.filter((tag) => tag.toLowerCase() !== action.value!.toLowerCase()) })
          summary.push(`-tag:${action.value}`)
        }
      } else if (action.type === 'comment') {
        if (action.value !== null) {
          await createTaskComment(
            { taskId: current.id, body: action.value.slice(0, 3800), mentions: [] },
            { id: `rule:${rule.id}`, kind: 'agent', name: `Rule: ${rule.name}` },
          )
          summary.push('comment')
        }
      } else if (action.type === 'set_field') {
        if (action.fieldId !== null && action.fieldValue !== null) {
          current = await updateTask(current.id, {
            customFields: { ...current.customFields, [action.fieldId]: action.fieldValue },
          })
          summary.push(`field:${action.fieldId}`)
        }
      } else if (action.type === 'notify') {
        await notifyTaskEventSafe({
          task: current,
          kind: 'activity_created',
          priority: 'normal',
          title: `规则提醒：${rule.name}`,
          summary: action.value ?? rule.description ?? rule.name,
          actorKind: 'system',
          actorName: `Rule: ${rule.name}`,
          dedupeKey: `rule:${rule.id}:${current.id}:${Date.now()}`,
        })
        summary.push('notify')
      }
      applied += 1
    } catch (cause) {
      errors.push(`${action.type}: ${cause instanceof Error ? cause.message : 'failed'}`)
    }
  }
  return { applied, errors, summary }
}

/** 评估并执行任务事件规则；防循环：Agent 触发的事件不执行规则动作（由调用方保证 actorKind）。 */
export async function triggerTaskEventRules(
  event: RuleTaskEvent,
  options: { skipActorKinds?: string[] } = {},
): Promise<{ matched: string[]; runs: RuleRun[] }> {
  if (event.actorKind !== undefined && (options.skipActorKinds ?? ['agent']).includes(event.actorKind)) {
    return { matched: [], runs: [] }
  }
  const rules = await listRules()
  const matched: string[] = []
  const runs: RuleRun[] = []
  for (const rule of rules) {
    if (!rule.enabled) continue
    if (rule.projectId !== null && rule.projectId !== event.task.projectId) continue
    if (!ruleTriggerMatches(rule, { type: event.type, fromStatus: event.fromStatus, toStatus: event.toStatus, task: event.task })) continue
    if (!ruleMatchesTask(rule, event.task)) continue
    matched.push(rule.id)
    const applied = await applyRuleActions(rule, event.task)
    const run: RuleRun = {
      id: randomUUID(),
      ruleId: rule.id,
      ruleName: rule.name,
      taskId: event.task.id,
      event: `${event.type}${event.fromStatus || event.toStatus ? `:${event.fromStatus ?? '-'}→${event.toStatus ?? '-'}` : ''}`,
      actionsApplied: applied.applied,
      errors: applied.errors,
      summary: applied.summary.join(', ') || 'no-op',
      createdAt: new Date().toISOString(),
    }
    runs.push(run)
  }
  if (runs.length > 0) {
    await enqueue(async () => {
      const index = await readIndex()
      index.runs.push(...runs)
      await writeIndex(index)
    })
    const { workspaceId } = await workspaceInfo()
    for (const run of runs) {
      await appendAuditEvent({
        actor: { id: null, name: 'rule-engine', kind: 'system' },
        action: 'rule.applied',
        targetType: 'rule',
        targetId: run.ruleId,
        workspaceId,
        detail: `taskId=${run.taskId}; event=${run.event}; actions=${run.actionsApplied}; errors=${run.errors.length}`,
      })
    }
  }
  return { matched, runs }
}

export type { Rule, RuleAction, RuleCondition, RuleTrigger, RuleRun }
