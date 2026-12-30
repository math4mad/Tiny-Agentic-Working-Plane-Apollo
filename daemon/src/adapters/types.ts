/** 本地 CLI 适配器统一接口。 */
export interface AdapterEvent {
  type: 'delta' | 'step_started' | 'step_finished' | 'tool_started' | 'tool_finished'
  delta?: string
  message?: string
  toolName?: string
  durationMs?: number
  exitCode?: number
  reason?: string
}

export interface AdapterUsage {
  model?: string
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

export interface AdapterInput {
  prompt: string
  cwd: string
  timeoutMs: number
  signal: AbortSignal
  emit: (event: AdapterEvent) => void
  /** 若适配器支持运行中纠偏（Steering），就绪后注册投递函数；返回是否成功写入 CLI。 */
  onSteeringReady?: (handler: (message: string) => boolean) => void
}

export interface AdapterResult {
  output: string
  usage?: AdapterUsage
}

export interface CliAdapter {
  tool: 'pi' | 'opencode'
  run(input: AdapterInput): Promise<AdapterResult>
}

export function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.trunc(value)
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) return Math.trunc(parsed)
  }
  return null
}

/** 从任意 JSON 对象中提取 usage 字段（不同 CLI 字段命名兼容）。 */
export function extractUsage(obj: unknown): AdapterUsage | undefined {
  if (typeof obj !== 'object' || obj === null) return undefined
  const record = obj as Record<string, unknown>
  let candidate: unknown = null
  if (typeof record.usage === 'object' && record.usage !== null) {
    candidate = record.usage
  } else if (typeof record.data === 'object' && record.data !== null) {
    const data = record.data as Record<string, unknown>
    if (typeof data.usage === 'object' && data.usage !== null) candidate = data.usage
  }
  if (candidate === null || typeof candidate !== 'object') return undefined
  const usage = candidate as Record<string, unknown>
  const inputTokens = numberOrNull(usage.input_tokens ?? usage.inputTokens ?? usage.prompt_tokens ?? usage.promptTokens)
  const outputTokens = numberOrNull(usage.output_tokens ?? usage.outputTokens ?? usage.completion_tokens ?? usage.completionTokens)
  const totalTokens = numberOrNull(usage.total_tokens ?? usage.totalTokens)
  if (inputTokens === null && outputTokens === null && totalTokens === null) return undefined
  const model =
    typeof record.model === 'string'
      ? record.model
      : typeof usage.model === 'string'
        ? usage.model
        : undefined
  return {
    model,
    inputTokens: inputTokens ?? undefined,
    outputTokens: outputTokens ?? undefined,
    totalTokens: totalTokens ?? undefined,
    cacheReadTokens: numberOrNull(usage.cache_read_tokens ?? usage.cacheReadTokens) ?? undefined,
    cacheWriteTokens: numberOrNull(usage.cache_write_tokens ?? usage.cacheWriteTokens) ?? undefined,
  }
}
