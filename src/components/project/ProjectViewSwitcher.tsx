/**
 * 通用 View Switcher（Asana P0-7）：同一项目在列表 / 看板 / 日历 / 时间线之间切换。
 * 复用现有 tab id 与 `?tab=` URL 兼容，不改变任务数据。
 */
import { CalendarDays, List, ScrollText, SquareKanban, type LucideIcon } from 'lucide-react'
import {
  PROJECT_SWITCHER_VIEWS,
  type ProjectSwitcherViewId,
  type ProjectTabId,
} from '@/domain/projectTabs'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

const VIEW_META: Record<ProjectSwitcherViewId, { label: string; icon: LucideIcon }> = {
  list: { label: '列表', icon: List },
  board: { label: '看板', icon: SquareKanban },
  calendar: { label: '日历', icon: CalendarDays },
  timeline: { label: '时间线', icon: ScrollText },
}

export function ProjectViewSwitcher({
  active,
  onSelect,
}: {
  active: ProjectTabId
  onSelect: (view: ProjectSwitcherViewId) => void
}) {
  const { tText } = useT()
  return (
    <div
      role="group"
      aria-label={tText('项目视图切换')}
      className="flex items-center gap-0.5 rounded-lg border border-border/70 bg-card/60 p-0.5"
    >
      {PROJECT_SWITCHER_VIEWS.map((view) => {
        const meta = VIEW_META[view]
        const Icon = meta.icon
        const isActive = active === view
        return (
          <button
            key={view}
            type="button"
            aria-pressed={isActive}
            title={tText(meta.label)}
            onClick={() => onSelect(view)}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[10.5px] transition-colors',
              isActive
                ? 'bg-primary/10 font-medium text-primary'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <Icon className="size-3" strokeWidth={2.1} />
            <span className="hidden xl:inline">{tText(meta.label)}</span>
          </button>
        )
      })}
    </div>
  )
}
