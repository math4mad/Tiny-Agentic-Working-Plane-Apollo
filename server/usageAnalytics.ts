/**
 * 用量账本聚合与导出（纯函数，便于单测）：
 * - 汇总 bucket：调用次数 / 成功失败取消 / 时长 / token / 定价覆盖 / 估算费用；
 * - 按维度分组（project/task/role/model/provider）并稳定排序；
 * - 按日趋势序列（UTC 日期，补齐空日）；
 * - CSV 导出（公式注入防护与标准转义）。
 */
import type { ModelUsageRecord, UsageCallStatus } from './usage'

export type UsageDimension = 'project' | 'task' | 'role' | 'model' | 'provider'

export interface UsageBucket {
  calls: number
  successCalls: number
  failedCalls: number
  cancelledCalls: number
  durationMs: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  totalTokens: number
  pricedCalls: number
  unpricedCalls: number
  noUsageCalls: number
  estimatedCostUsd: number
}

export interface UsageBreakdownRow {
  key: string
  bucket: UsageBucket
}

export interface UsageSeriesPoint {
  date: string
  bucket: UsageBucket
}

/** 空 bucket。 */
export function emptyUsageBucket(): UsageBucket {
  return {
    calls: 0,
    successCalls: 0,
    failedCalls: 0,
    cancelledCalls: 0,
    durationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    pricedCalls: 0,
    unpricedCalls: 0,
    noUsageCalls: 0,
    estimatedCostUsd: 0,
  }
}

function recordTotalTokens(record: ModelUsageRecord): number {
  if (record.totalTokens !== null) return record.totalTokens
  if (record.inputTokens !== null || record.outputTokens !== null) {
    return (record.inputTokens ?? 0) + (record.outputTokens ?? 0)
  }
  return 0
}

/** 把一条记录累加到 bucket（原地修改）。 */
export function addRecordToUsageBucket(bucket: UsageBucket, record: ModelUsageRecord): void {
  bucket.calls += 1
  if (record.status === 'success') bucket.successCalls += 1
  else if (record.status === 'failed') bucket.failedCalls += 1
  else if (record.status === 'cancelled') bucket.cancelledCalls += 1
  bucket.durationMs += Math.max(0, Math.trunc(record.durationMs || 0))
  bucket.inputTokens += record.inputTokens ?? 0
  bucket.outputTokens += record.outputTokens ?? 0
  bucket.cacheReadTokens += record.cacheReadTokens ?? 0
  bucket.cacheWriteTokens += record.cacheWriteTokens ?? 0
  bucket.reasoningTokens += record.reasoningTokens ?? 0
  bucket.totalTokens += recordTotalTokens(record)
  if (record.pricingStatus === 'priced') {
    bucket.pricedCalls += 1
    bucket.estimatedCostUsd += record.estimatedCostUsd ?? 0
  } else if (record.pricingStatus === 'unpriced') {
    bucket.unpricedCalls += 1
  } else {
    bucket.noUsageCalls += 1
  }
}

/** 汇总一组记录。 */
export function summarizeUsage(records: readonly ModelUsageRecord[]): UsageBucket {
  const bucket = emptyUsageBucket()
  for (const record of records) addRecordToUsageBucket(bucket, record)
  return bucket
}

function dimensionKey(record: ModelUsageRecord, dimension: UsageDimension): string {
  if (dimension === 'project') return record.projectId ?? ''
  if (dimension === 'task') return record.taskId ?? ''
  if (dimension === 'role') return record.role || 'unknown'
  if (dimension === 'model') return record.model || 'unknown'
  return record.provider || 'unknown'
}

/** 按维度分组汇总；按总 token 降序、估算费用降序、调用数降序、key 升序稳定排序。 */
export function breakdownUsage(
  records: readonly ModelUsageRecord[],
  dimension: UsageDimension,
): UsageBreakdownRow[] {
  const buckets = new Map<string, UsageBucket>()
  for (const record of records) {
    const key = dimensionKey(record, dimension)
    let bucket = buckets.get(key)
    if (bucket === undefined) {
      bucket = emptyUsageBucket()
      buckets.set(key, bucket)
    }
    addRecordToUsageBucket(bucket, record)
  }
  return [...buckets.entries()]
    .map(([key, bucket]) => ({ key, bucket }))
    .sort(
      (a, b) =>
        b.bucket.totalTokens - a.bucket.totalTokens ||
        b.bucket.estimatedCostUsd - a.bucket.estimatedCostUsd ||
        b.bucket.calls - a.bucket.calls ||
        a.key.localeCompare(b.key),
    )
}

function dayKeyFromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function dayKeyToUtcMs(day: string): number {
  const [year, month, date] = day.split('-').map((part) => Number.parseInt(part, 10))
  return Date.UTC(year, (month || 1) - 1, date || 1)
}

/**
 * 按 UTC 日期聚合趋势并补齐空日（含 from/to 当天）。
 * fromMs/toMs 范围由上层校验（<= 366 天）。
 */
export function buildUsageSeries(
  records: readonly ModelUsageRecord[],
  fromMs: number,
  toMs: number,
): UsageSeriesPoint[] {
  const buckets = new Map<string, UsageBucket>()
  for (const record of records) {
    const startedMs = Date.parse(record.startedAt)
    if (!Number.isFinite(startedMs) || startedMs < fromMs || startedMs > toMs) continue
    const day = dayKeyFromMs(startedMs)
    let bucket = buckets.get(day)
    if (bucket === undefined) {
      bucket = emptyUsageBucket()
      buckets.set(day, bucket)
    }
    addRecordToUsageBucket(bucket, record)
  }
  const startDay = dayKeyFromMs(fromMs)
  const endDay = dayKeyFromMs(toMs)
  const startMs = dayKeyToUtcMs(startDay)
  const endMs = dayKeyToUtcMs(endDay)
  const points: UsageSeriesPoint[] = []
  const maxPoints = 400
  for (let cursor = startMs; cursor <= endMs && points.length < maxPoints; cursor += 24 * 60 * 60 * 1000) {
    const date = dayKeyFromMs(cursor)
    points.push({ date, bucket: buckets.get(date) ?? emptyUsageBucket() })
  }
  return points
}

export interface UsageCsvLabels {
  projectName: (projectId: string) => string
  taskTitle: (taskId: string) => string
}

function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value)
  // 防电子表格公式注入：= + - @ 以及制表符/回车开头的文本加单引号前缀。
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

export const USAGE_CSV_HEADERS = [
  'id',
  'startedAt',
  'finishedAt',
  'durationMs',
  'status',
  'projectId',
  'projectName',
  'taskId',
  'taskTitle',
  'runId',
  'role',
  'actorName',
  'provider',
  'model',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
  'reasoningTokens',
  'totalTokens',
  'pricingStatus',
  'estimatedCostUsd',
  'currency',
  'pricingVersion',
  'errorSummary',
] as const

/** 把记录导出为 CSV 文本（UTF-8，无 BOM；前端下载时可自行添加 BOM）。 */
export function formatUsageCsv(
  records: readonly ModelUsageRecord[],
  labels: UsageCsvLabels,
): string {
  const lines: string[] = [USAGE_CSV_HEADERS.join(',')]
  for (const record of records) {
    const row: Array<string | number | null> = [
      record.id,
      record.startedAt,
      record.finishedAt,
      record.durationMs,
      record.status,
      record.projectId,
      record.projectId === null ? '未归属项目' : labels.projectName(record.projectId),
      record.taskId,
      record.taskId === null ? '项目对话' : labels.taskTitle(record.taskId),
      record.runId,
      record.role,
      record.actorName,
      record.provider,
      record.model,
      record.inputTokens,
      record.outputTokens,
      record.cacheReadTokens,
      record.cacheWriteTokens,
      record.reasoningTokens,
      record.totalTokens,
      record.pricingStatus,
      record.estimatedCostUsd,
      record.currency,
      record.pricingVersion,
      record.errorSummary,
    ]
    lines.push(row.map(csvCell).join(','))
  }
  return `${lines.join('\n')}\n`
}

export type { UsageCallStatus }
