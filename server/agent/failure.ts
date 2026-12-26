/**
 * Agent 运行失败分类与错误脱敏。
 *
 * - 稳定失败类别用于聚合/筛选/UI 展示；
 * - 脱敏摘要禁止写入正文、提示词与密钥（Bearer / sk-* / api_key=... / URL 凭证等）；
 * - 仅有错误信息与可选来源提示时也能工作（不依赖具体 SDK 异常类）。
 */
import { sanitizeUsageError } from '../usage'

export const AGENT_RUN_FAILURE_CATEGORIES = [
  'model_error',
  'tool_error',
  'approval_denied',
  'timeout',
  'cancelled',
  'empty_response',
  'validation_error',
  'server_restart',
  'internal_error',
  'unknown',
] as const

export type AgentRunFailureCategory = (typeof AGENT_RUN_FAILURE_CATEGORIES)[number]

export function isAgentRunFailureCategory(value: unknown): value is AgentRunFailureCategory {
  return (
    typeof value === 'string' &&
    (AGENT_RUN_FAILURE_CATEGORIES as readonly string[]).includes(value)
  )
}

export interface FailureClassificationInput {
  message?: string | null
  aborted?: boolean
  /** 可选来源提示（如 tool / approval / model / runtime）。 */
  source?: 'model' | 'tool' | 'approval' | 'runtime' | 'unknown'
  errorName?: string | null
}

const CANCELLED_PATTERN = /abort|cancel|取消|停止/i
const APPROVAL_PATTERN = /审批|approval|piGate|需要人工审批|denied/i
const TIMEOUT_PATTERN = /timeout|timed?\s*out|ETIMEDOUT|超时/i
const EMPTY_PATTERN = /未返回任何内容|empty\s*(text|response|output)|no\s+content/i
const VALIDATION_PATTERN = /缺少任务或项目|任务不存在或无权访问|项目不存在或无权访问|未知\s*Agent\s*角色|不能为空|不合法|非法|缺少|validation/i
const MODEL_PATTERN =
  /upstream\s+llm|model\s+.*(isn't|not|invalid|unavailable|error)|HTTP\s*4\d\d|HTTP\s*5\d\d|rate\s*limit|429|401|403|500|502|503|provider|API\s*key|模型调用返回错误|finishReason/i
const TOOL_PATTERN = /工具|tool\b|run_command|write_file|dispatch_cli|命令执行|command\s+failed/i

/** 归类一次 Agent 运行失败原因。 */
export function classifyAgentRunFailure(input: FailureClassificationInput): AgentRunFailureCategory {
  const message = typeof input.message === 'string' ? input.message : ''
  const name = typeof input.errorName === 'string' ? input.errorName : ''
  const source = input.source ?? 'unknown'
  if (input.aborted === true || CANCELLED_PATTERN.test(message) || /abort/i.test(name)) {
    return 'cancelled'
  }
  if (source === 'approval' || APPROVAL_PATTERN.test(message)) return 'approval_denied'
  if (TIMEOUT_PATTERN.test(message) || /timeout/i.test(name)) return 'timeout'
  if (EMPTY_PATTERN.test(message)) return 'empty_response'
  if (source === 'model' || MODEL_PATTERN.test(message)) return 'model_error'
  if (source === 'tool' || TOOL_PATTERN.test(message)) return 'tool_error'
  if (VALIDATION_PATTERN.test(message)) return 'validation_error'
  if (message.length === 0) return 'unknown'
  return 'internal_error'
}

/**
 * 脱敏 Agent 错误摘要：
 * - 额外遮盖 URL 内嵌凭证（scheme://user:pass@host）；
 * - 复用 usage 账本的通用脱敏（Bearer / sk-* / oc_sk_* / wp_agent_* / msl_* / key=value 等）；
 * - 空白折叠与长度截断（默认 300 字符）。
 */
export function sanitizeAgentError(
  message: string | null | undefined,
  maxLength = 300,
): string | null {
  if (typeof message !== 'string') return null
  const text = message.replace(/(\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g, '$1[redacted]@')
  return sanitizeUsageError(text, maxLength)
}

/** 失败是否可能值得重试（供 UI 提示；真正的重试入口仍只允许终态运行）。 */
export function isRetryableAgentFailure(category: AgentRunFailureCategory | null): boolean {
  if (category === null) return false
  return category !== 'validation_error' && category !== 'approval_denied'
}

/** 供 GraphQL 输出：把内部错误消息安全转为失败摘要。 */
export function buildAgentFailureDiagnostics(
  cause: unknown,
  input: { aborted?: boolean; source?: FailureClassificationInput['source'] } = {},
): { category: AgentRunFailureCategory; errorSummary: string | null } {
  const error = cause instanceof Error ? cause : null
  const message =
    error !== null
      ? error.message
      : typeof cause === 'string'
        ? cause
        : cause === null || cause === undefined
          ? ''
          : String(cause)
  const category = classifyAgentRunFailure({
    message,
    aborted: input.aborted,
    source: input.source,
    errorName: error?.name ?? null,
  })
  return {
    category,
    errorSummary: sanitizeAgentError(message) ?? (category === 'cancelled' ? '已取消' : '运行失败'),
  }
}
