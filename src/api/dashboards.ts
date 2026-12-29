/**
 * Reporting Dashboard 客户端 API（Asana P1-10）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_DASHBOARD_MUTATION,
  DASHBOARD_DATA_QUERY,
  DASHBOARDS_QUERY,
  DELETE_DASHBOARD_MUTATION,
  UPDATE_DASHBOARD_MUTATION,
} from '@/apollo/dashboardsGraphql'

export interface DashboardWidget {
  id?: string
  title: string
  type: 'column' | 'line' | 'donut' | 'number' | 'burnUp' | 'lollipop'
  metric: 'taskCount' | 'completed' | 'overdue' | 'trackedMinutes' | 'estimateMinutes' | 'completionRate'
  groupBy: 'status' | 'priority' | 'bucket' | 'assignee' | 'project' | 'dueMonth' | 'none'
  projectId?: string | null
}
export interface Dashboard {
  id: string
  name: string
  description: string
  projectId: string | null
  widgets: DashboardWidget[]
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}
export interface DashboardWidgetData {
  widgetId: string
  title: string
  type: DashboardWidget['type']
  metric: string
  groupBy: string
  total: number
  series: Array<{ label: string; value: number }>
}
export interface DashboardData {
  generatedAt: string
  dashboardId: string
  name: string
  widgets: DashboardWidgetData[]
}

export async function fetchDashboards(projectId?: string | null): Promise<Dashboard[]> {
  const result = await apolloClient.query<{ dashboards: Dashboard[] }, { projectId?: string | null }>({
    query: DASHBOARDS_QUERY,
    variables: { projectId: projectId ?? null },
    fetchPolicy: 'network-only',
  })
  return result.data?.dashboards ?? []
}
export async function fetchDashboardData(id: string): Promise<DashboardData> {
  const result = await apolloClient.query<{ dashboardData: DashboardData }, { id: string }>({
    query: DASHBOARD_DATA_QUERY,
    variables: { id },
    fetchPolicy: 'network-only',
  })
  if (!result.data?.dashboardData) throw new Error('加载 Dashboard 数据失败')
  return result.data.dashboardData
}
export async function createDashboardApi(input: {
  name: string
  description?: string | null
  projectId?: string | null
  widgets?: DashboardWidget[]
}): Promise<Dashboard> {
  const result = await apolloClient.mutate<{ createDashboard: Dashboard }, { input: typeof input }>({
    mutation: CREATE_DASHBOARD_MUTATION,
    variables: { input },
  })
  if (!result.data?.createDashboard) throw new Error('创建 Dashboard 失败')
  return result.data.createDashboard
}
export async function updateDashboardApi(input: {
  id: string
  expectedVersion?: number
  name?: string
  description?: string
  widgets?: DashboardWidget[]
}): Promise<Dashboard> {
  const result = await apolloClient.mutate<{ updateDashboard: Dashboard }, { input: typeof input }>({
    mutation: UPDATE_DASHBOARD_MUTATION,
    variables: { input },
  })
  if (!result.data?.updateDashboard) throw new Error('更新 Dashboard 失败')
  return result.data.updateDashboard
}
export async function deleteDashboardApi(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteDashboard: boolean }, { id: string }>({
    mutation: DELETE_DASHBOARD_MUTATION,
    variables: { id },
  })
}
