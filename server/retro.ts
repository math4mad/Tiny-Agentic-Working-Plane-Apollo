/**
 * Retro 复盘沉淀的服务端存储（`<dataDir>/retro.json`）。
 *
 * 每条记录归属一个 Project，保存标题、阶段、类型（教训 / 最佳实践 / 决策 / 协作）、
 * 背景问题、根因分析、沉淀结论与关联项；结论是必填的可复用规则。
 */
import { join } from 'node:path'
import type {
  RetroCreateInput,
  RetroEntry,
  RetroKind,
  RetroUpdateInput,
} from '../src/shared/retroApi'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  writeTextAtomic,
} from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const INDEX_FILE = 'retro.json'

const KINDS: readonly RetroKind[] = ['lesson', 'practice', 'decision', 'collaboration']

const LIMITS = {
  title: 200,
  phase: 100,
  background: 8000,
  cause: 4000,
  conclusion: 8000,
  links: 2000,
} as const

interface RetroFile {
  entries: RetroEntry[]
}

function indexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function isKind(value: unknown): value is RetroKind {
  return typeof value === 'string' && (KINDS as readonly string[]).includes(value)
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

function requireKind(value: unknown): RetroKind {
  if (!isKind(value)) throw new Error('不支持的复盘类型')
  return value
}

function normalizeStoredEntry(value: unknown): RetroEntry | null {
  if (typeof value !== 'object' || value === null) return null
  const item = value as Partial<RetroEntry>
  if (
    typeof item.id !== 'string' ||
    typeof item.projectId !== 'string' ||
    typeof item.title !== 'string' ||
    !isKind(item.kind) ||
    typeof item.createdAt !== 'string' ||
    typeof item.updatedAt !== 'string' ||
    typeof item.createdBy !== 'string'
  ) {
    return null
  }
  return {
    id: item.id,
    projectId: item.projectId,
    title: item.title,
    phase: typeof item.phase === 'string' ? item.phase : '',
    kind: item.kind,
    background: typeof item.background === 'string' ? item.background : '',
    cause: typeof item.cause === 'string' ? item.cause : '',
    conclusion: typeof item.conclusion === 'string' ? item.conclusion : '',
    links: typeof item.links === 'string' ? item.links : '',
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    createdBy: item.createdBy,
  }
}

async function readFile(): Promise<RetroFile> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<RetroFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.entries)) {
    return { entries: [] }
  }
  return {
    entries: parsed.entries
      .map(normalizeStoredEntry)
      .filter((item): item is RetroEntry => item !== null),
  }
}

async function writeFile(file: RetroFile): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(file, null, 2)}\n`)
}

async function requireProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

/** 列出复盘条目：按项目过滤（省略 projectId 返回当前工作区全部），按更新时间倒序。 */
export async function listRetroEntries(projectId?: string | null): Promise<RetroEntry[]> {
  const file = await readFile()
  return file.entries
    .filter((item) => projectId === undefined || projectId === null || item.projectId === projectId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** 新建一条复盘沉淀。 */
export async function createRetroEntry(
  input: RetroCreateInput,
  createdBy: string,
): Promise<RetroEntry> {
  const projectId = requireText(input.projectId, '所属项目', 200)
  await requireProject(projectId)
  const now = new Date().toISOString()
  const entry: RetroEntry = {
    id: crypto.randomUUID(),
    projectId,
    title: requireText(input.title, '标题', LIMITS.title),
    phase: optionalText(input.phase, '时间 / 阶段', LIMITS.phase),
    kind: input.kind === undefined ? 'lesson' : requireKind(input.kind),
    background: optionalText(input.background, '背景与问题', LIMITS.background),
    cause: optionalText(input.cause, '根因分析', LIMITS.cause),
    conclusion: requireText(input.conclusion, '沉淀结论', LIMITS.conclusion),
    links: optionalText(input.links, '关联', LIMITS.links),
    createdAt: now,
    updatedAt: now,
    createdBy: createdBy.trim() || 'Anonymous',
  }
  return enqueue(async () => {
    const file = await readFile()
    file.entries.push(entry)
    await writeFile(file)
    return entry
  })
}

/** 更新一条复盘沉淀；只修改传入的字段。 */
export async function updateRetroEntry(input: RetroUpdateInput): Promise<RetroEntry> {
  const id = requireText(input.id, '复盘条目 id', 200)
  return enqueue(async () => {
    const file = await readFile()
    const index = file.entries.findIndex((item) => item.id === id)
    if (index < 0) throw new Error('复盘条目不存在或已被删除')
    const current = file.entries[index]
    const next: RetroEntry = {
      ...current,
      title:
        input.title === undefined ? current.title : requireText(input.title, '标题', LIMITS.title),
      phase:
        input.phase === undefined
          ? current.phase
          : optionalText(input.phase, '时间 / 阶段', LIMITS.phase),
      kind: input.kind === undefined ? current.kind : requireKind(input.kind),
      background:
        input.background === undefined
          ? current.background
          : optionalText(input.background, '背景与问题', LIMITS.background),
      cause:
        input.cause === undefined
          ? current.cause
          : optionalText(input.cause, '根因分析', LIMITS.cause),
      conclusion:
        input.conclusion === undefined
          ? current.conclusion
          : requireText(input.conclusion, '沉淀结论', LIMITS.conclusion),
      links:
        input.links === undefined
          ? current.links
          : optionalText(input.links, '关联', LIMITS.links),
      updatedAt: new Date().toISOString(),
    }
    file.entries[index] = next
    await writeFile(file)
    return next
  })
}

/** 删除一条复盘沉淀。 */
export async function deleteRetroEntry(idInput: string): Promise<void> {
  const id = requireText(idInput, '复盘条目 id', 200)
  await enqueue(async () => {
    const file = await readFile()
    const next = file.entries.filter((item) => item.id !== id)
    if (next.length === file.entries.length) {
      throw new Error('复盘条目不存在或已被删除')
    }
    file.entries = next
    await writeFile(file)
  })
}
