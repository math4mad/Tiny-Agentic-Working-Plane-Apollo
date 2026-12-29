/**
 * Plane P2-3a：轻量 Initiative（跨项目战略目标，additive；不改 Proposal/Project 语义）。
 */
export const INITIATIVE_STATUSES = ['draft', 'active', 'paused', 'completed'] as const
export type InitiativeStatus = (typeof INITIATIVE_STATUSES)[number]
export const INITIATIVE_PRIORITIES = ['high', 'medium', 'low'] as const
export type InitiativePriority = (typeof INITIATIVE_PRIORITIES)[number]

export interface Initiative {
  id: string
  title: string
  description: string
  status: InitiativeStatus
  priority: InitiativePriority
  ownerId: string | null
  targetDate: string | null
  projectIds: string[]
  parentId: string | null
  version: number
  createdAt: string
  updatedAt: string
  createdBy: string
}

export function validateInitiativeTitle(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Initiative 标题不能为空')
  const title = raw.replace(/\s+/g, ' ').trim()
  if (title.length === 0) throw new Error('Initiative 标题不能为空')
  if (title.length > 120) throw new Error('Initiative 标题不能超过 120 个字符')
  return title
}

export function normalizeInitiativeDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('Initiative 描述不合法')
  const text = raw.trim()
  if (text.length > 4000) throw new Error('Initiative 描述不能超过 4000 个字符')
  return text
}

export function normalizeInitiativeStatus(raw: unknown): InitiativeStatus {
  return typeof raw === 'string' && (INITIATIVE_STATUSES as readonly string[]).includes(raw)
    ? (raw as InitiativeStatus)
    : 'draft'
}

export function normalizeInitiativePriority(raw: unknown): InitiativePriority {
  return typeof raw === 'string' && (INITIATIVE_PRIORITIES as readonly string[]).includes(raw)
    ? (raw as InitiativePriority)
    : 'medium'
}

export function normalizeInitiativeTargetDate(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('目标日期格式应为 yyyy-mm-dd')
  const text = raw.trim()
  if (text.length === 0) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error('目标日期格式应为 yyyy-mm-dd')
  const ms = Date.parse(`${text}T00:00:00.000Z`)
  if (!Number.isFinite(ms)) throw new Error('目标日期格式应为 yyyy-mm-dd')
  return text
}

export function normalizeInitiativeProjectIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter((id) => id.length > 0))].slice(0, 50)
}

export function normalizeInitiativeStored(raw: unknown): Initiative | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<Initiative>
  if (typeof item.id !== 'string' || item.id.length === 0) return null
  if (typeof item.title !== 'string' || item.title.trim().length === 0) return null
  if (typeof item.createdAt !== 'string' || item.createdAt.length === 0) return null
  const status = typeof item.status === 'string' && (INITIATIVE_STATUSES as readonly string[]).includes(item.status) ? (item.status as InitiativeStatus) : 'draft'
  const priority = typeof item.priority === 'string' && (INITIATIVE_PRIORITIES as readonly string[]).includes(item.priority) ? (item.priority as InitiativePriority) : 'medium'
  return {
    id: item.id,
    title: item.title.trim(),
    description: typeof item.description === 'string' ? item.description : '',
    status,
    priority,
    ownerId: typeof item.ownerId === 'string' && item.ownerId.length > 0 ? item.ownerId : null,
    targetDate: typeof item.targetDate === 'string' && item.targetDate.length > 0 ? item.targetDate : null,
    projectIds: normalizeInitiativeProjectIds(item.projectIds),
    parentId: typeof item.parentId === 'string' && item.parentId.length > 0 ? item.parentId : null,
    version: typeof item.version === 'number' && item.version > 0 ? Math.trunc(item.version) : 1,
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : item.createdAt,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
  }
}
