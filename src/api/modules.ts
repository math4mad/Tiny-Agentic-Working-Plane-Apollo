/**
 * 项目交付模块（Module）客户端 API（Plane P1-1b）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_MODULE_MUTATION,
  DELETE_MODULE_MUTATION,
  PROJECT_MODULES_QUERY,
  UPDATE_MODULE_MUTATION,
} from '@/apollo/modulesGraphql'
import type { Module, ModuleStatus } from '@/domain/module'

export interface CreateModuleInput {
  projectId: string
  title: string
  description?: string
  leadId?: string | null
  memberIds?: string[]
  status?: ModuleStatus
  startDate?: string | null
  targetDate?: string | null
}

export interface UpdateModuleInput {
  id: string
  title?: string
  description?: string
  leadId?: string | null
  memberIds?: string[]
  status?: ModuleStatus
  startDate?: string | null
  targetDate?: string | null
  expectedVersion?: number
}

export async function fetchProjectModules(projectId: string): Promise<Module[]> {
  const result = await apolloClient.query<{ projectModules: Module[] }, { projectId: string }>({
    query: PROJECT_MODULES_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.projectModules ?? []
}

export async function createModule(input: CreateModuleInput): Promise<Module> {
  const result = await apolloClient.mutate<{ createModule: Module }, { input: CreateModuleInput }>({
    mutation: CREATE_MODULE_MUTATION,
    variables: { input },
  })
  const module = result.data?.createModule
  if (!module) throw new Error('创建模块失败：服务端未返回结果')
  return module
}

export async function updateModule(input: UpdateModuleInput): Promise<Module> {
  const result = await apolloClient.mutate<{ updateModule: Module }, { input: UpdateModuleInput }>({
    mutation: UPDATE_MODULE_MUTATION,
    variables: { input },
  })
  const module = result.data?.updateModule
  if (!module) throw new Error('更新模块失败：服务端未返回结果')
  return module
}

export async function deleteModule(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteModule: boolean }, { id: string }>({
    mutation: DELETE_MODULE_MUTATION,
    variables: { id },
  })
}
