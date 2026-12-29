/**
 * Plane 吸纳 P1-2a：Task Type 与 Project Custom Fields 领域模型。
 *
 * - TaskType 归属项目，带 name / icon / color / isDefault；一个任务最多一个 typeId；
 * - ProjectCustomField 归属项目，带 name / type / options / required / defaultValue / appliesToTypeIds；
 * - Task.customFields 存储字段 id → 值（JSON 对象），旧任务缺失时归一化为 {}；
 * - 本文件只放纯函数与校验，项目 / 任务 / 成员存在性由服务端校验。
 */
import { isIsoDate } from './date'

export const CUSTOM_FIELD_TYPES = [
  'text',
  'number',
  'date',
  'select',
  'multi_select',
  'boolean',
  'member',
  'url',
] as const
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number]

export type CustomFieldValue = string | number | boolean | string[] | null
export type CustomFieldValues = Record<string, CustomFieldValue>

export interface TaskType {
  id: string
  projectId: string
  name: string
  icon: string
  color: string
  isDefault: boolean
  version: number
  createdAt: string
  updatedAt: string
}

export interface ProjectCustomField {
  id: string
  projectId: string
  name: string
  type: CustomFieldType
  options: string[]
  required: boolean
  defaultValue: CustomFieldValue
  appliesToTypeIds: string[]
  version: number
  createdAt: string
  updatedAt: string
}

export function isValidCustomFieldType(value: unknown): value is CustomFieldType {
  return typeof value === 'string' && (CUSTOM_FIELD_TYPES as readonly string[]).includes(value)
}

export function normalizeCustomFieldType(value: unknown): CustomFieldType {
  return isValidCustomFieldType(value) ? value : 'text'
}

/** 归一化选项列表：去空白、去重、去空字符串。 */
export function normalizeCustomFieldOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [
    ...new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ]
}

/** 归一化 id 列表（appliesToTypeIds 等）：去空白、去重、去空字符串。 */
export function normalizeCustomFieldIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [
    ...new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ]
}

function normalizeJsonValue(raw: unknown): CustomFieldValue | undefined {
  if (raw === null) return null
  if (typeof raw === 'string' || typeof raw === 'boolean') return raw
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  }
  return undefined
}

/** 归一化任务 customFields 对象：忽略非法键/值，保留 JSON 基础类型。 */
export function normalizeTaskCustomFields(raw: unknown): CustomFieldValues {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const values: CustomFieldValues = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const trimmedKey = key.trim()
    if (trimmedKey.length === 0) continue
    const normalized = normalizeJsonValue(value)
    if (normalized === undefined) continue
    values[trimmedKey] = normalized
  }
  return values
}

/** 将自定义字段值格式化为展示文本（空值返回空字符串）。 */
export function formatCustomFieldValue(
  field: Pick<ProjectCustomField, 'type'>,
  value: CustomFieldValue | undefined,
  memberLabel?: (id: string) => string,
): string {
  if (value === undefined || value === null) return ''
  if (field.type === 'boolean') return value === true ? '是' : '否'
  if (Array.isArray(value)) return value.join('、')
  if (field.type === 'member' && typeof value === 'string') {
    return memberLabel !== undefined ? memberLabel(value) : value
  }
  return String(value)
}

/** 字段是否适用于指定任务类型：appliesToTypeIds 为空表示适用于所有类型。 */
export function customFieldAppliesToType(
  field: Pick<ProjectCustomField, 'appliesToTypeIds'>,
  typeId: string | null,
): boolean {
  if (field.appliesToTypeIds.length === 0) return true
  return typeId !== null && field.appliesToTypeIds.includes(typeId)
}

/** 值是否为空（用于必填校验与默认值回填）。 */
export function isCustomFieldValueEmpty(value: CustomFieldValue | undefined): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim().length === 0
  if (Array.isArray(value)) return value.length === 0
  return false
}

export type CustomFieldValueValidation =
  | { ok: true; value: CustomFieldValue }
  | { ok: false; error: string }

/** 按字段类型校验并归一化单个值；空值统一返回 null（是否必填由调用方判断）。 */
export function validateCustomFieldValue(
  type: CustomFieldType,
  options: readonly string[],
  raw: unknown,
): CustomFieldValueValidation {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  switch (type) {
    case 'text': {
      if (typeof raw !== 'string') return { ok: false, error: '字段值应为文本' }
      const text = raw.trim()
      if (text.length > 10000) return { ok: false, error: '文本字段不能超过 10000 个字符' }
      return { ok: true, value: text.length === 0 ? null : text }
    }
    case 'number': {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        return { ok: false, error: '字段值应为数字' }
      }
      return { ok: true, value: raw }
    }
    case 'date': {
      if (typeof raw !== 'string' || !isIsoDate(raw.trim())) {
        return { ok: false, error: '日期字段格式应为 yyyy-mm-dd' }
      }
      return { ok: true, value: raw.trim() }
    }
    case 'boolean': {
      if (typeof raw !== 'boolean') return { ok: false, error: '字段值应为布尔值' }
      return { ok: true, value: raw }
    }
    case 'select': {
      if (typeof raw !== 'string' || !options.includes(raw.trim())) {
        return { ok: false, error: '选项不在可选范围内' }
      }
      return { ok: true, value: raw.trim() }
    }
    case 'multi_select': {
      if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
        return { ok: false, error: '多选字段应为字符串数组' }
      }
      const values = [...new Set(raw.map((item) => (item as string).trim()).filter((item) => item.length > 0))]
      const invalid = values.find((item) => !options.includes(item))
      if (invalid !== undefined) return { ok: false, error: `选项不在可选范围内：${invalid}` }
      return { ok: true, value: values }
    }
    case 'member': {
      if (typeof raw !== 'string' || raw.trim().length === 0) {
        return { ok: false, error: '成员字段应为用户 id' }
      }
      return { ok: true, value: raw.trim() }
    }
    case 'url': {
      if (typeof raw !== 'string' || raw.trim().length === 0) {
        return { ok: false, error: '链接字段应为 URL' }
      }
      const value = raw.trim()
      try {
        const parsed = new URL(value)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return { ok: false, error: '链接字段仅支持 http / https' }
        }
      } catch {
        return { ok: false, error: '链接字段格式不正确' }
      }
      return { ok: true, value }
    }
  }
}

export interface ValidateCustomFieldValuesInput {
  fields: readonly ProjectCustomField[]
  values: unknown
  typeId: string | null
  /** 是否强制校验 applicable 字段的 required（更新未触及字段时可传 false）。 */
  enforceRequired?: boolean
  /** 可选成员集合；提供时 member 字段值必须是其中的成员。 */
  memberIds?: readonly string[]
}

export interface ValidateCustomFieldValuesResult {
  values: CustomFieldValues
  errors: string[]
}

/**
 * 校验并规范化任务 customFields：
 * - 未知字段 id 拒绝；
 * - 每个字段按类型校验；
 * - apply 到当前类型且未填写的字段自动应用 defaultValue；
 * - enforceRequired=true 时，applicable 且 required 的空字段报错。
 */
export function validateCustomFieldValues(
  input: ValidateCustomFieldValuesInput,
): ValidateCustomFieldValuesResult {
  const { fields, typeId } = input
  const enforceRequired = input.enforceRequired !== false
  const memberSet = input.memberIds !== undefined ? new Set(input.memberIds) : null
  const raw =
    typeof input.values === 'object' && input.values !== null && !Array.isArray(input.values)
      ? (input.values as Record<string, unknown>)
      : {}
  const byId = new Map(fields.map((field) => [field.id, field]))
  const normalized: CustomFieldValues = {}
  const errors: string[] = []

  for (const [key, rawValue] of Object.entries(raw)) {
    const field = byId.get(key)
    if (field === undefined) {
      errors.push(`自定义字段不存在：${key}`)
      continue
    }
    const result = validateCustomFieldValue(field.type, field.options, rawValue)
    if (!result.ok) {
      errors.push(`${field.name}：${result.error}`)
      continue
    }
    if (result.value === null || isCustomFieldValueEmpty(result.value)) continue
    if (field.type === 'member' && memberSet !== null && !memberSet.has(result.value as string)) {
      errors.push(`${field.name}：成员不存在或不是工作区成员`)
      continue
    }
    normalized[key] = result.value
  }

  for (const field of fields) {
    if (!customFieldAppliesToType(field, typeId)) continue
    if (!isCustomFieldValueEmpty(normalized[field.id])) continue
    if (!isCustomFieldValueEmpty(field.defaultValue)) {
      // 默认值在创建/更新字段时已校验，这里按类型再归一化一次。
      const result = validateCustomFieldValue(field.type, field.options, field.defaultValue)
      if (result.ok && result.value !== null && !isCustomFieldValueEmpty(result.value)) {
        if (
          field.type !== 'member' ||
          memberSet === null ||
          memberSet.has(result.value as string)
        ) {
          normalized[field.id] = result.value
          continue
        }
      }
    }
    if (enforceRequired && field.required) {
      const alreadyErrored = errors.some((message) => message.startsWith(`${field.name}：`))
      if (!alreadyErrored) errors.push(`${field.name}：必填自定义字段缺失`)
    }
  }

  return { values: normalized, errors }
}

/** 归一化持久化 TaskType（兼容旧数据 / 损坏字段）。 */
export function normalizeTaskType(raw: unknown): TaskType | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<TaskType>
  if (typeof item.id !== 'string' || item.id.trim().length === 0) return null
  if (typeof item.projectId !== 'string' || item.projectId.trim().length === 0) return null
  if (typeof item.name !== 'string' || item.name.trim().length === 0) return null
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.length > 0
      ? item.createdAt
      : new Date(0).toISOString()
  return {
    id: item.id.trim(),
    projectId: item.projectId.trim(),
    name: item.name.trim().slice(0, 80),
    icon: typeof item.icon === 'string' ? item.icon.slice(0, 60) : '',
    color: typeof item.color === 'string' ? item.color.slice(0, 32) : '',
    isDefault: item.isDefault === true,
    version:
      typeof item.version === 'number' && Number.isFinite(item.version) && item.version >= 1
        ? Math.trunc(item.version)
        : 1,
    createdAt,
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : createdAt,
  }
}

/** 归一化持久化 ProjectCustomField（兼容旧数据 / 损坏字段）。 */
export function normalizeProjectCustomField(raw: unknown): ProjectCustomField | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<ProjectCustomField>
  if (typeof item.id !== 'string' || item.id.trim().length === 0) return null
  if (typeof item.projectId !== 'string' || item.projectId.trim().length === 0) return null
  if (typeof item.name !== 'string' || item.name.trim().length === 0) return null
  const type = normalizeCustomFieldType(item.type)
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.length > 0
      ? item.createdAt
      : new Date(0).toISOString()
  const defaultValue = normalizeJsonValue(item.defaultValue)
  return {
    id: item.id.trim(),
    projectId: item.projectId.trim(),
    name: item.name.trim().slice(0, 120),
    type,
    options: normalizeCustomFieldOptions(item.options),
    required: item.required === true,
    defaultValue:
      defaultValue === undefined
        ? null
        : Array.isArray(defaultValue)
          ? normalizeCustomFieldOptions(defaultValue)
          : defaultValue,
    appliesToTypeIds: normalizeCustomFieldIdList(item.appliesToTypeIds),
    version:
      typeof item.version === 'number' && Number.isFinite(item.version) && item.version >= 1
        ? Math.trunc(item.version)
        : 1,
    createdAt,
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : createdAt,
  }
}
