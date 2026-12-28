/**
 * 侧栏「保存视图」列表：展示当前用户可见的个人 / 共享 Saved Views，
 * 点击直接跳转到对应视图状态（项目视图按 layout 打开 Board 或 List 页签）。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@apollo/client/react'
import { Bookmark } from 'lucide-react'
import { ME_QUERY } from '@/apollo/authGraphql'
import { fetchSavedViews } from '@/api/savedViews'
import { useT } from '@/i18n'
import {
  normalizeTaskViewState,
  serializeTaskViewSearch,
  type SavedView,
} from '@/domain/savedView'
import { cn } from '@/lib/utils'
import { useAppSelector } from '@/store/hooks'
import { selectProjects } from '@/store/workspaceSelectors'

function viewSearch(view: SavedView): Record<string, string> {
  const state = normalizeTaskViewState({
    filters: view.filters,
    groupBy: view.groupBy,
    sortBy: view.sortBy,
    sortDirection: view.sortDirection,
    layout: view.layout,
  })
  return Object.fromEntries(new URLSearchParams(serializeTaskViewSearch(state)))
}

export function SavedViewsNav({ collapsed }: { collapsed: boolean }) {
  const { tText } = useT()
  const [views, setViews] = useState<SavedView[]>([])
  const projects = useAppSelector(selectProjects)
  const { data: meData } = useQuery<{ me: { id: string } | null }>(ME_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const meId = meData?.me?.id ?? null
  const projectNameById = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects],
  )

  const refresh = useCallback((): void => {
    void fetchSavedViews()
      .then((items) => setViews(items))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    refresh()
    const onChange = (): void => refresh()
    window.addEventListener('working-plane:saved-views-changed', onChange)
    window.addEventListener('focus', onChange)
    return () => {
      window.removeEventListener('working-plane:saved-views-changed', onChange)
      window.removeEventListener('focus', onChange)
    }
  }, [refresh])

  if (collapsed || views.length === 0) return null

  const mine = views.filter((view) => meId === null || view.ownerId === meId)
  const shared = views.filter((view) => meId !== null && view.ownerId !== meId && view.isShared)

  const renderView = (view: SavedView) => {
    const search = viewSearch(view)
    const isProject = view.scope === 'project' && view.projectId !== null
    const projectName = isProject ? projectNameById.get(view.projectId ?? '') : null
    const label = view.name
    const linkClass =
      'relative flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground'
    if (isProject) {
      return (
        <Link
          key={view.id}
          to="/projects/$projectId"
          params={{ projectId: view.projectId as string }}
          search={{ tab: view.layout === 'board' ? 'board' : 'list', ...search }}
          title={`${label}${projectName !== null ? ` · ${projectName}` : ''}`}
          className={linkClass}
        >
          <Bookmark className="size-3 shrink-0 text-muted-foreground/80" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {view.isShared && (
            <span className="shrink-0 text-[9.5px] text-muted-foreground/70">
              {tText('共享')}
            </span>
          )}
        </Link>
      )
    }
    return (
      <Link
        key={view.id}
        to="/$view"
        params={{ view: 'today' }}
        search={search}
        title={label}
        className={linkClass}
      >
        <Bookmark className="size-3 shrink-0 text-muted-foreground/80" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {view.isShared && (
          <span className="shrink-0 text-[9.5px] text-muted-foreground/70">{tText('共享')}</span>
        )}
      </Link>
    )
  }

  return (
    <div className="mt-1.5 border-t border-sidebar-border/70 px-1 pt-2 pb-2">
      <p className="px-1.5 pb-1 text-[10px] font-semibold tracking-[0.12em] text-muted-foreground/70 uppercase">
        {tText('保存视图')}
      </p>
      {mine.length > 0 && (
        <div className={cn('flex flex-col gap-0.5')}>
          <p className="px-1.5 py-0.5 text-[10px] text-muted-foreground/60">{tText('我的视图')}</p>
          {mine.map(renderView)}
        </div>
      )}
      {shared.length > 0 && (
        <div className="mt-1 flex flex-col gap-0.5">
          <p className="px-1.5 py-0.5 text-[10px] text-muted-foreground/60">{tText('共享视图')}</p>
          {shared.map(renderView)}
        </div>
      )}
    </div>
  )
}
