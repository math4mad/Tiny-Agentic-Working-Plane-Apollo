/**
 * Agent 运行记录（可观测 / 成本审计，按工作区落盘，跨重启保留）。
 *
 * 存储布局：`<workspace dataDir>/agent-runs.json`（最多保留最近 200 条，超出裁剪最旧记录）。
 * 与 Mastra Observability 的关系：记录里保存 runId / traceId / spanId / token / 耗时，
 * 具体 span 树由 MastraStorageExporter 写入 `<dataDir>/mastra.db`，可通过 `agentRunTrace(runId)` 查询。
 */
import { join } from 'node:path'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from '../storage'
import { recordRunInStats } from './stats'

export type AgentRunStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface AgentRunRecord {
  runId: string
  taskId: string
  workspaceId: string
  role: string
  actorName: string
  model: string
  status: AgentRunStatus
  startedAt: string
  endedAt: string | null
  durationMs: number | null
  inputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  /** Mastra Observability 的 trace / root span id（用于在 mastra.db 中查询 span 树）。 */
  traceId: string | null
  spanId: string | null
  /** 记忆键：resource = workspace:<workspaceId>；thread = workspace/task/role。 */
  resourceId: string
  threadId: string
  changedFiles: string[]
  error: string | null
  memoId: string | null
  submissionId: string | null
  reviewId: string | null
  /** 运行时生效的角色模板版本（旧记录为 null）。 */
  roleTemplateVersion?: string | null
  /** 模型来源：task_team / workspace_policy / instance_default（旧记录为 null）。 */
  modelSource?: string | null
  /** 生效策略快照（allowlist、步数、放行工具等；不含任何密钥）。 */
  policySnapshot?: Record<string, unknown> | null
}

interface RunsIndex {
  runs: AgentRunRecord[]
}

/** 最多保留的记录数（裁剪最旧记录，避免文件无限增长）。 */
export const MAX_AGENT_RUN_RECORDS = 200
const INDEX_FILE = 'agent-runs.json'

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function isRunRecord(value: unknown): value is AgentRunRecord {
  const item = value as Partial<AgentRunRecord> | null
  return (
    item !== null &&
    typeof item === 'object' &&
    typeof item.runId === 'string' &&
    typeof item.taskId === 'string' &&
    typeof item.role === 'string' &&
    typeof item.status === 'string' &&
    typeof item.startedAt === 'string'
  )
}

async function readIndex(): Promise<AgentRunRecord[]> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<RunsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.runs)) return []
  return parsed.runs.filter(isRunRecord)
}

async function writeIndex(runs: AgentRunRecord[]): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify({ runs }, null, 2)}\n`)
}

/** 记录一次运行开始（status = running）。 */
export async function startAgentRun(record: AgentRunRecord): Promise<void> {
  await enqueue(async () => {
    const runs = await readIndex()
    runs.push(record)
    const trimmed = runs.length > MAX_AGENT_RUN_RECORDS ? runs.slice(-MAX_AGENT_RUN_RECORDS) : runs
    await writeIndex(trimmed)
  })
}

/** 更新一次运行的结果字段（结束时间、耗时、token、trace、产出 id、错误等）。 */
export async function finishAgentRun(
  runId: string,
  patch: Partial<
    Pick<
      AgentRunRecord,
      | 'status'
      | 'endedAt'
      | 'durationMs'
      | 'inputTokens'
      | 'outputTokens'
      | 'totalTokens'
      | 'traceId'
      | 'spanId'
      | 'changedFiles'
      | 'error'
      | 'memoId'
      | 'submissionId'
      | 'reviewId'
    >
  >,
): Promise<void> {
  await enqueue(async () => {
    const runs = await readIndex()
    const target = runs.find((item) => item.runId === runId)
    if (target === undefined) return
    const wasRunning = target.status === 'running'
    Object.assign(target, patch)
    await writeIndex(runs)
    if (wasRunning && target.status !== 'running') {
      try {
        await recordRunInStats(target)
      } catch (cause) {
        console.warn(
          `[agent] 统计写入失败（run ${runId.slice(0, 8)}）:`,
          cause instanceof Error ? cause.message : String(cause),
        )
      }
    }
  })
}

/** 读取单条运行记录。 */
export async function getAgentRunRecord(runId: string): Promise<AgentRunRecord | null> {
  const runs = await readIndex()
  return runs.find((item) => item.runId === runId) ?? null
}

/** 列出运行记录（按开始时间倒序）；可按 taskId 过滤。 */
export async function listAgentRunRecords(
  taskId?: string | null,
  limit = 20,
): Promise<AgentRunRecord[]> {
  const runs = await readIndex()
  const filtered = taskId ? runs.filter((item) => item.taskId === taskId) : runs
  const capped = Math.min(Math.max(Math.trunc(limit), 1), 100)
  return [...filtered].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, capped)
}
