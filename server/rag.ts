/**
 * RAG 知识检索服务（LightRAG HTTP 适配）。
 *
 * 设计边界：
 * - 只索引「工作区共享」知识资产（非 private Task / Document），private 内容永不进入共享索引；
 * - LightRAG 作为可选外部服务（默认 http://127.0.0.1:9621），通过 LIGHTRAG_API_KEY（X-API-Key）鉴权；
 *   每个 Working Plane 工作区应指向独立的 LightRAG 实例/数据目录（rag.json 可按工作区覆盖 baseUrl）；
 * - LightRAG 不可用、超时或未配置时，ragSearch 自动回退到本地关键词检索（不阻塞 Agent / UI）；
 * - 索引映射保存于 `<dataDir>/rag-index.json`，file_source 为扁平唯一文件名（wp-<kind>-<id>.md），
 *   引用通过 file_source 反查 Working Plane 稳定 URI，便于溯源与联动反链面板。
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Document } from '../src/domain/document'
import {
  buildRagDocumentText,
  clipRagSnippet,
  keywordSearchRagSources,
  normalizeRagMode,
  normalizeRagQuery,
  parseLightRagReferences,
  ragFileSource,
  type RagCitation,
  type RagIndexEntry,
  type RagIndexStatus,
  type RagQueryMode,
  type RagSearchResult,
  type RagSourceDoc,
  type RagSourceKind,
  type RagStatus,
  type RagSyncResult,
} from '../src/domain/rag'
import type { Task } from '../src/domain/task'
import {
  activityEntityUri,
  documentEntityUri,
  proposalEntityUri,
  researchEntityUri,
  stageEntityUri,
  taskEntityUri,
} from '../src/domain/workingPlaneUri'
import { activitySnapshot, readMemoBody } from './activity'
import { getAttachmentFile, listAttachments } from './attachments'
import { listDocuments } from './documents'
import { listProposals } from './proposals'
import { listResearch } from './research'
import { getWorkspaceOrg } from './workspaceOrg'
import { listStage, readStage } from './repo'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  readTasks,
  writeTextAtomic,
  workspaceInfo,
} from './storage'

const DEFAULT_BASE_URL = 'http://127.0.0.1:9621'
const INDEX_FILE = 'rag-index.json'
const CONFIG_FILE = 'rag.json'
const MAX_SOURCE_CHARS = 200_000
const HEALTH_TIMEOUT_MS = 3_000
const DEFAULT_QUERY_TIMEOUT_MS = 60_000
const MAX_INDEX_PAGES = 25

interface RagConfig {
  enabled: boolean
  baseUrl: string
  apiKey: string | null
  queryTimeoutMs: number
  /** 是否由 rag.json 覆盖配置（用于状态展示）。 */
  configuredByFile: boolean
}

interface RagIndexFile {
  version: 1
  lastSyncAt: string | null
  entries: RagIndexEntry[]
}

interface LightRagDoc {
  id: string
  filePath: string
  status: string
  trackId: string | null
  error: string | null
  chunksCount: number | null
}

interface LightRagQueryResponse {
  response: string
  references: ReturnType<typeof parseLightRagReferences>
  responseTime: number | null
  llmGenerated: boolean
}

/** 读取工作区级 rag.json（可选，不含密钥；只允许 baseUrl / enabled / queryTimeoutMs）。 */
async function readConfigFile(): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await readJsonOrNull(join(getDataDir(), CONFIG_FILE))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function parseBoolEnv(raw: string | undefined): boolean | null {
  if (raw === undefined) return null
  const normalized = raw.trim().toLowerCase()
  if (normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on') {
    return true
  }
  if (normalized === '0' || normalized === 'false' || normalized === 'no' || normalized === 'off') {
    return false
  }
  return null
}

function sanitizeBaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (trimmed.length === 0) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}

/** 对外展示的 baseUrl（去掉 userinfo / query / hash，避免泄漏凭据）。 */
export function redactRagBaseUrl(raw: string | null): string | null {
  if (raw === null) return null
  try {
    const url = new URL(raw)
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}

async function getRagConfig(): Promise<RagConfig> {
  const file = await readConfigFile()
  const fileEnabled = typeof file?.enabled === 'boolean' ? file.enabled : null
  const envEnabled = parseBoolEnv(process.env.WORKING_PLANE_RAG_ENABLED)
  const enabled = envEnabled ?? fileEnabled ?? true
  const envBaseUrl = sanitizeBaseUrl(
    process.env.LIGHTRAG_BASE_URL ?? process.env.WORKING_PLANE_RAG_URL,
  )
  const fileBaseUrl = sanitizeBaseUrl(file?.baseUrl)
  const baseUrl = envBaseUrl ?? fileBaseUrl ?? DEFAULT_BASE_URL
  const apiKey =
    process.env.LIGHTRAG_API_KEY && process.env.LIGHTRAG_API_KEY.trim().length > 0
      ? process.env.LIGHTRAG_API_KEY.trim()
      : null
  const rawTimeout =
    process.env.WORKING_PLANE_RAG_QUERY_TIMEOUT_MS ?? (file?.queryTimeoutMs as unknown)
  const parsedTimeout =
    typeof rawTimeout === 'number'
      ? rawTimeout
      : typeof rawTimeout === 'string'
        ? Number.parseInt(rawTimeout, 10)
        : Number.NaN
  const queryTimeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? Math.max(3_000, Math.min(300_000, Math.trunc(parsedTimeout)))
      : DEFAULT_QUERY_TIMEOUT_MS
  return {
    enabled,
    baseUrl,
    apiKey,
    queryTimeoutMs,
    configuredByFile: envBaseUrl === null && fileBaseUrl !== null,
  }
}

class LightRagHttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'LightRagHttpError'
    this.status = status
  }
}

async function lightragFetch(
  config: RagConfig,
  path: string,
  options: {
    method?: string
    body?: unknown
    timeoutMs?: number
  } = {},
): Promise<unknown> {
  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? 15_000
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (config.apiKey !== null) headers['X-API-Key'] = config.apiKey
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  try {
    const response = await fetch(`${config.baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    })
    const text = await response.text()
    let data: unknown = null
    if (text.trim().length > 0) {
      try {
        data = JSON.parse(text) as unknown
      } catch {
        data = text
      }
    }
    if (!response.ok) {
      const detail =
        typeof data === 'object' && data !== null
          ? JSON.stringify(data).slice(0, 300)
          : text.slice(0, 300)
      throw new LightRagHttpError(
        response.status,
        `LightRAG 返回 ${response.status}${detail.length > 0 ? `：${detail}` : ''}`,
      )
    }
    return data
  } catch (cause) {
    if (cause instanceof LightRagHttpError) throw cause
    if (cause instanceof Error && cause.name === 'AbortError') {
      throw new Error(`LightRAG 请求超时（${timeoutMs}ms）：${path}`)
    }
    const message = cause instanceof Error ? cause.message : String(cause)
    throw new Error(`LightRAG 连接失败：${message}`)
  } finally {
    clearTimeout(timer)
  }
}

interface HealthResult {
  available: boolean
  reason: string | null
  llmModel: string | null
  embeddingModel: string | null
  pipelineBusy: boolean
}

async function probeLightRag(config: RagConfig): Promise<HealthResult> {
  if (!config.enabled) {
    return {
      available: false,
      reason: 'RAG 已禁用（WORKING_PLANE_RAG_ENABLED=0 或 rag.json enabled=false）',
      llmModel: null,
      embeddingModel: null,
      pipelineBusy: false,
    }
  }
  try {
    const data = await lightragFetch(config, '/health', { timeoutMs: HEALTH_TIMEOUT_MS })
    const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
    const status = typeof record.status === 'string' ? record.status : 'unknown'
    const available = status === 'healthy' || status === 'ok'
    const configuration =
      typeof record.configuration === 'object' && record.configuration !== null
        ? (record.configuration as Record<string, unknown>)
        : {}
    return {
      available,
      reason: available ? null : `LightRAG 状态：${status}`,
      llmModel: typeof configuration.llm_model === 'string' ? configuration.llm_model : null,
      embeddingModel:
        typeof configuration.embedding_model === 'string' ? configuration.embedding_model : null,
      pipelineBusy: record.pipeline_busy === true,
    }
  } catch (cause) {
    return {
      available: false,
      reason: cause instanceof Error ? cause.message : String(cause),
      llmModel: null,
      embeddingModel: null,
      pipelineBusy: false,
    }
  }
}

function normalizeDocStatus(status: string): RagIndexStatus {
  const value = status.toLowerCase()
  if (value === 'processed' || value === 'handled') return 'indexed'
  if (value === 'failed') return 'failed'
  if (value === 'processing' || value === 'parsing' || value === 'analyzing' || value === 'preprocessed') {
    return 'processing'
  }
  return 'queued'
}

function normalizeLightRagDoc(raw: unknown): LightRagDoc | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  if (typeof record.id !== 'string') return null
  const filePathRaw = record.file_path ?? record.filePath ?? ''
  const filePath = typeof filePathRaw === 'string' ? filePathRaw : ''
  const status = typeof record.status === 'string' ? record.status : 'pending'
  return {
    id: record.id,
    filePath,
    status,
    trackId: typeof record.track_id === 'string' ? record.track_id : null,
    error: typeof record.error_msg === 'string' ? record.error_msg : null,
    chunksCount: typeof record.chunks_count === 'number' ? record.chunks_count : null,
  }
}

async function listLightRagDocuments(config: RagConfig): Promise<LightRagDoc[]> {
  const docs: LightRagDoc[] = []
  for (let page = 1; page <= MAX_INDEX_PAGES; page += 1) {
    const data = await lightragFetch(config, '/documents/paginated', {
      method: 'POST',
      body: { page, page_size: 200, sort_field: 'updated_at', sort_direction: 'desc' },
      timeoutMs: 15_000,
    })
    const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
    const rawDocs = Array.isArray(record.documents) ? record.documents : []
    for (const item of rawDocs) {
      const doc = normalizeLightRagDoc(item)
      if (doc !== null) docs.push(doc)
    }
    const pagination =
      typeof record.pagination === 'object' && record.pagination !== null
        ? (record.pagination as Record<string, unknown>)
        : {}
    if (pagination.has_next !== true) break
  }
  return docs
}

async function insertLightRagText(
  config: RagConfig,
  text: string,
  fileSource: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const data = await lightragFetch(config, '/documents/text', {
        method: 'POST',
        body: { text, file_source: fileSource },
        timeoutMs: 20_000,
      })
      const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
      return typeof record.track_id === 'string' ? record.track_id : null
    } catch (cause) {
      // LightRAG 在删除/扫描等破坏性任务执行期间会以 409/busy 拒绝新插入，短等后重试。
      const retryable =
        cause instanceof LightRagHttpError
          ? cause.status === 409 || cause.status === 429
          : cause instanceof Error && cause.message.includes('busy')
      if (!retryable || attempt === 7) throw cause
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
    }
  }
  return null
}

async function deleteLightRagDocuments(config: RagConfig, docIds: readonly string[]): Promise<void> {
  if (docIds.length === 0) return
  const data = await lightragFetch(config, '/documents/delete_document', {
    method: 'DELETE',
    body: { doc_ids: [...new Set(docIds)], delete_file: false, delete_llm_cache: false },
    timeoutMs: 20_000,
  })
  if (typeof data === 'object' && data !== null) {
    const record = data as Record<string, unknown>
    if (record.status === 'busy') {
      throw new Error('LightRAG 正在处理其他任务（busy），请稍后重试同步')
    }
  }
}

async function queryLightRag(
  config: RagConfig,
  query: string,
  mode: RagQueryMode,
  limit: number,
): Promise<LightRagQueryResponse> {
  const data = await lightragFetch(config, '/query', {
    method: 'POST',
    body: {
      query,
      mode,
      include_references: true,
      include_chunk_content: true,
      top_k: Math.max(limit, 8),
      chunk_top_k: limit,
      response_type: 'Multiple Paragraphs',
    },
    timeoutMs: config.queryTimeoutMs,
  })
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
  const references = parseLightRagReferences(record.references)
  const responseTime =
    typeof record.response_time === 'number' && Number.isFinite(record.response_time)
      ? Math.round(record.response_time * 1000)
      : null
  return {
    response: typeof record.response === 'string' ? record.response : '',
    references,
    responseTime,
    llmGenerated: record.llm_generated !== false,
  }
}

/* ------------------------------ 索引存储 ------------------------------ */

function ragIndexPath(): string {
  return join(getDataDir(), INDEX_FILE)
}

function normalizeEntry(raw: unknown): RagIndexEntry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  const kind = record.kind
  const status = record.status
  if (
    typeof record.sourceUri !== 'string' ||
    typeof record.sourceId !== 'string' ||
    typeof record.title !== 'string' ||
    typeof record.fileSource !== 'string' ||
    typeof record.contentHash !== 'string' ||
    typeof kind !== 'string' ||
    typeof status !== 'string'
  ) {
    return null
  }
  const validKinds: RagSourceKind[] = ['document', 'research', 'stage', 'memo', 'task', 'proposal']
  const validStatus: RagIndexStatus[] = ['queued', 'processing', 'indexed', 'failed']
  if (!validKinds.includes(kind as RagSourceKind) || !validStatus.includes(status as RagIndexStatus)) {
    return null
  }
  return {
    sourceUri: record.sourceUri,
    kind: kind as RagSourceKind,
    sourceId: record.sourceId,
    projectId: typeof record.projectId === 'string' ? record.projectId : null,
    title: record.title,
    fileSource: record.fileSource,
    contentHash: record.contentHash,
    lightragDocId: typeof record.lightragDocId === 'string' ? record.lightragDocId : null,
    trackId: typeof record.trackId === 'string' ? record.trackId : null,
    status: status as RagIndexStatus,
    error: typeof record.error === 'string' ? record.error : null,
    indexedAt: typeof record.indexedAt === 'string' ? record.indexedAt : null,
    updatedAt:
      typeof record.updatedAt === 'string' ? record.updatedAt : new Date().toISOString(),
  }
}

async function readRagIndex(): Promise<RagIndexFile> {
  const parsed = (await readJsonOrNull(ragIndexPath())) as Partial<RagIndexFile> | null
  if (parsed === null || typeof parsed !== 'object') {
    return { version: 1, lastSyncAt: null, entries: [] }
  }
  return {
    version: 1,
    lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : null,
    entries: Array.isArray(parsed.entries)
      ? parsed.entries.map(normalizeEntry).filter((entry): entry is RagIndexEntry => entry !== null)
      : [],
  }
}

async function writeRagIndex(index: RagIndexFile): Promise<void> {
  await writeTextAtomic(ragIndexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/* ------------------------------ 知识源收集 ------------------------------ */

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function clipSourceBody(body: string): string {
  const trimmed = body.trim()
  if (trimmed.length <= MAX_SOURCE_CHARS) return trimmed
  return `${trimmed.slice(0, MAX_SOURCE_CHARS)}\n\n…（内容过长已截断，原文 ${trimmed.length} 字符）`
}

function taskRagBody(task: Task): string {
  const lines: string[] = []
  if (task.notes.trim().length > 0) {
    lines.push(task.notes.trim())
  }
  const meta = [`状态：${task.status}`, `优先级：${task.priority}`]
  if (task.tags.length > 0) meta.push(`标签：${task.tags.join('、')}`)
  if (task.dueDate !== null) meta.push(`到期日：${task.dueDate}`)
  lines.push('', `> ${meta.join(' · ')}`)
  return lines.join('\n')
}

function documentRagBody(doc: Document): string {
  const parts: string[] = []
  if (doc.tags.length > 0) parts.push(`> 标签：${doc.tags.join('、')}`, '')
  parts.push(doc.body.trim())
  return parts.join('\n')
}

/**
 * 收集当前工作区可共享的知识源（仅 workspace 可见：排除 private Task 与 private Document）。
 * 返回的 uri 均为稳定 workingplane:// 地址，作为引用溯源目标。
 */
export async function collectSharedRagSources(): Promise<RagSourceDoc[]> {
  const [{ workspaceId }, org, documents, research, researchAttachments, stages, tasks, proposals, activity] =
    await Promise.all([
      workspaceInfo(),
      getWorkspaceOrg(),
      listDocuments(),
      listResearch(),
      listAttachments(null, 'research'),
      listStage(),
      readTasks(),
      listProposals(),
      activitySnapshot(),
    ])

  // 分支隔离：未合并（active/merge_requested/reverted/abandoned）的分支知识不进入工作区共享检索；
  // 已合并（merged）分支的文档/研究附件可被检索；分支任务副本始终跳过（合并后的任务已写入 main）。
  const branchProjects = new Map(
    org.projects
      .filter((project) => project.kind === 'branch')
      .map((project) => [project.id, project]),
  )
  const isBranchProject = (projectId: string | null): boolean =>
    projectId !== null && branchProjects.has(projectId)
  const isMergedBranchProject = (projectId: string | null): boolean => {
    if (projectId === null) return false
    const project = branchProjects.get(projectId)
    return project?.branch?.status === 'merged'
  }
  const allowKnowledgeSource = (projectId: string | null): boolean =>
    !isBranchProject(projectId) || isMergedBranchProject(projectId)

  const sources: RagSourceDoc[] = []
  const seen = new Set<string>()

  const push = (doc: RagSourceDoc): void => {
    const body = clipSourceBody(doc.body)
    if (body.length === 0) return
    if (seen.has(doc.uri)) return
    seen.add(doc.uri)
    sources.push({ ...doc, body })
  }

  for (const doc of documents) {
    if (doc.visibility === 'private') continue
    if (!allowKnowledgeSource(doc.projectId)) continue
    push({
      kind: 'document',
      id: doc.id,
      projectId: doc.projectId,
      title: doc.title,
      body: documentRagBody(doc),
      uri: documentEntityUri(workspaceId, doc.id),
      updatedAt: doc.updatedAt,
    })
  }

  for (const report of research) {
    try {
      const body = await readFile(join(getDataDir(), report.file), 'utf8')
      push({
        kind: 'research',
        id: report.id,
        projectId: null,
        title: report.title,
        body,
        uri: researchEntityUri(workspaceId, report.id),
        updatedAt: report.createdAt,
      })
    } catch {
      // 单个文件读取失败不影响其它来源。
    }
  }

  for (const attachment of researchAttachments) {
    if (!/\.(md|markdown|txt)$/i.test(attachment.filename)) continue
    if (!allowKnowledgeSource(attachment.projectId)) continue
    try {
      const file = await getAttachmentFile(attachment.id)
      if (file === null) continue
      const body = await readFile(file.path, 'utf8')
      push({
        kind: 'research',
        id: attachment.id,
        projectId: attachment.projectId,
        title: attachment.title || attachment.filename,
        body,
        uri: researchEntityUri(workspaceId, attachment.id),
        updatedAt: attachment.createdAt,
      })
    } catch {
      // 忽略无法读取的附件。
    }
  }

  for (const stage of stages) {
    try {
      const body = await readStage(stage.name)
      push({
        kind: 'stage',
        id: stage.name,
        projectId: null,
        title: stage.title,
        body,
        uri: stageEntityUri(workspaceId, stage.name),
        updatedAt: stage.updatedAt,
      })
    } catch {
      // 忽略读取失败的 Stage 文档。
    }
  }

  const taskById = new Map(tasks.map((task) => [task.id, task]))
  for (const task of tasks) {
    if (task.visibility === 'private') continue
    if (isBranchProject(task.projectId)) continue
    push({
      kind: 'task',
      id: task.id,
      projectId: task.projectId,
      title: task.title,
      body: taskRagBody(task),
      uri: taskEntityUri(workspaceId, task.id),
      updatedAt: task.updatedAt,
    })
  }

  for (const proposal of proposals) {
    if (!allowKnowledgeSource(proposal.projectId)) continue
    push({
      kind: 'proposal',
      id: proposal.id,
      projectId: proposal.projectId,
      title: proposal.title,
      body: proposal.goal.trim().length > 0 ? proposal.goal : proposal.title,
      uri: proposalEntityUri(workspaceId, proposal.id),
      updatedAt: proposal.updatedAt,
    })
  }

  for (const memo of activity.memos) {
    const task = taskById.get(memo.taskId)
    if (task === undefined || task.visibility === 'private') continue
    if (isBranchProject(task.projectId)) continue
    try {
      const body = await readMemoBody(memo.id)
      push({
        kind: 'memo',
        id: memo.id,
        projectId: task.projectId,
        title: memo.title,
        body,
        uri: activityEntityUri(workspaceId, memo.taskId, 'memo', memo.id),
        updatedAt: memo.updatedAt,
      })
    } catch {
      // 忽略正文缺失的 Memo。
    }
  }

  return sources
}

/* ------------------------------ 同步与状态 ------------------------------ */

function indexDocMap(docs: readonly LightRagDoc[]): Map<string, LightRagDoc> {
  const map = new Map<string, LightRagDoc>()
  for (const doc of docs) {
    const key = doc.filePath.split('/').pop() ?? doc.filePath
    map.set(key, doc)
  }
  return map
}

function applyRemoteDoc(entry: RagIndexEntry, doc: LightRagDoc | undefined): RagIndexEntry {
  if (doc === undefined) {
    // LightRAG 入队后文档状态可能稍晚才出现在 /documents/paginated 中；保持 queued 等待下次刷新，
    // 不因一次列表未命中就把等待处理误判为失败。
    return entry
  }
  const status = normalizeDocStatus(doc.status)
  const now = new Date().toISOString()
  return {
    ...entry,
    lightragDocId: doc.id,
    trackId: doc.trackId ?? entry.trackId,
    status,
    error: status === 'failed' ? (doc.error ?? 'LightRAG 处理失败') : null,
    indexedAt: status === 'indexed' ? (entry.indexedAt ?? now) : entry.indexedAt,
    updatedAt: entry.status === status && entry.lightragDocId === doc.id ? entry.updatedAt : now,
  }
}

/** 同步工作区共享知识源到 LightRAG（增量；force=true 时全部重建）。 */
export async function syncRagIndex(options: { force?: boolean } = {}): Promise<RagSyncResult> {
  const config = await getRagConfig()
  if (!config.enabled) {
    throw new Error('RAG 未启用：请设置 WORKING_PLANE_RAG_ENABLED=1 或 rag.json enabled=true')
  }
  const health = await probeLightRag(config)
  if (!health.available) {
    throw new Error(`LightRAG 服务不可用：${health.reason ?? '健康检查失败'}`)
  }

  return enqueue(async () => {
    const [sources, index, remoteDocs] = await Promise.all([
      collectSharedRagSources(),
      readRagIndex(),
      listLightRagDocuments(config),
    ])
    const remoteByFile = indexDocMap(remoteDocs)
    const sourceByUri = new Map(sources.map((source) => [source.uri, source]))
    const existingByUri = new Map(index.entries.map((entry) => [entry.sourceUri, entry]))
    const nextEntries: RagIndexEntry[] = []
    let indexed = 0
    let queued = 0
    let failed = 0
    let removed = 0
    let unchanged = 0
    const force = options.force === true

    // 1) 已移除或变为 private 的来源：从 LightRAG 删除对应文档。
    for (const entry of index.entries) {
      if (sourceByUri.has(entry.sourceUri)) continue
      const remoteDoc =
        (entry.lightragDocId !== null
          ? remoteDocs.find((doc) => doc.id === entry.lightragDocId)
          : undefined) ?? remoteByFile.get(entry.fileSource.split('/').pop() ?? entry.fileSource)
      if (remoteDoc === undefined) {
        removed += 1
        continue
      }
      try {
        await deleteLightRagDocuments(config, [remoteDoc.id])
        removed += 1
      } catch (cause) {
        failed += 1
        nextEntries.push({
          ...entry,
          status: 'failed',
          error: cause instanceof Error ? cause.message : String(cause),
          updatedAt: new Date().toISOString(),
        })
      }
    }

    // 2) 新增 / 变更 / 未变来源。
    for (const source of sources) {
      const fileSource = ragFileSource(source.kind, source.id)
      const contentHash = sha256(buildRagDocumentText(source))
      const previous = existingByUri.get(source.uri)
      const remoteDoc =
        (previous?.lightragDocId !== null && previous?.lightragDocId !== undefined
          ? remoteDocs.find((doc) => doc.id === previous.lightragDocId)
          : undefined) ?? remoteByFile.get(fileSource)
      const now = new Date().toISOString()

      if (
        !force &&
        previous !== undefined &&
        previous.contentHash === contentHash &&
        previous.status !== 'failed' &&
        previous.fileSource === fileSource &&
        remoteDoc !== undefined &&
        normalizeDocStatus(remoteDoc.status) !== 'failed'
      ) {
        const refreshed = applyRemoteDoc(
          { ...previous, title: source.title, projectId: source.projectId },
          remoteDoc,
        )
        nextEntries.push(refreshed)
        unchanged += 1
        if (refreshed.status === 'indexed') indexed += 1
        else if (refreshed.status === 'failed') failed += 1
        else queued += 1
        continue
      }

      // 内容变化或强制重建：先删除旧 LightRAG 文档，避免 file_source 冲突。
      if (remoteDoc !== undefined) {
        try {
          await deleteLightRagDocuments(config, [remoteDoc.id])
        } catch (cause) {
          failed += 1
          nextEntries.push({
            ...(previous ?? {}),
            sourceUri: source.uri,
            kind: source.kind,
            sourceId: source.id,
            projectId: source.projectId,
            title: source.title,
            fileSource,
            contentHash: previous?.contentHash ?? '',
            lightragDocId: remoteDoc.id,
            trackId: previous?.trackId ?? remoteDoc.trackId,
            status: 'failed',
            error: `删除旧索引失败：${cause instanceof Error ? cause.message : String(cause)}`,
            indexedAt: null,
            updatedAt: now,
          })
          continue
        }
      }

      try {
        const trackId = await insertLightRagText(config, buildRagDocumentText(source), fileSource)
        const entry: RagIndexEntry = {
          sourceUri: source.uri,
          kind: source.kind,
          sourceId: source.id,
          projectId: source.projectId,
          title: source.title,
          fileSource,
          contentHash,
          lightragDocId: null,
          trackId,
          status: 'queued',
          error: null,
          indexedAt: null,
          updatedAt: now,
        }
        nextEntries.push(entry)
        queued += 1
      } catch (cause) {
        failed += 1
        nextEntries.push({
          sourceUri: source.uri,
          kind: source.kind,
          sourceId: source.id,
          projectId: source.projectId,
          title: source.title,
          fileSource,
          contentHash,
          lightragDocId: null,
          trackId: null,
          status: 'failed',
          error: cause instanceof Error ? cause.message : String(cause),
          indexedAt: null,
          updatedAt: now,
        })
      }
    }

    // 3) 立即拉取一次远端状态，尽量填充 docId / 解析状态。
    let finalEntries = nextEntries
    try {
      const refreshedDocs = await listLightRagDocuments(config)
      const refreshedMap = indexDocMap(refreshedDocs)
      finalEntries = nextEntries.map((entry) =>
        applyRemoteDoc(entry, refreshedMap.get(entry.fileSource)),
      )
      // 重新统计（首次同步返回的状态以刷新后为准）。
      indexed = finalEntries.filter((entry) => entry.status === 'indexed').length
      queued = finalEntries.filter(
        (entry) => entry.status === 'queued' || entry.status === 'processing',
      ).length
      failed = finalEntries.filter((entry) => entry.status === 'failed').length
    } catch {
      // 刷新失败不覆盖已入队结果。
    }

    const lastSyncAt = new Date().toISOString()
    await writeRagIndex({ version: 1, lastSyncAt, entries: finalEntries })
    return {
      total: sources.length,
      indexed,
      queued,
      failed,
      removed,
      unchanged,
      lastSyncAt,
    }
  })
}

/** 读取 RAG 状态与索引构成（健康检查 + 有待处理条目时刷新状态）。 */
export async function getRagStatus(): Promise<RagStatus> {
  const config = await getRagConfig()
  const [health, index] = await Promise.all([probeLightRag(config), readRagIndex()])
  let entries = index.entries
  if (health.available) {
    const hasPending = entries.some(
      (entry) => entry.status === 'queued' || entry.status === 'processing',
    )
    const shouldRefresh = hasPending || entries.some((entry) => entry.lightragDocId === null)
    if (shouldRefresh) {
      try {
        const remoteDocs = await listLightRagDocuments(config)
        const remoteByFile = indexDocMap(remoteDocs)
        const refreshed = entries.map((entry) =>
          applyRemoteDoc(entry, remoteByFile.get(entry.fileSource.split('/').pop() ?? entry.fileSource)),
        )
        const changed = JSON.stringify(refreshed) !== JSON.stringify(entries)
        if (changed) {
          entries = refreshed
          await writeRagIndex({ ...index, entries })
        }
      } catch {
        // 状态刷新失败时返回已有登记。
      }
    }
  }
  entries = [...entries].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title),
  )
  const indexed = entries.filter((entry) => entry.status === 'indexed').length
  const failed = entries.filter((entry) => entry.status === 'failed').length
  const pending = entries.filter(
    (entry) => entry.status === 'queued' || entry.status === 'processing',
  ).length
  return {
    enabled: config.enabled,
    available: health.available,
    reason: health.reason,
    baseUrl: redactRagBaseUrl(config.baseUrl),
    total: entries.length,
    indexed,
    pending,
    failed,
    lastSyncAt: index.lastSyncAt,
    entries,
  }
}

/* ------------------------------ 检索 ------------------------------ */

export interface RagSearchOptions {
  mode?: unknown
  limit?: number | null
  /** Agent Token 的项目范围限制；作为额外可见性过滤，且会跳过共享 LightRAG 回答以防越界泄漏。 */
  allowedProjectIds?: readonly string[] | null
}

function citationAllowed(
  citation: RagCitation,
  options: RagSearchOptions,
  sourceByUri: ReadonlyMap<string, RagSourceDoc>,
): boolean {
  const source = sourceByUri.get(citation.uri)
  if (source === undefined) return false
  const allowed = options.allowedProjectIds ?? []
  if (allowed.length > 0 && citation.projectId !== null && !allowed.includes(citation.projectId)) {
    return false
  }
  return true
}

function sourceSnippetForCitation(
  ref: { content: string[] },
  query: string,
): string | null {
  if (ref.content.length === 0) return null
  const joined = ref.content.join('\n')
  return clipRagSnippet(joined, query, 600)
}

/**
 * RAG 检索：优先 LightRAG（语义 + 图谱，mix 模式），失败/不可用时回退到本地关键词检索。
 * 引用始终过滤为当前工作区共享且对调用方可见的来源 URI。
 */
export async function searchRag(
  queryInput: string,
  options: RagSearchOptions = {},
): Promise<RagSearchResult> {
  const query = normalizeRagQuery(queryInput)
  if (query.length === 0) {
    throw new Error('检索问题不能为空')
  }
  const mode = normalizeRagMode(options.mode)
  const limit = Math.min(20, Math.max(1, Math.trunc(options.limit ?? 8)))
  const restricted = (options.allowedProjectIds?.length ?? 0) > 0
  const startedAt = Date.now()

  const [config, sources, index] = await Promise.all([
    getRagConfig(),
    collectSharedRagSources(),
    readRagIndex(),
  ])
  const visibleSources = restricted
    ? sources.filter(
        (source) =>
          source.projectId === null ||
          (options.allowedProjectIds ?? []).includes(source.projectId),
      )
    : sources
  const sourceByUri = new Map(visibleSources.map((source) => [source.uri, source]))

  const keywordFallback = (fallbackReason: string): RagSearchResult => {
    const citations = keywordSearchRagSources(query, visibleSources, limit).filter((citation) =>
      citationAllowed(citation, options, sourceByUri),
    )
    return {
      query,
      answer:
        citations.length === 0
          ? '没有在工作区共享知识中找到相关内容。'
          : `关键词检索命中 ${citations.length} 条引用：\n${citations
              .map((citation, idx) => `${idx + 1}. [${citation.title}](${citation.uri})：${citation.snippet ?? ''}`)
              .join('\n')}`,
      citations,
      mode,
      usedLightRag: false,
      fallbackReason,
      responseTimeMs: Date.now() - startedAt,
    }
  }

  if (restricted) {
    return keywordFallback('项目受限的 Agent Token 使用本地关键词检索')
  }
  if (!config.enabled) {
    return keywordFallback('RAG 未启用，使用本地关键词检索')
  }

  const health = await probeLightRag(config)
  if (!health.available) {
    return keywordFallback(`LightRAG 不可用（${health.reason ?? '健康检查失败'}），使用本地关键词检索`)
  }
  if (index.entries.length === 0) {
    return keywordFallback('尚未同步 RAG 索引，使用本地关键词检索')
  }

  try {
    const response = await queryLightRag(config, query, mode, limit)
    const entryByFile = new Map(
      index.entries.map((entry) => [entry.fileSource.split('/').pop() ?? entry.fileSource, entry]),
    )
    const citations: RagCitation[] = []
    const seen = new Set<string>()
    for (const ref of response.references) {
      const key = ref.filePath.split('/').pop() ?? ref.filePath
      const entry = entryByFile.get(key)
      if (entry === undefined) continue
      const source = sourceByUri.get(entry.sourceUri)
      if (source === undefined) continue
      if (seen.has(entry.sourceUri)) continue
      const citation: RagCitation = {
        referenceId: ref.referenceId,
        uri: source.uri,
        kind: source.kind,
        id: source.id,
        title: source.title,
        snippet: sourceSnippetForCitation(ref, query),
        projectId: source.projectId,
      }
      if (!citationAllowed(citation, options, sourceByUri)) continue
      seen.add(entry.sourceUri)
      citations.push(citation)
    }
    if (citations.length === 0) {
      const fallback = keywordFallback('LightRAG 未返回可映射的引用，使用本地关键词检索')
      // 若关键词也无命中，保留 LightRAG 的回答（若有）便于排查。
      if (fallback.citations.length === 0 && response.response.trim().length > 0) {
        return {
          ...fallback,
          answer: response.response.trim(),
          usedLightRag: response.llmGenerated,
          responseTimeMs: response.responseTime ?? Date.now() - startedAt,
        }
      }
      return fallback
    }
    return {
      query,
      answer:
        response.response.trim().length > 0
          ? response.response.trim()
          : `找到 ${citations.length} 条引用。`,
      citations,
      mode,
      usedLightRag: true,
      fallbackReason: null,
      responseTimeMs: response.responseTime ?? Date.now() - startedAt,
    }
  } catch (cause) {
    return keywordFallback(
      `LightRAG 查询失败（${cause instanceof Error ? cause.message : String(cause)}），使用本地关键词检索`,
    )
  }
}

/** 供 Agent 工具使用的格式化摘要（含引用 URI 与片段）。 */
export function formatRagSearchForTool(result: RagSearchResult, maxChars = 6_000): string {
  const lines: string[] = [
    `知识检索「${result.query}」${result.usedLightRag ? '（LightRAG）' : '（本地关键词回退）'}：`,
    '',
    result.answer.trim(),
  ]
  if (result.citations.length > 0) {
    lines.push('', '引用：')
    result.citations.forEach((citation, index) => {
      const snippet = citation.snippet ? ` — ${citation.snippet}` : ''
      lines.push(
        `${index + 1}. [${citation.kind}] ${citation.title}（${citation.uri}）${snippet}`,
      )
    })
  }
  if (result.fallbackReason !== null) {
    lines.push('', `说明：${result.fallbackReason}`)
  }
  const text = lines.join('\n')
  if (text.length <= maxChars) return text
  return `${text.slice(0, Math.max(0, maxChars - 12))}\n…[truncated]`
}
