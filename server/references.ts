/**
 * References 参考资料的服务端存储（`<dataDir>/references.json`）。
 *
 * 每条记录归属一个 Project，记录外部网页 / 书籍 / 工具的地址、内容概括、
 * 分类、标签、阅读状态与备注；写入前校验字段并去重标签。
 */
import { readFile as readFsFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ReferenceCategory,
  ReferenceCreateInput,
  ReferenceEntry,
  ReferenceSnapshot,
  ReferenceStatus,
  ReferenceUpdateInput,
} from '../src/shared/referencesApi'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  removeFileIfExists,
  writeTextAtomic,
} from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const INDEX_FILE = 'references.json'
const SNAPSHOT_DIR = 'ReferenceContent'

const CATEGORIES: readonly ReferenceCategory[] = ['article', 'book', 'tool', 'case', 'other']
const STATUSES: readonly ReferenceStatus[] = ['unread', 'reading', 'read', 'core']

const LIMITS = {
  content: 500,
  url: 2000,
  note: 4000,
  tags: 20,
  tagLength: 40,
} as const

interface ReferencesFile {
  references: ReferenceEntry[]
}

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function isCategory(value: unknown): value is ReferenceCategory {
  return typeof value === 'string' && (CATEGORIES as readonly string[]).includes(value)
}

function isStatus(value: unknown): value is ReferenceStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
}

function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const tags: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const tag = item.trim().replace(/^#/, '')
    if (tag.length === 0) continue
    const clipped = tag.slice(0, LIMITS.tagLength)
    const key = clipped.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(clipped)
    if (tags.length >= LIMITS.tags) break
  }
  return tags
}

function requireText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw new Error(`${label}不能为空`)
  const text = value.trim()
  if (text.length === 0) throw new Error(`${label}不能为空`)
  if (text.length > max) throw new Error(`${label}不能超过 ${max} 个字符`)
  return text
}

function optionalText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text.length > max) throw new Error(`${label}不能超过 ${max} 个字符`)
  return text
}

function requireUrl(value: unknown): string {
  const url = requireText(value, '链接地址', LIMITS.url)
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('链接地址格式不正确（需以 http:// 或 https:// 开头）')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('链接地址仅支持 http / https')
  }
  return url
}

function requireCategory(value: unknown): ReferenceCategory {
  if (!isCategory(value)) throw new Error('不支持的参考资料分类')
  return value
}

function requireStatus(value: unknown): ReferenceStatus {
  if (!isStatus(value)) throw new Error('不支持的参考资料状态')
  return value
}

function snapshotFilePath(id: string): string {
  return join(getDataDir(), SNAPSHOT_DIR, `${id}.md`)
}

function normalizeSnapshot(value: unknown): ReferenceSnapshot | null {
  if (typeof value !== 'object' || value === null) return null
  const item = value as Partial<ReferenceSnapshot>
  if (
    (item.status !== 'ready' && item.status !== 'failed') ||
    typeof item.fetchedAt !== 'string' ||
    typeof item.bytes !== 'number' ||
    typeof item.hash !== 'string'
  ) {
    return null
  }
  return {
    status: item.status,
    title: typeof item.title === 'string' ? item.title : null,
    finalUrl: typeof item.finalUrl === 'string' ? item.finalUrl : null,
    fetchedAt: item.fetchedAt,
    bytes: item.bytes,
    hash: item.hash,
    error: typeof item.error === 'string' ? item.error : null,
  }
}

function normalizeStoredReference(value: unknown): ReferenceEntry | null {
  if (typeof value !== 'object' || value === null) return null
  const item = value as Partial<ReferenceEntry>
  if (
    typeof item.id !== 'string' ||
    typeof item.projectId !== 'string' ||
    typeof item.content !== 'string' ||
    typeof item.url !== 'string' ||
    !isCategory(item.category) ||
    !isStatus(item.status) ||
    typeof item.createdAt !== 'string' ||
    typeof item.updatedAt !== 'string' ||
    typeof item.createdBy !== 'string'
  ) {
    return null
  }
  return {
    id: item.id,
    projectId: item.projectId,
    content: item.content,
    url: item.url,
    category: item.category,
    tags: normalizeTags(item.tags),
    note: typeof item.note === 'string' ? item.note : '',
    status: item.status,
    snapshot: normalizeSnapshot(item.snapshot),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    createdBy: item.createdBy,
  }
}

async function readFile(): Promise<ReferencesFile> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<ReferencesFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.references)) {
    return { references: [] }
  }
  return {
    references: parsed.references
      .map(normalizeStoredReference)
      .filter((item): item is ReferenceEntry => item !== null),
  }
}

async function writeFile(file: ReferencesFile): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(file, null, 2)}\n`)
}

async function requireProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

/** 列出参考资料：按项目过滤（省略 projectId 返回当前工作区全部），按更新时间倒序。 */
export async function listReferences(projectId?: string | null): Promise<ReferenceEntry[]> {
  const file = await readFile()
  return file.references
    .filter((item) => projectId === undefined || projectId === null || item.projectId === projectId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** 按 id 读取一条参考资料。 */
export async function getReference(id: string): Promise<ReferenceEntry | null> {
  const file = await readFile()
  return file.references.find((item) => item.id === id) ?? null
}

/** 读取参考资料网页上下文快照正文；不存在返回 null。 */
export async function readReferenceSnapshot(id: string): Promise<string | null> {
  try {
    return await readFsFile(snapshotFilePath(id), 'utf8')
  } catch {
    return null
  }
}

/** 保存参考资料网页上下文快照元数据与正文（固定站内内容）。 */
export async function saveReferenceSnapshot(
  id: string,
  snapshot: ReferenceSnapshot,
  markdown: string,
): Promise<ReferenceEntry> {
  return enqueue(async () => {
    const file = await readFile()
    const index = file.references.findIndex((item) => item.id === id)
    if (index < 0) throw new Error('参考资料不存在或已被删除')
    const current = file.references[index]
    const next: ReferenceEntry = {
      ...current,
      snapshot,
      updatedAt: new Date().toISOString(),
    }
    if (snapshot.status === 'ready') {
      await writeTextAtomic(snapshotFilePath(id), markdown)
    }
    file.references[index] = next
    await writeFile(file)
    return next
  })
}

/** 新建一条参考资料。 */
export async function createReference(
  input: ReferenceCreateInput,
  createdBy: string,
): Promise<ReferenceEntry> {
  const projectId = requireText(input.projectId, '所属项目', 200)
  await requireProject(projectId)
  const now = new Date().toISOString()
  const entry: ReferenceEntry = {
    id: crypto.randomUUID(),
    projectId,
    content: requireText(input.content, '内容', LIMITS.content),
    url: requireUrl(input.url),
    category: input.category === undefined ? 'article' : requireCategory(input.category),
    tags: normalizeTags(input.tags),
    note: optionalText(input.note, '备注', LIMITS.note),
    status: input.status === undefined ? 'unread' : requireStatus(input.status),
    snapshot: null,
    createdAt: now,
    updatedAt: now,
    createdBy: createdBy.trim() || 'Anonymous',
  }
  return enqueue(async () => {
    const file = await readFile()
    file.references.push(entry)
    await writeFile(file)
    return entry
  })
}

/** 更新一条参考资料；只修改传入的字段。 */
export async function updateReference(input: ReferenceUpdateInput): Promise<ReferenceEntry> {
  const id = requireText(input.id, '参考资料 id', 200)
  return enqueue(async () => {
    const file = await readFile()
    const index = file.references.findIndex((item) => item.id === id)
    if (index < 0) throw new Error('参考资料不存在或已被删除')
    const current = file.references[index]
    const nextUrl = input.url === undefined ? current.url : requireUrl(input.url)
    const urlChanged = nextUrl !== current.url
    if (urlChanged) {
      await removeFileIfExists(snapshotFilePath(id))
    }
    const next: ReferenceEntry = {
      ...current,
      content:
        input.content === undefined
          ? current.content
          : requireText(input.content, '内容', LIMITS.content),
      url: nextUrl,
      category:
        input.category === undefined ? current.category : requireCategory(input.category),
      tags: input.tags === undefined ? current.tags : normalizeTags(input.tags),
      note:
        input.note === undefined ? current.note : optionalText(input.note, '备注', LIMITS.note),
      status: input.status === undefined ? current.status : requireStatus(input.status),
      // 地址变化后旧快照失效，需重新抓取。
      snapshot: urlChanged ? null : current.snapshot,
      updatedAt: new Date().toISOString(),
    }
    file.references[index] = next
    await writeFile(file)
    return next
  })
}

/** 删除一条参考资料（同时清理固定站内内容快照）。 */
export async function deleteReference(idInput: string): Promise<void> {
  const id = requireText(idInput, '参考资料 id', 200)
  await enqueue(async () => {
    const file = await readFile()
    const next = file.references.filter((item) => item.id !== id)
    if (next.length === file.references.length) {
      throw new Error('参考资料不存在或已被删除')
    }
    file.references = next
    await writeFile(file)
    await removeFileIfExists(snapshotFilePath(id))
  })
}
