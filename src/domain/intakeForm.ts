/**
 * Plane 吸纳 P1-5a：外部 Intake Form 领域模型、字段校验与公开提交脱敏。
 *
 * - IntakeForm 由工作区 owner/admin 管理，token 为高熵随机字符串；
 * - 公开端点 /intake/<token> 仅暴露标题 / 说明 / 字段定义，不包含 workspaceId / projectId /
 *   创建者 / 内部 id / 提交统计等内部信息；
 * - 提交校验纯函数：验证字段必填 / 类型 / 长度 / 下拉选项 / 邮箱 / 数字，并组合为任务标题与备注；
 * - 提交创建 origin=form 的任务，由任务服务按项目 triageEnabled 与 Triage 规则进入分诊。
 */
export const INTAKE_FIELD_TYPES = [
  'text',
  'textarea',
  'email',
  'select',
  'checkbox',
  'number',
  'file',
] as const
export type IntakeFieldType = (typeof INTAKE_FIELD_TYPES)[number]

export const INTAKE_MAX_FIELDS = 30
export const INTAKE_MAX_TITLE_LENGTH = 120
export const INTAKE_MAX_SUBMISSION_TITLE_LENGTH = 140
export const INTAKE_MAX_DESCRIPTION_LENGTH = 2000
export const INTAKE_MAX_NOTES_LENGTH = 4000
export const INTAKE_MAX_COMPOSED_NOTES_LENGTH = 10000
export const INTAKE_MAX_CONFIRMATION_LENGTH = 1000
export const INTAKE_MAX_SHOW_IF_DEPTH = 5
export const INTAKE_SHOW_IF_OPERATORS = [
  'equals',
  'not_equals',
  'includes',
  'is_checked',
  'is_not_empty',
] as const
export type IntakeShowIfOperator = (typeof INTAKE_SHOW_IF_OPERATORS)[number]

export interface IntakeFieldShowIf {
  fieldKey: string
  operator: IntakeShowIfOperator
  value: string | boolean | null
}

export interface IntakeFormBranding {
  accentColor: string | null
  backgroundColor: string | null
  logoText: string | null
}

const RESERVED_FIELD_KEYS = new Set(['title', 'notes', 'website', 'fields'])

export interface IntakeFormField {
  key: string
  label: string
  type: IntakeFieldType
  required: boolean
  placeholder: string | null
  options: string[]
  maxLength: number
  /** 条件显示（分支逻辑）：仅当条件满足时展示与校验该字段。 */
  showIf: IntakeFieldShowIf | null
}

export interface IntakeForm {
  id: string
  workspaceId: string
  projectId: string
  token: string
  title: string
  description: string
  fields: IntakeFormField[]
  confirmationMessage: string
  branding: IntakeFormBranding
  embedEnabled: boolean
  enabled: boolean
  turnstileRequired: boolean
  createdAt: string
  createdBy: string
  updatedAt: string
  version: number
  submitCount: number
  lastSubmittedAt: string | null
}

export interface IntakeFormDraft {
  projectId: string
  title: string
  description?: string | null
  fields?: IntakeFormField[] | unknown
  confirmationMessage?: string | null
  branding?: IntakeFormBranding | unknown
  embedEnabled?: boolean | null
  enabled?: boolean | null
  turnstileRequired?: boolean | null
}

export interface IntakeFormPatch {
  projectId?: string | null
  title?: string | null
  description?: string | null
  fields?: IntakeFormField[] | unknown
  confirmationMessage?: string | null
  branding?: IntakeFormBranding | unknown
  embedEnabled?: boolean | null
  enabled?: boolean | null
  turnstileRequired?: boolean | null
  expectedVersion?: number | null
}

/** 公开 GET 返回的表单结构（绝对不包含内部字段 / id / token）。 */
export interface PublicIntakeFormData {
  title: string
  description: string
  fields: IntakeFormField[]
  confirmationMessage: string
  branding: IntakeFormBranding
  turnstileRequired: boolean
}

export interface IntakeSubmissionAnswer {
  key: string
  label: string
  type: IntakeFieldType
  value: string
}

export interface IntakeSubmissionValidated {
  title: string
  notes: string
  answers: IntakeSubmissionAnswer[]
}

export type IntakeSubmissionValidation =
  | { ok: true; value: IntakeSubmissionValidated }
  | {
      ok: false
      error: 'invalid_submission' | 'validation_failed' | 'spam_detected' | 'notes_too_long'
      message: string
      fieldErrors?: Record<string, string>
    }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isIntakeFieldType(value: unknown): value is IntakeFieldType {
  return typeof value === 'string' && (INTAKE_FIELD_TYPES as readonly string[]).includes(value)
}

export function isValidIntakeTokenShape(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{24,96}$/.test(token)
}

function normalizeSingleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

/** 校验并归一化表单标题（单一文本行，1–120 字符）。 */
export function validateIntakeFormTitle(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('表单标题不能为空')
  const title = normalizeSingleLine(raw)
  if (title.length === 0) throw new Error('表单标题不能为空')
  if (title.length > INTAKE_MAX_TITLE_LENGTH) {
    throw new Error(`表单标题不能超过 ${INTAKE_MAX_TITLE_LENGTH} 个字符`)
  }
  return title
}

/** 归一化表单说明（可为空，≤2000 字符）。 */
export function normalizeIntakeFormDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('表单说明不合法')
  const text = raw.trim()
  if (text.length > INTAKE_MAX_DESCRIPTION_LENGTH) {
    throw new Error(`表单说明不能超过 ${INTAKE_MAX_DESCRIPTION_LENGTH} 个字符`)
  }
  return text
}

/** 归一化确认文案（≤1000 字符；空则使用默认文案）。 */
export function normalizeIntakeConfirmationMessage(raw: unknown): string {
  if (raw === undefined || raw === null) return '提交成功'
  if (typeof raw !== 'string') throw new Error('确认文案不合法')
  const text = raw.trim()
  if (text.length === 0) return '提交成功'
  if (text.length > INTAKE_MAX_CONFIRMATION_LENGTH) {
    throw new Error(`确认文案不能超过 ${INTAKE_MAX_CONFIRMATION_LENGTH} 个字符`)
  }
  return text
}

function normalizeBrandingColor(raw: unknown, label: string): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error(`${label}不合法`)
  const text = raw.trim()
  if (text.length === 0) return null
  if (!/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(text)) {
    throw new Error(`${label}必须为 #RGB 或 #RRGGBB 颜色`)
  }
  return text
}

export function normalizeIntakeBranding(raw: unknown): IntakeFormBranding {
  if (raw === undefined || raw === null) {
    return { accentColor: null, backgroundColor: null, logoText: null }
  }
  if (!isRecord(raw)) throw new Error('品牌化配置不合法')
  let logoText: string | null = null
  if (raw.logoText !== undefined && raw.logoText !== null) {
    if (typeof raw.logoText !== 'string') throw new Error('Logo 文案不合法')
    const text = normalizeSingleLine(raw.logoText)
    if (text.length > 40) throw new Error('Logo 文案不能超过 40 个字符')
    logoText = text.length > 0 ? text : null
  }
  return {
    accentColor: normalizeBrandingColor(raw.accentColor, '强调色'),
    backgroundColor: normalizeBrandingColor(raw.backgroundColor, '背景色'),
    logoText,
  }
}

function normalizeShowIf(raw: unknown, fieldKey: string): IntakeFieldShowIf | null {
  if (raw === undefined || raw === null) return null
  if (!isRecord(raw)) throw new Error(`表单字段「${fieldKey}」showIf 不合法`)
  if (typeof raw.fieldKey !== 'string' || raw.fieldKey.trim().length === 0) {
    throw new Error(`表单字段「${fieldKey}」showIf 缺少 fieldKey`)
  }
  const fieldKeyRef = raw.fieldKey.trim()
  if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(fieldKeyRef)) {
    throw new Error(`表单字段「${fieldKey}」showIf.fieldKey 不合法`)
  }
  if (raw.operator !== undefined && raw.operator !== null && !(INTAKE_SHOW_IF_OPERATORS as readonly string[]).includes(String(raw.operator))) {
    throw new Error(`表单字段「${fieldKey}」showIf.operator 不合法`)
  }
  const operator: IntakeShowIfOperator = (raw.operator ?? 'equals') as IntakeShowIfOperator
  let value: string | boolean | null = null
  if (operator === 'is_checked') {
    value = raw.value !== false
  } else if (operator !== 'is_not_empty') {
    if (typeof raw.value === 'boolean') value = raw.value
    else value = typeof raw.value === 'string' ? raw.value.slice(0, 200) : ''
  }
  return { fieldKey: fieldKeyRef, operator, value }
}

/** 校验 showIf 引用 / 自引用 / 环 / 最大嵌套深度（5 层）。 */
function validateShowIfGraph(fields: readonly IntakeFormField[]): void {
  const byKey = new Map(fields.map((field) => [field.key.toLowerCase(), field]))
  for (const field of fields) {
    if (field.showIf === null) continue
    const ref = field.showIf.fieldKey.toLowerCase()
    if (ref === field.key.toLowerCase()) throw new Error(`表单字段「${field.key}」showIf 不能引用自身`)
    if (!byKey.has(ref)) throw new Error(`表单字段「${field.key}」showIf 引用了不存在的字段：${field.showIf.fieldKey}`)
    const seen = new Set<string>()
    let cursor: IntakeFormField | undefined = field
    let depth = 0
    while (cursor !== undefined && cursor.showIf !== null) {
      const key = cursor.key.toLowerCase()
      if (seen.has(key)) throw new Error(`表单字段 showIf 存在循环依赖：${field.key}`)
      seen.add(key)
      depth += 1
      if (depth > INTAKE_MAX_SHOW_IF_DEPTH) {
        throw new Error(`表单字段 showIf 嵌套超过 ${INTAKE_MAX_SHOW_IF_DEPTH} 层上限`)
      }
      cursor = byKey.get(cursor.showIf.fieldKey.toLowerCase())
    }
  }
}

/** 归一化项目 id（必填非空）。 */
export function normalizeIntakeProjectId(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('所属项目不能为空')
  const id = raw.trim()
  if (id.length === 0) throw new Error('所属项目不能为空')
  if (id.length > 120) throw new Error('所属项目不合法')
  return id
}

function defaultMaxLengthForType(type: IntakeFieldType): number {
  switch (type) {
    case 'text':
      return 200
    case 'textarea':
      return 2000
    case 'email':
      return 254
    case 'select':
      return 100
    case 'number':
      return 40
    case 'checkbox':
      return 0
    case 'file':
      return 0
  }
}

function normalizeSelectOptions(label: string, raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new Error(`下拉字段「${label}」缺少选项`)
  const options: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const option = item.trim()
    if (option.length === 0) continue
    if (option.length > 100) throw new Error(`下拉字段「${label}」选项不能超过 100 个字符`)
    const key = option.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    options.push(option)
    if (options.length > 50) throw new Error(`下拉字段「${label}」最多 50 个选项`)
  }
  if (options.length === 0) throw new Error(`下拉字段「${label}」至少需要一个选项`)
  return options
}

/** 校验并归一化表单字段定义数组（最多 30 个，key 唯一且非保留字）。 */
export function normalizeIntakeFormFields(raw: unknown): IntakeFormField[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error('表单字段必须为数组')
  if (raw.length > INTAKE_MAX_FIELDS) {
    throw new Error(`表单字段最多 ${INTAKE_MAX_FIELDS} 个`)
  }
  const fields: IntakeFormField[] = []
  const seenKeys = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item)) throw new Error('表单字段定义必须为对象')
    if (typeof item.key !== 'string') throw new Error('表单字段 key 不能为空')
    const key = item.key.trim()
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(key)) {
      throw new Error(`表单字段 key 不合法：${key || '(空)'}`)
    }
    if (RESERVED_FIELD_KEYS.has(key.toLowerCase())) {
      throw new Error(`表单字段 key 不能使用保留字：${key}`)
    }
    const keyLower = key.toLowerCase()
    if (seenKeys.has(keyLower)) throw new Error(`表单字段 key 重复：${key}`)
    seenKeys.add(keyLower)
    if (typeof item.label !== 'string' || item.label.trim().length === 0) {
      throw new Error(`表单字段「${key}」缺少 label`)
    }
    const label = normalizeSingleLine(item.label)
    if (label.length > 80) throw new Error(`表单字段「${key}」label 不能超过 80 个字符`)
    const type: IntakeFieldType = isIntakeFieldType(item.type) ? item.type : 'text'
    if (item.type !== undefined && item.type !== null && !isIntakeFieldType(item.type)) {
      throw new Error(`表单字段「${key}」类型不合法`)
    }
    const required = item.required === true
    let placeholder: string | null = null
    if (item.placeholder !== undefined && item.placeholder !== null) {
      if (typeof item.placeholder !== 'string') throw new Error(`表单字段「${key}」placeholder 不合法`)
      const text = item.placeholder.trim()
      if (text.length > 120) throw new Error(`表单字段「${key}」placeholder 不能超过 120 个字符`)
      placeholder = text.length > 0 ? text : null
    }
    const options = type === 'select' ? normalizeSelectOptions(label, item.options) : []
    let maxLength = defaultMaxLengthForType(type)
    if (type !== 'checkbox' && type !== 'file' && item.maxLength !== undefined && item.maxLength !== null) {
      if (
        typeof item.maxLength !== 'number' ||
        !Number.isFinite(item.maxLength) ||
        item.maxLength < 1 ||
        item.maxLength > 5000
      ) {
        throw new Error(`表单字段「${key}」maxLength 必须在 1–5000 之间`)
      }
      maxLength = Math.trunc(item.maxLength)
    }
    const showIf = normalizeShowIf(item.showIf, key)
    fields.push({
      key,
      label,
      type,
      required,
      placeholder,
      options,
      maxLength,
      showIf,
    })
  }
  validateShowIfGraph(fields)
  return fields
}

/** 归一化持久化表单（兼容旧数据 / 损坏数据）。 */
export function normalizeIntakeFormStored(raw: unknown): IntakeForm | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null
  if (typeof raw.workspaceId !== 'string' || raw.workspaceId.length === 0) return null
  if (typeof raw.projectId !== 'string' || raw.projectId.length === 0) return null
  if (!isValidIntakeTokenShape(raw.token)) return null
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null
  if (typeof raw.createdAt !== 'string' || raw.createdAt.length === 0) return null
  let fields: IntakeFormField[]
  try {
    fields = normalizeIntakeFormFields(raw.fields)
  } catch {
    return null
  }
  let confirmationMessage = '提交成功'
  try {
    confirmationMessage = normalizeIntakeConfirmationMessage(raw.confirmationMessage)
  } catch {
    confirmationMessage = '提交成功'
  }
  let branding: IntakeFormBranding = { accentColor: null, backgroundColor: null, logoText: null }
  try {
    branding = normalizeIntakeBranding(raw.branding)
  } catch {
    branding = { accentColor: null, backgroundColor: null, logoText: null }
  }
  return {
    id: raw.id,
    workspaceId: raw.workspaceId,
    projectId: raw.projectId,
    token: raw.token,
    title: normalizeSingleLine(raw.title),
    description: typeof raw.description === 'string' ? raw.description : '',
    fields,
    confirmationMessage,
    branding,
    embedEnabled: raw.embedEnabled === true,
    enabled: raw.enabled !== false,
    turnstileRequired: raw.turnstileRequired === true,
    createdAt: raw.createdAt,
    createdBy: typeof raw.createdBy === 'string' ? raw.createdBy : '',
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0 ? raw.updatedAt : raw.createdAt,
    version:
      typeof raw.version === 'number' && Number.isFinite(raw.version) && raw.version >= 1
        ? Math.trunc(raw.version)
        : 1,
    submitCount:
      typeof raw.submitCount === 'number' &&
      Number.isFinite(raw.submitCount) &&
      raw.submitCount >= 0
        ? Math.trunc(raw.submitCount)
        : 0,
    lastSubmittedAt:
      typeof raw.lastSubmittedAt === 'string' && raw.lastSubmittedAt.length > 0
        ? raw.lastSubmittedAt
        : null,
  }
}

/** 生成公开 GET 返回的数据：只包含可公开字段，不含任何内部 id / 统计。 */
export function buildPublicIntakeFormData(form: IntakeForm): PublicIntakeFormData {
  return {
    title: form.title,
    description: form.description,
    fields: form.fields.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      required: field.required,
      placeholder: field.placeholder,
      options: [...field.options],
      maxLength: field.maxLength,
      showIf: field.showIf === null ? null : { ...field.showIf },
    })),
    confirmationMessage: form.confirmationMessage,
    branding: { ...form.branding },
    turnstileRequired: form.turnstileRequired,
  }
}

function parseCheckboxValue(value: unknown): boolean | null {
  if (value === undefined || value === null || value === '') return false
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (['true', '1', 'on', 'yes'].includes(normalized)) return true
    if (['false', '0', 'off', 'no'].includes(normalized)) return false
  }
  if (typeof value === 'number' && (value === 0 || value === 1)) return value === 1
  return null
}

function fieldValueToString(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/** 计算条件字段是否显示（供公开表单初始渲染 / 服务端校验共用）。 */
export function matchesIntakeShowIf(
  condition: IntakeFieldShowIf,
  rawFields: Record<string, unknown>,
): boolean {
  const raw = rawFields[condition.fieldKey]
  if (condition.operator === 'is_checked') {
    const checked = parseCheckboxValue(raw) === true
    return condition.value === false ? !checked : checked
  }
  if (condition.operator === 'is_not_empty') {
    if (typeof raw === 'boolean') return raw
    if (typeof raw === 'number') return true
    return typeof raw === 'string' && raw.trim().length > 0
  }
  const actual = raw === undefined || raw === null ? '' : Array.isArray(raw) ? raw.join(',') : String(raw)
  const expected = condition.value === null || condition.value === undefined ? '' : String(condition.value)
  if (condition.operator === 'equals') return actual === expected
  if (condition.operator === 'not_equals') return actual !== expected
  return actual.toLowerCase().includes(expected.toLowerCase())
}

/**
 * 校验一次公开提交并组合任务标题 / 备注（纯函数，不写盘）。
 * - 标题 / 备注为顶层固定字段；fields 必须与表单定义一致（未知字段拒绝）；
 * - 备注只包含表单标题与用户提交内容，不含内部 projectId / workspaceId 等字段。
 */
export function validateIntakeSubmission(
  form: IntakeForm,
  input: unknown,
): IntakeSubmissionValidation {
  if (!isRecord(input)) {
    return { ok: false, error: 'invalid_submission', message: '提交格式不合法' }
  }
  if (typeof input.website === 'string' && input.website.trim().length > 0) {
    return { ok: false, error: 'spam_detected', message: '提交被拒绝' }
  }
  const fieldErrors: Record<string, string> = {}
  const rawTitle = input.title
  if (typeof rawTitle !== 'string') {
    fieldErrors.title = '标题不能为空'
  } else {
    const title = normalizeSingleLine(rawTitle)
    if (title.length === 0) fieldErrors.title = '标题不能为空'
    else if (title.length > INTAKE_MAX_SUBMISSION_TITLE_LENGTH) {
      fieldErrors.title = `标题不能超过 ${INTAKE_MAX_SUBMISSION_TITLE_LENGTH} 个字符`
    }
  }
  let notes = ''
  if (input.notes !== undefined && input.notes !== null) {
    if (typeof input.notes !== 'string') {
      fieldErrors.notes = '备注必须为文本'
    } else {
      notes = input.notes.trim()
      if (notes.length > INTAKE_MAX_NOTES_LENGTH) {
        fieldErrors.notes = `备注不能超过 ${INTAKE_MAX_NOTES_LENGTH} 个字符`
      }
    }
  }
  let rawFields: Record<string, unknown> = {}
  if (input.fields !== undefined && input.fields !== null) {
    if (!isRecord(input.fields)) {
      fieldErrors.fields = '字段格式不合法'
    } else {
      rawFields = input.fields
    }
  }
  const definedKeys = new Set(form.fields.map((field) => field.key))
  for (const key of Object.keys(rawFields)) {
    if (!definedKeys.has(key)) {
      fieldErrors[key] = '未定义的表单字段'
    }
  }
  const answers: IntakeSubmissionAnswer[] = []
  for (const field of form.fields) {
    if (field.showIf !== null && !matchesIntakeShowIf(field.showIf, rawFields)) continue
    const value = rawFields[field.key]
    if (field.type === 'file') {
      if (value === undefined || value === null || value === '') {
        if (field.required) fieldErrors[field.key] = '此项必填'
        continue
      }
      let filename = ''
      if (typeof value === 'string') filename = value.trim()
      else if (isRecord(value) && typeof value.filename === 'string') filename = value.filename.trim()
      if (filename.length === 0) {
        if (field.required) fieldErrors[field.key] = '此项必填'
        continue
      }
      if (filename.length > 255) {
        fieldErrors[field.key] = '文件名不能超过 255 个字符'
        continue
      }
      answers.push({ key: field.key, label: field.label, type: field.type, value: filename })
      continue
    }
    if (field.type === 'checkbox') {
      const checked = parseCheckboxValue(value)
      if (checked === null) {
        fieldErrors[field.key] = '请提供有效的勾选值'
        continue
      }
      if (field.required && !checked) {
        fieldErrors[field.key] = '此项必填'
        continue
      }
      if (checked) {
        answers.push({ key: field.key, label: field.label, type: field.type, value: '是' })
      }
      continue
    }
    if (value === undefined || value === null) {
      if (field.required) fieldErrors[field.key] = '此项必填'
      continue
    }
    const text = fieldValueToString(value)
    if (text === null) {
      fieldErrors[field.key] = '字段值类型不合法'
      continue
    }
    const trimmed = text.trim()
    if (trimmed.length === 0) {
      if (field.required) fieldErrors[field.key] = '此项必填'
      continue
    }
    if (trimmed.length > field.maxLength) {
      fieldErrors[field.key] = `长度不能超过 ${field.maxLength} 个字符`
      continue
    }
    if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      fieldErrors[field.key] = '请输入有效的邮箱地址'
      continue
    }
    if (field.type === 'select' && !field.options.includes(trimmed)) {
      fieldErrors[field.key] = '请选择有效选项'
      continue
    }
    if (field.type === 'number' && !/^-?\d+(\.\d+)?$/.test(trimmed)) {
      fieldErrors[field.key] = '请输入有效数字'
      continue
    }
    answers.push({ key: field.key, label: field.label, type: field.type, value: trimmed })
  }
  if (Object.keys(fieldErrors).length > 0) {
    const first = Object.values(fieldErrors)[0] ?? '提交内容校验失败'
    return { ok: false, error: 'validation_failed', message: first, fieldErrors }
  }
  const title = normalizeSingleLine(String(input.title))
  const sections: string[] = [`## Intake Form 提交`, `- 表单：${form.title}`]
  if (notes.length > 0) {
    sections.push('', '### 提交人备注', notes)
  }
  if (answers.length > 0) {
    sections.push('', '### 表单字段')
    for (const answer of answers) {
      const rendered = answer.value.replace(/\r?\n/g, '\n  ')
      sections.push(`- **${answer.label}**：${rendered}`)
    }
  }
  const composed = sections.join('\n').trim()
  if (composed.length > INTAKE_MAX_COMPOSED_NOTES_LENGTH) {
    return { ok: false, error: 'notes_too_long', message: '提交内容过长，请精简后重试' }
  }
  return { ok: true, value: { title, notes: composed, answers } }
}
