/**
 * 任务卡上显示的 Human 点击次数（只显示 humanClicks）。
 *
 * Human / Agent 的点击与阅读次数都在服务端记录，但卡片界面按需求只展示 Human 点击数；
 * 其余计数可通过 GraphQL `Task.engagement` 或 MCP 查询。
 */
import { MousePointerClick } from 'lucide-react'
import { useT } from '@/i18n'
import type { Task } from '@/domain/task'
import { cn } from '@/lib/utils'

/** 卡片角标：Human 点击次数（不展示 Agent / 阅读计数）。 */
export function TaskClickCount({ task, className }: { task: Task; className?: string }) {
  const { t } = useT()
  const count = task.engagement?.humanClicks ?? 0
  const label = t('Human 点击次数：{{n}}', { n: count })
  return (
    <span
      title={label}
      aria-label={label}
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 text-[10.5px] text-muted-foreground tabular-nums',
        className,
      )}
    >
      <MousePointerClick className="size-3 shrink-0" aria-hidden="true" />
      <span>{count}</span>
    </span>
  )
}
