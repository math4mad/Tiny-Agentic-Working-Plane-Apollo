/**
 * 任务视图工具条：筛选、分组、排序与自定义保存视图（Saved Views）。
 *
 * 状态由 URL 查询参数驱动（由父页解析 / 写回），组件本身只负责编辑视图状态；
 * 已保存视图通过 GraphQL 共享/个人管理；筛选与排序逻辑复用 `src/domain/savedView.ts`。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import {
  ChevronDown,
  Filter,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { USERS_QUERY } from '@/apollo/authGraphql'
import {
  createSavedView,
  deleteSavedView,
  fetchSavedViews,
} from '@/api/savedViews'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import {
  hasActiveTaskViewFilters,
  normalizeTaskViewState,
  type SavedView,
  type SavedViewGroupBy,
  type SavedViewLayout,
  type SavedViewSortBy,
  type TaskViewQueryState,
} from '@/domain/savedView'
import {
  TASK_PRIORITIES,
  type TaskPriority,
  type TaskStatus,
} from '@/domain/task'
import { STATUS_META } from '@/lib/taskMeta'
import { cn } from '@/lib/utils'

const SELECT_CLASS =
  'h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] text-foreground/90 shadow-xs outline-none transition-colors hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30'
const INPUT_CLASS =
  'h-7 min-w-0 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30'

const STATUS_OPTIONS: TaskStatus[] = ['open', 'in_progress', 'review', 'completed']
const GROUP_OPTIONS: Array<{ value: SavedViewGroupBy; label: string }> = [
  { value: 'status', label: '状态' },
  { value: 'priority', label: '优先级' },
  { value: 'assignee', label: '负责人' },
  { value: 'project', label: '项目' },
  { value: 'proposal', label: '提案' },
  { value: 'milestone', label: '里程碑' },
  { value: 'cycle', label: '周期' },
  { value: 'module', label: '模块' },
  { value: 'bucket', label: '归属' },
  { value: 'auto', label: '自动分区（到期）' },
  { value: 'none', label: '不分组' },
]
const SORT_OPTIONS: Array<{ value: SavedViewSortBy; label: string }> = [
  { value: 'updatedAt', label: '更新时间' },
  { value: 'createdAt', label: '创建时间' },
  { value: 'priority', label: '优先级' },
  { value: 'dueDate', label: '到期日' },
  { value: 'status', label: '状态' },
  { value: 'title', label: '标题' },
]
const DUE_OPTIONS: Array<{ value: NonNullable<TaskViewQueryState['filters']['due']>; label: string }> = [
  { value: 'overdue', label: '已逾期' },
  { value: 'today', label: '今天到期' },
  { value: 'week', label: '未来 7 天' },
  { value: 'none', label: '无到期日' },
]

export interface TaskViewBarProps {
  state: TaskViewQueryState
  onChange: (next: TaskViewQueryState) => void
  /** 传入项目 id 时保存为项目作用域视图；否则保存为 workspace 作用域。 */
  projectId?: string | null
  /** 可选任务标签集合（用于标签下拉）。 */
  tags?: string[]
  /** 可选里程碑列表（用于筛选下拉）。 */
  milestones?: Array<{ id: string; title: string }>
  /** 可选周期列表（用于筛选下拉）。 */
  cycles?: Array<{ id: string; title: string }>
  /** 可选模块列表（用于筛选下拉）。 */
  modules?: Array<{ id: string; title: string }>
  className?: string
}

function toUrlState(view: SavedView): TaskViewQueryState {
  return normalizeTaskViewState({
    filters: view.filters,
    groupBy: view.groupBy,
    sortBy: view.sortBy,
    sortDirection: view.sortDirection,
    layout: view.layout,
  })
}

/** 任务视图工具条（筛选 / 分组 / 排序 / 保存视图）。 */
export function TaskViewBar({
  state,
  onChange,
  projectId,
  tags = [],
  milestones = [],
  cycles = [],
  modules = [],
  className,
}: TaskViewBarProps) {
  const { tText } = useT()
  const [showFilters, setShowFilters] = useState(false)
  const [savedViews, setSavedViews] = useState<SavedView[]>([])
  const [selectedViewId, setSelectedViewId] = useState('')
  const [showSave, setShowSave] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [saveShared, setSaveShared] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { data: usersData } = useQuery<{
    users: Array<{ id: string; username: string; name: string }>
  }>(USERS_QUERY, { fetchPolicy: 'cache-first' })
  const users = useMemo(() => usersData?.users ?? [], [usersData?.users])
  const filterCount = useMemo(
    () => Object.values(state.filters).filter((value) => value !== undefined).length,
    [state.filters],
  )

  const refreshSavedViews = useCallback((): void => {
    void fetchSavedViews(projectId ?? null)
      .then((views) => setSavedViews(views))
      .catch(() => undefined)
  }, [projectId])

  useEffect(() => {
    refreshSavedViews()
    const onChange = (): void => refreshSavedViews()
    window.addEventListener('working-plane:saved-views-changed', onChange)
    return () => window.removeEventListener('working-plane:saved-views-changed', onChange)
  }, [refreshSavedViews])

  const clearSelected = (): void => {
    if (selectedViewId.length > 0) setSelectedViewId('')
  }

  const update = (patch: Partial<TaskViewQueryState>): void => {
    clearSelected()
    onChange(normalizeTaskViewState({ ...state, ...patch }))
  }

  const updateFilters = (patch: Partial<TaskViewQueryState['filters']>): void => {
    clearSelected()
    onChange(normalizeTaskViewState({ ...state, filters: { ...state.filters, ...patch } }))
  }

  const clearFilters = (): void => {
    update({ filters: {} })
  }

  const applySavedView = (id: string): void => {
    setSelectedViewId(id)
    const view = savedViews.find((candidate) => candidate.id === id)
    if (view !== undefined) onChange(toUrlState(view))
  }

  const saveCurrentView = async (): Promise<void> => {
    const name = saveName.trim()
    if (name.length === 0) {
      setError(tText('视图名称不能为空'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await createSavedView({
        scope: projectId !== undefined && projectId !== null && projectId.length > 0 ? 'project' : 'workspace',
        projectId: projectId ?? null,
        name,
        filters: state.filters,
        groupBy: state.groupBy,
        sortBy: state.sortBy,
        sortDirection: state.sortDirection,
        layout: state.layout,
        visibleFields: [],
        isShared: saveShared,
      })
      setSavedViews((current) => [created, ...current.filter((item) => item.id !== created.id)])
      setSelectedViewId(created.id)
      setSaveName('')
      setSaveShared(false)
      setShowSave(false)
      window.dispatchEvent(new Event('working-plane:saved-views-changed'))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('保存视图失败'))
    } finally {
      setBusy(false)
    }
  }

  const removeSelectedView = async (): Promise<void> => {
    if (selectedViewId.length === 0) return
    setBusy(true)
    setError(null)
    try {
      await deleteSavedView(selectedViewId)
      setSavedViews((current) => current.filter((view) => view.id !== selectedViewId))
      setSelectedViewId('')
      window.dispatchEvent(new Event('working-plane:saved-views-changed'))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('删除视图失败'))
    } finally {
      setBusy(false)
    }
  }

  const statusValue = state.filters.statuses?.[0] ?? ''
  const priorityValue = state.filters.priorities?.[0] ?? ''
  const assigneeValue = state.filters.assigneeId ?? ''
  const tagValue = state.filters.tag ?? ''
  const dueValue = state.filters.due ?? ''
  const milestoneValue = state.filters.milestoneId ?? ''
  const cycleValue = state.filters.cycleId ?? ''
  const moduleValue = state.filters.moduleId ?? ''
  const queryValue = state.filters.query ?? ''

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setShowFilters((open) => !open)}
          className={cn(
            'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11.5px] transition-colors',
            filterCount > 0 || showFilters
              ? 'border-primary/30 bg-primary/10 font-medium text-primary'
              : 'border-border/70 bg-card text-muted-foreground hover:bg-accent/50 hover:text-foreground',
          )}
          aria-expanded={showFilters}
        >
          <Filter className="size-3.5" />
          {tText('筛选')}
          {filterCount > 0 && <span className="text-[10px] tabular-nums">{filterCount}</span>}
          <ChevronDown className={cn('size-3 transition-transform', showFilters && 'rotate-180')} />
        </button>

        <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <SlidersHorizontal className="size-3.5" />
          <span className="sr-only">{tText('分组')}</span>
          <select
            className={SELECT_CLASS}
            value={state.groupBy}
            onChange={(event) => update({ groupBy: event.target.value as SavedViewGroupBy })}
            aria-label={tText('分组')}
          >
            {GROUP_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {tText('分组')}：{tText(option.label)}
              </option>
            ))}
          </select>
        </label>

        <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <span className="sr-only">{tText('排序')}</span>
          <select
            className={SELECT_CLASS}
            value={state.sortBy}
            onChange={(event) => update({ sortBy: event.target.value as SavedViewSortBy })}
            aria-label={tText('排序')}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {tText('排序')}：{tText(option.label)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => update({ sortDirection: state.sortDirection === 'asc' ? 'desc' : 'asc' })}
          className={SELECT_CLASS}
          title={tText('切换升降序')}
          aria-label={tText('切换升降序')}
        >
          {state.sortDirection === 'asc' ? tText('升序 ↑') : tText('降序 ↓')}
        </button>
        {projectId !== undefined && projectId !== null && projectId.length > 0 && (
          <button
            type="button"
            onClick={() =>
              update({ layout: (state.layout === 'list' ? 'board' : 'list') as SavedViewLayout })
            }
            className={SELECT_CLASS}
            title={tText('布局')}
            aria-label={tText('布局')}
          >
            {state.layout === 'board' ? tText('看板') : tText('列表')}
          </button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <select
            className={SELECT_CLASS}
            value={selectedViewId}
            onChange={(event) => applySavedView(event.target.value)}
            aria-label={tText('已保存视图')}
            title={tText('已保存视图')}
          >
            <option value="">{tText('已保存视图…')}</option>
            {savedViews.map((view) => (
              <option key={view.id} value={view.id}>
                {view.isShared ? `${view.name} · ${tText('共享')}` : view.name}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="xs"
            className="h-7 gap-1 px-2 text-[11.5px]"
            onClick={() => {
              setShowSave((open) => !open)
              setError(null)
            }}
          >
            <Save className="size-3.5" />
            {tText('保存视图')}
          </Button>
          {selectedViewId.length > 0 && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7 text-muted-foreground hover:text-destructive"
              disabled={busy}
              onClick={() => void removeSelectedView()}
              aria-label={tText('删除视图')}
              title={tText('删除视图')}
            >
              <Trash2 className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {showFilters && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border/70 bg-card/70 p-2 shadow-xs">
          <select
            className={SELECT_CLASS}
            value={statusValue}
            onChange={(event) =>
              updateFilters({
                statuses: event.target.value === '' ? undefined : [event.target.value as TaskStatus],
              })
            }
            aria-label={tText('状态')}
          >
            <option value="">{tText('全部状态')}</option>
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {tText(STATUS_META[status].label)}
              </option>
            ))}
          </select>
          <select
            className={SELECT_CLASS}
            value={priorityValue}
            onChange={(event) =>
              updateFilters({
                priorities:
                  event.target.value === '' ? undefined : [event.target.value as TaskPriority],
              })
            }
            aria-label={tText('优先级')}
          >
            <option value="">{tText('全部优先级')}</option>
            {TASK_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {tText(priority === 'high' ? '高' : priority === 'medium' ? '中' : '低')}
              </option>
            ))}
          </select>
          <select
            className={SELECT_CLASS}
            value={assigneeValue}
            onChange={(event) => updateFilters({ assigneeId: event.target.value || undefined })}
            aria-label={tText('负责人')}
          >
            <option value="">{tText('全部负责人')}</option>
            <option value="unassigned">{tText('未分配')}</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name || user.username}
              </option>
            ))}
          </select>
          {tags.length > 0 && (
            <select
              className={SELECT_CLASS}
              value={tagValue}
              onChange={(event) => updateFilters({ tag: event.target.value || undefined })}
              aria-label={tText('标签')}
            >
              <option value="">{tText('全部标签')}</option>
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  #{tag}
                </option>
              ))}
            </select>
          )}
          {milestones.length > 0 && (
            <select
              className={SELECT_CLASS}
              value={milestoneValue}
              onChange={(event) =>
                updateFilters({ milestoneId: event.target.value || undefined })
              }
              aria-label={tText('里程碑')}
            >
              <option value="">{tText('全部里程碑')}</option>
              <option value="none">{tText('无里程碑')}</option>
              {milestones.map((milestone) => (
                <option key={milestone.id} value={milestone.id}>
                  {milestone.title}
                </option>
              ))}
            </select>
          )}
          {cycles.length > 0 && (
            <select
              className={SELECT_CLASS}
              value={cycleValue}
              onChange={(event) => updateFilters({ cycleId: event.target.value || undefined })}
              aria-label={tText('周期')}
            >
              <option value="">{tText('全部周期')}</option>
              <option value="none">{tText('无周期')}</option>
              {cycles.map((cycle) => (
                <option key={cycle.id} value={cycle.id}>
                  {cycle.title}
                </option>
              ))}
            </select>
          )}
          {modules.length > 0 && (
            <select
              className={SELECT_CLASS}
              value={moduleValue}
              onChange={(event) => updateFilters({ moduleId: event.target.value || undefined })}
              aria-label={tText('模块')}
            >
              <option value="">{tText('全部模块')}</option>
              <option value="none">{tText('无模块')}</option>
              {modules.map((module) => (
                <option key={module.id} value={module.id}>
                  {module.title}
                </option>
              ))}
            </select>
          )}
          <select
            className={SELECT_CLASS}
            value={dueValue}
            onChange={(event) =>
              updateFilters({
                due:
                  event.target.value === ''
                    ? undefined
                    : (event.target.value as NonNullable<TaskViewQueryState['filters']['due']>),
              })
            }
            aria-label={tText('到期')}
          >
            <option value="">{tText('全部到期')}</option>
            {DUE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {tText(option.label)}
              </option>
            ))}
          </select>
          <input
            className={cn(INPUT_CLASS, 'w-40')}
            value={queryValue}
            onChange={(event) => updateFilters({ query: event.target.value || undefined })}
            placeholder={tText('搜索标题 / 备注 / 标签…')}
            aria-label={tText('搜索任务')}
          />
          <button
            type="button"
            onClick={() => updateFilters({ blocked: state.filters.blocked === true ? undefined : true })}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11.5px] transition-colors',
              state.filters.blocked === true
                ? 'border-destructive/30 bg-destructive/10 font-medium text-destructive'
                : 'border-border/70 bg-card text-muted-foreground hover:bg-accent/50',
            )}
            aria-pressed={state.filters.blocked === true}
          >
            {tText('仅被阻塞')}
          </button>
          {hasActiveTaskViewFilters(state.filters) && (
            <Button variant="ghost" size="xs" className="h-7 gap-1 text-[11.5px]" onClick={clearFilters}>
              <RotateCcw className="size-3" />
              {tText('清空筛选')}
            </Button>
          )}
        </div>
      )}

      {showSave && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border/70 bg-card/70 p-2 shadow-xs">
          <input
            className={cn(INPUT_CLASS, 'w-52')}
            value={saveName}
            onChange={(event) => setSaveName(event.target.value)}
            placeholder={tText('视图名称')}
            aria-label={tText('视图名称')}
            maxLength={80}
          />
          <label className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <input
              type="checkbox"
              checked={saveShared}
              onChange={(event) => setSaveShared(event.target.checked)}
              className="size-3.5 accent-primary"
            />
            {tText('共享给工作区成员')}
          </label>
          <Button
            size="xs"
            className="h-7"
            disabled={busy}
            onClick={() => void saveCurrentView()}
          >
            {busy ? tText('保存中…') : tText('保存')}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            className="h-7"
            onClick={() => {
              setShowSave(false)
              setError(null)
            }}
          >
            {tText('取消')}
          </Button>
          <span className="text-[10.5px] text-muted-foreground/80">
            {tText('保存当前筛选/分组/排序配置；共享视图对所有工作区成员可见。')}
          </span>
        </div>
      )}

      {error !== null && <p className="text-[11px] text-destructive">{error}</p>}
    </div>
  )
}
