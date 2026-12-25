/**
 * 项目附件的前后端共享契约（GraphQL 上传 / 列表 / 删除与 URL 导出）。
 *
 * 上传走 GraphQL multipart request（方案 A）：
 * 客户端 `apollo-upload-client` 的 `UploadHttpLink`，服务端 `graphql-upload`。
 *
 * 附件按用途分类：
 * - `general`：普通项目附件（Attachments 页签）；
 * - `stage`：Stage 阶段文档（仅 .md，Stage 页签读写）；
 * - `research`：Research 研究报告（仅 .md，Research 页签 / 工作区设置读写）。
 */
export const ATTACHMENT_API = {
  list: 'attachment:list',
  upload: 'attachment:upload',
  delete: 'attachment:delete',
  exportZip: 'attachment:export',
} as const

/** 附件分类：普通附件 / Stage 阶段文档 / Research 研究报告。 */
export type AttachmentKind = 'general' | 'stage' | 'research'

/** 附件上传大小上限（25MB，前后端共用）。 */
export const MAX_ATTACHMENT_SIZE = 25 * 1024 * 1024

/** 一个项目附件的元数据；URL 为同源相对路径，例如 `/attachments/<id>`。 */
export interface Attachment {
  id: string
  projectId: string
  filename: string
  mimeType: string
  size: number
  /** 用途分类；旧数据 / 未传时默认 general。 */
  kind: AttachmentKind
  /** Markdown 文档标题（首个 `# 标题` 或文件名）；普通附件为文件名。 */
  title: string
  /** 文档摘要（仅 stage / research 等 Markdown 文档提取，其余为空）。 */
  summary: string
  /** 浏览 / 内嵌地址（带会话 Cookie 或 Agent Token 访问）。 */
  url: string
  /** 强制下载地址（`?download=1`）。 */
  downloadUrl: string
  /** 当 kind=research 时的稳定研究 URI（`workingplane://workspace/<workspaceId>/research/<id>`）；其他类型为 null。 */
  researchUri?: string | null
  /** 可直接插入 Markdown 文档的片段（图片用 `![]()`，其余用 `[]()`）。 */
  markdown: string
  createdAt: string
  uploadedBy: string
}

/** 附件所属项目。 */
export interface AttachmentProject {
  projectId: string
  projectName: string
}
