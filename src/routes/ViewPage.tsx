/**
 * 主视图页：列表与详情，视图和选中项都由 URL 决定。
 */
import { useMemo, useState } from 'react'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { useQuery } from '@apollo/client/react'
import { ME_QUERY } from '@/apollo/authGraphql'
import { X } from 'lucide-react'
import { QuickAdd } from '@/components/QuickAdd'
import { TaskDetail } from '@/components/TaskDetail'
import { TaskList } from '@/components/TaskList'
import { TaskViewBar } from '@/components/TaskViewBar'
import { TaskFormDialog } from '@/components/project/TaskFormDialog'
import { recordTaskClick } from '@/api/taskEngagement'
import { VIEW_ICON_CLASS, VIEW_ICONS } from '@/components/Sidebar'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { todayIso } from '@/domain/date'
import { tagMeta } from '@/domain/tags'
import type { Task } from '@/domain/task'
import {
  isViewId,
  recentlyAssignedTasks,
  tasksForView,
  tasksInWeek,
  VIEW_META,
} from '@/domain/views'
import {
  applyTaskView,
  parseTaskViewSearch,
  serializeTaskViewSearch,
  type TaskViewQueryState,
} from '@/domain/savedView'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'
import { selectAllTasks, selectSync } from '@/store/todoSelectors'

/**
 * 主视图页：标题 + 快速添加 + 任务列表；选中任务时右侧展开详情。
 *
 * 视图与选中项都来自 URL（`/$view?task=<id>`），任务数据来自 Redux。
 */
export function ViewPage() {
  const { t, tText } = useT()
  const { view: rawView } = useParams({ from: '/$view' })
  const view = isViewId(rawView) ? rawView : 'inbox'
  const search = useSearch({ from: '/$view' })
  const navigate = useNavigate()
  const tasks = useAppSelector(selectAllTasks)
  const sync = useAppSelector(selectSync)
  const dispatch = useAppDispatch()
  const [childParentTask, setChildParentTask] = useState<Task | null>(null)
  const [expandedTaskStacks, setExpandedTaskStacks] = useState<Set<string>>(() => new Set())
  const [recentOnly, setRecentOnly] = useState(false)
  const [weekOnly, setWeekOnly] = useState(false)
  const { data: meData } = useQuery<{ me: { id: string } | null }>(ME_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const currentUserId = meData?.me?.id ?? null

  const toggleTaskStack = (rootId: string, next: boolean): void => {
    setExpandedTaskStacks((current) => {
      const set = new Set(current)
      if (next) set.add(rootId)
      else set.delete(rootId)
      return set
    })
  }

  const meta = VIEW_META[view]
  const ViewIcon = VIEW_ICONS[view]
  const tag = search.tag ?? null
  const viewState = useMemo(
    () => parseTaskViewSearch({ f: search.f, g: search.g, s: search.s, layout: search.layout }),
    [search.f, search.g, search.s, search.layout],
  )
  const hasViewParams =
    search.f !== undefined || search.g !== undefined || search.s !== undefined || search.layout !== undefined
  const viewTasks = tasksForView(tasks, view, todayIso())
  const scopedTasks =
    weekOnly && (view === 'today' || view === 'upcoming') ? tasksInWeek(tasks) : viewTasks
  const filteredTasks = hasViewParams ? applyTaskView(scopedTasks, viewState) : scopedTasks
  const recentFiltered =
    recentOnly && currentUserId !== null && (view === 'today' || view === 'upcoming')
      ? recentlyAssignedTasks(filteredTasks, currentUserId, new Date(), 7)
      : filteredTasks
  const visibleTasks =
    tag === null
      ? recentFiltered
      : recentFiltered.filter((task) => task.tags.some((item) => item.toLowerCase() === tag.toLowerCase()))
  const allTags = useMemo(
    () => [...new Set(tasks.flatMap((task) => task.tags))].sort((a, b) => a.localeCompare(b)),
    [tasks],
  )

  const handleViewChange = (next: TaskViewQueryState): void => {
    const params = new URLSearchParams(serializeTaskViewSearch(next))
    void navigate({
      to: '/$view',
      params: { view },
      search: {
        ...(search.task !== undefined ? { task: search.task } : {}),
        ...(search.tag !== undefined ? { tag: search.tag } : {}),
        ...(params.get('f') !== null ? { f: params.get('f') as string } : {}),
        ...(params.get('g') !== null ? { g: params.get('g') as string } : {}),
        ...(params.get('s') !== null ? { s: params.get('s') as string } : {}),
        ...(params.get('layout') !== null ? { layout: params.get('layout') as string } : {}),
      },
    })
  }
  const selectedTask = search.task ? tasks.find((task) => task.id === search.task) : undefined
  const isLoading = sync.status === 'idle' || sync.status === 'loading'
  const loadError = sync.status === 'error' ? sync.error : null
  const writeError = sync.status === 'error' ? null : sync.error
  const tagInfo = tag === null ? null : tagMeta(tag)

  const openTask = (id: string): void => {
    // Human 点击任务卡：先记录点击（失败不阻塞打开），返回的计数通过实时合并更新卡片显示。
    void recordTaskClick(id)
      .then((engagement) => {
        dispatch(todoActions.engagementUpdated({ taskId: id, engagement }))
      })
      .catch(() => undefined)
    void navigate({
      to: '/$view',
      params: { view },
      search: {
        task: id,
        ...(search.tag !== undefined ? { tag: search.tag } : {}),
        ...(search.f !== undefined ? { f: search.f } : {}),
        ...(search.g !== undefined ? { g: search.g } : {}),
        ...(search.s !== undefined ? { s: search.s } : {}),
        ...(search.layout !== undefined ? { layout: search.layout } : {}),
      },
    })
  }

  const closeTask = (): void => {
    void navigate({
      to: '/$view',
      params: { view },
      search: {
        ...(search.tag !== undefined ? { tag: search.tag } : {}),
        ...(search.f !== undefined ? { f: search.f } : {}),
        ...(search.g !== undefined ? { g: search.g } : {}),
        ...(search.s !== undefined ? { s: search.s } : {}),
        ...(search.layout !== undefined ? { layout: search.layout } : {}),
      },
    })
  }

  const clearTag = (): void => {
    void navigate({
      to: '/$view',
      params: { view },
      search: {
        ...(search.task !== undefined ? { task: search.task } : {}),
        ...(search.f !== undefined ? { f: search.f } : {}),
        ...(search.g !== undefined ? { g: search.g } : {}),
        ...(search.s !== undefined ? { s: search.s } : {}),
        ...(search.layout !== undefined ? { layout: search.layout } : {}),
      },
    })
  }

  return (
    <div className="flex min-w-0 flex-1">
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="mx-auto flex min-h-0 w-full max-w-180 flex-1 flex-col px-7">
          <header className="flex items-end justify-between pt-10 pb-1">
            <div className="flex items-center gap-2">
              <ViewIcon
                className={cn('size-5 shrink-0', VIEW_ICON_CLASS[view])}
                strokeWidth={2.3}
              />
              <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em]">
                {tText(meta.label)}
              </h1>
            </div>
            <span className="pb-0.5 text-[12px] text-muted-foreground tabular-nums">
              {t('{{n}} 项', { n: visibleTasks.length })}
            </span>
          </header>
          <p className="pt-0.5 pb-2 text-[12.5px] text-muted-foreground">
            {tText(meta.description)}
          </p>

          {(view === 'today' || view === 'upcoming') && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={weekOnly}
                onClick={() => setWeekOnly((value) => !value)}
                className={cn(
                  'inline-flex h-7 items-center rounded-full border px-2.5 text-[11.5px] transition-colors',
                  weekOnly
                    ? 'border-primary/30 bg-primary/10 font-medium text-primary'
                    : 'border-border/70 bg-card/60 text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {tText('周视图')}
              </button>
              <button
                type="button"
                aria-pressed={recentOnly}
                disabled={currentUserId === null}
                onClick={() => setRecentOnly((value) => !value)}
                className={cn(
                  'inline-flex h-7 items-center rounded-full border px-2.5 text-[11.5px] transition-colors disabled:opacity-45',
                  recentOnly
                    ? 'border-primary/30 bg-primary/10 font-medium text-primary'
                    : 'border-border/70 bg-card/60 text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {tText('最近分配')}
              </button>
              {weekOnly && (
                <span className="text-[11px] text-muted-foreground/75">
                  {tText('周一至周日到期任务')}
                </span>
              )}
            </div>
          )}

          <TaskViewBar
            state={viewState}
            onChange={handleViewChange}
            tags={allTags}
            className="mb-3"
          />

          {tag !== null && (
            <div className="mb-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={clearTag}
                className="flex items-center gap-1.5 rounded-full border border-border/80 bg-muted/40 py-0.5 pr-1.5 pl-2 text-[11px] text-foreground/85 transition-colors hover:bg-accent"
              >
                {tagInfo !== null && <span className="text-[10px]">{tagInfo.emoji}</span>}
                <span>{tag}</span>
                <X className="size-3 text-muted-foreground" />
              </button>
              <span className="text-[11px] text-muted-foreground/70">{t('按标签过滤')}</span>
            </div>
          )}

          {view !== 'logbook' && <QuickAdd view={view} />}

          {writeError !== null && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
              <span className="min-w-0 flex-1 truncate">
                {t('写入失败：{{error}}', { error: writeError })}
              </span>
              <Button
                variant="ghost"
                size="xs"
                className="text-destructive"
                onClick={() => dispatch(todoActions.errorCleared())}
              >
                {t('关闭')}
              </Button>
            </div>
          )}

          {isLoading ? (
            <p className="px-1 py-6 text-[13px] text-muted-foreground">{t('正在加载任务…')}</p>
          ) : loadError !== null ? (
            <p className="px-1 py-6 text-[13px] text-destructive">
              {t('任务加载失败：{{error}}', { error: loadError })}
            </p>
          ) : (
            <TaskList
              view={view}
              tasks={visibleTasks}
              selectedTaskId={selectedTask?.id}
              onSelect={openTask}
              onAddChild={setChildParentTask}
              expandedStackIds={expandedTaskStacks}
              onToggleStack={toggleTaskStack}
              groupBy={hasViewParams ? viewState.groupBy : undefined}
            />
          )}
        </div>
      </main>

      {selectedTask !== undefined && (
        <TaskDetail
          key={selectedTask.id}
          task={selectedTask}
          onClose={closeTask}
          onOpenRelated={openTask}
          onAddChild={setChildParentTask}
        />
      )}

      {childParentTask !== null && (
        <TaskFormDialog
          key={`child:${childParentTask.id}`}
          defaultProjectId={childParentTask.projectId ?? ''}
          parentTask={childParentTask}
          onClose={() => setChildParentTask(null)}
        />
      )}
    </div>
  )
}
