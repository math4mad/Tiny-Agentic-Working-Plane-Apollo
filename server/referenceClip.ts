/**
 * References 网页上下文抓取（Markdown clip）：
 * - 抓取参考资料 URL → 提取 HTML 正文并转换为 Markdown（轻量 Markdown 拷贝工具思路）；
 * - 固定保存为站内内容 `<dataDir>/ReferenceContent/<id>.md`，供 `/content/reference/<id>` 稳定读取；
 * - 抓取失败写入快照失败元数据（不抛出网络错误，便于界面重试）。
 */
import { createHash } from 'node:crypto'
import {
  extractHtmlTitle,
  htmlToMarkdown,
  normalizeClipMarkdown,
} from '../src/domain/markdownClip'
import type { ReferenceSnapshot } from '../src/shared/referencesApi'
import { getReference, saveReferenceSnapshot } from './references'

const DEFAULT_TIMEOUT_MS = 15_000
const MAX_REDIRECTS = 5
const MAX_RESPONSE_BYTES = 2_000_000
const MAX_MARKDOWN_CHARS = 200_000
const USER_AGENT = 'WorkingPlane/1.0 (Markdown Context Clipper)'

class ClipError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClipError'
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function isAllowedUrl(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (url.username.length > 0 || url.password.length > 0) return false
  const host = url.hostname.toLowerCase()
  // 防常见云元数据地址；自托管场景允许内网 / 本机地址（如本机文档服务）。
  if (host === '169.254.169.254' || host === 'metadata.google.internal') return false
  return true
}

async function fetchWithRedirects(
  startUrl: string,
  timeoutMs: number,
): Promise<{ response: Response; finalUrl: string }> {
  let current = startUrl
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    let parsed: URL
    try {
      parsed = new URL(current)
    } catch {
      throw new ClipError('链接地址格式不正确')
    }
    if (!isAllowedUrl(parsed)) {
      throw new ClipError('仅支持抓取 http / https 公开地址（不允许账号密码或云元数据地址）')
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response: Response
    try {
      response = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.1',
          'User-Agent': USER_AGENT,
        },
      })
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') {
        throw new ClipError(`抓取超时（${timeoutMs}ms）`)
      }
      throw new ClipError(`抓取失败：${cause instanceof Error ? cause.message : String(cause)}`)
    } finally {
      clearTimeout(timer)
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (location === null) {
        throw new ClipError(`网页返回重定向（${response.status}）但缺少 Location`)
      }
      current = new URL(location, parsed).toString()
      continue
    }
    if (!response.ok) {
      throw new ClipError(`网页返回 HTTP ${response.status}`)
    }
    return { response, finalUrl: parsed.toString() }
  }
  throw new ClipError(`重定向次数超过上限（${MAX_REDIRECTS}）`)
}

function parseCharset(contentType: string): string | null {
  const match = /charset\s*=\s*["']?([A-Za-z0-9._-]+)/i.exec(contentType)
  return match?.[1] ?? null
}

async function readLimitedBuffer(response: Response): Promise<Buffer> {
  if (response.body === null) {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength > MAX_RESPONSE_BYTES) {
      throw new ClipError(`网页内容过大（超过 ${MAX_RESPONSE_BYTES} 字节）`)
    }
    return buffer
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined)
        throw new ClipError(`网页内容过大（超过 ${MAX_RESPONSE_BYTES} 字节）`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))
}

function decodeBuffer(buffer: Buffer, charset: string | null): string {
  const encoding = charset !== null && charset.trim().length > 0 ? charset.trim() : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: false }).decode(buffer)
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buffer)
  }
}

/** 抓取参考资料网页并保存固定站内 Markdown 快照（失败写入 failed 状态）。 */
export async function clipReference(idInput: string) {
  const id = idInput.trim()
  const entry = await getReference(id)
  if (entry === null) throw new Error('参考资料不存在或已被删除')

  const timeoutRaw = process.env.WORKING_PLANE_CLIP_TIMEOUT_MS
  const parsedTimeout = timeoutRaw === undefined ? Number.NaN : Number.parseInt(timeoutRaw, 10)
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? Math.max(1_000, Math.min(120_000, parsedTimeout))
      : DEFAULT_TIMEOUT_MS
  const fetchedAt = new Date().toISOString()
  let finalUrl: string | null = null

  try {
    const { response, finalUrl: resolvedUrl } = await fetchWithRedirects(entry.url, timeoutMs)
    finalUrl = resolvedUrl
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    const isHtml =
      contentType.length === 0 ||
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml')
    const isText =
      isHtml ||
      contentType.includes('text/markdown') ||
      contentType.includes('text/plain') ||
      contentType.startsWith('text/')
    if (!isText) {
      throw new ClipError(`暂不支持抓取该内容类型：${contentType.split(';')[0] || '未知'}`)
    }
    const buffer = await readLimitedBuffer(response)
    if (buffer.byteLength > MAX_RESPONSE_BYTES) {
      throw new ClipError(`网页内容过大（超过 ${MAX_RESPONSE_BYTES} 字节）`)
    }
    const rawText = decodeBuffer(buffer, parseCharset(contentType))
    const title = isHtml
      ? (extractHtmlTitle(rawText) ?? entry.content)
      : entry.content
    const markdown = normalizeClipMarkdown(
      isHtml ? htmlToMarkdown(rawText, resolvedUrl) : rawText.trim(),
      MAX_MARKDOWN_CHARS,
    )
    if (markdown.length < 10) {
      throw new ClipError('未能从网页提取到可读正文')
    }
    const snapshot: ReferenceSnapshot = {
      status: 'ready',
      title,
      finalUrl: resolvedUrl,
      fetchedAt,
      bytes: Buffer.byteLength(markdown, 'utf8'),
      hash: sha256(markdown),
      error: null,
    }
    return await saveReferenceSnapshot(id, snapshot, markdown)
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    const snapshot: ReferenceSnapshot = {
      status: 'failed',
      title: null,
      finalUrl,
      fetchedAt,
      bytes: 0,
      hash: sha256(message),
      error: message,
    }
    return await saveReferenceSnapshot(id, snapshot, '')
  }
}
