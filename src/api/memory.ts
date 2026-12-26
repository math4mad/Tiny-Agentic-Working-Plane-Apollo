/**
 * 长期记忆客户端 API 契约：类型定义 + Apollo Client 读写函数。
 * 权限与预算 / 隔离校验均在服务端执行。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_MEMORY_MUTATION,
  DELETE_MEMORY_MUTATION,
  MEMORIES_QUERY,
  REMEMBER_MEMORY_MUTATION,
  SET_MEMORY_ENABLED_MUTATION,
  UPDATE_MEMORY_MUTATION,
} from '@/apollo/memoryGraphql'
import type {
  MemoryEntry,
  MemoryKind,
  MemoryScope,
  MemorySourceType,
} from '@/domain/memory'

export type { MemoryEntry, MemoryKind, MemoryScope, MemorySourceType }

export type MemoryEntryView = MemoryEntry & { canEdit: boolean }

export interface MemoryProvenanceInput {
  sourceType?: MemorySourceType | null
  sourceTaskId?: string | null
  sourceRunId?: string | null
  sourceActivityId?: string | null
  sourceUri?: string | null
}

export interface MemoryFilterInput {
  scope?: MemoryScope | null
  expertId?: string | null
  kind?: MemoryKind | null
  enabled?: boolean | null
  search?: string | null
  limit?: number | null
}

export interface CreateMemoryInput {
  scope: MemoryScope
  expertId?: string | null
  kind: MemoryKind
  content: string
  enabled?: boolean | null
  alwaysInject?: boolean | null
  provenance?: MemoryProvenanceInput | null
}

export interface RememberMemoryInput {
  scope: MemoryScope
  expertId?: string | null
  kind?: MemoryKind | null
  content: string
  alwaysInject?: boolean | null
  provenance?: MemoryProvenanceInput | null
}

export interface UpdateMemoryInput {
  id: string
  expectedVersion?: number
  content?: string
  kind?: MemoryKind
  enabled?: boolean
  alwaysInject?: boolean
}

interface MemoriesData {
  memories: MemoryEntryView[]
}

/** 读取当前主体可见的长期记忆。 */
export async function fetchMemories(filter?: MemoryFilterInput): Promise<MemoryEntryView[]> {
  const result = await apolloClient.query<MemoriesData, { filter?: MemoryFilterInput }>({
    query: MEMORIES_QUERY,
    variables: { filter },
    fetchPolicy: 'network-only',
  })
  return result.data?.memories ?? []
}

/** 创建长期记忆 / 规则。 */
export async function createMemory(input: CreateMemoryInput): Promise<MemoryEntryView> {
  const result = await apolloClient.mutate<{ createMemory: MemoryEntryView }, { input: CreateMemoryInput }>({
    mutation: CREATE_MEMORY_MUTATION,
    variables: { input },
  })
  if (!result.data?.createMemory) throw new Error('创建记忆失败')
  return result.data.createMemory
}

/** 受控「记住」入口。 */
export async function rememberMemory(input: RememberMemoryInput): Promise<MemoryEntryView> {
  const result = await apolloClient.mutate<
    { rememberMemory: MemoryEntryView },
    { input: RememberMemoryInput }
  >({
    mutation: REMEMBER_MEMORY_MUTATION,
    variables: { input },
  })
  if (!result.data?.rememberMemory) throw new Error('记住失败')
  return result.data.rememberMemory
}

/** 更新记忆。 */
export async function updateMemory(input: UpdateMemoryInput): Promise<MemoryEntryView> {
  const result = await apolloClient.mutate<{ updateMemory: MemoryEntryView }, { input: UpdateMemoryInput }>({
    mutation: UPDATE_MEMORY_MUTATION,
    variables: { input },
  })
  if (!result.data?.updateMemory) throw new Error('更新记忆失败')
  return result.data.updateMemory
}

/** 启用 / 停用记忆。 */
export async function setMemoryEnabled(
  id: string,
  enabled: boolean,
  expectedVersion?: number,
): Promise<MemoryEntryView> {
  const result = await apolloClient.mutate<
    { setMemoryEnabled: MemoryEntryView },
    { id: string; enabled: boolean; expectedVersion?: number }
  >({
    mutation: SET_MEMORY_ENABLED_MUTATION,
    variables: { id, enabled, expectedVersion },
  })
  if (!result.data?.setMemoryEnabled) throw new Error('启停记忆失败')
  return result.data.setMemoryEnabled
}

/** 删除记忆。 */
export async function deleteMemory(id: string): Promise<void> {
  const result = await apolloClient.mutate<{ deleteMemory: boolean }, { id: string }>({
    mutation: DELETE_MEMORY_MUTATION,
    variables: { id },
  })
  if (result.data?.deleteMemory !== true) throw new Error('删除记忆失败')
}
