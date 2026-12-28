/**
 * 轻量 HTML → Markdown 拷贝工具（参考浏览器 Markdown Clipper / Copy as Markdown 的思路）：
 * - 去掉 script / style / nav / footer 等噪声，优先正文（article / main / body）；
 * - 转换标题、段落、列表、链接（相对地址按页面 URL 解析为绝对地址）、图片、代码、引用；
 * - 纯函数、无第三方依赖，服务端抓取网页后生成可固定保存的站内 Markdown 内容。
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  bull: '•',
  times: '×',
  divide: '÷',
  yen: '¥',
  euro: '€',
  pound: '£',
}

/** 解码常见 HTML 实体（命名 + 十进制 / 十六进制数字实体）。 */
export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    const named = NAMED_ENTITIES[entity.toLowerCase()]
    return named ?? match
  })
}

/** 提取 HTML 标题（`<title>` / `og:title`，解码实体并压平空白）。 */
export function extractHtmlTitle(html: string): string | null {
  const og =
    /<meta[^>]+property\s*=\s*["']og:title["'][^>]*content\s*=\s*["']([^"']+)["']/i.exec(html) ??
    /<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*property\s*=\s*["']og:title["']/i.exec(html)
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const raw = (titleTag?.[1] ?? og?.[1] ?? '').replace(/<[^>]*>/g, ' ')
  const title = decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim()
  return title.length > 0 ? title : null
}

/** 判断一个属性 / 链接是否可安全写入 Markdown。 */
function resolveUrl(raw: string | null, baseUrl: string): string | null {
  if (raw === null) return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  const lower = trimmed.toLowerCase()
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    return null
  }
  if (trimmed.startsWith('#')) {
    try {
      const base = new URL(baseUrl)
      base.hash = trimmed.slice(1)
      return base.toString()
    } catch {
      return trimmed
    }
  }
  try {
    const resolved = new URL(trimmed, baseUrl)
    if (!['http:', 'https:', 'mailto:', 'tel:'].includes(resolved.protocol)) return null
    return resolved.toString()
  } catch {
    return null
  }
}

/** 读取标签属性（忽略大小写，简单处理双引号 / 单引号 / 无引号）。 */
function readAttr(tag: string, name: string): string | null {
  const pattern = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`,
    'i',
  )
  const match = pattern.exec(tag)
  if (match === null) return null
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? '')
}

function visibleTextLength(html: string): number {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim().length
}

/** 从完整 HTML 中取正文区域（优先 article / main，回退 body；移除脚本样式等噪声）。 */
function extractMainHtml(html: string): string {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed|form)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(nav|footer|aside|header)\b[\s\S]*?<\/\1>/gi, ' ')
  const article = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(cleaned)
  if (article !== null && visibleTextLength(article[1]) >= 80) return article[1]
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(cleaned)
  if (main !== null && visibleTextLength(main[1]) >= 80) return main[1]
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(cleaned)
  if (body !== null) return body[1]
  return cleaned.replace(/<head\b[\s\S]*?<\/head>/i, ' ')
}

const TOKEN_PATTERN =
  /<!--[\s\S]*?-->|<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+(?:"[^"]*"|'[^']*'|[^'">])*)?\s*\/?>|[^<]+|</g

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'main',
  'header',
  'figure',
  'figcaption',
  'dl',
  'dt',
  'dd',
  'address',
  'details',
  'summary',
])

function normalizeMarkdownLines(input: string): string {
  const lines = input.replace(/\r\n?/g, '\n').split('\n')
  const result: string[] = []
  let inCode = false
  let blankRun = 0
  for (const rawLine of lines) {
    const fence = rawLine.trim().startsWith('```')
    if (fence) inCode = !inCode
    const line = inCode ? rawLine.replace(/\s+$/, '') : rawLine.replace(/\s+$/, '')
    if (!inCode && line.trim().length === 0) {
      blankRun += 1
      if (blankRun <= 1 && result.length > 0) result.push('')
      continue
    }
    blankRun = 0
    result.push(line)
  }
  while (result.length > 0 && result[result.length - 1].trim().length === 0) result.pop()
  while (result.length > 0 && result[0].trim().length === 0) result.shift()
  return result.join('\n').replace(/[ \t]+\n/g, '\n').trim()
}

/** 截断过长 Markdown（保留前 maxChars 字符并标注截断）。 */
export function normalizeClipMarkdown(markdown: string, maxChars = 200_000): string {
  const normalized = normalizeMarkdownLines(markdown)
  if (normalized.length <= maxChars) return normalized
  return `${normalized.slice(0, maxChars)}\n\n…（内容过长已截断，原文 ${normalized.length} 字符）`
}

/**
 * 把 HTML 正文转换为 Markdown（纯函数，不发起网络请求）。
 * 相对链接 / 图片地址按 `baseUrl` 解析为绝对地址；无有效正文时回退为纯文本。
 */
export function htmlToMarkdown(html: string, baseUrl: string): string {
  const main = extractMainHtml(html)
  let out = ''
  let preActive = false
  let preBuffer = ''
  let preLang = ''
  const linkStack: string[] = []
  const listStack: Array<{ ordered: boolean; index: number }> = []
  const append = (text: string): void => {
    out += text
  }
  const openBlock = (): void => {
    if (out.length > 0 && !out.endsWith('\n\n')) {
      append(out.endsWith('\n') ? '\n' : '\n\n')
    }
  }

  for (const match of main.matchAll(TOKEN_PATTERN)) {
    const token = match[0]
    if (token.length === 0) continue
    if (token.startsWith('<!--')) continue
    if (token.startsWith('<')) {
      if (token === '<') {
        if (preActive) preBuffer += '<'
        else append('<')
        continue
      }
      const isEnd = /^<\//.test(token)
      const tagMatch = /^<\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/.exec(token)
      if (tagMatch === null) continue
      const tag = tagMatch[1].toLowerCase()
      const selfClosing = /\/\s*>$/.test(token)
      if (preActive) {
        if (!isEnd && tag === 'code') {
          const cls = readAttr(token, 'class')
          const lang = cls === null ? null : /language-([a-zA-Z0-9_+-]+)/.exec(cls)?.[1]
          if (lang !== undefined && lang !== null) preLang = lang
          continue
        }
        if (isEnd && tag === 'pre') {
          const body = decodeHtmlEntities(preBuffer).replace(/\n+$/, '')
          openBlock()
          append(`\`\`\`${preLang}\n${body}\n\`\`\`\n\n`)
          preActive = false
          preBuffer = ''
          preLang = ''
          continue
        }
        if (!isEnd) {
          if (tag === 'br') preBuffer += '\n'
          continue
        }
        continue
      }
      if (!isEnd) {
        if (selfClosing) {
          if (tag === 'img') {
            const src = resolveUrl(readAttr(token, 'src'), baseUrl)
            const alt = (readAttr(token, 'alt') ?? '').replace(/\s+/g, ' ')
            if (src !== null) append(`![${alt}](${src})`)
          } else if (tag === 'br') {
            append('\n')
          } else if (tag === 'hr') {
            openBlock()
            append('---\n\n')
          }
          continue
        }
        switch (tag) {
          case 'a': {
            const href = resolveUrl(readAttr(token, 'href'), baseUrl)
            append('[')
            linkStack.push(href ?? '#')
            break
          }
          case 'img': {
            const src = resolveUrl(readAttr(token, 'src'), baseUrl)
            const alt = (readAttr(token, 'alt') ?? '').replace(/\s+/g, ' ')
            if (src !== null) append(`![${alt}](${src})`)
            break
          }
          case 'strong':
          case 'b':
            append('**')
            break
          case 'em':
          case 'i':
            append('*')
            break
          case 'del':
          case 's':
            append('~~')
            break
          case 'code':
            append('`')
            break
          case 'pre':
            preActive = true
            preBuffer = ''
            preLang = ''
            break
          case 'blockquote':
            openBlock()
            append('> ')
            break
          case 'h1':
          case 'h2':
          case 'h3':
          case 'h4':
          case 'h5':
          case 'h6': {
            const level = Number.parseInt(tag.slice(1), 10)
            openBlock()
            append(`${'#'.repeat(level)} `)
            break
          }
          case 'ul':
          case 'ol':
            listStack.push({ ordered: tag === 'ol', index: 0 })
            append('\n')
            break
          case 'li': {
            const parent = listStack[listStack.length - 1]
            const indent = '  '.repeat(Math.max(0, listStack.length - 1))
            let marker = '-'
            if (parent !== undefined && parent.ordered) {
              parent.index += 1
              marker = `${parent.index}.`
            }
            append(`\n${indent}${marker} `)
            break
          }
          case 'tr':
            append('\n')
            break
          case 'td':
          case 'th':
            append(' | ')
            break
          case 'br':
            append('\n')
            break
          default:
            if (BLOCK_TAGS.has(tag)) openBlock()
            break
        }
        continue
      }
      // 结束标签
      switch (tag) {
        case 'a': {
          const href = linkStack.pop()
          if (href === undefined) {
            append(']')
          } else if (href === '#') {
            // 去掉未匹配到的无效链接标记：替换尾部 `[` 为普通文本
            out = out.slice(0, -1)
          } else {
            append(`](${href})`)
          }
          break
        }
        case 'strong':
        case 'b':
          append('**')
          break
        case 'em':
        case 'i':
          append('*')
          break
        case 'del':
        case 's':
          append('~~')
          break
        case 'code':
          append('`')
          break
        case 'blockquote':
          append('\n\n')
          break
        case 'h1':
        case 'h2':
        case 'h3':
        case 'h4':
        case 'h5':
        case 'h6':
          append('\n\n')
          break
        case 'ul':
        case 'ol':
          listStack.pop()
          append('\n')
          break
        case 'li':
          append('\n')
          break
        case 'tr':
          append('\n')
          break
        default:
          if (BLOCK_TAGS.has(tag)) openBlock()
          break
      }
      continue
    }
    const text = decodeHtmlEntities(token)
    if (preActive) {
      preBuffer += text
      continue
    }
    const collapsed = text.replace(/\s+/g, ' ')
    if (collapsed.trim().length === 0) {
      if (out.length > 0 && !out.endsWith('\n') && !out.endsWith(' ')) append(' ')
      continue
    }
    append(collapsed)
  }

  let markdown = normalizeClipMarkdown(out)
  if (markdown.length === 0) {
    const fallback = decodeHtmlEntities(main.replace(/<[^>]*>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim()
    markdown = fallback
  }
  return markdown
}
