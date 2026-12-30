/**
 * Markdown 内的轻量块级信息呈现（stats / cards / callout / progress）。
 *
 * 只使用语义主题令牌与已有 lucide-react 图标，不加载外部字体 / CSS / 图标 CDN；
 * 所有文本经由 `renderText` 交回 MarkdownView 渲染（保留行内语法与 @提及高亮）。
 */
import type { ReactNode } from 'react'
import {
  BookOpen,
  ChartLine,
  Check,
  CheckCircle,
  CircleAlert,
  Clock,
  Code,
  Flag,
  Heart,
  Info,
  Layers,
  Leaf,
  Lightbulb,
  Rocket,
  Shield,
  Star,
  Target,
  TriangleAlert,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import type { InfographicBlock } from '@/domain/markdownInfographic'

/** 卡片图标白名单：名称 → lucide 图标。未知名称不渲染图标，避免外部依赖。 */
const CARD_ICONS: Record<string, LucideIcon> = {
  alert: CircleAlert,
  book: BookOpen,
  'book-open': BookOpen,
  chart: ChartLine,
  'chart-line': ChartLine,
  check: Check,
  'check-circle': CheckCircle,
  clock: Clock,
  code: Code,
  flag: Flag,
  heart: Heart,
  info: Info,
  layers: Layers,
  leaf: Leaf,
  lightbulb: Lightbulb,
  rocket: Rocket,
  shield: Shield,
  star: Star,
  target: Target,
  users: Users,
  warning: TriangleAlert,
  zap: Zap,
}

/** 把百分比格式化为展示文本（整数不带小数，非整数保留一位）。 */
function formatPercent(percent: number): string {
  return Number.isInteger(percent) ? `${percent}%` : `${percent.toFixed(1)}%`
}

/** 渲染回调：由 MarkdownView 注入行内 Markdown / @提及高亮逻辑。 */
export type InfographicRenderText = (text: string, keyPrefix: string) => ReactNode[]

/** Infographic 块视图属性。 */
export interface InfographicBlockViewProps {
  block: InfographicBlock
  renderText: InfographicRenderText
}

/** 渲染一个 infographic 块；所有内容保持 React 元素输出，不注入 HTML。 */
export function InfographicBlockView({ block, renderText }: InfographicBlockViewProps) {
  switch (block.type) {
    case 'stats':
      return (
        <dl
          data-infographic="stats"
          className="grid grid-cols-[repeat(auto-fit,minmax(min(120px,100%),1fr))] gap-2"
        >
          {block.items.map((item, index) => (
            <div
              key={`stat-${index}`}
              className="flex min-w-0 flex-col items-center justify-center rounded-xl border border-border/60 bg-card px-3 py-2.5 text-center"
            >
              <dt className="order-2 mt-1 max-w-full break-words text-[11px] leading-4 text-muted-foreground">
                {renderText(item.label, `stat-label-${index}`)}
              </dt>
              <dd className="order-1 max-w-full break-words text-xl leading-tight font-semibold tracking-tight text-foreground tabular-nums">
                {renderText(item.value, `stat-value-${index}`)}
              </dd>
            </div>
          ))}
        </dl>
      )
    case 'cards':
      return (
        <ul
          data-infographic="cards"
          className="grid grid-cols-[repeat(auto-fit,minmax(min(160px,100%),1fr))] gap-2"
        >
          {block.items.map((item, index) => {
            const Icon = item.icon === null ? undefined : CARD_ICONS[item.icon]
            return (
              <li
                key={`card-${index}`}
                className="flex min-w-0 items-start gap-2.5 rounded-xl border border-border/60 bg-card p-3"
              >
                {Icon !== undefined ? (
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon size={15} aria-hidden="true" />
                  </span>
                ) : null}
                <div className="min-w-0">
                  <p className="break-words font-medium text-foreground">
                    {renderText(item.title, `card-title-${index}`)}
                  </p>
                  {item.body.length > 0 ? (
                    <p className="mt-0.5 break-words text-[11.5px] leading-4 text-muted-foreground">
                      {renderText(item.body, `card-body-${index}`)}
                    </p>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      )
    case 'callout':
      return (
        <div
          data-infographic="callout"
          className="rounded-xl border border-border/60 border-l-[3px] border-l-primary bg-muted/35 px-3 py-2.5"
        >
          {block.title !== null ? (
            <p className="mb-1 font-semibold text-foreground">
              {renderText(block.title, 'callout-title')}
            </p>
          ) : null}
          {block.body.length > 0 ? (
            <p className="whitespace-pre-wrap text-foreground/90">
              {renderText(block.body, 'callout-body')}
            </p>
          ) : null}
        </div>
      )
    case 'progress':
      return (
        <ul
          data-infographic="progress"
          className="flex flex-col gap-2 rounded-xl border border-border/60 bg-card px-3 py-2.5"
        >
          {block.items.map((item, index) => (
            <li key={`progress-${index}`} className="min-w-0">
              <div className="mb-1 flex items-center justify-between gap-2 text-[11.5px] leading-4">
                <span className="min-w-0 break-words font-medium text-foreground">
                  {renderText(item.label, `progress-label-${index}`)}
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {formatPercent(item.percent)}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={item.label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={item.percent}
                className="h-2 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${item.percent}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )
  }
}
