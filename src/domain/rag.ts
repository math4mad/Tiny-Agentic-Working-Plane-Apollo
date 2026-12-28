/**
 * RAG 知识检索（LightRAG）领域模型与纯函数。
 *
 * - 来源仅限「工作区共享」知识资产：Documents / Research / Stage / Memo / Task / Proposal；
 *   private 任务与 private 文档不进入共享索引，避免跨成员泄漏；
 * - 每条引用都映射回稳定的 `workingplane://` URI，便于引用溯源与反链面板联动；
 * - 纯函数同时服务于服务端索引/检索、Agent 工具与前端展示（无 Node / DOM 依赖）。
 */

export const RAG_SOURCE_KINDS = [
  'document',
  'research',
  'stage',
  'memo',
  'task',
  'proposal',
] as const
export type RagSourceKind = (typeof RAG_SOURCE_KINDS)[number]

export const RAG_SOURCE_LABELS: Record<RagSourceKind, string> = {
  document: '文档',
  research: 'Research',
  stage: '阶段总结',
  memo: '备忘录',
  task: '任务卡',
  proposal: '提案',
}

/** LightRAG 支持的检索模式（naive=纯向量；mix=知识图谱 + 向量，默认推荐）。 */
export const RAG_QUERY_MODES = ['mix', 'local', 'global', 'hybrid', 'naive'] as const
export type RagQueryMode = (typeof RAG_QUERY_MODES)[number]

/** 索引入口状态（对应 LightRAG 文档处理状态机）。 */
export const RAG_INDEX_STATUSES = ['queued', 'processing', 'indexed', 'failed'] as const
export type RagIndexStatus = (typeof RAG_INDEX_STATUSES)[number]

/** 一条可被索引的工作区共享知识源（由服务端按可见性收集）。 */
export interface RagSourceDoc {
  kind: RagSourceKind
  id: string
  projectId: string | null
  title: string
  body: string
  uri: string
  updatedAt: string
}

/** 索引登记项：记录 Working Plane 来源 ↔ LightRAG 文件 / 文档 id 的映射。 */
export interface RagIndexEntry {
  sourceUri: string
  kind: RagSourceKind
  sourceId: string
  projectId: string | null
  title: string
  /** LightRAG file_source（稳定路径，用于引用反查来源 URI）。 */
  fileSource: string
  contentHash: string
  lightragDocId: string | null
  trackId: string | null
  status: RagIndexStatus
  error: string | null
  indexedAt: string | null
  updatedAt: string
}

/** 检索引用：回答依据 + 可点击的 workingplane URI。 */
export interface RagCitation {
  referenceId: string
  uri: string
  kind: RagSourceKind
  id: string
  title: string
  snippet: string | null
  projectId: string | null
}

export interface RagSearchResult {
  query: string
  answer: string
  citations: RagCitation[]
  mode: RagQueryMode
  usedLightRag: boolean
  fallbackReason: string | null
  responseTimeMs: number | null
}

export interface RagSyncResult {
  total: number
  indexed: number
  queued: number
  failed: number
  removed: number
  unchanged: number
  lastSyncAt: string
}

export interface RagStatus {
  enabled: boolean
  available: boolean
  reason: string | null
  baseUrl: string | null
  total: number
  indexed: number
  pending: number
  failed: number
  lastSyncAt: string | null
  entries: RagIndexEntry[]
}

/** 查询清洗：去首尾空白、折叠空白并限制长度（空返回空串）。 */
export function normalizeRagQuery(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/\s+/g, ' ').trim().slice(0, 500)
}

/** 规范检索模式；未知值回退默认 mix。 */
export function normalizeRagMode(raw: unknown): RagQueryMode {
  if (typeof raw === 'string' && (RAG_QUERY_MODES as readonly string[]).includes(raw)) {
    return raw as RagQueryMode
  }
  return 'mix'
}

/**
 * 由来源类型与 id 生成稳定的 LightRAG file_source（同步/反查引用的键）。
 * LightRAG 会把 file_source 归一化为 basename，因此这里使用扁平且全局唯一的文件名。
 */
export function ragFileSource(kind: RagSourceKind, id: string): string {
  const baseId = id.replace(/\.md$/i, '')
  return `wp-${kind}-${encodeURIComponent(baseId)}.md`
}

/** 索引文本：标题 + 来源元信息 + 正文；保留 Markdown 结构便于 LightRAG 分段。 */
export function buildRagDocumentText(doc: RagSourceDoc): string {
  const label = RAG_SOURCE_LABELS[doc.kind]
  const header = [
    `# ${doc.title.trim() || `${label} ${doc.id}`}`,
    '',
    `- 来源类型：${label}（${doc.kind}）`,
    `- 来源 URI：${doc.uri}`,
    `- 更新时间：${doc.updatedAt}`,
    '',
    '---',
    '',
  ].join('\n')
  return `${header}${doc.body.trim()}\n`
}

/** LightRAG `/query` 返回中的单个引用项（已归一化）。 */
export interface ParsedLightRagReference {
  referenceId: string
  filePath: string
  content: string[]
}

/** 解析 LightRAG 响应中的 references[]；非法结构返回空数组（不抛错）。 */
export function parseLightRagReferences(raw: unknown): ParsedLightRagReference[] {
  if (!Array.isArray(raw)) return []
  const result: ParsedLightRagReference[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    const filePath = typeof record.file_path === 'string' ? record.file_path.trim() : ''
    if (filePath.length === 0) continue
    const referenceId =
      typeof record.reference_id === 'string' && record.reference_id.trim().length > 0
        ? record.reference_id.trim()
        : String(result.length + 1)
    const rawContent = record.content
    const content: string[] = []
    if (typeof rawContent === 'string' && rawContent.trim().length > 0) {
      content.push(rawContent)
    } else if (Array.isArray(rawContent)) {
      for (const chunk of rawContent) {
        if (typeof chunk === 'string' && chunk.trim().length > 0) content.push(chunk)
      }
    }
    result.push({ referenceId, filePath, content })
  }
  return result
}

/** 关键词检索分词：拉丁词 + 中文 2-gram（无空格中文也能命中）。 */
export function tokenizeRagQuery(query: string): string[] {
  const normalized = query.trim().toLowerCase()
  if (normalized.length === 0) return []
  const tokens = new Set<string>()
  for (const word of normalized.split(/[^\p{L}\p{N}_-]+/u)) {
    if (word.length === 0) continue
    const parts = word.match(/[a-z0-9_-]+|[\u3400-\u9fff]+/g)
    if (parts === null) continue
    for (const part of parts) {
      if (/^[a-z0-9_-]+$/.test(part)) {
        if (part.length >= 2) tokens.add(part)
      } else if (part.length <= 2) {
        tokens.add(part)
      } else {
        for (let index = 0; index < part.length - 1; index += 1) {
          tokens.add(part.slice(index, index + 2))
        }
      }
    }
  }
  return [...tokens]
}

/** 截取包含查询词的片段，最多 maxChars 字符（带省略号）。 */
export function clipRagSnippet(text: string, query: string, maxChars = 280): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= maxChars) return flat
  const lower = flat.toLowerCase()
  const tokens = tokenizeRagQuery(query)
  let hit = -1
  for (const token of tokens) {
    const index = lower.indexOf(token)
    if (index >= 0 && (hit < 0 || index < hit)) hit = index
  }
  if (hit < 0) hit = 0
  const start = Math.max(0, hit - Math.floor(maxChars / 3))
  const end = Math.min(flat.length, start + maxChars)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < flat.length ? '…' : ''
  return `${prefix}${flat.slice(start, end)}${suffix}`
}

/** 本地关键词回退检索（不依赖 LightRAG / 网络）：按标题与正文命中打分并返回引用。 */
export function keywordSearchRagSources(
  query: string,
  sources: readonly RagSourceDoc[],
  limit = 8,
): RagCitation[] {
  const normalized = normalizeRagQuery(query)
  if (normalized.length === 0) return []
  const tokens = tokenizeRagQuery(normalized)
  if (tokens.length === 0) return []
  const phrase = normalized.toLowerCase()
  const scored: Array<{ doc: RagSourceDoc; score: number }> = []
  for (const doc of sources) {
    const title = doc.title.toLowerCase()
    const body = doc.body.toLowerCase()
    let score = 0
    if (title === phrase) score += 120
    else if (title.includes(phrase)) score += 70
    for (const token of tokens) {
      if (title.includes(token)) score += 12
      if (body.includes(token)) score += 4
    }
    if (body.includes(phrase)) score += 20
    if (score > 0) scored.push({ doc, score })
  }
  scored.sort((a, b) => b.score - a.score || a.doc.title.localeCompare(b.doc.title))
  return scored.slice(0, Math.max(1, Math.min(20, limit))).map(({ doc }, index) => ({
    referenceId: `kw-${index + 1}`,
    uri: doc.uri,
    kind: doc.kind,
    id: doc.id,
    title: doc.title,
    snippet: clipRagSnippet(doc.body.length > 0 ? doc.body : doc.title, normalized),
    projectId: doc.projectId,
  }))
}

/** 判断某来源 URI 是否属于某个项目（仅用于客户端按项目过滤引用展示）。 */
export function citationMatchesProject(
  citation: Pick<RagCitation, 'projectId'>,
  projectId: string | null | undefined,
): boolean {
  if (projectId === undefined || projectId === null || projectId.length === 0) return true
  return citation.projectId === projectId
}
