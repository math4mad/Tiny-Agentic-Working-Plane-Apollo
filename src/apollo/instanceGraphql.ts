import { gql } from '@apollo/client'

const AUDIT_EVENT_FIELDS = gql`
  fragment AuditEventFields on AuditEvent {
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
`

/** 实例概览指标。 */
export const INSTANCE_OVERVIEW_QUERY = gql`
  query InstanceOverview {
    instanceOverview {
      totalUsers
      activeUsers
      disabledUsers
      instanceOwnerCount
      totalWorkspaces
      archivedWorkspaces
      totalAgentTokens
      ownerlessAgentTokens
      totalAgentRuns
      agentRunsLast24h
      registration
      autoJoinDefaultWorkspace
      modelConfig {
        source
        configPath
        provider
        model
        apiKeyEnv
        apiKeyConfigured
        detail
      }
    }
  }
`

/** 实例全部账号。 */
export const INSTANCE_USERS_QUERY = gql`
  query InstanceUsers {
    instanceUsers {
      id
      username
      name
      role
      createdAt
      disabledAt
      sessionCount
      lastActiveAt
      workspaceCount
      agentTokenCount
    }
  }
`

/** 实例全部工作区元数据。 */
export const INSTANCE_WORKSPACES_QUERY = gql`
  query InstanceWorkspaces {
    instanceWorkspaces {
      id
      name
      isDefault
      ownerId
      ownerName
      memberCount
      adminCount
      agentTokenCount
      archivedAt
      createdAt
    }
  }
`

/** 实例 Agent Fleet（跨工作区 Token 元数据）。 */
export const INSTANCE_AGENT_TOKENS_QUERY = gql`
  query InstanceAgentTokens {
    instanceAgentTokens {
      id
      workspaceId
      workspaceName
      name
      modelId
      description
      scopes
      createdAt
      createdBy
      createdByName
      lastUsedAt
      ownerless
    }
  }
`

/** 实例审计日志。 */
export const INSTANCE_AUDIT_LOG_QUERY = gql`
  ${AUDIT_EVENT_FIELDS}
  query InstanceAuditLog($action: String, $workspaceId: ID, $targetId: String, $limit: Int, $offset: Int) {
    instanceAuditLog(
      action: $action
      workspaceId: $workspaceId
      targetId: $targetId
      limit: $limit
      offset: $offset
    ) {
      total
      events {
        ...AuditEventFields
      }
    }
  }
`

/** 实例设置。 */
export const INSTANCE_SETTINGS_QUERY = gql`
  query InstanceSettings {
    instanceSettings {
      registration
      autoJoinDefaultWorkspace
    }
  }
`

/** 修改账号实例角色（仅实例所有者）。 */
export const SET_USER_ROLE_MUTATION = gql`
  mutation SetUserRole($userId: ID!, $role: UserRole!) {
    setUserRole(userId: $userId, role: $role) {
      id
      role
      isInstanceAdmin
    }
  }
`

/** 禁用 / 启用账号。 */
export const SET_USER_DISABLED_MUTATION = gql`
  mutation SetUserDisabled($userId: ID!, $disabled: Boolean!) {
    setUserDisabled(userId: $userId, disabled: $disabled) {
      id
      disabledAt
    }
  }
`

/** 强制下线账号。 */
export const FORCE_LOGOUT_USER_MUTATION = gql`
  mutation ForceLogoutUser($userId: ID!) {
    forceLogoutUser(userId: $userId)
  }
`

/** 重置账号密码（返回一次性临时密码）。 */
export const RESET_USER_PASSWORD_MUTATION = gql`
  mutation ResetUserPassword($userId: ID!) {
    resetUserPassword(userId: $userId)
  }
`

/** 实例管理台应急吊销 Agent Token。 */
export const REVOKE_AGENT_TOKEN_AS_ADMIN_MUTATION = gql`
  mutation RevokeAgentTokenAsAdmin($id: ID!) {
    revokeAgentTokenAsAdmin(id: $id)
  }
`

/** 更新实例设置（仅实例所有者）。 */
export const UPDATE_INSTANCE_SETTINGS_MUTATION = gql`
  mutation UpdateInstanceSettings($input: UpdateInstanceSettingsInput!) {
    updateInstanceSettings(input: $input) {
      registration
      autoJoinDefaultWorkspace
    }
  }
`
