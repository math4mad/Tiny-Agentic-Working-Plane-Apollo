/**
 * 项目标题头部 / Overview 的 OpenCode Go 月度剩余用量 chips。
 * 展示格式：🔋{剩余百分比}%；低余量用颜色提示，hover 显示已用百分比与重置时间。
 */
import type { ProjectOpenCodeUsage } from '@/domain/opencodeUsage'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

export interface OpenCodeUsageChipProps {
  usage?: ProjectOpenCodeUsage | null
  /** 省略显示完整说明（用于 Overview）；默认仅紧凑显示 🔋NN%。 */
  detailed?: boolean
  className?: string
}

function formatDateTime(iso: string, locale: string): string | null {
  if (iso.length === 0) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export function OpenCodeUsageChip({ usage, detailed = false, className }: OpenCodeUsageChipProps) {
  const { locale, t } = useT()
  if (usage === undefined || usage === null) return null
  const remaining = usage.monthlyRemainingPercent
  const tone =
    remaining <= 10
      ? 'border-destructive/35 bg-destructive/10 text-destructive'
      : remaining <= 30
        ? 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
        : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  const resetsAt = formatDateTime(usage.monthlyResetsAt, locale)
  const updatedAt = formatDateTime(usage.updatedAt, locale)
  const tooltipParts = [
    t('OpenCode Go 月度剩余 {{percent}}%（已用 {{used}}%）', {
      percent: remaining,
      used: usage.monthlyUsedPercent,
    }),
    usage.monthlyStatus !== 'ok' ? t('状态：{{status}}', { status: usage.monthlyStatus }) : null,
    resetsAt !== null ? t('重置时间：{{time}}', { time: resetsAt }) : null,
    updatedAt !== null ? t('最近同步：{{time}}', { time: updatedAt }) : null,
  ].filter((part): part is string => part !== null)
  const tooltip = tooltipParts.join(' · ')
  return (
    <span
      title={tooltip}
      aria-label={tooltip}
      className={cn(
        'inline-flex shrink-0 items-center rounded-md border font-medium tabular-nums',
        detailed ? 'h-6 gap-1 px-2 text-[11.5px]' : 'h-5 gap-0.5 px-1.5 text-[11px]',
        tone,
        className,
      )}
    >
      <span aria-hidden="true">🔋</span>
      {detailed && <span className="text-foreground/80">OpenCode Go</span>}
      <span>{remaining}%</span>
      {detailed && resetsAt !== null && (
        <span className="font-normal text-muted-foreground">{t('重置 {{time}}', { time: resetsAt })}</span>
      )}
    </span>
  )
}
