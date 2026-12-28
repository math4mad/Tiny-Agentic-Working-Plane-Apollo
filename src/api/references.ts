/**
 * References 参考资料 API（客户端契约层，Apollo Client）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CLIP_REFERENCE_MUTATION,
  CREATE_REFERENCE_MUTATION,
  DELETE_REFERENCE_MUTATION,
  REFERENCE_ENTRIES_QUERY,
  UPDATE_REFERENCE_MUTATION,
} from '@/apollo/projectViewsGraphql'
import type {
  ReferenceCreateInput,
  ReferenceEntry,
  ReferenceUpdateInput,
} from '@/shared/referencesApi'

interface ReferenceListData {
  referenceEntries: ReferenceEntry[]
}

interface ReferenceMutationData {
  createReference?: ReferenceEntry
  updateReference?: ReferenceEntry
}

/** 读取项目的参考资料列表。 */
export async function fetchReferenceEntries(projectId: string): Promise<ReferenceEntry[]> {
  const result = await apolloClient.query<ReferenceListData, { projectId: string }>({
    query: REFERENCE_ENTRIES_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.referenceEntries ?? []
}

/** 抓取参考资料网页正文并保存为固定站内 Markdown 快照。 */
export async function clipReference(id: string): Promise<ReferenceEntry> {
  const result = await apolloClient.mutate<
    { clipReference?: ReferenceEntry },
    { id: string }
  >({
    mutation: CLIP_REFERENCE_MUTATION,
    variables: { id },
  })
  const entry = result.data?.clipReference
  if (!entry) throw new Error('抓取网页上下文失败：服务端未返回结果')
  return entry
}

/** 新建参考资料。 */
export async function createReference(input: ReferenceCreateInput): Promise<ReferenceEntry> {
  const result = await apolloClient.mutate<
    ReferenceMutationData,
    { input: ReferenceCreateInput }
  >({
    mutation: CREATE_REFERENCE_MUTATION,
    variables: { input },
  })
  const entry = result.data?.createReference
  if (!entry) throw new Error('新建参考资料失败：服务端未返回结果')
  return entry
}

/** 更新参考资料。 */
export async function updateReference(input: ReferenceUpdateInput): Promise<ReferenceEntry> {
  const result = await apolloClient.mutate<
    ReferenceMutationData,
    { input: ReferenceUpdateInput }
  >({
    mutation: UPDATE_REFERENCE_MUTATION,
    variables: { input },
  })
  const entry = result.data?.updateReference
  if (!entry) throw new Error('更新参考资料失败：服务端未返回结果')
  return entry
}

/** 删除参考资料。 */
export async function deleteReference(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteReference: boolean }, { id: string }>({
    mutation: DELETE_REFERENCE_MUTATION,
    variables: { id },
  })
}
