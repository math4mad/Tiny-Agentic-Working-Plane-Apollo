/**
 * Plane 吸纳 P1-3b：Expert / Agent 月度 token 与费用软上限（纯函数部分）。
 *
 * - 预算字段：monthlyTokenBudget（Int，null 表示不限）与 monthlyCostBudgetUsd（Float，null 表示不限）；
 * - 按月（UTC 月初到当前时间）从用量账本聚合；
 * - 达到 80% 产生 warning；达到或超过 100% 视为 exceeded（暂停新运行并通知 owner/admin）；
 * - 仅作为软上限保护，不修改历史用量记录。
 */
export const AGENT_BUDGET_WARNING_RATIO = 0.8
export const AGENT_BUDGET_MAX_TOKENS = 1_000_000_000_000
export const AGENT_BUDGET_MAX_COST_USD = 1_000_000_000

export interface BudgetLimits {
  monthlyTokenBudget: number | null
  monthlyCostBudgetUsd: number | null
}

export interface BudgetUsage {
  tokens: number
  costUsd: number
}

export type BudgetLevel = 'ok' | 'warning' | 'exceeded'

export interface BudgetEvaluation {
  level: BudgetLevel
  exceeded: boolean
  warning: boolean
  tokens: number
  costUsd: number
  tokenRatio: number | null
  costRatio: number | null
  reason: string | null
}

/** 校验并归一化月度 token 预算；非法输入抛错。 */
export function validateMonthlyTokenBudget(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    throw new Error('月度 token 预算必须为非负数字')
  }
  const value = Math.trunc(raw)
  if (value > AGENT_BUDGET_MAX_TOKENS) {
    throw new Error(`月度 token 预算不能超过 ${AGENT_BUDGET_MAX_TOKENS}`)
  }
  return value
}

/** 校验并归一化月度费用预算（USD）；非法输入抛错。 */
export function validateMonthlyCostBudget(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    throw new Error('月度费用预算必须为非负数字')
  }
  if (raw > AGENT_BUDGET_MAX_COST_USD) {
    throw new Error(`月度费用预算不能超过 ${AGENT_BUDGET_MAX_COST_USD}`)
  }
  return raw
}

/** UTC 月份标识（YYYY-MM）与起止 ISO。 */
export function utcMonthWindow(now: Date = new Date()): {
  monthKey: string
  startIso: string
  endIso: string
} {
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth()
  const start = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0))
  const next = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0))
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`
  return { monthKey, startIso: start.toISOString(), endIso: next.toISOString() }
}

function ratioOf(used: number, limit: number | null): number | null {
  if (limit === null || limit <= 0) return null
  return used / limit
}

/** 评估当前用量是否触发 warning / exceeded（纯函数）。 */
export function evaluateBudget(limits: BudgetLimits, usage: BudgetUsage): BudgetEvaluation {
  const tokenRatio = ratioOf(usage.tokens, limits.monthlyTokenBudget)
  const costRatio = ratioOf(usage.costUsd, limits.monthlyCostBudgetUsd)
  const ratios = [tokenRatio, costRatio].filter((value): value is number => value !== null)
  if (ratios.length === 0) {
    return {
      level: 'ok',
      exceeded: false,
      warning: false,
      tokens: usage.tokens,
      costUsd: usage.costUsd,
      tokenRatio,
      costRatio,
      reason: null,
    }
  }
  const maxRatio = Math.max(...ratios)
  if (maxRatio >= 1) {
    const exceededTokens = tokenRatio !== null && tokenRatio >= 1
    const reason = exceededTokens
      ? `已达到月度 token 预算上限（${usage.tokens} / ${limits.monthlyTokenBudget} tokens）`
      : `已达到月度费用预算上限（$${usage.costUsd.toFixed(4)} / $${limits.monthlyCostBudgetUsd}）`
    return {
      level: 'exceeded',
      exceeded: true,
      warning: true,
      tokens: usage.tokens,
      costUsd: usage.costUsd,
      tokenRatio,
      costRatio,
      reason,
    }
  }
  if (maxRatio >= AGENT_BUDGET_WARNING_RATIO) {
    return {
      level: 'warning',
      exceeded: false,
      warning: true,
      tokens: usage.tokens,
      costUsd: usage.costUsd,
      tokenRatio,
      costRatio,
      reason: `月度预算已使用 ${Math.round(maxRatio * 100)}%`,
    }
  }
  return {
    level: 'ok',
    exceeded: false,
    warning: false,
    tokens: usage.tokens,
    costUsd: usage.costUsd,
    tokenRatio,
    costRatio,
    reason: null,
  }
}

export function hasAnyBudgetLimit(limits: BudgetLimits): boolean {
  return limits.monthlyTokenBudget !== null || limits.monthlyCostBudgetUsd !== null
}
