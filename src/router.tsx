import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router'
import { RootLayout } from '@/components/RootLayout'
import { ProjectPage } from '@/routes/ProjectPage'
import { ViewPage } from '@/routes/ViewPage'
import { isViewId } from '@/domain/views'

/**
 * 路由表（code-based TanStack Router）。
 *
 * - `/` 重定向到「今天」；
 * - `/$view` 是智能视图，`?task=<id>` 表示详情面板打开的任务；
 * - `/projects/$projectId` 是项目主页，支持 `?task=<id>`、提案深链
 *   `?tab=proposals&proposal=<id>` 与研究报告深链 `?tab=research&research=<id>`；
 * - 未知视图统一回落到收件箱。
 */

/** `/$view` 路由允许的搜索参数。 */
export interface ViewSearch {
  task?: string
  /** 按标签过滤当前视图。 */
  tag?: string
  /** 项目视图的页签：overview / chat / board / list / timeline / stage / git / research / docs。 */
  tab?: string
  /** 选中的提案 id（稳定提案深链：`?tab=proposals&proposal=<id>`）。 */
  proposal?: string
  /** 选中的研究报告 id（稳定 Research 深链：`?tab=research&research=<id>`）。 */
  research?: string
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
  }),
  beforeLoad: ({ params }) => {
    if (!isViewId(params.view)) {
      throw redirect({ to: '/$view', params: { view: 'inbox' } })
    }
  },
  component: ViewPage,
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
  }),
  component: ProjectPage,
})

const routeTree = rootRoute.addChildren([indexRoute, viewRoute, projectRoute])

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
