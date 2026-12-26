import { gql } from '@apollo/client'

const POLICY_FIELDS = gql`
  fragment WorkspaceAgentPolicyFields on WorkspaceAgentPolicy {
    exists
    allowedModels
    defaultModel
    roleModels {
      role
      model
    }
    roleMaxSteps {
      role
      maxSteps
    }
    disabledRoles
    approvedTools
    perRoleApprovedTools {
      role
      tools
    }
    instanceApprovedTools
  }
`

/** 当前工作区 Agent 策略。 */
export const WORKSPACE_AGENT_POLICY_QUERY = gql`
  ${POLICY_FIELDS}
  query WorkspaceAgentPolicy {
    workspaceAgentPolicy {
      ...WorkspaceAgentPolicyFields
    }
  }
`

/** 更新当前工作区 Agent 策略。 */
export const UPDATE_WORKSPACE_AGENT_POLICY_MUTATION = gql`
  ${POLICY_FIELDS}
  mutation UpdateWorkspaceAgentPolicy($input: WorkspaceAgentPolicyInput!) {
    updateWorkspaceAgentPolicy(input: $input) {
      ...WorkspaceAgentPolicyFields
    }
  }
`

const RUN_RECORD_FIELDS = gql`
  fragment AgentRunRecordFields on AgentRunRecord {
    runId
    taskId
    role
    actorName
    model
    status
    startedAt
    endedAt
    durationMs
    totalTokens
    error
    modelSource
    roleTemplateVersion
  }
`

const STATS_BUCKET_FIELDS = gql`
  fragment AgentStatsBucketFields on AgentStatsBucket {
    runs
    completed
    failed
    cancelled
    durationMs
    inputTokens
    outputTokens
  }
`

/** 当前工作区 Agent 运行看板。 */
export const WORKSPACE_AGENT_STATS_QUERY = gql`
  ${RUN_RECORD_FIELDS}
  ${STATS_BUCKET_FIELDS}
  query WorkspaceAgentStats($days: Int) {
    workspaceAgentStats(days: $days) {
      totals {
        ...AgentStatsBucketFields
      }
      byRole {
        key
        stats {
          ...AgentStatsBucketFields
        }
      }
      byModel {
        key
        stats {
          ...AgentStatsBucketFields
        }
      }
      byDay {
        key
        stats {
          ...AgentStatsBucketFields
        }
      }
      periodDays
      recentRuns {
        ...AgentRunRecordFields
      }
    }
  }
`

/** 当前工作区审计日志。 */
export const WORKSPACE_AUDIT_LOG_QUERY = gql`
  query WorkspaceAuditLog($action: String, $limit: Int, $offset: Int) {
    workspaceAuditLog(action: $action, limit: $limit, offset: $offset) {
      total
      events {
        id
        at
        actorId
        actorName
        actorKind
        action
        targetType
        targetId
        workspaceId
        detail
      }
    }
  }
`

const WORKSPACE_SUMMARY_FIELDS = gql`
  fragment WorkspaceAdminSummaryFields on WorkspaceSummary {
    id
    name
    isDefault
    ownerId
    createdAt
    admins
    archivedAt
  }
`

/** 设置工作区成员角色（admin / member；仅所有者）。 */
export const UPDATE_WORKSPACE_MEMBER_ROLE_MUTATION = gql`
  ${WORKSPACE_SUMMARY_FIELDS}
  mutation UpdateWorkspaceMemberRole($workspaceId: ID!, $userId: ID!, $role: WorkspaceMemberRole!) {
    updateWorkspaceMemberRole(workspaceId: $workspaceId, userId: $userId, role: $role) {
      ...WorkspaceAdminSummaryFields
    }
  }
`

/** 移除工作区成员。 */
export const REMOVE_WORKSPACE_MEMBER_MUTATION = gql`
  ${WORKSPACE_SUMMARY_FIELDS}
  mutation RemoveWorkspaceMember($workspaceId: ID!, $userId: ID!) {
    removeWorkspaceMember(workspaceId: $workspaceId, userId: $userId) {
      ...WorkspaceAdminSummaryFields
    }
  }
`

/** 转让工作区所有权。 */
export const TRANSFER_WORKSPACE_OWNERSHIP_MUTATION = gql`
  ${WORKSPACE_SUMMARY_FIELDS}
  mutation TransferWorkspaceOwnership($workspaceId: ID!, $newOwnerId: ID!) {
    transferWorkspaceOwnership(workspaceId: $workspaceId, newOwnerId: $newOwnerId) {
      ...WorkspaceAdminSummaryFields
    }
  }
`

/** 归档工作区。 */
export const ARCHIVE_WORKSPACE_MUTATION = gql`
  ${WORKSPACE_SUMMARY_FIELDS}
  mutation ArchiveWorkspace($workspaceId: ID!) {
    archiveWorkspace(workspaceId: $workspaceId) {
      ...WorkspaceAdminSummaryFields
    }
  }
`

/** 恢复已归档工作区。 */
export const RESTORE_WORKSPACE_MUTATION = gql`
  ${WORKSPACE_SUMMARY_FIELDS}
  mutation RestoreWorkspace($workspaceId: ID!) {
    restoreWorkspace(workspaceId: $workspaceId) {
      ...WorkspaceAdminSummaryFields
    }
  }
`
