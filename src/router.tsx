import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react'
import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router'
import { RootLayout } from '@/components/RootLayout'
import { isViewId } from '@/domain/views'

const ViewPage = lazy(() =>
  import('@/routes/ViewPage').then((module) => ({ default: module.ViewPage })),
)
const RecurringPage = lazy(() =>
  import('@/routes/RecurringPage').then((module) => ({ default: module.RecurringPage })),
)
const MeetingsPage = lazy(() =>
  import('@/routes/MeetingsPage').then((module) => ({ default: module.MeetingsPage })),
)
const RecordsPage = lazy(() =>
  import('@/routes/RecordsPage').then((module) => ({ default: module.RecordsPage })),
)
const DashboardsPage = lazy(() =>
  import('@/routes/DashboardsPage').then((module) => ({ default: module.DashboardsPage })),
)
const GoalsPage = lazy(() =>
  import('@/routes/GoalsPage').then((module) => ({ default: module.GoalsPage })),
)
const PortfolioPage = lazy(() =>
  import('@/routes/PortfolioPage').then((module) => ({ default: module.PortfolioPage })),
)
const ProjectTemplatesPage = lazy(() =>
  import('@/routes/ProjectTemplatesPage').then((module) => ({ default: module.ProjectTemplatesPage })),
)
const WorkloadPage = lazy(() =>
  import('@/routes/WorkloadPage').then((module) => ({ default: module.WorkloadPage })),
)
const NotificationsPage = lazy(() =>
  import('@/components/NotificationsPage').then((module) => ({ default: module.NotificationsPage })),
)
const ProjectPage = lazy(() =>
  import('@/routes/ProjectPage').then((module) => ({ default: module.ProjectPage })),
)
const TrashPage = lazy(() =>
  import('@/routes/TrashPage').then((module) => ({ default: module.TrashPage })),
)

/** 路由懒加载的过渡占位，避免整页空白。 */
function lazyRoute(Component: LazyExoticComponent<ComponentType>) {
  return function LazyRoute() {
    return (
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center text-[12px] text-muted-foreground">
            Loading…
          </div>
        }
      >
        <Component />
      </Suspense>
    )
  }
}

/**
 * 路由表（code-based TanStack Router）。
 *
 * - `/` 重定向到「今天」；
 * - `/$view` 是智能视图，`?task=<id>` 表示详情面板打开的任务；
 * - `/projects/$projectId` 是项目主页，支持 `?task=<id>`、提案深链
 *   `?tab=proposals&proposal=<id>`、研究报告深链 `?tab=research&research=<id>`，
 *   以及运行深链 `?tab=runs&run=<runId>`；
 * - 未知视图统一回落到收件箱。
 */

/** `/$view` 路由允许的搜索参数。 */
export interface ViewSearch {
  task?: string
  /** 按标签过滤当前视图。 */
  tag?: string
  /** 项目视图的页签：overview / chat / board / list / timeline / stage / git / research / docs / runs。 */
  tab?: string
  /** 选中的提案 id（稳定提案深链：`?tab=proposals&proposal=<id>`）。 */
  proposal?: string
  /** 选中的研究报告 id（稳定 Research 深链：`?tab=research&research=<id>`）。 */
  research?: string
  /** 选中的 Agent 运行 id（运行深链：`?tab=runs&run=<runId>`）。 */
  run?: string
  /** 任务视图筛选条件（JSON）。 */
  f?: string
  /** 任务视图分组维度。 */
  g?: string
  /** 任务视图排序：`sortBy:direction`。 */
  s?: string
  /** 任务视图布局：list / board。 */
  layout?: string
}

const rootRoute = createRootRoute({
  component: RootLayout,
})

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/$view', params: { view: 'today' } })
  },
})

const viewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/$view',
  validateSearch: (search: Record<string, unknown>): ViewSearch => ({
    task: typeof search.task === 'string' ? search.task : undefined,
    tag: typeof search.tag === 'string' ? search.tag : undefined,
    f: typeof search.f === 'string' ? search.f : undefined,
    g: typeof search.g === 'string' ? search.g : undefined,
    s: typeof search.s === 'string' ? search.s : undefined,
    layout: typeof search.layout === 'string' ? search.layout : undefined,
  }),
  beforeLoad: ({ params }) => {
    if (!isViewId(params.view)) {
      throw redirect({ to: '/$view', params: { view: 'inbox' } })
    }
  },
  component: lazyRoute(ViewPage),
})

const projectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId',
  validateSearch: (search: Record<string, unknown>): ViewSearch => ({
    task: typeof search.task === 'string' ? search.task : undefined,
    tag: typeof search.tag === 'string' ? search.tag : undefined,
    tab: typeof search.tab === 'string' ? search.tab : undefined,
    proposal: typeof search.proposal === 'string' ? search.proposal : undefined,
    research: typeof search.research === 'string' ? search.research : undefined,
    run: typeof search.run === 'string' ? search.run : undefined,
    f: typeof search.f === 'string' ? search.f : undefined,
    g: typeof search.g === 'string' ? search.g : undefined,
    s: typeof search.s === 'string' ? search.s : undefined,
    layout: typeof search.layout === 'string' ? search.layout : undefined,
  }),
  component: lazyRoute(ProjectPage),
})

const notificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notifications',
  component: lazyRoute(NotificationsPage),
})

const workloadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/workload',
  component: lazyRoute(WorkloadPage),
})

const templatesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/templates',
  component: lazyRoute(ProjectTemplatesPage),
})

const portfolioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/portfolio',
  component: lazyRoute(PortfolioPage),
})

const goalsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/goals',
  component: lazyRoute(GoalsPage),
})

const dashboardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/dashboards',
  component: lazyRoute(DashboardsPage),
})

const recordsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/records',
  component: lazyRoute(RecordsPage),
})

const meetingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/meetings',
  component: lazyRoute(MeetingsPage),
})

const recurringRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/recurring',
  component: lazyRoute(RecurringPage),
})

const trashRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/trash',
  component: lazyRoute(TrashPage),
})

const routeTree = rootRoute.addChildren([indexRoute, viewRoute, projectRoute, notificationsRoute, workloadRoute, templatesRoute, portfolioRoute, goalsRoute, dashboardsRoute, recordsRoute, meetingsRoute, recurringRoute, trashRoute])

/** 全局唯一的路由实例，`main.tsx` 与组件内的 navigate 共用。 */
export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
