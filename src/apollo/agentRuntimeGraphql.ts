/**
 * 服务端 Agent Runtime（Mastra）GraphQL 文档：
 * 角色列表、运行记录、按角色运行、Team 流水线、取消运行与流式事件订阅。
 */
import { gql } from '@apollo/client'

/** 服务端 Agent 角色列表与当前模型配置（不含密钥）。 */
export const AGENT_ROLES_QUERY = gql`
  query AgentRoles {
    agentRoles {
      role
      name
      description
      model
      tools
    }
  }
`

/** 某个任务的 Agent 运行记录（token / 耗时 / 产出 id / 状态）。 */
export const AGENT_RUNS_QUERY = gql`
  query AgentRuns($taskId: ID, $limit: Int) {
    agentRuns(taskId: $taskId, limit: $limit) {
      runId
      taskId
      workspaceId
      role
      actorName
      model
      status
      startedAt
      endedAt
      durationMs
      inputTokens
      outputTokens
      totalTokens
      traceId
      spanId
      changedFiles
      error
      memoId
      submissionId
      reviewId
    }
  }
`

const AGENT_RUN_RESULT_FIELDS = gql`
  fragment AgentRunResultFields on AgentRunResult {
    runId
    taskId
    role
    model
    text
    durationMs
    inputTokens
    outputTokens
    changedFiles
    memo {
      id
      title
      actor {
        kind
        name
        modelId
      }
    }
    submission {
      id
      hash
      actor {
        kind
        name
        modelId
      }
    }
    review {
      id
      rating
      kind
      actor {
        kind
        name
        modelId
      }
    }
  }
`

/** 按角色运行服务端 Agent（plan / coding / test / reviewer / research）。 */
export const RUN_AGENT_MUTATION = gql`
  ${AGENT_RUN_RESULT_FIELDS}
  mutation RunAgent($input: RunAgentInput!) {
    runAgent(input: $input) {
      ...AgentRunResultFields
    }
  }
`

/** 按 Team 配置依次串联运行多个角色。 */
export const RUN_TEAM_PIPELINE_MUTATION = gql`
  ${AGENT_RUN_RESULT_FIELDS}
  mutation RunTeamPipeline($input: RunTeamPipelineInput!) {
    runTeamPipeline(input: $input) {
      taskId
      roles
      runs {
        ...AgentRunResultFields
      }
    }
  }
`

/** 取消一次运行中的 Agent（AbortSignal）。 */
export const CANCEL_AGENT_RUN_MUTATION = gql`
  mutation CancelAgentRun($runId: ID!) {
    cancelAgentRun(runId: $runId)
  }
`

/** Agent 流式运行事件（WebSocket Subscription，按 taskId 过滤）。 */
export const AGENT_RUN_EVENT_SUBSCRIPTION = gql`
  subscription AgentRunEvent($taskId: ID!) {
    agentRunEvent(taskId: $taskId) {
      runId
      taskId
      role
      type
      model
      delta
      error
      inputTokens
      outputTokens
      durationMs
      createdAt
    }
  }
`
