/**
 * 服务端 Agent Runtime（Mastra）GraphQL 文档：
 * 角色列表、运行记录、运行列表/详情/Trace、按角色运行、Team 流水线、取消/重试与流式事件订阅。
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

const AGENT_RUN_TRANSITION_FIELDS = gql`
  fragment AgentRunTransitionFields on AgentRunTransition {
    from
    to
    at
    reason
    actor
    detail
  }
`

const AGENT_RUN_RECORD_FIELDS = gql`
  ${AGENT_RUN_TRANSITION_FIELDS}
  fragment AgentRunRecordFields on AgentRunRecord {
    runId
    taskId
    projectId
    workspaceId
    role
    actorName
    model
    status
    lifecycleState
    transitions {
      ...AgentRunTransitionFields
    }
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
    failureCategory
    errorSummary
    memoId
    submissionId
    reviewId
    previousRunId
    retriedBy
    retryable
    orphanedAt
    roleTemplateVersion
    modelSource
    policySnapshot
    skillIds
    skillVersions {
      skillId
      name
      version
    }
    executionMode
    runtimeId
    runtimeName
    cliTool
    baseBranch
    worktreeBranch
    commitHash
    pushed
    cliVersion
  }
`

/** 某个任务的 Agent 运行记录（token / 耗时 / 生命周期 / 产出 id / 状态）。 */
export const AGENT_RUNS_QUERY = gql`
  ${AGENT_RUN_RECORD_FIELDS}
  query AgentRuns($taskId: ID, $limit: Int) {
    agentRuns(taskId: $taskId, limit: $limit) {
      ...AgentRunRecordFields
    }
  }
`

/** 单次运行详情（含迁移历史与重试关系）。 */
export const AGENT_RUN_QUERY = gql`
  ${AGENT_RUN_RECORD_FIELDS}
  query AgentRun($runId: ID!) {
    agentRun(runId: $runId) {
      ...AgentRunRecordFields
    }
  }
`

/** 分页运行列表（按项目 / 任务 / 生命周期 / 失败分类 / 时间范围筛选）。 */
export const AGENT_RUN_LIST_QUERY = gql`
  ${AGENT_RUN_RECORD_FIELDS}
  query AgentRunList($filter: AgentRunFilterInput, $limit: Int, $offset: Int) {
    agentRunList(filter: $filter, limit: $limit, offset: $offset) {
      total
      limit
      offset
      records {
        ...AgentRunRecordFields
      }
    }
  }
`

/** 单次运行的 Trace（span 树，带上限截断信息）。 */
export const AGENT_RUN_TRACE_QUERY = gql`
  query AgentRunTrace($runId: ID!, $limit: Int) {
    agentRunTrace(runId: $runId, limit: $limit) {
      runId
      traceId
      totalSpans
      truncated
      limit
      spans {
        spanId
        parentSpanId
        name
        spanType
        startedAt
        endedAt
        durationMs
        model
        provider
      }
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
    previousRunId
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

/** 重试一次已结束的运行（创建新 run 并记录 previousRunId）。 */
export const RETRY_AGENT_RUN_MUTATION = gql`
  ${AGENT_RUN_RESULT_FIELDS}
  mutation RetryAgentRun($runId: ID!, $extraInstructions: String) {
    retryAgentRun(runId: $runId, extraInstructions: $extraInstructions) {
      ...AgentRunResultFields
    }
  }
`

/** Agent 流式运行事件（WebSocket Subscription，按 taskId 过滤；可选 runId + afterSeq 重放补齐）。 */
export const AGENT_RUN_EVENT_SUBSCRIPTION = gql`
  subscription AgentRunEvent($taskId: ID!, $runId: ID, $afterSeq: Int) {
    agentRunEvent(taskId: $taskId, runId: $runId, afterSeq: $afterSeq) {
      runId
      taskId
      role
      type
      activityType
      message
      model
      delta
      error
      inputTokens
      outputTokens
      durationMs
      seq
      durable
      resyncRequired
      stepIndex
      toolName
      lifecycleState
      reason
      createdAt
    }
  }
`

const AGENT_RUN_EVENT_FIELDS = gql`
  fragment AgentRunEventFields on AgentRunEvent {
    runId
    taskId
    role
    type
    activityType
    message
    model
    delta
    error
    inputTokens
    outputTokens
    durationMs
    seq
    durable
    resyncRequired
    stepIndex
    toolName
    lifecycleState
    reason
    createdAt
  }
`

/** 读取某次运行的持久化活动流事件（afterSeq 增量 / 重放）。 */
export const AGENT_RUN_EVENTS_QUERY = gql`
  ${AGENT_RUN_EVENT_FIELDS}
  query AgentRunEvents($runId: ID!, $afterSeq: Int) {
    agentRunEvents(runId: $runId, afterSeq: $afterSeq) {
      ...AgentRunEventFields
    }
  }
`

/** 任务级 Agent 会话摘要（delegate + 最近运行状态 / 运行列表）。 */
export const TASK_AGENT_SESSION_QUERY = gql`
  ${AGENT_RUN_RECORD_FIELDS}
  ${AGENT_RUN_EVENT_FIELDS}
  query TaskAgentSession($taskId: ID!) {
    taskAgentSession(taskId: $taskId) {
      taskId
      state
      activeRunId
      delegate {
        kind
        id
        name
        modelId
      }
      latestRun {
        ...AgentRunRecordFields
      }
      runs {
        ...AgentRunRecordFields
      }
      events {
        ...AgentRunEventFields
      }
    }
  }
`

/** 回复 Needs Input 输入并续跑。 */
export const SUBMIT_AGENT_INPUT_MUTATION = gql`
  ${AGENT_RUN_RESULT_FIELDS}
  mutation SubmitAgentInput($runId: ID!, $input: String!) {
    submitAgentInput(runId: $runId, input: $input) {
      ...AgentRunResultFields
    }
  }
`

/** 将运行中的 Agent 标记为 Needs Input（供外部调用 / 测试）。 */
export const REQUEST_AGENT_INPUT_MUTATION = gql`
  mutation RequestAgentInput($runId: ID!, $prompt: String!) {
    requestAgentInput(runId: $runId, prompt: $prompt) {
      runId
      taskId
      lifecycleState
    }
  }
`

/** 运行当前任务被委派的专家 Agent。 */
export const RUN_DELEGATED_AGENT_MUTATION = gql`
  ${AGENT_RUN_RESULT_FIELDS}
  mutation RunDelegatedAgent($input: RunDelegatedAgentInput!) {
    runDelegatedAgent(input: $input) {
      ...AgentRunResultFields
    }
  }
`
