/**
 * Agent 运行生命周期状态机（统一状态语义 + 迁移校验）。
 *
 * 状态：
 *   queued → running → waiting_approval / waiting_input → running → completed / failed / cancelled
 * 终态：completed / failed / cancelled，进入后不可再迁移。
 *
 * `stalled` 不是独立状态：由运行中状态的派生诊断（stalled 标志/最近活动时间）表达，
 * 避免同一事实出现两套真相。旧 AgentRunStatus（running/completed/failed/cancelled）
 * 保留用于 GraphQL/MCP 向后兼容，由迁移函数同步维护。
 */

export const AGENT_LIFECYCLE_STATES = [
  'queued',
  'running',
  'waiting_approval',
  'waiting_input',
  'completed',
  'failed',
  'cancelled',
] as const

export type AgentLifecycleState = (typeof AGENT_LIFECYCLE_STATES)[number]

export const AGENT_TERMINAL_LIFECYCLE_STATES: readonly AgentLifecycleState[] = [
  'completed',
  'failed',
  'cancelled',
]

export type AgentTransitionActor = 'system' | 'agent' | 'user'

export interface AgentRunTransition {
  from: AgentLifecycleState | null
  to: AgentLifecycleState
  /** ISO 时间（UTC）。 */
  at: string
  /** 机器可读原因码（如 started / completed / model_error / server_restart）。 */
  reason: string
  actor: AgentTransitionActor
  detail?: string | null
}

/** 合法迁移白名单。 */
export const AGENT_LIFECYCLE_TRANSITIONS: Record<
  AgentLifecycleState,
  readonly AgentLifecycleState[]
> = {
  queued: ['running', 'failed', 'cancelled'],
  running: ['waiting_approval', 'waiting_input', 'completed', 'failed', 'cancelled'],
  waiting_approval: ['running', 'failed', 'cancelled'],
  waiting_input: ['running', 'failed', 'cancelled'],
  completed: [],
  failed: [],
  cancelled: [],
}

export function isAgentLifecycleState(value: unknown): value is AgentLifecycleState {
  return (
    typeof value === 'string' &&
    (AGENT_LIFECYCLE_STATES as readonly string[]).includes(value)
  )
}

export function isTerminalAgentLifecycleState(state: AgentLifecycleState): boolean {
  return (AGENT_TERMINAL_LIFECYCLE_STATES as readonly string[]).includes(state)
}

/** 判断状态迁移是否合法；相同源/目标视为 no-op（由调用方单独处理）。 */
export function isValidAgentLifecycleTransition(
  from: AgentLifecycleState,
  to: AgentLifecycleState,
): boolean {
  if (from === to) return true
  return AGENT_LIFECYCLE_TRANSITIONS[from].includes(to)
}

/** 非法迁移抛出可读错误（含 from / to）。 */
export function assertValidAgentLifecycleTransition(
  from: AgentLifecycleState,
  to: AgentLifecycleState,
): void {
  if (!isValidAgentLifecycleTransition(from, to)) {
    throw new Error(`非法的 Agent 生命周期迁移：${from} → ${to}`)
  }
}

/** 旧记录/旧 AgentRunStatus 到生命周期状态的兼容映射。 */
export function lifecycleStateFromLegacyStatus(status: string): AgentLifecycleState {
  if (status === 'queued') return 'queued'
  if (status === 'waiting_approval') return 'waiting_approval'
  if (status === 'waiting_input') return 'waiting_input'
  if (status === 'completed') return 'completed'
  if (status === 'failed') return 'failed'
  if (status === 'cancelled') return 'cancelled'
  return 'running'
}

/**
 * 生命周期状态 → 兼容旧 GraphQL AgentRunStatus。
 * 非终态（queued / waiting_*）在旧字段中统一映射为 running，精确状态由 lifecycleState 暴露。
 */
export function legacyStatusFromLifecycleState(
  state: AgentLifecycleState,
): 'running' | 'completed' | 'failed' | 'cancelled' {
  if (state === 'completed') return 'completed'
  if (state === 'failed') return 'failed'
  if (state === 'cancelled') return 'cancelled'
  return 'running'
}

/** 构造一条迁移记录。 */
export function createAgentRunTransition(
  from: AgentLifecycleState | null,
  to: AgentLifecycleState,
  at: string,
  reason: string,
  options: { actor?: AgentTransitionActor; detail?: string | null } = {},
): AgentRunTransition {
  return {
    from,
    to,
    at,
    reason,
    actor: options.actor ?? 'system',
    detail: options.detail ?? null,
  }
}

/** 归一化迁移记录（用于读取旧文件）。 */
export function normalizeAgentRunTransition(raw: unknown): AgentRunTransition | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (!isAgentLifecycleState(item.to) || typeof item.at !== 'string') return null
  const rawFrom = item.from
  const from = rawFrom === null || rawFrom === undefined
    ? null
    : isAgentLifecycleState(rawFrom)
      ? rawFrom
      : null
  const actor =
    item.actor === 'agent' || item.actor === 'user' || item.actor === 'system'
      ? item.actor
      : 'system'
  return {
    from,
    to: item.to,
    at: item.at,
    reason: typeof item.reason === 'string' && item.reason.length > 0 ? item.reason : 'unknown',
    actor,
    detail: typeof item.detail === 'string' ? item.detail : null,
  }
}
