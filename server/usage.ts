/**
 * 模型调用用量账本（Usage Ledger）与定价估算。
 *
 * 存储布局：`<workspace dataDir>/usage-ledger.jsonl`（追加式 JSONL，一行一条记录）。
 * - 只记录调用元数据（workspace/project/task/run/role/provider/model、时间、状态、token、估算费用）；
 * - 绝不记录消息正文、提示词、代码、工具输出、API Key / Token；
 * - 按工作区 dataDir 隔离，同一工作区内的写入走 storage.enqueue 串行队列；
 * - 保留策略可由环境变量配置（默认最多 5000 条 / 90 天），超出时原子重写裁剪。
 *
 * 定价表（可选）：`<dataDir>/usage-pricing.json` 或 `WORKING_PLANE_USAGE_PRICING_FILE` 指向的 JSON：
 *   {
 *     "version": "2026-12",
 *     "currency": "USD",
 *     "models": {
 *       "opencode-go/deepseek-v4.1-flash": { "inputPerMillion": 0.27, "outputPerMillion": 1.10 },
 *       "*": { "inputPerMillion": 0.5, "outputPerMillion": 1.5 }
 *     }
 *   }
 * 没有匹配定价（或未配置定价表）时：estimatedCostUsd = null，pricingStatus = "unpriced"；
 * 调用没有返回任何 token 用量时：pricingStatus = "no_usage"。
 */
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { enqueue, getDataDir, readTextOrNull, writeTextAtomic } from './storage'

export type UsageCallStatus = 'success' | 'failed' | 'cancelled'
export type UsagePricingStatus = 'priced' | 'unpriced' | 'no_usage'
export type UsageSource = 'sdk' | 'unknown'

/** 单次模型调用的用量账本记录（不含任何正文/密钥）。 */
export interface ModelUsageRecord {
  /** 账本记录格式版本。 */
  v: 1
  id: string
  workspaceId: string
  projectId: string | null
  taskId: string | null
  runId: string
  role: string
  actorName: string
  /** 若本次调用使用 Expert 配置，记录专家 id（用于 Expert 月度预算统计；旧记录为 null）。 */
  expertId?: string | null
  /** 若由 Agent Token 触发，记录 Token id（用于 Agent 月度预算统计；旧记录为 null）。 */
  agentId?: string | null
  provider: string
  model: string
  status: UsageCallStatus
  startedAt: string
  finishedAt: string
  durationMs: number
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  reasoningTokens: number | null
  totalTokens: number | null
  usageSource: UsageSource
  pricingStatus: UsagePricingStatus
  estimatedCostUsd: number | null
  currency: string | null
  pricingVersion: string | null
  errorSummary: string | null
  createdAt: string
}

/** 写入账本的入参：id / pricing / createdAt 由账本计算。 */
export type ModelUsageInput = Omit<
  ModelUsageRecord,
  'v' | 'id' | 'pricingStatus' | 'estimatedCostUsd' | 'currency' | 'pricingVersion' | 'createdAt'
>

export interface UsageModelPrice {
  inputPerMillion: number
  outputPerMillion: number
  cacheReadPerMillion?: number
  cacheWritePerMillion?: number
}

export interface UsagePricingTable {
  version: string
  currency: string
  models: Record<string, UsageModelPrice>
  configured: boolean
  source: string | null
}

export interface UsageFilter {
  /** ISO 时间起止（含边界）；与 days 同时提供时 from/to 优先。 */
  from?: string | null
  to?: string | null
  /** 最近 N 天（仅在未提供 from/to 时生效；1–365）。 */
  days?: number | null
  projectId?: string | null
  taskId?: string | null
  role?: string | null
  provider?: string | null
  model?: string | null
  status?: UsageCallStatus | null
  runId?: string | null
}

export interface NormalizedUsageFilter {
  fromMs: number
  toMs: number
  fromIso: string
  toIso: string
  projectId: string | null
  taskId: string | null
  role: string | null
  provider: string | null
  model: string | null
  status: UsageCallStatus | null
  runId: string | null
}

export interface UsageLedgerMeta {
  pricingVersion: string
  pricingConfigured: boolean
  currency: string
  retentionDays: number
  maxRecords: number
  recordCount: number
}

export const USAGE_LEDGER_FILE = 'usage-ledger.jsonl'
export const USAGE_PRICING_FILE = 'usage-pricing.json'
export const USAGE_PRICING_ENV = 'WORKING_PLANE_USAGE_PRICING_FILE'
export const DEFAULT_USAGE_MAX_RECORDS = 5000
export const DEFAULT_USAGE_RETENTION_DAYS = 90
export const MAX_USAGE_RANGE_DAYS = 366
const DAY_MS = 24 * 60 * 60 * 1000

function ledgerPath(): string {
  return join(getDataDir(), USAGE_LEDGER_FILE)
}

function pricingPath(): string {
  const fromEnv = process.env[USAGE_PRICING_ENV]?.trim() ?? ''
  return fromEnv.length > 0 ? fromEnv : join(getDataDir(), USAGE_PRICING_FILE)
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}

/** 账本保留配置（每次读取，便于测试与运维通过环境变量调整）。 */
export function getUsageLedgerConfig(): { maxRecords: number; retentionDays: number } {
  return {
    maxRecords: parsePositiveIntEnv('WORKING_PLANE_USAGE_MAX_RECORDS', DEFAULT_USAGE_MAX_RECORDS),
    retentionDays: parsePositiveIntEnv(
      'WORKING_PLANE_USAGE_RETENTION_DAYS',
      DEFAULT_USAGE_RETENTION_DAYS,
    ),
  }
}

/** 默认/未配置的定价表。 */
export function emptyUsagePricing(source: string | null = null): UsagePricingTable {
  return {
    version: 'unconfigured',
    currency: 'USD',
    models: {},
    configured: false,
    source,
  }
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/** 解析定价表 JSON；格式非法或没有可用模型时返回未配置定价表（不抛错、不泄露文件内容）。 */
export function parseUsagePricing(raw: unknown, source: string | null = null): UsagePricingTable {
  if (typeof raw !== 'object' || raw === null) return emptyUsagePricing(source)
  const root = raw as Record<string, unknown>
  const rawModels = root.models
  if (typeof rawModels !== 'object' || rawModels === null) return emptyUsagePricing(source)
  const models: Record<string, UsageModelPrice> = {}
  for (const [model, value] of Object.entries(rawModels as Record<string, unknown>)) {
    const key = model.trim()
    if (key.length === 0 || typeof value !== 'object' || value === null) continue
    const price = value as Record<string, unknown>
    if (!isNonNegativeNumber(price.inputPerMillion) || !isNonNegativeNumber(price.outputPerMillion)) {
      continue
    }
    const entry: UsageModelPrice = {
      inputPerMillion: price.inputPerMillion,
      outputPerMillion: price.outputPerMillion,
    }
    if (isNonNegativeNumber(price.cacheReadPerMillion)) {
      entry.cacheReadPerMillion = price.cacheReadPerMillion
    }
    if (isNonNegativeNumber(price.cacheWritePerMillion)) {
      entry.cacheWritePerMillion = price.cacheWritePerMillion
    }
    models[key] = entry
  }
  if (Object.keys(models).length === 0) return emptyUsagePricing(source)
  const version = typeof root.version === 'string' && root.version.trim().length > 0
    ? root.version.trim()
    : 'custom'
  const currency = typeof root.currency === 'string' && root.currency.trim().length > 0
    ? root.currency.trim().toUpperCase()
    : 'USD'
  return { version, currency, models, configured: true, source }
}

/** 读取当前工作区定价表（未设置时返回 unconfigured；解析失败静默回退为空表）。 */
export async function loadUsagePricing(): Promise<UsagePricingTable> {
  const path = pricingPath()
  const text = await readTextOrNull(path)
  if (text === null || text.trim().length === 0) return emptyUsagePricing(null)
  try {
    return parseUsagePricing(JSON.parse(text) as unknown, path)
  } catch {
    return emptyUsagePricing(path)
  }
}

export interface UsageCostEstimate {
  pricingStatus: UsagePricingStatus
  estimatedCostUsd: number | null
  currency: string | null
  pricingVersion: string | null
}

/**
 * 按 token 与定价表估算费用。
 * - 仅按 input/output token 计价；cache / reasoning token 单独入账展示，避免与 input 重复计费；
 * - 模型精确匹配优先，其次 `*` 通配定价；未匹配返回 unpriced。
 */
export function estimateUsageCost(
  pricing: UsagePricingTable,
  model: string,
  tokens: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null },
): UsageCostEstimate {
  if (tokens.inputTokens === null && tokens.outputTokens === null && tokens.totalTokens === null) {
    return {
      pricingStatus: 'no_usage',
      estimatedCostUsd: null,
      currency: null,
      pricingVersion: null,
    }
  }
  const price = pricing.models[model] ?? pricing.models['*'] ?? null
  if (price === null || !pricing.configured) {
    return {
      pricingStatus: 'unpriced',
      estimatedCostUsd: null,
      currency: null,
      pricingVersion: null,
    }
  }
  const input = Math.max(0, tokens.inputTokens ?? 0)
  const output = Math.max(0, tokens.outputTokens ?? 0)
  const cost = (input / 1_000_000) * price.inputPerMillion + (output / 1_000_000) * price.outputPerMillion
  return {
    pricingStatus: 'priced',
    estimatedCostUsd: Number.isFinite(cost) ? cost : null,
    currency: pricing.currency,
    pricingVersion: pricing.version,
  }
}

function normalizeCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : null
}

function normalizeIso(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    const ms = Date.parse(value)
    if (Number.isFinite(ms)) return new Date(ms).toISOString()
  }
  return fallback
}

/** 清理错误摘要：折叠空白、脱敏常见密钥形式、截断长度；不保存正文。 */
export function sanitizeUsageError(message: string | null | undefined, maxLength = 300): string | null {
  if (typeof message !== 'string') return null
  let text = message.replace(/\s+/g, ' ').trim()
  if (text.length === 0) return null
  text = text.replace(/(\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g, '$1[redacted]@')
  text = text.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
  text = text.replace(/\b(?:sk|oc_sk|wp_agent|msl)_[A-Za-z0-9_-]{6,}\b/g, '[redacted]')
  text = text.replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret)\s*[:=]\s*)[^\s,;]+/gi, '$1[redacted]')
  if (text.length > maxLength) text = `${text.slice(0, Math.max(0, maxLength - 1))}…`
  return text.length > 0 ? text : null
}

function normalizeStatus(value: unknown): UsageCallStatus {
  return value === 'success' || value === 'failed' || value === 'cancelled' ? value : 'failed'
}

function normalizePricingStatus(value: unknown): UsagePricingStatus {
  return value === 'priced' || value === 'unpriced' || value === 'no_usage' ? value : 'unpriced'
}

function normalizeSource(value: unknown): UsageSource {
  return value === 'sdk' ? 'sdk' : 'unknown'
}

/** 旧记录/损坏记录兼容：必要字段缺失返回 null；其余字段尽量补齐。 */
function normalizeStoredUsageRecord(raw: unknown): ModelUsageRecord | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.id !== 'string' ||
    item.id.trim().length === 0 ||
    typeof item.workspaceId !== 'string' ||
    typeof item.runId !== 'string' ||
    typeof item.role !== 'string' ||
    typeof item.provider !== 'string' ||
    typeof item.model !== 'string' ||
    typeof item.startedAt !== 'string'
  ) {
    return null
  }
  const startedMs = Date.parse(item.startedAt)
  const startedAt = Number.isFinite(startedMs) ? new Date(startedMs).toISOString() : new Date(0).toISOString()
  const finishedAt = normalizeIso(item.finishedAt, startedAt)
  const durationMs = normalizeCount(item.durationMs)
  const cost = item.estimatedCostUsd
  return {
    v: 1,
    id: item.id,
    workspaceId: item.workspaceId,
    projectId: typeof item.projectId === 'string' && item.projectId.length > 0 ? item.projectId : null,
    taskId: typeof item.taskId === 'string' && item.taskId.length > 0 ? item.taskId : null,
    runId: item.runId,
    role: item.role,
    actorName: typeof item.actorName === 'string' ? item.actorName : item.role,
    expertId: typeof item.expertId === 'string' && item.expertId.length > 0 ? item.expertId : null,
    agentId: typeof item.agentId === 'string' && item.agentId.length > 0 ? item.agentId : null,
    provider: item.provider,
    model: item.model,
    status: normalizeStatus(item.status),
    startedAt,
    finishedAt,
    durationMs: durationMs ?? Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt) || 0),
    inputTokens: normalizeCount(item.inputTokens),
    outputTokens: normalizeCount(item.outputTokens),
    cacheReadTokens: normalizeCount(item.cacheReadTokens),
    cacheWriteTokens: normalizeCount(item.cacheWriteTokens),
    reasoningTokens: normalizeCount(item.reasoningTokens),
    totalTokens: normalizeCount(item.totalTokens),
    usageSource: normalizeSource(item.usageSource),
    pricingStatus: normalizePricingStatus(item.pricingStatus),
    estimatedCostUsd: typeof cost === 'number' && Number.isFinite(cost) ? cost : null,
    currency: typeof item.currency === 'string' && item.currency.length > 0 ? item.currency : null,
    pricingVersion:
      typeof item.pricingVersion === 'string' && item.pricingVersion.length > 0
        ? item.pricingVersion
        : null,
    errorSummary: sanitizeUsageError(
      typeof item.errorSummary === 'string' ? item.errorSummary : null,
    ),
    createdAt: normalizeIso(item.createdAt, startedAt),
  }
}

function parseLedgerText(text: string): { records: ModelUsageRecord[]; invalidLines: number; nonEmptyLines: number } {
  const records: ModelUsageRecord[] = []
  let invalidLines = 0
  let nonEmptyLines = 0
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    nonEmptyLines += 1
    try {
      const record = normalizeStoredUsageRecord(JSON.parse(trimmed) as unknown)
      if (record === null) invalidLines += 1
      else records.push(record)
    } catch {
      invalidLines += 1
    }
  }
  return { records, invalidLines, nonEmptyLines }
}

/** 读取当前工作区全部账本记录（按写入顺序；损坏行跳过）。 */
export async function readUsageLedger(): Promise<ModelUsageRecord[]> {
  const text = (await readTextOrNull(ledgerPath())) ?? ''
  return parseLedgerText(text).records
}

function applyRetention(
  records: readonly ModelUsageRecord[],
  nowMs: number,
  config: { maxRecords: number; retentionDays: number },
): { records: ModelUsageRecord[]; trimmed: boolean } {
  const cutoff = nowMs - config.retentionDays * DAY_MS
  const kept = records.filter((record) => {
    const ms = Date.parse(record.startedAt)
    return Number.isFinite(ms) && ms >= cutoff
  })
  const capped = kept.length > config.maxRecords ? kept.slice(-config.maxRecords) : kept
  return { records: capped, trimmed: capped.length !== records.length }
}

/**
 * 追加一条账本记录；超限/过期时原子重写裁剪。
 * 写入串行化走 storage.enqueue，与其他工作区数据写入共享队列。
 */
export async function appendUsageRecord(record: ModelUsageRecord): Promise<ModelUsageRecord> {
  const normalized = normalizeStoredUsageRecord(record)
  if (normalized === null) throw new Error('用量账本记录不合法')
  return enqueue(async () => {
    const path = ledgerPath()
    await mkdir(dirname(path), { recursive: true })
    const existingText = (await readTextOrNull(path)) ?? ''
    const parsed = parseLedgerText(existingText)
    const config = getUsageLedgerConfig()
    const combined = [...parsed.records, normalized]
    const retained = applyRetention(combined, Date.now(), config)
    const canAppend =
      !retained.trimmed &&
      parsed.invalidLines === 0 &&
      parsed.records.length === parsed.nonEmptyLines &&
      (existingText.length === 0 || existingText.endsWith('\n'))
    if (canAppend) {
      await appendFile(path, `${JSON.stringify(normalized)}\n`, 'utf8')
    } else {
      const content =
        retained.records.length > 0
          ? `${retained.records.map((item) => JSON.stringify(item)).join('\n')}\n`
          : ''
      await writeTextAtomic(path, content)
    }
    return normalized
  })
}

/** 由入参 + 当前定价表构造记录并追加。 */
export async function recordModelUsage(input: ModelUsageInput): Promise<ModelUsageRecord> {
  const pricing = await loadUsagePricing()
  const now = new Date()
  const startedAt = normalizeIso(input.startedAt, now.toISOString())
  const finishedAt = normalizeIso(input.finishedAt, now.toISOString())
  const inputTokens = normalizeCount(input.inputTokens)
  const outputTokens = normalizeCount(input.outputTokens)
  const totalTokens =
    normalizeCount(input.totalTokens) ??
    (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null)
  const estimate = estimateUsageCost(pricing, input.model, {
    inputTokens,
    outputTokens,
    totalTokens,
  })
  const record: ModelUsageRecord = {
    v: 1,
    id: crypto.randomUUID(),
    workspaceId: input.workspaceId,
    projectId: input.projectId ?? null,
    taskId: input.taskId ?? null,
    runId: input.runId,
    role: input.role || 'unknown',
    actorName: input.actorName || input.role || 'unknown',
    expertId: typeof input.expertId === 'string' && input.expertId.length > 0 ? input.expertId : null,
    agentId: typeof input.agentId === 'string' && input.agentId.length > 0 ? input.agentId : null,
    provider: input.provider || 'unknown',
    model: input.model || 'unknown',
    status: normalizeStatus(input.status),
    startedAt,
    finishedAt,
    durationMs: normalizeCount(input.durationMs) ?? Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt) || 0),
    inputTokens,
    outputTokens,
    cacheReadTokens: normalizeCount(input.cacheReadTokens),
    cacheWriteTokens: normalizeCount(input.cacheWriteTokens),
    reasoningTokens: normalizeCount(input.reasoningTokens),
    totalTokens,
    usageSource: normalizeSource(input.usageSource),
    pricingStatus: estimate.pricingStatus,
    estimatedCostUsd: estimate.estimatedCostUsd,
    currency: estimate.currency,
    pricingVersion: estimate.pricingVersion,
    errorSummary: sanitizeUsageError(input.errorSummary ?? null),
    createdAt: now.toISOString(),
  }
  return appendUsageRecord(record)
}

function optionalTrimmed(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** 把外部筛选条件解析为确定的时间范围与过滤键。 */
export function resolveUsageFilter(
  filter?: UsageFilter | null,
  nowMs: number = Date.now(),
): NormalizedUsageFilter {
  let fromMs: number | null = null
  let toMs: number | null = null
  const rawFrom = optionalTrimmed(filter?.from)
  const rawTo = optionalTrimmed(filter?.to)
  if (rawFrom !== null) {
    const parsed = Date.parse(rawFrom)
    if (!Number.isFinite(parsed)) throw new Error('用量筛选的起始时间不合法')
    fromMs = parsed
  }
  if (rawTo !== null) {
    const parsed = Date.parse(rawTo)
    if (!Number.isFinite(parsed)) throw new Error('用量筛选的结束时间不合法')
    toMs = parsed
  }
  const rawDays = filter?.days
  if (fromMs === null && toMs === null && rawDays !== undefined && rawDays !== null) {
    const days = Math.trunc(Number(rawDays))
    if (!Number.isFinite(days) || days <= 0) throw new Error('用量筛选的天数必须为正整数')
    const clamped = Math.min(days, 365)
    toMs = nowMs
    fromMs = toMs - clamped * DAY_MS
  }
  if (toMs === null) toMs = nowMs
  if (fromMs === null) fromMs = toMs - 30 * DAY_MS
  if (fromMs > toMs) throw new Error('用量筛选的时间范围不合法：起始时间晚于结束时间')
  if (toMs - fromMs > MAX_USAGE_RANGE_DAYS * DAY_MS) {
    throw new Error(`用量筛选的时间范围不能超过 ${MAX_USAGE_RANGE_DAYS} 天`)
  }
  const status = filter?.status ?? null
  if (status !== null && status !== 'success' && status !== 'failed' && status !== 'cancelled') {
    throw new Error('用量筛选的调用状态不合法')
  }
  return {
    fromMs,
    toMs,
    fromIso: new Date(fromMs).toISOString(),
    toIso: new Date(toMs).toISOString(),
    projectId: optionalTrimmed(filter?.projectId),
    taskId: optionalTrimmed(filter?.taskId),
    role: optionalTrimmed(filter?.role),
    provider: optionalTrimmed(filter?.provider),
    model: optionalTrimmed(filter?.model),
    status,
    runId: optionalTrimmed(filter?.runId),
  }
}

export function isNormalizedUsageFilter(
  value: UsageFilter | NormalizedUsageFilter | null | undefined,
): value is NormalizedUsageFilter {
  return typeof value === 'object' && value !== null && 'fromMs' in value && 'toMs' in value
}

/** 按已解析的过滤器读取记录（按 startedAt 倒序，其次 id 倒序）。 */
export async function listUsageRecordsResolved(
  filter: NormalizedUsageFilter,
): Promise<ModelUsageRecord[]> {
  const records = await readUsageLedger()
  const filtered = records.filter((record) => {
    const startedMs = Date.parse(record.startedAt)
    if (!Number.isFinite(startedMs) || startedMs < filter.fromMs || startedMs > filter.toMs) return false
    if (filter.projectId !== null && record.projectId !== filter.projectId) return false
    if (filter.taskId !== null && record.taskId !== filter.taskId) return false
    if (filter.role !== null && record.role !== filter.role) return false
    if (filter.provider !== null && record.provider !== filter.provider) return false
    if (filter.model !== null && record.model !== filter.model) return false
    if (filter.status !== null && record.status !== filter.status) return false
    if (filter.runId !== null && record.runId !== filter.runId) return false
    return true
  })
  return filtered.sort(
    (a, b) =>
      b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id),
  )
}

/** 按筛选条件读取记录；接受原始筛选条件或已解析范围。 */
export async function listUsageRecords(
  filter?: UsageFilter | NormalizedUsageFilter | null,
): Promise<ModelUsageRecord[]> {
  const normalized = isNormalizedUsageFilter(filter)
    ? filter
    : resolveUsageFilter(filter ?? null)
  return listUsageRecordsResolved(normalized)
}

/** 账本元数据（用于 UI 说明与运维）。 */
export async function getUsageLedgerMeta(): Promise<UsageLedgerMeta> {
  const [pricing, records] = await Promise.all([loadUsagePricing(), readUsageLedger()])
  const config = getUsageLedgerConfig()
  return {
    pricingVersion: pricing.version,
    pricingConfigured: pricing.configured,
    currency: pricing.currency,
    retentionDays: config.retentionDays,
    maxRecords: config.maxRecords,
    recordCount: records.length,
  }
}
