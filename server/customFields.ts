/**
 * Task Type 与 Project Custom Fields 服务（Plane 吸纳 P1-2a）。
 *
 * 存储布局（`<workspace dataDir>/`）：
 *   task-types.json             `{ taskTypes: TaskType[] }`
 *   project-custom-fields.json  `{ customFields: ProjectCustomField[] }`
 *
 * - TaskType 归属项目，name 项目内唯一（忽略大小写），最多一个 isDefault；
 * - ProjectCustomField 归属项目，name 项目内唯一；select/multi_select 必须有 options；
 * - Task.typeId / Task.customFields 的写入校验统一经本服务（create/update/batch）；
 * - 删除 TaskType 清空任务 typeId 并从 custom field appliesToTypeIds 中移除；
 * - 删除 ProjectCustomField 从任务 customFields 中删除对应键。
 */
import { join } from 'node:path'
import {
  isCustomFieldValueEmpty,
  isValidCustomFieldType,
  normalizeCustomFieldIdList,
  normalizeCustomFieldOptions,
  normalizeProjectCustomField,
  normalizeTaskCustomFields,
  normalizeTaskType,
  validateCustomFieldValue,
  validateCustomFieldValues,
  type CustomFieldType,
  type CustomFieldValue,
  type CustomFieldValues,
  type ProjectCustomField,
  type TaskType,
} from '../src/domain/customField'
import type { Task, TaskPatch } from '../src/domain/task'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  readTasks,
  workspaceInfo,
  writeTasks,
  writeTextAtomic,
} from './storage'
import { getWorkspaceMemberIds } from './workspaces'
import { getWorkspaceOrg } from './workspaceOrg'

const TASK_TYPES_FILE = 'task-types.json'
const CUSTOM_FIELDS_FILE = 'project-custom-fields.json'
const MAX_TYPE_NAME = 80
const MAX_FIELD_NAME = 120
const MAX_OPTION_COUNT = 50
const MAX_OPTION_LENGTH = 80
const MAX_ICON = 60
const MAX_COLOR = 32

function taskTypesPath(): string {
  return join(getDataDir(), TASK_TYPES_FILE)
}

function customFieldsPath(): string {
  return join(getDataDir(), CUSTOM_FIELDS_FILE)
}

async function readTaskTypes(): Promise<TaskType[]> {
  const parsed = (await readJsonOrNull(taskTypesPath())) as { taskTypes?: unknown } | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.taskTypes)) {
    return []
  }
  return parsed.taskTypes
    .map(normalizeTaskType)
    .filter((type): type is TaskType => type !== null)
}

async function writeTaskTypes(taskTypes: TaskType[]): Promise<void> {
  await writeTextAtomic(taskTypesPath(), `${JSON.stringify({ taskTypes }, null, 2)}\n`)
}

async function readCustomFields(): Promise<ProjectCustomField[]> {
  const parsed = (await readJsonOrNull(customFieldsPath())) as { customFields?: unknown } | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.customFields)) {
    return []
  }
  return parsed.customFields
    .map(normalizeProjectCustomField)
    .filter((field): field is ProjectCustomField => field !== null)
}

async function writeCustomFields(fields: ProjectCustomField[]): Promise<void> {
  await writeTextAtomic(customFieldsPath(), `${JSON.stringify({ customFields: fields }, null, 2)}\n`)
}

async function requireProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

function validateTypeName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('任务类型名称不能为空')
  const name = raw.trim()
  if (name.length === 0) throw new Error('任务类型名称不能为空')
  if (name.length > MAX_TYPE_NAME) throw new Error(`任务类型名称不能超过 ${MAX_TYPE_NAME} 个字符`)
  return name
}

function validateFieldName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('自定义字段名称不能为空')
  const name = raw.trim()
  if (name.length === 0) throw new Error('自定义字段名称不能为空')
  if (name.length > MAX_FIELD_NAME) {
    throw new Error(`自定义字段名称不能超过 ${MAX_FIELD_NAME} 个字符`)
  }
  return name
}

function validateShortText(raw: unknown, max: number, label: string): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error(`${label}不合法`)
  const value = raw.trim()
  if (value.length > max) throw new Error(`${label}不能超过 ${max} 个字符`)
  return value
}

function validateOptions(raw: unknown, type: CustomFieldType): string[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error('自定义字段选项不合法')
  if (raw.some((item) => typeof item !== 'string')) throw new Error('自定义字段选项不合法')
  const options = normalizeCustomFieldOptions(raw)
  if (type !== 'select' && type !== 'multi_select') return []
  if (options.length === 0) throw new Error('选择类自定义字段至少需要一个选项')
  if (options.length > MAX_OPTION_COUNT) {
    throw new Error(`自定义字段选项不能超过 ${MAX_OPTION_COUNT} 个`)
  }
  if (options.some((option) => option.length > MAX_OPTION_LENGTH)) {
    throw new Error(`单个选项不能超过 ${MAX_OPTION_LENGTH} 个字符`)
  }
  return options
}

async function validateDefaultValue(
  type: CustomFieldType,
  options: readonly string[],
  raw: unknown,
): Promise<CustomFieldValue> {
  if (raw === undefined || raw === null) return null
  const result = validateCustomFieldValue(type, options, raw)
  if (!result.ok) throw new Error(`默认值不合法：${result.error}`)
  if (result.value !== null && type === 'member') {
    const { workspaceId } = await workspaceInfo()
    const memberIds = await getWorkspaceMemberIds(workspaceId)
    if (!memberIds.includes(result.value as string)) {
      throw new Error('默认值不合法：成员不存在或不是工作区成员')
    }
  }
  return isCustomFieldValueEmpty(result.value) ? null : result.value
}

async function assertTypeIdsExist(projectId: string, typeIds: readonly string[]): Promise<void> {
  if (typeIds.length === 0) return
  const types = await readTaskTypes()
  const valid = new Set(
    types.filter((type) => type.projectId === projectId).map((type) => type.id),
  )
  const invalid = typeIds.find((id) => !valid.has(id))
  if (invalid !== undefined) throw new Error('任务类型不存在或不属于当前项目')
}

function assertUniqueTypeName(
  types: readonly TaskType[],
  projectId: string,
  name: string,
  selfId?: string,
): void {
  const normalized = name.trim().toLowerCase()
  const duplicate = types.some(
    (type) =>
      type.projectId === projectId &&
      type.id !== selfId &&
      type.name.trim().toLowerCase() === normalized,
  )
  if (duplicate) throw new Error('当前项目已存在同名任务类型')
}

function assertUniqueFieldName(
  fields: readonly ProjectCustomField[],
  projectId: string,
  name: string,
  selfId?: string,
): void {
  const normalized = name.trim().toLowerCase()
  const duplicate = fields.some(
    (field) =>
      field.projectId === projectId &&
      field.id !== selfId &&
      field.name.trim().toLowerCase() === normalized,
  )
  if (duplicate) throw new Error('当前项目已存在同名自定义字段')
}

/* ------------------------------- Task Types ------------------------------- */

export async function listTaskTypes(projectId: string): Promise<TaskType[]> {
  const taskTypes = await readTaskTypes()
  return taskTypes
    .filter((type) => type.projectId === projectId)
    .sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) || a.createdAt.localeCompare(b.createdAt),
    )
}

export async function getTaskType(id: string): Promise<TaskType | null> {
  const typeId = id.trim()
  if (typeId.length === 0) return null
  return (await readTaskTypes()).find((type) => type.id === typeId) ?? null
}

export async function createTaskType(input: {
  projectId: string
  name: string
  icon?: string | null
  color?: string | null
  isDefault?: boolean | null
}): Promise<TaskType> {
  const projectId = input.projectId.trim()
  if (projectId.length === 0) throw new Error('项目不存在或无权访问')
  await requireProject(projectId)
  const name = validateTypeName(input.name)
  const icon = validateShortText(input.icon, MAX_ICON, '任务类型图标')
  const color = validateShortText(input.color, MAX_COLOR, '任务类型颜色')
  const isDefault = input.isDefault === true
  return enqueue(async () => {
    const types = await readTaskTypes()
    assertUniqueTypeName(types, projectId, name)
    const now = new Date().toISOString()
    const type: TaskType = {
      id: crypto.randomUUID(),
      projectId,
      name,
      icon,
      color,
      isDefault,
      version: 1,
      createdAt: now,
      updatedAt: now,
    }
    const next = types.map((item) =>
      isDefault && item.projectId === projectId && item.isDefault
        ? { ...item, isDefault: false, updatedAt: now, version: item.version + 1 }
        : item,
    )
    next.push(type)
    await writeTaskTypes(next)
    return type
  })
}

export async function updateTaskType(
  id: string,
  patch: {
    name?: string | null
    icon?: string | null
    color?: string | null
    isDefault?: boolean | null
  },
  options: { expectedVersion?: number } = {},
): Promise<TaskType> {
  const typeId = id.trim()
  const name = patch.name !== undefined ? validateTypeName(patch.name) : undefined
  const icon = patch.icon !== undefined ? validateShortText(patch.icon, MAX_ICON, '任务类型图标') : undefined
  const color = patch.color !== undefined ? validateShortText(patch.color, MAX_COLOR, '任务类型颜色') : undefined
  const isDefault = patch.isDefault === undefined || patch.isDefault === null ? undefined : patch.isDefault === true
  return enqueue(async () => {
    const types = await readTaskTypes()
    const current = types.find((type) => type.id === typeId)
    if (current === undefined) throw new Error('任务类型不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`任务类型版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    if (name !== undefined) assertUniqueTypeName(types, current.projectId, name, current.id)
    const now = new Date().toISOString()
    const updated: TaskType = {
      ...current,
      ...(name !== undefined ? { name } : {}),
      ...(icon !== undefined ? { icon } : {}),
      ...(color !== undefined ? { color } : {}),
      ...(isDefault !== undefined ? { isDefault } : {}),
      updatedAt: now,
      version: current.version + 1,
    }
    const next = types.map((item) => {
      if (item.id === typeId) return updated
      if (isDefault === true && item.projectId === current.projectId && item.isDefault) {
        return { ...item, isDefault: false, updatedAt: now, version: item.version + 1 }
      }
      return item
    })
    await writeTaskTypes(next)
    return updated
  })
}

export async function deleteTaskType(id: string): Promise<void> {
  const typeId = id.trim()
  await enqueue(async () => {
    const types = await readTaskTypes()
    const current = types.find((type) => type.id === typeId)
    if (current === undefined) throw new Error('任务类型不存在或已被删除')
    await writeTaskTypes(types.filter((type) => type.id !== typeId))
    const now = new Date().toISOString()
    // 清理自定义字段 appliesToTypeIds。
    const fields = await readCustomFields()
    let fieldsChanged = false
    const nextFields = fields.map((field) => {
      if (!field.appliesToTypeIds.includes(typeId)) return field
      fieldsChanged = true
      return {
        ...field,
        appliesToTypeIds: field.appliesToTypeIds.filter((item) => item !== typeId),
        updatedAt: now,
        version: field.version + 1,
      }
    })
    if (fieldsChanged) await writeCustomFields(nextFields)
    // 清空任务的 typeId。
    const tasks = await readTasks()
    let tasksChanged = false
    const nextTasks = tasks.map((task) => {
      if (task.typeId !== typeId) return task
      tasksChanged = true
      return { ...task, typeId: null, updatedAt: now, version: task.version + 1 }
    })
    if (tasksChanged) await writeTasks(nextTasks)
  })
}

/** 校验任务所属 TaskType 合法：类型存在且属于任务项目。 */
export async function assertTaskTypeForTask(
  typeId: string,
  projectId: string | null,
): Promise<void> {
  if (projectId === null || projectId.trim().length === 0) {
    throw new Error('设置任务类型前必须先为任务指定项目')
  }
  const type = await getTaskType(typeId)
  if (type === null || type.projectId !== projectId) {
    throw new Error('任务类型不存在或不属于当前项目')
  }
}

/* --------------------------- Project Custom Fields -------------------------- */

export async function listCustomFields(projectId: string): Promise<ProjectCustomField[]> {
  const fields = await readCustomFields()
  return fields
    .filter((field) => field.projectId === projectId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function getCustomField(id: string): Promise<ProjectCustomField | null> {
  const fieldId = id.trim()
  if (fieldId.length === 0) return null
  return (await readCustomFields()).find((field) => field.id === fieldId) ?? null
}

export async function createCustomField(input: {
  projectId: string
  name: string
  type: string
  options?: string[] | null
  required?: boolean | null
  defaultValue?: unknown
  appliesToTypeIds?: string[] | null
}): Promise<ProjectCustomField> {
  const projectId = input.projectId.trim()
  if (projectId.length === 0) throw new Error('项目不存在或无权访问')
  await requireProject(projectId)
  if (!isValidCustomFieldType(input.type)) {
    throw new Error(
      '自定义字段类型不合法（可用：text / number / date / select / multi_select / boolean / member / url）',
    )
  }
  const type = input.type
  const name = validateFieldName(input.name)
  const options = validateOptions(input.options, type)
  const required = input.required === true
  const defaultValue = await validateDefaultValue(type, options, input.defaultValue)
  const appliesToTypeIds = normalizeCustomFieldIdList(input.appliesToTypeIds)
  await assertTypeIdsExist(projectId, appliesToTypeIds)
  return enqueue(async () => {
    const fields = await readCustomFields()
    assertUniqueFieldName(fields, projectId, name)
    const now = new Date().toISOString()
    const field: ProjectCustomField = {
      id: crypto.randomUUID(),
      projectId,
      name,
      type,
      options,
      required,
      defaultValue,
      appliesToTypeIds,
      version: 1,
      createdAt: now,
      updatedAt: now,
    }
    fields.push(field)
    await writeCustomFields(fields)
    return field
  })
}

export async function updateCustomField(
  id: string,
  patch: {
    name?: string | null
    type?: string | null
    options?: string[] | null
    required?: boolean | null
    defaultValue?: unknown
    appliesToTypeIds?: string[] | null
  },
  options: { expectedVersion?: number } = {},
): Promise<ProjectCustomField> {
  const fieldId = id.trim()
  const name = patch.name !== undefined ? validateFieldName(patch.name) : undefined
  let nextType: CustomFieldType | undefined
  if (patch.type !== undefined && patch.type !== null) {
    if (!isValidCustomFieldType(patch.type)) {
      throw new Error(
        '自定义字段类型不合法（可用：text / number / date / select / multi_select / boolean / member / url）',
      )
    }
    nextType = patch.type
  }
  const required =
    patch.required === undefined || patch.required === null ? undefined : patch.required === true
  const appliesToTypeIds =
    patch.appliesToTypeIds !== undefined
      ? normalizeCustomFieldIdList(patch.appliesToTypeIds)
      : undefined
  return enqueue(async () => {
    const fields = await readCustomFields()
    const current = fields.find((field) => field.id === fieldId)
    if (current === undefined) throw new Error('自定义字段不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`自定义字段版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    if (name !== undefined) assertUniqueFieldName(fields, current.projectId, name, current.id)
    const effectiveType = nextType ?? current.type
    const effectiveOptions =
      patch.options !== undefined
        ? validateOptions(patch.options, effectiveType)
        : effectiveType === current.type
          ? current.options
          : validateOptions(undefined, effectiveType)
    const rawDefault =
      patch.defaultValue !== undefined
        ? patch.defaultValue
        : effectiveType === current.type
          ? current.defaultValue
          : null
    const defaultValue = await validateDefaultValue(effectiveType, effectiveOptions, rawDefault)
    if (appliesToTypeIds !== undefined) {
      await assertTypeIdsExist(current.projectId, appliesToTypeIds)
    }
    const updated: ProjectCustomField = {
      ...current,
      ...(name !== undefined ? { name } : {}),
      type: effectiveType,
      options: effectiveOptions,
      required: required ?? current.required,
      defaultValue,
      appliesToTypeIds: appliesToTypeIds ?? current.appliesToTypeIds,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    await writeCustomFields(fields.map((field) => (field.id === fieldId ? updated : field)))
    return updated
  })
}

export async function deleteCustomField(id: string): Promise<void> {
  const fieldId = id.trim()
  await enqueue(async () => {
    const fields = await readCustomFields()
    if (!fields.some((field) => field.id === fieldId)) {
      throw new Error('自定义字段不存在或已被删除')
    }
    await writeCustomFields(fields.filter((field) => field.id !== fieldId))
    const tasks = await readTasks()
    let changed = false
    const now = new Date().toISOString()
    const nextTasks = tasks.map((task) => {
      if (!(fieldId in (task.customFields ?? {}))) return task
      changed = true
      const nextValues = { ...(task.customFields ?? {}) }
      delete nextValues[fieldId]
      return { ...task, customFields: nextValues, updatedAt: now, version: task.version + 1 }
    })
    if (changed) await writeTasks(nextTasks)
  })
}

/* ---------------------- Task write validation / helpers --------------------- */

/** 校验并归一化任务 customFields（任务项目 / 类型 / 成员合法性统一在此处理）。 */
export async function validateTaskCustomFields(
  projectId: string | null,
  typeId: string | null,
  rawValues: unknown,
  enforceRequired: boolean,
): Promise<CustomFieldValues> {
  const normalized = normalizeTaskCustomFields(rawValues ?? {})
  if (projectId === null) {
    if (Object.keys(normalized).length > 0) {
      throw new Error('设置自定义字段前必须先为任务指定项目')
    }
    return {}
  }
  const fields = await listCustomFields(projectId)
  if (Object.keys(normalized).length > 0 && fields.length === 0) {
    throw new Error('当前项目没有可用的自定义字段')
  }
  const needsMembers =
    fields.some((field) => field.type === 'member') &&
    (Object.keys(normalized).length > 0 || enforceRequired)
  const memberIds = needsMembers
    ? await getWorkspaceMemberIds((await workspaceInfo()).workspaceId)
    : undefined
  const result = validateCustomFieldValues({
    fields,
    values: normalized,
    typeId,
    enforceRequired,
    memberIds,
  })
  if (result.errors.length > 0) throw new Error(result.errors[0])
  return result.values
}

/** createTask 的 typeId / customFields 预处理：未指定类型时自动套用项目默认类型。 */
export async function resolveCreateTaskTypeFields(
  projectId: string | null,
  input: { typeId?: string | null; customFields?: unknown },
): Promise<{ typeId: string | null; customFields: CustomFieldValues }> {
  let typeId =
    typeof input.typeId === 'string' && input.typeId.trim().length > 0
      ? input.typeId.trim()
      : null
  if (typeId === null && projectId !== null) {
    const types = await listTaskTypes(projectId)
    const defaultType = types.find((type) => type.isDefault)
    if (defaultType !== undefined) typeId = defaultType.id
  }
  if (typeId !== null) await assertTaskTypeForTask(typeId, projectId)
  const customFields = await validateTaskCustomFields(
    projectId,
    typeId,
    input.customFields ?? {},
    true,
  )
  return { typeId, customFields }
}

/**
 * updateTask / batchUpdateTasks 的 typeId / customFields 预处理：
 * - 显式传 typeId 时校验同项目（null 清空）；
 * - 更换项目且未显式传 typeId 时自动清空 typeId 与 customFields；
 * - 仅当项目 / 类型 / customFields 发生变化时执行必填校验（旧任务只改标题等不受新必填字段阻塞）。
 */
export async function resolveUpdatedTaskTypeFields(params: {
  previous: Pick<Task, 'projectId' | 'typeId' | 'customFields'>
  nextProjectId: string | null
  patch: Pick<TaskPatch, 'projectId' | 'typeId' | 'customFields'>
}): Promise<Pick<TaskPatch, 'typeId' | 'customFields'>> {
  const { previous, nextProjectId, patch } = params
  const projectChanged =
    patch.projectId !== undefined && nextProjectId !== (previous.projectId ?? null)
  const previousTypeId = previous.typeId ?? null
  const typeProvided = patch.typeId !== undefined
  let typeId = previousTypeId
  if (typeProvided) {
    typeId =
      typeof patch.typeId === 'string' && patch.typeId.trim().length > 0
        ? patch.typeId.trim()
        : null
    if (typeId !== null) await assertTaskTypeForTask(typeId, nextProjectId)
  } else if (projectChanged && typeId !== null) {
    typeId = null
  }
  const typeChanged = typeId !== previousTypeId
  const fieldsProvided = patch.customFields !== undefined
  if (!fieldsProvided && !projectChanged && !typeChanged) {
    return typeProvided ? { typeId } : {}
  }
  const baseValues: unknown = fieldsProvided
    ? (patch.customFields ?? {})
    : projectChanged
      ? {}
      : (previous.customFields ?? {})
  const customFields = await validateTaskCustomFields(
    nextProjectId,
    typeId,
    baseValues,
    true,
  )
  return { typeId, customFields }
}

/**
 * 克隆项目的任务类型与自定义字段配置到新项目（项目分支创建用）。
 * 返回映射：新（分支侧）id → 原（main 侧）id，供任务复制与后续合并时反查。
 */
export async function cloneProjectTaskConfig(
  sourceProjectId: string,
  targetProjectId: string,
): Promise<{
  taskTypeIds: Record<string, string>
  customFieldIds: Record<string, string>
}> {
  const source = sourceProjectId.trim()
  const target = targetProjectId.trim()
  if (source.length === 0 || target.length === 0) {
    throw new Error('项目不存在或无权访问')
  }
  await requireProject(source)
  await requireProject(target)
  return enqueue(async () => {
    const allTypes = await readTaskTypes()
    const sourceTypes = allTypes.filter((type) => type.projectId === source)
    const allFields = await readCustomFields()
    const sourceFields = allFields.filter((field) => field.projectId === source)
    const now = new Date().toISOString()
    const typeMap: Record<string, string> = {}
    const mainToBranchType: Record<string, string> = {}
    const newTypes: TaskType[] = []
    for (const type of sourceTypes) {
      const id = crypto.randomUUID()
      typeMap[id] = type.id
      mainToBranchType[type.id] = id
      newTypes.push({
        ...type,
        id,
        projectId: target,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
    }
    const fieldMap: Record<string, string> = {}
    const newFields: ProjectCustomField[] = []
    for (const field of sourceFields) {
      const id = crypto.randomUUID()
      fieldMap[id] = field.id
      newFields.push({
        ...field,
        id,
        projectId: target,
        appliesToTypeIds: field.appliesToTypeIds
          .map((typeId) => mainToBranchType[typeId])
          .filter((typeId): typeId is string => typeof typeId === 'string'),
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
    }
    if (newTypes.length > 0) await writeTaskTypes([...allTypes, ...newTypes])
    if (newFields.length > 0) await writeCustomFields([...allFields, ...newFields])
    return { taskTypeIds: typeMap, customFieldIds: fieldMap }
  })
}
