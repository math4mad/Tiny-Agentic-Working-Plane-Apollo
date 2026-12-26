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
  CANCEL_AGENT_RUN_MUTATION,
  RUN_AGENT_MUTATION,
  RUN_TEAM_PIPELINE_MUTATION,
} from '@/apollo/agentRuntimeGraphql'
import type {
  AgentRoleInfo,
  AgentRunRecord,
  AgentRunResult,
  TeamPipelineResult,
} from '@/domain/agentChat'

interface AgentRolesData {
  agentRoles: AgentRoleInfo[]
}

interface AgentRunsData {
  agentRuns: AgentRunRecord[]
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

/** 按角色运行服务端 Agent（同步等待完成；过程中通过订阅接收流式事件）。 */
export async function runAgent(input: {
  taskId?: string | null
  projectId?: string | null
  role: string
  extraInstructions?: string | null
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
