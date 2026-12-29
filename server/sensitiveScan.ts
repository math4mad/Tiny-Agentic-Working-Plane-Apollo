/**
 * Plane P2-6a：工作区敏感数据只读扫描服务（Argus 式轻量 MVP）。
 *
 * - 只读扫描任务标题/备注、任务评论、Document 正文、Reference 内容/备注/网页快照、Agent Memory；
 * - 结果仅保存脱敏预览与哈希（不落原始敏感值）；上限 maxFindings（默认 200，最大 500）；
 * - allowlist 支持规则 id 与值哈希忽略；结果写入 `<dataDir>/sensitive-scan.json`；
 * - 仅由 resolver 校验 Human owner/admin 触发与读取。
 */
import { join } from 'node:path'
import { readdir, readFile } from 'node:fs/promises'
import {
  DEFAULT_SENSITIVE_SCAN_ALLOWLIST,
  normalizeSensitiveAllowlist,
  scanSourcesForSensitive,
  type SensitiveFinding,
  type SensitiveScanAllowlist,
  type SensitiveScanSource,
} from '../src/domain/sensitiveScan'
import { listDocuments } from './documents'
import { listReferences, readReferenceSnapshot } from './references'
import { readAllMemoryEntries } from './agentMemory'
import { getDataDir, readJsonOrNull, readTasks, writeTextAtomic } from './storage'

const RESULT_FILE = 'sensitive-scan.json'
const ALLOWLIST_FILE = 'sensitive-scan-allowlist.json'
const MAX_SOURCES = 5000
const MAX_TEXT_CHARS = 200_000

export interface SensitiveScanResult {
  scannedAt: string
  durationMs: number
  scannedSources: number
  scannedChars: number
  findingCount: number
  findings: SensitiveFinding[]
}

function resultPath(): string {
  return join(getDataDir(), RESULT_FILE)
}

function allowlistPath(): string {
  return join(getDataDir(), ALLOWLIST_FILE)
}

export async function getSensitiveScanAllowlist(): Promise<SensitiveScanAllowlist> {
  const raw = await readJsonOrNull(allowlistPath())
  return raw === null ? { ...DEFAULT_SENSITIVE_SCAN_ALLOWLIST } : normalizeSensitiveAllowlist(raw)
}

export async function updateSensitiveScanAllowlist(
  input: { ruleIds?: string[] | null; valueHashes?: string[] | null },
): Promise<SensitiveScanAllowlist> {
  const next = normalizeSensitiveAllowlist({
    ruleIds: input.ruleIds ?? [],
    valueHashes: input.valueHashes ?? [],
  })
  await writeTextAtomic(allowlistPath(), `${JSON.stringify(next, null, 2)}\n`)
  return next
}

export async function getSensitiveScanResult(): Promise<SensitiveScanResult | null> {
  const raw = (await readJsonOrNull(resultPath())) as Partial<SensitiveScanResult> | null
  if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.findings)) return null
  if (typeof raw.scannedAt !== 'string') return null
  return {
    scannedAt: raw.scannedAt,
    durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : 0,
    scannedSources: typeof raw.scannedSources === 'number' ? raw.scannedSources : 0,
    scannedChars: typeof raw.scannedChars === 'number' ? raw.scannedChars : 0,
    findingCount: typeof raw.findingCount === 'number' ? raw.findingCount : raw.findings.length,
    findings: raw.findings as SensitiveFinding[],
  }
}

async function collectSources(): Promise<SensitiveScanSource[]> {
  const sources: SensitiveScanSource[] = []
  const add = (source: SensitiveScanSource): void => {
    if (sources.length >= MAX_SOURCES) return
    if (typeof source.text !== 'string' || source.text.trim().length === 0) return
    sources.push({
      ...source,
      text: source.text.length > MAX_TEXT_CHARS ? source.text.slice(0, MAX_TEXT_CHARS) : source.text,
    })
  }

  const tasks = await readTasks()
  for (const task of tasks.slice(0, 2000)) {
    add({ sourceKind: 'task', sourceId: task.id, field: 'title', text: task.title })
    add({ sourceKind: 'task', sourceId: task.id, field: 'notes', text: task.notes })
  }

  const commentsRaw = (await readJsonOrNull(join(getDataDir(), 'task-comments.json'))) as {
    comments?: Array<{ id?: string; taskId?: string; body?: string; deletedAt?: string | null }>
  } | null
  for (const comment of (commentsRaw?.comments ?? []).slice(0, 2000)) {
    if (typeof comment.id !== 'string' || comment.deletedAt !== null && comment.deletedAt !== undefined) continue
    if (typeof comment.body === 'string') {
      add({ sourceKind: 'task_comment', sourceId: comment.id, field: 'body', text: comment.body })
    }
  }

  const documents = await listDocuments()
  for (const doc of documents.slice(0, 1000)) {
    add({ sourceKind: 'document', sourceId: doc.id, field: 'body', text: doc.body })
  }

  const references = await listReferences()
  for (const ref of references.slice(0, 1000)) {
    add({ sourceKind: 'reference', sourceId: ref.id, field: 'content', text: ref.content })
    add({ sourceKind: 'reference', sourceId: ref.id, field: 'note', text: ref.note ?? '' })
    try {
      const snapshot = await readReferenceSnapshot(ref.id)
      if (snapshot && snapshot.length > 0) {
        add({ sourceKind: 'reference', sourceId: ref.id, field: 'snapshot', text: snapshot })
      }
    } catch {
      // 快照缺失忽略
    }
  }

  const memories = await readAllMemoryEntries()
  for (const memory of memories.slice(0, 1000)) {
    add({ sourceKind: 'agent_memory', sourceId: memory.id, field: 'content', text: memory.content })
  }

  // Markdown 正文文件（Memo / Review）按文件名扫描（不读二进制附件）。
  for (const dirName of ['Memo', 'Review'] as const) {
    try {
      const dir = join(getDataDir(), dirName)
      const files = (await readdir(dir)).filter((name) => name.endsWith('.md')).slice(0, 2000)
      for (const file of files) {
        try {
          const text = await readFile(join(dir, file), 'utf8')
          add({
            sourceKind: dirName === 'Memo' ? 'memo' : 'review',
            sourceId: file.replace(/\.md$/i, ''),
            field: 'body',
            text,
          })
        } catch {
          // ignore unreadable file
        }
      }
    } catch {
      // 目录不存在忽略
    }
  }
  return sources
}

/** 执行一次只读扫描并保存脱敏结果。 */
export async function runSensitiveScan(options: { maxFindings?: number | null } = {}): Promise<SensitiveScanResult> {
  const startedAt = Date.now()
  const rawMax = options.maxFindings ?? 200
  const maxFindings = Math.min(500, Math.max(1, Number.isFinite(rawMax) ? Math.trunc(rawMax) : 200))
  const [allowlist, sources] = await Promise.all([getSensitiveScanAllowlist(), collectSources()])
  let scannedChars = 0
  for (const source of sources) scannedChars += source.text.length
  const findings = scanSourcesForSensitive(sources, allowlist, { maxFindings })
  const result: SensitiveScanResult = {
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    scannedSources: sources.length,
    scannedChars,
    findingCount: findings.length,
    findings,
  }
  await writeTextAtomic(resultPath(), `${JSON.stringify(result, null, 2)}\n`)
  return result
}
