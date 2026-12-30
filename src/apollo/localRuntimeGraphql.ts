/** 本地 CLI Runtime / daemon / 项目仓库绑定 GraphQL 文档。 */
import { gql } from '@apollo/client'

export const LOCAL_RUNTIME_FIELDS = gql`
  fragment LocalRuntimeFields on LocalRuntime {
    id
    name
    os
    arch
    online
    lastHeartbeatAt
    createdAt
    activeRunCount
    tools {
      tool
      version
      available
    }
  }
`

export const LOCAL_DAEMON_TOKEN_FIELDS = gql`
  fragment LocalDaemonTokenFields on LocalDaemonToken {
    id
    name
    tokenPrefix
    createdAt
    lastUsedAt
    revokedAt
  }
`

export const PROJECT_REPOSITORY_FIELDS = gql`
  fragment ProjectRepositoryFields on ProjectRepository {
    projectId
    repoUrl
    defaultBranch
    localPath
    updatedAt
  }
`

export const LOCAL_RUNTIMES_QUERY = gql`
  ${LOCAL_RUNTIME_FIELDS}
  query LocalRuntimes {
    localRuntimes {
      ...LocalRuntimeFields
    }
  }
`

export const LOCAL_DAEMON_TOKENS_QUERY = gql`
  ${LOCAL_DAEMON_TOKEN_FIELDS}
  query LocalDaemonTokens {
    localDaemonTokens {
      ...LocalDaemonTokenFields
    }
  }
`

export const CREATE_LOCAL_DAEMON_TOKEN_MUTATION = gql`
  ${LOCAL_DAEMON_TOKEN_FIELDS}
  mutation CreateLocalDaemonToken($input: CreateLocalDaemonTokenInput!) {
    createLocalDaemonToken(input: $input) {
      token
      tokenInfo {
        ...LocalDaemonTokenFields
      }
    }
  }
`

export const REVOKE_LOCAL_DAEMON_TOKEN_MUTATION = gql`
  mutation RevokeLocalDaemonToken($id: ID!) {
    revokeLocalDaemonToken(id: $id)
  }
`

export const PROJECT_REPOSITORIES_QUERY = gql`
  ${PROJECT_REPOSITORY_FIELDS}
  query ProjectRepositories {
    projectRepositories {
      ...ProjectRepositoryFields
    }
  }
`

export const PROJECT_REPOSITORY_QUERY = gql`
  ${PROJECT_REPOSITORY_FIELDS}
  query ProjectRepository($projectId: ID!) {
    projectRepository(projectId: $projectId) {
      ...ProjectRepositoryFields
    }
  }
`

export const SET_PROJECT_REPOSITORY_MUTATION = gql`
  ${PROJECT_REPOSITORY_FIELDS}
  mutation SetProjectRepository($input: SetProjectRepositoryInput!) {
    setProjectRepository(input: $input) {
      ...ProjectRepositoryFields
    }
  }
`

export const CLEAR_PROJECT_REPOSITORY_MUTATION = gql`
  mutation ClearProjectRepository($projectId: ID!) {
    clearProjectRepository(projectId: $projectId)
  }
`

export const STEER_LOCAL_RUN_MUTATION = gql`
  mutation SteerLocalRun($input: SteerLocalRunInput!) {
    steerLocalRun(input: $input)
  }
`

export const START_LOCAL_RUN_MUTATION = gql`
  mutation StartLocalRun($input: StartLocalRunInput!) {
    startLocalRun(input: $input) {
      taskStatus
      run {
        runId
        taskId
        role
        model
        lifecycleState
        executionMode
        runtimeId
        runtimeName
        cliTool
        baseBranch
        worktreeBranch
      }
    }
  }
`
