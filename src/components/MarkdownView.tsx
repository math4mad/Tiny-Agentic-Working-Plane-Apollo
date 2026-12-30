/**
 * 极简 Markdown 渲染器。
 *
 * 只覆盖协作记录常用的语法（标题、列表、引用、代码、粗斜体、链接），
 * 用 React 元素而不是 `dangerouslySetInnerHTML`，避免把用户输入当 HTML 执行。
 */
import { Fragment, useMemo, type ReactNode } from 'react'
import { splitMentionHighlights } from '../domain/mentionHighlight'
import { parseInfographicBlock, type InfographicBlock } from '../domain/markdownInfographic'
import { InfographicBlockView } from '@/components/markdown/InfographicBlocks'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

/** 解析后的块。 */
type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'quote'; lines: string[] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'code'; text: string }
  | { type: 'infographic'; block: InfographicBlock }
  | { type: 'hr' }

const BLOCK_START = /^(#{1,6}\s|```|>\s?|\s*[-*+]\s+|\s*\d+[.)]\s+|(---|\*\*\*|___)\s*$|\|)/

/** 拆分表格行。 */
function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

/** 判断一行是否为表格分隔行（`| --- | :---: |`）。 */
function isTableDivider(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)
}

/** 把 Markdown 切成块。 */
function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]
    if (line.trim().length === 0) {
      index += 1
      continue
    }

    if (line.startsWith('```')) {
      const info = line.slice(3).trim()
      const buffer: string[] = []
      index += 1
      while (index < lines.length && !lines[index].startsWith('```')) {
        buffer.push(lines[index])
        index += 1
      }
      index += 1
      // 已知 info string 的围栏块先尝试按 infographic 解析；格式错误或未知类型回退普通代码块。
      const infographic = info.length > 0 ? parseInfographicBlock(info, buffer) : null
      if (infographic !== null) {
        blocks.push({ type: 'infographic', block: infographic })
      } else {
        blocks.push({ type: 'code', text: buffer.join('\n') })
      }
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading !== null) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
      index += 1
      continue
    }

    if (/^(---|\*\*\*|___)\s*$/.test(line)) {
      blocks.push({ type: 'hr' })
      index += 1
      continue
    }

    if (/^>\s?/.test(line)) {
      const quote: string[] = []
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^>\s?/, ''))
        index += 1
      }
      blocks.push({ type: 'quote', lines: quote })
      continue
    }

    if (/^\s*\|/.test(line) && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
      const header = splitRow(line)
      index += 2
      const rows: string[][] = []
      while (index < lines.length && /^\s*\|/.test(lines[index])) {
        rows.push(splitRow(lines[index]))
        index += 1
      }
      blocks.push({ type: 'table', header, rows })
      continue
    }

    const ordered = /^\s*\d+[.)]\s+/.test(line)
    const bulleted = /^\s*[-*+]\s+/.test(line)
    if (ordered || bulleted) {
      const items: string[] = []
      const pattern = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*+]\s+/
      while (index < lines.length && pattern.test(lines[index])) {
        items.push(lines[index].replace(pattern, ''))
        index += 1
      }
      blocks.push({ type: 'list', ordered, items })
      continue
    }

    const paragraph: string[] = []
    while (
      index < lines.length &&
      lines[index].trim().length > 0 &&
      !(paragraph.length > 0 && BLOCK_START.test(lines[index]))
    ) {
      paragraph.push(lines[index])
      index += 1
    }
    blocks.push({ type: 'paragraph', text: paragraph.join('\n') })
  }

  return blocks
}

/** 行内语法：粗体、斜体、行内代码、图片、链接。 */
const INLINE = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\))/g

/** 把纯文本里的 @提及 高亮为品牌色。 */
function highlightMentionsInText(
  text: string,
  keyPrefix: string,
  mentions: readonly string[],
): ReactNode {
  const segments = splitMentionHighlights(text, mentions)
  if (segments.length === 1 && !segments[0].mention) return text
  return segments.map((segment, index) =>
    segment.mention ? (
      <span
        key={`${keyPrefix}-mention-${index}`}
        className="rounded bg-primary/10 px-0.5 font-medium text-primary"
      >
        {segment.text}
      </span>
    ) : (
      <Fragment key={`${keyPrefix}-text-${index}`}>{segment.text}</Fragment>
    ),
  )
}

/** 渲染一行里的行内元素；mentions 为需要高亮的 @名称（不含 @ 前缀）。 */
function renderInline(text: string, keyPrefix: string, mentions: readonly string[] = []): ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    const key = `${keyPrefix}-${index}`
    if (part === '') return null

    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={key}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={key} className="rounded bg-muted px-[var(--md-inline-code-px)] py-[var(--md-inline-code-py)] font-mono text-[length:var(--md-inline-code-size)]">
          {part.slice(1, -1)}
        </code>
      )
    }
    const image = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(part)
    if (image !== null) {
      return (
        <img
          key={key}
          src={image[2]}
          alt={image[1]}
          loading="lazy"
          className="my-1 max-h-72 max-w-full rounded-lg border border-border/60 bg-muted/30 object-contain"
        />
      )
    }
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part)
    if (link !== null) {
      // workingplane:// 任务 URI 由应用内路由处理不了时保持原样链接文本；
      // 普通 URL 与 /attachments/... 在新标签页打开（同源 Cookie 鉴权）。
      return (
        <a
          key={key}
          href={link[2]}
          target="_blank"
          rel="noreferrer"
          className="text-primary underline-offset-2 hover:underline"
        >
          {link[1]}
        </a>
      )
    }
    return <Fragment key={key}>{highlightMentionsInText(part, key, mentions)}</Fragment>
  })
}

/** Markdown 渲染属性。 */
export interface MarkdownViewProps {
  markdown: string
  className?: string
  /** 需要高亮的 @名称列表（不含 @ 前缀，例如 username / Agent name）。 */
  highlightMentions?: readonly string[]
}

/** 渲染 Markdown；空内容显示占位提示。 */
export function MarkdownView({
  markdown,
  className,
  highlightMentions = [],
}: MarkdownViewProps) {
  const { t } = useT()
  const blocks = useMemo(() => parseBlocks(markdown), [markdown])

  if (blocks.length === 0) {
    return (
      <p className={cn('text-[12px] text-muted-foreground/70', className)}>{t('暂无内容')}</p>
    )
  }

  return (
    <div
      className={cn(
        'flex flex-col gap-[var(--md-block-gap)] text-[length:var(--md-body-size)] leading-[var(--md-body-leading)] text-foreground/90',
        className,
      )}
    >
      {blocks.map((block, index) => {
        const key = `block-${index}`
        switch (block.type) {
          case 'heading': {
            const tag =
              block.level <= 1
                ? 'h1'
                : block.level === 2
                  ? 'h2'
                  : block.level === 3
                    ? 'h3'
                    : block.level === 4
                      ? 'h4'
                      : block.level === 5
                        ? 'h5'
                        : 'h6'
            const size =
              block.level <= 1
                ? 'text-[length:var(--md-h1-size)] leading-[var(--md-h1-leading)]'
                : block.level === 2
                  ? 'text-[length:var(--md-h2-size)] leading-[var(--md-h2-leading)]'
                  : block.level === 3
                    ? 'text-[length:var(--md-h3-size)] leading-[var(--md-h3-leading)]'
                    : 'text-[length:var(--md-h4-size)] leading-[var(--md-h4-leading)]'
            const Heading = tag
            return (
              <Heading
                key={key}
                className={cn('mt-[var(--md-heading-top-gap)] font-semibold first:mt-0', size)}
              >
                {renderInline(block.text, key, highlightMentions)}
              </Heading>
            )
          }
          case 'paragraph':
            return (
              <p key={key} className="whitespace-pre-wrap">
                {renderInline(block.text, key, highlightMentions)}
              </p>
            )
          case 'quote':
            return (
              <blockquote
                key={key}
                className="flex flex-col gap-1 border-l-2 border-border pl-[var(--md-quote-padding)] text-muted-foreground [border-left-width:var(--md-quote-border)]"
              >
                {block.lines.map((line, lineIndex) => (
                  <p key={`${key}-${lineIndex}`}>{renderInline(line, `${key}-${lineIndex}`, highlightMentions)}</p>
                ))}
              </blockquote>
            )
          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul'
            return (
              <ListTag
                key={key}
                className={cn(
                  'flex flex-col gap-[var(--md-list-gap)] pl-[var(--md-list-padding)]',
                  block.ordered ? 'list-decimal' : 'list-disc',
                )}
              >
                {block.items.map((item, itemIndex) => (
                  <li key={`${key}-${itemIndex}`}>{renderInline(item, `${key}-${itemIndex}`, highlightMentions)}</li>
                ))}
              </ListTag>
            )
          }
          case 'table':
            return (
              <div key={key} className="overflow-x-auto">
                <table className="w-full border-collapse text-[length:var(--md-table-size)]">
                  <thead>
                    <tr>
                      {block.header.map((cell, cellIndex) => (
                        <th
                          key={`${key}-h-${cellIndex}`}
                          className="border-b border-border/80 px-[var(--md-table-cell-px)] py-[var(--md-table-cell-py)] text-left font-medium text-muted-foreground"
                        >
                          {renderInline(cell, `${key}-h-${cellIndex}`, highlightMentions)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={`${key}-r-${rowIndex}`} className="border-b border-border/50 last:border-0">
                        {row.map((cell, cellIndex) => (
                          <td
                            key={`${key}-r-${rowIndex}-${cellIndex}`}
                            className="px-[var(--md-table-cell-px)] py-[var(--md-table-cell-py)] align-top"
                          >
                            {renderInline(cell, `${key}-r-${rowIndex}-${cellIndex}`, highlightMentions)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          case 'code':
            return (
              <pre
                key={key}
                className="overflow-x-auto border px-[var(--md-code-px)] py-[var(--md-code-py)] font-mono text-[length:var(--md-code-size)] leading-[var(--md-code-leading)]"
                style={{
                  backgroundColor: 'var(--md-code-bg)',
                  borderColor: 'var(--md-code-border)',
                  borderRadius: 'var(--md-code-radius)',
                }}
              >
                {block.text}
              </pre>
            )
          case 'infographic':
            return (
              <InfographicBlockView
                key={key}
                block={block.block}
                renderText={(text, keyPrefix) => renderInline(text, keyPrefix, highlightMentions)}
              />
            )
          case 'hr':
            return <hr key={key} className="border-border/70" />
        }
      })}
    </div>
  )
}
