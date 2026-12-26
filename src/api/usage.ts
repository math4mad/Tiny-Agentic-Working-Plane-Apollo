/**
 * 用量账本 API（客户端契约层）：通过 Apollo Client 读取模型调用用量与成本估算。
 */
import { apolloClient } from '@/apollo/client'
import {
  EXPORT_USAGE_CSV_QUERY,
  USAGE_CALLS_QUERY,
  USAGE_META_QUERY,
  USAGE_OVERVIEW_QUERY,
} from '@/apollo/usageGraphql'

export interface UsageFilterInput {
  from?: string | null
  to?: string | null
  days?: number | null
  projectId?: string | null
  taskId?: string | null
  role?: string | null
  provider?: string | null
  model?: string | null
  status?: 'success' | 'failed' | 'cancelled' | null
  runId?: string | null
}

export interface UsageBucket {
  calls: number
  successCalls: number
  failedCalls: number
  cancelledCalls: number
  durationMs: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  totalTokens: number
  pricedCalls: number
  unpricedCalls: number
  noUsageCalls: number
  estimatedCostUsd: number
}

export interface UsageBreakdownRow {
  key: string
  label: string
  bucket: UsageBucket
}

export interface UsageSeriesPoint {
  date: string
  bucket: UsageBucket
}

export interface UsageSummary {
  totals: UsageBucket
  byProject: UsageBreakdownRow[]
  byTask: UsageBreakdownRow[]
  byRole: UsageBreakdownRow[]
  byModel: UsageBreakdownRow[]
  byProvider: UsageBreakdownRow[]
}

export interface UsageRecord {
  id: string
  workspaceId: string
  projectId: string | null
  taskId: string | null
  runId: string
  role: string
  actorName: string
  provider: string
  model: string
  status: 'success' | 'failed' | 'cancelled'
  startedAt: string
  finishedAt: string
  durationMs: number
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  reasoningTokens: number | null
  totalTokens: number | null
  usageSource: string
  pricingStatus: 'priced' | 'unpriced' | 'no_usage'
  estimatedCostUsd: number | null
  currency: string | null
  pricingVersion: string | null
  errorSummary: string | null
  createdAt: string
}

export interface UsageCallPage {
  total: number
  limit: number
  offset: number
  records: UsageRecord[]
}

export interface UsageMeta {
  pricingVersion: string
  pricingConfigured: boolean
  currency: string
  retentionDays: number
  maxRecords: number
}

export interface UsageOverview {
  summary: UsageSummary
  points: UsageSeriesPoint[]
}

interface UsageOverviewData {
  usageSummary: UsageSummary
  usageSeries: { points: UsageSeriesPoint[] }
}

interface UsageCallsData {
  usageCalls: UsageCallPage
}

interface UsageMetaData {
  usageMeta: UsageMeta
}

interface ExportUsageCsvData {
  exportUsageCsv: string
}

/** 读取用量汇总、五维分组与每日趋势。 */
export async function fetchUsageOverview(filter: UsageFilterInput): Promise<UsageOverview> {
  const result = await apolloClient.query<UsageOverviewData, { filter: UsageFilterInput }>({
    query: USAGE_OVERVIEW_QUERY,
    variables: { filter },
    fetchPolicy: 'network-only',
  })
  const summary = result.data?.usageSummary
  if (!summary) throw new Error('用量汇总为空')
  return {
    summary,
    points: result.data?.usageSeries?.points ?? [],
  }
}

/** 分页读取用量调用明细。 */
export async function fetchUsageCalls(
  filter: UsageFilterInput,
  limit = 20,
  offset = 0,
): Promise<UsageCallPage> {
  const result = await apolloClient.query<UsageCallsData, { filter: UsageFilterInput; limit: number; offset: number }>({
    query: USAGE_CALLS_QUERY,
    variables: { filter, limit, offset },
    fetchPolicy: 'network-only',
  })
  return (
    result.data?.usageCalls ?? {
      total: 0,
      limit,
      offset,
      records: [],
    }
  )
}

/** 读取账本与定价表元信息。 */
export async function fetchUsageMeta(): Promise<UsageMeta> {
  const result = await apolloClient.query<UsageMetaData>({
    query: USAGE_META_QUERY,
    fetchPolicy: 'network-only',
  })
  const meta = result.data?.usageMeta
  if (!meta) throw new Error('用量元信息为空')
  return meta
}

/** 导出当前筛选条件的用量明细 CSV 文本。 */
export async function exportUsageCsv(filter: UsageFilterInput): Promise<string> {
  const result = await apolloClient.query<ExportUsageCsvData, { filter: UsageFilterInput }>({
    query: EXPORT_USAGE_CSV_QUERY,
    variables: { filter },
    fetchPolicy: 'network-only',
  })
  return result.data?.exportUsageCsv ?? ''
}
