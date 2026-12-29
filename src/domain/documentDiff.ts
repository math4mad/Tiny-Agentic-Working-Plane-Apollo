/**
 * Plane P2-1：文档行级 diff 与 Markdown/HTML 导出领域纯函数。
 *
 * - 行级 LCS diff，限制最大行数（默认 3000 行）避免超大文档阻塞；
 * - HTML 导出采用白名单简单 Markdown 渲染（转义所有原始 HTML/脚本），不依赖浏览器或 headless Chromium。
 */
export const DOCUMENT_DIFF_MAX_LINES = 3000
export const DOCUMENT_EXPORT_MAX_CHARS = 500_000

export type DocumentDiffLineType = 'equal' | 'added' | 'removed'

export interface DocumentDiffLine {
  type: DocumentDiffLineType
  oldLine: number | null
  newLine: number | null
  text: string
}

export interface DocumentDiffResult {
  lines: DocumentDiffLine[]
  additions: number
  deletions: number
  unchanged: number
}

/** 行级 LCS diff（经典 DP；文档通常较小，限制行数避免内存爆炸）。 */
export function diffDocumentBodies(
  fromBody: string,
  toBody: string,
  options: { maxLines?: number } = {},
): DocumentDiffResult {
  if (
    fromBody.length > DOCUMENT_EXPORT_MAX_CHARS ||
    toBody.length > DOCUMENT_EXPORT_MAX_CHARS
  ) {
    throw new Error(`文档过大，无法生成 diff（单版本上限 ${DOCUMENT_EXPORT_MAX_CHARS} 字符）`)
  }
  const maxLines = options.maxLines ?? DOCUMENT_DIFF_MAX_LINES
  const a = fromBody.replace(/\r\n/g, '\n').split('\n')
  const b = toBody.replace(/\r\n/g, '\n').split('\n')
  if (a.length > maxLines || b.length > maxLines) {
    throw new Error(`文档过大，无法生成 diff（单版本上限 ${maxLines} 行）`)
  }
  const n = a.length
  const m = b.length
  // DP 行数超过 2000 时转为前缀/后缀剪枝 + 中间整段替换，仍保持结果可读且避免 O(n*m) 内存。
  if (n * m > 4_000_000) {
    return diffByPrefixSuffix(a, b)
  }
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const lines: DocumentDiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ type: 'equal', oldLine: i + 1, newLine: j + 1, text: a[i] })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'removed', oldLine: i + 1, newLine: null, text: a[i] })
      i += 1
    } else {
      lines.push({ type: 'added', oldLine: null, newLine: j + 1, text: b[j] })
      j += 1
    }
  }
  while (i < n) {
    lines.push({ type: 'removed', oldLine: i + 1, newLine: null, text: a[i] })
    i += 1
  }
  while (j < m) {
    lines.push({ type: 'added', oldLine: null, newLine: j + 1, text: b[j] })
    j += 1
  }
  return summarize(lines)
}

function diffByPrefixSuffix(a: string[], b: string[]): DocumentDiffResult {
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1
  let suffixA = a.length - 1
  let suffixB = b.length - 1
  while (suffixA >= prefix && suffixB >= prefix && a[suffixA] === b[suffixB]) {
    suffixA -= 1
    suffixB -= 1
  }
  const lines: DocumentDiffLine[] = []
  for (let i = 0; i < prefix; i += 1) {
    lines.push({ type: 'equal', oldLine: i + 1, newLine: i + 1, text: a[i] })
  }
  for (let i = prefix; i <= suffixA; i += 1) {
    lines.push({ type: 'removed', oldLine: i + 1, newLine: null, text: a[i] })
  }
  for (let j = prefix; j <= suffixB; j += 1) {
    lines.push({ type: 'added', oldLine: null, newLine: j + 1, text: b[j] })
  }
  for (let i = suffixA + 1; i < a.length; i += 1) {
    lines.push({
      type: 'equal',
      oldLine: i + 1,
      newLine: i + (b.length - a.length) + 1,
      text: a[i],
    })
  }
  return summarize(lines)
}

function summarize(lines: DocumentDiffLine[]): DocumentDiffResult {
  let additions = 0
  let deletions = 0
  let unchanged = 0
  for (const line of lines) {
    if (line.type === 'added') additions += 1
    else if (line.type === 'removed') deletions += 1
    else unchanged += 1
  }
  return { lines, additions, deletions, unchanged }
}

export function formatUnifiedDiff(
  diff: DocumentDiffResult,
  fromLabel: string,
  toLabel: string,
): string {
  const lines = [`--- ${fromLabel}`, `+++ ${toLabel}`]
  for (const line of diff.lines) {
    const prefix = line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '
    lines.push(`${prefix}${line.text}`)
  }
  return `${lines.join('\n')}\n`
}

export function escapeDocumentHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderInlineSafe(text: string): string {
  const escaped = escapeDocumentHtml(text)
  // 仅处理 **粗体**、`行内代码` 与 [文字](http/https 链接)，不输出原始 HTML。
  const rendered = escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" rel="noopener noreferrer nofollow">$1</a>',
    )
  return rendered
}

/** 将 Markdown 文档导出为安全 HTML（转义原文，不执行脚本；单文件可离线打开）。 */
export function renderDocumentExportHtml(input: {
  title: string
  body: string
  version: number
  updatedAt: string
  exportedAt?: string
}): string {
  if (input.body.length > DOCUMENT_EXPORT_MAX_CHARS) {
    throw new Error(`文档过大，无法导出（上限 ${DOCUMENT_EXPORT_MAX_CHARS} 字符）`)
  }
  const source = input.body.replace(/\r\n/g, '\n')
  const lines = source.split('\n')
  const html: string[] = []
  let inCode = false
  let codeLines: string[] = []
  let listType: 'ul' | 'ol' | null = null
  const closeList = (): void => {
    if (listType !== null) {
      html.push(`</${listType}>`)
      listType = null
    }
  }
  for (const line of lines) {
    if (line.startsWith('```')) {
      if (inCode) {
        html.push(`<pre><code>${escapeDocumentHtml(codeLines.join('\n'))}</code></pre>`)
        codeLines = []
        inCode = false
      } else {
        closeList()
        inCode = true
      }
      continue
    }
    if (inCode) {
      codeLines.push(line)
      continue
    }
    const trimmed = line.trim()
    if (trimmed.length === 0) {
      closeList()
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading !== null) {
      closeList()
      const level = heading[1].length
      html.push(`<h${level}>${renderInlineSafe(heading[2])}</h${level}>`)
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeList()
      html.push('<hr>')
      continue
    }
    if (/^[-*+]\s+/.test(trimmed)) {
      if (listType !== 'ul') {
        closeList()
        html.push('<ul>')
        listType = 'ul'
      }
      html.push(`<li>${renderInlineSafe(trimmed.replace(/^[-*+]\s+/, ''))}</li>`)
      continue
    }
    if (/^\d+[.)]\s+/.test(trimmed)) {
      if (listType !== 'ol') {
        closeList()
        html.push('<ol>')
        listType = 'ol'
      }
      html.push(`<li>${renderInlineSafe(trimmed.replace(/^\d+[.)]\s+/, ''))}</li>`)
      continue
    }
    closeList()
    html.push(`<p>${renderInlineSafe(trimmed)}</p>`)
  }
  if (inCode) {
    html.push(`<pre><code>${escapeDocumentHtml(codeLines.join('\n'))}</code></pre>`)
  }
  closeList()
  const exportedAt = input.exportedAt ?? new Date().toISOString()
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeDocumentHtml(input.title)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;max-width:820px;margin:40px auto;padding:0 20px;line-height:1.65;color:#111827}
pre{background:#f3f4f6;padding:12px;border-radius:8px;overflow:auto}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
blockquote{border-left:3px solid #d1d5db;margin:0;padding-left:12px;color:#4b5563}
hr{border:0;border-top:1px solid #e5e7eb;margin:24px 0}
.meta{color:#6b7280;font-size:12px;border-bottom:1px solid #e5e7eb;padding-bottom:12px;margin-bottom:24px}
</style>
</head>
<body>
<header class="meta">v${input.version} · 更新于 ${escapeDocumentHtml(input.updatedAt)} · 导出时间 ${escapeDocumentHtml(exportedAt)}</header>
<article>
<h1>${escapeDocumentHtml(input.title)}</h1>
${html.join('\n')}
</article>
</body>
</html>
`
}

export function renderDocumentExportMarkdown(input: {
  title: string
  body: string
  tags?: readonly string[]
  version: number
  updatedAt: string
}): string {
  if (input.body.length > DOCUMENT_EXPORT_MAX_CHARS) {
    throw new Error(`文档过大，无法导出（上限 ${DOCUMENT_EXPORT_MAX_CHARS} 字符）`)
  }
  const lines = [`# ${input.title}`, '']
  if (input.tags && input.tags.length > 0) lines.push(`> 标签：${input.tags.join('、')}`)
  lines.push(`> 版本：v${input.version} · 更新于 ${input.updatedAt}`, '', input.body.trimEnd(), '')
  return `${lines.join('\n')}\n`
}
