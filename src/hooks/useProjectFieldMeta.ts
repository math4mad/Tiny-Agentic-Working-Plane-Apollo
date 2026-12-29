/**
 * 项目字段元数据 Hook：任务表单 / 详情 / 列表 / 看板共享 TaskType、CustomField 与成员显示名。
 */
import { useMemo } from 'react'
import { useQuery } from '@apollo/client/react'
import { USERS_QUERY } from '@/apollo/authGraphql'
import {
  PROJECT_CUSTOM_FIELDS_QUERY,
  PROJECT_TASK_TYPES_QUERY,
} from '@/apollo/customFieldsGraphql'
import type { ProjectCustomField, TaskType } from '@/domain/customField'

export function useProjectFieldMeta(projectId: string | null | undefined) {
  const skip = projectId === null || projectId === undefined || projectId.length === 0
  const variables = { projectId: projectId ?? '' }
  const { data: typesData } = useQuery<{ projectTaskTypes: TaskType[] }>(
    PROJECT_TASK_TYPES_QUERY,
    { variables, skip, fetchPolicy: 'cache-first' },
  )
  const { data: fieldsData } = useQuery<{ projectCustomFields: ProjectCustomField[] }>(
    PROJECT_CUSTOM_FIELDS_QUERY,
    { variables, skip, fetchPolicy: 'cache-first' },
  )
  const { data: usersData } = useQuery<{
    users: Array<{ id: string; username: string; name: string }>
  }>(USERS_QUERY, { fetchPolicy: 'cache-first' })

  const taskTypes = useMemo(() => typesData?.projectTaskTypes ?? [], [typesData?.projectTaskTypes])
  const customFields = useMemo(
    () => fieldsData?.projectCustomFields ?? [],
    [fieldsData?.projectCustomFields],
  )
  const users = useMemo(() => usersData?.users ?? [], [usersData?.users])
  const taskTypeById = useMemo(
    () => new Map(taskTypes.map((type) => [type.id, type])),
    [taskTypes],
  )
  const fieldById = useMemo(
    () => new Map(customFields.map((field) => [field.id, field])),
    [customFields],
  )
  const userName = useMemo(() => {
    const names = new Map(users.map((user) => [user.id, user.name || user.username]))
    return (id: string): string => names.get(id) ?? id
  }, [users])

  return { taskTypes, customFields, taskTypeById, fieldById, users, userName }
}
