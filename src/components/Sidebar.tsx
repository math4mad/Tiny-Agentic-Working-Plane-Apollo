/**
 * 左侧导航栏：智能视图、标签、Area/项目入口与外观设置。
 */
import { useMemo, useState } from 'react'
import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { motion } from 'motion/react'
import {
  BarChart3,
  Briefcase,
  CalendarDays,
  Flag,
  CheckCircle2,
  Clock3,
  Database,
  Folder,
  FolderPlus,
  Gauge,
  Inbox,
  Layers,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Repeat,
  Settings,
  Star,
  Trash2,
  Archive,
  type LucideIcon,
} from 'lucide-react'
import { InboxNavLink } from '@/components/InboxNavLink'
import { SavedViewsNav } from '@/components/SavedViewsNav'
import { UserMenu } from '@/components/UserMenu'
import { ScrollArea } from '@/components/ui/scroll-area'
import { WorkspaceDialog, type WorkspaceDialogMode } from '@/components/WorkspaceDialog'
import { useT } from '@/i18n'
import { todayIso } from '@/domain/date'
import { DEFAULT_TAGS } from '@/domain/tags'
import { VIEW_IDS, VIEW_META, isViewId, viewCounts, type ViewId } from '@/domain/views'
import type { Project } from '@/domain/workspace'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { selectAllTasks } from '@/store/todoSelectors'
import { uiActions } from '@/store/uiSlice'
import { selectAreas, selectProjects, selectWorkspaceName } from '@/store/workspaceSelectors'

/** 视图图标映射；图标只是装饰，不参与语义。 */
export const VIEW_ICONS: Record<ViewId, LucideIcon> = {
  inbox: Inbox,
  today: Star,
  upcoming: CalendarDays,
  anytime: Layers,
  someday: Archive,
  pending: Clock3,
  logbook: CheckCircle2,
}

/** 每个视图图标的颜色，对应 Things 侧栏的多彩列表图标。 */
export const VIEW_ICON_CLASS: Record<ViewId, string> = {
  inbox: 'text-list-inbox',
  today: 'text-list-today',
  upcoming: 'text-list-upcoming',
  anytime: 'text-list-anytime',
  someday: 'text-list-someday',
  pending: 'text-list-pending',
  logbook: 'text-list-logbook',
}

/** 悬停滑动指示器的弹簧参数（参照 Tiny-Todo 的 sidebar-active）。 */
const SIDEBAR_SPRING = { type: 'spring', stiffness: 520, damping: 38 } as const

/** 单个导航项：高亮背景用共享 layoutId 在选项之间滑动。 */
function SidebarLink({
  view,
  count,
  active,
  collapsed,
}: {
  view: ViewId
  count: number
  active: boolean
  collapsed: boolean
}) {
  const Icon = VIEW_ICONS[view]
  const { tText } = useT()
  const label = tText(VIEW_META[view].label)
  const accessibleLabel = count > 0 ? `${label} · ${count}` : label
  return (
    <Link
      to="/$view"
      params={{ view }}
      search={{}}
      title={collapsed ? accessibleLabel : undefined}
      aria-label={collapsed ? accessibleLabel : undefined}
      className={cn(
        'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground data-[status=active]:font-medium data-[status=active]:text-sidebar-accent-foreground',
        collapsed
          ? 'h-9 w-full justify-center px-0'
          : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
      )}
    >
      {active && (
        <motion.span
          layoutId="sidebar-active"
          className="absolute inset-0 rounded-[7px] bg-sidebar-accent"
          transition={SIDEBAR_SPRING}
        />
      )}
      <Icon className={cn('relative size-4 shrink-0', VIEW_ICON_CLASS[view])} strokeWidth={2.2} />
      {!collapsed && <span className="relative truncate">{label}</span>}
      {!collapsed &&
        count > 0 &&
        (view === 'today' ? (
          <span className="relative ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-flag px-1 text-[10px] font-semibold text-white tabular-nums">
            {count}
          </span>
        ) : (
          <span className="relative ml-auto text-[11px] text-muted-foreground tabular-nums">
            {count}
          </span>
        ))}
      {collapsed && count > 0 && (
        <span
          aria-hidden="true"
          className={cn(
            'absolute top-1.5 right-1.5 size-1.5 rounded-full',
            view === 'today' ? 'bg-flag' : 'bg-primary/70',
          )}
        />
      )}
    </Link>
  )
}

/** 项目入口。 */
function ProjectLink({
  project,
  active,
  collapsed,
}: {
  project: Project
  active: boolean
  collapsed: boolean
}) {
  return (
    <Link
      to="/projects/$projectId"
      params={{ projectId: project.id }}
      search={{}}
      title={collapsed ? project.name : undefined}
      aria-label={collapsed ? project.name : undefined}
      className={cn(
        'relative flex items-center rounded-[7px] text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground data-[status=active]:font-medium data-[status=active]:text-sidebar-accent-foreground',
        collapsed
          ? 'h-9 w-full justify-center px-0'
          : 'h-7 gap-2 px-2.5 text-[12.5px]',
      )}
    >
      {active && (
        <motion.span
          layoutId="sidebar-active"
          className="absolute inset-0 rounded-[7px] bg-sidebar-accent"
          transition={SIDEBAR_SPRING}
        />
      )}
      <Folder className="relative size-3.5 shrink-0 text-muted-foreground/80" strokeWidth={2.2} />
      {!collapsed && <span className="relative truncate">{project.name}</span>}
    </Link>
  )
}

/** 标签入口：点击后给当前视图加上 `?tag=` 过滤。 */
function TagLink({
  name,
  emoji,
  dotClass,
  count,
  view,
  active,
}: {
  name: string
  emoji: string
  dotClass: string
  count: number
  view: ViewId
  active: boolean
}) {
  return (
    <Link
      to="/$view"
      params={{ view }}
      search={{ tag: name }}
      className={cn(
        'relative flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[12.5px] text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
        active && 'font-medium text-sidebar-accent-foreground',
      )}
    >
      {active && (
        <motion.span
          layoutId="sidebar-tag-active"
          className="absolute inset-0 rounded-[7px] bg-sidebar-accent"
          transition={SIDEBAR_SPRING}
        />
      )}
      <span className={cn('relative size-1.5 shrink-0 rounded-full', dotClass)} />
      <span className="relative w-5 shrink-0 text-center text-[13px] leading-none">{emoji}</span>
      <span className="relative truncate">{name}</span>
      {count > 0 && (
        <span className="relative ml-auto text-[10.5px] text-muted-foreground tabular-nums">
          {count}
        </span>
      )}
    </Link>
  )
}

/** 左侧导航栏：智能视图 + Area/项目 + 底部 Agent 与外观。 */
export function Sidebar() {
  const { t, tText } = useT()
  const tasks = useAppSelector(selectAllTasks)
  const areas = useAppSelector(selectAreas)
  const projects = useAppSelector(selectProjects)
  const workspaceName = useAppSelector(selectWorkspaceName)
  const counts = viewCounts(tasks, todayIso())
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const collapsed = useAppSelector((state) => state.ui.sidebarCollapsed)
  const [dialog, setDialog] = useState<WorkspaceDialogMode | null>(null)
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const activeTag = useRouterState(
    { select: (state) => (state.location.search as { tag?: string }).tag ?? null },
  )
  const isProjectRoute = pathname.startsWith('/projects')
  const rawView = isProjectRoute ? '' : pathname.slice(1)
  const activeView: ViewId | null = isViewId(rawView) ? rawView : null
  const currentView: ViewId = activeView ?? 'today'
  const normalizedPath = pathname.replace(/\/+$/, '')

  /** 默认标签 + 任务里出现的自定义标签，附未完成计数。 */
  const tagRows = useMemo(() => {
    const countsByTag = new Map<string, number>(DEFAULT_TAGS.map((tag) => [tag.name, 0]))
    for (const task of tasks) {
      if (task.status === 'completed') continue
      for (const raw of task.tags) {
        const known = DEFAULT_TAGS.find((tag) => tag.name.toLowerCase() === raw.toLowerCase())
        const name = known?.name ?? raw
        countsByTag.set(name, (countsByTag.get(name) ?? 0) + 1)
      }
    }

    const defaults = DEFAULT_TAGS.map((tag) => ({ ...tag, count: countsByTag.get(tag.name) ?? 0 }))
    const extras = [...countsByTag.keys()]
      .filter((name) => !DEFAULT_TAGS.some((tag) => tag.name === name))
      .map((name) => ({
        name,
        emoji: '🏷️',
        dotClass: 'bg-muted-foreground/40',
        count: countsByTag.get(name) ?? 0,
      }))
    return [...defaults, ...extras]
  }, [tasks])

  // 项目分支通过主项目的分支切换器访问，不作为独立顶层项目平铺在侧栏。
  const rootProjects = projects.filter((project) => (project.kind ?? 'main') !== 'branch')
  const ungrouped = rootProjects.filter(
    (project) => project.areaId === null || !areas.some((area) => area.id === project.areaId),
  )

  const toggleCollapsed = (): void => {
    dispatch(uiActions.sidebarCollapsedToggled())
  }

  return (
    <aside
      className={cn(
        'flex shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-out',
        collapsed ? 'w-[52px]' : 'w-59',
      )}
    >
      {/* 无边框桌面窗口：顶部留出 44px 拖拽区，避开左上角红绿灯按钮。 */}
      <div data-tiny-drag className="h-11 shrink-0" />
      {collapsed ? (
        <div data-tiny-drag className="flex flex-col items-center gap-1.5 px-2 pt-0.5 pb-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <CheckCircle2 className="size-4.5" strokeWidth={2.4} />
          </div>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={t('展开侧栏')}
            title={t('展开侧栏')}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <PanelLeftOpen className="size-3.5" />
          </button>
        </div>
      ) : (
        <div data-tiny-drag className="flex items-center gap-2.5 px-4 pt-0.5 pb-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <CheckCircle2 className="size-4.5" strokeWidth={2.4} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13.5px] leading-tight font-semibold">Working Plane</p>
            <p className="mt-0.5 truncate text-[10.5px] text-muted-foreground/75">
              {workspaceName.length > 0 ? workspaceName : t('Human · Agent 协作工作台')}
            </p>
          </div>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={t('收起侧栏')}
            title={t('收起侧栏')}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <PanelLeftClose className="size-3.5" />
          </button>
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1 px-2">
        <nav className={cn('flex flex-col', collapsed ? 'gap-0.5' : 'gap-px pb-2')}>
          <InboxNavLink collapsed={collapsed} />
          <div className="my-1 border-t border-sidebar-border/70" />
          {VIEW_IDS.map((view) => (
            <SidebarLink
              key={view}
              view={view}
              count={counts[view]}
              active={activeView === view}
              collapsed={collapsed}
            />
          ))}
        </nav>

        <SavedViewsNav collapsed={collapsed} />

        <Link
          to="/workload"
          title={collapsed ? tText('工作负荷') : undefined}
          aria-label={collapsed ? tText('工作负荷') : undefined}
          className={cn(
            'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed ? 'mt-1 h-9 w-full justify-center px-0' : 'mt-1 h-8 gap-2.5 px-2.5 text-[13.5px]',
            pathname === '/workload' && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
          )}
        >
          <Gauge className="size-4 shrink-0 text-primary" strokeWidth={2.2} />
          {!collapsed && <span className="truncate">{tText('工作负荷')}</span>}
        </Link>
        <Link
          to="/templates"
          title={collapsed ? tText('项目模板库') : undefined}
          aria-label={collapsed ? tText('项目模板库') : undefined}
          className={cn(
            'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed ? 'h-9 w-full justify-center px-0' : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
            pathname === '/templates' && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
          )}
        >
          <Layers className="size-4 shrink-0 text-primary" strokeWidth={2.2} />
          {!collapsed && <span className="truncate">{tText('项目模板库')}</span>}
        </Link>
        <Link
          to="/portfolio"
          title={collapsed ? tText('组合视图') : undefined}
          aria-label={collapsed ? tText('组合视图') : undefined}
          className={cn(
            'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed ? 'h-9 w-full justify-center px-0' : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
            pathname === '/portfolio' && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
          )}
        >
          <Briefcase className="size-4 shrink-0 text-primary" strokeWidth={2.2} />
          {!collapsed && <span className="truncate">{tText('组合视图')}</span>}
        </Link>
        <Link
          to="/goals"
          title={collapsed ? tText('Goals / OKR') : undefined}
          aria-label={collapsed ? tText('Goals / OKR') : undefined}
          className={cn(
            'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed ? 'h-9 w-full justify-center px-0' : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
            pathname === '/goals' && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
          )}
        >
          <Flag className="size-4 shrink-0 text-primary" strokeWidth={2.2} />
          {!collapsed && <span className="truncate">{tText('Goals / OKR')}</span>}
        </Link>
        <Link
          to="/dashboards"
          title={collapsed ? tText('Dashboards') : undefined}
          aria-label={collapsed ? tText('Dashboards') : undefined}
          className={cn(
            'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed ? 'h-9 w-full justify-center px-0' : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
            pathname === '/dashboards' && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
          )}
        >
          <BarChart3 className="size-4 shrink-0 text-primary" strokeWidth={2.2} />
          {!collapsed && <span className="truncate">{tText('Dashboards')}</span>}
        </Link>
        <Link
          to="/records"
          title={collapsed ? tText('Tables / Records') : undefined}
          aria-label={collapsed ? tText('Tables / Records') : undefined}
          className={cn(
            'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed ? 'h-9 w-full justify-center px-0' : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
            pathname === '/records' && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
          )}
        >
          <Database className="size-4 shrink-0 text-primary" strokeWidth={2.2} />
          {!collapsed && <span className="truncate">{tText('Tables / Records')}</span>}
        </Link>
        <Link
          to="/meetings"
          title={collapsed ? tText('AI Meetings') : undefined}
          aria-label={collapsed ? tText('AI Meetings') : undefined}
          className={cn(
            'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed ? 'h-9 w-full justify-center px-0' : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
            pathname === '/meetings' && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
          )}
        >
          <Mic className="size-4 shrink-0 text-primary" strokeWidth={2.2} />
          {!collapsed && <span className="truncate">{tText('AI Meetings')}</span>}
        </Link>
        <Link
          to="/recurring"
          title={collapsed ? tText('Recurring Tasks') : undefined}
          aria-label={collapsed ? tText('Recurring Tasks') : undefined}
          className={cn(
            'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed ? 'h-9 w-full justify-center px-0' : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
            pathname === '/recurring' && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
          )}
        >
          <Repeat className="size-4 shrink-0 text-primary" strokeWidth={2.2} />
          {!collapsed && <span className="truncate">{tText('Recurring Tasks')}</span>}
        </Link>
        <Link
          to="/trash"
          title={collapsed ? tText('垃圾箱') : undefined}
          aria-label={collapsed ? tText('垃圾箱') : undefined}
          className={cn(
            'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed ? 'h-9 w-full justify-center px-0' : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
            pathname === '/trash' && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
          )}
        >
          <Trash2 className="size-4 shrink-0 text-muted-foreground/80" strokeWidth={2.2} />
          {!collapsed && <span className="truncate">{tText('垃圾箱')}</span>}
        </Link>

        <div
          className={cn(
            'mt-1.5 border-t border-sidebar-border/70',
            collapsed ? 'px-0 pt-1.5' : 'px-1 pt-2',
          )}
        >
          {!collapsed && (
            <div className="flex items-center justify-between px-1.5 pb-1">
              <span className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground/70 uppercase">
                {t('项目')}
              </span>
              <div className="flex items-center">
                <button
                  type="button"
                  aria-label={t('新建 Area')}
                  title={t('新建 Area')}
                  className="flex size-6 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-foreground"
                  onClick={() => setDialog('area')}
                >
                  <Plus className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={t('新建项目')}
                  title={t('新建项目')}
                  className="flex size-6 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-foreground"
                  onClick={() => setDialog('project')}
                >
                  <FolderPlus className="size-3.5" />
                </button>
              </div>
            </div>
          )}

          {areas.map((area) => {
            const areaProjects = rootProjects.filter((project) => project.areaId === area.id)
            if (collapsed) {
              if (areaProjects.length === 0) return null
              return (
                <div key={area.id} className="mb-0.5">
                  {areaProjects.map((project) => (
                    <ProjectLink
                      key={project.id}
                      project={project}
                      active={normalizedPath === `/projects/${project.id}`}
                      collapsed
                    />
                  ))}
                </div>
              )
            }
            return (
              <div key={area.id} className="mb-1">
                <p className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground/80">
                  {area.name}
                </p>
                {areaProjects.length === 0 ? (
                  <p className="px-2.5 pb-1 text-[11px] text-muted-foreground/40">{t('暂无项目')}</p>
                ) : (
                  areaProjects.map((project) => (
                    <ProjectLink
                      key={project.id}
                      project={project}
                      active={normalizedPath === `/projects/${project.id}`}
                      collapsed={false}
                    />
                  ))
                )}
              </div>
            )
          })}

          {ungrouped.length > 0 && (
            <div className={collapsed ? 'mb-0.5' : 'mb-1'}>
              {!collapsed && (
                <p className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground/80">
                  {t('未分组')}
                </p>
              )}
              {ungrouped.map((project) => (
                <ProjectLink
                  key={project.id}
                  project={project}
                  active={normalizedPath === `/projects/${project.id}`}
                  collapsed={collapsed}
                />
              ))}
            </div>
          )}
        </div>

        {!collapsed && (
          <div className="mt-1 border-t border-sidebar-border/70 px-1 pt-2 pb-3">
            <p className="px-1.5 pb-1 text-[10px] font-semibold tracking-[0.12em] text-muted-foreground/70 uppercase">
              {t('标签')}
            </p>
            {tagRows.map((tag) => (
              <TagLink
                key={tag.name}
                name={tag.name}
                emoji={tag.emoji}
                dotClass={tag.dotClass}
                count={tag.count}
                view={currentView}
                active={activeTag === tag.name}
              />
            ))}
          </div>
        )}
      </ScrollArea>

      <div
        className={cn(
          'flex flex-col border-t border-sidebar-border',
          collapsed ? 'items-center gap-0.5 p-1.5' : 'gap-0.5 p-2',
        )}
      >
        <UserMenu compact={collapsed} />
        <button
          type="button"
          onClick={() => dispatch(uiActions.settingsOpened())}
          aria-label={collapsed ? t('设置') : undefined}
          title={collapsed ? `${t('设置')} · ⌘,` : undefined}
          className={cn(
            'flex items-center rounded-[7px] text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
            collapsed
              ? 'size-8 justify-center'
              : 'h-8 w-full gap-2 px-1.5 text-[12px]',
          )}
        >
          <Settings className="size-3.5 shrink-0" strokeWidth={2.2} />
          {!collapsed && (
            <>
              <span>{t('设置')}</span>
              <span className="ml-auto text-[10px] text-muted-foreground/60">⌘,</span>
            </>
          )}
        </button>
      </div>

      {dialog !== null && (
        <WorkspaceDialog
          mode={dialog}
          onClose={() => setDialog(null)}
          onCreated={(id, mode) => {
            if (mode === 'project') {
              void navigate({ to: '/projects/$projectId', params: { projectId: id }, search: {} })
            }
          }}
        />
      )}
    </aside>
  )
}
