/**
 * Plane 吸纳 P0-1：任务级评论领域模型（TaskComment）。
 *
 * - 与 Memo / Submission / Review / TaskAcceptance 证据类型并存，不改变任务状态机；
 * - 支持一层线程：根评论可被回复，回复不能再被回复；
 * - 正文 Markdown 内联保存（上限 20000 字符），软删除时清空正文并保留审计元数据；
 * - mentions 为结构化用户/Agent 标识数组，@ 解析与通知在 P0-1b 接入。
 */
export const TASK_COMMENT_AUTHOR_KINDS = ['human', 'agent'] as const
export type TaskCommentAuthorKind = (typeof TASK_COMMENT_AUTHOR_KINDS)[number]

export const MAX_TASK_COMMENT_BODY_LENGTH = 20_000
export const MAX_TASK_COMMENT_MENTIONS = 50
export const MAX_TASK_COMMENT_MENTION_LENGTH = 100

export interface TaskCommentAuthor {
  id: string
  kind: TaskCommentAuthorKind
  name: string
}

export interface TaskComment {
  id: string
  taskId: string
  parentCommentId: string | null
  authorId: string
  authorKind: TaskCommentAuthorKind
  authorName: string
  body: string
  mentions: string[]
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface MentionQueryMatch {
  query: string
  start: number
}

/**
 * 检测评论输入框光标前是否正在输入 `@query`（用于 @ 选择器）。
 * 允许位于行首、空白或左括号后；最多读取 32 个非空白字符。
 */
export function detectTaskCommentMentionQuery(
  value: string,
  caret: number,
): MentionQueryMatch | null {
  const safeCaret = Number.isFinite(caret) ? Math.min(Math.max(Math.trunc(caret), 0), value.length) : value.length
  const before = value.slice(0, safeCaret)
  const match = /(?:^|[\s(])@([^\s@]{0,32})$/.exec(before)
  if (match === null) return null
  const query = match[1]
  const start = safeCaret - query.length - 1
  return { query, start }
}

export interface TaskCommentPage {
  comments: TaskComment[]
  totalCount: number
  nextCursor: string | null
}

export interface TaskCommentDraft {
  taskId: string
  parentCommentId?: string | null
  body: string
  mentions?: string[] | null
}

export interface TaskCommentPatch {
  body?: string
  mentions?: string[] | null
  expectedVersion?: number | null
}

export function isTaskCommentAuthorKind(value: unknown): value is TaskCommentAuthorKind {
  return value === 'human' || value === 'agent'
}

/** 归一化评论正文：去除首尾空白，禁止为空，限制最大长度。 */
export function normalizeTaskCommentBody(value: unknown): string {
  if (typeof value !== 'string') throw new Error('评论正文不能为空')
  const body = value.trim()
  if (body.length === 0) throw new Error('评论正文不能为空')
  if (body.length > MAX_TASK_COMMENT_BODY_LENGTH) {
    throw new Error(`评论正文不能超过 ${MAX_TASK_COMMENT_BODY_LENGTH} 个字符`)
  }
  return body
}

/**
 * 从评论正文中提取 `@token` 提及（支持字母 / 数字 / 下划线 / 中文 / . -）。
 * 邮箱（前面紧跟字母数字）不会匹配；末尾的 `.` / `-` 会被去除。
 */
export function extractTaskCommentMentionTokens(body: string): string[] {
  if (typeof body !== 'string' || body.length === 0) return []
  const tokens: string[] = []
  const seen = new Set<string>()
  const pattern = /(^|[^\p{L}\p{N}_])@([\p{L}\p{N}][\p{L}\p{N}_.-]*)/gu
  for (const match of body.matchAll(pattern)) {
    const token = match[2].replace(/[.-]+$/g, '')
    if (token.length === 0) continue
    const key = token.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tokens.push(token)
  }
  return tokens
}

/** 归一化结构化提及列表：去 @ 前缀、去空、去重、限长、限制数量。 */
export function normalizeTaskCommentMentions(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('提及列表格式不合法')
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const mention = item.trim().replace(/^@+/, '').slice(0, MAX_TASK_COMMENT_MENTION_LENGTH)
    if (mention.length === 0 || seen.has(mention)) continue
    seen.add(mention)
    result.push(mention)
    if (result.length >= MAX_TASK_COMMENT_MENTIONS) break
  }
  return result
}

/** 归一化作者信息（Human 成员或 Agent）。 */
export function normalizeTaskCommentAuthor(raw: unknown): TaskCommentAuthor | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<TaskCommentAuthor>
  if (typeof item.id !== 'string' || item.id.trim().length === 0) return null
  if (!isTaskCommentAuthorKind(item.kind)) return null
  const name =
    typeof item.name === 'string' && item.name.trim().length > 0 ? item.name.trim() : item.id.trim()
  return { id: item.id.trim(), kind: item.kind, name: name.slice(0, 120) }
}

/** 规范化新建评论草稿。 */
export function normalizeTaskCommentDraft(draft: TaskCommentDraft): {
  taskId: string
  parentCommentId: string | null
  body: string
  mentions: string[]
} {
  const taskId = typeof draft.taskId === 'string' ? draft.taskId.trim() : ''
  if (taskId.length === 0) throw new Error('评论缺少任务 id')
  const parentCommentId =
    typeof draft.parentCommentId === 'string' && draft.parentCommentId.trim().length > 0
      ? draft.parentCommentId.trim()
      : null
  if (parentCommentId !== null && parentCommentId === taskId) {
    throw new Error('父评论不能是任务 id')
  }
  return {
    taskId,
    parentCommentId,
    body: normalizeTaskCommentBody(draft.body),
    mentions: normalizeTaskCommentMentions(draft.mentions),
  }
}

/** 归一化持久化评论（兼容旧数据 / 损坏字段）。 */
export function normalizeTaskComment(raw: unknown): TaskComment | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<TaskComment>
  if (typeof item.id !== 'string' || item.id.trim().length === 0) return null
  if (typeof item.taskId !== 'string' || item.taskId.trim().length === 0) return null
  if (typeof item.authorId !== 'string' || item.authorId.trim().length === 0) return null
  if (!isTaskCommentAuthorKind(item.authorKind)) return null
  const deletedAt =
    typeof item.deletedAt === 'string' && item.deletedAt.length > 0 ? item.deletedAt : null
  const body = typeof item.body === 'string' ? item.body : ''
  if (deletedAt === null && body.trim().length === 0) return null
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.length > 0
      ? item.createdAt
      : new Date(0).toISOString()
  const updatedAt =
    typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : createdAt
  const version =
    typeof item.version === 'number' && Number.isFinite(item.version) && item.version >= 1
      ? Math.trunc(item.version)
      : 1
  return {
    id: item.id.trim(),
    taskId: item.taskId.trim(),
    parentCommentId:
      typeof item.parentCommentId === 'string' && item.parentCommentId.trim().length > 0
        ? item.parentCommentId.trim()
        : null,
    authorId: item.authorId.trim(),
    authorKind: item.authorKind,
    authorName:
      typeof item.authorName === 'string' && item.authorName.trim().length > 0
        ? item.authorName.trim().slice(0, 120)
        : item.authorId.trim(),
    body: deletedAt === null ? body : '',
    mentions: deletedAt === null ? normalizeTaskCommentMentions(item.mentions) : [],
    version,
    createdAt,
    updatedAt,
    deletedAt,
  }
}
