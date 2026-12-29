/**
 * Automations 最小平台化服务（Linear P1-3）：
 * - 存储 `<workspace dataDir>/automations.json` `{ automations: Automation[] }`；
 * - 执行复用 runAgent / Expert / AgentRun 审计（运行记录写入 automationId）；
 * - 触发源：schedule（内置单实例定时器）/ task_event（任务创建 / 状态 / 分配）/ webhook（HTTP secret）；
 * - 禁止自动化绕过 Human 门禁：只写回 Memo / Review / Submission，不会自动 completed 任务。
 */
import { join } from 'node:path'
import {
  cronMatches,
  normalizeAutomationAiStep,
  normalizeAutomationCapabilities,
  normalizeAutomationTrigger,
  normalizeAutomation,
  taskEventMatchesAutomation,
  zonedMinuteKey,
  type Automation,
  type AutomationDraft,
  type AutomationPatch,
  type AutomationTaskEvent,
} from '../src/domain/automation'
import type { AgentRunResult } from './agent/runtime'
import { getExpertById } from './experts'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  readTasks,
  writeTextAtomic,
} from './storage'
import { assertProjectBranchWritable } from './projectBranches'
import { getWorkspaceOrg } from './workspaceOrg'
import { isAgentRole, type AgentRole } from './agent/config'
import { appendAuditEvent, systemAuditActor } from './audit'
import { createTaskComment } from './taskComments'
import { getTask, updateTask } from './tasks'
import { getCustomField } from './customFields'
import { listUsers } from './auth'
import { getWorkspaceMemberIds } from './workspaces'
import { workspaceInfo } from './storage'

const AUTOMATIONS_FILE = 'automations.json'

interface AutomationsIndex {
  automations: Automation[]
}

function indexPath(): string {
  return join(getDataDir(), AUTOMATIONS_FILE)
}

async function readIndex(): Promise<AutomationsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<AutomationsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.automations)) {
    return { automations: [] }
  }
  return {
    automations: parsed.automations
      .map(normalizeAutomation)
      .filter((automation): automation is Automation => automation !== null),
  }
}

async function writeIndex(index: AutomationsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function normalizeName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('自动化名称不能为空')
  const name = raw.trim()
  if (name.length === 0) throw new Error('自动化名称不能为空')
  if (name.length > 80) throw new Error('自动化名称不能超过 80 个字符')
  return name
}

function normalizeDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('自动化说明格式不合法')
  const text = raw.trim()
  if (text.length > 300) throw new Error('自动化说明不能超过 300 个字符')
  return text
}

function normalizeInstructions(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('自动化指令不能为空')
  const text = raw.trim()
  if (text.length === 0) throw new Error('自动化指令不能为空')
  if (text.length > 10_000) throw new Error('自动化指令不能超过 10000 个字符')
  return text
}

function normalizeRole(raw: unknown): AgentRole {
  const role = typeof raw === 'string' ? raw.trim().toLowerCase() : 'research'
  if (!isAgentRole(role)) throw new Error(`未知 Agent 角色：${role}`)
  return role
}

async function validateProjectId(raw: unknown): Promise<string | null> {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('项目 id 不合法')
  const projectId = raw.trim()
  if (projectId.length === 0) return null
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
  return projectId
}

async function validateExpertId(raw: unknown, role: AgentRole): Promise<string | null> {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('专家 id 不合法')
  const expertId = raw.trim()
  if (expertId.length === 0) return null
  const expert = await getExpertById(expertId)
  if (expert === null) throw new Error('专家不存在或已被删除')
  if (!expert.enabled) throw new Error('专家已停用，无法绑定到自动化')
  if (expert.baseRole !== role) {
    throw new Error(`专家「${expert.name}」的基础角色为 ${expert.baseRole}，与自动化角色 ${role} 不一致`)
  }
  return expertId
}

/** 列出全部自动化（按更新时间倒序）。 */
export async function listAutomations(): Promise<Automation[]> {
  const index = await readIndex()
  return [...index.automations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** 读取单个自动化。 */
export async function getAutomation(id: string): Promise<Automation | null> {
  const index = await readIndex()
  return index.automations.find((automation) => automation.id === id) ?? null
}

/** 创建自动化。 */
export async function createAutomation(
  draft: AutomationDraft,
  createdBy: string,
): Promise<Automation> {
  const role = normalizeRole(draft.role)
  const projectId = await validateProjectId(draft.projectId)
  const expertId = await validateExpertId(draft.expertId, role)
  const trigger = normalizeAutomationTrigger(draft.trigger)
  if (trigger.type === 'task_event' && trigger.filters.projectId !== undefined && trigger.filters.projectId !== null) {
    await validateProjectId(trigger.filters.projectId)
  }
  const now = new Date().toISOString()
  const automation: Automation = {
    id: crypto.randomUUID(),
    name: normalizeName(draft.name),
    description: normalizeDescription(draft.description),
    projectId,
    enabled: draft.enabled === true,
    trigger,
    role,
    expertId,
    instructions: normalizeInstructions(draft.instructions),
    aiStep: normalizeAutomationAiStep(draft.aiStep),
    capabilities: normalizeAutomationCapabilities(draft.capabilities),
    version: 1,
    createdBy,
    createdAt: now,
    updatedAt: now,
    lastRunAt: null,
    lastRunId: null,
    lastScheduledFor: null,
  }
  return enqueue(async () => {
    const index = await readIndex()
    index.automations.push(automation)
    await writeIndex(index)
    return automation
  })
}

/** 更新自动化（支持 expectedVersion 乐观锁）。 */
export async function updateAutomation(
  id: string,
  patch: AutomationPatch,
): Promise<Automation> {
  const existing = await getAutomation(id)
  if (!existing) throw new Error('自动化不存在')
  const role = patch.role !== undefined && patch.role !== null ? normalizeRole(patch.role) : (existing.role as AgentRole)
  const projectId =
    patch.projectId !== undefined ? await validateProjectId(patch.projectId) : existing.projectId
  const nextExpertRaw = patch.expertId !== undefined ? patch.expertId : existing.expertId
  const expertId = await validateExpertId(nextExpertRaw, role)
  const trigger =
    patch.trigger !== undefined && patch.trigger !== null
      ? normalizeAutomationTrigger(patch.trigger)
      : existing.trigger
  if (
    trigger.type === 'task_event' &&
    trigger.filters.projectId !== undefined &&
    trigger.filters.projectId !== null
  ) {
    await validateProjectId(trigger.filters.projectId)
  }
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.automations.find((automation) => automation.id === id)
    if (!current) throw new Error('自动化不存在')
    if (
      patch.expectedVersion !== undefined &&
      patch.expectedVersion !== null &&
      patch.expectedVersion !== current.version
    ) {
      throw new Error(`自动化版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const next: Automation = {
      ...current,
      name: patch.name !== undefined && patch.name !== null ? normalizeName(patch.name) : current.name,
      description:
        patch.description !== undefined
          ? normalizeDescription(patch.description)
          : current.description,
      projectId,
      enabled: patch.enabled !== undefined ? patch.enabled === true : current.enabled,
      trigger,
      role,
      expertId,
      instructions:
        patch.instructions !== undefined && patch.instructions !== null
          ? normalizeInstructions(patch.instructions)
          : current.instructions,
      aiStep:
        patch.aiStep !== undefined ? normalizeAutomationAiStep(patch.aiStep) : current.aiStep,
      capabilities:
        patch.capabilities !== undefined
          ? normalizeAutomationCapabilities(patch.capabilities)
          : current.capabilities,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.automations = index.automations.map((automation) =>
      automation.id === id ? next : automation,
    )
    await writeIndex(index)
    return next
  })
}

/** 删除自动化。 */
export async function deleteAutomation(id: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readIndex()
    const next = index.automations.filter((automation) => automation.id !== id)
    if (next.length === index.automations.length) throw new Error('自动化不存在')
    await writeIndex({ automations: next })
    return true
  })
}

type AutomationRunner = (input: {
  taskId?: string | null
  projectId?: string | null
  role: AgentRole
  extraInstructions?: string | null
  expertId?: string | null
  automationId?: string | null
  automationApprovalPolicy?: 'inherit' | 'deny_high_risk'
  automationAllowedTools?: string[]
  automationAllowedModels?: string[]
}) => Promise<AgentRunResult>

export interface RunAutomationOptions {
  taskId?: string | null
  projectId?: string | null
  triggeredBy?: string
  /** 附加到指令后的事件 / webhook 上下文（会截断）。 */
  context?: string | null
  /** 测试注入：替换 runAgent。 */
  runner?: AutomationRunner
  /** 是否要求自动化处于启用状态（手动 run 可传 false）。 */
  requireEnabled?: boolean
}

async function loadDefaultRunner(): Promise<AutomationRunner> {
  const runtime = await import('./agent/runtime')
  return runtime.runAgent as unknown as AutomationRunner
}

function buildAutomationInstructions(
  automation: Automation,
  options: RunAutomationOptions,
): string {
  const lines = [
    automation.instructions.trim(),
    '',
    `[automation:${automation.id}]`,
    `trigger=${automation.trigger.type}${options.triggeredBy ? `:${options.triggeredBy}` : ''}`,
  ]
  if (options.context !== undefined && options.context !== null && options.context.trim().length > 0) {
    lines.push('', '事件上下文：', options.context.trim().slice(0, 2000))
  }
  if (automation.aiStep !== null) {
    const action = automation.aiStep.action
    const directives: Record<string, string> = {
      classify: 'AI 步骤 classify：请仅输出一个分类标签（单行，简短）。',
      route: 'AI 步骤 route：第一行仅输出 `route: <负责人用户名或姓名>`，随后可附一行理由。',
      summarize: 'AI 步骤 summarize：请输出简洁摘要（纯文本 Markdown，不超过 500 字）。',
      draft: 'AI 步骤 draft：请输出可直接发送的草稿正文（Markdown）。',
      check: 'AI 步骤 check：请输出检查结果与风险清单（Markdown 列表）。',
    }
    lines.push('', directives[action] ?? '')
  }
  if (automation.capabilities.approvalPolicy === 'deny_high_risk') {
    lines.push('', '能力限制：禁止使用高风险工具（write_file / run_command / dispatch_cli_agent）。')
  }
  return lines.join('\n')
}

interface AiStepApplyResult {
  applied: boolean
  outputTarget: string
  detail: string
}

async function applyAutomationAiStep(
  automation: Automation,
  taskId: string | null,
  result: AgentRunResult,
): Promise<AiStepApplyResult | null> {
  const step = automation.aiStep
  if (step === null) return null
  if (taskId === null) return { applied: false, outputTarget: step.outputTarget, detail: 'no_task_target' }
  const text = result.text.trim()
  if (text.length === 0) return { applied: false, outputTarget: step.outputTarget, detail: 'empty_output' }
  if (step.outputTarget === 'none') return { applied: true, outputTarget: 'none', detail: 'no_write' }
  const task = await getTask(taskId)
  if (task === null) return { applied: false, outputTarget: step.outputTarget, detail: 'task_not_found' }
  try {
    if (step.outputTarget === 'comment') {
      await createTaskComment(
        { taskId, body: `[AI ${step.action}] ${text.slice(0, 3800)}`, mentions: [] },
        { id: `automation:${automation.id}`, kind: 'agent', name: `Automation: ${automation.name}` },
      )
      return { applied: true, outputTarget: 'comment', detail: `chars=${Math.min(text.length, 3800)}` }
    }
    if (step.outputTarget === 'field') {
      if (step.fieldId === null) return { applied: false, outputTarget: 'field', detail: 'missing_field_id' }
      const field = await getCustomField(step.fieldId)
      if (field === null || field.projectId !== task.projectId) {
        return { applied: false, outputTarget: 'field', detail: 'field_not_in_project' }
      }
      const value = text.slice(0, 2000)
      await updateTask(taskId, { customFields: { ...task.customFields, [step.fieldId]: value } })
      return { applied: true, outputTarget: 'field', detail: `fieldId=${step.fieldId}` }
    }
    // assignee：route 输出 `route: <username|name>` 或首个非空 token。
    const routeMatch = /^route\s*[:：]\s*(.+)$/im.exec(text)
    const label = (routeMatch?.[1] ?? text.split(/\r?\n/)[0] ?? '').trim()
    const { workspaceId } = await workspaceInfo()
    const [users, memberIds] = await Promise.all([listUsers(), getWorkspaceMemberIds(workspaceId)])
    const memberSet = new Set(memberIds)
    const target = users.find(
      (user) =>
        memberSet.has(user.id) &&
        (user.username.toLowerCase() === label.toLowerCase() ||
          user.name.toLowerCase() === label.toLowerCase() ||
          user.id === label),
    )
    if (target === undefined) return { applied: false, outputTarget: 'assignee', detail: `assignee_not_found:${label.slice(0, 40)}` }
    await updateTask(taskId, { assigneeId: target.id })
    return { applied: true, outputTarget: 'assignee', detail: `assigneeId=${target.id}` }
  } catch (cause) {
    return { applied: false, outputTarget: step.outputTarget, detail: cause instanceof Error ? cause.message : 'apply_failed' }
  }
}

/** 执行一次自动化：复用 runAgent，记录 lastRunAt / lastRunId。 */
export async function runAutomation(
  id: string,
  options: RunAutomationOptions = {},
): Promise<AgentRunResult> {
  const automation = await getAutomation(id)
  if (!automation) throw new Error('自动化不存在')
  if (options.requireEnabled !== false && !automation.enabled) {
    throw new Error('自动化已停用')
  }
  const role = normalizeRole(automation.role)
  const taskId =
    options.taskId !== undefined && options.taskId !== null && options.taskId.trim().length > 0
      ? options.taskId.trim()
      : null
  const projectId = taskId === null ? (options.projectId ?? automation.projectId) : null
  if (taskId === null && projectId === null) {
    throw new Error('自动化缺少任务或项目目标')
  }
  // 分支作用域：自动化只作用于所属项目；已合并/回滚/放弃的分支快照不再触发。
  let targetProjectId = projectId
  if (taskId !== null) {
    const tasks = await readTasks()
    targetProjectId = tasks.find((task) => task.id === taskId)?.projectId ?? null
  }
  if (
    automation.projectId !== null &&
    targetProjectId !== null &&
    targetProjectId !== automation.projectId
  ) {
    throw new Error('自动化仅作用于所属项目（projectId 不匹配）')
  }
  if (targetProjectId !== null) await assertProjectBranchWritable(targetProjectId)
  const runner = options.runner ?? (await loadDefaultRunner())
  const result = await runner({
    taskId,
    projectId,
    role,
    extraInstructions: buildAutomationInstructions(automation, options),
    expertId: automation.expertId,
    automationId: automation.id,
    automationApprovalPolicy: automation.capabilities.approvalPolicy,
    automationAllowedTools: automation.capabilities.allowedTools,
    automationAllowedModels: automation.capabilities.allowedModels,
  })
  const finishedAt = new Date().toISOString()
  if (automation.aiStep !== null) {
    const applied = await applyAutomationAiStep(automation, taskId, result)
    if (applied !== null) {
      const { workspaceId } = await workspaceInfo()
      await appendAuditEvent({
        actor: systemAuditActor('automation'),
        action: applied.applied ? 'automation.ai_step_applied' : 'automation.ai_step_failed',
        targetType: 'automation',
        targetId: automation.id,
        workspaceId,
        detail: `action=${automation.aiStep.action}; target=${applied.outputTarget}; taskId=${taskId ?? '-'}; ${applied.detail}`,
      })
    }
  }
  await enqueue(async () => {
    const index = await readIndex()
    index.automations = index.automations.map((item) =>
      item.id === id ? { ...item, lastRunAt: finishedAt, lastRunId: result.runId } : item,
    )
    await writeIndex(index)
  })
  return result
}

/**
 * 扫描并触发到期 schedule 自动化（同一分钟只触发一次；失败不影响其他自动化）。
 * 返回本次触发的 automation id 列表与错误摘要。
 */
export async function tickAutomations(
  now: Date = new Date(),
  options: { runner?: AutomationRunner } = {},
): Promise<{ triggered: string[]; errors: Array<{ id: string; error: string }> }> {
  const automations = await listAutomations()
  const triggered: string[] = []
  const errors: Array<{ id: string; error: string }> = []
  for (const automation of automations) {
    if (!automation.enabled || automation.trigger.type !== 'schedule') continue
    const trigger = automation.trigger
    if (!cronMatches(trigger.cron, now, trigger.timezone)) continue
    const minuteKey = zonedMinuteKey(now, trigger.timezone)
    if (automation.lastScheduledFor === minuteKey) continue
    // 先占位，避免并发 tick 重复触发。
    const claimed = await enqueue(async () => {
      const index = await readIndex()
      const current = index.automations.find((item) => item.id === automation.id)
      if (!current) return false
      if (current.lastScheduledFor === minuteKey) return false
      current.lastScheduledFor = minuteKey
      await writeIndex(index)
      return true
    })
    if (!claimed) continue
    try {
      await runAutomation(automation.id, {
        triggeredBy: `schedule:${minuteKey}`,
        runner: options.runner,
      })
      triggered.push(automation.id)
    } catch (cause) {
      errors.push({
        id: automation.id,
        error: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }
  return { triggered, errors }
}

/** 任务事件触发：找出启用的匹配自动化并依次执行（best-effort）。 */
export async function triggerTaskEventAutomations(
  event: AutomationTaskEvent,
  options: { runner?: AutomationRunner } = {},
): Promise<{ triggered: string[]; errors: Array<{ id: string; error: string }> }> {
  const automations = await listAutomations()
  const matched = automations.filter((automation) =>
    taskEventMatchesAutomation(automation, event),
  )
  const triggered: string[] = []
  const errors: Array<{ id: string; error: string }> = []
  const eventContextLines = [
    `任务「${event.task.title}」id=${event.task.id} status=${event.task.status}${event.fromStatus ? ` from=${event.fromStatus}` : ''}`,
  ]
  if (event.type === 'assigned_to_agent' && event.task.delegate !== null) {
    eventContextLines.push(
      `委派对象：${event.task.delegate.kind}:${event.task.delegate.id}（${event.task.delegate.name}）`,
    )
  }
  if (event.type === 'comment_mention' && event.comment !== null && event.comment !== undefined) {
    eventContextLines.push(
      `评论 id=${event.comment.id} 作者=${event.comment.authorName}（${event.comment.authorKind}）`,
      `被 @ 的 Agent：${event.comment.mentionedAgentIds.join(', ')}`,
      `评论内容：${event.comment.body}`,
    )
  }
  for (const automation of matched) {
    try {
      await runAutomation(automation.id, {
        taskId: event.task.id,
        triggeredBy: `task_event:${event.type}`,
        context: eventContextLines.join('\n'),
        runner: options.runner,
      })
      triggered.push(automation.id)
    } catch (cause) {
      errors.push({
        id: automation.id,
        error: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }
  if (triggered.length > 0) {
    try {
      const { workspaceId } = await workspaceInfo()
      for (const automationId of triggered) {
        await appendAuditEvent({
          actor: systemAuditActor('automation'),
          action: 'automation.task_event_triggered',
          targetType: 'automation',
          targetId: automationId,
          workspaceId,
          detail: `event=${event.type}; taskId=${event.task.id}; actorKind=${event.actorKind ?? 'system'}`,
        })
      }
    } catch {
      // 审计失败不影响触发结果
    }
  }
  return { triggered, errors }
}

/** 入站 webhook 触发：校验 secret 后执行。 */
export async function triggerWebhookAutomation(
  id: string,
  secret: string,
  payload?: unknown,
  options: { runner?: AutomationRunner } = {},
): Promise<AgentRunResult> {
  const automation = await getAutomation(id)
  if (!automation) throw new Error('自动化不存在')
  if (!automation.enabled) throw new Error('自动化已停用')
  if (automation.trigger.type !== 'webhook') throw new Error('该自动化不是 webhook 触发器')
  if (typeof secret !== 'string' || secret !== automation.trigger.secret) {
    throw new Error('webhook secret 不匹配')
  }
  const context =
    payload === undefined || payload === null
      ? null
      : typeof payload === 'string'
        ? payload.slice(0, 2000)
        : JSON.stringify(payload).slice(0, 2000)
  return runAutomation(id, {
    triggeredBy: 'webhook',
    context,
    runner: options.runner,
  })
}

/** 读取某自动化的运行历史（来自 AgentRunRecord.automationId，最多 100 条）。 */
export async function listAutomationRuns(
  automationId: string,
): Promise<Awaited<ReturnType<typeof listRuns>>> {
  return listRuns(automationId)
}

async function listRuns(automationId: string) {
  const { listAgentRunRecords } = await import('./agent/runs')
  const runs = await listAgentRunRecords(null, 100)
  return runs.filter((run) => run.automationId === automationId)
}
