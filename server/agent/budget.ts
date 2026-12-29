/**
 * Expert / Agent Token 月度预算保护（Plane 吸纳 P1-3b）。
 *
 * - 复用 `usage-ledger.jsonl` 按月（UTC）聚合 tokens（totalTokens）与费用（estimatedCostUsd）；
 * - 达到 80% 发送管理员告警；达到/超过 100% 暂停新运行（抛错）并通知工作区 owner/admin；
 * - 同一目标 / 月份 / 级别通过 Inbox dedupeKey 去重，审计记录 `agent_budget.warning|exceeded`；
 * - 预算检查失败不修改历史记录；在运行时启动前调用（阻断），运行结束后的检查仅告警。
 */
import type { Expert } from '../../src/domain/expert'
import type { PublicAgent } from '../agents'
import { getAgentById } from '../agents'
import { appendAuditEvent, systemAuditActor } from '../audit'
import type { Task } from '../../src/domain/task'
import type { Project } from '../../src/domain/workspace'
import { readUsageLedger } from '../usage'
import { workspaceInfo } from '../storage'
import { notifyWorkspaceManagersSafe } from '../inbox'
import {
  evaluateBudget,
  hasAnyBudgetLimit,
  utcMonthWindow,
  type BudgetEvaluation,
  type BudgetLimits,
} from '../../src/domain/agentBudget'

export interface BudgetTarget {
  kind: 'expert' | 'agent'
  id: string
  name: string
  limits: BudgetLimits
}

export interface BudgetCheckOutcome {
  target: BudgetTarget
  monthKey: string
  evaluation: BudgetEvaluation
}

async function monthlyUsageForTarget(
  target: BudgetTarget,
  now: Date,
): Promise<{ tokens: number; costUsd: number }> {
  const { startIso, endIso } = utcMonthWindow(now)
  const records = await readUsageLedger()
  let tokens = 0
  let costUsd = 0
  for (const record of records) {
    if (record.startedAt < startIso || record.startedAt >= endIso) continue
    if (target.kind === 'expert' && record.expertId !== target.id) continue
    if (target.kind === 'agent' && record.agentId !== target.id) continue
    const total =
      record.totalTokens ??
      (record.inputTokens ?? 0) + (record.outputTokens ?? 0)
    tokens += Math.max(0, total)
    costUsd += record.estimatedCostUsd ?? 0
  }
  return { tokens, costUsd }
}

function budgetTargets(expert: Expert | null, agent: PublicAgent | null): BudgetTarget[] {
  const targets: BudgetTarget[] = []
  if (expert !== null) {
    targets.push({
      kind: 'expert',
      id: expert.id,
      name: `Expert「${expert.name}」`,
      limits: {
        monthlyTokenBudget: expert.monthlyTokenBudget ?? null,
        monthlyCostBudgetUsd: expert.monthlyCostBudgetUsd ?? null,
      },
    })
  }
  if (agent !== null) {
    targets.push({
      kind: 'agent',
      id: agent.id,
      name: `Agent Token「${agent.name}」`,
      limits: {
        monthlyTokenBudget: agent.monthlyTokenBudget ?? null,
        monthlyCostBudgetUsd: agent.monthlyCostBudgetUsd ?? null,
      },
    })
  }
  return targets
}

/** 评估指定 Expert / Agent Token 的当月预算（无上限的目标跳过）。 */
export async function evaluateAgentBudgets(input: {
  expert: Expert | null
  agent: PublicAgent | null
  now?: Date
}): Promise<BudgetCheckOutcome[]> {
  const now = input.now ?? new Date()
  const { monthKey } = utcMonthWindow(now)
  const outcomes: BudgetCheckOutcome[] = []
  for (const target of budgetTargets(input.expert, input.agent)) {
    if (!hasAnyBudgetLimit(target.limits)) continue
    const usage = await monthlyUsageForTarget(target, now)
    outcomes.push({
      target,
      monthKey,
      evaluation: evaluateBudget(target.limits, usage),
    })
  }
  return outcomes
}

async function alertBudgetOutcome(
  outcome: BudgetCheckOutcome,
  context: { taskId?: string | null; projectId?: string | null; runId?: string | null },
): Promise<void> {
  const { target, monthKey, evaluation } = outcome
  if (evaluation.level === 'ok') return
  const { workspaceId } = await workspaceInfo()
  const label = evaluation.level === 'exceeded' ? '超限' : '预警'
  const dedupeKey = `agent_budget:${target.kind}:${target.id}:${monthKey}:${evaluation.level}`
  await notifyWorkspaceManagersSafe({
    kind: 'agent_budget_alert',
    priority: 'high',
    title: `Agent 月度预算${label}：${target.name}`,
    summary: `本月已使用 ${evaluation.tokens} tokens / $${evaluation.costUsd.toFixed(4)}；${evaluation.reason ?? ''}`,
    actorKind: 'system',
    actorName: 'Budget Guard',
    taskId: context.taskId ?? null,
    runId: context.runId ?? null,
    projectId: context.projectId ?? null,
    dedupeKey,
  })
  try {
    await appendAuditEvent({
      actor: systemAuditActor('budget-guard'),
      action: `agent_budget.${evaluation.level}`,
      targetType: target.kind,
      targetId: target.id,
      workspaceId,
      detail: `month=${monthKey}; tokens=${evaluation.tokens}; costUsd=${evaluation.costUsd.toFixed(4)}; reason=${evaluation.reason ?? '-'}`,
    })
  } catch {
    // 审计失败不影响预算判断
  }
}

/**
 * 运行前预算断言：若 Expert 或 Agent Token 月度预算已超限，通知 owner/admin 并抛出错误暂停运行。
 * 同时发送 80% 预警（幂等去重）。
 */
export async function assertAgentRunBudgetAvailable(input: {
  expert: Expert | null
  agentId?: string | null
  task?: Task | null
  project?: Project | null
  runId?: string | null
  now?: Date
}): Promise<void> {
  const agent =
    input.agentId !== undefined && input.agentId !== null && input.agentId.length > 0
      ? await getAgentById(input.agentId)
      : null
  const outcomes = await evaluateAgentBudgets({
    expert: input.expert,
    agent,
    now: input.now,
  })
  for (const outcome of outcomes) {
    await alertBudgetOutcome(outcome, {
      taskId: input.task?.id ?? null,
      projectId: input.task?.projectId ?? input.project?.id ?? null,
      runId: input.runId ?? null,
    })
    if (outcome.evaluation.exceeded) {
      throw new Error(
        `预算保护：${outcome.target.name}${outcome.evaluation.reason ?? '已达到月度预算上限'}，已暂停新的运行`,
      )
    }
  }
}

/** 运行结束后检查预算状态（仅告警，不阻断；best-effort）。 */
export async function notifyAgentBudgetAlertsSafe(input: {
  expert: Expert | null
  agentId?: string | null
  task?: Task | null
  project?: Project | null
  runId?: string | null
  now?: Date
}): Promise<void> {
  try {
    const agent =
      input.agentId !== undefined && input.agentId !== null && input.agentId.length > 0
        ? await getAgentById(input.agentId)
        : null
    const outcomes = await evaluateAgentBudgets({
      expert: input.expert,
      agent,
      now: input.now,
    })
    for (const outcome of outcomes) {
      await alertBudgetOutcome(outcome, {
        taskId: input.task?.id ?? null,
        projectId: input.task?.projectId ?? input.project?.id ?? null,
        runId: input.runId ?? null,
      })
    }
  } catch {
    // 告警失败不影响运行结果
  }
}
