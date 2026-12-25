/**
 * Calendar 页签：工作周（周一至周五）月历视图 + 右侧「未安排的工作」面板。
 *
 * - 有 dueDate 的任务显示在对应日期格中（含已完成任务），可完成勾选 / 点击打开详情 / 拖拽改期；
 * - 无到期日且未完成的任务显示在右侧未安排面板，可拖到日历日期上设置到期日；
 * - 把日历中的任务拖回未安排面板可清除到期日；
 * - 支持搜索日历任务、切换月份与回到今天，视觉效果参照 Jira 项目日历视图。
 */
import { useMemo, useState, type DragEvent } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Flag, GripVertical, Search, X } from 'lucide-react'
import { TaskContextMenu } from '@/components/TaskContextMenu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useT } from '@/i18n'
import { buildWorkweekGrid } from '@/domain/calendar'
import { fromIsoDate, todayIso, type IsoDate } from '@/domain/date'
import { isOverdue, sortTasks, type Task, type TaskPatch } from '@/domain/task'
import { PRIORITY_META } from '@/lib/taskMeta'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'
import { selectAllTasks } from '@/store/todoSelectors'

const WEEKDAY_LABELS_ZH = ['周一', '周二', '周三', '周四', '周五'] as const
const WEEKDAY_LABELS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const

/** Calendar 页签属性。 */
export interface CalendarPanelProps {
  projectId: string
  onOpen: (id: string) => void
}

/** 项目日历视图。 */
export function CalendarPanel({ projectId, onOpen }: CalendarPanelProps) {
  const { lang, locale, t } = useT()
  const dispatch = useAppDispatch()
  const tasks = useAppSelector(selectAllTasks)
  const today = todayIso()

  const [viewYear, setViewYear] = useState(() => new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth())
  const [search, setSearch] = useState('')
  const [unscheduledQuery, setUnscheduledQuery] = useState('')
  const [panelOpen, setPanelOpen] = useState(true)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverDate, setDragOverDate] = useState<IsoDate | null>(null)
  const [panelDragOver, setPanelDragOver] = useState(false)

  const projectTasks = useMemo(
    () => tasks.filter((task) => task.projectId === projectId),
    [projectId, tasks],
  )

  const weeks = useMemo(() => buildWorkweekGrid(viewYear, viewMonth), [viewYear, viewMonth])
  const visibleDates = useMemo(() => new Set(weeks.flat()), [weeks])
  const weekdayLabels = lang === 'zh' ? WEEKDAY_LABELS_ZH : WEEKDAY_LABELS_EN
  const monthLabel = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(
        new Date(viewYear, viewMonth, 1, 12),
      ),
    [locale, viewMonth, viewYear],
  )

  /** 搜索过滤后的按到期日分组任务（包含已完成任务）。 */
  const tasksByDate = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const map = new Map<IsoDate, Task[]>()
    for (const task of projectTasks) {
      if (task.dueDate === null || !visibleDates.has(task.dueDate)) continue
      if (
        keyword.length > 0 &&
        !task.title.toLowerCase().includes(keyword) &&
        !task.notes.toLowerCase().includes(keyword) &&
        !task.tags.some((tag) => tag.toLowerCase().includes(keyword))
      ) {
        continue
      }
      const list = map.get(task.dueDate)
      if (list) list.push(task)
      else map.set(task.dueDate, [task])
    }
    for (const [date, list] of map) map.set(date, sortTasks(list))
    return map
  }, [projectTasks, search, visibleDates])

  /** 未安排任务：无到期日且未完成（含 Pending 暂存任务）。 */
  const unscheduled = useMemo(
    () => sortTasks(projectTasks.filter((task) => task.dueDate === null && task.status !== 'completed')),
    [projectTasks],
  )
  const filteredUnscheduled = useMemo(() => {
    const keyword = unscheduledQuery.trim().toLowerCase()
    if (keyword.length === 0) return unscheduled
    return unscheduled.filter(
      (task) =>
        task.title.toLowerCase().includes(keyword) ||
        task.notes.toLowerCase().includes(keyword) ||
        task.tags.some((tag) => tag.toLowerCase().includes(keyword)),
    )
  }, [unscheduled, unscheduledQuery])

  const shiftMonth = (offset: number): void => {
    const next = new Date(viewYear, viewMonth + offset, 1, 12)
    setViewYear(next.getFullYear())
    setViewMonth(next.getMonth())
  }

  const goToday = (): void => {
    const now = new Date()
    setViewYear(now.getFullYear())
    setViewMonth(now.getMonth())
  }

  const updateTask = (id: string, patch: TaskPatch): void => {
    dispatch(todoActions.updateRequested({ id, patch }))
  }

  /** 把任务安排到某天：设置 dueDate；Pending 任务同时恢复为今日 / 收件箱归属。 */
  const scheduleTask = (task: Task, date: IsoDate): void => {
    const patch: TaskPatch = { dueDate: date }
    if (task.bucket === 'pending') patch.bucket = date === today ? 'today' : 'inbox'
    updateTask(task.id, patch)
  }

  /** 从日历移除到期日，回到未安排面板。 */
  const clearSchedule = (task: Task): void => {
    if (task.dueDate === null) return
    updateTask(task.id, { dueDate: null })
  }

  const toggleComplete = (task: Task, completed: boolean): void => {
    updateTask(task.id, { status: completed ? 'completed' : 'open' })
  }

  const startDrag = (task: Task, event: DragEvent<HTMLElement>): void => {
    event.dataTransfer.setData('text/task-id', task.id)
    event.dataTransfer.effectAllowed = 'move'
    setDraggingId(task.id)
  }

  const endDrag = (): void => {
    setDraggingId(null)
    setDragOverDate(null)
    setPanelDragOver(false)
  }

  const draggedTask = (event: DragEvent): Task | undefined => {
    const id = event.dataTransfer.getData('text/task-id') || draggingId
    return id ? projectTasks.find((task) => task.id === id) : undefined
  }

  const dropOnDate = (date: IsoDate, event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDragOverDate(null)
    const task = draggedTask(event)
    setDraggingId(null)
    if (task === undefined || task.dueDate === date) return
    scheduleTask(task, date)
  }

  const dropOnUnscheduled = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setPanelDragOver(false)
    const task = draggedTask(event)
    setDraggingId(null)
    if (task !== undefined) clearSchedule(task)
  }

  return (
    <section className="mt-2 flex min-h-0 flex-1 gap-3 overflow-hidden px-5 pb-4">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 工具条：搜索 / 今天 / 月份切换 */}
        <div className="flex flex-wrap items-center gap-2 pb-2">
          <div className="relative min-w-44 max-w-64 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('搜索日历')}
              aria-label={t('搜索日历中的任务')}
              className="h-8 w-full rounded-lg border border-border/70 bg-background/50 pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            />
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-[12px]"
              onClick={goToday}
            >
              {t('今天')}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('上个月')}
              onClick={() => shiftMonth(-1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="min-w-28 px-1 text-center text-[13px] font-semibold">
              {monthLabel}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('下个月')}
              onClick={() => shiftMonth(1)}
            >
              <ChevronRight className="size-4" />
            </Button>
            {!panelOpen && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-[12px]"
                onClick={() => setPanelOpen(true)}
              >
                {t('未安排的工作')}
                <span className="text-[10px] text-muted-foreground tabular-nums">
                  {unscheduled.length}
                </span>
              </Button>
            )}
          </div>
        </div>

        {/* 月历网格（周一至周五，5 列） */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card">
          <div className="grid shrink-0 grid-cols-5 border-b border-border/70 bg-muted/25">
            {weekdayLabels.map((label) => (
              <div
                key={label}
                className="px-2 py-2 text-center text-[11px] font-semibold tracking-[0.04em] text-muted-foreground"
              >
                {label}
              </div>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            <div
              className="grid min-h-full gap-px bg-border/60"
              style={{
                gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
                gridTemplateRows: `repeat(${Math.max(1, weeks.length)}, minmax(7.5rem, 1fr))`,
              }}
            >
              {weeks.flat().map((date) => {
                const dateObj = fromIsoDate(date)
                const inMonth =
                  dateObj.getFullYear() === viewYear && dateObj.getMonth() === viewMonth
                const isToday = date === today
                const dayTasks = tasksByDate.get(date) ?? []
                return (
                  <div
                    key={date}
                    data-date={date}
                    onDragOver={(event) => {
                      event.preventDefault()
                      if (dragOverDate !== date) setDragOverDate(date)
                    }}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                        setDragOverDate((current) => (current === date ? null : current))
                      }
                    }}
                    onDrop={(event) => dropOnDate(date, event)}
                    className={cn(
                      'flex min-h-30 min-w-0 flex-col gap-1 bg-card p-1.5 transition-colors',
                      !inMonth && 'bg-muted/20',
                      dragOverDate === date && 'bg-primary/8 ring-1 ring-primary/35 ring-inset',
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        title={date}
                        className={cn(
                          'flex size-6 items-center justify-center rounded-md text-[11.5px] font-medium tabular-nums',
                          isToday
                            ? 'bg-primary/10 text-primary ring-1 ring-primary/30'
                            : inMonth
                              ? 'text-foreground/85'
                              : 'text-muted-foreground/45',
                        )}
                      >
                        {dateObj.getDate()}
                      </span>
                      {isToday && (
                        <span className="text-[9.5px] font-medium text-primary/80">
                          {t('今天')}
                        </span>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      {dayTasks.map((task) => {
                        const done = task.status === 'completed'
                        const overdue = isOverdue(task)
                        const priority = PRIORITY_META[task.priority]
                        return (
                          <TaskContextMenu key={task.id} task={task}>
                            <div
                              role="button"
                              tabIndex={0}
                              draggable
                              onDragStart={(event) => startDrag(task, event)}
                              onDragEnd={endDrag}
                              onClick={() => onOpen(task.id)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault()
                                  onOpen(task.id)
                                }
                              }}
                              className={cn(
                                'group/cal-card flex min-w-0 cursor-grab items-start gap-1 rounded-md border border-border/70 bg-background/85 px-1.5 py-1 text-[11px] transition-all hover:border-border hover:shadow-xs focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none active:cursor-grabbing',
                                draggingId === task.id && 'opacity-40',
                                overdue && !done && 'border-destructive/30',
                              )}
                            >
                              <Checkbox
                                checked={done}
                                aria-label={
                                  done
                                    ? t('取消完成 {{title}}', { title: task.title })
                                    : t('完成 {{title}}', { title: task.title })
                                }
                                style={!done ? { borderColor: priority.color } : undefined}
                                className="mt-0.5 size-3.5 shrink-0 rounded-full border-[1.5px] border-input/80 shadow-none"
                                onClick={(event) => event.stopPropagation()}
                                onCheckedChange={(checked) => toggleComplete(task, checked === true)}
                              />
                              <span
                                title={task.title}
                                className={cn(
                                  'min-w-0 flex-1 truncate leading-4.5',
                                  done && 'text-muted-foreground line-through decoration-1',
                                )}
                              >
                                {task.title}
                              </span>
                              {task.pinned && (
                                <span className="mt-0.5 size-1.5 shrink-0 rounded-full bg-primary" />
                              )}
                            </div>
                          </TaskContextMenu>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 右侧未安排的工作面板 */}
      {panelOpen && (
        <aside
          data-unscheduled-panel="true"
          onDragOver={(event) => {
            event.preventDefault()
            if (!panelDragOver) setPanelDragOver(true)
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              setPanelDragOver(false)
            }
          }}
          onDrop={dropOnUnscheduled}
          className={cn(
            'flex w-72 shrink-0 flex-col rounded-2xl border border-border/70 bg-card/75 p-3 transition-colors',
            panelDragOver && 'border-primary/50 bg-primary/5',
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                <CalendarDays className="size-3.5 text-muted-foreground" />
                {t('未安排的工作')}
                <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
                  {unscheduled.length}
                </span>
              </h2>
              <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                {t('将每个工作项拖到日历上，即可为工作设置到期时间。')}
              </p>
            </div>
            <button
              type="button"
              aria-label={t('收起未安排面板')}
              title={t('收起未安排面板')}
              onClick={() => setPanelOpen(false)}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
            <input
              value={unscheduledQuery}
              onChange={(event) => setUnscheduledQuery(event.target.value)}
              placeholder={t('搜索未安排的工作')}
              aria-label={t('搜索未安排的工作')}
              className="h-8 w-full rounded-lg border border-border/70 bg-background/50 pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            />
          </div>

          <div className="mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
            {unscheduled.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border/80 bg-muted/25 px-4 py-8 text-center">
                <p className="text-[12.5px] font-medium">{t('所有工作都已安排妥当')}</p>
                <p className="text-[11px] leading-5 text-muted-foreground">
                  {t('要将工作项从日历中移除，请将其拖回未安排面板。')}
                </p>
              </div>
            ) : filteredUnscheduled.length === 0 ? (
              <p className="px-1 py-6 text-center text-[11.5px] text-muted-foreground">
                {t('没有匹配的未安排任务')}
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {filteredUnscheduled.map((task) => {
                  const priority = PRIORITY_META[task.priority]
                  const overdue = isOverdue(task)
                  return (
                    <TaskContextMenu key={task.id} task={task}>
                      <div
                        role="button"
                        tabIndex={0}
                        draggable
                        onDragStart={(event) => startDrag(task, event)}
                        onDragEnd={endDrag}
                        onClick={() => onOpen(task.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            onOpen(task.id)
                          }
                        }}
                        className={cn(
                          'group/unsched flex min-w-0 cursor-grab items-center gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-left text-[12px] transition-colors hover:border-border hover:bg-accent/55 focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none active:cursor-grabbing',
                          draggingId === task.id && 'opacity-40',
                        )}
                      >
                        <GripVertical className="size-3.5 shrink-0 text-muted-foreground/40" />
                        <Flag
                          className="size-3 shrink-0"
                          style={{ color: priority.color, fill: priority.color }}
                        />
                        <span
                          className={cn(
                            'min-w-0 flex-1 truncate',
                            overdue && 'text-destructive',
                          )}
                          title={task.title}
                        >
                          {task.title}
                        </span>
                        {task.bucket === 'pending' && (
                          <Badge
                            variant="outline"
                            className="h-4 shrink-0 rounded border-list-pending/30 px-1 text-[9px] font-normal text-list-pending"
                          >
                            {t('Pending 暂缓')}
                          </Badge>
                        )}
                        {task.status === 'review' && (
                          <Badge
                            variant="outline"
                            className="h-4 shrink-0 rounded border-violet-600/30 px-1 text-[9px] font-normal text-violet-600"
                          >
                            {t('待评审')}
                          </Badge>
                        )}
                      </div>
                    </TaskContextMenu>
                  )
                })}
              </div>
            )}
          </div>
        </aside>
      )}
    </section>
  )
}
