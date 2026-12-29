/**
 * Asana 吸纳 P1-13：Workspace 级 Tables / Records 轻量结构化记录领域模型。
 */
import { isIsoDate } from './date'

export const RECORD_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'select',
  'multi_select',
  'boolean',
  'url',
  'task_reference',
] as const
export type RecordFieldType = (typeof RECORD_FIELD_TYPES)[number]

export interface RecordFieldDef {
  id: string
  name: string
  type: RecordFieldType
  options: string[]
  required: boolean
}

export interface RecordTable {
  id: string
  name: string
  description: string
  fields: RecordFieldDef[]
  createdAt: string
  updatedAt: string
  version: number
}

export interface RecordRow {
  id: string
  tableId: string
  values: Record<string, unknown>
  createdAt: string
  updatedAt: string
  version: number
}

export const RECORD_MAX_FIELDS = 50
export const RECORD_MAX_NAME_LENGTH = 80

export function isRecordFieldType(value: unknown): value is RecordFieldType {
  return typeof value === 'string' && (RECORD_FIELD_TYPES as readonly string[]).includes(value)
}

export function validateRecordTableName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('表名称不能为空')
  const text = raw.replace(/\s+/g, ' ').trim()
  if (text.length === 0) throw new Error('表名称不能为空')
  if (text.length > 120) throw new Error('表名称不能超过 120 个字符')
  return text
}

export function normalizeRecordTableFields(
  raw: unknown,
  idFactory: () => string = () => crypto.randomUUID(),
): RecordFieldDef[] {
  if (!Array.isArray(raw)) throw new Error('字段定义必须为数组')
  if (raw.length === 0) throw new Error('至少需要一个字段')
  if (raw.length > RECORD_MAX_FIELDS) throw new Error(`字段最多 ${RECORD_MAX_FIELDS} 个`)
  const fields: RecordFieldDef[] = []
  const names = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) throw new Error('字段定义必须为对象')
    const record = item as Record<string, unknown>
    if (typeof record.name !== 'string' || record.name.trim().length === 0) throw new Error('字段名称不能为空')
    const name = record.name.trim()
    if (name.length > RECORD_MAX_NAME_LENGTH) throw new Error(`字段名称不能超过 ${RECORD_MAX_NAME_LENGTH} 个字符`)
    const key = name.toLowerCase()
    if (names.has(key)) throw new Error(`字段名称重复：${name}`)
    names.add(key)
    const type: RecordFieldType = isRecordFieldType(record.type) ? record.type : 'text'
    if (record.type !== undefined && record.type !== null && !isRecordFieldType(record.type)) {
      throw new Error(`字段「${name}」类型不合法`)
    }
    const options: string[] = []
    if (type === 'select' || type === 'multi_select') {
      if (!Array.isArray(record.options)) throw new Error(`字段「${name}」缺少选项`)
      for (const option of record.options) {
        if (typeof option === 'string' && option.trim().length > 0) options.push(option.trim())
      }
      if (options.length === 0) throw new Error(`字段「${name}」至少需要一个选项`)
    }
    const id = typeof record.id === 'string' && record.id.trim().length > 0 ? record.id.trim() : idFactory()
    fields.push({ id, name, type, options, required: record.required === true })
  }
  return fields
}

function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim().length === 0) || (Array.isArray(value) && value.length === 0)
}

/** 校验一条记录值（task_reference 的任务存在性由服务层二次校验）。 */
export function validateRecordValues(
  table: RecordTable,
  raw: unknown,
): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('记录值必须为对象')
  const input = raw as Record<string, unknown>
  const known = new Set(table.fields.map((field) => field.id))
  for (const key of Object.keys(input)) {
    if (!known.has(key)) throw new Error(`未知字段：${key}`)
  }
  const values: Record<string, unknown> = {}
  for (const field of table.fields) {
    const value = input[field.id]
    if (isEmptyValue(value)) {
      if (field.required) throw new Error(`字段「${field.name}」为必填`)
      values[field.id] = null
      continue
    }
    switch (field.type) {
      case 'text':
      case 'textarea':
      case 'url': {
        if (typeof value !== 'string') throw new Error(`字段「${field.name}」必须为文本`)
        const max = field.type === 'textarea' ? 5000 : 500
        if (value.length > max) throw new Error(`字段「${field.name}」长度不能超过 ${max}`)
        if (field.type === 'url' && !/^https?:\/\//i.test(value)) throw new Error(`字段「${field.name}」必须为 http(s) URL`)
        values[field.id] = value.trim()
        break
      }
      case 'number': {
        const number = typeof value === 'number' ? value : Number(value)
        if (!Number.isFinite(number)) throw new Error(`字段「${field.name}」必须为数字`)
        values[field.id] = number
        break
      }
      case 'date':
        if (typeof value !== 'string' || !isIsoDate(value.trim())) throw new Error(`字段「${field.name}」格式应为 yyyy-mm-dd`)
        values[field.id] = value.trim()
        break
      case 'select':
        if (typeof value !== 'string' || !field.options.includes(value)) throw new Error(`字段「${field.name}」选项不合法`)
        values[field.id] = value
        break
      case 'multi_select': {
        if (!Array.isArray(value)) throw new Error(`字段「${field.name}」必须为数组`)
        const picks = value.filter((item): item is string => typeof item === 'string')
        if (picks.some((item) => !field.options.includes(item))) throw new Error(`字段「${field.name}」选项不合法`)
        values[field.id] = [...new Set(picks)]
        break
      }
      case 'boolean':
        if (typeof value !== 'boolean') throw new Error(`字段「${field.name}」必须为布尔值`)
        values[field.id] = value
        break
      case 'task_reference':
        if (typeof value !== 'string' || value.trim().length === 0) throw new Error(`字段「${field.name}」必须为任务 id`)
        values[field.id] = value.trim()
        break
    }
  }
  return values
}

/** 简单 CSV 解析（支持双引号转义与换行）；首行为表头，按字段名或字段 id 匹配。 */
export function parseCsv(input: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') { cell += '"'; i += 1 }
        else inQuotes = false
      } else cell += char
    } else if (char === '"') inQuotes = true
    else if (char === ',') { row.push(cell); cell = '' }
    else if (char === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (char !== '\r') cell += char
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row) }
  return rows.filter((cells) => cells.some((value) => value.trim().length > 0)).slice(0, 501)
}

export function csvToRecords(table: RecordTable, csv: string): { rows: Record<string, unknown>[]; errors: string[] } {
  if (csv.length > 1_000_000) throw new Error('CSV 不能超过 1MB')
  const parsed = parseCsv(csv)
  if (parsed.length === 0) throw new Error('CSV 为空')
  const headers = parsed[0].map((item) => item.trim())
  const fieldByIdOrName = new Map<string, RecordFieldDef>()
  for (const field of table.fields) {
    fieldByIdOrName.set(field.id, field)
    fieldByIdOrName.set(field.name, field)
    fieldByIdOrName.set(field.name.toLowerCase(), field)
  }
  const columns = headers.map((header) => fieldByIdOrName.get(header) ?? fieldByIdOrName.get(header.toLowerCase()) ?? null)
  const errors: string[] = []
  const rows: Record<string, unknown>[] = []
  for (let i = 1; i < parsed.length; i += 1) {
    const cells = parsed[i]
    const raw: Record<string, unknown> = {}
    for (let c = 0; c < columns.length; c += 1) {
      const field = columns[c]
      if (field === null) { errors.push(`第 ${i + 1} 行：未知列 ${headers[c]}`); continue }
      let value: unknown = cells[c] ?? ''
      if (field.type === 'number') value = value === '' ? null : Number(value)
      else if (field.type === 'boolean') value = value === '' ? null : ['true', '1', 'yes', '是'].includes(String(value).toLowerCase())
      else if (field.type === 'multi_select') value = String(value).split(/[;；]/).map((item) => item.trim()).filter(Boolean)
      raw[field.id] = value === '' ? null : value
    }
    try {
      rows.push(validateRecordValues(table, raw))
    } catch (cause) {
      errors.push(`第 ${i + 1} 行：${cause instanceof Error ? cause.message : '校验失败'}`)
    }
  }
  return { rows, errors }
}

export function normalizeRecordTableStored(raw: unknown): RecordTable | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.createdAt !== 'string') return null
  let fields: RecordFieldDef[] = []
  try { fields = normalizeRecordTableFields(item.fields) } catch { return null }
  return {
    id: item.id,
    name: item.name,
    description: typeof item.description === 'string' ? item.description : '',
    fields,
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : item.createdAt,
    version: typeof item.version === 'number' && item.version >= 1 ? Math.trunc(item.version) : 1,
  }
}

export function normalizeRecordRowStored(raw: unknown): RecordRow | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (typeof item.id !== 'string' || typeof item.tableId !== 'string' || typeof item.createdAt !== 'string') return null
  if (typeof item.values !== 'object' || item.values === null || Array.isArray(item.values)) return null
  return {
    id: item.id,
    tableId: item.tableId,
    values: item.values as Record<string, unknown>,
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : item.createdAt,
    version: typeof item.version === 'number' && item.version >= 1 ? Math.trunc(item.version) : 1,
  }
}
