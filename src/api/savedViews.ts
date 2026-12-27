/**
 * 自定义保存视图（Saved View）客户端 API。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_SAVED_VIEW_MUTATION,
  DELETE_SAVED_VIEW_MUTATION,
  SAVED_VIEWS_QUERY,
  UPDATE_SAVED_VIEW_MUTATION,
} from '@/apollo/savedViewsGraphql'
import type { SavedView, TaskViewFilters } from '@/domain/savedView'

export interface SavedViewInput {
  scope?: 'workspace' | 'project'
  projectId?: string | null
  name: string
  description?: string
  filters?: TaskViewFilters
  groupBy?: string
  sortBy?: string
  sortDirection?: 'asc' | 'desc'
  layout?: 'list' | 'board'
  visibleFields?: string[]
  isShared?: boolean
  pinned?: boolean
}

export type SavedViewPatchInput = Partial<Omit<SavedViewInput, 'scope' | 'projectId'>> & {
  id: string
  expectedVersion?: number
  scope?: 'workspace' | 'project'
  projectId?: string | null
}

/** 读取当前主体可见的保存视图（按项目过滤可包含 workspace 共享视图）。 */
export async function fetchSavedViews(projectId?: string | null): Promise<SavedView[]> {
  const result = await apolloClient.query<{ savedViews: SavedView[] }, { projectId?: string | null }>({
    query: SAVED_VIEWS_QUERY,
    variables: { projectId: projectId ?? null },
    fetchPolicy: 'network-only',
  })
  return result.data?.savedViews ?? []
}

export async function createSavedView(input: SavedViewInput): Promise<SavedView> {
  const result = await apolloClient.mutate<{ createSavedView: SavedView }, { input: SavedViewInput }>({
    mutation: CREATE_SAVED_VIEW_MUTATION,
    variables: { input },
  })
  const view = result.data?.createSavedView
  if (!view) throw new Error('保存视图失败：服务端未返回结果')
  return view
}

export async function updateSavedView(input: SavedViewPatchInput): Promise<SavedView> {
  const result = await apolloClient.mutate<{ updateSavedView: SavedView }, { input: SavedViewPatchInput }>({
    mutation: UPDATE_SAVED_VIEW_MUTATION,
    variables: { input },
  })
  const view = result.data?.updateSavedView
  if (!view) throw new Error('更新视图失败：服务端未返回结果')
  return view
}

export async function deleteSavedView(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteSavedView: boolean }, { id: string }>({
    mutation: DELETE_SAVED_VIEW_MUTATION,
    variables: { id },
  })
}
