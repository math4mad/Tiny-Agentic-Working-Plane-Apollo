/**
 * RAG 知识检索（LightRAG）客户端 API：状态 / 同步 / 检索。
 */
import { gql } from '@apollo/client'
import { apolloClient } from '@/apollo/client'
import type { RagSearchResult, RagStatus, RagSyncResult } from '@/domain/rag'

const RAG_STATUS_QUERY = gql`
  query RagStatus {
    ragStatus {
      enabled
      available
      reason
      baseUrl
      lastSyncAt
      total
      indexed
      pending
      failed
      entries {
        sourceUri
        kind
        sourceId
        projectId
        title
        fileSource
        status
        error
        lightragDocId
        trackId
        indexedAt
        updatedAt
      }
    }
  }
`

const RAG_SEARCH_QUERY = gql`
  query RagSearch($query: String!, $mode: String, $limit: Int) {
    ragSearch(query: $query, mode: $mode, limit: $limit) {
      query
      answer
      mode
      usedLightRag
      fallbackReason
      responseTimeMs
      citations {
        referenceId
        uri
        kind
        id
        title
        snippet
        projectId
      }
    }
  }
`

const RAG_SYNC_MUTATION = gql`
  mutation RagSync($force: Boolean) {
    ragSync(force: $force) {
      total
      indexed
      queued
      failed
      removed
      unchanged
      lastSyncAt
    }
  }
`

export async function fetchRagStatus(): Promise<RagStatus> {
  const result = await apolloClient.query<{ ragStatus: RagStatus }, Record<string, never>>({
    query: RAG_STATUS_QUERY,
    fetchPolicy: 'network-only',
  })
  if (!result.data?.ragStatus) throw new Error('读取 RAG 状态失败：服务端未返回结果')
  return result.data.ragStatus
}

export async function searchKnowledge(
  query: string,
  options: { mode?: string | null; limit?: number | null } = {},
): Promise<RagSearchResult> {
  const result = await apolloClient.query<
    { ragSearch: RagSearchResult },
    { query: string; mode: string | null; limit: number | null }
  >({
    query: RAG_SEARCH_QUERY,
    variables: { query, mode: options.mode ?? null, limit: options.limit ?? null },
    fetchPolicy: 'network-only',
  })
  if (!result.data?.ragSearch) throw new Error('知识检索失败：服务端未返回结果')
  return result.data.ragSearch
}

export async function syncRagIndex(force = false): Promise<RagSyncResult> {
  const result = await apolloClient.mutate<{ ragSync: RagSyncResult }, { force: boolean }>({
    mutation: RAG_SYNC_MUTATION,
    variables: { force },
  })
  if (!result.data?.ragSync) throw new Error('同步 RAG 索引失败：服务端未返回结果')
  return result.data.ragSync
}
