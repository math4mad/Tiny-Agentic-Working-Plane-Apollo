/**
 * 附件展示辅助：字节大小格式化与 MIME 分类。
 */
import { FileArchive, FileImage, FileText, FileVideo, Paperclip, type LucideIcon } from 'lucide-react'
import type { Attachment } from '@/shared/attachmentApi'

/** 字节数 → 人类可读大小。 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** 图片 MIME（可内联缩略展示）。 */
export function isImageAttachment(attachment: Pick<Attachment, 'mimeType'>): boolean {
  return ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(
    attachment.mimeType.toLowerCase(),
  )
}

/** 按 MIME 选择附件图标。 */
export function attachmentIcon(attachment: Pick<Attachment, 'mimeType' | 'filename'>): LucideIcon {
  const mime = attachment.mimeType.toLowerCase()
  if (mime.startsWith('image/')) return FileImage
  if (mime.startsWith('video/') || mime.startsWith('audio/')) return FileVideo
  if (mime.startsWith('text/') || mime.includes('pdf') || /\.(md|txt|pdf|csv)$/i.test(attachment.filename)) {
    return FileText
  }
  if (mime.includes('zip') || mime.includes('compressed')) return FileArchive
  return Paperclip
}
