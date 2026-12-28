/**
 * Triage 分诊服务（Linear P1-1）：
 * - 规则存储：`<workspace dataDir>/triage.json` `{ rules: TriageRule[] }`
 * - 分诊动作：accept / decline / markDuplicate / snooze（写任务字段、递增 version、由 resolver 写审计）
 * - 分诊队列：读取任务并计算 effectiveTriageState（snooze 到期自动回到 pending）
 */
import { join } from 'node:path'
import {
  effectiveTriageState,
  normalizeTriageActions,
  normalizeTriageConditions,
  normalizeTriageRule,
  normalizeTriageRuleDescription,
  shouldEnterTriage,
  validateTriageRuleName,
  type TriageRule,
  type TriageRuleDraft,
  type TriageRuleInput,
  type TriageRulePatch,
} from '../src/domain/triage'
import { applyTriageRules } from '../src/domain/triage'
import { applyTaskPatch, sortTasks, type Task, type TaskPatch } from '../src/domain/task'
import { getExpertById } from './experts'
import { reassignActivityForTask } from './activity'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  readTasks,
  writeTasks,
  writeTextAtomic,
} from './storage'
import { isProjectTriageEnabled } from './workflowSettings'

const RULES_FILE = 'triage.json'

interface TriageIndex {
  rules: TriageRule[]
}

function indexPath(): string {
  return join(getDataDir(), RULES_FILE)
}

async function readIndex(): Promise<TriageIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<TriageIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.rules)) {
    return { rules: [] }
  }
  return {
    rules: parsed.rules
      .map(normalizeTriageRule)
      .filter((rule): rule is TriageRule => rule !== null),
  }
}

async function writeIndex(index: TriageIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 列出全部 Triage 规则（按 order 升序）。 */
export async function listTriageRules(): Promise<TriageRule[]> {
  const index = await readIndex()
  return [...index.rules].sort(
    (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt),
  )
}

/** 按 id 读取规则。 */
export async function getTriageRule(id: string): Promise<TriageRule | null> {
  const index = await readIndex()
  return index.rules.find((rule) => rule.id === id) ?? null
}

/** 创建 Triage 规则。 */
export async function createTriageRule(draft: TriageRuleDraft): Promise<TriageRule> {
  const name = validateTriageRuleName(draft.name)
  const description = normalizeTriageRuleDescription(draft.description)
  const now = new Date().toISOString()
  const rule: TriageRule = {
    id: crypto.randomUUID(),
    name,
    description,
    enabled: draft.enabled !== false,
    order: typeof draft.order === 'number' && Number.isFinite(draft.order) ? Math.trunc(draft.order) : 0,
    conditions: normalizeTriageConditions(draft.conditions),
    actions: normalizeTriageActions(draft.actions),
    createdAt: now,
    updatedAt: now,
    version: 1,
  }
  return enqueue(async () => {
    const index = await readIndex()
    index.rules.push(rule)
    await writeIndex(index)
    return rule
  })
}

/** 更新 Triage 规则（支持 expectedVersion 乐观锁）。 */
export async function updateTriageRule(
  id: string,
  patch: TriageRulePatch,
): Promise<TriageRule> {
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.rules.find((rule) => rule.id === id)
    if (!current) throw new Error('Triage 规则不存在')
    if (
      patch.expectedVersion !== undefined &&
      patch.expectedVersion !== null &&
      patch.expectedVersion !== current.version
    ) {
      throw new Error(`Triage 规则版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const next: TriageRule = {
      ...current,
      name: patch.name !== undefined ? validateTriageRuleName(patch.name) : current.name,
      description:
        patch.description !== undefined
          ? normalizeTriageRuleDescription(patch.description)
          : current.description,
      enabled: patch.enabled !== undefined ? patch.enabled === true : current.enabled,
      order:
        patch.order !== undefined && patch.order !== null && Number.isFinite(patch.order)
          ? Math.trunc(patch.order)
          : current.order,
      conditions:
        patch.conditions !== undefined
          ? normalizeTriageConditions(patch.conditions)
          : current.conditions,
      actions:
        patch.actions !== undefined ? normalizeTriageActions(patch.actions) : current.actions,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.rules = index.rules.map((rule) => (rule.id === id ? next : rule))
    await writeIndex(index)
    return next
  })
}

/** 删除 Triage 规则。 */
export async function deleteTriageRule(id: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readIndex()
    const next = index.rules.filter((rule) => rule.id !== id)
    if (next.length === index.rules.length) throw new Error('Triage 规则不存在')
    await writeIndex({ rules: next })
    return true
  })
}

/** 规则求值并解析专家委派；供任务创建时调用（不写盘）。 */
export async function evaluateTriageRulesForInput(input: TriageRuleInput): Promise<{
  matchedRuleIds: string[]
  taskPatch: TaskPatch
  origin: TaskRuleOriginInfo
}> {
  const rules = await listTriageRules()
  const result = applyTriageRules(input, rules)
  const taskPatch: TaskPatch = {}
  if (result.patch.assigneeId !== undefined) taskPatch.assigneeId = result.patch.assigneeId
  if (result.patch.priority !== undefined) taskPatch.priority = result.patch.priority
  if (result.patch.projectId !== undefined) taskPatch.projectId = result.patch.projectId
  if (result.patch.tags !== undefined) taskPatch.tags = result.patch.tags
  if (result.patch.expertId !== undefined && result.patch.expertId !== null) {
    const expert = await getExpertById(result.patch.expertId)
    if (expert !== null && expert.enabled) {
      taskPatch.delegate = {
        kind: 'expert',
        id: expert.id,
        name: expert.name,
        modelId: expert.model ?? null,
      }
    }
  }
  return {
    matchedRuleIds: result.matchedRuleIds,
    taskPatch,
    origin: {
      origin: input.origin,
      projectId: taskPatch.projectId ?? input.projectId,
    },
  }
}

/** 内部辅助类型：跟踪规则可能改写后的项目，用于判断是否进入 triage。 */
export interface TaskRuleOriginInfo {
  origin: TriageRuleInput['origin']
  projectId: string | null
}

/** 新任务初始化用的分诊字段（origin / triageState）。 */
export async function resolveInitialTriageFields(
  origin: TriageRuleInput['origin'],
  projectId: string | null,
): Promise<{ origin: TriageRuleInput['origin']; triageState: 'pending' | 'none' }> {
  const enabled = await isProjectTriageEnabled(projectId)
  return {
    origin,
    triageState: shouldEnterTriage(origin, enabled) ? 'pending' : 'none',
  }
}

/** 列出待分诊队列（effective 状态为 pending；含 snooze 到期恢复）。 */
export async function listTriageQueue(options: { projectId?: string | null } = {}): Promise<Task[]> {
  const tasks = await readTasks()
  const now = new Date()
  const items: Task[] = []
  for (const task of tasks) {
    if (options.projectId !== undefined && options.projectId !== null) {
      if (task.projectId !== options.projectId) continue
    }
    const state = effectiveTriageState(task, now)
    if (state !== 'pending') continue
    items.push(
      task.triageState === 'snoozed'
        ? { ...task, triageState: 'pending', triageSnoozedUntil: null }
        : task,
    )
  }
  return sortTasks(items)
}

/** 列出所有处于某 triage 状态的任务（测试 / 状态页用）。 */
export async function listTasksByTriageState(state: Task['triageState']): Promise<Task[]> {
  const tasks = await readTasks()
  return tasks.filter((task) => effectiveTriageState(task) === state)
}

async function mutateTriageTask(
  id: string,
  updater: (task: Task) => Task,
): Promise<Task> {
  return enqueue(async () => {
    const tasks = await readTasks()
    const current = tasks.find((task) => task.id === id)
    if (!current) throw new Error('任务不存在或已被删除')
    const updated = updater(current)
    await writeTasks(tasks.map((task) => (task.id === id ? updated : task)))
    return updated
  })
}

function requirePending(task: Task, now: Date = new Date()): void {
  if (effectiveTriageState(task, now) !== 'pending') {
    throw new Error('该任务不在待分诊队列中')
  }
}

/** 接受分诊任务：进入普通任务流（状态保持不变，仅记录已接受）。 */
export async function acceptTriageTask(id: string): Promise<Task> {
  return mutateTriageTask(id, (task) => {
    requirePending(task)
    return applyTaskPatch({ ...task, triageState: 'pending' }, {
      triageState: 'accepted',
      triageSnoozedUntil: null,
      triageReason: null,
    })
  })
}

/** 拒绝分诊任务：必须填写原因（审计由 resolver 写入）。 */
export async function declineTriageTask(id: string, reasonInput: string): Promise<Task> {
  const reason = typeof reasonInput === 'string' ? reasonInput.trim() : ''
  if (reason.length === 0) throw new Error('拒绝任务需要填写原因')
  if (reason.length > 500) throw new Error('拒绝原因不能超过 500 个字符')
  return mutateTriageTask(id, (task) => {
    requirePending(task)
    return applyTaskPatch({ ...task, triageState: 'pending' }, {
      triageState: 'declined',
      triageReason: reason,
      triageSnoozedUntil: null,
    })
  })
}

/** 标记为重复任务：必须指定存在的主任务，不能指向自己。 */
export async function markTriageDuplicate(id: string, primaryTaskId: string): Promise<Task> {
  const primaryId = typeof primaryTaskId === 'string' ? primaryTaskId.trim() : ''
  if (primaryId.length === 0) throw new Error('请选择重复任务对应的主任务')
  const updated = await enqueue(async () => {
    const tasks = await readTasks()
    const current = tasks.find((task) => task.id === id)
    if (!current) throw new Error('任务不存在或已被删除')
    requirePending(current)
    if (primaryId === id) throw new Error('任务不能标记为自身的重复项')
    if (!tasks.some((task) => task.id === primaryId)) {
      throw new Error('主任务不存在或已被删除')
    }
    const updated = applyTaskPatch({ ...current, triageState: 'pending' }, {
      triageState: 'duplicate',
      duplicateOf: primaryId,
      triageReason: `重复于 ${primaryId}`,
      triageSnoozedUntil: null,
    })
    await writeTasks(tasks.map((task) => (task.id === id ? updated : task)))
    return updated
  })
  // 重复任务的主旨是合流：把 Memo / Submission / Review / Acceptance 迁移到主任务（保留原任务可追溯）。
  await reassignActivityForTask(id, primaryId)
  return updated
}

/** 稍后处理：until 为未来 ISO 时间；到期后自动回到待分诊。 */
export async function snoozeTriageTask(id: string, untilInput: string): Promise<Task> {
  const until = typeof untilInput === 'string' ? untilInput.trim() : ''
  const at = Date.parse(until)
  if (until.length === 0 || Number.isNaN(at)) throw new Error('稍后时间格式不合法（需要 ISO 时间）')
  if (at <= Date.now()) throw new Error('稍后时间必须晚于当前时间')
  return mutateTriageTask(id, (task) => {
    requirePending(task)
    return applyTaskPatch({ ...task, triageState: 'pending' }, {
      triageState: 'snoozed',
      triageSnoozedUntil: new Date(at).toISOString(),
    })
  })
}
