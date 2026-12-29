/**
 * 任务列表：按视图展示任务，并统一处理完成状态写回。
 */
import { useState, type ReactNode } from 'react'
import { CardStack } from '@/components/CardStack'
import { ScrollArea } from '@/components/ui/scroll-area'
import { TaskRow } from '@/components/TaskRow'
import { useT } from '@/i18n'
import { groupIntoStacks, type CardStack as CardStackData } from '@/domain/cardStack'
import { formatDueDate } from '@/domain/date'
import type { Task } from '@/domain/task'
import { groupTasksByDueDate, VIEW_META, type ViewId } from '@/domain/views'
import { groupTasksForView, type SavedViewGroupBy } from '@/domain/savedView'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { useAppDispatch } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'

/** 任务列表属性。 */
export interface TaskListProps {
  view: ViewId
  tasks: Task[]
  selectedTaskId?: string
  onSelect: (id: string) => void
  /** 以某任务为父卡添加关联子卡。 */
  onAddChild?: (task: Task) => void
  /** 受控的卡片堆展开集合（按顶层父卡 id）；不传时组件内部维护。 */
  expandedStackIds?: ReadonlySet<string>
  onToggleStack?: (rootId: string, next: boolean) => void
  /** 自定义分组维度（来自保存视图 / URL）；未传时保持原有视图分组。 */
  groupBy?: SavedViewGroupBy
}

/** 主视图的任务列表；「计划」视图按到期日分组展示。 */
export function TaskList({
  view,
  tasks,
  selectedTaskId,
  onSelect,
  onAddChild,
  expandedStackIds,
  onToggleStack,
  groupBy,
}: TaskListProps) {
  const { lang, t, tText } = useT()
  const dispatch = useAppDispatch()
  const [internalExpandedStacks, setInternalExpandedStacks] = useState<Set<string>>(
    () => new Set(),
  )
  const expandedStacks = expandedStackIds ?? internalExpandedStacks

  const toggle = (task: Task, completed: boolean): void => {
    dispatch(
      todoActions.updateRequested({
        id: task.id,
        patch: { status: completed ? 'completed' : 'open' },
      }),
    )
  }

  const toggleStack = (rootId: string, next: boolean): void => {
    if (onToggleStack !== undefined) {
      onToggleStack(rootId, next)
      return
    }
    setInternalExpandedStacks((current) => {
      const set = new Set(current)
      if (next) set.add(rootId)
      else set.delete(rootId)
      return set
    })
  }

  const renderRow = (task: Task): ReactNode => (
    <TaskRow
      key={task.id}
      task={task}
      selected={task.id === selectedTaskId}
      onSelect={onSelect}
      onToggle={toggle}
      onAddChild={onAddChild}
    />
  )

  const renderStack = (stack: CardStackData<Task>): ReactNode => (
    <CardStack
      key={`view-stack:${stack.root.id}`}
      stackId={`view:${stack.root.id}`}
      count={1 + stack.children.length}
      expanded={expandedStacks.has(stack.root.id)}
      onToggle={(next) => toggleStack(stack.root.id, next)}
      front={renderRow(stack.root)}
      frontClassName="rounded-xl border border-border/70 bg-card shadow-xs"
    >
      {stack.children.map(renderRow)}
    </CardStack>
  )

  if (tasks.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1.5 pb-16 text-center">
        <p className="text-[13px] text-muted-foreground">{tText(VIEW_META[view].description)}</p>
        <p className="text-[12px] text-muted-foreground/60">{t('这里还没有任务')}</p>
      </div>
    )
  }

  const groupHeading = (key: string): string => {
    if (groupBy === 'status') return tText(STATUS_META[key as keyof typeof STATUS_META]?.label ?? key)
    if (groupBy === 'priority') return tText(PRIORITY_META[key as keyof typeof PRIORITY_META]?.label ?? key)
    if (groupBy === 'bucket') return tText(VIEW_META[key as ViewId]?.label ?? key)
    if (groupBy === 'assignee') return key === 'unassigned' ? tText('未分配') : key
    if (groupBy === 'project') return key === 'none' ? tText('无项目') : key
    if (groupBy === 'proposal') return key === 'none' ? tText('无提案') : key
    if (groupBy === 'milestone') return key === 'none' ? tText('无里程碑') : key
    if (groupBy === 'cycle') return key === 'none' ? tText('无周期') : key
    if (groupBy === 'module') return key === 'none' ? tText('无模块') : key
    if (groupBy === 'auto') {
      const autoLabels: Record<string, string> = {
        recently_assigned: '最近分配',
        overdue: '已逾期',
        today: '今天',
        this_week: '本周',
        later: '以后',
        no_date: '无日期',
      }
      return tText(autoLabels[key] ?? key)
    }
    return key
  }
  const groups =
    view === 'upcoming'
      ? groupTasksByDueDate(tasks).map((group) => ({ date: group.date, key: group.date ?? 'all', tasks: group.tasks }))
      : groupBy !== undefined
        ? groupTasksForView(tasks, groupBy).map((group) => ({
            date: null as string | null,
            key: group.key,
            tasks: group.tasks,
          }))
        : [{ date: null as string | null, key: 'all', tasks }]

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-4 py-1">
        {groups.map((group) => (
          <section key={group.key}>
            {view === 'upcoming' && group.date !== null && (
              <h2 className="px-3 pb-1 text-[11px] font-medium tracking-[0.04em] text-muted-foreground/80">
                {formatDueDate(group.date, new Date(), lang)}
              </h2>
            )}
            {view !== 'upcoming' && groupBy !== undefined && groupBy !== 'none' && (
              <h2 className="flex items-center gap-1.5 px-3 pb-1 text-[11px] font-medium tracking-[0.04em] text-muted-foreground/80">
                {groupHeading(group.key)}
                <span className="tabular-nums opacity-70">{group.tasks.length}</span>
              </h2>
            )}
            <div className="flex flex-col">
              {groupIntoStacks(group.tasks).map(renderStack)}
            </div>
          </section>
        ))}
      </div>
    </ScrollArea>
  )
}
