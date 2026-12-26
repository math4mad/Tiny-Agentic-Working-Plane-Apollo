/**
 * 项目主页：摘要指标 + 可配置页签（默认 Overview 与 Board，其余通过 + 手动添加）。
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type DragEvent } from 'react'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  CalendarDays,
  Flag,
  Layers,
  Link2,
  MoreHorizontal,
  Pin,
  Plus,
  Tags,
} from 'lucide-react'
import { TaskContextMenu } from '@/components/TaskContextMenu'
import { TaskDetail } from '@/components/TaskDetail'
import { TaskPeople } from '@/components/TaskPeople'
import { ChatSessionControls } from '@/components/project/chat/ChatSessionControls'
import { ProjectTabBar } from '@/components/project/ProjectTabBar'

// 项目页签面板按需加载：降低首屏主包体积，切换页签时再拉取对应 chunk。
const AttachmentsPanel = lazy(() =>
  import('@/components/project/AttachmentsPanel').then((module) => ({ default: module.AttachmentsPanel })),
)
const CalendarPanel = lazy(() =>
  import('@/components/project/CalendarPanel').then((module) => ({ default: module.CalendarPanel })),
)
const FormsPanel = lazy(() =>
  import('@/components/project/FormsPanel').then((module) => ({ default: module.FormsPanel })),
)
const GitTreePanel = lazy(() =>
  import('@/components/project/GitTreePanel').then((module) => ({ default: module.GitTreePanel })),
)
const LocalFilesPanel = lazy(() =>
  import('@/components/project/LocalFilesPanel').then((module) => ({ default: module.LocalFilesPanel })),
)
const TaskFormDialog = lazy(() =>
  import('@/components/project/TaskFormDialog').then((module) => ({ default: module.TaskFormDialog })),
)
const ArchivePanel = lazy(() =>
  import('@/components/project/ProjectCollections').then((module) => ({ default: module.ArchivePanel })),
)
const PendingPanel = lazy(() =>
  import('@/components/project/ProjectCollections').then((module) => ({ default: module.PendingPanel })),
)
const ProjectListPanel = lazy(() =>
  import('@/components/project/ProjectListPanel').then((module) => ({ default: module.ProjectListPanel })),
)
const OverviewPanel = lazy(() =>
  import('@/components/project/OverviewPanel').then((module) => ({ default: module.OverviewPanel })),
)
const ProjectChatPanel = lazy(() =>
  import('@/components/project/ProjectChatPanel').then((module) => ({ default: module.ProjectChatPanel })),
)
const ProposalsPanel = lazy(() =>
  import('@/components/project/ProposalsPanel').then((module) => ({ default: module.ProposalsPanel })),
)
const TimelinePanel = lazy(() =>
  import('@/components/project/ProjectPanels').then((module) => ({ default: module.TimelinePanel })),
)
const ResearchPanel = lazy(() =>
  import('@/components/project/ResearchPanel').then((module) => ({ default: module.ResearchPanel })),
)
const StagePanel = lazy(() =>
  import('@/components/project/StagePanel').then((module) => ({ default: module.StagePanel })),
)
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useT } from '@/i18n'
import { fetchProposals } from '@/api/proposals'
import { formatDueDate } from '@/domain/date'
import { isProjectTabId, type ProjectTabId } from '@/domain/projectTabs'
import {
  groupBoardTasks,
  proposalProgress,
  type Proposal,
} from '@/domain/proposal'
import { tagMeta } from '@/domain/tags'
import { isOverdue, type Task, type TaskStatus } from '@/domain/task'
import { groupTasksByStatus, summarizeProject, tasksForProject } from '@/domain/workspace'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { copyToClipboard, taskMarkdownLink } from '@/lib/taskLink'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { useProjectTabs } from '@/hooks/useProjectTabs'
import { todoActions } from '@/store/todoSlice'
import { selectAllTasks, selectSync } from '@/store/todoSelectors'
import {
  selectAreaById,
  selectProjectById,
  selectWorkspaceId,
} from '@/store/workspaceSelectors'

/** 看板列定义：待办 → 进行中 → Review 待评审 → 已完成。 */
const COLUMNS: Array<{ status: TaskStatus; label: string }> = [
  { status: 'open', label: '待办' },
  { status: 'in_progress', label: '进行中' },
  { status: 'review', label: 'Review 待评审' },
  { status: 'completed', label: '已完成' },
]

/** 已完成列默认只渲染最近的 20 张卡片，避免大量完成项拖慢看板。 */
const DONE_PREVIEW = 20

/** 把 URL 里的 tab 参数收敛到合法值；未命中时由可见页签列表决定回落项。 */
function toTabId(raw: string | undefined): ProjectTabId | null {
  return isProjectTabId(raw) ? raw : null
}

/** 看板卡片：勾选完成、右键菜单、拖拽换列，视觉参照 Tiny-Todo 的任务行。 */
function KanbanCard({
  task,
  dragging,
  onOpen,
  onMove,
  onToggle,
  onDragStart,
  onDragEnd,
}: {
  task: Task
  dragging: boolean
  onOpen: (id: string) => void
  onMove: (task: Task, status: TaskStatus) => void
  onToggle: (task: Task, completed: boolean) => void
  onDragStart: (task: Task, event: DragEvent<HTMLDivElement>) => void
  onDragEnd: () => void
}) {
  const { lang, t, tText } = useT()
  const priority = PRIORITY_META[task.priority]
  const overdue = isOverdue(task)
  const done = task.status === 'completed'
  const workspaceId = useAppSelector(selectWorkspaceId)

  return (
    <TaskContextMenu task={task}>
      <div
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(event) => onDragStart(task, event)}
        onDragEnd={onDragEnd}
        onClick={() => onOpen(task.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onOpen(task.id)
          }
        }}
        className="cursor-grab rounded-xl active:cursor-grabbing focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
      >
        <motion.div
          layout="position"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: dragging ? 0.45 : 1, y: 0 }}
          exit={{ opacity: 0, x: -6, transition: { duration: 0.12 } }}
          transition={{
            duration: 0.18,
            layout: { type: 'spring', stiffness: 500, damping: 40 },
          }}
          className="group/card flex items-start gap-1.5 rounded-xl border border-border/70 bg-card p-2 transition-all hover:border-border hover:shadow-sm"
        >
          <Checkbox
            checked={done}
            aria-label={
              done
                ? t('取消完成 {{title}}', { title: task.title })
                : t('完成 {{title}}', { title: task.title })
            }
            style={!done ? { borderColor: priority.color } : undefined}
            className="mt-0.5 size-4 shrink-0 rounded-full border-[1.5px] border-input/80 shadow-none"
            onClick={(event) => event.stopPropagation()}
            onCheckedChange={(checked) => onToggle(task, checked === true)}
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-1">
              {task.pinned && (
                <Pin
                  aria-label={t('已置顶')}
                  className="mt-0.75 size-3 shrink-0 fill-primary/20 text-primary"
                />
              )}
              <Flag
                aria-label={tText(priority.label)}
                className="mt-0.75 size-3 shrink-0"
                style={{ color: priority.color, fill: priority.color }}
                strokeWidth={2.4}
              />
              <p
                className={cn(
                  'line-clamp-3 min-w-0 flex-1 text-[12.5px] leading-[1.4] break-words [overflow-wrap:anywhere]',
                  done && 'text-muted-foreground line-through decoration-1',
                )}
              >
                {task.title}
              </p>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('移动 {{title}}', { title: task.title })}
                    className="-mt-1 -mr-1 size-6 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/card:opacity-100 focus-visible:opacity-100"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <MoreHorizontal className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40">
                  <DropdownMenuItem onSelect={() => onToggle(task, !done)}>
                    {done ? t('取消完成') : t('标记完成')}
                  </DropdownMenuItem>
                  <DropdownMenuLabel>{t('移动到')}</DropdownMenuLabel>
                  {COLUMNS.map((column) => (
                    <DropdownMenuItem
                      key={column.status}
                      disabled={column.status === task.status}
                      onSelect={() => onMove(task, column.status)}
                    >
                      {tText(column.label)}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuItem
                    onSelect={() => {
                      void copyToClipboard(taskMarkdownLink(task, workspaceId))
                    }}
                  >
                    <Link2 className="mr-1.5 size-3.5" />
                    {t('复制 Markdown 链接')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[10.5px] text-muted-foreground">
              {task.dueDate !== null && (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px whitespace-nowrap',
                    overdue ? 'bg-destructive/8 text-destructive' : 'bg-muted/60',
                  )}
                >
                  <CalendarDays className="size-3" />
                  {formatDueDate(task.dueDate, new Date(), lang)}
                </span>
              )}
              {task.tags.slice(0, 2).map((tag) => {
                const meta = tagMeta(tag)
                return (
                  <Badge
                    key={tag}
                    variant="outline"
                    title={tag}
                    className="h-4.25 max-w-full truncate rounded-md border-border/80 px-1.5 text-[10px] font-normal text-muted-foreground"
                  >
                    {meta !== null ? `${meta.emoji} ${tag}` : tag}
                  </Badge>
                )
              })}
            </div>

            <TaskPeople task={task} className="mt-1.5 w-full justify-end" />
          </div>
        </motion.div>
      </div>
    </TaskContextMenu>
  )
}

/** 项目进度圆环：与 Things 的项目标题图标一致。 */
function ProgressRing({ value }: { value: number }) {
  const radius = 9
  const circumference = 2 * Math.PI * radius
  const clamped = Math.min(1, Math.max(0, value))
  return (
    <svg viewBox="0 0 24 24" className="size-5.5 shrink-0 -rotate-90 text-primary" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.18}
        strokeWidth={2.5}
      />
      <circle
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - clamped)}
        strokeLinecap="round"
        className="text-primary"
      />
    </svg>
  )
}

/** 摘要指标：数字在前、标签在后的一行文本。 */
function Stat({ label, value, accent }: { label: string; value: number; accent?: string }) {
  return (
    <span className="flex items-baseline gap-1">
      <span
        className={cn('text-[13.5px] font-semibold tabular-nums', accent ?? 'text-foreground')}
      >
        {value}
      </span>
      {label}
    </span>
  )
}

/** 项目主页：指标 + 标签 + 看板 + 任务详情。 */
export function ProjectPage() {
  const { t, tText } = useT()
  const { projectId } = useParams({ from: '/projects/$projectId' })
  const search = useSearch({ from: '/projects/$projectId' })
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const project = useAppSelector(selectProjectById(projectId))
  const area = useAppSelector(selectAreaById(project?.areaId ?? null))
  const tasks = useAppSelector(selectAllTasks)
  const sync = useAppSelector(selectSync)
  const writeError = sync.status === 'error' ? null : sync.error
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [overStatus, setOverStatus] = useState<TaskStatus | null>(null)
  const [doneExpanded, setDoneExpanded] = useState(false)
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [proposalsLoaded, setProposalsLoaded] = useState(false)
  const { tabs: visibleTabs, addTab, removeTab, moveTab, reorderTabs } = useProjectTabs(projectId)

  const refreshProposals = useCallback((): void => {
    void fetchProposals(projectId)
      .then(setProposals)
      .catch(() => undefined)
      .finally(() => setProposalsLoaded(true))
  }, [projectId])

  useEffect(() => {
    setProposalsLoaded(false)
    refreshProposals()
  }, [refreshProposals])

  // 提案 / Research 深链：若对应页签被用户隐藏，自动补回以保证链接可打开。
  useEffect(() => {
    if (
      search.proposal !== undefined &&
      search.proposal.length > 0 &&
      !visibleTabs.includes('proposals')
    ) {
      addTab('proposals')
    }
  }, [search.proposal, visibleTabs, addTab])

  useEffect(() => {
    if (
      search.research !== undefined &&
      search.research.length > 0 &&
      !visibleTabs.includes('research')
    ) {
      addTab('research')
    }
  }, [search.research, visibleTabs, addTab])

  const proposalMap = useMemo(
    () => new Map(proposals.map((proposal) => [proposal.id, proposal])),
    [proposals],
  )

  if (!project) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-3">
        <p className="text-sm text-muted-foreground">{t('项目不存在或已被删除')}</p>
        <Button asChild variant="outline">
          <Link to="/$view" params={{ view: 'today' }} search={{}}>
            {t('返回今天')}
          </Link>
        </Button>
      </main>
    )
  }

  const projectTasks = tasksForProject(tasks, projectId)
  // Pending 任务不进入活跃看板 / 列表，只在 Pending 页签呈现；已完成项仍可进入归档与看板。
  const activeTasks = projectTasks.filter(
    (task) => task.bucket !== 'pending' || task.status === 'completed',
  )
  const summary = summarizeProject(projectTasks)
  const groups = groupTasksByStatus(activeTasks)
  const selectedTask = search.task ? tasks.find((task) => task.id === search.task) : undefined
  const requestedTab = toTabId(search.tab)
  const proposalDeepLink =
    search.proposal !== undefined && search.proposal.length > 0 && visibleTabs.includes('proposals')
  const researchDeepLink =
    search.research !== undefined && search.research.length > 0 && visibleTabs.includes('research')
  const tab: ProjectTabId = proposalDeepLink
    ? 'proposals'
    : researchDeepLink
      ? 'research'
      : requestedTab !== null && visibleTabs.includes(requestedTab)
        ? requestedTab
        : (visibleTabs[0] ?? 'overview')

  const openTask = (id: string): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: { task: id, tab: proposalDeepLink ? 'proposals' : search.tab },
    })
  }

  const closeTask = (): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: { tab: proposalDeepLink ? 'proposals' : search.tab },
    })
  }

  const selectProposal = (proposalId: string): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: { tab: 'proposals', proposal: proposalId },
    })
  }

  const clearProposalSelection = (): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: { tab: 'proposals' },
    })
  }

  const selectResearch = (researchId: string | null): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: researchId === null ? { tab: 'research' } : { tab: 'research', research: researchId },
    })
  }

  const switchTab = (next: ProjectTabId): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      // 显式写入 tab：页签可重排后，无 tab 的 URL 会回落到当前第一个可见页签。
      search: { tab: next },
    })
  }

  const addAndOpenTab = (id: ProjectTabId): void => {
    addTab(id)
    switchTab(id)
  }

  /** Board 视图的添加入口直接打开快速添加弹窗，不再跳转到 Forms 表单页签。 */
  const openAddTask = (): void => {
    if (tab === 'board') {
      setQuickAddOpen(true)
      return
    }
    switchTab('forms')
  }

  const removeVisibleTab = (id: ProjectTabId): void => {
    if (visibleTabs.length <= 1) return
    const index = visibleTabs.indexOf(id)
    const remaining = visibleTabs.filter((item) => item !== id)
    removeTab(id)
    if (id === tab) {
      switchTab(remaining[Math.min(index, remaining.length - 1)] ?? remaining[0])
    }
  }

  const moveTask = (task: Task, status: TaskStatus): void => {
    dispatch(todoActions.updateRequested({ id: task.id, patch: { status } }))
  }

  const toggleTask = (task: Task, completed: boolean): void => {
    dispatch(
      todoActions.updateRequested({
        id: task.id,
        patch: { status: completed ? 'completed' : 'open' },
      }),
    )
  }

  const startDrag = (task: Task, event: DragEvent<HTMLDivElement>): void => {
    event.dataTransfer.setData('text/task-id', task.id)
    event.dataTransfer.effectAllowed = 'copyMove'
    setDraggingId(task.id)
  }

  const endDrag = (): void => {
    setDraggingId(null)
    setOverStatus(null)
  }

  const dropOnColumn = (status: TaskStatus, event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const id = event.dataTransfer.getData('text/task-id') || draggingId
    setDraggingId(null)
    setOverStatus(null)
    if (id === null || id.length === 0) return
    const dragged = tasks.find((task) => task.id === id)
    if (dragged !== undefined && dragged.status !== status) moveTask(dragged, status)
  }

  return (
    <div className="flex min-w-0 flex-1">
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="px-7 pt-3 pb-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              to="/$view"
              params={{ view: 'today' }}
              search={{}}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground/80 transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              <ArrowLeft className="size-3" />
              {t('返回今天')}
            </Link>
            <span className="h-3.5 w-px shrink-0 bg-border/80" aria-hidden="true" />
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <ProgressRing value={summary.total === 0 ? 0 : summary.done / summary.total} />
              <h1 className="truncate text-[20px] font-semibold tracking-[-0.01em]">
                {project.name}
              </h1>
              <p className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
                {area?.name ?? t('未分组')}
                {project.description.length > 0 && ` · ${project.description}`}
              </p>
            </div>
            {tab === 'chat' && (
              <div className="hidden shrink-0 items-center gap-2 rounded-lg bg-muted/45 px-2 py-1 text-[11px] text-muted-foreground xl:flex">
                <span className="tabular-nums">
                  {t('待办')} {summary.todo} · {t('进行中')} {summary.inProgress} · {t('待评审')}{' '}
                  {summary.review} · {t('已完成')} {summary.done}
                </span>
                {summary.tags.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={t('标签')}
                        className="inline-flex h-5 items-center gap-1 rounded-md border border-border/60 bg-background/55 px-1.5 text-[10.5px] text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <Tags className="size-3" />
                        {summary.tags.length}
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuLabel>{t('标签')}</DropdownMenuLabel>
                      {summary.tags.map(({ tag, count }) => (
                        <DropdownMenuItem key={tag} disabled className="gap-2">
                          <span className="min-w-0 flex-1 truncate">{tag}</span>
                          <span className="text-[10px] text-muted-foreground">{count}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            )}
            <Button
              size="sm"
              className="h-8 gap-1"
              onClick={openAddTask}
              aria-label={t('添加任务')}
            >
              <Plus className="size-3.5" />
              {t('添加任务')}
            </Button>
            <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
              {t('{{n}} 项任务', { n: summary.total })}
            </span>
          </div>

          {tab !== 'chat' && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
            <div className="flex items-center gap-4">
              <Stat label={t('待办')} value={summary.todo} />
              <Stat label={t('进行中')} value={summary.inProgress} accent="text-sky-600" />
              <Stat label={t('待评审')} value={summary.review} accent="text-violet-600" />
              {summary.pending > 0 && (
                <Stat
                  label={t('Pending 暂缓')}
                  value={summary.pending}
                  accent="text-list-pending"
                />
              )}
              <Stat label={t('已完成')} value={summary.done} accent="text-emerald-600" />
              <Stat
                label={t('逾期 / 高优')}
                value={summary.overdue + summary.highPriority}
                accent={summary.overdue > 0 ? 'text-destructive' : undefined}
              />
            </div>
            {summary.tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 h-3 w-px bg-border/70" aria-hidden="true" />
                {summary.tags.map(({ tag, count }) => (
                  <Badge
                    key={tag}
                    variant="outline"
                    className="h-4.5 rounded-md border-border/80 px-1.5 text-[10.5px] font-normal text-muted-foreground"
                  >
                    {tag}
                    <span className="ml-0.5 text-muted-foreground/60">{count}</span>
                  </Badge>
                ))}
              </div>
            )}
          </div>
          )}
        </header>

        <ProjectTabBar
          tabs={visibleTabs}
          active={tab}
          onSelect={switchTab}
          onAdd={addAndOpenTab}
          onRemove={removeVisibleTab}
          onMove={moveTab}
          onReorder={reorderTabs}
          rightSlot={tab === 'chat' ? <ChatSessionControls projectId={projectId} /> : undefined}
        />

        {writeError !== null && (
          <div className="mx-5 mt-2 flex items-center gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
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

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -2 }}
            transition={{ duration: 0.14, ease: [0.25, 0.1, 0.25, 1] }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <Suspense
              fallback={
                <div className="px-5 py-8 text-[12px] text-muted-foreground">Loading…</div>
              }
            >
            {tab === 'overview' ? (
              <OverviewPanel project={project} onSwitchTab={switchTab} onOpenTask={openTask} />
            ) : tab === 'chat' ? (
              <ProjectChatPanel
                project={project}
                areaName={area?.name ?? ''}
                tasks={projectTasks}
                proposals={proposals}
                onSwitchBoard={() => switchTab('board')}
              />
            ) : tab === 'timeline' ? (
              <TimelinePanel />
            ) : tab === 'stage' ? (
              <StagePanel projectId={projectId} />
            ) : tab === 'git' ? (
              <GitTreePanel />
            ) : tab === 'research' ? (
              <ResearchPanel
                projectId={projectId}
                selectedResearchId={search.research ?? null}
                onSelectResearch={selectResearch}
              />
            ) : tab === 'attachments' ? (
              <AttachmentsPanel projectId={projectId} />
            ) : tab === 'local' ? (
              <LocalFilesPanel projectId={projectId} />
            ) : tab === 'calendar' ? (
              <CalendarPanel projectId={projectId} onOpen={openTask} />
            ) : tab === 'forms' ? (
              <FormsPanel projectId={projectId} onOpenTask={openTask} />
            ) : tab === 'proposals' ? (
              <ProposalsPanel
                projectId={projectId}
                proposals={proposals}
                proposalsLoaded={proposalsLoaded}
                selectedProposalId={search.proposal ?? null}
                onSelectProposal={selectProposal}
                onClearProposal={clearProposalSelection}
                onRefresh={refreshProposals}
                onOpenTask={openTask}
              />
            ) : tab === 'archive' ? (
              <ArchivePanel tasks={projectTasks} onOpen={openTask} />
            ) : tab === 'pending' ? (
              <PendingPanel tasks={projectTasks} onOpen={openTask} />
            ) : tab === 'list' ? (
              <ProjectListPanel
                tasks={activeTasks}
                onOpen={openTask}
                onSwitchBoard={() => switchTab('board')}
                onOpenForms={() => switchTab('forms')}
              />
            ) : (
              <section className="mt-2 min-h-0 flex-1 overflow-x-auto px-5 pb-4">
                <div className="flex h-full gap-3">
                  {COLUMNS.map((column) => {
                    const columnTasks = groups[column.status]
                    const capped =
                      column.status === 'completed' &&
                      !doneExpanded &&
                      columnTasks.length > DONE_PREVIEW
                    const cards = capped ? columnTasks.slice(0, DONE_PREVIEW) : columnTasks
                    return (
                      <div
                        key={column.status}
                        onDragOver={(event) => {
                          event.preventDefault()
                          setOverStatus(column.status)
                        }}
                        onDragLeave={(event) => {
                          if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                            setOverStatus(null)
                          }
                        }}
                        onDrop={(event) => dropOnColumn(column.status, event)}
                        className={cn(
                          'flex w-[17rem] shrink-0 flex-col rounded-2xl border border-border/70 bg-card/55 p-1.5 transition-colors',
                          overStatus === column.status && 'border-primary/40 bg-primary/5',
                        )}
                      >
                        <div className="flex items-center gap-2 px-2 py-1.5">
                          <span
                            className={cn(
                              'size-1.75 rounded-full',
                              STATUS_META[column.status].dotClass,
                            )}
                          />
                          <span className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase">
                            {tText(column.label)}
                          </span>
                          <span className="text-[11px] text-muted-foreground/70 tabular-nums">
                            {columnTasks.length}
                          </span>
                        </div>
                        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-0.5 pb-2">
                          {column.status === 'open' && (
                            <button
                              type="button"
                              onClick={() => setQuickAddOpen(true)}
                              className="mb-1 flex h-8 items-center justify-center gap-1 rounded-lg border border-dashed border-border/70 text-[11.5px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
                            >
                              <Plus className="size-3.5" />
                              {t('添加任务')}
                            </button>
                          )}
                          <AnimatePresence initial={false}>
                            {groupBoardTasks(cards).map((group) => {
                              if (group.proposalId === null) {
                                const task = group.tasks[0]
                                return (
                                  <KanbanCard
                                    key={task.id}
                                    task={task}
                                    dragging={draggingId === task.id}
                                    onOpen={openTask}
                                    onMove={moveTask}
                                    onToggle={toggleTask}
                                    onDragStart={startDrag}
                                    onDragEnd={endDrag}
                                  />
                                )
                              }
                              const proposal = proposalMap.get(group.proposalId)
                              const progress = proposalProgress(
                                projectTasks.filter(
                                  (task) => task.proposalId === group.proposalId,
                                ),
                              )
                              return (
                                <div
                                  key={`proposal:${group.proposalId}`}
                                  data-proposal-group={group.proposalId}
                                  className="rounded-xl border border-dashed border-border/45 bg-muted/10 p-1"
                                >
                                  <div className="flex items-center gap-1 px-1 pb-1 text-[10px] text-muted-foreground/75">
                                    <Layers className="size-2.5 shrink-0 opacity-70" />
                                    <span className="min-w-0 flex-1 truncate font-medium">
                                      {proposal?.title ?? t('提案')}
                                    </span>
                                    <span className="shrink-0 tabular-nums">
                                      {progress.done}/{progress.total}
                                    </span>
                                  </div>
                                  <div className="flex flex-col gap-1.5">
                                    {group.tasks.map((task) => (
                                      <KanbanCard
                                        key={task.id}
                                        task={task}
                                        dragging={draggingId === task.id}
                                        onOpen={openTask}
                                        onMove={moveTask}
                                        onToggle={toggleTask}
                                        onDragStart={startDrag}
                                        onDragEnd={endDrag}
                                      />
                                    ))}
                                  </div>
                                </div>
                              )
                            })}
                          </AnimatePresence>
                          {columnTasks.length === 0 && (
                            <p className="px-1.5 py-8 text-center text-[11px] text-muted-foreground/55">
                              {column.status === 'open'
                                ? t('拖放卡片到这里')
                                : column.status === 'in_progress'
                                  ? t('开始一项待办后出现在这里')
                                  : column.status === 'review'
                                    ? t('Agent 完成后会进入待评审，等待人类评审')
                                    : t('完成的任务会归档到这里')}
                            </p>
                          )}
                          {column.status === 'completed' && columnTasks.length > DONE_PREVIEW && (
                            <button
                              type="button"
                              onClick={() => setDoneExpanded((value) => !value)}
                              className="mx-auto mt-1 rounded-lg px-3 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              {doneExpanded
                                ? t('收起已完成')
                                : t('展开其余 {{n}} 项', { n: columnTasks.length - DONE_PREVIEW })}
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}
            </Suspense>
          </motion.div>
        </AnimatePresence>
      </main>

      {(tab === 'overview' ||
        tab === 'board' ||
        tab === 'calendar' ||
        tab === 'forms' ||
        tab === 'proposals' ||
        tab === 'list' ||
        tab === 'archive' ||
        tab === 'pending') &&
        selectedTask !== undefined && (
        <TaskDetail
          key={selectedTask.id}
          task={selectedTask}
          onClose={closeTask}
          onExpand={(task) => setExpandedTaskId(task.id)}
        />
      )}

      {quickAddOpen && (
        <Suspense fallback={null}>
          <TaskFormDialog
            key="quick-add"
            defaultProjectId={projectId}
            quick
            onClose={() => setQuickAddOpen(false)}
          />
        </Suspense>
      )}

      {expandedTaskId !== null &&
        (() => {
          const expanded = tasks.find((task) => task.id === expandedTaskId)
          if (expanded === undefined) return null
          return (
            <Suspense key={expanded.id} fallback={null}>
              <TaskFormDialog
                defaultProjectId={projectId}
                task={expanded}
                onClose={() => setExpandedTaskId(null)}
              />
            </Suspense>
          )
        })()}
    </div>
  )
}
