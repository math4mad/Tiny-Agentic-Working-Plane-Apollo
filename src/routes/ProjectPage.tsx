/**
 * 项目主页：摘要指标 + 可配置页签（默认 Overview 与 Board，其余通过 + 手动添加）。
 */
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, Layers, Plus } from 'lucide-react'
import { CardStack } from '@/components/CardStack'
import { TaskDetail } from '@/components/TaskDetail'
import { COLUMNS, DONE_PREVIEW, KanbanCard, ProgressRing, Stat } from '@/components/project/ProjectBoardParts'
import { ProjectTabBar } from '@/components/project/ProjectTabBar'
import { ProjectViewSwitcher } from '@/components/project/ProjectViewSwitcher'
import { DefaultViewGuide } from '@/components/project/DefaultViewGuide'
import { ProjectBranchBar } from '@/components/project/ProjectBranchBar'
import { OpenCodeUsageChip } from '@/components/project/OpenCodeUsageChip'
import { TaskViewBar } from '@/components/TaskViewBar'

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
const RunsPanel = lazy(() =>
  import('@/components/project/RunsPanel').then((module) => ({ default: module.RunsPanel })),
)
const ProposalsPanel = lazy(() =>
  import('@/components/project/ProposalsPanel').then((module) => ({ default: module.ProposalsPanel })),
)
const ModulesPanel = lazy(() =>
  import('@/components/project/ModulesPanel').then((module) => ({ default: module.ModulesPanel })),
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
const ReferencesPanel = lazy(() =>
  import('@/components/project/ReferencesPanel').then((module) => ({
    default: module.ReferencesPanel,
  })),
)
const RetroPanel = lazy(() =>
  import('@/components/project/RetroPanel').then((module) => ({ default: module.RetroPanel })),
)
const TriagePanel = lazy(() =>
  import('@/components/project/LinearPanels').then((module) => ({ default: module.TriagePanel })),
)
const AutomationsPanel = lazy(() =>
  import('@/components/project/LinearPanels').then((module) => ({ default: module.AutomationsPanel })),
)
const InsightsPanel = lazy(() =>
  import('@/components/project/LinearPanels').then((module) => ({ default: module.InsightsPanel })),
)
const DocumentsPanel = lazy(() =>
  import('@/components/project/LinearPanels').then((module) => ({ default: module.DocumentsPanel })),
)
const RagPanel = lazy(() =>
  import('@/components/project/RagPanel').then((module) => ({ default: module.RagPanel })),
)
const ReviewQueuePanel = lazy(() =>
  import('@/components/project/LinearPanels').then((module) => ({ default: module.ReviewQueuePanel })),
)
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { fetchProposals } from '@/api/proposals'
import { fetchProjectMilestones } from '@/api/milestones'
import { fetchProjectModules } from '@/api/modules'
import { fetchProjectCycles } from '@/api/cycles'
import { recordTaskClick } from '@/api/taskEngagement'
import { isProjectTabId, type ProjectTabId } from '@/domain/projectTabs'
import {
  groupStatusStacksByStatus,
  type StatusCardStack,
} from '@/domain/cardStack'
import {
  applyTaskView,
  parseTaskViewSearch,
  serializeTaskViewSearch,
  type TaskViewQueryState,
} from '@/domain/savedView'
import type { Milestone } from '@/domain/milestone'
import type { Module } from '@/domain/module'
import type { Cycle } from '@/domain/cycle'
import {
  proposalProgress,
  type Proposal,
} from '@/domain/proposal'
import type { Task, TaskStatus } from '@/domain/task'
import { summarizeProject, tasksForProject } from '@/domain/workspace'
import { STATUS_META } from '@/lib/taskMeta'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { useProjectTabs } from '@/hooks/useProjectTabs'
import { useProjectDefaultView } from '@/hooks/useProjectDefaultView'
import { todoActions } from '@/store/todoSlice'
import { selectAllTasks, selectSync } from '@/store/todoSelectors'
import {
  selectAreaById,
  selectProjectById,
} from '@/store/workspaceSelectors'

/** 把 URL 里的 tab 参数收敛到合法值；未命中时由可见页签列表决定回落项。 */
function toTabId(raw: string | undefined): ProjectTabId | null {
  return isProjectTabId(raw) ? raw : null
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
  /** 正在为哪张任务卡添加关联子卡（打开创建表单）。 */
  const [childParentTask, setChildParentTask] = useState<Task | null>(null)
  /** 看板中已展开的关联卡片堆（以顶层父卡 id 为 key）。 */
  const [expandedTaskStacks, setExpandedTaskStacks] = useState<Set<string>>(() => new Set())
  /** 看板列纵向滚动位置：避免验收 / 更新任务触发重排或 layout 动画时滚回顶部。 */
  const boardColumnRefs = useRef<Partial<Record<TaskStatus, HTMLDivElement | null>>>({})
  const boardScrollTops = useRef<Record<TaskStatus, number>>({
    open: 0,
    in_progress: 0,
    review: 0,
    completed: 0,
  })
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [proposalsLoaded, setProposalsLoaded] = useState(false)
  const [milestones, setMilestones] = useState<Milestone[]>([])
  const [modules, setModules] = useState<Module[]>([])
  const [cycles, setCycles] = useState<Cycle[]>([])
  const { tabs: visibleTabs, addTab, removeTab, moveTab, reorderTabs } = useProjectTabs(projectId)
  const { defaultView, guideSeen, setDefaultView, markGuideSeen } = useProjectDefaultView(projectId)
  const [guideDismissed, setGuideDismissed] = useState(false)
  const viewState = useMemo(
    () =>
      parseTaskViewSearch({ f: search.f, g: search.g, s: search.s, layout: search.layout }),
    [search.f, search.g, search.s, search.layout],
  )
  const hasViewParams =
    search.f !== undefined || search.g !== undefined || search.s !== undefined || search.layout !== undefined
  const viewSearchFields = useMemo(
    () => ({
      ...(search.f !== undefined ? { f: search.f } : {}),
      ...(search.g !== undefined ? { g: search.g } : {}),
      ...(search.s !== undefined ? { s: search.s } : {}),
      ...(search.layout !== undefined ? { layout: search.layout } : {}),
    }),
    [search.f, search.g, search.s, search.layout],
  )

  const refreshModules = useCallback((): void => {
    void fetchProjectModules(projectId)
      .then((items) => setModules(items))
      .catch(() => undefined)
  }, [projectId])

  useEffect(() => {
    let alive = true
    refreshModules()
    void fetchProjectCycles(projectId)
      .then((items) => {
        if (alive) setCycles(items)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [projectId, refreshModules])

  useEffect(() => {
    let alive = true
    void fetchProjectMilestones(projectId)
      .then((items) => {
        if (alive) setMilestones(items)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [projectId])

  const handleViewChange = (next: TaskViewQueryState): void => {
    const params = new URLSearchParams(serializeTaskViewSearch(next))
    const desiredTab: ProjectTabId =
      next.layout === 'list'
        ? 'list'
        : next.layout === 'board'
          ? 'board'
          : (toTabId(search.tab) ?? 'board')
    if (desiredTab === 'list' && !visibleTabs.includes('list')) addTab('list')
    if (desiredTab === 'board' && !visibleTabs.includes('board')) addTab('board')
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: {
        tab: desiredTab,
        ...(search.proposal !== undefined ? { proposal: search.proposal } : {}),
        ...(search.research !== undefined ? { research: search.research } : {}),
        ...(params.get('f') !== null ? { f: params.get('f') as string } : {}),
        ...(params.get('g') !== null ? { g: params.get('g') as string } : {}),
        ...(params.get('s') !== null ? { s: params.get('s') as string } : {}),
        ...(params.get('layout') !== null ? { layout: params.get('layout') as string } : {}),
      },
    })
  }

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

  // 深链（例如 Saved View 的列表 / 看板视图）请求的页签被隐藏时自动补回。
  useEffect(() => {
    const requested = toTabId(search.tab)
    if (requested !== null && !visibleTabs.includes(requested)) {
      addTab(requested)
    }
  }, [search.tab, visibleTabs, addTab])

  // 默认视图页签被隐藏时自动补回，确保无 tab 的链接回落到用户默认视图。
  useEffect(() => {
    if (defaultView !== null && !visibleTabs.includes(defaultView)) {
      addTab(defaultView)
    }
  }, [defaultView, visibleTabs, addTab])

  const proposalMap = useMemo(
    () => new Map(proposals.map((proposal) => [proposal.id, proposal])),
    [proposals],
  )

  const projectTasks = tasksForProject(tasks, projectId)
  // 任务状态 / 版本 / 验收结论变化时重新派生 Review 队列（完成或验收后自动更新视图）。
  const reviewQueueRefreshKey = projectTasks
    .map(
      (task) =>
        `${task.id}:${task.status}:${task.reviewStatus}:${task.version}:${task.updatedAt}`,
    )
    .join('|')
  const filteredProjectTasks = hasViewParams ? applyTaskView(projectTasks, viewState) : projectTasks
  // Pending 任务不进入活跃看板 / 列表，只在 Pending 页签呈现；已完成项仍可进入归档与看板。
  const activeTasks = filteredProjectTasks.filter(
    (task) => task.bucket !== 'pending' || task.status === 'completed',
  )
  const summary = summarizeProject(projectTasks)
  // 方案一：关联卡组按跨状态聚合归属看板列，避免中间态把整组拆散到不同列。
  const boardStacksByStatus = groupStatusStacksByStatus(activeTasks)
  // 看板列内容变化签名（任务状态 / 版本 / 排序字段变化时触发滚动位置恢复）。
  const boardLayoutSignature = activeTasks
    .map((task) => `${task.id}:${task.status}:${task.version}:${task.parentId ?? ''}:${task.pinned ? 1 : 0}:${task.dueDate ?? ''}:${task.bucket}`)
    .join('|')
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
        : defaultView !== null && visibleTabs.includes(defaultView)
          ? defaultView
          : (visibleTabs[0] ?? 'overview')

  // 布局与当前 Board / List 页签保持一致：直接切换页签时同步 layout，反之 layout 决定页签。
  const layoutFromTab =
    tab === 'board' ? 'board' : tab === 'list' ? 'list' : viewState.layout
  const effectiveViewState: TaskViewQueryState = {
    ...viewState,
    layout: layoutFromTab,
  }

  // 验收 / 状态更新会触发看板重渲染与 layout 动画；在 DOM 提交后恢复各列滚动位置，
  // 配合列容器上的 motion `layoutScroll` 防止待评审栏滚回顶部。
  useLayoutEffect(() => {
    if (tab !== 'board') return
    for (const status of ['open', 'in_progress', 'review', 'completed'] as const) {
      const element = boardColumnRefs.current[status]
      const saved = boardScrollTops.current[status]
      if (element !== null && element !== undefined && Math.abs(element.scrollTop - saved) > 0.5) {
        element.scrollTop = saved
      }
    }
  }, [tab, boardLayoutSignature])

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

  const openTask = (id: string): void => {
    // Human 点击任务卡：记录点击（失败不阻塞打开），返回值用于立即刷新卡片上的 Human 点击数。
    void recordTaskClick(id)
      .then((engagement) => {
        dispatch(todoActions.engagementUpdated({ taskId: id, engagement }))
      })
      .catch(() => undefined)
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: { ...viewSearchFields, task: id, tab: proposalDeepLink ? 'proposals' : search.tab },
    })
  }

  const closeTask = (): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: { ...viewSearchFields, tab: proposalDeepLink ? 'proposals' : search.tab },
    })
  }

  const selectProposal = (proposalId: string): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: { ...viewSearchFields, tab: 'proposals', proposal: proposalId },
    })
  }

  const clearProposalSelection = (): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: { ...viewSearchFields, tab: 'proposals' },
    })
  }

  const selectResearch = (researchId: string | null): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: researchId === null ? { ...viewSearchFields, tab: 'research' } : { ...viewSearchFields, tab: 'research', research: researchId },
    })
  }

  const switchTab = (next: ProjectTabId): void => {
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      // 显式写入 tab：页签可重排后，无 tab 的 URL 会回落到当前第一个可见页签。
      search: {
        ...viewSearchFields,
        ...(next === 'board' || next === 'list' ? { layout: next } : {}),
        tab: next,
      },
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

  const toggleTaskStack = (rootId: string, next: boolean): void => {
    setExpandedTaskStacks((current) => {
      const set = new Set(current)
      if (next) set.add(rootId)
      else set.delete(rootId)
      return set
    })
  }

  const renderTaskCard = (task: Task): ReactNode => (
    <KanbanCard
      key={task.id}
      task={task}
      dragging={draggingId === task.id}
      onOpen={openTask}
      onMove={moveTask}
      onToggle={toggleTask}
      onDragStart={startDrag}
      onDragEnd={endDrag}
      onAddChild={setChildParentTask}
    />
  )

  // 关联卡组作为容器卡渲染：整组位于聚合状态列，子卡保留各自状态并在堆内展开/操作。
  const renderTaskStack = (stack: StatusCardStack<Task>): ReactNode => {
    const allTasks = [stack.root, ...stack.children]
    const meta =
      stack.stats.total > 1
        ? `${stack.stats.completed}/${stack.stats.total} ${tText('完成')}`
        : undefined
    const statusSummary = [
      stack.stats.byStatus.open > 0 ? `${stack.stats.byStatus.open} ${tText('待办')}` : null,
      stack.stats.byStatus.in_progress > 0 ? `${stack.stats.byStatus.in_progress} ${tText('进行中')}` : null,
      stack.stats.byStatus.review > 0 ? `${stack.stats.byStatus.review} ${tText('待评审')}` : null,
      stack.stats.byStatus.completed > 0 ? `${stack.stats.byStatus.completed} ${tText('已完成')}` : null,
    ]
      .filter((item): item is string => item !== null)
      .join(' · ')
    return (
      <div key={`stack:${stack.root.id}`} title={`${tText('关联卡组')}：${statusSummary}`}>
        <CardStack
          stackId={`task:${stack.root.id}`}
          count={allTasks.length}
          expanded={expandedTaskStacks.has(stack.root.id)}
          onToggle={(next) => toggleTaskStack(stack.root.id, next)}
          front={renderTaskCard(stack.root)}
          meta={meta}
        >
          {stack.children.map(renderTaskCard)}
        </CardStack>
      </div>
    )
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
              <OpenCodeUsageChip usage={project.opencodeUsage} />
              <p className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
                {area?.name ?? t('未分组')}
                {project.description.length > 0 && ` · ${project.description}`}
              </p>
            </div>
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

          <ProjectBranchBar project={project} />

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
        </header>

        <ProjectTabBar
          tabs={visibleTabs}
          active={tab}
          onSelect={switchTab}
          onAdd={addAndOpenTab}
          onRemove={removeVisibleTab}
          onMove={moveTab}
          onReorder={reorderTabs}
          rightSlot={<ProjectViewSwitcher active={tab} onSelect={(view) => switchTab(view)} />}
        />

        {(tab === 'board' || tab === 'list') && (
          <div className="mt-2 px-7">
            <TaskViewBar
              state={effectiveViewState}
              onChange={handleViewChange}
              projectId={projectId}
              tags={[...new Set(projectTasks.flatMap((task) => task.tags))].sort((a, b) => a.localeCompare(b))}
              milestones={milestones.map((milestone) => ({ id: milestone.id, title: milestone.title }))}
              cycles={cycles.map((cycle) => ({ id: cycle.id, title: cycle.title }))}
              modules={modules.map((module) => ({ id: module.id, title: module.title }))}
            />
          </div>
        )}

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
                onAddChildTask={setChildParentTask}
                expandedStackIds={expandedTaskStacks}
                onToggleStack={toggleTaskStack}
              />
            ) : tab === 'runs' ? (
              <RunsPanel projectId={projectId} tasks={projectTasks} />
            ) : tab === 'timeline' ? (
              <TimelinePanel projectId={projectId} />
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
            ) : tab === 'references' ? (
              <ReferencesPanel projectId={projectId} />
            ) : tab === 'retro' ? (
              <RetroPanel projectId={projectId} />
            ) : tab === 'triage' ? (
              <TriagePanel projectId={projectId} />
            ) : tab === 'automations' ? (
              <AutomationsPanel projectId={projectId} />
            ) : tab === 'insights' ? (
              <InsightsPanel projectId={projectId} />
            ) : tab === 'documents' ? (
              <DocumentsPanel projectId={projectId} />
            ) : tab === 'rag' ? (
              <RagPanel projectId={projectId} />
            ) : tab === 'review' ? (
              <ReviewQueuePanel projectId={projectId} onOpenTask={openTask} refreshKey={reviewQueueRefreshKey} />
            ) : tab === 'attachments' ? (
              <AttachmentsPanel projectId={projectId} />
            ) : tab === 'local' ? (
              <LocalFilesPanel projectId={projectId} />
            ) : tab === 'calendar' ? (
              <CalendarPanel projectId={projectId} onOpen={openTask} />
            ) : tab === 'forms' ? (
              <FormsPanel projectId={projectId} onOpenTask={openTask} />
            ) : tab === 'modules' ? (
              <ModulesPanel
                projectId={projectId}
                tasks={projectTasks}
                onOpenTask={openTask}
                onChanged={refreshModules}
              />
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
              <ArchivePanel
                tasks={projectTasks}
                onOpen={openTask}
                onAddChildTask={setChildParentTask}
              />
            ) : tab === 'pending' ? (
              <PendingPanel
                tasks={projectTasks}
                onOpen={openTask}
                onAddChildTask={setChildParentTask}
              />
            ) : tab === 'list' ? (
              <ProjectListPanel
                tasks={activeTasks}
                viewState={hasViewParams ? effectiveViewState : undefined}
                onOpen={openTask}
                onSwitchBoard={() => switchTab('board')}
                onOpenForms={() => switchTab('forms')}
                onAddChildTask={setChildParentTask}
                expandedStackIds={expandedTaskStacks}
                onToggleStack={toggleTaskStack}
              />
            ) : (
              <motion.section
                layoutScroll
                className="board-scroll mt-2 min-h-0 flex-1 overflow-x-auto px-5 pb-4"
              >
                <div className="flex h-full gap-3">
                  {COLUMNS.map((column) => {
                    const allStacks = boardStacksByStatus[column.status]
                    const columnTaskCount = allStacks.reduce((sum, stack) => sum + stack.stats.total, 0)
                    const visibleStacks: StatusCardStack<Task>[] = []
                    let visibleTaskCount = 0
                    for (const stack of allStacks) {
                      if (
                        column.status === 'completed' &&
                        !doneExpanded &&
                        visibleStacks.length > 0 &&
                        visibleTaskCount + stack.stats.total > DONE_PREVIEW
                      ) {
                        break
                      }
                      visibleStacks.push(stack)
                      visibleTaskCount += stack.stats.total
                    }
                    const hasHiddenCompleted =
                      column.status === 'completed' && visibleStacks.length < allStacks.length
                    // 每列内按根卡 proposalId 聚合提案分组（组内关联卡堆保持整体不拆散）。
                    const entries: Array<{ key: string; proposalId: string | null; stacks: StatusCardStack<Task>[] }> = []
                    const proposalEntries = new Map<string, { key: string; proposalId: string | null; stacks: StatusCardStack<Task>[] }>()
                    for (const stack of visibleStacks) {
                      const proposalId =
                        stack.root.proposalId ??
                        stack.children.find((child) => child.proposalId !== null)?.proposalId ??
                        null
                      if (proposalId === null) {
                        entries.push({ key: `stack:${stack.root.id}`, proposalId: null, stacks: [stack] })
                        continue
                      }
                      const existing = proposalEntries.get(proposalId)
                      if (existing !== undefined) existing.stacks.push(stack)
                      else {
                        const entry = { key: `proposal:${proposalId}`, proposalId, stacks: [stack] }
                        proposalEntries.set(proposalId, entry)
                        entries.push(entry)
                      }
                    }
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
                            {columnTaskCount}
                          </span>
                        </div>
                        <motion.div
                          layoutScroll
                          ref={(element) => {
                            boardColumnRefs.current[column.status] = element
                          }}
                          onScroll={(event) => {
                            boardScrollTops.current[column.status] = event.currentTarget.scrollTop
                          }}
                          className="board-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pt-0.5 pr-2 pb-2 pl-0.5"
                        >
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
                            {entries.map((entry) => {
                              if (entry.proposalId === null) {
                                return renderTaskStack(entry.stacks[0])
                              }
                              const proposal = proposalMap.get(entry.proposalId)
                              const progress = proposalProgress(
                                projectTasks.filter(
                                  (task) => task.proposalId === entry.proposalId,
                                ),
                              )
                              return (
                                <div
                                  key={entry.key}
                                  data-proposal-group={entry.proposalId}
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
                                  <div className="flex flex-col gap-2">
                                    {entry.stacks.map(renderTaskStack)}
                                  </div>
                                </div>
                              )
                            })}
                          </AnimatePresence>
                          {columnTaskCount === 0 && (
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
                          {hasHiddenCompleted && (
                            <button
                              type="button"
                              onClick={() => setDoneExpanded((value) => !value)}
                              className="mx-auto mt-1 rounded-lg px-3 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              {doneExpanded
                                ? t('收起已完成')
                                : t('展开其余 {{n}} 项', { n: columnTaskCount - visibleTaskCount })}
                            </button>
                          )}
                        </motion.div>
                      </div>
                    )
                  })}
                </div>
              </motion.section>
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
        tab === 'modules' ||
        tab === 'list' ||
        tab === 'review' ||
        tab === 'archive' ||
        tab === 'pending') &&
        selectedTask !== undefined && (
        <TaskDetail
          key={selectedTask.id}
          task={selectedTask}
          onClose={closeTask}
          onExpand={(task) => setExpandedTaskId(task.id)}
          onAddChild={setChildParentTask}
          onOpenRelated={openTask}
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

      {childParentTask !== null && (
        <Suspense key={`child:${childParentTask.id}`} fallback={null}>
          <TaskFormDialog
            defaultProjectId={childParentTask.projectId ?? projectId}
            parentTask={childParentTask}
            onClose={() => setChildParentTask(null)}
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
      {search.tab === undefined && defaultView === null && !guideSeen && !guideDismissed && (
        <DefaultViewGuide
          onSkip={() => {
            markGuideSeen()
            setGuideDismissed(true)
          }}
          onConfirm={(view) => {
            if (!visibleTabs.includes(view)) addTab(view)
            setDefaultView(view)
            markGuideSeen()
            setGuideDismissed(true)
            switchTab(view)
          }}
        />
      )}
    </div>
  )
}
