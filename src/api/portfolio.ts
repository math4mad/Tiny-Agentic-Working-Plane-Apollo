/**
 * Portfolio / Program 组合视图客户端 API（Asana P1-8）。
 */
import { apolloClient } from '@/apollo/client'
import { PORTFOLIO_INITIATIVES_QUERY, PORTFOLIO_QUERY } from '@/apollo/portfolioGraphql'

export interface PortfolioProjectSummary {
  projectId: string
  name: string
  areaName: string | null
  kind: string
  health: 'on_track' | 'at_risk' | 'off_track' | null
  progressPercent: number
  totalTasks: number
  doneTasks: number
  activeTasks: number
  overdueTasks: number
  highPriorityTasks: number
  milestoneCount: number
  milestonesDone: number
  trackedMinutes: number
  estimateMinutes: number
  latestUpdateAt: string | null
  latestUpdateBody: string | null
}

export interface PortfolioReport {
  generatedAt: string
  initiativeId: string | null
  projectCount: number
  totalTasks: number
  doneTasks: number
  overdueTasks: number
  totalTrackedMinutes: number
  totalEstimateMinutes: number
  projects: PortfolioProjectSummary[]
}

export interface InitiativeOption {
  id: string
  title: string
  status: string
}

export async function fetchPortfolio(input: { initiativeId?: string | null } = {}): Promise<PortfolioReport> {
  const result = await apolloClient.query<
    { portfolio: PortfolioReport },
    { initiativeId?: string | null }
  >({
    query: PORTFOLIO_QUERY,
    variables: { initiativeId: input.initiativeId ?? null },
    fetchPolicy: 'network-only',
  })
  if (!result.data?.portfolio) throw new Error('加载组合视图失败')
  return result.data.portfolio
}

export async function fetchPortfolioInitiatives(): Promise<InitiativeOption[]> {
  const result = await apolloClient.query<{ initiatives: InitiativeOption[] }>({
    query: PORTFOLIO_INITIATIVES_QUERY,
    fetchPolicy: 'network-only',
  })
  return result.data?.initiatives ?? []
}
