/**
 * 轻量块级 infographic 语法解析（纯函数，无 DOM / React 依赖）。
 *
 * 供 `MarkdownView` 在围栏代码块上识别 info string：
 *
 * ```text
 * ```stats
 * 87% | 营收增长
 * ```
 * ```cards
 * lightbulb | 创新 | 用更少的技术表达更多信息
 * ```
 * ```callout
 * ## 结论
 * 只借鉴版式，不引入原库依赖。
 * ```
 * ```progress
 * 测试覆盖 | 80%
 * ```
 * ```
 *
 * 任何格式错误、空内容或未知类型都返回 `null`，由渲染器回退为普通代码块，
 * 保证内容不丢失、不报错。
 */

/** 统计卡条目。 */
export interface InfographicStat {
  value: string
  label: string
}

/** 信息卡条目。 */
export interface InfographicCard {
  /** 可选 lucide 图标名（小写 kebab-case，如 `chart-line`）。 */
  icon: string | null
  title: string
  body: string
}

/** 进度条条目。 */
export interface InfographicProgressItem {
  label: string
  /** 0–100，保留一位小数。 */
  percent: number
}

/** 解析后的 infographic 块。 */
export type InfographicBlock =
  | { type: 'stats'; items: InfographicStat[] }
  | { type: 'cards'; items: InfographicCard[] }
  | { type: 'callout'; title: string | null; body: string }
  | { type: 'progress'; items: InfographicProgressItem[] }

/** 支持的类型名（围栏 info string）。 */
export const INFOGRAPHIC_TYPES = ['stats', 'cards', 'callout', 'progress'] as const

/** 单个块允许的最大原始行数，避免超长内容破坏布局。 */
export const MAX_INFOGRAPHIC_LINES = 50

/** 列表类块允许的最大条目数。 */
export const MAX_INFOGRAPHIC_ITEMS = 12

/** 去掉行首尾空白，并把全角竖线规范为半角。 */
function splitFields(line: string): string[] {
  return line
    .replace(/｜/g, '|')
    .split('|')
    .map((field) => field.trim())
}

/** 保留非空行（行内首尾空白去掉）。 */
function meaningfulLines(lines: readonly string[]): string[] {
  return lines.map((line) => line.trim()).filter((line) => line.length > 0)
}

/** 解析 stats：每行 `值 | 说明`。 */
function parseStats(lines: readonly string[]): InfographicBlock | null {
  const rows = meaningfulLines(lines)
  if (rows.length === 0 || rows.length > MAX_INFOGRAPHIC_ITEMS) return null
  const items: InfographicStat[] = []
  for (const row of rows) {
    const fields = splitFields(row)
    if (fields.length !== 2) return null
    const [value, label] = fields
    if (value.length === 0 || label.length === 0) return null
    items.push({ value, label })
  }
  return { type: 'stats', items }
}

/** 解析 cards：每行 `标题 | 正文` 或 `图标 | 标题 | 正文`。 */
function parseCards(lines: readonly string[]): InfographicBlock | null {
  const rows = meaningfulLines(lines)
  if (rows.length === 0 || rows.length > MAX_INFOGRAPHIC_ITEMS) return null
  const items: InfographicCard[] = []
  for (const row of rows) {
    const fields = splitFields(row)
    if (fields.length !== 2 && fields.length !== 3) return null
    const hasIcon = fields.length === 3
    const icon = hasIcon ? fields[0].toLowerCase() : null
    const title = fields[hasIcon ? 1 : 0]
    const body = fields[hasIcon ? 2 : 1]
    if (title.length === 0) return null
    if (hasIcon && (icon === null || icon.length === 0)) return null
    items.push({ icon, title, body })
  }
  return { type: 'cards', items }
}

/** 解析 callout：可选首行 `# 标题`（1–6 级），其余为正文。 */
function parseCallout(lines: readonly string[]): InfographicBlock | null {
  if (lines.length > MAX_INFOGRAPHIC_LINES) return null
  const raw = [...lines]
  while (raw.length > 0 && raw[0].trim().length === 0) raw.shift()
  while (raw.length > 0 && raw[raw.length - 1].trim().length === 0) raw.pop()
  if (raw.length === 0) return null

  let title: string | null = null
  let bodyLines = raw
  const heading = /^#{1,6}\s+(.+)$/.exec(raw[0].trim())
  if (heading !== null) {
    title = heading[1].trim()
    bodyLines = raw.slice(1)
  }
  const body = bodyLines.join('\n').trim()
  if (title === null && body.length === 0) return null
  return { type: 'callout', title, body }
}

/** 解析 progress：每行 `标签 | 百分比`（可带 `%`，超出 0–100 夹取）。 */
function parseProgress(lines: readonly string[]): InfographicBlock | null {
  const rows = meaningfulLines(lines)
  if (rows.length === 0 || rows.length > MAX_INFOGRAPHIC_ITEMS) return null
  const items: InfographicProgressItem[] = []
  for (const row of rows) {
    const fields = splitFields(row)
    if (fields.length !== 2) return null
    const [label, rawPercent] = fields
    if (label.length === 0) return null
    const match = /^(-?\d+(?:\.\d+)?)\s*%?$/.exec(rawPercent)
    if (match === null) return null
    const parsed = Number.parseFloat(match[1])
    if (!Number.isFinite(parsed)) return null
    const clamped = Math.min(100, Math.max(0, parsed))
    items.push({ label, percent: Math.round(clamped * 10) / 10 })
  }
  return { type: 'progress', items }
}

/** 解析一个 fenced infographic 块；未知类型或格式错误返回 `null`。 */
export function parseInfographicBlock(info: string, lines: readonly string[]): InfographicBlock | null {
  if (lines.length > MAX_INFOGRAPHIC_LINES) return null
  const kind = info.trim().toLowerCase()
  switch (kind) {
    case 'stats':
      return parseStats(lines)
    case 'cards':
      return parseCards(lines)
    case 'callout':
      return parseCallout(lines)
    case 'progress':
      return parseProgress(lines)
    default:
      return null
  }
}
