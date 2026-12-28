/**
 * References 参考资料的前后端共享契约：外部网页 / 书籍 / 工具链接索引。
 */
export const REFERENCES_API = {
  list: 'references:list',
  create: 'references:create',
  update: 'references:update',
  delete: 'references:delete',
} as const

/** 参考资料分类。 */
export type ReferenceCategory = 'article' | 'book' | 'tool' | 'case' | 'other'

/** 阅读 / 使用状态。 */
export type ReferenceStatus = 'unread' | 'reading' | 'read' | 'core'

/** 网页上下文快照（markdown clip）状态。 */
export type ReferenceSnapshotStatus = 'ready' | 'failed'

/** 参考资料网页上下文快照元数据（正文保存在 `<dataDir>/ReferenceContent/<id>.md`）。 */
export interface ReferenceSnapshot {
  status: ReferenceSnapshotStatus
  /** 网页标题（缺失时回退为资料的 content）。 */
  title: string | null
  /** 抓取后的最终 URL（跟随重定向后）。 */
  finalUrl: string | null
  fetchedAt: string
  bytes: number
  hash: string
  error: string | null
}

/** 一条参考资料。 */
export interface ReferenceEntry {
  id: string
  projectId: string
  /** 对项目有用的核心内容 / 一句话概括。 */
  content: string
  /** 外部地址（仅 http / https）。 */
  url: string
  category: ReferenceCategory
  tags: string[]
  /** 用途 / 备注。 */
  note: string
  status: ReferenceStatus
  /** 网页上下文快照；未抓取时为 null。 */
  snapshot: ReferenceSnapshot | null
  createdAt: string
  updatedAt: string
  createdBy: string
}

/** 新建参考资料输入。 */
export interface ReferenceCreateInput {
  projectId: string
  content: string
  url: string
  category?: ReferenceCategory
  tags?: string[]
  note?: string
  status?: ReferenceStatus
}

/** 更新参考资料输入；省略的字段保持不变。 */
export interface ReferenceUpdateInput {
  id: string
  content?: string
  url?: string
  category?: ReferenceCategory
  tags?: string[]
  note?: string
  status?: ReferenceStatus
}
