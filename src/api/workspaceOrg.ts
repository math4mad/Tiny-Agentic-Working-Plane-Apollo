/**
 * 工作区组织信息 API（Area / Project，服务端按工作区存储并共享）。
 */
import { apolloClient } from '@/apollo/client'
import {
  ABANDON_PROJECT_BRANCH_MUTATION,
  CREATE_AREA_MUTATION,
  CREATE_PROJECT_BRANCH_MUTATION,
  CREATE_PROJECT_MUTATION,
  UPDATE_PROJECT_ESTIMATE_SYSTEM_MUTATION,
  UPDATE_PROJECT_OVERVIEW_MUTATION,
  WORKSPACE_ORG_QUERY,
} from '@/apollo/workspaceOrgGraphql'
import type { EstimateSystem } from '@/domain/estimate'
import type { Area, Project, WorkspaceOrganization } from '@/domain/workspace'

interface WorkspaceOrgData {
  workspaceOrg: WorkspaceOrganization
}

interface CreateAreaData {
  createArea: Area
}

interface CreateProjectData {
  createProject: Project
}

interface UpdateProjectOverviewData {
  updateProjectOverview: Project
}

/** 读取当前工作区的 Area / Project（直接走网络，确保切换工作区/多用户后最新）。 */
export async function fetchWorkspaceOrg(): Promise<WorkspaceOrganization> {
  const result = await apolloClient.query<WorkspaceOrgData>({
    query: WORKSPACE_ORG_QUERY,
    fetchPolicy: 'network-only',
  })
  const org = result.data?.workspaceOrg
  if (!org) throw new Error('读取工作区项目失败')
  return org
}

/** 新建 Area。 */
export async function createWorkspaceArea(name: string): Promise<Area> {
  const result = await apolloClient.mutate<CreateAreaData, { name: string }>({
    mutation: CREATE_AREA_MUTATION,
    variables: { name },
  })
  const area = result.data?.createArea
  if (!area) throw new Error('创建 Area 失败')
  return area
}

/** 新建 Project。 */
export async function createWorkspaceProject(input: {
  name: string
  areaId?: string | null
  description?: string | null
  estimateSystem?: EstimateSystem
}): Promise<Project> {
  const result = await apolloClient.mutate<CreateProjectData, { input: typeof input }>({
    mutation: CREATE_PROJECT_MUTATION,
    variables: { input },
  })
  const project = result.data?.createProject
  if (!project) throw new Error('创建项目失败')
  return project
}

/** 从 main 项目创建项目分支。 */
export async function createProjectBranch(input: {
  projectId: string
  name: string
  purpose?: string | null
  copyTasks?: boolean | null
  taskIds?: string[] | null
}): Promise<Project> {
  const result = await apolloClient.mutate<{ createProjectBranch: Project }, { input: typeof input }>({
    mutation: CREATE_PROJECT_BRANCH_MUTATION,
    variables: { input },
  })
  const project = result.data?.createProjectBranch
  if (!project) throw new Error('创建项目分支失败')
  return project
}

/** 放弃项目分支。 */
export async function abandonProjectBranch(id: string): Promise<Project> {
  const result = await apolloClient.mutate<{ abandonProjectBranch: Project }, { id: string }>({
    mutation: ABANDON_PROJECT_BRANCH_MUTATION,
    variables: { id },
  })
  const project = result.data?.abandonProjectBranch
  if (!project) throw new Error('放弃项目分支失败')
  return project
}

/** 更新项目 Overview 概览文字。 */
export async function updateProjectOverview(
  projectId: string,
  overview: string,
): Promise<Project> {
  const result = await apolloClient.mutate<
    UpdateProjectOverviewData,
    { projectId: string; overview: string }
  >({
    mutation: UPDATE_PROJECT_OVERVIEW_MUTATION,
    variables: { projectId, overview },
  })
  const project = result.data?.updateProjectOverview
  if (!project) throw new Error('保存项目概览失败')
  return project
}

/** 更新项目级 Estimate 估算系统。 */
export async function updateProjectEstimateSystem(
  projectId: string,
  estimateSystem: EstimateSystem,
): Promise<Project> {
  const result = await apolloClient.mutate<
    { updateProjectEstimateSystem: Project },
    { projectId: string; estimateSystem: EstimateSystem }
  >({
    mutation: UPDATE_PROJECT_ESTIMATE_SYSTEM_MUTATION,
    variables: { projectId, estimateSystem },
  })
  const project = result.data?.updateProjectEstimateSystem
  if (!project) throw new Error('保存估算系统失败')
  return project
}
