/**
 * 项目附件的 B/S 服务端存储。
 *
 * 布局（`<workspace dataDir>/`）：
 *   attachments.json       元数据索引
 *   Attachments/<id>.bin   附件原文件（二进制，文件名与路径隔离）
 *
 * 附件按 projectId 归属当前工作区；读接口需要登录 / Agent Token，
 * 写接口由 GraphQL resolver 校验主体与 WORKSPACE_WRITE scope。
 */
import { createWriteStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { basename, extname, join } from 'node:path'
import { summarizeMarkdown } from '../src/domain/activity'
import type { Attachment, AttachmentKind } from '../src/shared/attachmentApi'
import { MAX_ATTACHMENT_SIZE } from '../src/shared/attachmentApi'
import {
  enqueue,
  ensureDir,
  getDataDir,
  readJsonOrNull,
  removeFileIfExists,
  writeTextAtomic,
} from './storage'
import { getWorkspaceOrg } from './workspaceOrg'
import { createZipBuffer } from './zip'

const ATTACHMENT_DIR = 'Attachments'
const INDEX_FILE = 'attachments.json'

/** 允许在浏览器内联预览的 MIME；其余一律以附件下载返回，避免 HTML/SVG 注入。 */
const INLINE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
}

/** 存储层记录：在对外字段之外保存磁盘文件名、分类与文档摘要。 */
export interface StoredAttachment {
  id: string
  projectId: string
  filename: string
  mimeType: string
  size: number
  uploadedBy: string
  createdAt: string
  storageName: string
  kind: AttachmentKind
  title: string
  summary: string
}

interface AttachmentIndex {
  attachments: StoredAttachment[]
}

/** graphql-upload 提供的上传文件描述（resolver 中 await Upload 得到）。 */
export interface UploadedFile {
  filename?: string
  mimetype?: string
  createReadStream: () => Readable
}

function dirPath(): string {
  return join(getDataDir(), ATTACHMENT_DIR)
}

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

export function attachmentFilePath(storageName: string): string {
  return join(dirPath(), storageName)
}

/** 解析存储记录；兼容旧数据（缺少 kind / title / summary 时补齐默认值）。 */
function normalizeStoredAttachment(value: unknown): StoredAttachment | null {
  const item = value as Partial<StoredAttachment> | null
  if (
    item === null ||
    typeof item !== 'object' ||
    typeof item.id !== 'string' ||
    typeof item.projectId !== 'string' ||
    typeof item.filename !== 'string' ||
    typeof item.mimeType !== 'string' ||
    typeof item.size !== 'number' ||
    typeof item.uploadedBy !== 'string' ||
    typeof item.createdAt !== 'string' ||
    typeof item.storageName !== 'string'
  ) {
    return null
  }
  const kind: AttachmentKind =
    item.kind === 'stage' || item.kind === 'research' ? item.kind : 'general'
  return {
    id: item.id,
    projectId: item.projectId,
    filename: item.filename,
    mimeType: item.mimeType,
    size: item.size,
    uploadedBy: item.uploadedBy,
    createdAt: item.createdAt,
    storageName: item.storageName,
    kind,
    title: typeof item.title === 'string' && item.title.length > 0 ? item.title : item.filename,
    summary: typeof item.summary === 'string' ? item.summary : '',
  }
}

/** 从 Markdown 提取标题（首个一级标题，否则文件名去 .md）与摘要。 */
function markdownMeta(filename: string, markdown: string): { title: string; summary: string } {
  const heading = /^#\s+(.+)$/m.exec(markdown)
  return {
    title: heading === null ? filename.replace(/\.md$/i, '') : heading[1].trim(),
    summary: summarizeMarkdown(markdown, 100),
  }
}

/** 确保附件目录和索引存在（旧工作区升级后首次访问时自动补齐）。 */
export async function initAttachmentStorage(): Promise<void> {
  await ensureDir(dirPath())
  const parsed = await readJsonOrNull(indexPath())
  if (parsed === null || typeof parsed !== 'object') {
    await writeTextAtomic(indexPath(), `${JSON.stringify({ attachments: [] }, null, 2)}\n`)
  }
}

async function readIndex(): Promise<AttachmentIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<AttachmentIndex> | null
  if (parsed === null || typeof parsed !== 'object') return { attachments: [] }
  const attachments: StoredAttachment[] = []
  if (Array.isArray(parsed.attachments)) {
    for (const item of parsed.attachments) {
      const normalized = normalizeStoredAttachment(item)
      if (normalized !== null) attachments.push(normalized)
    }
  }
  return { attachments }
}

async function writeIndex(index: AttachmentIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 清洗上传文件名：去掉路径与控制字符，防止路径穿越。 */
export function sanitizeFilename(raw: string | undefined): string {
  const normalized = (raw ?? '').replace(/\\/g, '/')
  const base = basename(normalized)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .trim()
  const clipped = base.slice(0, 180)
  if (clipped.length === 0 || clipped === '.' || clipped === '..') return 'attachment'
  return clipped
}

function normalizeMime(raw: string | undefined, filename: string): string {
  const candidate = (raw ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  if (/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(candidate)) {
    return candidate
  }
  return MIME_BY_EXT[extname(filename).toLowerCase()] ?? 'application/octet-stream'
}

/** 对外 URL 的基础校验：仅允许本站相对附件路径。 */
export function attachmentUrl(id: string): string {
  return `/attachments/${encodeURIComponent(id)}`
}

function escapeMarkdownLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]')
}

function toAttachment(stored: StoredAttachment): Attachment {
  const url = attachmentUrl(stored.id)
  const isImage = INLINE_IMAGE_MIMES.has(stored.mimeType)
  const label = escapeMarkdownLabel(stored.filename)
  return {
    id: stored.id,
    projectId: stored.projectId,
    filename: stored.filename,
    mimeType: stored.mimeType,
    size: stored.size,
    kind: stored.kind,
    title: stored.title,
    summary: stored.summary,
    url,
    downloadUrl: `${url}?download=1`,
    markdown: isImage ? `![${label}](${url})` : `[${label}](${url})`,
    createdAt: stored.createdAt,
    uploadedBy: stored.uploadedBy,
  }
}

/**
 * 列表：按项目与分类过滤；projectId 为空时返回当前工作区全部附件（文档插入选择器用），
 * kind 为空时返回全部分类。
 */
export async function listAttachments(
  projectId?: string | null,
  kind?: AttachmentKind | null,
): Promise<Attachment[]> {
  const index = await readIndex()
  return index.attachments
    .filter(
      (item) =>
        (projectId === undefined || projectId === null || item.projectId === projectId) &&
        (kind === undefined || kind === null || item.kind === kind),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toAttachment)
}

async function requireProject(projectId: string): Promise<{ id: string; name: string }> {
  const org = await getWorkspaceOrg()
  const project = org.projects.find((item) => item.id === projectId)
  if (!project) throw new Error('项目不存在或无权访问')
  return { id: project.id, name: project.name }
}

/**
 * 保存上传文件：流式落盘并写入索引；文件大小超过上限会被中止。
 * kind 为 stage / research 时仅接受 `.md` 文档，并自动提取标题与摘要。
 */
export async function saveAttachment(
  projectId: string,
  file: UploadedFile,
  uploadedBy: string,
  kindInput: AttachmentKind = 'general',
): Promise<Attachment> {
  await requireProject(projectId)
  const kind: AttachmentKind =
    kindInput === 'stage' || kindInput === 'research' ? kindInput : 'general'
  const filename = sanitizeFilename(file.filename)
  const isDoc = kind !== 'general'
  if (isDoc && !filename.toLowerCase().endsWith('.md')) {
    throw new Error(
      kind === 'stage' ? 'Stage 文档仅支持 .md 文件' : 'Research 文档仅支持 .md 文件',
    )
  }
  let mimeType = normalizeMime(file.mimetype, filename)
  if (isDoc) mimeType = 'text/markdown'
  const id = crypto.randomUUID()
  const storageName = `${id}.bin`
  await initAttachmentStorage()

  const destination = attachmentFilePath(storageName)
  const stream = file.createReadStream()
  let size = 0
  let limitError: Error | null = null

  try {
    await pipeline(
      stream,
      async function* (source: AsyncIterable<Buffer | string>) {
        for await (const chunk of source) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          size += buffer.byteLength
          if (size > MAX_ATTACHMENT_SIZE) {
            limitError = new Error(
              `附件大小超过上限（${Math.round(MAX_ATTACHMENT_SIZE / (1024 * 1024))}MB）`,
            )
            throw limitError
          }
          yield buffer
        }
      },
      createWriteStream(destination, { flags: 'wx' }),
    )
  } catch (cause) {
    stream.destroy()
    await removeFileIfExists(destination)
    if (limitError !== null) throw limitError
    throw cause
  }

  if (size === 0) {
    await removeFileIfExists(destination)
    throw new Error('附件内容为空')
  }

  const meta = isDoc
    ? markdownMeta(filename, await readFile(destination, 'utf8'))
    : { title: filename, summary: '' }

  const stored: StoredAttachment = {
    id,
    projectId,
    filename,
    mimeType,
    size,
    uploadedBy: uploadedBy.trim() || 'Anonymous',
    createdAt: new Date().toISOString(),
    storageName,
    kind,
    title: meta.title,
    summary: meta.summary,
  }

  try {
    return await enqueue(async () => {
      const index = await readIndex()
      index.attachments.push(stored)
      await writeIndex(index)
      return toAttachment(stored)
    })
  } catch (cause) {
    await removeFileIfExists(destination)
    throw cause
  }
}

/** 删除附件并清理磁盘文件；返回原记录。 */
export async function deleteAttachment(id: string): Promise<StoredAttachment> {
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.attachments.find((item) => item.id === id)
    if (!current) throw new Error('附件不存在或已被删除')
    await removeFileIfExists(attachmentFilePath(current.storageName))
    index.attachments = index.attachments.filter((item) => item.id !== id)
    await writeIndex(index)
    return current
  })
}

/** 下载 / 预览用的附件记录与磁盘路径（不对外暴露路径字段）。 */
export async function getAttachmentFile(
  id: string,
): Promise<{ attachment: StoredAttachment; path: string } | null> {
  const index = await readIndex()
  const attachment = index.attachments.find((item) => item.id === id)
  if (!attachment) return null
  return { attachment, path: attachmentFilePath(attachment.storageName) }
}

/** 对外响应时的 Content-Type 与是否内联预览。 */
export function resolveServeMime(mimeType: string): { contentType: string; inline: boolean } {
  const normalized = mimeType.toLowerCase()
  if (INLINE_IMAGE_MIMES.has(normalized) || normalized === 'application/pdf') {
    return { contentType: normalized, inline: true }
  }
  if (normalized === 'text/plain' || normalized.startsWith('text/')) {
    return { contentType: 'text/plain; charset=utf-8', inline: true }
  }
  return { contentType: 'application/octet-stream', inline: false }
}

/** 生成导出 ZIP：附件原文件 + `attachments.md` 清单（含 URL 与 Markdown 片段）。 */
export async function buildProjectAttachmentsExport(
  projectId: string,
): Promise<{ projectName: string; zip: Buffer; count: number }> {
  const project = await requireProject(projectId)
  const attachments = await listAttachments(projectId)
  const encoder = new TextEncoder()
  const usedNames = new Set<string>()
  const entries: Array<{ name: string; data: Uint8Array }> = []

  const uniqueName = (raw: string): string => {
    let candidate = raw
    let counter = 2
    while (usedNames.has(candidate.toLowerCase())) {
      const ext = extname(raw)
      const stem = ext.length > 0 ? raw.slice(0, -ext.length) : raw
      candidate = `${stem} (${counter})${ext}`
      counter += 1
    }
    usedNames.add(candidate.toLowerCase())
    return candidate
  }

  const lines: string[] = [
    `# ${project.name} · 附件清单`,
    '',
    `- 导出时间：${new Date().toISOString()}`,
    `- 附件数量：${attachments.length}`,
    '',
  ]

  for (const item of attachments) {
    const file = await getAttachmentFile(item.id)
    if (file === null) continue
    const entryName = uniqueName(item.filename)
    try {
      const data = await readFile(file.path)
      entries.push({ name: entryName, data })
    } catch {
      // 文件丢失时仍保留清单条目，避免整个导出失败。
    }
    lines.push(`## ${item.filename}`)
    lines.push('')
    lines.push(`- 大小：${item.size} bytes`)
    lines.push(`- 类型：${item.mimeType}`)
    lines.push(`- 上传人：${item.uploadedBy}`)
    lines.push(`- 上传时间：${item.createdAt}`)
    lines.push(`- URL：${item.url}`)
    lines.push(`- Markdown：\`${item.markdown}\``)
    lines.push('')
  }

  entries.push({ name: 'attachments.md', data: encoder.encode(`${lines.join('\n')}\n`) })
  return {
    projectName: project.name,
    zip: createZipBuffer(entries),
    count: attachments.length,
  }
}
