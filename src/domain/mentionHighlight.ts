/**
 * 前端 @提及高亮切分纯函数（MarkdownView / 评论讨论区共用）。
 *
 * - 输入纯文本与需要高亮的名称列表（不含 @ 前缀），输出按命中与否切分的片段；
 * - 名称按长度降序匹配，避免短名抢先命中长名；后接字母 / 数字 / `_` / `-` 时不命中（避免 @alice2）；
 * - 不产生 HTML，由 React 渲染，避免 XSS。
 */
export interface MentionHighlightSegment {
  text: string
  mention: boolean
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function splitMentionHighlights(
  text: string,
  mentions: readonly string[],
): MentionHighlightSegment[] {
  if (typeof text !== 'string' || text.length === 0) return []
  const terms = mentions
    .map((mention) => mention.trim())
    .filter((mention) => mention.length > 0)
    .sort((a, b) => b.length - a.length)
  if (terms.length === 0 || !text.includes('@')) return [{ text, mention: false }]
  const pattern = new RegExp(
    `(@(?:${terms.map(escapeRegExp).join('|')}))(?![\\p{L}\\p{N}_-])`,
    'giu',
  )
  const parts = text.split(pattern)
  const segments: MentionHighlightSegment[] = []
  parts.forEach((part, index) => {
    if (part.length === 0) return
    segments.push({ text: part, mention: index % 2 === 1 })
  })
  return segments.length > 0 ? segments : [{ text, mention: false }]
}
