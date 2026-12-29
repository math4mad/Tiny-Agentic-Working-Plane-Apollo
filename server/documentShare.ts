/**
 * 文档公开只读分享端点（Plane P2-1b）：`GET /doc/<token>`。
 *
 * - 不经过 GraphQL 鉴权；仅凭文档级高熵 token 访问；
 * - 默认只读 HTML（安全转义 Markdown），支持 `?format=json|markdown|md`；
 * - private 文档永远不可公开（即使历史 token 存在也返回 404）；
 * - 无效 / 撤销 / 轮换后统一 404（不泄露状态）；按 token+IP 限流 429 + Retry-After；
 * - 只输出 title/body/version/updatedAt（+ 计数），不输出内部 id / projectId / workspaceId /
 *   评论 / shareToken / 创建者；写入访问计数与审计（不含 token）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  renderDocumentExportHtml,
  renderDocumentExportMarkdown,
} from '../src/domain/documentDiff'
import type { Document } from '../src/domain/document'
import { appendAuditEvent } from './audit'
import {
  getDocumentByPublicToken,
  recordDocumentPublicView,
} from './documents'
import { runWithWorkspace, workspaceInfo } from './storage'
import {
  listAllWorkspaces,
  runtimeOf,
  type WorkspaceRecord,
} from './workspaces'

const DEFAULT_RATE_LIMIT_MAX = 60
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000

interface DocRateWindow {
  count: number
  resetAt: number
}

const docRateWindows = new Map<string, DocRateWindow>()

function parseIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}

export function checkDocumentShareRateLimit(
  key: string,
  now: number = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  const windowMs = parseIntEnv(
    'WORKING_PLANE_DOC_SHARE_RATE_LIMIT_WINDOW_MS',
    DEFAULT_RATE_LIMIT_WINDOW_MS,
  )
  const max = parseIntEnv('WORKING_PLANE_DOC_SHARE_RATE_LIMIT_MAX', DEFAULT_RATE_LIMIT_MAX)
  const normalizedKey = key.trim().length > 0 ? key.trim() : 'unknown'
  if (docRateWindows.size > 5000) {
    for (const [entryKey, entry] of docRateWindows) {
      if (entry.resetAt <= now) docRateWindows.delete(entryKey)
    }
  }
  const current = docRateWindows.get(normalizedKey)
  if (current === undefined || current.resetAt <= now) {
    docRateWindows.set(normalizedKey, { count: 1, resetAt: now + windowMs })
    return { allowed: true, retryAfterSeconds: 0 }
  }
  if (current.count >= max) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    }
  }
  current.count += 1
  return { allowed: true, retryAfterSeconds: 0 }
}

/** 测试 / 运维辅助：清空进程内限流窗口。 */
export function resetDocumentShareRateLimitState(): void {
  docRateWindows.clear()
}

function clientKeyOf(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for']
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.split(',')[0]?.trim() ?? 'unknown'
  }
  const remote = req.socket?.remoteAddress
  return typeof remote === 'string' && remote.length > 0 ? remote : 'unknown'
}

function baseHeaders(): Record<string, string> {
  return {
    'cache-control': 'no-store, max-age=0',
    pragma: 'no-cache',
    'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
  }
}

function sendResponse(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  contentType: string,
  body: string,
  extraHeaders: Record<string, string> = {},
): void {
  const headers = { ...baseHeaders(), ...extraHeaders, 'content-type': contentType }
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
  res.statusCode = status
  res.setHeader('content-length', Buffer.byteLength(body))
  if (req.method === 'HEAD') res.end()
  else res.end(body)
}

function sendError(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  code: string,
  extraHeaders: Record<string, string> = {},
): void {
  sendResponse(
    req,
    res,
    status,
    'application/json; charset=utf-8',
    JSON.stringify({ ok: false, error: code }),
    extraHeaders,
  )
}

function isValidPublicDocTokenShape(token: string): boolean {
  return /^[A-Za-z0-9_-]{24,96}$/.test(token)
}

function formatOf(url: URL): 'html' | 'json' | 'markdown' | null {
  const raw = url.searchParams.get('format')?.trim().toLowerCase()
  if (raw === undefined || raw.length === 0 || raw === 'html') return 'html'
  if (raw === 'json') return 'json'
  if (raw === 'markdown' || raw === 'md') return 'markdown'
  return null
}

async function findPublicDocument(rawToken: string): Promise<{
  doc: Document
  record: WorkspaceRecord
} | null> {
  let token: string
  try {
    token = decodeURIComponent(rawToken).trim()
  } catch {
    return null
  }
  if (!isValidPublicDocTokenShape(token)) return null
  const records = await listAllWorkspaces()
  for (const record of records) {
    if (record.archivedAt !== null) continue
    const doc = await runWithWorkspace(runtimeOf(record), () => getDocumentByPublicToken(token))
    if (doc === null) continue
    if (doc.visibility === 'private' || doc.publicShareToken === null) return null
    return { doc, record }
  }
  return null
}

function safeFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return cleaned.length > 0 ? cleaned : 'document'
}

/** HTTP 入口：`GET /doc/:token`（由 server/index.ts 正向路由）。 */
export async function handleDocumentShareRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  rawToken: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET, HEAD')
    sendError(req, res, 405, 'method_not_allowed')
    return
  }
  let token = ''
  try {
    token = decodeURIComponent(rawToken).trim()
  } catch {
    sendError(req, res, 404, 'not_found')
    return
  }
  const rate = checkDocumentShareRateLimit(`doc:${token}:${clientKeyOf(req)}`)
  if (!rate.allowed) {
    sendError(req, res, 429, 'rate_limited', {
      'retry-after': String(rate.retryAfterSeconds),
    })
    return
  }
  const format = formatOf(url)
  if (format === null) {
    sendError(req, res, 400, 'unsupported_format')
    return
  }
  const target = await findPublicDocument(token)
  if (target === null) {
    sendError(req, res, 404, 'not_found')
    return
  }
  let doc = target.doc
  let viewCount = doc.publicShareViewCount
  let workspaceId = ''
  if (req.method === 'GET') {
    try {
      const updated = await runWithWorkspace(runtimeOf(target.record), async () => {
        const info = await workspaceInfo()
        workspaceId = info.workspaceId
        return recordDocumentPublicView(doc.id)
      })
      if (updated !== null) {
        doc = updated
        viewCount = updated.publicShareViewCount
      }
    } catch (cause) {
      console.warn(
        '[document-share] 访问计数失败:',
        cause instanceof Error ? cause.message : String(cause),
      )
    }
    try {
      if (workspaceId.length === 0) {
        workspaceId = await runWithWorkspace(runtimeOf(target.record), async () => {
          const info = await workspaceInfo()
          return info.workspaceId
        })
      }
      await appendAuditEvent({
        actor: { id: null, name: 'public-document', kind: 'system' },
        action: 'document.public_link_viewed',
        targetType: 'document',
        targetId: doc.id,
        workspaceId: workspaceId || null,
        projectId: doc.projectId,
        detail: `format=${format}; viewCount=${viewCount}`,
      })
    } catch (cause) {
      console.warn(
        '[document-share] 访问审计失败:',
        cause instanceof Error ? cause.message : String(cause),
      )
    }
  }

  if (format === 'json') {
    sendResponse(
      req,
      res,
      200,
      'application/json; charset=utf-8',
      JSON.stringify({
        title: doc.title,
        body: doc.body,
        version: doc.version,
        updatedAt: doc.updatedAt,
      }),
    )
    return
  }
  if (format === 'markdown') {
    const content = renderDocumentExportMarkdown({
      title: doc.title,
      body: doc.body,
      version: doc.version,
      updatedAt: doc.updatedAt,
    })
    sendResponse(req, res, 200, 'text/markdown; charset=utf-8', content, {
      'content-disposition': `inline; filename="${safeFilename(doc.title)}.md"`,
    })
    return
  }
  const html = renderDocumentExportHtml({
    title: doc.title,
    body: doc.body,
    version: doc.version,
    updatedAt: doc.updatedAt,
  })
  sendResponse(req, res, 200, 'text/html; charset=utf-8', html)
}
