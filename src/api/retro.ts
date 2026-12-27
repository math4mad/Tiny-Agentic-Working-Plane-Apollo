/**
 * Retro 复盘沉淀 API（客户端契约层，Apollo Client）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_RETRO_ENTRY_MUTATION,
  DELETE_RETRO_ENTRY_MUTATION,
  RETRO_ENTRIES_QUERY,
  UPDATE_RETRO_ENTRY_MUTATION,
} from '@/apollo/projectViewsGraphql'
import type {
  RetroCreateInput,
  RetroEntry,
  RetroUpdateInput,
} from '@/shared/retroApi'

interface RetroListData {
  retroEntries: RetroEntry[]
}

interface RetroMutationData {
  createRetroEntry?: RetroEntry
  updateRetroEntry?: RetroEntry
}

/** 读取项目的复盘沉淀列表。 */
export async function fetchRetroEntries(projectId: string): Promise<RetroEntry[]> {
  const result = await apolloClient.query<RetroListData, { projectId: string }>({
    query: RETRO_ENTRIES_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.retroEntries ?? []
}

/** 新建复盘沉淀条目。 */
export async function createRetroEntry(input: RetroCreateInput): Promise<RetroEntry> {
  const result = await apolloClient.mutate<RetroMutationData, { input: RetroCreateInput }>({
    mutation: CREATE_RETRO_ENTRY_MUTATION,
    variables: { input },
  })
  const entry = result.data?.createRetroEntry
  if (!entry) throw new Error('新建复盘条目失败：服务端未返回结果')
  return entry
}

/** 更新复盘沉淀条目。 */
export async function updateRetroEntry(input: RetroUpdateInput): Promise<RetroEntry> {
  const result = await apolloClient.mutate<RetroMutationData, { input: RetroUpdateInput }>({
    mutation: UPDATE_RETRO_ENTRY_MUTATION,
    variables: { input },
  })
  const entry = result.data?.updateRetroEntry
  if (!entry) throw new Error('更新复盘条目失败：服务端未返回结果')
  return entry
}

/** 删除复盘沉淀条目。 */
export async function deleteRetroEntry(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteRetroEntry: boolean }, { id: string }>({
    mutation: DELETE_RETRO_ENTRY_MUTATION,
    variables: { id },
  })
}
