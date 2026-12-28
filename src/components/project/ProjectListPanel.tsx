/**
 * 项目列表页签：以 Tiny-Todo 的 List 视图为蓝本，
 * 顶部为「添加任务」入口（跳转到 Forms 表单页签），下方按状态过滤并复用任务行展示项目内任务。
 */
import { useMemo, useState } from 'react'
import { ListTodo, Plus } from 'lucide-react'
import { CardStack } from '@/components/CardStack'
import { TaskRow } from '@/components/TaskRow'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useT } from '@/i18n'
import { groupIntoStacks } from '@/domain/cardStack'
import { sortTasks, type Task, type TaskStatus } from '@/domain/task'
import { groupTasksForView, type TaskViewQueryState } from '@/domain/savedView'
import { VIEW_META, type ViewId } from '@/domain/views'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { cn } from '@/lib/utils'
import { useAppDispatch } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'

/** 状态过滤器：全部或看板三列之一。 */
type StatusFilter = 'all' | TaskStatus

/** 过滤项定义。 */
const FILTERS: ReadonlyArray<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'open', label: '待办' },
  { id: 'in_progress', label: '进行中' },
  { id: 'review', label: '待评审' },
  { id: 'completed', label: '已完成' },
]

/** 项目列表页签属性。 */
export interface ProjectListPanelProps {
  tasks: Task[]
  onOpen: (id: string) => void
  onSwitchBoard: () => void
  onOpenForms: () => void
  /** 以某任务为父卡添加关联子卡。 */
  onAddChildTask?: (task: Task) => void
  /** 受控的卡片堆展开集合（按顶层父卡 id）。 */
  expandedStackIds?: ReadonlySet<string>
  onToggleStack?: (rootId: string, next: boolean) => void
  /** 来自 Saved View / URL 的视图配置；传入时按分组/排序展示（不再二次排序）。 */
  viewState?: TaskViewQueryState
}

/** 项目内任务列表：添加任务入口 + 状态筛选 + 任务行。 */
export function ProjectListPanel({
  tasks,
  onOpen,
  onSwitchBoard,
  onOpenForms,
  onAddChildTask,
  expandedStackIds,
  onToggleStack,
  viewState,
}: ProjectListPanelProps) {
  const dispatch = useAppDispatch()
  const { t, tText } = useT()
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [internalExpandedStacks, setInternalExpandedStacks] = useState<Set<string>>(
    () => new Set(),
  )
  const expandedStacks = expandedStackIds ?? internalExpandedStacks

  const sorted = useMemo(() => (viewState !== undefined ? tasks : sortTasks(tasks)), [tasks, viewState])
  const visible = useMemo(
    () => (filter === 'all' ? sorted : sorted.filter((task) => task.status === filter)),
    [filter, sorted],
  )
  const sections = useMemo(() => {
    if (viewState === undefined) return [{ key: 'all', tasks: visible }]
    return groupTasksForView(visible, viewState.groupBy).map((group) => ({
      key: group.key,
      tasks: group.tasks,
    }))
  }, [viewState, visible])
  const groupLabel = (key: string): string => {
    if (viewState === undefined || viewState.groupBy === 'none') return ''
    if (viewState.groupBy === 'status') {
      return tText(STATUS_META[key as keyof typeof STATUS_META]?.label ?? key)
    }
    if (viewState.groupBy === 'priority') {
      return tText(PRIORITY_META[key as keyof typeof PRIORITY_META]?.label ?? key)
    }
    if (viewState.groupBy === 'bucket') {
      return tText(VIEW_META[key as ViewId]?.label ?? key)
    }
    if (viewState.groupBy === 'assignee') return key === 'unassigned' ? tText('未分配') : key
    if (viewState.groupBy === 'project') return key === 'none' ? tText('无项目') : key
    if (viewState.groupBy === 'proposal') return key === 'none' ? tText('无提案') : key
    if (viewState.groupBy === 'milestone') return key === 'none' ? tText('无里程碑') : key
    return key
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

  const renderRow = (task: Task) => (
    <TaskRow
      key={task.id}
      task={task}
      selected={false}
      onSelect={onOpen}
      onToggle={toggle}
      onAddChild={onAddChildTask}
    />
  )
  const counts = useMemo(() => {
    const result: Record<StatusFilter, number> = {
      all: tasks.length,
      open: 0,
      in_progress: 0,
      review: 0,
      completed: 0,
    }
    for (const task of tasks) result[task.status] += 1
    return result
  }, [tasks])

  const toggle = (task: Task, completed: boolean): void => {
    dispatch(
      todoActions.updateRequested({
        id: task.id,
        patch: { status: completed ? 'completed' : 'open' },
      }),
    )
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden px-7 pb-4">
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <div className="shrink-0 pt-4 pb-3">
          <button
            type="button"
            onClick={onOpenForms}
            className="flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border/80 bg-card/70 text-[12.5px] text-muted-foreground shadow-xs transition-colors hover:border-primary/50 hover:bg-accent/50 hover:text-foreground"
          >
            <Plus className="size-4" />
            {t('添加任务')}
            <span className="text-[11px] text-muted-foreground/70">
              · {t('从模板创建')}
            </span>
          </button>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {FILTERS.map((item) => {
              const active = filter === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11.5px] transition-colors',
                    active
                      ? 'border-primary/30 bg-primary/10 font-medium text-primary'
                      : 'border-border/70 bg-card/60 text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {tText(item.label)}
                  <span className="text-[10px] tabular-nums opacity-70">{counts[item.id]}</span>
                </button>
              )
            })}
            <span className="ml-auto text-[11px] text-muted-foreground/70 tabular-nums">
              {t('共 {{n}} 项', { n: visible.length })}
            </span>
          </div>
        </div>

        {tasks.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 pb-16 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-muted/70 text-muted-foreground">
              <ListTodo className="size-5" />
            </div>
            <p className="text-[14px] font-semibold">{t('这个项目还没有任务')}</p>
            <p className="text-[12px] text-muted-foreground">
              {t('在上方输入标题即可添加第一条待办。')}
            </p>
            <button
              type="button"
              onClick={onSwitchBoard}
              className="mt-1 inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <Plus className="size-3.5" />
              {t('去 Board 看板')}
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 pb-16 text-center">
            <p className="text-[13px] font-medium">{t('没有符合条件的任务')}</p>
            <p className="text-[11.5px] text-muted-foreground">
              {t('切换上方筛选查看其他状态。')}
            </p>
          </div>
        ) : (
          <ScrollArea className="min-h-0 flex-1">
            <div className="rounded-2xl border border-border/70 bg-card/80 p-1.5 shadow-xs">
              <div className="flex flex-col gap-3">
                {sections.map((section) => (
                  <section key={section.key}>
                    {viewState !== undefined && viewState.groupBy !== 'none' && (
                      <h2 className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-medium tracking-[0.04em] text-muted-foreground/80">
                        {groupLabel(section.key)}
                        <span className="tabular-nums opacity-70">{section.tasks.length}</span>
                      </h2>
                    )}
                    <div className="flex flex-col">
                      {groupIntoStacks(section.tasks).map((stack) => (
                        <CardStack
                          key={`list-stack:${section.key}:${stack.root.id}`}
                          stackId={`list:${stack.root.id}`}
                          count={1 + stack.children.length}
                          expanded={expandedStacks.has(stack.root.id)}
                          onToggle={(next) => toggleStack(stack.root.id, next)}
                          front={renderRow(stack.root)}
                          frontClassName="rounded-xl border border-border/70 bg-card shadow-xs"
                        >
                          {stack.children.map(renderRow)}
                        </CardStack>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          </ScrollArea>
        )}
      </div>
    </section>
  )
}
