/**
 * Agent 运行记录（可观测 / 成本审计 / 生命周期，按工作区落盘，跨重启保留）。
 *
 * 存储布局：`<workspace dataDir>/agent-runs.json`
 * - 旧记录（无 lifecycleState/transitions/failureCategory 等字段）读取时自动归一化兼容；
 * - 每条记录保存统一生命周期状态（queued / running / waiting_approval / waiting_input / completed / failed / cancelled）、
 *   状态迁移历史 transitions[] 与失败分类/脱敏摘要；
 * - 保留策略：默认最多 200 条、终态记录保留 90 天（环境变量
 *   WORKING_PLANE_AGENT_RUN_MAX_RECORDS / WORKING_PLANE_AGENT_RUN_RETENTION_DAYS）；
 *   裁剪只删除最旧终态记录，不删除进行中的运行；
 * - 运行结束/状态迁移后通过 events.ts 发布 state_changed 事件（非 delta 事件持久化回放）。
 */
import { join } from 'node:path'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from '../storage'
import { emitAgentRunEvent } from './events'
import { sanitizeAgentError, isAgentRunFailureCategory, type AgentRunFailureCategory } from './failure'
import {
  assertValidAgentLifecycleTransition,
  createAgentRunTransition,
  isTerminalAgentLifecycleState,
  legacyStatusFromLifecycleState,
  lifecycleStateFromLegacyStatus,
  normalizeAgentRunTransition,
  type AgentLifecycleState,
  type AgentRunTransition,
  type AgentTransitionActor,
} from './lifecycle'
import { recordRunInStats } from './stats'
import { notifyAgentRunLifecycleSafe } from '../inbox'

export type AgentRunStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface AgentRunSteeringMessage {
  id: string
  message: string
  createdAt: string
  createdByKind: string
  createdByName: string
  deliveredAt: string | null
}

export interface AgentRunRecord {
  runId: string
  taskId: string
  projectId: string | null
  workspaceId: string
  role: string
  actorName: string
  model: string
  /** 兼容旧 GraphQL AgentRunStatus；非终态（queued/waiting_*）映射为 running。 */
  status: AgentRunStatus
  /** 统一生命周期状态（新字段）。 */
  lifecycleState: AgentLifecycleState
  /** 状态迁移历史（按时间追加）。 */
  transitions: AgentRunTransition[]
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
  /** 脱敏后的错误信息（旧 error 字段，保持兼容）。 */
  error: string | null
  /** 失败分类（成功/进行中为 null）。 */
  failureCategory: AgentRunFailureCategory | null
  /** 脱敏后的短错误摘要（诊断用）。 */
  errorSummary: string | null
  memoId: string | null
  submissionId: string | null
  reviewId: string | null
  /** 若本运行由重试创建，指向原 runId；否则 null。 */
  previousRunId: string | null
  /** 若本次运行使用专家配置，记录专家 id 与名称（旧记录为 null）。 */
  expertId?: string | null
  expertName?: string | null
  /** 服务重启后被标记为孤儿运行的时间；否则 null。 */
  orphanedAt: string | null
  /** 运行时生效的角色模板版本（旧记录为 null）。 */
  roleTemplateVersion?: string | null
  /** 模型来源：task_team / workspace_policy / instance_default（旧记录为 null）。 */
  modelSource?: string | null
  /** 生效策略快照（allowlist、步数、放行工具等；不含任何密钥）。 */
  policySnapshot?: Record<string, unknown> | null
  /** 若本次运行由 Automation 触发，记录 automation id；否则 null。 */
  automationId?: string | null
  /** 运行时生效的 Agent guidance 来源：workspace / project / none。 */
  guidanceSource?: string | null
  /** 运行时生效的 Agent guidance 版本号；无 guidance 为 null。 */
  guidanceVersion?: number | null
  /** 本次运行加载的外部 MCP connector id 列表。 */
  mcpConnectorIds?: string[] | null
  /** 本次运行注入的 Skill id 列表（按注入顺序；不保存 instructions 全文）。 */
  skillIds?: string[] | null
  /** 本次运行注入的 Skill 版本引用（id / name / version）。 */
  skillVersions?: Array<{ skillId: string; name: string; version: number }> | null
  /** 执行方式：server（服务端 Mastra Runtime，缺省）或 local（本地 CLI daemon）。 */
  executionMode?: 'server' | 'local'
  /** 本地 Runtime 元信息（仅 executionMode=local）。 */
  runtimeId?: string | null
  runtimeName?: string | null
  cliTool?: string | null
  baseBranch?: string | null
  worktreeBranch?: string | null
  commitHash?: string | null
  pushed?: boolean | null
  cliVersion?: string | null
  worktreePath?: string | null
  /** 本地运行租约（仅 executionMode=local）。 */
  leaseId?: string | null
  leaseExpiresAt?: string | null
  heartbeatAt?: string | null
  cancelRequestedAt?: string | null
  /** 本地执行的内部输入（不暴露到 GraphQL）。 */
  prompt?: string | null
  repoUrl?: string | null
  localPath?: string | null
  timeoutMs?: number | null
  /** 运行中纠偏指令（本地运行；daemon 轮询后标记 deliveredAt）。 */
  steeringMessages?: AgentRunSteeringMessage[] | null
}

interface RunsIndex {
  runs: AgentRunRecord[]
}

/** 旧常量：默认最多保留的终态记录数（兼容旧引用）。 */
export const MAX_AGENT_RUN_RECORDS = 200
const INDEX_FILE = 'agent-runs.json'

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}

/** 运行记录保留配置（每次读取，便于测试与运维调整）。 */
export function getAgentRunRetentionConfig(): { maxRecords: number; retentionDays: number } {
  return {
    maxRecords: parsePositiveIntEnv('WORKING_PLANE_AGENT_RUN_MAX_RECORDS', MAX_AGENT_RUN_RECORDS),
    retentionDays: parsePositiveIntEnv('WORKING_PLANE_AGENT_RUN_RETENTION_DAYS', 90),
  }
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : null
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function isoOrFallback(value: unknown, fallback: string): string {
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return value
  return fallback
}

function computeDurationMs(startedAt: string, endedAt: string | null): number | null {
  if (endedAt === null) return null
  const a = Date.parse(startedAt)
  const b = Date.parse(endedAt)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return Math.max(0, Math.trunc(b - a))
}

/** 归一化任意来源（旧文件 / 损坏字段）为完整运行记录；缺少关键标识返回 null。 */
export function normalizeAgentRunRecord(raw: unknown): AgentRunRecord | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.runId !== 'string' ||
    item.runId.length === 0 ||
    typeof item.taskId !== 'string' ||
    typeof item.role !== 'string' ||
    typeof item.startedAt !== 'string'
  ) {
    return null
  }
  const rawLifecycle =
    typeof item.lifecycleState === 'string'
      ? item.lifecycleState
      : typeof item.status === 'string'
        ? item.status
        : 'running'
  const lifecycleState = lifecycleStateFromLegacyStatus(rawLifecycle)
  const status = legacyStatusFromLifecycleState(lifecycleState)
  const startedAt = isoOrFallback(item.startedAt, new Date(0).toISOString())
  const parsedTransitions = Array.isArray(item.transitions)
    ? item.transitions
        .map((value) => normalizeAgentRunTransition(value))
        .filter((value): value is AgentRunTransition => value !== null)
    : []
  const transitions: AgentRunTransition[] =
    parsedTransitions.length > 0
      ? parsedTransitions
      : [
          createAgentRunTransition(null, lifecycleState, startedAt, 'legacy_record', {
            actor: 'system',
          }),
        ]
  const endedAt = typeof item.endedAt === 'string' ? item.endedAt : null
  const rawError = typeof item.error === 'string' ? item.error : null
  const rawErrorSummary = typeof item.errorSummary === 'string' ? item.errorSummary : null
  const errorSummary = sanitizeAgentError(rawErrorSummary ?? rawError)
  const rawFailureCategory = item.failureCategory
  return {
    runId: item.runId,
    taskId: item.taskId,
    projectId: strOrNull(item.projectId),
    workspaceId: typeof item.workspaceId === 'string' ? item.workspaceId : '',
    role: item.role,
    actorName: typeof item.actorName === 'string' ? item.actorName : item.role,
    model: typeof item.model === 'string' ? item.model : 'unknown',
    status,
    lifecycleState,
    transitions,
    startedAt,
    endedAt,
    durationMs:
      numOrNull(item.durationMs) ?? (endedAt !== null ? computeDurationMs(startedAt, endedAt) : null),
    inputTokens: numOrNull(item.inputTokens),
    outputTokens: numOrNull(item.outputTokens),
    totalTokens: numOrNull(item.totalTokens),
    traceId: strOrNull(item.traceId),
    spanId: strOrNull(item.spanId),
    resourceId: typeof item.resourceId === 'string' ? item.resourceId : '',
    threadId: typeof item.threadId === 'string' ? item.threadId : '',
    changedFiles: stringArray(item.changedFiles),
    error: sanitizeAgentError(rawError),
    failureCategory: isAgentRunFailureCategory(rawFailureCategory) ? rawFailureCategory : null,
    errorSummary,
    memoId: strOrNull(item.memoId),
    submissionId: strOrNull(item.submissionId),
    reviewId: strOrNull(item.reviewId),
    previousRunId: strOrNull(item.previousRunId),
    expertId: strOrNull(item.expertId),
    expertName: strOrNull(item.expertName),
    orphanedAt: strOrNull(item.orphanedAt),
    roleTemplateVersion: strOrNull(item.roleTemplateVersion),
    modelSource: strOrNull(item.modelSource),
    policySnapshot:
      typeof item.policySnapshot === 'object' && item.policySnapshot !== null
        ? (item.policySnapshot as Record<string, unknown>)
        : null,
    automationId: strOrNull(item.automationId),
    guidanceSource: strOrNull(item.guidanceSource),
    guidanceVersion: numOrNull(item.guidanceVersion),
    executionMode: item.executionMode === 'local' ? 'local' : 'server',
    runtimeId: strOrNull(item.runtimeId),
    runtimeName: strOrNull(item.runtimeName),
    cliTool: strOrNull(item.cliTool),
    baseBranch: strOrNull(item.baseBranch),
    worktreeBranch: strOrNull(item.worktreeBranch),
    commitHash: strOrNull(item.commitHash),
    pushed: typeof item.pushed === 'boolean' ? item.pushed : null,
    cliVersion: strOrNull(item.cliVersion),
    worktreePath: strOrNull(item.worktreePath),
    leaseId: strOrNull(item.leaseId),
    leaseExpiresAt: strOrNull(item.leaseExpiresAt),
    heartbeatAt: strOrNull(item.heartbeatAt),
    cancelRequestedAt: strOrNull(item.cancelRequestedAt),
    prompt: strOrNull(item.prompt),
    repoUrl: strOrNull(item.repoUrl),
    localPath: strOrNull(item.localPath),
    timeoutMs: numOrNull(item.timeoutMs),
    steeringMessages: Array.isArray(item.steeringMessages)
      ? item.steeringMessages
          .filter(
            (value): value is Record<string, unknown> =>
              typeof value === 'object' &&
              value !== null &&
              typeof (value as Record<string, unknown>).id === 'string' &&
              typeof (value as Record<string, unknown>).message === 'string' &&
              typeof (value as Record<string, unknown>).createdAt === 'string',
          )
          .map((value) => ({
            id: value.id as string,
            message: value.message as string,
            createdAt: value.createdAt as string,
            createdByKind: typeof value.createdByKind === 'string' ? value.createdByKind : 'system',
            createdByName: typeof value.createdByName === 'string' ? value.createdByName : 'system',
            deliveredAt: typeof value.deliveredAt === 'string' ? value.deliveredAt : null,
          }))
      : null,
    mcpConnectorIds: Array.isArray(item.mcpConnectorIds)
      ? item.mcpConnectorIds.filter((value): value is string => typeof value === 'string')
      : null,
    skillIds: Array.isArray(item.skillIds)
      ? item.skillIds.filter((value): value is string => typeof value === 'string')
      : [],
    skillVersions: Array.isArray(item.skillVersions)
      ? item.skillVersions
          .filter(
            (value): value is Record<string, unknown> =>
              typeof value === 'object' &&
              value !== null &&
              typeof (value as Record<string, unknown>).skillId === 'string' &&
              typeof (value as Record<string, unknown>).name === 'string' &&
              typeof (value as Record<string, unknown>).version === 'number',
          )
          .map((value) => ({
            skillId: value.skillId as string,
            name: value.name as string,
            version: Math.trunc(value.version as number),
          }))
      : [],
  }
}

function isRunRecord(value: unknown): value is AgentRunRecord {
  return normalizeAgentRunRecord(value) !== null
}

async function readIndex(): Promise<AgentRunRecord[]> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<RunsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.runs)) return []
  const records: AgentRunRecord[] = []
  for (const item of parsed.runs) {
    if (!isRunRecord(item)) continue
    const normalized = normalizeAgentRunRecord(item)
    if (normalized !== null) records.push(normalized)
  }
  return records
}

async function writeIndex(runs: AgentRunRecord[]): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify({ runs }, null, 2)}\n`)
}

/** 应用保留策略：删除过期终态记录；超上限时只裁剪最旧终态记录（绝不裁剪进行中的运行）。 */
export function applyAgentRunRetention(
  runs: readonly AgentRunRecord[],
  nowMs: number,
  config: { maxRecords: number; retentionDays: number } = getAgentRunRetentionConfig(),
): AgentRunRecord[] {
  const cutoff = nowMs - config.retentionDays * 24 * 60 * 60 * 1000
  const kept = runs.filter((run) => {
    if (!isTerminalAgentLifecycleState(run.lifecycleState)) return true
    const at = Date.parse(run.endedAt ?? run.startedAt)
    return !Number.isFinite(at) || at >= cutoff
  })
  if (kept.length <= config.maxRecords) return kept
  let overflow = kept.length - config.maxRecords
  const dropIds = new Set<string>()
  const terminalByAge = kept
    .filter((run) => isTerminalAgentLifecycleState(run.lifecycleState))
    .sort((a, b) => (a.endedAt ?? a.startedAt).localeCompare(b.endedAt ?? b.startedAt))
  for (const run of terminalByAge) {
    if (overflow <= 0) break
    dropIds.add(run.runId)
    overflow -= 1
  }
  return kept.filter((run) => !dropIds.has(run.runId))
}

/** 记录一次运行开始（lifecycleState 缺省 running；自动补首条迁移）。 */
export async function startAgentRun(record: AgentRunRecord): Promise<AgentRunRecord> {
  const normalized = normalizeAgentRunRecord(record)
  if (normalized === null) throw new Error('运行记录不合法')
  if (normalized.transitions.length === 0 || normalized.transitions[0]?.reason === 'legacy_record') {
    normalized.transitions = [
      createAgentRunTransition(
        null,
        normalized.lifecycleState,
        normalized.startedAt,
        normalized.lifecycleState === 'queued' ? 'created' : 'started',
        { actor: 'system' },
      ),
    ]
  }
  await enqueue(async () => {
    const runs = await readIndex()
    const existingIndex = runs.findIndex((item) => item.runId === normalized.runId)
    if (existingIndex >= 0) runs[existingIndex] = normalized
    else runs.push(normalized)
    const trimmed = applyAgentRunRetention(runs, Date.now())
    await writeIndex(trimmed)
  })
  return normalized
}

export interface TransitionOptions {
  reason: string
  at?: string
  actor?: AgentTransitionActor
  detail?: string | null
}

interface TransitionOutcome {
  record: AgentRunRecord
  transitioned: boolean
  /** 是否从非终态进入终态（用于只记一次统计）。 */
  enteredTerminal: boolean
}

function applyLifecycleTransition(
  current: AgentRunRecord,
  to: AgentLifecycleState,
  options: TransitionOptions,
): TransitionOutcome {
  const from = current.lifecycleState
  if (from === to) return { record: current, transitioned: false, enteredTerminal: false }
  assertValidAgentLifecycleTransition(from, to)
  const at = options.at ?? new Date().toISOString()
  const transition = createAgentRunTransition(from, to, at, options.reason, {
    actor: options.actor ?? 'system',
    detail: options.detail ?? null,
  })
  const next: AgentRunRecord = {
    ...current,
    lifecycleState: to,
    status: legacyStatusFromLifecycleState(to),
    transitions: [...current.transitions, transition],
  }
  const enteredTerminal = isTerminalAgentLifecycleState(to)
  if (enteredTerminal && !isTerminalAgentLifecycleState(from)) {
    next.endedAt = next.endedAt ?? at
    next.durationMs = next.durationMs ?? computeDurationMs(next.startedAt, next.endedAt)
  }
  return { record: next, transitioned: true, enteredTerminal }
}

async function emitStateChanged(
  record: AgentRunRecord,
  reason: string,
  _detail?: string | null,
): Promise<void> {
  try {
    await emitAgentRunEvent({
      runId: record.runId,
      taskId: record.taskId,
      role: record.role,
      type: 'state_changed',
      model: record.model,
      lifecycleState: record.lifecycleState,
      reason,
      error: record.failureCategory !== null ? record.errorSummary : null,
    })
  } catch (cause) {
    console.warn(
      `[agent] 状态迁移事件发布失败（run ${record.runId.slice(0, 8)}）:`,
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

/** 执行一次生命周期状态迁移（校验合法性并追加迁移记录）。 */
export async function transitionAgentRunState(
  runId: string,
  to: AgentLifecycleState,
  options: TransitionOptions,
): Promise<AgentRunRecord> {
  const result = await enqueue(async () => {
    const runs = await readIndex()
    const index = runs.findIndex((item) => item.runId === runId)
    if (index < 0) throw new Error('运行记录不存在')
    const current = runs[index] as AgentRunRecord
    const outcome = applyLifecycleTransition(current, to, options)
    if (!outcome.transitioned) {
      return { record: outcome.record, outcome }
    }
    runs[index] = outcome.record
    await writeIndex(runs)
    if (outcome.enteredTerminal) {
      try {
        await recordRunInStats(outcome.record)
      } catch (cause) {
        console.warn(
          `[agent] 统计写入失败（run ${runId.slice(0, 8)}）:`,
          cause instanceof Error ? cause.message : String(cause),
        )
      }
    }
    return { record: outcome.record, outcome }
  })
  if (result.outcome.transitioned) {
    await emitStateChanged(result.record, options.reason, options.detail)
    await notifyAgentRunLifecycleSafe({
      runId: result.record.runId,
      taskId: result.record.taskId,
      role: result.record.role,
      lifecycleState: result.record.lifecycleState,
      actorName: result.record.actorName,
    })
  }
  return result.record
}

export type AgentRunFinishPatch = Partial<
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
    | 'failureCategory'
    | 'errorSummary'
    | 'memoId'
    | 'submissionId'
    | 'reviewId'
    | 'orphanedAt'
    | 'mcpConnectorIds'
    | 'commitHash'
    | 'pushed'
    | 'cliVersion'
    | 'worktreePath'
  >
>

/** 本地运行可更新字段（不改生命周期、不触发统计；由调用方管理状态迁移）。 */
export interface AgentRunLocalFieldPatch {
  leaseId?: string | null
  leaseExpiresAt?: string | null
  heartbeatAt?: string | null
  cancelRequestedAt?: string | null
  runtimeId?: string | null
  runtimeName?: string | null
  cliTool?: string | null
  cliVersion?: string | null
  worktreePath?: string | null
  commitHash?: string | null
  pushed?: boolean | null
  steeringMessages?: AgentRunSteeringMessage[] | null
}

/** 更新本地运行控制字段（租约/心跳/取消标记/结果元信息）。 */
export async function patchAgentRunFields(
  runId: string,
  patch: AgentRunLocalFieldPatch,
): Promise<AgentRunRecord | null> {
  return enqueue(async () => {
    const runs = await readIndex()
    const index = runs.findIndex((item) => item.runId === runId)
    if (index < 0) return null
    const current = runs[index] as AgentRunRecord
    const next: AgentRunRecord = { ...current }
    if (patch.leaseId !== undefined) next.leaseId = patch.leaseId
    if (patch.leaseExpiresAt !== undefined) next.leaseExpiresAt = patch.leaseExpiresAt
    if (patch.heartbeatAt !== undefined) next.heartbeatAt = patch.heartbeatAt
    if (patch.cancelRequestedAt !== undefined) next.cancelRequestedAt = patch.cancelRequestedAt
    if (patch.runtimeId !== undefined) next.runtimeId = patch.runtimeId
    if (patch.runtimeName !== undefined) next.runtimeName = patch.runtimeName
    if (patch.cliTool !== undefined) next.cliTool = patch.cliTool
    if (patch.cliVersion !== undefined) next.cliVersion = patch.cliVersion
    if (patch.worktreePath !== undefined) next.worktreePath = patch.worktreePath
    if (patch.commitHash !== undefined) next.commitHash = patch.commitHash
    if (patch.pushed !== undefined) next.pushed = patch.pushed
    if (patch.steeringMessages !== undefined) {
      next.steeringMessages = patch.steeringMessages === null ? null : [...patch.steeringMessages]
    }
    runs[index] = next
    await writeIndex(runs)
    return next
  })
}

/** 更新一次运行的结果字段（结束时间、耗时、token、trace、产出 id、失败分类等）。 */
export async function finishAgentRun(
  runId: string,
  patch: AgentRunFinishPatch,
  options: { reason?: string } = {},
): Promise<AgentRunRecord | null> {
  const result = await enqueue(async () => {
    const runs = await readIndex()
    const index = runs.findIndex((item) => item.runId === runId)
    if (index < 0) return null
    const current = runs[index] as AgentRunRecord
    const targetLifecycle: AgentLifecycleState =
      patch.status === 'completed' || patch.status === 'failed' || patch.status === 'cancelled'
        ? patch.status
        : current.lifecycleState
    const now = new Date().toISOString()
    const outcome = applyLifecycleTransition(current, targetLifecycle, {
      reason: options.reason ?? targetLifecycle,
      at: patch.endedAt ?? now,
    })
    const next: AgentRunRecord = { ...outcome.record }
    if (patch.endedAt !== undefined) next.endedAt = patch.endedAt
    if (patch.durationMs !== undefined) next.durationMs = patch.durationMs
    if (patch.inputTokens !== undefined) next.inputTokens = patch.inputTokens
    if (patch.outputTokens !== undefined) next.outputTokens = patch.outputTokens
    if (patch.totalTokens !== undefined) next.totalTokens = patch.totalTokens
    if (patch.traceId !== undefined) next.traceId = patch.traceId
    if (patch.spanId !== undefined) next.spanId = patch.spanId
    if (patch.changedFiles !== undefined) next.changedFiles = [...patch.changedFiles]
    if (patch.error !== undefined) {
      next.error = sanitizeAgentError(patch.error)
      if (patch.errorSummary === undefined) next.errorSummary = next.error
    }
    if (patch.errorSummary !== undefined) {
      next.errorSummary = sanitizeAgentError(patch.errorSummary)
    }
    if (patch.failureCategory !== undefined) {
      next.failureCategory = isAgentRunFailureCategory(patch.failureCategory)
        ? patch.failureCategory
        : null
    }
    if (patch.memoId !== undefined) next.memoId = patch.memoId
    if (patch.submissionId !== undefined) next.submissionId = patch.submissionId
    if (patch.reviewId !== undefined) next.reviewId = patch.reviewId
    if (patch.orphanedAt !== undefined) next.orphanedAt = patch.orphanedAt
    if (patch.mcpConnectorIds !== undefined) {
      next.mcpConnectorIds =
        patch.mcpConnectorIds === null ? null : [...patch.mcpConnectorIds]
    }
    if (patch.commitHash !== undefined) next.commitHash = patch.commitHash
    if (patch.pushed !== undefined) next.pushed = patch.pushed
    if (patch.cliVersion !== undefined) next.cliVersion = patch.cliVersion
    if (patch.worktreePath !== undefined) next.worktreePath = patch.worktreePath
    if (isTerminalAgentLifecycleState(next.lifecycleState)) {
      next.endedAt = next.endedAt ?? outcome.record.transitions.at(-1)?.at ?? now
      next.durationMs = next.durationMs ?? computeDurationMs(next.startedAt, next.endedAt)
    }
    runs[index] = next
    await writeIndex(runs)
    if (outcome.enteredTerminal) {
      try {
        await recordRunInStats(next)
      } catch (cause) {
        console.warn(
          `[agent] 统计写入失败（run ${runId.slice(0, 8)}）:`,
          cause instanceof Error ? cause.message : String(cause),
        )
      }
    }
    return { record: next, outcome }
  })
  if (result === null) return null
  if (result.outcome.transitioned) {
    await emitStateChanged(result.record, options.reason ?? result.record.lifecycleState)
    await notifyAgentRunLifecycleSafe({
      runId: result.record.runId,
      taskId: result.record.taskId,
      role: result.record.role,
      lifecycleState: result.record.lifecycleState,
      actorName: result.record.actorName,
    })
  }
  return result.record
}

/** 读取单条运行记录。 */
export async function getAgentRunRecord(runId: string): Promise<AgentRunRecord | null> {
  const runs = await readIndex()
  return runs.find((item) => item.runId === runId) ?? null
}

/** 列出运行记录（按开始时间倒序）；可按 taskId 过滤（旧签名保留）。 */
export async function listAgentRunRecords(
  taskId?: string | null,
  limit = 20,
): Promise<AgentRunRecord[]> {
  const runs = await readIndex()
  const filtered = taskId ? runs.filter((item) => item.taskId === taskId) : runs
  const capped = Math.min(Math.max(Math.trunc(limit), 1), 100)
  return [...filtered].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, capped)
}

export interface AgentRunListFilter {
  projectId?: string | null
  taskId?: string | null
  lifecycleState?: AgentLifecycleState | null
  status?: AgentRunStatus | null
  failureCategory?: AgentRunFailureCategory | null
  activeOnly?: boolean | null
  from?: string | null
  to?: string | null
  limit?: number | null
  offset?: number | null
}

export interface AgentRunListResult {
  total: number
  limit: number
  offset: number
  records: AgentRunRecord[]
}

function isValidIsoOrNull(value: string | null | undefined): number | null {
  if (value === undefined || value === null || value.trim().length === 0) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) throw new Error(`时间格式不合法：${value}`)
  return ms
}

/**
 * 按筛选条件返回全部匹配运行记录（按开始时间倒序，不分页）。
 * 供需要先做权限过滤（private 任务可见性）再分页的调用方使用。
 */
export async function listAllAgentRunRecordsFiltered(
  filter: AgentRunListFilter = {},
): Promise<AgentRunRecord[]> {
  const fromMs = isValidIsoOrNull(filter.from)
  const toMs = isValidIsoOrNull(filter.to)
  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    throw new Error('运行列表时间范围不合法：from 晚于 to')
  }
  const runs = await readIndex()
  const filtered = runs.filter((run) => {
    if (filter.projectId !== undefined && filter.projectId !== null && filter.projectId.length > 0) {
      if (run.projectId !== filter.projectId) return false
    }
    if (filter.taskId !== undefined && filter.taskId !== null && filter.taskId.length > 0) {
      if (run.taskId !== filter.taskId) return false
    }
    if (
      filter.lifecycleState !== undefined &&
      filter.lifecycleState !== null &&
      run.lifecycleState !== filter.lifecycleState
    ) {
      return false
    }
    if (filter.status !== undefined && filter.status !== null && run.status !== filter.status) {
      return false
    }
    if (
      filter.failureCategory !== undefined &&
      filter.failureCategory !== null &&
      run.failureCategory !== filter.failureCategory
    ) {
      return false
    }
    if (filter.activeOnly === true && isTerminalAgentLifecycleState(run.lifecycleState)) return false
    const startedMs = Date.parse(run.startedAt)
    if (fromMs !== null && (!Number.isFinite(startedMs) || startedMs < fromMs)) return false
    if (toMs !== null && (!Number.isFinite(startedMs) || startedMs > toMs)) return false
    return true
  })
  return [...filtered].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

/** 运行列表查询（支持 projectId / taskId / lifecycleState / status / failureCategory / activeOnly / 时间范围 / 分页）。 */
export async function listAgentRunRecordsFiltered(
  filter: AgentRunListFilter = {},
): Promise<AgentRunListResult> {
  const sorted = await listAllAgentRunRecordsFiltered(filter)
  const rawLimit = filter.limit
  const limit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit)
      ? Math.min(200, Math.max(1, Math.trunc(rawLimit)))
      : 50
  const rawOffset = filter.offset
  const offset =
    typeof rawOffset === 'number' && Number.isFinite(rawOffset)
      ? Math.max(0, Math.trunc(rawOffset))
      : 0
  return {
    total: sorted.length,
    limit,
    offset,
    records: sorted.slice(offset, offset + limit),
  }
}

/** 某次运行被哪些重试运行引用（按开始时间升序返回 runId）。 */
export async function getAgentRunRetriedBy(runId: string): Promise<string[]> {
  const runs = await readIndex()
  return runs
    .filter((run) => run.previousRunId === runId)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((run) => run.runId)
}

/** 是否允许重试：仅终态运行可重试。 */
export function isAgentRunRetryable(run: Pick<AgentRunRecord, 'lifecycleState'>): boolean {
  return isTerminalAgentLifecycleState(run.lifecycleState)
}

/** 校验可重试，否则抛出可读错误。 */
export function assertAgentRunRetryable(run: Pick<AgentRunRecord, 'lifecycleState'>): void {
  if (!isAgentRunRetryable(run)) {
    throw new Error(
      `只有已结束的运行可以重试（当前状态：${run.lifecycleState}）`,
    )
  }
}

/**
 * 启动时孤儿运行清理：
 * 将所有非终态（queued/running/waiting_approval/waiting_input）记录显式标记为
 * failed + failureCategory=server_restart + orphanedAt，不伪造成功、不补写 token/产出，
 * 保留原 startedAt/traceId 与已有迁移历史；幂等（终态记录跳过）。
 */
export async function sweepOrphanAgentRuns(
  options: { now?: Date } = {},
): Promise<{ marked: AgentRunRecord[] }> {
  const at = (options.now ?? new Date()).toISOString()
  const marked = await enqueue(async () => {
    const runs = await readIndex()
    const updated: AgentRunRecord[] = []
    let changed = false
    for (let i = 0; i < runs.length; i += 1) {
      const current = runs[i] as AgentRunRecord
      if (isTerminalAgentLifecycleState(current.lifecycleState)) continue
      // 本地 daemon 运行由租约/心跳管理，服务端重启不直接判死（由过期清理接管）。
      if (current.executionMode === 'local') continue
      const summary = '服务重启，运行被中断（孤儿运行）'
      const outcome = applyLifecycleTransition(current, 'failed', {
        reason: 'server_restart',
        at,
        actor: 'system',
        detail: summary,
      })
      const next: AgentRunRecord = {
        ...outcome.record,
        status: 'failed',
        endedAt: outcome.record.endedAt ?? at,
        durationMs:
          outcome.record.durationMs ?? computeDurationMs(outcome.record.startedAt, at),
        failureCategory: 'server_restart',
        error: summary,
        errorSummary: summary,
        orphanedAt: at,
      }
      runs[i] = next
      updated.push(next)
      changed = true
    }
    if (changed) {
      await writeIndex(runs)
      for (const record of updated) {
        try {
          await recordRunInStats(record)
        } catch (cause) {
          console.warn(
            `[agent] 孤儿运行统计写入失败（run ${record.runId.slice(0, 8)}）:`,
            cause instanceof Error ? cause.message : String(cause),
          )
        }
      }
    }
    return updated
  })
  for (const record of marked) {
    await emitStateChanged(record, 'server_restart', record.errorSummary)
  }
  return { marked }
}
