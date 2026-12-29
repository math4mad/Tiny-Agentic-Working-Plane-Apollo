/**
 * Goals / OKR 客户端 API（Asana P1-9）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_GOAL_MUTATION,
  DELETE_GOAL_MUTATION,
  GOALS_QUERY,
  UPDATE_GOAL_MUTATION,
} from '@/apollo/goalsGraphql'

export interface KeyResult {
  id: string
  title: string
  current: number
  target: number
  unit: string
  percent?: number
}

export interface Goal {
  id: string
  title: string
  description: string
  status: 'draft' | 'active' | 'paused' | 'completed'
  priority: 'high' | 'medium' | 'low'
  ownerId: string | null
  periodStart: string | null
  periodEnd: string | null
  parentId: string | null
  projectIds: string[]
  milestoneIds: string[]
  initiativeIds: string[]
  progress: number
  keyResults: KeyResult[]
  createdAt: string
  updatedAt: string
  version: number
}

export interface GoalInput {
  title: string
  description?: string | null
  status?: Goal['status'] | null
  priority?: Goal['priority'] | null
  ownerId?: string | null
  periodStart?: string | null
  periodEnd?: string | null
  parentId?: string | null
  projectIds?: string[] | null
  milestoneIds?: string[] | null
  initiativeIds?: string[] | null
  keyResults?: Array<{ id?: string | null; title: string; current?: number | null; target: number; unit?: string | null }> | null
}

export async function fetchGoals(projectId?: string | null): Promise<Goal[]> {
  const result = await apolloClient.query<{ goals: Goal[] }, { projectId?: string | null }>({
    query: GOALS_QUERY,
    variables: { projectId: projectId ?? null },
    fetchPolicy: 'network-only',
  })
  return result.data?.goals ?? []
}

export async function createGoalApi(input: GoalInput): Promise<Goal> {
  const result = await apolloClient.mutate<{ createGoal: Goal }, { input: GoalInput }>({
    mutation: CREATE_GOAL_MUTATION,
    variables: { input },
  })
  const goal = result.data?.createGoal
  if (!goal) throw new Error('创建 Goal 失败')
  return goal
}

export async function updateGoalApi(
  input: Partial<GoalInput> & { id: string; expectedVersion?: number },
): Promise<Goal> {
  const result = await apolloClient.mutate<{ updateGoal: Goal }, { input: Partial<GoalInput> & { id: string; expectedVersion?: number } }>({
    mutation: UPDATE_GOAL_MUTATION,
    variables: { input },
  })
  const goal = result.data?.updateGoal
  if (!goal) throw new Error('更新 Goal 失败')
  return goal
}

export async function deleteGoalApi(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteGoal: boolean }, { id: string }>({
    mutation: DELETE_GOAL_MUTATION,
    variables: { id },
  })
}
