/**
 * Task Type 与 Project Custom Fields 客户端 API（Plane P1-2a/b）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_PROJECT_CUSTOM_FIELD_MUTATION,
  CREATE_TASK_TYPE_MUTATION,
  DELETE_PROJECT_CUSTOM_FIELD_MUTATION,
  DELETE_TASK_TYPE_MUTATION,
  PROJECT_CUSTOM_FIELDS_QUERY,
  PROJECT_TASK_TYPES_QUERY,
  UPDATE_PROJECT_CUSTOM_FIELD_MUTATION,
  UPDATE_TASK_TYPE_MUTATION,
} from '@/apollo/customFieldsGraphql'
import type {
  CustomFieldType,
  CustomFieldValue,
  ProjectCustomField,
  TaskType,
} from '@/domain/customField'

export async function fetchProjectTaskTypes(projectId: string): Promise<TaskType[]> {
  const result = await apolloClient.query<{ projectTaskTypes: TaskType[] }, { projectId: string }>({
    query: PROJECT_TASK_TYPES_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.projectTaskTypes ?? []
}

export async function fetchProjectCustomFields(projectId: string): Promise<ProjectCustomField[]> {
  const result = await apolloClient.query<
    { projectCustomFields: ProjectCustomField[] },
    { projectId: string }
  >({
    query: PROJECT_CUSTOM_FIELDS_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.projectCustomFields ?? []
}

export async function createTaskType(input: {
  projectId: string
  name: string
  icon?: string
  color?: string
  isDefault?: boolean
}): Promise<TaskType> {
  const result = await apolloClient.mutate<{ createTaskType: TaskType }, { input: typeof input }>({
    mutation: CREATE_TASK_TYPE_MUTATION,
    variables: { input },
  })
  const taskType = result.data?.createTaskType
  if (!taskType) throw new Error('创建任务类型失败：服务端未返回结果')
  return taskType
}

export async function updateTaskType(input: {
  id: string
  name?: string
  icon?: string
  color?: string
  isDefault?: boolean
  expectedVersion?: number
}): Promise<TaskType> {
  const result = await apolloClient.mutate<{ updateTaskType: TaskType }, { input: typeof input }>({
    mutation: UPDATE_TASK_TYPE_MUTATION,
    variables: { input },
  })
  const taskType = result.data?.updateTaskType
  if (!taskType) throw new Error('更新任务类型失败：服务端未返回结果')
  return taskType
}

export async function deleteTaskType(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteTaskType: boolean }, { id: string }>({
    mutation: DELETE_TASK_TYPE_MUTATION,
    variables: { id },
  })
}

export async function createProjectCustomField(input: {
  projectId: string
  name: string
  type: CustomFieldType
  options?: string[]
  required?: boolean
  defaultValue?: CustomFieldValue
  appliesToTypeIds?: string[]
}): Promise<ProjectCustomField> {
  const result = await apolloClient.mutate<
    { createProjectCustomField: ProjectCustomField },
    { input: typeof input }
  >({
    mutation: CREATE_PROJECT_CUSTOM_FIELD_MUTATION,
    variables: { input },
  })
  const field = result.data?.createProjectCustomField
  if (!field) throw new Error('创建自定义字段失败：服务端未返回结果')
  return field
}

export async function updateProjectCustomField(input: {
  id: string
  name?: string
  type?: CustomFieldType
  options?: string[]
  required?: boolean
  defaultValue?: CustomFieldValue
  appliesToTypeIds?: string[]
  expectedVersion?: number
}): Promise<ProjectCustomField> {
  const result = await apolloClient.mutate<
    { updateProjectCustomField: ProjectCustomField },
    { input: typeof input }
  >({
    mutation: UPDATE_PROJECT_CUSTOM_FIELD_MUTATION,
    variables: { input },
  })
  const field = result.data?.updateProjectCustomField
  if (!field) throw new Error('更新自定义字段失败：服务端未返回结果')
  return field
}

export async function deleteProjectCustomField(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteProjectCustomField: boolean }, { id: string }>({
    mutation: DELETE_PROJECT_CUSTOM_FIELD_MUTATION,
    variables: { id },
  })
}
