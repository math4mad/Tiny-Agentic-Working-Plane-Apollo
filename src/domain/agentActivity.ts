/**
 * Plane 吸纳 P1-3b：Agent 活动流语义。
 *
 * 将底层运行事件（type）归类为面向时间线 / 侧边栏展示的 activityType：
 * - thought：规划 / 步骤思考；
 * - action：工具调用 / 状态操作；
 * - response：流式文本 / 完成输出 / 恢复回复；
 * - elicitation：请求审批 / 等待输入（Needs Input）；
 * - error：失败 / 取消。
 */
export const AGENT_ACTIVITY_TYPES = [
  'thought',
  'action',
  'response',
  'elicitation',
  'error',
] as const
export type AgentActivityType = (typeof AGENT_ACTIVITY_TYPES)[number]

export type AgentActivityEventType =
  | 'started'
  | 'delta'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'state_changed'
  | 'step_started'
  | 'step_finished'
  | 'tool_started'
  | 'tool_finished'
  | 'approval_requested'
  | 'approval_resolved'
  | 'waiting_input'
  | 'waiting_resumed'
  | 'role_changed'
  | 'resync'

export function isValidAgentActivityType(value: unknown): value is AgentActivityType {
  return (
    typeof value === 'string' &&
    (AGENT_ACTIVITY_TYPES as readonly string[]).includes(value)
  )
}

/** 根据运行事件类型推导默认 activityType。 */
export function defaultActivityTypeForEvent(type: AgentActivityEventType | string): AgentActivityType {
  switch (type) {
    case 'started':
    case 'step_started':
    case 'step_finished':
    case 'role_changed':
      return 'thought'
    case 'tool_started':
    case 'tool_finished':
    case 'approval_resolved':
    case 'state_changed':
    case 'resync':
      return 'action'
    case 'approval_requested':
    case 'waiting_input':
      return 'elicitation'
    case 'delta':
    case 'completed':
    case 'waiting_resumed':
      return 'response'
    case 'failed':
    case 'cancelled':
      return 'error'
    default:
      return 'action'
  }
}

/** 归一化 activityType：优先使用显式值，否则按事件类型推导。 */
export function normalizeAgentActivityType(
  value: unknown,
  eventType: AgentActivityEventType | string,
): AgentActivityType {
  return isValidAgentActivityType(value) ? value : defaultActivityTypeForEvent(eventType)
}

/** 活动流事件需要保存的短消息（提示 / 回复 / 结果摘要）；限制长度避免事件膨胀。 */
export const AGENT_ACTIVITY_MESSAGE_MAX = 2000

export function sanitizeActivityMessage(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  return trimmed.length > AGENT_ACTIVITY_MESSAGE_MAX
    ? `${trimmed.slice(0, AGENT_ACTIVITY_MESSAGE_MAX - 1)}…`
    : trimmed
}
