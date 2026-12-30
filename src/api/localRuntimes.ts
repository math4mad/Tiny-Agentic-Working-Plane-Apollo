/** 本地 Runtime / daemon / 项目仓库绑定 API（客户端契约层）。 */
import { apolloClient } from '@/apollo/client'
import {
  CLEAR_PROJECT_REPOSITORY_MUTATION,
  CREATE_LOCAL_DAEMON_TOKEN_MUTATION,
  LOCAL_DAEMON_TOKENS_QUERY,
  LOCAL_RUNTIMES_QUERY,
  PROJECT_REPOSITORIES_QUERY,
  PROJECT_REPOSITORY_QUERY,
  REVOKE_LOCAL_DAEMON_TOKEN_MUTATION,
  SET_PROJECT_REPOSITORY_MUTATION,
  START_LOCAL_RUN_MUTATION,
  STEER_LOCAL_RUN_MUTATION,
} from '@/apollo/localRuntimeGraphql'
import type {
  LocalDaemonTokenView,
  LocalRuntimeView,
  ProjectRepositoryBinding,
} from '@/domain/localRuntime'

export async function fetchLocalRuntimes(): Promise<LocalRuntimeView[]> {
  const result = await apolloClient.query<{ localRuntimes: LocalRuntimeView[] }>({
    query: LOCAL_RUNTIMES_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.localRuntimes ?? []
}

export async function fetchLocalDaemonTokens(): Promise<LocalDaemonTokenView[]> {
  const result = await apolloClient.query<{ localDaemonTokens: LocalDaemonTokenView[] }>({
    query: LOCAL_DAEMON_TOKENS_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.localDaemonTokens ?? []
}

export async function createLocalDaemonToken(
  name: string,
): Promise<{ token: string; tokenInfo: LocalDaemonTokenView }> {
  const result = await apolloClient.mutate<{
    createLocalDaemonToken: { token: string; tokenInfo: LocalDaemonTokenView }
  }>({
    mutation: CREATE_LOCAL_DAEMON_TOKEN_MUTATION,
    variables: { input: { name } },
  })
  const created = result.data?.createLocalDaemonToken
  if (!created) throw new Error('创建 daemon Token 失败')
  return created
}

export async function revokeLocalDaemonToken(id: string): Promise<boolean> {
  const result = await apolloClient.mutate<{ revokeLocalDaemonToken: boolean }>({
    mutation: REVOKE_LOCAL_DAEMON_TOKEN_MUTATION,
    variables: { id },
  })
  return result.data?.revokeLocalDaemonToken === true
}

export async function fetchProjectRepositories(): Promise<ProjectRepositoryBinding[]> {
  const result = await apolloClient.query<{ projectRepositories: ProjectRepositoryBinding[] }>({
    query: PROJECT_REPOSITORIES_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.projectRepositories ?? []
}

export async function fetchProjectRepository(
  projectId: string,
): Promise<ProjectRepositoryBinding | null> {
  const result = await apolloClient.query<{
    projectRepository: ProjectRepositoryBinding | null
  }>({
    query: PROJECT_REPOSITORY_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.projectRepository ?? null
}

export async function setProjectRepository(input: {
  projectId: string
  repoUrl: string
  defaultBranch?: string | null
  localPath?: string | null
}): Promise<ProjectRepositoryBinding> {
  const result = await apolloClient.mutate<{
    setProjectRepository: ProjectRepositoryBinding
  }>({
    mutation: SET_PROJECT_REPOSITORY_MUTATION,
    variables: { input },
  })
  const binding = result.data?.setProjectRepository
  if (!binding) throw new Error('保存仓库绑定失败')
  return binding
}

export async function clearProjectRepository(projectId: string): Promise<boolean> {
  const result = await apolloClient.mutate<{ clearProjectRepository: boolean }>({
    mutation: CLEAR_PROJECT_REPOSITORY_MUTATION,
    variables: { projectId },
  })
  return result.data?.clearProjectRepository === true
}

export interface LocalRunStarted {
  taskStatus: string
  run: {
    runId: string
    taskId: string
    role: string
    model: string
    lifecycleState: string
    executionMode: string
    runtimeId: string | null
    runtimeName: string | null
    cliTool: string | null
    baseBranch: string | null
    worktreeBranch: string | null
  }
}

export async function startLocalRun(input: {
  taskId: string
  runtimeId: string
  cliTool: string
  extraInstructions?: string | null
}): Promise<LocalRunStarted> {
  const result = await apolloClient.mutate<{ startLocalRun: LocalRunStarted }>({
    mutation: START_LOCAL_RUN_MUTATION,
    variables: { input },
  })
  const started = result.data?.startLocalRun
  if (!started) throw new Error('启动本地运行失败')
  return started
}

/** 向运行中的本地 pi 运行发送纠偏指令（Steering）。 */
export async function steerLocalRun(runId: string, message: string): Promise<boolean> {
  const result = await apolloClient.mutate<{ steerLocalRun: boolean }>({
    mutation: STEER_LOCAL_RUN_MUTATION,
    variables: { input: { runId, message } },
  })
  return result.data?.steerLocalRun === true
}
