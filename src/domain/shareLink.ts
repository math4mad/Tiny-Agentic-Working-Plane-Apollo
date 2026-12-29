/**
 * Plane 吸纳 P0-3a：只读分享链接领域模型（ShareLink）。
 *
 * - 资源类型：project（项目只读看板 / 列表）或 saved_view（保存视图只读）；
 * - token 为高熵随机字符串，仅 GraphQL 管理端（owner/admin）可见；公开端点 /share/<token> 不含内部鉴权；
 * - 支持过期（expiresAt）、撤销（revokedAt）、token 轮换（旧 token 立即失效）；
 * - 公开数据只包含允许字段（任务标题 / 状态 / 优先级 / 截止日 / 标签 / 里程碑 / 负责人显示名），
 *   永不包含 private 任务、备注正文、协作记录、附件、评论、Agent 运行、成员用户名 / 邮箱、workspaceId 等。
 */
export const SHARE_LINK_RESOURCE_KINDS = ['project', 'saved_view'] as const
export type ShareLinkResourceKind = (typeof SHARE_LINK_RESOURCE_KINDS)[number]

export interface ShareLink {
  id: string
  workspaceId: string
  resourceKind: ShareLinkResourceKind
  resourceId: string
  token: string
  expiresAt: string | null
  revokedAt: string | null
  createdAt: string
  createdBy: string
  lastViewedAt: string | null
  viewCount: number
}

export interface ShareLinkDraft {
  resourceKind: ShareLinkResourceKind | string
  resourceId: string
  expiresAt?: string | null
}

export interface ShareLinkView extends ShareLink {
  /** 派生字段：未撤销且未过期。 */
  active: boolean
}

export interface PublicShareTask {
  title: string
  status: string
  priority: string
  dueDate: string | null
  tags: string[]
  milestone: string | null
  assignee: string | null
}

export type PublicShareLayout = 'list' | 'board'

export interface PublicShareData {
  resourceKind: ShareLinkResourceKind
  resourceName: string
  layout: PublicShareLayout
  groupBy: string
  generatedAt: string
  expiresAt: string | null
  taskCount: number
  tasks: PublicShareTask[]
}

export const SHARE_TASK_STATUS_LABELS: Record<string, string> = {
  open: '待办',
  in_progress: '进行中',
  review: '待评审',
  completed: '已完成',
}

export const SHARE_TASK_PRIORITY_LABELS: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
}

export function isShareLinkResourceKind(value: unknown): value is ShareLinkResourceKind {
  return value === 'project' || value === 'saved_view'
}

export function normalizeShareLinkResourceKind(value: unknown): ShareLinkResourceKind {
  if (!isShareLinkResourceKind(value)) {
    throw new Error('分享资源类型不合法（可用：project / saved_view）')
  }
  return value
}

/** 归一化 resourceId：必填非空，长度受限。 */
export function normalizeShareResourceId(value: unknown): string {
  if (typeof value !== 'string') throw new Error('分享资源 id 不能为空')
  const id = value.trim()
  if (id.length === 0) throw new Error('分享资源 id 不能为空')
  if (id.length > 120) throw new Error('分享资源 id 不合法')
  return id
}

/** 归一化过期时间：null/空字符串 = 永不过期；否则应为合法 ISO 时间。 */
export function normalizeShareExpiresAt(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Error('分享过期时间格式不合法')
  const raw = value.trim()
  if (raw.length === 0) return null
  const ms = Date.parse(raw)
  if (!Number.isFinite(ms)) throw new Error('分享过期时间格式不合法')
  return new Date(ms).toISOString()
}

/** 分享链接当前是否有效（未撤销 + 未过期）。 */
export function isShareLinkActive(link: Pick<ShareLink, 'revokedAt' | 'expiresAt'>, now: Date = new Date()): boolean {
  if (link.revokedAt !== null) return false
  if (link.expiresAt === null) return true
  const expiresMs = Date.parse(link.expiresAt)
  return Number.isFinite(expiresMs) && expiresMs > now.getTime()
}

/** 归一化持久化分享链接（兼容旧数据 / 损坏字段）。 */
export function normalizeShareLink(raw: unknown): ShareLink | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<ShareLink>
  if (typeof item.id !== 'string' || item.id.length === 0) return null
  if (typeof item.workspaceId !== 'string' || item.workspaceId.length === 0) return null
  if (!isShareLinkResourceKind(item.resourceKind)) return null
  if (typeof item.resourceId !== 'string' || item.resourceId.length === 0) return null
  if (typeof item.token !== 'string' || item.token.length < 16) return null
  if (typeof item.createdAt !== 'string' || item.createdAt.length === 0) return null
  let expiresAt: string | null
  try {
    expiresAt = normalizeShareExpiresAt(item.expiresAt)
  } catch {
    return null
  }
  return {
    id: item.id,
    workspaceId: item.workspaceId,
    resourceKind: item.resourceKind,
    resourceId: item.resourceId,
    token: item.token,
    expiresAt,
    revokedAt:
      typeof item.revokedAt === 'string' && item.revokedAt.length > 0 ? item.revokedAt : null,
    createdAt: item.createdAt,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    lastViewedAt:
      typeof item.lastViewedAt === 'string' && item.lastViewedAt.length > 0
        ? item.lastViewedAt
        : null,
    viewCount:
      typeof item.viewCount === 'number' && Number.isFinite(item.viewCount) && item.viewCount >= 0
        ? Math.trunc(item.viewCount)
        : 0,
  }
}

/** 管理端视图：附带派生 active 字段。 */
export function toShareLinkView(link: ShareLink, now: Date = new Date()): ShareLinkView {
  return { ...link, active: isShareLinkActive(link, now) }
}

/** 校验分享 token 形态（base64url 高熵字符串），用于公开端点快速拒绝异常输入。 */
export function isValidShareTokenShape(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{20,96}$/.test(token)
}
