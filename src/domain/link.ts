/**
 * 上下文链接 / 引用 / 反链领域模型与纯函数。
 *
 * - 链接类型：source（来源）、derived（派生/产出）、relates（相关）、blocks（阻塞/依赖）、
 *   mentions（正文提及）、attached_to（附属于）；
 * - 正文提取只识别 workingplane:// 受控 URI，忽略 Markdown fenced code / inline code，
 *   不执行 HTML/脚本、不抓取 http(s) 外链；
 * - 链接索引由现有内容/字段完整派生，可重建。
 */
import {
  normalizeWorkingPlaneUri,
  parseWorkingPlaneUri,
  type EntityUriKind,
  type ParsedEntityUri,
} from './workingPlaneUri'

export const LINK_TYPES = [
  'source',
  'derived',
  'relates',
  'blocks',
  'mentions',
  'attached_to',
] as const

export type LinkType = (typeof LINK_TYPES)[number]

export type LinkOrigin = 'content' | 'field'

export interface EntityLink {
  fromUri: string
  fromType: EntityUriKind
  fromId: string
  toUri: string
  toType: EntityUriKind
  toId: string
  linkType: LinkType
  origin: LinkOrigin
  excerpt: string | null
}

export interface LinkIndex {
  version: 1
  generatedAt: string
  links: EntityLink[]
}

export interface ExtractedUri {
  uri: string
  excerpt: string
}

export function isLinkType(value: unknown): value is LinkType {
  return typeof value === 'string' && (LINK_TYPES as readonly string[]).includes(value)
}

function maskRange(chars: string[], start: number, end: number): void {
  for (let index = start; index < end; index += 1) {
    if (chars[index] !== '\n' && chars[index] !== '\r') chars[index] = ' '
  }
}

/** 将 Markdown 代码块 / 行内代码替换为空格（保持原索引不变，避免误提取示例代码中的 URI）。 */
export function maskMarkdownCode(text: string): string {
  const chars = text.split('')
  // fenced code blocks: ``` ... ``` 或 ~~~ ... ~~~（允许未闭合到文末）
  const fenceRegex = /(^|\n)[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g
  let match: RegExpExecArray | null
  while ((match = fenceRegex.exec(text)) !== null) {
    maskRange(chars, match.index, match.index + match[0].length)
  }
  const masked = chars.join('')
  // inline code: `...`（不跨行）
  const inlineRe = /`[^`\n]*`/g
  while ((match = inlineRe.exec(masked)) !== null) {
    maskRange(chars, match.index, match.index + match[0].length)
  }
  return chars.join('')
}

function makeExcerpt(text: string, index: number, length: number): string {
  const radius = 42
  const start = Math.max(0, index - radius)
  const end = Math.min(text.length, index + length + radius)
  const snippet = text.slice(start, end).replace(/\s+/g, ' ').trim()
  const prefix = start > 0 ? '…' : ''
  const suffix = end < text.length ? '…' : ''
  return `${prefix}${snippet}${suffix}`.slice(0, 180)
}

/**
 * 从 Markdown / 文本中提取 workingplane:// URI（去重、保序、带上下文 excerpt）。
 * 忽略 fenced code / inline code / http(s) 外链；尾随标点会被裁剪。
 */
export function extractWorkingPlaneUris(text: string): ExtractedUri[] {
  if (typeof text !== 'string' || text.trim().length === 0) return []
  const masked = maskMarkdownCode(text)
  // 仅 ASCII URI 字符（segment 由 encodeURIComponent 编码），避免把中文标点 / 说明文字吞进 URI。
  const uriRegex = /workingplane:\/\/[A-Za-z0-9\-._~:/@!$&*+,;=%?#]+/g
  const result: ExtractedUri[] = []
  const seen = new Set<string>()
  let match: RegExpExecArray | null
  while ((match = uriRegex.exec(masked)) !== null) {
    const trimmed = match[0].replace(/[.,;:!?，。；：！？、]+$/u, '')
    if (trimmed.length === 0) continue
    const normalized = normalizeWorkingPlaneUri(trimmed)
    if (normalized === null || seen.has(normalized)) continue
    seen.add(normalized)
    result.push({ uri: normalized, excerpt: makeExcerpt(text, match.index, trimmed.length) })
  }
  return result
}

/** 由规范化 URI 构造一条边；from/to 任一非法返回 null。 */
export function createEntityLink(input: {
  fromUri: string
  toUri: string
  linkType: LinkType
  origin?: LinkOrigin
  excerpt?: string | null
}): EntityLink | null {
  const from = normalizeWorkingPlaneUri(input.fromUri)
  const to = normalizeWorkingPlaneUri(input.toUri)
  if (from === null || to === null) return null
  const fromParsed = parseWorkingPlaneUri(from)
  const toParsed = parseWorkingPlaneUri(to)
  if (fromParsed === null || toParsed === null) return null
  if (fromParsed.workspaceId !== toParsed.workspaceId) return null
  if (from === to) return null
  return {
    fromUri: from,
    fromType: fromParsed.kind,
    fromId: fromParsed.id,
    toUri: to,
    toType: toParsed.kind,
    toId: toParsed.id,
    linkType: input.linkType,
    origin: input.origin ?? 'content',
    excerpt: input.excerpt ?? null,
  }
}

export function linkKey(link: Pick<EntityLink, 'fromUri' | 'toUri' | 'linkType' | 'origin'>): string {
  return `${link.fromUri}|${link.linkType}|${link.origin}|${link.toUri}`
}

export function dedupeAndSortLinks(links: readonly EntityLink[]): EntityLink[] {
  const byKey = new Map<string, EntityLink>()
  for (const link of links) {
    const key = linkKey(link)
    if (!byKey.has(key)) byKey.set(key, link)
  }
  return [...byKey.values()].sort(
    (a, b) =>
      a.fromUri.localeCompare(b.fromUri) ||
      a.linkType.localeCompare(b.linkType) ||
      a.origin.localeCompare(b.origin) ||
      a.toUri.localeCompare(b.toUri),
  )
}

export function filterLinksByType(links: readonly EntityLink[], linkType?: LinkType | null): EntityLink[] {
  if (linkType === undefined || linkType === null) return [...links]
  return links.filter((link) => link.linkType === linkType)
}

/** 判断实体 URI 类型（便于权限层识别 activity / task / research 等）。 */
export function entityKindOf(uri: string): EntityUriKind | null {
  return parseWorkingPlaneUri(uri)?.kind ?? null
}

/** 解析 URI 中的活动类型（非 activity 返回 null）。 */
export function activityKindOf(uri: string): string | null {
  const parsed = parseWorkingPlaneUri(uri)
  return parsed?.kind === 'activity' ? (parsed.activityKind ?? null) : null
}

/** 反链方向辅助：返回一条边相对目标 URI 的另一端 URI。 */
export function otherEndUri(link: EntityLink, uri: string): string {
  return link.fromUri === uri ? link.toUri : link.fromUri
}

export function isParsedEntity(value: unknown): value is ParsedEntityUri {
  return typeof value === 'object' && value !== null && 'kind' in value && 'id' in value && 'workspaceId' in value
}
