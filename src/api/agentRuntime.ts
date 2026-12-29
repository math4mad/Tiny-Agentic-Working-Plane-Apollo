/**
 * 服务端 Agent Runtime API（客户端契约层）：通过 Apollo Client 调用 GraphQL。
 *
 * - 浏览器不接触任何模型密钥；模型密钥只存在于服务端 Mastra 模型路由；
 * - 运行结果由服务端写入任务协作记录（Memo / Submission / Review）；
 * - 流式事件通过 `AGENT_RUN_EVENT_SUBSCRIPTION` 订阅（见 agentChatSession）。
 */
import { apolloClient } from '@/apollo/client'
import {
  AGENT_ROLES_QUERY,
  AGENT_RUNS_QUERY,
  AGENT_RUN_LIST_QUERY,
  AGENT_RUN_QUERY,
  AGENT_RUN_EVENTS_QUERY,
  AGENT_RUN_TRACE_QUERY,
  CANCEL_AGENT_RUN_MUTATION,
  REQUEST_AGENT_INPUT_MUTATION,
  RETRY_AGENT_RUN_MUTATION,
  RUN_AGENT_MUTATION,
  RUN_DELEGATED_AGENT_MUTATION,
  RUN_TEAM_PIPELINE_MUTATION,
  SUBMIT_AGENT_INPUT_MUTATION,
  TASK_AGENT_SESSION_QUERY,
} from '@/apollo/agentRuntimeGraphql'
import type {
  AgentRoleInfo,
  AgentRunEvent,
  AgentRunFailureCategory,
  AgentRunLifecycleState,
  AgentRunRecord,
  AgentRunResult,
  AgentRunTrace,
  TeamPipelineResult,
} from '@/domain/agentChat'

interface AgentRolesData {
  agentRoles: AgentRoleInfo[]
}

interface AgentRunsData {
  agentRuns: AgentRunRecord[]
}

interface AgentRunData {
  agentRun: AgentRunRecord | null
}

export interface AgentRunFilterInput {
  projectId?: string | null
  taskId?: string | null
  lifecycleState?: AgentRunLifecycleState | null
  status?: 'running' | 'completed' | 'failed' | 'cancelled' | null
  failureCategory?: AgentRunFailureCategory | null
  activeOnly?: boolean | null
  from?: string | null
  to?: string | null
}

export interface AgentRunListData {
  total: number
  limit: number
  offset: number
  records: AgentRunRecord[]
}

interface AgentRunListQueryData {
  agentRunList: AgentRunListData
}

interface AgentRunTraceData {
  agentRunTrace: AgentRunTrace | null
}

interface RunAgentData {
  runAgent: AgentRunResult
}

interface RunTeamPipelineData {
  runTeamPipeline: TeamPipelineResult
}

interface CancelAgentRunData {
  cancelAgentRun: boolean
}

interface RetryAgentRunData {
  retryAgentRun: AgentRunResult
}

/** 读取服务端 Agent 角色与模型配置。 */
export async function fetchAgentRoles(): Promise<AgentRoleInfo[]> {
  const result = await apolloClient.query<AgentRolesData>({
    query: AGENT_ROLES_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.agentRoles ?? []
}

/** 读取某个任务的最近 Agent 运行记录。 */
export async function fetchAgentRuns(taskId: string, limit = 12): Promise<AgentRunRecord[]> {
  const result = await apolloClient.query<AgentRunsData, { taskId: string; limit: number }>({
    query: AGENT_RUNS_QUERY,
    variables: { taskId, limit },
    fetchPolicy: 'network-only',
  })
  return result.data?.agentRuns ?? []
}

/** 读取单次运行详情（不可见或不存在返回 null）。 */
export async function fetchAgentRun(runId: string): Promise<AgentRunRecord | null> {
  const result = await apolloClient.query<AgentRunData, { runId: string }>({
    query: AGENT_RUN_QUERY,
    variables: { runId },
    fetchPolicy: 'network-only',
  })
  return result.data?.agentRun ?? null
}

/** 分页读取运行列表（项目 / 任务 / 生命周期 / 失败分类 / 时间范围）。 */
export async function fetchAgentRunList(
  filter: AgentRunFilterInput,
  limit = 30,
  offset = 0,
): Promise<AgentRunListData> {
  const result = await apolloClient.query<
    AgentRunListQueryData,
    { filter: AgentRunFilterInput; limit: number; offset: number }
  >({
    query: AGENT_RUN_LIST_QUERY,
    variables: { filter, limit, offset },
    fetchPolicy: 'network-only',
  })
  return (
    result.data?.agentRunList ?? {
      total: 0,
      limit,
      offset,
      records: [],
    }
  )
}

/** 读取单次运行的 Trace（span 树，带 limit 截断）。 */
export async function fetchAgentRunTrace(
  runId: string,
  limit = 200,
): Promise<AgentRunTrace | null> {
  const result = await apolloClient.query<AgentRunTraceData, { runId: string; limit: number }>({
    query: AGENT_RUN_TRACE_QUERY,
    variables: { runId, limit },
    fetchPolicy: 'network-only',
  })
  return result.data?.agentRunTrace ?? null
}

/** 按角色运行服务端 Agent（同步等待完成；过程中通过订阅接收流式事件）。 */
export async function runAgent(input: {
  taskId?: string | null
  projectId?: string | null
  role: string
  extraInstructions?: string | null
  expertId?: string | null
}): Promise<AgentRunResult> {
  const result = await apolloClient.mutate<RunAgentData, { input: typeof input }>({
    mutation: RUN_AGENT_MUTATION,
    variables: { input },
  })
  const run = result.data?.runAgent
  if (!run) throw new Error('运行 Agent 失败：服务端未返回结果')
  return run
}

/** 按 Team 配置依次串联运行多个角色。 */
export async function runTeamPipeline(input: {
  taskId?: string | null
  projectId?: string | null
  roles?: string[]
  extraInstructions?: string | null
  expertId?: string | null
}): Promise<TeamPipelineResult> {
  const result = await apolloClient.mutate<RunTeamPipelineData, { input: typeof input }>({
    mutation: RUN_TEAM_PIPELINE_MUTATION,
    variables: { input },
  })
  const pipeline = result.data?.runTeamPipeline
  if (!pipeline) throw new Error('运行 Team 流水线失败：服务端未返回结果')
  return pipeline
}

/** 取消一次运行中的 Agent。 */
export async function cancelAgentRun(runId: string): Promise<boolean> {
  const result = await apolloClient.mutate<CancelAgentRunData, { runId: string }>({
    mutation: CANCEL_AGENT_RUN_MUTATION,
    variables: { runId },
  })
  return result.data?.cancelAgentRun === true
}

/** 重试一次已结束的运行（创建新 run，previousRunId 关联原 run）。 */
export async function retryAgentRun(
  runId: string,
  extraInstructions?: string | null,
): Promise<AgentRunResult> {
  const result = await apolloClient.mutate<RetryAgentRunData, { runId: string; extraInstructions: string | null }>({
    mutation: RETRY_AGENT_RUN_MUTATION,
    variables: { runId, extraInstructions: extraInstructions ?? null },
  })
  const run = result.data?.retryAgentRun
  if (!run) throw new Error('重试 Agent 运行失败：服务端未返回结果')
  return run
}

export interface TaskAgentSessionData {
  taskId: string
  state: 'idle' | 'active' | 'waiting_input' | 'completed' | 'failed' | 'cancelled' | string
  activeRunId: string | null
  delegate: { kind: 'agent' | 'expert'; id: string; name: string; modelId: string | null } | null
  latestRun: AgentRunRecord | null
  runs: AgentRunRecord[]
  events: AgentRunEvent[]
}

/** 读取某次运行的持久化活动流事件（afterSeq 增量 / 重放）。 */
export async function fetchAgentRunEvents(
  runId: string,
  afterSeq = 0,
): Promise<AgentRunEvent[]> {
  const result = await apolloClient.query<{ agentRunEvents: AgentRunEvent[] }, { runId: string; afterSeq: number }>({
    query: AGENT_RUN_EVENTS_QUERY,
    variables: { runId, afterSeq },
    fetchPolicy: 'network-only',
  })
  return result.data?.agentRunEvents ?? []
}

/** 将运行中的 Agent 标记为 Needs Input（waiting_input）并发送提示。 */
export async function requestAgentInput(runId: string, prompt: string): Promise<AgentRunRecord> {
  const result = await apolloClient.mutate<{ requestAgentInput: AgentRunRecord }, { runId: string; prompt: string }>({
    mutation: REQUEST_AGENT_INPUT_MUTATION,
    variables: { runId, prompt },
  })
  const record = result.data?.requestAgentInput
  if (!record) throw new Error('请求 Agent 输入失败：服务端未返回结果')
  return record
}

/** 回复 Needs Input 输入并续跑。 */
export async function submitAgentInput(runId: string, input: string): Promise<AgentRunResult> {
  const result = await apolloClient.mutate<{ submitAgentInput: AgentRunResult }, { runId: string; input: string }>({
    mutation: SUBMIT_AGENT_INPUT_MUTATION,
    variables: { runId, input },
  })
  const run = result.data?.submitAgentInput
  if (!run) throw new Error('提交 Agent 输入失败：服务端未返回结果')
  return run
}

/** 读取任务级 Agent 会话摘要（delegate + 最近运行状态 / 运行列表）。 */
export async function fetchTaskAgentSession(taskId: string): Promise<TaskAgentSessionData | null> {
  const result = await apolloClient.query<{ taskAgentSession: TaskAgentSessionData }>({
    query: TASK_AGENT_SESSION_QUERY,
    variables: { taskId },
    fetchPolicy: 'network-only',
  })
  return result.data?.taskAgentSession ?? null
}

/** 运行当前任务被委派的专家 Agent。 */
export async function runDelegatedAgent(
  taskId: string,
  extraInstructions?: string | null,
): Promise<AgentRunResult> {
  const result = await apolloClient.mutate<
    { runDelegatedAgent: AgentRunResult },
    { input: { taskId: string; extraInstructions?: string | null } }
  >({
    mutation: RUN_DELEGATED_AGENT_MUTATION,
    variables: { input: { taskId, extraInstructions: extraInstructions ?? null } },
  })
  const run = result.data?.runDelegatedAgent
  if (!run) throw new Error('运行委派 Agent 失败：服务端未返回结果')
  return run
}
