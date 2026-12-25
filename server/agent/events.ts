/**
 * Agent 运行事件：复用现有 PubSub（内存 / Redis）与 GraphQL Subscription 通道，
 * 让浏览器或外部 Agent 能实时看到 started / delta / completed / failed。
 */
import { publish } from '../pubsub'
import { workspaceInfo } from '../storage'

export const AGENT_RUN_EVENT = 'AGENT_RUN_EVENT'

export type AgentRunEventType = 'started' | 'delta' | 'completed' | 'failed' | 'cancelled'

/** 事件 payload；`workspaceId` 用于订阅端按工作区隔离。 */
export interface AgentRunEventPayload {
  workspaceId: string
  runId: string
  taskId: string
  role: string
  type: AgentRunEventType
  model: string
  delta: string | null
  error: string | null
  inputTokens: number | null
  outputTokens: number | null
  durationMs: number | null
  createdAt: string
}

/** 发布一条 Agent 运行事件的入参；未提供的可选字段按 null 写入。 */
export interface AgentRunEventInput {
  runId: string
  taskId: string
  role: string
  type: AgentRunEventType
  model: string
  delta?: string | null
  error?: string | null
  inputTokens?: number | null
  outputTokens?: number | null
  durationMs?: number | null
}

/** 发布一条 Agent 运行事件。 */
export async function emitAgentRunEvent(input: AgentRunEventInput): Promise<void> {
  const { workspaceId } = await workspaceInfo()
  const payload: AgentRunEventPayload = {
    workspaceId,
    runId: input.runId,
    taskId: input.taskId,
    role: input.role,
    type: input.type,
    model: input.model,
    delta: input.delta ?? null,
    error: input.error ?? null,
    inputTokens: input.inputTokens ?? null,
    outputTokens: input.outputTokens ?? null,
    durationMs: input.durationMs ?? null,
    createdAt: new Date().toISOString(),
  }
  publish(AGENT_RUN_EVENT, payload)
}
