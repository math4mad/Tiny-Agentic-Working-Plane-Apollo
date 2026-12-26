/**
 * 项目附件 API（客户端契约层，Apollo Client + UploadHttpLink）。
 */
import { apolloClient } from '@/apollo/client'
import {
  ATTACHMENTS_QUERY,
  DELETE_ATTACHMENT_MUTATION,
  UPLOAD_ATTACHMENT_MUTATION,
} from '@/apollo/attachmentGraphql'
import type { Attachment, AttachmentKind } from '@/shared/attachmentApi'
import { compressImageFile } from '@/lib/imageCompression'

interface AttachmentsData {
  attachments: Attachment[]
}

interface UploadAttachmentData {
  uploadAttachment: Attachment
}

/** 读取附件列表：可按 projectId 与 kind（general / stage / research）过滤；均省略返回工作区全部附件。 */
export async function fetchAttachments(
  projectId?: string,
  kind?: AttachmentKind,
): Promise<Attachment[]> {
  const result = await apolloClient.query<
    AttachmentsData,
    { projectId?: string | null; kind?: AttachmentKind | null }
  >({
    query: ATTACHMENTS_QUERY,
    variables: { projectId: projectId ?? null, kind: kind ?? null },
    fetchPolicy: 'network-only',
  })
  return result.data?.attachments ?? []
}

/**
 * 上传一个文件到项目（变量中的 File 由 UploadHttpLink 自动转 multipart）；kind 默认 general。
 * general 图片附件会在浏览器端先缩放 / 重编码压缩（JPEG / PNG / WebP）。
 */
export async function uploadAttachment(
  projectId: string,
  file: File,
  kind: AttachmentKind = 'general',
): Promise<Attachment> {
  const preparedFile = kind === 'general' ? await compressImageFile(file) : file
  const result = await apolloClient.mutate<
    UploadAttachmentData,
    { projectId: string; file: File; kind: AttachmentKind }
  >({
    mutation: UPLOAD_ATTACHMENT_MUTATION,
    variables: { projectId, file: preparedFile, kind },
    fetchPolicy: 'no-cache',
  })
  const attachment = result.data?.uploadAttachment
  if (!attachment) throw new Error('上传附件失败：服务端未返回结果')
  return attachment
}

/** 删除一个附件。 */
export async function removeAttachment(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteAttachment: boolean }, { id: string }>({
    mutation: DELETE_ATTACHMENT_MUTATION,
    variables: { id },
  })
}

/** 读取文本类附件正文（Cookie / Agent Token 同源鉴权）。 */
export async function fetchAttachmentText(url: string): Promise<string> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
  if (!response.ok) throw new Error(`读取附件失败（${response.status}）`)
  return response.text()
}

/** 绝对 URL：把服务端相对路径转成可复制给外部 / 文档使用的完整地址。 */
export function absoluteAttachmentUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  return new URL(path, window.location.origin).href
}

/** 导出 ZIP 的地址（同源 Cookie 鉴权，浏览器直接下载）。 */
export function projectAttachmentsExportUrl(projectId: string): string {
  return `/projects/${encodeURIComponent(projectId)}/attachments/export`
}
