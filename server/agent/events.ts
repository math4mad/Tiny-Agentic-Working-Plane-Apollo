/**
 * Agent 运行事件：复用现有 PubSub（内存 / Redis）与 GraphQL Subscription 通道，
 * 让浏览器或外部 Agent 能实时看到运行生命周期 / 步骤 / 工具 / 输出 / 结果。
 *
 * - 每个 run 的事件分配单调递增 seq（进程内维护；重启后由持久化事件续接）；
 * - 非 delta 事件落盘到 `<dataDir>/agent-run-events.json`（见 eventStore.ts）用于重连补齐；
 * - 持久化失败只打印告警，不阻断运行；
 * - 新增事件类型保持旧 started/delta/completed/failed/cancelled 语义不变。
 */
import { publish } from '../pubsub'
import { workspaceInfo } from '../storage'
import {
  normalizeAgentActivityType,
  sanitizeActivityMessage,
  type AgentActivityType,
} from '../../src/domain/agentActivity'
import { appendDurableAgentRunEvent, getLastDurableEventSeq } from './eventStore'
import { emitAgentSessionWebhook } from './sessionWebhook'

export const AGENT_RUN_EVENT = 'AGENT_RUN_EVENT'

export type AgentRunEventType =
  | 'started'
  | 'delta'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'state_changed'
  | 'step_started'
  | 'step_finished'
  | 'tool_started'
  | 'tool_finished'
  | 'approval_requested'
  | 'approval_resolved'
  | 'waiting_input'
  | 'waiting_resumed'
  | 'steering'
  | 'role_changed'
  | 'resync'

/** 事件 payload；`workspaceId` 用于订阅端按工作区隔离，`seq` 为 run 内单调序号。 */
export interface AgentRunEventPayload {
  workspaceId: string
  runId: string
  taskId: string
  role: string
  type: AgentRunEventType
  /** 活动流语义分类（thought / action / response / elicitation / error）。 */
  activityType: AgentActivityType
  /** 面向活动流的短消息（Needs Input 提示 / 用户回复 / 摘要等，不含长正文）。 */
  message: string | null
  model: string
  delta: string | null
  error: string | null
  inputTokens: number | null
  outputTokens: number | null
  durationMs: number | null
  /** run_command 退出码（仅 tool_finished 成功解析时保留）；用于 support 锚点分类。 */
  exitCode: number | null
  /** write_file 等内容哈希（仅记录摘要，不保存正文）；用于证据过期检测。 */
  contentHash: string | null
  seq: number
  durable: boolean
  resyncRequired: boolean
  stepIndex: number | null
  toolName: string | null
  lifecycleState: string | null
  reason: string | null
  createdAt: string
}

/** 发布一条 Agent 运行事件的入参；未提供的可选字段按 null 写入。 */
export interface AgentRunEventInput {
  runId: string
  taskId: string
  role: string
  type: AgentRunEventType
  activityType?: AgentActivityType | null
  message?: string | null
  model: string
  delta?: string | null
  error?: string | null
  inputTokens?: number | null
  outputTokens?: number | null
  durationMs?: number | null
  exitCode?: number | null
  contentHash?: string | null
  stepIndex?: number | null
  toolName?: string | null
  lifecycleState?: string | null
  reason?: string | null
}

const seqByRun = new Map<string, number>()

/** 测试隔离：清空进程内 seq 缓存。 */
export function resetAgentRunEventSeqForTests(): void {
  seqByRun.clear()
}

async function nextEventSeq(runId: string): Promise<number> {
  let current = seqByRun.get(runId)
  if (current === undefined) {
    current = await getLastDurableEventSeq(runId)
  }
  const next = current + 1
  seqByRun.set(runId, next)
  return next
}

/** 发布一条 Agent 运行事件；非 delta 事件先落盘再广播（落盘失败不阻断）。 */
export async function emitAgentRunEvent(input: AgentRunEventInput): Promise<AgentRunEventPayload> {
  const { workspaceId } = await workspaceInfo()
  const seq = await nextEventSeq(input.runId)
  const createdAt = new Date().toISOString()
  const durable = input.type !== 'delta'
  const activityType = normalizeAgentActivityType(input.activityType, input.type)
  const message = sanitizeActivityMessage(input.message ?? null)
  const payload: AgentRunEventPayload = {
    workspaceId,
    runId: input.runId,
    taskId: input.taskId,
    role: input.role,
    type: input.type,
    activityType,
    message,
    model: input.model,
    delta: input.delta ?? null,
    error: input.error ?? null,
    inputTokens: input.inputTokens ?? null,
    outputTokens: input.outputTokens ?? null,
    durationMs: input.durationMs ?? null,
    exitCode: input.exitCode ?? null,
    contentHash: input.contentHash ?? null,
    seq,
    durable,
    resyncRequired: false,
    stepIndex: input.stepIndex ?? null,
    toolName: input.toolName ?? null,
    lifecycleState: input.lifecycleState ?? null,
    reason: input.reason ?? null,
    createdAt,
  }
  if (durable) {
    try {
      await appendDurableAgentRunEvent({
        seq,
        runId: payload.runId,
        taskId: payload.taskId,
        workspaceId: payload.workspaceId,
        type: payload.type,
        activityType: payload.activityType,
        message: payload.message,
        role: payload.role,
        model: payload.model,
        at: createdAt,
        delta: null,
        error: payload.error,
        inputTokens: payload.inputTokens,
        outputTokens: payload.outputTokens,
        durationMs: payload.durationMs,
        exitCode: payload.exitCode,
        contentHash: payload.contentHash,
        stepIndex: payload.stepIndex,
        toolName: payload.toolName,
        lifecycleState: payload.lifecycleState,
        reason: payload.reason,
        resyncRequired: false,
        durable: true,
      })
    } catch (cause) {
      console.warn(
        `[agent] 运行事件落盘失败（run ${input.runId.slice(0, 8)}）:`,
        cause instanceof Error ? cause.message : String(cause),
      )
    }
  }
  publish(AGENT_RUN_EVENT, payload)
  // 可选出站 Agent Session webhook（best-effort；不阻断、不等待失败重试）。
  if (
    payload.type === 'state_changed' ||
    payload.type === 'started' ||
    payload.type === 'completed' ||
    payload.type === 'failed' ||
    payload.type === 'cancelled' ||
    payload.type === 'approval_requested' ||
    payload.type === 'waiting_input'
  ) {
    void emitAgentSessionWebhook({
      event: 'agent:session',
      workspaceId,
      type: 'run_state_changed',
      at: createdAt,
      taskId: input.taskId,
      delegate: null,
      run: {
        runId: input.runId,
        role: input.role,
        lifecycleState: payload.lifecycleState,
        eventType: payload.type,
        reason: payload.reason,
        error: payload.error,
      },
    })
  }
  return payload
}

/** 构造重连窗口不足时的 resync 控制事件（不落盘）。 */
export function buildAgentRunResyncPayload(args: {
  workspaceId: string
  runId: string
  taskId: string
  role?: string
  model?: string
  seq?: number
  reason?: string
}): AgentRunEventPayload {
  const now = new Date().toISOString()
  return {
    workspaceId: args.workspaceId,
    runId: args.runId,
    taskId: args.taskId,
    role: args.role ?? '',
    type: 'resync',
    activityType: 'action',
    message: null,
    model: args.model ?? '',
    delta: null,
    error: null,
    inputTokens: null,
    outputTokens: null,
    durationMs: null,
    exitCode: null,
    contentHash: null,
    seq: args.seq ?? 0,
    durable: false,
    resyncRequired: true,
    stepIndex: null,
    toolName: null,
    lifecycleState: null,
    reason: args.reason ?? 'event_history_window_exceeded',
    createdAt: now,
  }
}
