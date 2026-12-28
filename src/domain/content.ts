/**
 * 站内固定内容（`/content`）链接与 Markdown 上下文辅助（客户端 / 服务端共用纯函数）。
 *
 * 目标：
 * - 站内固定内容：每个实体在 `/content/<kind>/<id>` 提供稳定的 Markdown 内容；
 * - 动态链接：链接的站点 origin 由调用方按当前服务器地址（请求 Host / 页面 origin）动态拼接，
 *   不写死端口或域名（本地 4000 / 8000 / Tailscale 域名均可）。
 */

export const CONTENT_KINDS = [
  'task',
  'proposal',
  'research',
  'document',
  'stage',
  'reference',
] as const
export type ContentKind = (typeof CONTENT_KINDS)[number]

export const CONTENT_KIND_LABELS: Record<ContentKind, string> = {
  task: '任务卡',
  proposal: '提案',
  research: 'Research 报告',
  document: '文档',
  stage: '阶段总结',
  reference: '参考资料',
}

export function isContentKind(value: unknown): value is ContentKind {
  return typeof value === 'string' && (CONTENT_KINDS as readonly string[]).includes(value)
}

/** 站内固定内容相对路径：`/content/<kind>/<id>`（不包含主机与端口）。 */
export function contentPath(kind: ContentKind, id: string): string {
  return `/content/${kind}/${encodeURIComponent(id)}`
}

/** 规范化 http(s) origin（去掉末尾斜杠与路径）；非法返回 null。 */
export function normalizeHttpOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  try {
    const url = new URL(trimmed.includes('://') ? trimmed : `http://${trimmed}`)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

/** 动态拼接完整内容 URL：origin 由调用方传入（如请求 Host 或 window.location.origin）。 */
export function contentAbsoluteUrl(
  origin: string | null | undefined,
  kind: ContentKind,
  id: string,
): string {
  const base = normalizeHttpOrigin(origin) ?? ''
  return `${base}${contentPath(kind, id)}`
}

/** 从请求派生 origin 所需的头信息（服务端与测试共用）。 */
export interface OriginHeaders {
  host?: string | string[] | undefined
  forwardedHost?: string | string[] | undefined
  forwardedProto?: string | string[] | undefined
  encrypted?: boolean
  fallbackPort?: number
}

function firstHeaderValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0]?.trim() ?? null
  if (typeof value === 'string') {
    const first = value.split(',')[0]?.trim() ?? ''
    return first.length > 0 ? first : null
  }
  return null
}

function sanitizeHost(value: string | null): string | null {
  if (value === null) return null
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 255) return null
  // 只允许主机名 / IPv4 / [IPv6] / 可选端口，防止头注入写入 Markdown 链接。
  if (!/^[A-Za-z0-9.:[\]-]+$/.test(trimmed)) return null
  return trimmed
}

/**
 * 根据当前请求动态解析服务器对外地址：
 * 优先 X-Forwarded-Proto / X-Forwarded-Host（反代 / Tailscale Serve），否则 Host + 连接协议。
 */
export function originFromHeaders(headers: OriginHeaders): string {
  const forwardedHost = sanitizeHost(firstHeaderValue(headers.forwardedHost))
  const directHost = sanitizeHost(firstHeaderValue(headers.host))
  const fallbackHost =
    headers.fallbackPort !== undefined ? `127.0.0.1:${headers.fallbackPort}` : '127.0.0.1:4000'
  const host = forwardedHost ?? directHost ?? fallbackHost
  const protoHeader = firstHeaderValue(headers.forwardedProto)?.toLowerCase() ?? ''
  const proto = protoHeader === 'https' || protoHeader === 'http'
    ? protoHeader
    : headers.encrypted === true
      ? 'https'
      : 'http'
  const origin = normalizeHttpOrigin(`${proto}://${host}`)
  return origin ?? 'http://127.0.0.1:4000'
}

/**
 * 把 Markdown 中的 `workingplane://workspace/<ws>/<kind>/<id>...` 链接改写为
 * 基于当前 origin 的站内固定内容 URL：`<origin>/content/<kind>/<id>`。
 */
export function rewriteWorkingPlaneLinks(markdown: string, origin: string): string {
  const base = normalizeHttpOrigin(origin)
  if (base === null) return markdown
  return markdown.replace(
    /workingplane:\/\/workspace\/[^/\s)\]>]+\/(task|proposal|research|document|stage|reference)\/([^\s)\]>/#?]+)(?:\/(?:memo|submission|review)\/[^\s)\]>#]*)?/g,
    (_match, kind: string, id: string) => `${base}/content/${kind}/${id}`,
  )
}
