/**
 * 工作区 / 上下文地图 / 研究报告的共享契约。
 */
/** 后端 API 方法名。 */
export const WORKSPACE_API = {
  info: 'workspace:info',
  setRoot: 'workspace:root:set',
  context: 'workspace:context',
  researchList: 'research:list',
  researchCreate: 'research:create',
  researchRead: 'research:read',
} as const

/** 工作区信息（仅暴露应用内标识与名称，不暴露服务端路径）。 */
export interface WorkspaceInfo {
  workspaceId: string
  name: string
  /** 对外访问地址（服务端 WORKING_PLANE_PUBLIC_URL；未配置时为 null/undefined）。 */
  publicUrl?: string | null
}

/** 工作区摘要（多工作区列表 / 切换）。 */
export interface WorkspaceSummary {
  id: string
  name: string
  isDefault: boolean
  ownerId: string
  createdAt: string
  /** 工作区管理员 user id 列表（不含所有者）。 */
  admins?: string[]
  /** 归档时间；未归档为 null。 */
  archivedAt?: string | null
}

/** 研究报告元数据。 */
export interface ResearchReport {
  id: string
  title: string
  summary: string
  file: string
  createdAt: string
  /** 稳定 URI：workingplane://workspace/<workspaceId>/research/<researchId>（GraphQL 计算字段）。 */
  uri?: string
  /** 正文读取地址：Research 附件为 /attachments/<id>；旧 Research 报告为 null（用 researchBody 读取）。 */
  bodyUrl?: string | null
}

/** 上下文条目类型。 */
export type ContextKind = 'task-note' | 'memo' | 'review' | 'research'

/** 与上下文条目相关的一条一跳链接（出链 / 反链）。 */
export interface ContextRelatedLink {
  uri: string
  linkType: string
  direction: 'outgoing' | 'incoming'
}

/** context-map 中的一条链接关系。 */
export interface ContextLink {
  fromUri: string
  toUri: string
  linkType: string
  origin: string
  excerpt: string | null
}

/** 一条可渐进披露的上下文。 */
export interface ContextEntry {
  id: string
  kind: ContextKind
  taskId: string | null
  title: string
  summary: string
  uri: string
  path: string | null
  updatedAt: string
  /** 该条目的一跳相关链接（旧 context-map 可缺省）。 */
  related?: ContextRelatedLink[]
}

/** context-map.json 结构。 */
export interface ContextMap {
  version: number
  generatedAt: string
  entries: ContextEntry[]
  /** 工作区链接索引中的关系（旧 context-map 可缺省）。 */
  links?: ContextLink[]
}

/** 切换工作区根目录。 */
export interface SetRootInput {
  root: string
}

/** 新建研究报告。 */
export interface ResearchCreateInput {
  title: string
  body: string
}

/** 新建研究报告的返回。 */
export interface ResearchCreateResult {
  report: ResearchReport
}

/** 报告列表。 */
export interface ResearchListResult {
  reports: ResearchReport[]
}

/** 读取报告正文。 */
export interface ResearchReadInput {
  id: string
}

/** 报告正文返回。 */
export interface ResearchReadResult {
  body: string
}

/** 上下文地图返回。 */
export interface ContextResult {
  context: ContextMap
}
