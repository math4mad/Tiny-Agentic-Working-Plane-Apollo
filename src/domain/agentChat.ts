/**
 * Chat 页（服务端 Agent Runtime）领域类型与纯函数。
 *
 * - 角色 / 运行记录 / 流式事件 / 运行结果对应 GraphQL 的 AgentRoleInfo / AgentRunRecord /
 *   AgentRunEvent / AgentRunResult；
 * - ChatMessage 是界面层的统一消息模型：用户消息 + Agent 回复（流式 / 历史 / 失败 / 取消）；
 * - 时间与 token 的展示格式集中在这里，组件只做渲染。
 */

/** 服务端已注册的 Agent 角色。 */
export type AgentRoleName = 'plan' | 'coding' | 'test' | 'reviewer' | 'research'

/** Chat 输入区可选择的运行方式：单角色或 Team 流水线。 */
export type ChatRoleChoice = AgentRoleName | 'team'

/** 服务端 Agent 角色信息（来自 agentRoles 查询，不含密钥）。 */
export interface AgentRoleInfo {
  role: AgentRoleName
  name: string
  description: string
  model: string
  tools: string[]
}

export type AgentRunLifecycleState =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'waiting_input'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type AgentRunFailureCategory =
  | 'model_error'
  | 'tool_error'
  | 'approval_denied'
  | 'timeout'
  | 'cancelled'
  | 'empty_response'
  | 'validation_error'
  | 'server_restart'
  | 'internal_error'
  | 'unknown'

export interface AgentRunTransition {
  from: AgentRunLifecycleState | null
  to: AgentRunLifecycleState
  at: string
  reason: string
  actor: string
  detail: string | null
}

/** 一次 Agent 运行的可观测记录（持久化在 agent-runs.json）。 */
export interface AgentRunRecord {
  runId: string
  taskId: string
  projectId: string | null
  workspaceId: string
  role: string
  actorName: string
  model: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  lifecycleState: AgentRunLifecycleState
  transitions: AgentRunTransition[]
  startedAt: string
  endedAt: string | null
  durationMs: number | null
  inputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  traceId: string | null
  spanId: string | null
  changedFiles: string[]
  error: string | null
  failureCategory: AgentRunFailureCategory | null
  errorSummary: string | null
  memoId: string | null
  submissionId: string | null
  reviewId: string | null
  previousRunId: string | null
  expertId?: string | null
  expertName?: string | null
  retriedBy: string[]
  retryable: boolean
  orphanedAt: string | null
  roleTemplateVersion?: string | null
  modelSource?: string | null
  policySnapshot?: string | null
  skillIds?: string[] | null
  skillVersions?: Array<{ skillId: string; name: string; version: number }> | null
  /** 执行方式：server（服务端 Mastra Runtime）或 local（本地 CLI daemon）。 */
  executionMode?: 'server' | 'local'
  runtimeId?: string | null
  runtimeName?: string | null
  cliTool?: string | null
  baseBranch?: string | null
  worktreeBranch?: string | null
  commitHash?: string | null
  pushed?: boolean | null
}

/** Agent 流式运行事件（旧类型 + 生命周期/步骤/工具/重连控制事件）。 */
export interface AgentRunEvent {
  runId: string
  taskId: string
  role: string
  type:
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
  activityType?: 'thought' | 'action' | 'response' | 'elicitation' | 'error' | string
  message?: string | null
  model: string
  delta: string | null
  error: string | null
  inputTokens: number | null
  outputTokens: number | null
  durationMs: number | null
  exitCode?: number | null
  contentHash?: string | null
  seq: number
  durable: boolean
  resyncRequired: boolean
  stepIndex: number | null
  toolName: string | null
  lifecycleState: string | null
  reason: string | null
  createdAt: string
}

/** 一次 Agent 运行的结果（runAgent mutation 返回）。 */
export interface AgentRunResult {
  runId: string
  taskId: string
  role: string
  model: string
  text: string
  durationMs: number
  inputTokens: number | null
  outputTokens: number | null
  changedFiles: string[]
  memo: { id: string; title: string } | null
  submission: { id: string; hash: string } | null
  review: { id: string; rating: number; kind: string } | null
  previousRunId: string | null
}

/** 一次运行的 trace（带上限截断元信息）。 */
export interface AgentRunTrace {
  runId: string
  traceId: string | null
  spans: Array<{
    spanId: string
    parentSpanId: string | null
    name: string
    spanType: string
    startedAt: string
    endedAt: string | null
    durationMs: number | null
    model: string | null
    provider: string | null
  }>
  totalSpans: number
  truncated: boolean
  limit: number
}

/** Team 流水线运行结果。 */
export interface TeamPipelineResult {
  taskId: string
  roles: string[]
  runs: AgentRunResult[]
}

/** 消息中附带的关联任务摘要（用于用户气泡展示）。 */
export interface ChatAttachedTask {
  id: string
  title: string
}

/** Chat 中的一条消息。 */
export interface ChatMessage {
  id: string
  kind: 'user' | 'agent'
  /** 关联的任务 id：用户消息为 null，Agent 回复为目标任务。 */
  taskId: string | null
  text: string
  createdAt: string
  /** 用户消息：发送时关联的任务卡。 */
  attachedTasks?: ChatAttachedTask[]
  /** Agent 消息：角色 / 执行者 / 模型 / 状态。 */
  role?: string
  actorName?: string
  model?: string
  status?: 'streaming' | 'completed' | 'failed' | 'cancelled'
  runId?: string | null
  durationMs?: number | null
  inputTokens?: number | null
  outputTokens?: number | null
  memoId?: string | null
  submissionId?: string | null
  reviewId?: string | null
  changedFiles?: string[]
  error?: string | null
  /** 是否来自服务端运行记录（而非本次会话实时流）。 */
  history?: boolean
}

/** 终端 / 日志面板的一行。 */
export interface ChatLogLine {
  id: string
  at: string
  kind: 'cmd' | 'info' | 'ok' | 'warn' | 'error'
  text: string
}

/** 单个项目 Chat 会话的界面状态快照。 */
export interface AgentChatState {
  attachedTaskIds: string[]
  roleChoice: ChatRoleChoice
  /** 可选：当前会话使用的专家（Assistant）id；null 表示使用内置角色默认配置。 */
  expertId: string | null
  messages: ChatMessage[]
  logs: ChatLogLine[]
  running: boolean
  activeRunId: string | null
  activeTaskId: string | null
  activeRole: string | null
  statusText: string | null
  error: string | null
  historyLoadingTaskIds: string[]
}

/** 角色展示名：单角色用 role，流水线用固定标签。 */
export function roleChoiceLabel(choice: ChatRoleChoice): string {
  return choice === 'team' ? 'team' : choice
}

/** 把毫秒耗时格式化为 `12.3s` / `820ms`。 */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '—'
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`
  return `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)}s`
}

/** 把 token 数格式化为带千分位的字符串。 */
export function formatTokens(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return value.toLocaleString('en-US')
}

/** 从异常 / GraphQL 错误中提取可读消息。 */
export function chatErrorMessage(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  if (typeof cause === 'string') return cause
  try {
    return JSON.stringify(cause)
  } catch {
    return String(cause)
  }
}

/** 日期分隔标题：`12月25日` / `Dec 25`。 */
export function chatDateLabel(iso: string, locale: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const now = new Date()
  const sameYear = date.getFullYear() === now.getFullYear()
  try {
    return new Intl.DateTimeFormat(locale, {
      ...(sameYear ? {} : { year: 'numeric' }),
      month: locale.startsWith('zh') ? 'numeric' : 'short',
      day: 'numeric',
    }).format(date)
  } catch {
    return date.toLocaleDateString()
  }
}

/** 时间戳：`HH:mm`。 */
export function chatTimeLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 按时间升序排序消息（稳定排序；相同时间保持原顺序）。 */
export function sortChatMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  return [...messages].sort((a, b) => {
    const ta = Date.parse(a.createdAt)
    const tb = Date.parse(b.createdAt)
    if (Number.isNaN(ta) || Number.isNaN(tb)) return 0
    return ta - tb
  })
}
