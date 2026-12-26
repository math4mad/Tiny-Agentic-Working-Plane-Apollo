/**
 * 工作区 Agent 运行统计（增量计数，不受 agent-runs.json 200 条上限影响）。
 *
 * 存储布局：`<workspace dataDir>/agent-stats.json`。
 * 由 runs.ts 在运行结束时调用 `recordRunInStats`（与运行记录写入同一存储队列内，避免嵌套 enqueue）。
 */
import { join } from 'node:path'
import { getDataDir, readJsonOrNull, writeTextAtomic } from '../storage'
import type { AgentRunRecord } from './runs'

/** 一组运行统计计数。 */
export interface AgentStatsBucket {
  runs: number
  completed: number
  failed: number
  cancelled: number
  durationMs: number
  inputTokens: number
  outputTokens: number
}

/** agent-stats.json 文件结构。 */
export interface AgentStatsFile {
  totals: AgentStatsBucket
  byRole: Record<string, AgentStatsBucket>
  byModel: Record<string, AgentStatsBucket>
  byDay: Record<string, AgentStatsBucket>
}

/** 供 GraphQL 返回的统计条目。 */
export interface AgentStatsEntry {
  key: string
  stats: AgentStatsBucket
}

/** 工作区 Agent 运行看板数据。 */
export interface WorkspaceAgentStats {
  totals: AgentStatsBucket
  byRole: AgentStatsEntry[]
  byModel: AgentStatsEntry[]
  byDay: AgentStatsEntry[]
  periodDays: number | null
}

const STATS_FILE = 'agent-stats.json'

function statsPath(): string {
  return join(getDataDir(), STATS_FILE)
}

function emptyBucket(): AgentStatsBucket {
  return {
    runs: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    durationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
  }
}

function emptyStatsFile(): AgentStatsFile {
  return { totals: emptyBucket(), byRole: {}, byModel: {}, byDay: {} }
}

function normalizeBucket(value: unknown): AgentStatsBucket {
  const raw = value as Partial<AgentStatsBucket> | null
  const bucket = emptyBucket()
  if (raw === null || typeof raw !== 'object') return bucket
  const num = (input: unknown): number =>
    typeof input === 'number' && Number.isFinite(input) ? Math.max(0, Math.trunc(input)) : 0
  bucket.runs = num(raw.runs)
  bucket.completed = num(raw.completed)
  bucket.failed = num(raw.failed)
  bucket.cancelled = num(raw.cancelled)
  bucket.durationMs = num(raw.durationMs)
  bucket.inputTokens = num(raw.inputTokens)
  bucket.outputTokens = num(raw.outputTokens)
  return bucket
}

function normalizeBucketMap(value: unknown): Record<string, AgentStatsBucket> {
  const result: Record<string, AgentStatsBucket> = {}
  if (typeof value !== 'object' || value === null) return result
  for (const [key, bucket] of Object.entries(value as Record<string, unknown>)) {
    if (key.trim().length === 0) continue
    result[key] = normalizeBucket(bucket)
  }
  return result
}

function normalizeStatsFile(value: unknown): AgentStatsFile {
  const raw = value as Partial<AgentStatsFile> | null
  if (raw === null || typeof raw !== 'object') return emptyStatsFile()
  return {
    totals: normalizeBucket(raw.totals),
    byRole: normalizeBucketMap(raw.byRole),
    byModel: normalizeBucketMap(raw.byModel),
    byDay: normalizeBucketMap(raw.byDay),
  }
}

function addRunToBucket(bucket: AgentStatsBucket, run: AgentRunRecord): void {
  bucket.runs += 1
  if (run.status === 'completed') bucket.completed += 1
  else if (run.status === 'failed') bucket.failed += 1
  else if (run.status === 'cancelled') bucket.cancelled += 1
  bucket.durationMs += Math.max(0, Math.trunc(run.durationMs ?? 0))
  bucket.inputTokens += Math.max(0, Math.trunc(run.inputTokens ?? 0))
  bucket.outputTokens += Math.max(0, Math.trunc(run.outputTokens ?? 0))
}

/**
 * 把一次已结束的运行累加到统计文件。
 * 必须在 `storage.enqueue` 回调内调用（本函数不自行入队）。
 */
export async function recordRunInStats(run: AgentRunRecord): Promise<void> {
  const file = normalizeStatsFile(await readJsonOrNull(statsPath()))
  addRunToBucket(file.totals, run)
  const roleKey = run.role || 'unknown'
  const modelKey = run.model || 'unknown'
  const dayKey = (run.endedAt ?? run.startedAt).slice(0, 10) || 'unknown'
  file.byRole[roleKey] = file.byRole[roleKey] ?? emptyBucket()
  addRunToBucket(file.byRole[roleKey], run)
  file.byModel[modelKey] = file.byModel[modelKey] ?? emptyBucket()
  addRunToBucket(file.byModel[modelKey], run)
  file.byDay[dayKey] = file.byDay[dayKey] ?? emptyBucket()
  addRunToBucket(file.byDay[dayKey], run)
  await writeTextAtomic(statsPath(), `${JSON.stringify(file, null, 2)}\n`)
}

function toEntries(map: Record<string, AgentStatsBucket>): AgentStatsEntry[] {
  return Object.entries(map)
    .map(([key, stats]) => ({ key, stats }))
    .sort((a, b) => b.stats.runs - a.stats.runs || a.key.localeCompare(b.key))
}

/** 读取当前工作区的 Agent 运行统计；days 指定时只保留最近 N 天的 byDay 条目。 */
export async function getWorkspaceAgentStats(options: { days?: number | null } = {}): Promise<WorkspaceAgentStats> {
  const file = normalizeStatsFile(await readJsonOrNull(statsPath()))
  const rawDays = options.days
  let days: number | null = null
  if (rawDays !== undefined && rawDays !== null) {
    days = Math.min(Math.max(Math.trunc(rawDays), 1), 365)
  }
  let byDay = file.byDay
  if (days !== null) {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    byDay = Object.fromEntries(Object.entries(file.byDay).filter(([day]) => day >= cutoff))
  }
  return {
    totals: file.totals,
    byRole: toEntries(file.byRole),
    byModel: toEntries(file.byModel),
    byDay: toEntries(byDay).sort((a, b) => b.key.localeCompare(a.key)),
    periodDays: days,
  }
}
