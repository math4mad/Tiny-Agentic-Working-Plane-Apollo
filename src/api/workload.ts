/**
 * Workload / Capacity 客户端 API（Asana P0-3）。
 */
import { apolloClient } from '@/apollo/client'
import {
  UPDATE_WORKLOAD_CAPACITY_MUTATION,
  WORKLOAD_CAPACITY_QUERY,
  WORKLOAD_QUERY,
} from '@/apollo/workloadGraphql'

export interface WorkloadTaskItem {
  taskId: string
  title: string
  status: 'open' | 'in_progress' | 'review' | 'completed'
  priority: 'high' | 'medium' | 'low'
  dueDate: string | null
  projectId: string | null
  estimate: string | null
  trackedMinutes: number
}

export interface WorkloadRow {
  assigneeId: string
  assigneeName: string
  taskCount: number
  openTaskCount: number
  overdueCount: number
  dueThisWeek: number
  trackedMinutes: number
  estimateMinutes: number
  loadMinutes: number
  capacityMinutes: number
  utilizationPercent: number
  tone: 'ok' | 'near' | 'over'
  tasks: WorkloadTaskItem[]
}

export interface WorkloadReport {
  generatedAt: string
  from: string | null
  to: string | null
  totalTrackedMinutes: number
  rows: WorkloadRow[]
}

export interface WorkloadCapacity {
  defaultWeeklyHours: number
  memberWeeklyHours: Record<string, number>
  updatedAt: string
}

export async function fetchWorkloadReport(input: {
  from?: string | null
  to?: string | null
  projectId?: string | null
} = {}): Promise<WorkloadReport> {
  const result = await apolloClient.query<
    { workload: WorkloadReport },
    { from?: string | null; to?: string | null; projectId?: string | null }
  >({
    query: WORKLOAD_QUERY,
    variables: {
      from: input.from ?? null,
      to: input.to ?? null,
      projectId: input.projectId ?? null,
    },
    fetchPolicy: 'network-only',
  })
  const report = result.data?.workload
  if (!report) throw new Error('加载工作负荷失败：服务端未返回结果')
  return report
}

export async function fetchWorkloadCapacity(): Promise<WorkloadCapacity> {
  const result = await apolloClient.query<{ workloadCapacity: WorkloadCapacity }>({
    query: WORKLOAD_CAPACITY_QUERY,
    fetchPolicy: 'network-only',
  })
  const capacity = result.data?.workloadCapacity
  if (!capacity) throw new Error('加载容量配置失败')
  return capacity
}

export async function updateWorkloadCapacity(input: {
  defaultWeeklyHours?: number | null
  memberWeeklyHours?: Record<string, number> | null
}): Promise<WorkloadCapacity> {
  const result = await apolloClient.mutate<
    { updateWorkloadCapacity: WorkloadCapacity },
    { input: { defaultWeeklyHours?: number | null; memberWeeklyHours?: Record<string, number> | null } }
  >({
    mutation: UPDATE_WORKLOAD_CAPACITY_MUTATION,
    variables: { input },
  })
  const capacity = result.data?.updateWorkloadCapacity
  if (!capacity) throw new Error('更新容量配置失败')
  return capacity
}
