/**
 * Linear P1-7：知识库 Documents 领域模型（保留 Research / Stage 文件沉淀）。
 *
 * - 支持 workspace / project 作用域、parentId 嵌套、模板、版本历史、评论与分享链接；
 * - 权限：workspace / project 文档对工作区成员可见；private 仅创建者与 visibleUserIds 可见；
 * - 实时协同编辑（CRDT）不在本阶段范围。
 */
export const DOCUMENT_SCOPES = ['workspace', 'project'] as const
export type DocumentScope = (typeof DOCUMENT_SCOPES)[number]

export const DOCUMENT_VISIBILITIES = ['workspace', 'private'] as const
export type DocumentVisibility = (typeof DOCUMENT_VISIBILITIES)[number]

export interface DocumentComment {
  id: string
  authorId: string
  authorName: string
  body: string
  createdAt: string
}

export interface Document {
  id: string
  scope: DocumentScope
  projectId: string | null
  parentId: string | null
  title: string
  /** Markdown 正文（inline 保存；版本历史单独存快照）。 */
  body: string
  tags: string[]
  visibility: DocumentVisibility
  visibleUserIds: string[]
  templateId: string | null
  version: number
  createdAt: string
  updatedAt: string
  createdBy: string
  updatedBy: string
  /** 分享链接 token（受登录与文档权限控制，不做匿名公开）。 */
  shareToken: string
  /** 公开只读分享 token（匿名 GET /doc/<token>；null 表示未开启，private 文档禁止开启）。 */
  publicShareToken: string | null
  publicShareCreatedAt: string | null
  publicShareCreatedBy: string | null
  publicShareViewCount: number
  publicShareLastViewedAt: string | null
  comments: DocumentComment[]
}

export interface DocumentVersion {
  documentId: string
  version: number
  title: string
  body: string
  updatedBy: string
  updatedAt: string
}

export interface DocumentTemplate {
  id: string
  name: string
  description: string
  title: string
  body: string
}

/** 内置文档模板（纯静态，不依赖网络）。 */
export const DOCUMENT_TEMPLATES: readonly DocumentTemplate[] = [
  {
    id: 'blank',
    name: '空白文档',
    description: '从零开始编写',
    title: '未命名文档',
    body: '# 未命名文档\n\n',
  },
  {
    id: 'spec',
    name: '需求规格',
    description: '目标 / 范围 / 验收标准',
    title: '需求规格',
    body: [
      '# 需求规格',
      '',
      '## 背景与目标',
      '',
      '## 范围',
      '- ',
      '',
      '## 验收标准',
      '- [ ] ',
      '',
      '## 风险与边界',
      '',
    ].join('\n'),
  },
  {
    id: 'meeting',
    name: '会议纪要',
    description: '议题 / 结论 / 行动项',
    title: '会议纪要',
    body: ['# 会议纪要', '', '## 议题', '', '## 结论', '', '## 行动项', '- [ ] '].join('\n'),
  },
  {
    id: 'decision',
    name: '决策记录（ADR）',
    description: '背景 / 决策 / 后果',
    title: '决策记录',
    body: [
      '# 决策记录',
      '',
      '## 背景',
      '',
      '## 决策',
      '',
      '## 备选方案',
      '',
      '## 后果',
      '',
    ].join('\n'),
  },
  {
    id: 'research',
    name: '调研笔记',
    description: '问题 / 证据 / 建议',
    title: '调研笔记',
    body: ['# 调研笔记', '', '## 调研问题', '', '## 证据与来源', '', '## 建议', ''].join('\n'),
  },
  {
    id: 'retro',
    name: '复盘模板',
    description: '做得好 / 待改进 / 行动',
    title: '复盘',
    body: ['# 复盘', '', '## 做得好', '', '## 待改进', '', '## 行动项', '- [ ] '].join('\n'),
  },
]

export interface DocumentDraft {
  scope?: DocumentScope | null
  projectId?: string | null
  parentId?: string | null
  title: string
  body?: string | null
  tags?: string[] | null
  visibility?: DocumentVisibility | null
  visibleUserIds?: string[] | null
  templateId?: string | null
}

export interface DocumentPatch {
  title?: string | null
  body?: string | null
  tags?: string[] | null
  parentId?: string | null
  visibility?: DocumentVisibility | null
  visibleUserIds?: string[] | null
  expectedVersion?: number | null
}

/** 归一化作用域。 */
export function normalizeDocumentScope(value: unknown): DocumentScope {
  return value === 'project' ? 'project' : 'workspace'
}

/** 归一化可见性。 */
export function normalizeDocumentVisibility(value: unknown): DocumentVisibility {
  return value === 'private' ? 'private' : 'workspace'
}

/** 归一化标签（去重、限长）。 */
export function normalizeDocumentTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [
    ...new Set(
      value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .map((item) => item.slice(0, 24)),
    ),
  ].slice(0, 8)
}

/** 归一化文档正文（上限 100k 字符）。 */
export function normalizeDocumentBody(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new Error('文档正文格式不合法')
  if (value.length > 100_000) throw new Error('文档正文不能超过 100000 个字符')
  return value
}

/** 归一化标题。 */
export function normalizeDocumentTitle(value: unknown): string {
  if (typeof value !== 'string') throw new Error('文档标题不能为空')
  const title = value.trim()
  if (title.length === 0) throw new Error('文档标题不能为空')
  if (title.length > 140) throw new Error('文档标题不能超过 140 个字符')
  return title
}

/** 归一化文档实体（兼容旧数据 / 损坏字段）。 */
export function normalizeDocument(raw: unknown): Document | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<Document>
  if (typeof item.id !== 'string' || item.id.length === 0) return null
  if (typeof item.title !== 'string' || item.title.trim().length === 0) return null
  const scope = normalizeDocumentScope(item.scope)
  const comments: DocumentComment[] = Array.isArray(item.comments)
    ? item.comments
        .filter(
          (comment): comment is DocumentComment =>
            typeof comment === 'object' &&
            comment !== null &&
            typeof comment.id === 'string' &&
            typeof comment.authorId === 'string' &&
            typeof comment.body === 'string' &&
            typeof comment.createdAt === 'string',
        )
        .map((comment) => ({
          ...comment,
          authorName: typeof comment.authorName === 'string' ? comment.authorName : comment.authorId,
        }))
    : []
  return {
    id: item.id,
    scope,
    projectId:
      scope === 'project' && typeof item.projectId === 'string' && item.projectId.length > 0
        ? item.projectId
        : null,
    parentId:
      typeof item.parentId === 'string' && item.parentId.length > 0 ? item.parentId : null,
    title: item.title.trim().slice(0, 140),
    body: typeof item.body === 'string' ? item.body : '',
    tags: normalizeDocumentTags(item.tags),
    visibility: normalizeDocumentVisibility(item.visibility),
    visibleUserIds: Array.isArray(item.visibleUserIds)
      ? [...new Set(item.visibleUserIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
      : [],
    templateId:
      typeof item.templateId === 'string' && item.templateId.length > 0 ? item.templateId : null,
    version: typeof item.version === 'number' && item.version > 0 ? Math.floor(item.version) : 1,
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt.length > 0
        ? item.createdAt
        : new Date(0).toISOString(),
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : new Date(0).toISOString(),
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    updatedBy: typeof item.updatedBy === 'string' ? item.updatedBy : '',
    shareToken: typeof item.shareToken === 'string' ? item.shareToken : '',
    publicShareToken:
      typeof item.publicShareToken === 'string' && item.publicShareToken.length > 0
        ? item.publicShareToken
        : null,
    publicShareCreatedAt:
      typeof item.publicShareCreatedAt === 'string' && item.publicShareCreatedAt.length > 0
        ? item.publicShareCreatedAt
        : null,
    publicShareCreatedBy:
      typeof item.publicShareCreatedBy === 'string' && item.publicShareCreatedBy.length > 0
        ? item.publicShareCreatedBy
        : null,
    publicShareViewCount:
      typeof item.publicShareViewCount === 'number' &&
      Number.isFinite(item.publicShareViewCount) &&
      item.publicShareViewCount >= 0
        ? Math.trunc(item.publicShareViewCount)
        : 0,
    publicShareLastViewedAt:
      typeof item.publicShareLastViewedAt === 'string' && item.publicShareLastViewedAt.length > 0
        ? item.publicShareLastViewedAt
        : null,
    comments,
  }
}

/** 归一化版本快照。 */
export function normalizeDocumentVersion(raw: unknown): DocumentVersion | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<DocumentVersion>
  if (
    typeof item.documentId !== 'string' ||
    typeof item.version !== 'number' ||
    typeof item.title !== 'string'
  ) {
    return null
  }
  return {
    documentId: item.documentId,
    version: Math.max(1, Math.floor(item.version)),
    title: item.title,
    body: typeof item.body === 'string' ? item.body : '',
    updatedBy: typeof item.updatedBy === 'string' ? item.updatedBy : '',
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
  }
}

export interface DocumentAccessContext {
  userId: string | null
  /** 是否当前工作区成员（Human 会话成员）。 */
  isWorkspaceMember: boolean
}

/** 文档可见性判断：private 仅创建者与白名单；其他对工作区成员可见。 */
export function canViewDocument(doc: Document, access: DocumentAccessContext): boolean {
  if (!access.isWorkspaceMember) return false
  if (doc.visibility !== 'private') return true
  if (access.userId === null) return false
  return doc.createdBy === access.userId || doc.visibleUserIds.includes(access.userId)
}

/** 文档列表按 parentId 构建嵌套树（孤儿子节点按根处理）。 */
export interface DocumentTreeNode {
  document: Document
  children: DocumentTreeNode[]
}

export function buildDocumentTree(documents: readonly Document[]): DocumentTreeNode[] {
  const nodes = new Map<string, DocumentTreeNode>()
  for (const document of documents) nodes.set(document.id, { document, children: [] })
  const roots: DocumentTreeNode[] = []
  for (const document of documents) {
    const node = nodes.get(document.id)
    if (!node) continue
    const parent = document.parentId !== null ? nodes.get(document.parentId) : undefined
    if (parent && parent.document.id !== document.id) parent.children.push(node)
    else roots.push(node)
  }
  const sortNodes = (list: DocumentTreeNode[]): void => {
    list.sort(
      (a, b) =>
        b.document.updatedAt.localeCompare(a.document.updatedAt) ||
        a.document.title.localeCompare(b.document.title),
    )
    for (const node of list) sortNodes(node.children)
  }
  sortNodes(roots)
  return roots
}

/** 找出文档模板；未知 id 回退空白。 */
export function findDocumentTemplate(id: string | null | undefined): DocumentTemplate {
  return DOCUMENT_TEMPLATES.find((template) => template.id === id) ?? DOCUMENT_TEMPLATES[0]
}
