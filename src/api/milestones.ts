/**
 * 项目里程碑（Milestone）与项目健康更新（Project Update）客户端 API。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_MILESTONE_MUTATION,
  CREATE_PROJECT_UPDATE_MUTATION,
  DELETE_MILESTONE_MUTATION,
  DELETE_PROJECT_UPDATE_MUTATION,
  PROJECT_MILESTONES_QUERY,
  PROJECT_UPDATES_QUERY,
  UPDATE_MILESTONE_MUTATION,
} from '@/apollo/milestonesGraphql'
import type { Milestone, ProjectHealth, ProjectUpdate } from '@/domain/milestone'

export async function fetchProjectMilestones(projectId: string): Promise<Milestone[]> {
  const result = await apolloClient.query<{ projectMilestones: Milestone[] }, { projectId: string }>({
    query: PROJECT_MILESTONES_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.projectMilestones ?? []
}

export async function createMilestone(input: {
  projectId: string
  title: string
  description?: string
  targetDate?: string | null
  order?: number | null
}): Promise<Milestone> {
  const result = await apolloClient.mutate<{ createMilestone: Milestone }, { input: typeof input }>({
    mutation: CREATE_MILESTONE_MUTATION,
    variables: { input },
  })
  const milestone = result.data?.createMilestone
  if (!milestone) throw new Error('创建里程碑失败：服务端未返回结果')
  return milestone
}

export async function updateMilestone(input: {
  id: string
  title?: string
  description?: string
  targetDate?: string | null
  order?: number | null
  expectedVersion?: number
}): Promise<Milestone> {
  const result = await apolloClient.mutate<{ updateMilestone: Milestone }, { input: typeof input }>({
    mutation: UPDATE_MILESTONE_MUTATION,
    variables: { input },
  })
  const milestone = result.data?.updateMilestone
  if (!milestone) throw new Error('更新里程碑失败：服务端未返回结果')
  return milestone
}

export async function deleteMilestone(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteMilestone: boolean }, { id: string }>({
    mutation: DELETE_MILESTONE_MUTATION,
    variables: { id },
  })
}

export async function fetchProjectUpdates(projectId: string): Promise<ProjectUpdate[]> {
  const result = await apolloClient.query<{ projectUpdates: ProjectUpdate[] }, { projectId: string }>({
    query: PROJECT_UPDATES_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.projectUpdates ?? []
}

export async function createProjectUpdate(input: {
  projectId: string
  health: ProjectHealth
  body: string
}): Promise<ProjectUpdate> {
  const result = await apolloClient.mutate<
    { createProjectUpdate: ProjectUpdate },
    { input: typeof input }
  >({
    mutation: CREATE_PROJECT_UPDATE_MUTATION,
    variables: { input },
  })
  const update = result.data?.createProjectUpdate
  if (!update) throw new Error('发布项目更新失败：服务端未返回结果')
  return update
}

export async function deleteProjectUpdate(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteProjectUpdate: boolean }, { id: string }>({
    mutation: DELETE_PROJECT_UPDATE_MUTATION,
    variables: { id },
  })
}
