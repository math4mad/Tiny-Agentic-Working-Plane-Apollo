/**
 * 从 Mastra / AI SDK 的 step 事件提取用量账本入参。
 *
 * 与 runtime 解耦，便于单测：
 * - 成功：每个 onStepFinish 调用生成一条 success 记录（包含输入/输出/缓存/推理 token）；
 * - 失败或取消：由 runtime 用 buildFailureUsageInput 生成一条无 token 的 failed/cancelled 记录。
 */
import { sanitizeUsageError, type ModelUsageInput, type UsageCallStatus } from '../usage'

export interface UsageCollectorContext {
  workspaceId: string
  projectId: string | null
  taskId: string | null
  runId: string
  role: string
  actorName: string
  provider: string
  model: string
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : null
}

interface StepUsageLike {
  inputTokens?: unknown
  outputTokens?: unknown
  totalTokens?: unknown
  reasoningTokens?: unknown
  cachedInputTokens?: unknown
  cacheReadTokens?: unknown
  cacheWriteTokens?: unknown
  inputTokenDetails?: { cacheRead?: unknown; cacheWrite?: unknown }
  outputTokenDetails?: { reasoning?: unknown }
}

interface StepEventLike {
  usage?: StepUsageLike | null
  response?: { timestamp?: Date | string; modelId?: string } | null
  finishReason?: unknown
}

/** provider 从 `provider/model` 前缀提取；无前缀时记 unknown。 */
export function providerFromModel(model: string): string {
  const slash = model.indexOf('/')
  if (slash <= 0) return 'unknown'
  return model.slice(0, slash).trim() || 'unknown'
}

/** 将一次成功完成的模型 step 事件转换为账本入参（不含正文/密钥）。 */
export function buildStepUsageInput(
  step: unknown,
  context: UsageCollectorContext,
  nowMs: number = Date.now(),
): ModelUsageInput {
  const event = (step ?? {}) as StepEventLike
  const usage = event.usage ?? {}
  const inputTokens = count(usage.inputTokens)
  const outputTokens = count(usage.outputTokens)
  const reportedTotal = count(usage.totalTokens)
  const totalTokens =
    reportedTotal ?? (inputTokens !== null || outputTokens !== null
      ? (inputTokens ?? 0) + (outputTokens ?? 0)
      : null)
  const reasoningTokens =
    count(usage.reasoningTokens) ?? count(usage.outputTokenDetails?.reasoning)
  const cacheReadTokens =
    count(usage.cachedInputTokens) ??
    count(usage.cacheReadTokens) ??
    count(usage.inputTokenDetails?.cacheRead)
  const cacheWriteTokens =
    count(usage.cacheWriteTokens) ?? count(usage.inputTokenDetails?.cacheWrite)
  const timestamp = event.response?.timestamp
  const parsedStart =
    timestamp instanceof Date
      ? timestamp.getTime()
      : typeof timestamp === 'string'
        ? Date.parse(timestamp)
        : Number.NaN
  const startedMs = Number.isFinite(parsedStart) ? Math.min(parsedStart, nowMs) : nowMs
  const hasUsage = inputTokens !== null || outputTokens !== null || totalTokens !== null
  // onStepFinish 在模型返回错误时也可能被调用（finishReason = 'error' 且无 usage），
  // 不能把它记为成功的模型调用。
  const failedStep = event.finishReason === 'error'
  return {
    workspaceId: context.workspaceId,
    projectId: context.projectId,
    taskId: context.taskId,
    runId: context.runId,
    role: context.role,
    actorName: context.actorName,
    provider: context.provider,
    model: context.model,
    status: failedStep ? 'failed' : 'success',
    startedAt: new Date(startedMs).toISOString(),
    finishedAt: new Date(nowMs).toISOString(),
    durationMs: Math.max(0, Math.trunc(nowMs - startedMs)),
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    totalTokens,
    usageSource: hasUsage ? 'sdk' : 'unknown',
    errorSummary: failedStep ? '模型调用返回错误（finishReason: error）' : null,
  }
}

/** 构造失败 / 取消的账本入参（通常为无 token 的失败尝试）。 */
export function buildFailureUsageInput(
  context: UsageCollectorContext,
  args: {
    status: Extract<UsageCallStatus, 'failed' | 'cancelled'>
    startedAtMs: number
    finishedAtMs?: number
    error?: string | null
  },
): ModelUsageInput {
  const finishedAtMs = args.finishedAtMs ?? Date.now()
  const startedAtMs = Math.min(args.startedAtMs, finishedAtMs)
  return {
    workspaceId: context.workspaceId,
    projectId: context.projectId,
    taskId: context.taskId,
    runId: context.runId,
    role: context.role,
    actorName: context.actorName,
    provider: context.provider,
    model: context.model,
    status: args.status,
    startedAt: new Date(startedAtMs).toISOString(),
    finishedAt: new Date(finishedAtMs).toISOString(),
    durationMs: Math.max(0, Math.trunc(finishedAtMs - startedAtMs)),
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    reasoningTokens: null,
    totalTokens: null,
    usageSource: 'unknown',
    errorSummary: sanitizeUsageError(args.error ?? null),
  }
}
