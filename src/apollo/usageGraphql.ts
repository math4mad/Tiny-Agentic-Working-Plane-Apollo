/**
 * 用量账本（Usage Ledger）GraphQL 文档：
 * 汇总/趋势/分组/调用明细/CSV 导出/元信息。
 */
import { gql } from '@apollo/client'

const USAGE_BUCKET_FIELDS = gql`
  fragment UsageBucketFields on UsageBucket {
    calls
    successCalls
    failedCalls
    cancelledCalls
    durationMs
    inputTokens
    outputTokens
    cacheReadTokens
    cacheWriteTokens
    reasoningTokens
    totalTokens
    pricedCalls
    unpricedCalls
    noUsageCalls
    estimatedCostUsd
  }
`

const USAGE_BREAKDOWN_FIELDS = gql`
  fragment UsageBreakdownRowFields on UsageBreakdownRow {
    key
    label
    bucket {
      ...UsageBucketFields
    }
  }
`

const USAGE_RECORD_FIELDS = gql`
  fragment UsageRecordFields on UsageRecord {
    id
    workspaceId
    projectId
    taskId
    runId
    role
    actorName
    provider
    model
    status
    startedAt
    finishedAt
    durationMs
    inputTokens
    outputTokens
    cacheReadTokens
    cacheWriteTokens
    reasoningTokens
    totalTokens
    usageSource
    pricingStatus
    estimatedCostUsd
    currency
    pricingVersion
    errorSummary
    createdAt
  }
`

/** 汇总 + 五维分组 + 每日趋势。 */
export const USAGE_OVERVIEW_QUERY = gql`
  ${USAGE_BUCKET_FIELDS}
  ${USAGE_BREAKDOWN_FIELDS}
  query UsageOverview($filter: UsageFilterInput) {
    usageSummary(filter: $filter) {
      totals {
        ...UsageBucketFields
      }
      byProject {
        ...UsageBreakdownRowFields
      }
      byTask {
        ...UsageBreakdownRowFields
      }
      byRole {
        ...UsageBreakdownRowFields
      }
      byModel {
        ...UsageBreakdownRowFields
      }
      byProvider {
        ...UsageBreakdownRowFields
      }
    }
    usageSeries(filter: $filter) {
      points {
        date
        bucket {
          ...UsageBucketFields
        }
      }
    }
  }
`

/** 分页调用明细。 */
export const USAGE_CALLS_QUERY = gql`
  ${USAGE_RECORD_FIELDS}
  query UsageCalls($filter: UsageFilterInput, $limit: Int, $offset: Int) {
    usageCalls(filter: $filter, limit: $limit, offset: $offset) {
      total
      limit
      offset
      records {
        ...UsageRecordFields
      }
    }
  }
`

/** 账本与定价表元信息。 */
export const USAGE_META_QUERY = gql`
  query UsageMeta {
    usageMeta {
      pricingVersion
      pricingConfigured
      currency
      retentionDays
      maxRecords
    }
  }
`

/** 导出当前筛选条件下的 CSV。 */
export const EXPORT_USAGE_CSV_QUERY = gql`
  query ExportUsageCsv($filter: UsageFilterInput) {
    exportUsageCsv(filter: $filter)
  }
`
