/**
 * 项目时间线 / 甘特图客户端 API（Asana P1-12）。
 */
import { apolloClient } from '@/apollo/client'
import { PROJECT_TIMELINE_QUERY, RESCHEDULE_TIMELINE_TASK_MUTATION } from '@/apollo/timelineGraphql'

export interface TimelineBar {
  taskId: string
  title: string
  status: string
  priority: string
  projectId: string | null
  assigneeId: string | null
  startDate: string
  endDate: string
  dueDate: string | null
  milestoneId: string | null
  isOverdue: boolean
  dependencies: string[]
  blockedByOpen: string[]
}
export interface TimelineReport {
  generatedAt: string
  startDate: string | null
  endDate: string | null
  today: string
  bars: TimelineBar[]
  edges: Array<{ fromTaskId: string; toTaskId: string; crossProject: boolean }>
  milestones: Array<{ id: string; title: string; targetDate: string | null; projectId: string; progressPercent: number }>
}

export async function fetchProjectTimeline(projectId: string): Promise<TimelineReport> {
  const result = await apolloClient.query<{ projectTimeline: TimelineReport }, { projectId: string }>({
    query: PROJECT_TIMELINE_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  if (!result.data?.projectTimeline) throw new Error('加载项目时间线失败')
  return result.data.projectTimeline
}

export async function rescheduleTimelineTask(input: {
  taskId: string
  dueDate: string | null
  expectedVersion?: number
}): Promise<void> {
  await apolloClient.mutate({
    mutation: RESCHEDULE_TIMELINE_TASK_MUTATION,
    variables: input,
  })
}
