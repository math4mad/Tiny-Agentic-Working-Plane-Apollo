/**
 * 任务右键菜单：与 Tiny-Todo 的任务卡右键菜单对齐。
 * 列表任务行、项目列表与看板卡片共用同一套菜单项与动作。
 */
import type { ReactNode } from 'react'
import {
  Bot,
  CheckCircle2,
  Circle,
  Copy,
  FileText,
  Link2,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import type { Task } from '@/domain/task'
import { useT } from '@/i18n'
import { usePiAgentDispatch } from '@/hooks/usePiRuntimeDispatch'
import { useTaskMenuActions } from '@/hooks/useTaskMenuActions'

/** 任务右键菜单属性。 */
export interface TaskContextMenuProps {
  /** 当前右键菜单所属的任务。 */
  task: Task
  /** 被右键触发的区域（任务行或看板卡片）。 */
  children: ReactNode
}

/** 用右键菜单包裹任务内容；菜单顺序与 Tiny-Todo 的 TaskRowMenu 一致。 */
export function TaskContextMenu({ task, children }: TaskContextMenuProps) {
  const { t, tText } = useT()
  const actions = useTaskMenuActions(task)
  const piDispatch = usePiAgentDispatch()

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-60">
        <ContextMenuItem onSelect={actions.toggleComplete}>
          {actions.done ? <Circle /> : <CheckCircle2 />}
          {actions.done ? t('标记为未完成') : t('标记为完成')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={actions.togglePin}>
          {actions.pinned ? <PinOff /> : <Pin />}
          {actions.pinned ? t('取消置顶') : t('置顶')}
        </ContextMenuItem>
        {piDispatch.runtime !== null && (
          <ContextMenuItem
            disabled={piDispatch.busy || task.status === 'completed'}
            onSelect={() => {
              void piDispatch.start(task.id).then((result) => {
                if (!result.ok && result.error !== undefined) window.alert(result.error)
              })
            }}
          >
            <Bot />
            {tText('派任务给 pi Agent')}
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={actions.scheduleToday}>{t('安排到今天')}</ContextMenuItem>
        <ContextMenuItem onSelect={actions.scheduleTomorrow}>{t('安排到明天')}</ContextMenuItem>
        <ContextMenuItem onSelect={actions.scheduleSomeday}>{t('移到“某天”')}</ContextMenuItem>
        <ContextMenuItem onSelect={actions.schedulePending}>{t('移到 Pending 暂缓')}</ContextMenuItem>
        <ContextMenuItem onSelect={actions.clearSchedule}>{t('清除日期')}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={actions.copyMarkdownLink}>
          <Link2 />
          {t('复制为链接（标题+链接）')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={actions.copyUri}>
          <Copy />
          {t('复制链接')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={actions.copyContext}>
          <FileText />
          {t('复制上下文（Markdown）')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={actions.remove}>
          <Trash2 />
          {t('删除')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
