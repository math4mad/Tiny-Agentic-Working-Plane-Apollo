import { gql } from '@apollo/client'

/** 任务卡字段（含多角色 Team 配置），查询与变更共用。 */
const TASK_FIELDS = gql`
  fragment TaskFields on Task {
    id
    title
    notes
    bucket
    status
    priority
    projectId
    proposalId
    dueDate
    tags
    pinned
    createdAt
    completedAt
    assigneeId
    reporterId
    version
    updatedAt
    claimedBy
    claimedAt
    blockedBy
    blockers
    visibility
    visibleUserIds
    team {
      role
      assignee
      kind
      modelId
    }
  }
`

/** 拉取全部任务（按领域排序）。 */
export const TASKS_QUERY = gql`
  ${TASK_FIELDS}
  query Tasks {
    tasks {
      ...TaskFields
    }
  }
`

/** 一次请求创建任务卡并写入 Team 配置。 */
export const CREATE_TASK_MUTATION = gql`
  ${TASK_FIELDS}
  mutation CreateTask($input: CreateTaskInput!) {
    createTask(input: $input) {
      ...TaskFields
    }
  }
`

/** 局部更新任务卡或 Team 配置。 */
export const UPDATE_TASK_MUTATION = gql`
  ${TASK_FIELDS}
  mutation UpdateTask($input: UpdateTaskInput!) {
    updateTask(input: $input) {
      ...TaskFields
    }
  }
`

/** 删除任务卡。 */
export const DELETE_TASK_MUTATION = gql`
  mutation DeleteTask($id: ID!) {
    deleteTask(id: $id)
  }
`

/** 认领任务。 */
export const CLAIM_TASK_MUTATION = gql`
  ${TASK_FIELDS}
  mutation ClaimTask($id: ID!) {
    claimTask(id: $id) {
      ...TaskFields
    }
  }
`

/** 释放自己认领的任务。 */
export const RELEASE_TASK_MUTATION = gql`
  ${TASK_FIELDS}
  mutation ReleaseTask($id: ID!) {
    releaseTask(id: $id) {
      ...TaskFields
    }
  }
`

/** 任务变更实时订阅。 */
export const TASK_CHANGED_SUBSCRIPTION = gql`
  ${TASK_FIELDS}
  subscription TaskChanged {
    taskChanged {
      type
      task {
        ...TaskFields
      }
    }
  }
`

/** 任务状态变化钩子订阅（含认领时自动 todo->doing）。 */
export const TASK_STATUS_CHANGED_SUBSCRIPTION = gql`
  ${TASK_FIELDS}
  subscription TaskStatusChanged(
    $projectId: ID
    $from: TaskStatus
    $to: TaskStatus
    $reason: String
  ) {
    taskStatusChanged(projectId: $projectId, from: $from, to: $to, reason: $reason) {
      taskId
      projectId
      from
      to
      transition
      reason
      actorKind
      actorId
      actorName
      at
      task {
        ...TaskFields
      }
    }
  }
`
