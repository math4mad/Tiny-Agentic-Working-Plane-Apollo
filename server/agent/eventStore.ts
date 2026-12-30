/**
 * Agent 运行事件持久化（用于断线重连补齐与 Trace/诊断回放）。
 *
 * 存储布局：`<workspace dataDir>/agent-run-events.json`
 *   { "version": 1, "events": [DurableAgentRunEvent...], "prunedBefore": { "<runId>": seq } }
 *
 * - 仅持久化非 delta 事件（状态迁移 / 生命周期 / step / tool / approval / 错误等），
 *   delta 文本仍实时广播但不落盘、不重放，避免大文本膨胀与重连风暴；
 * - 事件按 run 内 seq 单调递增；裁剪时记录 prunedBefore[runId] = 已裁剪的最大 seq，
 *   重连 afterSeq < prunedBefore 时返回 resyncRequired=true（要求客户端拉取快照而非静默漏事件）；
 * - 保留策略：默认最多 2000 条 / 30 天，可由环境变量
 *   WORKING_PLANE_AGENT_RUN_EVENT_MAX_RECORDS / WORKING_PLANE_AGENT_RUN_EVENT_RETENTION_DAYS 配置；
 * - 所有写入经 storage.enqueue 串行化并原子写，按工作区 dataDir 隔离。
 */
import { join } from 'node:path'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from '../storage'
import {
  normalizeAgentActivityType,
  sanitizeActivityMessage,
  type AgentActivityType,
} from '../../src/domain/agentActivity'

export interface DurableAgentRunEvent {
  seq: number
  runId: string
  taskId: string
  workspaceId: string
  type: string
  activityType?: AgentActivityType
  message?: string | null
  role: string
  model: string
  at: string
  delta: null
  error: string | null
  inputTokens: number | null
  outputTokens: number | null
  durationMs: number | null
  exitCode?: number | null
  contentHash?: string | null
  stepIndex: number | null
  toolName: string | null
  lifecycleState: string | null
  reason: string | null
  resyncRequired: boolean
  durable: true
}

export interface AgentRunEventStoreFile {
  version: 1
  events: DurableAgentRunEvent[]
  prunedBefore: Record<string, number>
}

export interface RunEventReplay {
  runId: string
  events: DurableAgentRunEvent[]
  resyncRequired: boolean
  prunedBefore: number
  lastSeq: number
}

export const AGENT_RUN_EVENT_FILE = 'agent-run-events.json'
export const DEFAULT_EVENT_MAX_RECORDS = 2000
export const DEFAULT_EVENT_RETENTION_DAYS = 30

function eventStorePath(): string {
  return join(getDataDir(), AGENT_RUN_EVENT_FILE)
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}

export function getAgentRunEventRetentionConfig(): {
  maxRecords: number
  retentionDays: number
} {
  return {
    maxRecords: parsePositiveIntEnv(
      'WORKING_PLANE_AGENT_RUN_EVENT_MAX_RECORDS',
      DEFAULT_EVENT_MAX_RECORDS,
    ),
    retentionDays: parsePositiveIntEnv(
      'WORKING_PLANE_AGENT_RUN_EVENT_RETENTION_DAYS',
      DEFAULT_EVENT_RETENTION_DAYS,
    ),
  }
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null
}

function strOrNull(value: unknown, allowEmpty = false): string | null {
  if (typeof value !== 'string') return null
  if (!allowEmpty && value.length === 0) return null
  return value
}

function normalizeDurableEvent(raw: unknown): DurableAgentRunEvent | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.seq !== 'number' ||
    !Number.isFinite(item.seq) ||
    typeof item.runId !== 'string' ||
    typeof item.taskId !== 'string' ||
    typeof item.workspaceId !== 'string' ||
    typeof item.type !== 'string' ||
    typeof item.at !== 'string'
  ) {
    return null
  }
  return {
    seq: Math.max(1, Math.trunc(item.seq)),
    runId: item.runId,
    taskId: item.taskId,
    workspaceId: item.workspaceId,
    type: item.type,
    activityType: normalizeAgentActivityType(item.activityType, item.type),
    message: sanitizeActivityMessage(item.message),
    role: typeof item.role === 'string' ? item.role : '',
    model: typeof item.model === 'string' ? item.model : '',
    at: item.at,
    delta: null,
    error: strOrNull(item.error),
    inputTokens: numOrNull(item.inputTokens),
    outputTokens: numOrNull(item.outputTokens),
    durationMs: numOrNull(item.durationMs),
    exitCode:
      typeof item.exitCode === 'number' && Number.isFinite(item.exitCode)
        ? Math.trunc(item.exitCode)
        : null,
    contentHash: typeof item.contentHash === 'string' && item.contentHash.length > 0 ? item.contentHash : null,
    stepIndex: numOrNull(item.stepIndex),
    toolName: strOrNull(item.toolName),
    lifecycleState: strOrNull(item.lifecycleState),
    reason: strOrNull(item.reason),
    resyncRequired: false,
    durable: true,
  }
}

export function normalizeAgentRunEventStore(raw: unknown): AgentRunEventStoreFile {
  if (typeof raw !== 'object' || raw === null) {
    return { version: 1, events: [], prunedBefore: {} }
  }
  const record = raw as Record<string, unknown>
  const events: DurableAgentRunEvent[] = []
  if (Array.isArray(record.events)) {
    for (const item of record.events) {
      const normalized = normalizeDurableEvent(item)
      if (normalized !== null) events.push(normalized)
    }
  }
  const prunedBefore: Record<string, number> = {}
  if (typeof record.prunedBefore === 'object' && record.prunedBefore !== null) {
    for (const [runId, value] of Object.entries(record.prunedBefore as Record<string, unknown>)) {
      if (runId.length === 0) continue
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        prunedBefore[runId] = Math.trunc(value)
      }
    }
  }
  return { version: 1, events, prunedBefore }
}

async function readStore(): Promise<AgentRunEventStoreFile> {
  return normalizeAgentRunEventStore(await readJsonOrNull(eventStorePath()))
}

async function writeStore(store: AgentRunEventStoreFile): Promise<void> {
  await writeTextAtomic(eventStorePath(), `${JSON.stringify(store, null, 2)}\n`)
}

function pruneStore(
  store: AgentRunEventStoreFile,
  nowMs: number,
): AgentRunEventStoreFile {
  const config = getAgentRunEventRetentionConfig()
  const cutoff = nowMs - config.retentionDays * 24 * 60 * 60 * 1000
  const retained: DurableAgentRunEvent[] = []
  const prunedBefore: Record<string, number> = { ...store.prunedBefore }
  const markPruned = (event: DurableAgentRunEvent): void => {
    prunedBefore[event.runId] = Math.max(prunedBefore[event.runId] ?? 0, event.seq)
  }
  for (const event of store.events) {
    const at = Date.parse(event.at)
    if (!Number.isFinite(at) || at < cutoff) {
      markPruned(event)
      continue
    }
    retained.push(event)
  }
  let finalEvents = retained
  if (retained.length > config.maxRecords) {
    const dropped = retained.slice(0, retained.length - config.maxRecords)
    for (const event of dropped) markPruned(event)
    finalEvents = retained.slice(retained.length - config.maxRecords)
  }
  return { version: 1, events: finalEvents, prunedBefore }
}

/** 追加一条持久化事件（仅非 delta；seq 由调用方分配）。 */
export async function appendDurableAgentRunEvent(
  event: DurableAgentRunEvent,
): Promise<void> {
  await enqueue(async () => {
    const store = await readStore()
    store.events.push({ ...event, delta: null, durable: true, resyncRequired: false })
    const pruned = pruneStore(store, Date.now())
    await writeStore(pruned)
  })
}

/** 读取某次运行在 afterSeq 之后的持久化事件与 resync 标记。 */
export async function listDurableRunEvents(
  runId: string,
  afterSeq = 0,
): Promise<RunEventReplay> {
  const store = await readStore()
  const prunedBefore = store.prunedBefore[runId] ?? 0
  const allForRun = store.events
    .filter((event) => event.runId === runId)
    .sort((a, b) => a.seq - b.seq)
  const maxRetainedSeq = allForRun.reduce((max, event) => Math.max(max, event.seq), 0)
  const lastSeq = Math.max(prunedBefore, maxRetainedSeq)
  const threshold = Math.max(0, Math.trunc(afterSeq))
  const events = allForRun.filter((event) => event.seq > threshold)
  return {
    runId,
    events,
    resyncRequired: prunedBefore > threshold,
    prunedBefore,
    lastSeq,
  }
}

/** 某次运行最后一条持久化事件的 seq（含已裁剪的 seq 下界）。 */
export async function getLastDurableEventSeq(runId: string): Promise<number> {
  const store = await readStore()
  const prunedBefore = store.prunedBefore[runId] ?? 0
  let max = prunedBefore
  for (const event of store.events) {
    if (event.runId === runId && event.seq > max) max = event.seq
  }
  return max
}
