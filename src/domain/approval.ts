/**
 * Asana 吸纳 P1-11：通用业务审批（Approval，独立于 TaskAcceptance）与 Proofing 区域批注模型。
 */
import { isIsoDate } from './date'

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'changes_requested'] as const
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number]
export const APPROVAL_DECISIONS = ['approved', 'rejected', 'changes_requested'] as const
export type ApprovalDecisionValue = (typeof APPROVAL_DECISIONS)[number]

export interface ApprovalDecision {
  id: string
  actorId: string
  actorName: string
  decision: ApprovalDecisionValue
  comment: string
  createdAt: string
}

export interface Approval {
  id: string
  taskId: string
  projectId: string | null
  title: string
  description: string
  status: ApprovalStatus
  requestedBy: string
  requestedByName: string
  approverIds: string[]
  dueDate: string | null
  decisions: ApprovalDecision[]
  createdAt: string
  updatedAt: string
  version: number
}

export interface ApprovalDraft {
  taskId: string
  title?: string | null
  description?: string | null
  approverIds?: string[] | null
  dueDate?: string | null
}

export function isApprovalStatus(value: unknown): value is ApprovalStatus {
  return typeof value === 'string' && (APPROVAL_STATUSES as readonly string[]).includes(value)
}
export function isApprovalDecision(value: unknown): value is ApprovalDecisionValue {
  return typeof value === 'string' && (APPROVAL_DECISIONS as readonly string[]).includes(value)
}

export function normalizeApprovalTitle(raw: unknown, fallback: string): string {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim().length === 0)) {
    return fallback.slice(0, 160)
  }
  if (typeof raw !== 'string') throw new Error('审批标题不合法')
  const title = raw.replace(/\s+/g, ' ').trim()
  if (title.length > 160) throw new Error('审批标题不能超过 160 个字符')
  return title
}
export function normalizeApprovalDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('审批说明不合法')
  const text = raw.trim()
  if (text.length > 4000) throw new Error('审批说明不能超过 4000 个字符')
  return text
}
export function normalizeApproverIds(raw: unknown): string[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error('审批人列表必须为数组')
  return [...new Set(raw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map((id) => id.trim()))].slice(0, 50)
}
export function normalizeApprovalDueDate(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('审批截止日期格式应为 yyyy-mm-dd')
  const text = raw.trim()
  if (text.length === 0) return null
  if (!isIsoDate(text)) throw new Error('审批截止日期格式应为 yyyy-mm-dd')
  return text
}

export function normalizeApprovalStored(raw: unknown): Approval | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<Approval>
  if (typeof item.id !== 'string' || typeof item.taskId !== 'string' || typeof item.title !== 'string') return null
  if (typeof item.createdAt !== 'string') return null
  return {
    id: item.id,
    taskId: item.taskId,
    projectId: typeof item.projectId === 'string' ? item.projectId : null,
    title: item.title,
    description: typeof item.description === 'string' ? item.description : '',
    status: isApprovalStatus(item.status) ? item.status : 'pending',
    requestedBy: typeof item.requestedBy === 'string' ? item.requestedBy : '',
    requestedByName: typeof item.requestedByName === 'string' ? item.requestedByName : '',
    approverIds: Array.isArray(item.approverIds) ? item.approverIds.filter((id): id is string => typeof id === 'string') : [],
    dueDate: typeof item.dueDate === 'string' && item.dueDate.length > 0 ? item.dueDate : null,
    decisions: Array.isArray(item.decisions) ? item.decisions : [],
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : item.createdAt,
    version: typeof item.version === 'number' && item.version >= 1 ? Math.trunc(item.version) : 1,
  }
}

export interface ProofingAnnotation {
  id: string
  taskId: string
  projectId: string | null
  attachmentId: string
  page: number
  x: number
  y: number
  width: number
  height: number
  comment: string
  authorId: string
  authorName: string
  commentId: string | null
  createdAt: string
  updatedAt: string
  version: number
}

export interface ProofingAnnotationDraft {
  taskId: string
  attachmentId: string
  page?: number | null
  x: number
  y: number
  width: number
  height: number
  comment: string
}

function normalizedCoordinate(raw: unknown, label: string): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 1) {
    throw new Error(`${label}坐标必须为 0–1 的归一化数值`)
  }
  return Math.round(raw * 10000) / 10000
}

export function normalizeProofingAnnotationDraft(draft: ProofingAnnotationDraft): {
  page: number
  x: number
  y: number
  width: number
  height: number
  comment: string
} {
  const page = draft.page === undefined || draft.page === null ? 1 : Math.trunc(draft.page)
  if (!Number.isFinite(page) || page < 1 || page > 10000) throw new Error('批注页码必须为正整数')
  const x = normalizedCoordinate(draft.x, 'x')
  const y = normalizedCoordinate(draft.y, 'y')
  const width = normalizedCoordinate(draft.width, 'width')
  const height = normalizedCoordinate(draft.height, 'height')
  if (width <= 0 || height <= 0) throw new Error('批注区域宽高必须大于 0')
  if (x + width > 1.0001 || y + height > 1.0001) throw new Error('批注区域不能超出页面范围')
  if (typeof draft.comment !== 'string' || draft.comment.trim().length === 0) throw new Error('批注内容不能为空')
  const comment = draft.comment.trim()
  if (comment.length > 2000) throw new Error('批注内容不能超过 2000 个字符')
  return { page, x, y, width, height, comment }
}

export function normalizeProofingAnnotationStored(raw: unknown): ProofingAnnotation | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<ProofingAnnotation>
  if (
    typeof item.id !== 'string' ||
    typeof item.taskId !== 'string' ||
    typeof item.attachmentId !== 'string' ||
    typeof item.createdAt !== 'string' ||
    typeof item.comment !== 'string'
  ) {
    return null
  }
  if (
    typeof item.page !== 'number' ||
    typeof item.x !== 'number' ||
    typeof item.y !== 'number' ||
    typeof item.width !== 'number' ||
    typeof item.height !== 'number'
  ) {
    return null
  }
  return {
    id: item.id,
    taskId: item.taskId,
    projectId: typeof item.projectId === 'string' ? item.projectId : null,
    attachmentId: item.attachmentId,
    page: Math.trunc(item.page),
    x: item.x,
    y: item.y,
    width: item.width,
    height: item.height,
    comment: item.comment,
    authorId: typeof item.authorId === 'string' ? item.authorId : '',
    authorName: typeof item.authorName === 'string' ? item.authorName : '',
    commentId: typeof item.commentId === 'string' ? item.commentId : null,
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : item.createdAt,
    version: typeof item.version === 'number' && item.version >= 1 ? Math.trunc(item.version) : 1,
  }
}
