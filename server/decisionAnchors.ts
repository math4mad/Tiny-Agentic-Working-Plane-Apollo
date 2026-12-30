/**
 * KDEC 运行锚点收集（服务端确定性事实层）。
 *
 * 从 AgentRunRecord + 持久化运行事件生成可解析锚点：
 * - 存在性锚点（existence）：事件 / 文件 / Memo / Review / Submission 等对象存在且可定位；
 * - 支持性锚点（support）：工具输出直接支持声明的事实部分（当前可确定：run_command 带 exitCode=0，
 *   write_file 成功；其余保守为 existence）。模型不能自封 strength / verifiedBy。
 */
import type {
  EvidenceRefKind,
  EvidenceStrength,
  RunAnchor,
  VerificationLevel,
} from '../src/domain/keyDecision'
import { listDurableRunEvents, type DurableAgentRunEvent } from './agent/eventStore'
import { getAgentRunRecord, type AgentRunRecord } from './agent/runs'

function extraField(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined
  return (value as Record<string, unknown>)[key]
}

function eventToolKind(toolName: string | null): EvidenceRefKind {
  switch (toolName) {
    case 'run_command':
    case 'dispatch_cli_agent':
      return 'command'
    case 'write_file':
      return 'file_change'
    case 'read_file':
      return 'file_slice'
    case 'search_knowledge':
      return 'citation'
    default:
      return 'event'
  }
}

function eventLabel(event: DurableAgentRunEvent): string {
  const parts = [`事件 #${event.seq}`, event.type]
  if (event.toolName !== null && event.toolName.length > 0) parts.push(event.toolName)
  if (event.stepIndex !== null) parts.push(`step ${event.stepIndex}`)
  if (event.reason !== null && event.reason.length > 0) parts.push(event.reason)
  if (event.error !== null && event.error.length > 0) parts.push(event.error.slice(0, 120))
  return parts.join(' · ')
}

function anchorFromEvent(
  runId: string,
  event: DurableAgentRunEvent,
): RunAnchor {
  const ref = `run:${runId}#seq:${event.seq}`
  let kind: EvidenceRefKind = 'event'
  let strength: EvidenceStrength = 'existence'
  const verifiedBy: VerificationLevel = 'tool_verified'
  if (event.type === 'approval_resolved') {
    kind = 'approval'
  } else if (event.type === 'tool_finished' && event.toolName !== null) {
    kind = eventToolKind(event.toolName)
    const exitCode = extraField(event, 'exitCode')
    if (event.toolName === 'run_command') {
      strength = event.error === null && exitCode === 0 ? 'support' : 'existence'
    } else if (event.toolName === 'write_file') {
      strength = event.error === null ? 'support' : 'existence'
    }
  }
  const contentHashRaw =
    extraField(event, 'contentHash') ?? extraField(event, 'outputDigest') ?? null
  const contentHash =
    typeof contentHashRaw === 'string' && contentHashRaw.length > 0 ? contentHashRaw : null
  return {
    ref,
    kind,
    label: eventLabel(event),
    strength,
    verifiedBy,
    contentHash,
    observedAt: event.at,
  }
}

/** 由运行记录 + 持久事件构建锚点（纯函数，便于测试）。 */
export function buildRunAnchors(
  record: AgentRunRecord,
  events: readonly DurableAgentRunEvent[],
): RunAnchor[] {
  const anchors: RunAnchor[] = []
  const seen = new Set<string>()
  const push = (anchor: RunAnchor): void => {
    if (seen.has(anchor.ref)) return
    seen.add(anchor.ref)
    anchors.push(anchor)
  }
  push({
    ref: `run:${record.runId}`,
    kind: 'event',
    label: `运行记录 ${record.runId.slice(0, 8)}（${record.role} · ${record.lifecycleState}）`,
    strength: 'existence',
    verifiedBy: 'tool_verified',
    observedAt: record.startedAt,
  })
  for (const file of record.changedFiles) {
    push({
      ref: `file:${file}`,
      kind: 'file_change',
      label: `变更文件 ${file}`,
      strength: 'existence',
      verifiedBy: 'tool_verified',
      observedAt: record.endedAt ?? record.startedAt,
    })
  }
  if (record.memoId !== null) {
    push({
      ref: `memo:${record.memoId}`,
      kind: 'citation',
      label: `Memo ${record.memoId}`,
      strength: 'existence',
      verifiedBy: 'tool_verified',
      observedAt: record.endedAt ?? record.startedAt,
    })
  }
  if (record.reviewId !== null) {
    push({
      ref: `review:${record.reviewId}`,
      kind: 'citation',
      label: `Review ${record.reviewId}`,
      strength: 'existence',
      verifiedBy: 'tool_verified',
      observedAt: record.endedAt ?? record.startedAt,
    })
  }
  if (record.submissionId !== null) {
    push({
      ref: `submission:${record.submissionId}`,
      kind: 'commit',
      label: `Submission ${record.submissionId}`,
      strength: 'existence',
      verifiedBy: 'tool_verified',
      observedAt: record.endedAt ?? record.startedAt,
    })
  }
  for (const event of events) push(anchorFromEvent(record.runId, event))
  return anchors
}

/** 读取某次运行的持久事件并构建锚点。 */
export async function collectRunAnchors(runId: string): Promise<RunAnchor[]> {
  const record = await getAgentRunRecord(runId)
  if (record === null) return []
  const replay = await listDurableRunEvents(runId, 0)
  return buildRunAnchors(record, replay.events)
}
