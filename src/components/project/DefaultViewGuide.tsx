/**
 * 首次进入项目的默认视图引导（Asana P0-7）：四选一 + 继续。
 */
import { useState } from 'react'
import { CalendarDays, List, ScrollText, SquareKanban, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ProjectDefaultViewId, ProjectSwitcherViewId } from '@/domain/projectTabs'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

const OPTIONS: Array<{ id: ProjectSwitcherViewId; label: string; hint: string; icon: LucideIcon }> = [
  { id: 'list', label: '列表', hint: '按状态筛选并快速添加任务', icon: List },
  { id: 'board', label: '看板', hint: '按状态拖拽任务卡片', icon: SquareKanban },
  { id: 'calendar', label: '日历', hint: '按月查看到期日', icon: CalendarDays },
  { id: 'timeline', label: '时间线', hint: '项目时间线视图', icon: ScrollText },
]

export function DefaultViewGuide({
  onConfirm,
  onSkip,
}: {
  onConfirm: (view: ProjectDefaultViewId) => void
  onSkip: () => void
}) {
  const { tText } = useT()
  const [selected, setSelected] = useState<ProjectSwitcherViewId>('list')
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onSkip()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={tText('选择默认视图')}
        className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-xl"
      >
        <h2 className="text-[16px] font-semibold">{tText('欢迎使用项目视图')}</h2>
        <p className="mt-1 text-[12px] text-muted-foreground">
          {tText('选择你进入该项目时默认看到的视图，之后可随时在顶部切换。')}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {OPTIONS.map((option) => {
            const Icon = option.icon
            const active = selected === option.id
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => setSelected(option.id)}
                className={cn(
                  'flex items-start gap-2 rounded-xl border p-3 text-left transition-colors',
                  active
                    ? 'border-primary/45 bg-primary/5'
                    : 'border-border/70 bg-background/40 hover:bg-accent/50',
                )}
              >
                <Icon className={cn('mt-0.5 size-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground')} />
                <span>
                  <span className="block text-[12.5px] font-medium">{tText(option.label)}</span>
                  <span className="mt-0.5 block text-[10.5px] text-muted-foreground">{tText(option.hint)}</span>
                </span>
              </button>
            )
          })}
        </div>
        <div className="mt-4 flex items-center justify-between">
          <button
            type="button"
            onClick={onSkip}
            className="text-[11.5px] text-muted-foreground hover:text-foreground"
          >
            {tText('暂不选择')}
          </button>
          <Button size="sm" onClick={() => onConfirm(selected)}>
            {tText('继续')}
          </Button>
        </div>
      </div>
    </div>
  )
}
