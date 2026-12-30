/**
 * Wallet 风格关联卡片堆（Wallet stack card）：
 *
 * - 折叠态：父卡片完整展示，后方子卡只露出顶部错位边缘（类似钱包里叠放的卡片），
 *   点击卡片任意位置展开整堆关联卡片；
 * - 展开态：父卡片 + 所有子卡片纵向排列，每张卡片保留各自的点击 / 勾选 / 操作能力，
 *   底部提供「收起」按钮还原为叠放样式；
 * - 展开 / 收起通过高度与透明度过渡动画平滑衔接；
 * - 只有一张卡片时直接渲染 `front`，不增加额外壳层。
 */
import { useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronUp, Layers } from 'lucide-react'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

/**
 * 露边配色规则（方案 B：颜色只表示层叠深度，无业务语义）：
 *
 * - 统一使用主色系（primary）的透明度阶梯，不使用多色/彩虹边，避免被误读为优先级、状态或分类；
 * - 紧邻主卡的第 2 层：主色 20%（边框 25%）；
 * - 第 3 层：主色 10%（边框 15%）；
 * - 第 4 层：主色 5%（边框 10%）；
 * - 最多露出 3 层，第 4 张子卡起不再露边，仅由「N 张卡」数量徽标体现；
 * - 每层向上偏移 4px、左右各缩进 3px，圆角由近到远逐层减小（10px → 8px → 6px）。
 * - 展开后的卡片列表顺序固定等于露边顺序。
 */
const PEEK_LAYER_TONES = [
  'border-primary/25 bg-primary/20',
  'border-primary/15 bg-primary/10',
  'border-primary/10 bg-primary/5',
] as const
const MAX_PEEK_LAYERS = PEEK_LAYER_TONES.length
const PEEK_STEP_PX = 4
const PEEK_INSET_PX = 3
const PEEK_BASE_RADIUS_PX = 10
/** 展开 / 收起过渡曲线（与项目页签切换一致）。 */
const STACK_EASE: [number, number, number, number] = [0.25, 0.1, 0.25, 1]
const STACK_DURATION = 0.24

/** 关联卡片堆属性。 */
export interface CardStackProps {
  /** 卡片堆稳定标识（展开状态与测试定位）。 */
  stackId: string
  /** 卡片总数（父卡 + 子卡，>= 1）。 */
  count: number
  /** 折叠态展示的父卡片内容（也是展开态的第一张）。 */
  front: ReactNode
  /** 其余子卡片内容（按展开顺序排列）。 */
  children?: ReactNode
  /** 受控展开状态；不传时组件内部维护。 */
  expanded?: boolean
  /** 非受控模式下的初始展开状态。 */
  defaultExpanded?: boolean
  /** 展开 / 收起切换回调（用于受控模式）。 */
  onToggle?: (expanded: boolean) => void
  className?: string
  /** 前卡外层附加类名（用于给无底色列表行补上不透明卡片表面，避免露边透出）。 */
  frontClassName?: string
  /** 折叠态徽标附加摘要（如组进度「1/3 完成」）；仅多卡堆显示。 */
  meta?: string
}

/** 关联卡片堆：点击折叠态卡片展开，点击「收起」还原。 */
export function CardStack({
  stackId,
  count,
  front,
  children,
  expanded: expandedProp,
  defaultExpanded = false,
  onToggle,
  className,
  frontClassName,
  meta,
}: CardStackProps) {
  const { t } = useT()
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded)
  const expanded = expandedProp ?? internalExpanded

  // 只有一张卡片时不渲染堆叠效果，直接展示卡片本身。
  if (count <= 1) {
    return <div className={className}>{front}</div>
  }

  const setExpanded = (next: boolean): void => {
    if (expandedProp === undefined) setInternalExpanded(next)
    onToggle?.(next)
  }

  const peekLayers = Math.min(count - 1, MAX_PEEK_LAYERS)
  const topOffset = peekLayers * PEEK_STEP_PX

  return (
    <motion.div
      data-card-stack={stackId}
      data-card-stack-expanded={expanded ? 'true' : 'false'}
      animate={{ paddingTop: expanded ? 0 : topOffset }}
      initial={false}
      transition={{ duration: STACK_DURATION, ease: STACK_EASE }}
      className={cn('relative flex flex-col', className)}
    >
      {/* 后方卡片露出的错位边缘：由近到远逐层收窄、上移；展开时淡出。 */}
      <AnimatePresence initial={false}>
        {!expanded &&
          Array.from({ length: peekLayers }, (_, index) => (
            <motion.div
              key={`peek:${index}`}
              aria-hidden="true"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: STACK_EASE }}
              style={{
                top: (peekLayers - 1 - index) * PEEK_STEP_PX,
                left: (index + 1) * PEEK_INSET_PX,
                right: (index + 1) * PEEK_INSET_PX,
                borderRadius: PEEK_BASE_RADIUS_PX - index * 2,
              }}
              className={cn(
                'pointer-events-none absolute h-10 border shadow-xs',
                PEEK_LAYER_TONES[index % PEEK_LAYER_TONES.length],
              )}
            />
          ))}
      </AnimatePresence>

      <div className={cn('relative z-10', frontClassName)}>{front}</div>

      {/* 子卡片：高度从 0 展开 / 收起到 0，带轻微位移与透明度过渡。 */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="stack-children"
            initial={{ height: 0, opacity: 0, y: -4 }}
            animate={{ height: 'auto', opacity: 1, y: 0 }}
            exit={{ height: 0, opacity: 0, y: -4 }}
            transition={{ duration: STACK_DURATION, ease: STACK_EASE }}
            className="relative z-0 overflow-hidden"
          >
            <div className="flex flex-col gap-2 pt-2">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 折叠态：覆盖整张前卡的透明按钮 + 卡片数徽标；展开时淡出。 */}
      <AnimatePresence initial={false}>
        {!expanded && (
          <motion.button
            key="stack-expand"
            type="button"
            aria-expanded={false}
            aria-label={t('展开 {{n}} 张关联卡片', { n: count })}
            title={t('展开 {{n}} 张关联卡片', { n: count })}
            onClick={() => setExpanded(true)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            style={{ top: topOffset }}
            className="absolute inset-x-0 bottom-0 z-20 cursor-pointer rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
          >
            <span className="pointer-events-none absolute top-1.5 right-1.5 inline-flex h-5 items-center gap-1 rounded-full border border-border/70 bg-background/95 px-1.5 text-[10px] font-medium text-muted-foreground shadow-xs">
              <Layers className="size-2.5" />
              {t('{{n}} 张卡', { n: count })}
              {meta !== undefined && meta.length > 0 && (
                <span className="text-foreground/75">· {meta}</span>
              )}
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* 展开态底部「收起」按钮；随展开高度一起出现 / 收起。 */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="stack-collapse"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18, ease: STACK_EASE }}
            className="flex justify-center overflow-hidden"
          >
            <button
              type="button"
              aria-expanded={true}
              aria-label={t('收起 {{n}} 张关联卡片', { n: count })}
              onClick={() => setExpanded(false)}
              className="mt-2 mb-0.5 inline-flex items-center gap-1 self-center rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:border-border hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              <ChevronUp className="size-3" />
              {t('收起 {{n}} 张关联卡片', { n: count })}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
