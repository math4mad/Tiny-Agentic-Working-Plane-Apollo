/**
 * Project Update 草稿与提醒客户端 API（Asana P0-5）。
 */
import { apolloClient } from '@/apollo/client'
import {
  PROJECT_UPDATE_DRAFT_QUERY,
  PROJECT_UPDATE_REMINDER_QUERY,
  UPDATE_PROJECT_UPDATE_REMINDER_MUTATION,
} from '@/apollo/projectUpdateDraftGraphql'
import type { ProjectHealth } from '@/domain/milestone'

export interface ProjectUpdateDraft {
  projectId: string
  health: ProjectHealth
  body: string
  highlights: string[]
  generatedAt: string
  source: string
  stats: Record<string, number>
}

export interface ProjectUpdateReminder {
  projectId: string
  enabled: boolean
  cron: string
  timezone: string
  lastReminderKey: string | null
  lastRemindedAt: string | null
  updatedAt: string
}

export async function fetchProjectUpdateDraft(projectId: string): Promise<ProjectUpdateDraft> {
  const result = await apolloClient.query<
    { projectUpdateDraft: ProjectUpdateDraft },
    { projectId: string }
  >({
    query: PROJECT_UPDATE_DRAFT_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  const draft = result.data?.projectUpdateDraft
  if (!draft) throw new Error('生成项目更新草稿失败')
  return draft
}

export async function fetchProjectUpdateReminder(projectId: string): Promise<ProjectUpdateReminder> {
  const result = await apolloClient.query<
    { projectUpdateReminder: ProjectUpdateReminder },
    { projectId: string }
  >({
    query: PROJECT_UPDATE_REMINDER_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  const reminder = result.data?.projectUpdateReminder
  if (!reminder) throw new Error('加载项目更新提醒失败')
  return reminder
}

export async function updateProjectUpdateReminder(input: {
  projectId: string
  enabled?: boolean | null
  cron?: string | null
  timezone?: string | null
}): Promise<ProjectUpdateReminder> {
  const result = await apolloClient.mutate<
    { updateProjectUpdateReminder: ProjectUpdateReminder },
    { input: typeof input }
  >({
    mutation: UPDATE_PROJECT_UPDATE_REMINDER_MUTATION,
    variables: { input },
  })
  const reminder = result.data?.updateProjectUpdateReminder
  if (!reminder) throw new Error('更新项目更新提醒失败')
  return reminder
}
