/**
 * Local Files 面板的纯函数与常量（来源标签、预览判断、SHA-256 去重签名）。
 */
import { isTextFile, type LocalFileEntry } from '@/lib/localFiles'
import type { MessageKey } from '@/i18n'
import type { AttachmentKind } from '@/shared/attachmentApi'

/** 本地文件来源模式。 */
export type LocalSourceMode = 'directory-handle' | 'directory-snapshot' | 'files'

/** 导入分类选项。 */
export const KIND_OPTIONS: ReadonlyArray<{ value: AttachmentKind; label: MessageKey }> = [
  { value: 'general', label: '普通附件' },
  { value: 'stage', label: 'Stage 文档' },
  { value: 'research', label: 'Research 报告' },
]

/** 本地文件来源可读标签（i18n key）。 */
export function sourceModeLabel(mode: LocalSourceMode): MessageKey {
  if (mode === 'directory-handle') return 'File System Access API（只读）'
  if (mode === 'directory-snapshot') return '文件夹快照（只读）'
  return '已选文件'
}

/** 本地文件是否可内联预览（Markdown / 文本）。 */
export function isPreviewableText(entry: LocalFileEntry): boolean {
  return isTextFile(entry.file)
}

/** 计算 Blob / File 的 SHA-256（导入去重校验）。 */
export async function digestOfBlob(blob: Blob): Promise<string> {
  if (typeof crypto === 'undefined' || typeof crypto.subtle === 'undefined') {
    throw new Error('当前环境不支持 Web Crypto')
  }
  const buffer = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/** 本地文件的去重签名（文件名小写 + 大小）。 */
export function dedupeSignature(name: string, size: number): string {
  return `${name.toLowerCase()}::${size}`
}

