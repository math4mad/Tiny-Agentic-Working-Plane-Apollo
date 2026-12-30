/**
 * Overview 项目总览（Jira 风格）：
 * - 顶部 4 个 KPI 卡片（过去 7 天完成 / 更新 / 创建，未来 7 天即将到期）；
 * - 状态概述（环形图）、近期动态（任务时间线）、优先级细分（柱状图）、工作类型（标签分布）；
 * - 项目概览文字（可编辑 Markdown，服务端持久化）与原有 README 卡片。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import {
  CalendarDays,
  CheckCircle2,
  FileText,
  Flag,
  History,
  Layers,
  Pencil,
  RefreshCw,
  Tags,
} from 'lucide-react'
import { USERS_QUERY } from '@/apollo/authGraphql'
import { MarkdownEditor } from '@/components/MarkdownEditor'
import { ProjectMilestonesSection, ProjectUpdatesSection } from '@/components/project/ProjectPlanningSections'
import { ProjectFieldsSection } from '@/components/project/ProjectFieldsSection'
import { OpenCodeUsageChip } from '@/components/project/OpenCodeUsageChip'
import { MarkdownView } from '@/components/MarkdownView'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { fetchReadme } from '@/api/repo'
import { updateProjectOverview } from '@/api/workspaceOrg'
import { useT } from '@/i18n'
import { addDays, fromIsoDate, toIsoDate, todayIso } from '@/domain/date'
import type { ProjectTabId } from '@/domain/projectTabs'
import {
  PRIORITY_META,
  STATUS_META,
} from '@/lib/taskMeta'
import { tagMeta } from '@/domain/tags'
import type { Task, TaskPriority, TaskStatus } from '@/domain/task'
import { summarizeProject, type Project } from '@/domain/workspace'
import type { ReadmeResult } from '@/shared/repoApi'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { selectAllTasks } from '@/store/todoSelectors'
import { workspaceActions } from '@/store/workspaceSlice'

const CARD_CLASS = 'flex min-w-0 flex-col rounded-2xl border border-border/70 bg-card/85 p-4 shadow-xs'

/**
 * 状态概述的展示分类：除四项任务状态外，把未完成且归属 Pending 暂缓的任务单独拆出，
 * 与项目头部统计（summarizeProject）保持一致，避免 Pending 被混入「待办」。
 */
type OverviewStatusKey = TaskStatus | 'pending'

const STATUS_ORDER: OverviewStatusKey[] = [
  'open',
  'in_progress',
  'review',
  'pending',
  'completed',
]
/** 与 STATUS_META（及 Pending 徽标 token）对应的图表颜色（用于 conic-gradient 环形图）。 */
const STATUS_CHART_COLORS: Record<OverviewStatusKey, string> = {
  open: '#3b82f6',
  in_progress: '#0ea5e9',
  review: '#8b5cf6',
  pending: 'var(--color-list-pending)',
  completed: '#10b981',
}

/** 判断任务是否应展示为 Pending 暂缓（已完成的任务仍按「已完成」归类）。 */
function isPendingTask(task: Pick<Task, 'bucket' | 'status'>): boolean {
  return task.bucket === 'pending' && task.status !== 'completed'
}
const PRIORITY_ORDER: TaskPriority[] = ['high', 'medium', 'low']

interface ActivityEvent {
  id: string
  kind: 'created' | 'updated' | 'completed'
  at: string
  task: Task
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前；超过 30 天显示日期。 */
function relativeTime(iso: string, locale: string, now: Date): string {
  const target = new Date(iso)
  if (Number.isNaN(target.getTime())) return iso
  const diffMs = target.getTime() - now.getTime()
  const abs = Math.abs(diffMs)
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (abs < 60_000) return rtf.format(Math.round(diffMs / 1000), 'second')
  if (abs < 3_600_000) return rtf.format(Math.round(diffMs / 60_000), 'minute')
  if (abs < 86_400_000) return rtf.format(Math.round(diffMs / 3_600_000), 'hour')
  if (abs < 30 * 86_400_000) return rtf.format(Math.round(diffMs / 86_400_000), 'day')
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(target)
}

/** 日期分组标题：`2026年12月25日 星期五` / `December 25, 2026 Friday`。 */
function dateHeading(dateIso: string, locale: string): string {
  const date = fromIsoDate(dateIso)
  const day = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date)
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(date)
  return `${day} ${weekday}`
}

/** Overview 面板属性。 */
export interface OverviewPanelProps {
  project: Project
  onSwitchTab: (tab: ProjectTabId) => void
  onOpenTask: (id: string) => void
}

/** 项目总览面板。 */
export function OverviewPanel({ project, onSwitchTab, onOpenTask }: OverviewPanelProps) {
  const { locale, t, tText } = useT()
  const dispatch = useAppDispatch()
  const allTasks = useAppSelector(selectAllTasks)
  const projectTasks = useMemo(
    () => allTasks.filter((task) => task.projectId === project.id),
    [allTasks, project.id],
  )

  const { data: usersData } = useQuery<{
    users: Array<{ id: string; username: string; name: string }>
  }>(USERS_QUERY, { fetchPolicy: 'cache-first' })
  const userNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const user of usersData?.users ?? []) {
      map.set(user.id, user.name || user.username)
    }
    return map
  }, [usersData?.users])

  const now = new Date()
  const today = todayIso(now)
  const sevenDaysAgoIso = new Date(now.getTime() - 7 * 86_400_000).toISOString()
  const sevenDaysAhead = addDays(today, 7)

  // —— KPI 指标 ——
  const completedRecent = projectTasks.filter(
    (task) => task.completedAt !== null && task.completedAt >= sevenDaysAgoIso,
  ).length
  const updatedRecent = projectTasks.filter((task) => task.updatedAt >= sevenDaysAgoIso).length
  const createdRecent = projectTasks.filter((task) => task.createdAt >= sevenDaysAgoIso).length
  const dueSoon = projectTasks.filter(
    (task) =>
      task.status !== 'completed' &&
      task.dueDate !== null &&
      task.dueDate >= today &&
      task.dueDate <= sevenDaysAhead,
  ).length

  const kpis = [
    {
      key: 'completed',
      icon: CheckCircle2,
      label: t('过去 7 天内'),
      value: t('{{n}} 项已完成', { n: completedRecent }),
    },
    {
      key: 'updated',
      icon: Pencil,
      label: t('过去 7 天内'),
      value: t('{{n}} 项已更新', { n: updatedRecent }),
    },
    {
      key: 'created',
      icon: FileText,
      label: t('过去 7 天内'),
      value: t('{{n}} 项已创建', { n: createdRecent }),
    },
    {
      key: 'due',
      icon: CalendarDays,
      label: t('未来 7 天内'),
      value: t('{{n}} 项即将到期', { n: dueSoon }),
    },
  ]

  // —— 状态概述（环形图）——
  const summary = useMemo(() => summarizeProject(projectTasks), [projectTasks])
  const statusCounts = useMemo<Record<OverviewStatusKey, number>>(
    () => ({
      open: summary.todo,
      in_progress: summary.inProgress,
      review: summary.review,
      pending: summary.pending,
      completed: summary.done,
    }),
    [summary],
  )
  const statusLabel = useCallback(
    (status: OverviewStatusKey): string =>
      status === 'pending' ? t('Pending 暂缓') : tText(STATUS_META[status].label),
    [t, tText],
  )
  const taskStatusLabel = useCallback(
    (task: Task): string =>
      isPendingTask(task) ? t('Pending 暂缓') : tText(STATUS_META[task.status].label),
    [t, tText],
  )
  const totalTasks = summary.total
  const donutGradient = useMemo(() => {
    if (totalTasks === 0) return null
    let cursor = 0
    const parts: string[] = []
    for (const status of STATUS_ORDER) {
      const count = statusCounts[status]
      if (count === 0) continue
      const start = cursor
      cursor += (count / totalTasks) * 100
      parts.push(`${STATUS_CHART_COLORS[status]} ${start}% ${cursor}%`)
    }
    return parts.length > 0 ? `conic-gradient(${parts.join(', ')})` : null
  }, [statusCounts, totalTasks])

  // —— 近期动态 ——
  const recentEvents = useMemo<ActivityEvent[]>(() => {
    const events: ActivityEvent[] = []
    for (const task of projectTasks) {
      events.push({ id: `${task.id}:created`, kind: 'created', at: task.createdAt, task })
      if (
        task.updatedAt !== task.createdAt &&
        (task.completedAt === null || task.updatedAt !== task.completedAt)
      ) {
        events.push({ id: `${task.id}:updated`, kind: 'updated', at: task.updatedAt, task })
      }
      if (task.completedAt !== null) {
        events.push({ id: `${task.id}:completed`, kind: 'completed', at: task.completedAt, task })
      }
    }
    events.sort((a, b) => b.at.localeCompare(a.at))
    return events.slice(0, 12)
  }, [projectTasks])
  const activityGroups = useMemo(() => {
    const groups = new Map<string, ActivityEvent[]>()
    for (const event of recentEvents) {
      const key = toIsoDate(new Date(event.at))
      const list = groups.get(key)
      if (list) list.push(event)
      else groups.set(key, [event])
    }
    return [...groups.entries()]
  }, [recentEvents])

  const actorName = useCallback(
    (event: ActivityEvent): string => {
      const id =
        event.kind === 'created'
          ? event.task.reporterId
          : event.kind === 'completed'
            ? (event.task.assigneeId ?? event.task.claimedBy ?? event.task.reporterId)
            : (event.task.claimedBy ?? event.task.assigneeId ?? event.task.reporterId)
      return (id !== null ? userNameById.get(id) : undefined) ?? t('成员')
    },
    [t, userNameById],
  )

  // —— 优先级细分 ——
  const priorityCounts = useMemo(() => {
    const counts: Record<TaskPriority, number> = { high: 0, medium: 0, low: 0 }
    for (const task of projectTasks) counts[task.priority] += 1
    return counts
  }, [projectTasks])
  const maxPriorityCount = Math.max(1, ...PRIORITY_ORDER.map((item) => priorityCounts[item]))

  // —— 工作类型（按标签分布，未打标签归入「未分类」）——
  const typeRows = useMemo(() => {
    const tagCounts = new Map<string, number>()
    let untagged = 0
    for (const task of projectTasks) {
      // 每个工作项按首个标签归类（无标签归入「未分类」），保证各类占比合计 100%。
      const primaryTag = task.tags[0]
      if (primaryTag === undefined) {
        untagged += 1
        continue
      }
      tagCounts.set(primaryTag, (tagCounts.get(primaryTag) ?? 0) + 1)
    }
    const rows = [...tagCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([tag, count]) => ({
        key: tag,
        label: tag,
        emoji: tagMeta(tag)?.emoji ?? null,
        count,
        percent: totalTasks === 0 ? 0 : Math.round((count / totalTasks) * 100),
      }))
    if (untagged > 0 || rows.length === 0) {
      rows.push({
        key: '__untagged__',
        label: t('未分类'),
        emoji: null,
        count: untagged,
        percent: totalTasks === 0 ? 0 : Math.round((untagged / totalTasks) * 100),
      })
    }
    return rows
  }, [projectTasks, t, totalTasks])

  // —— 项目概览文字（可编辑 Markdown）——
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(project.overview)
  const [saving, setSaving] = useState(false)
  const [overviewError, setOverviewError] = useState<string | null>(null)

  useEffect(() => {
    if (!editing) setDraft(project.overview)
  }, [editing, project.overview])

  const saveOverview = async (): Promise<void> => {
    setSaving(true)
    setOverviewError(null)
    try {
      const updated = await updateProjectOverview(project.id, draft)
      dispatch(
        workspaceActions.projectOverviewUpdated({
          projectId: project.id,
          overview: updated.overview,
        }),
      )
      setEditing(false)
    } catch (cause) {
      setOverviewError(cause instanceof Error ? cause.message : t('保存失败'))
    } finally {
      setSaving(false)
    }
  }

  // —— README ——
  const [readme, setReadme] = useState<ReadmeResult | null>(null)
  const [readmeLoading, setReadmeLoading] = useState(true)
  const loadReadme = useCallback((): void => {
    setReadmeLoading(true)
    void fetchReadme()
      .then(setReadme)
      .finally(() => setReadmeLoading(false))
  }, [])
  useEffect(() => {
    loadReadme()
  }, [loadReadme])

  return (
    <section className="mt-2 min-h-0 flex-1 overflow-y-auto px-5 pb-5">
      <div className="mx-auto flex w-full max-w-[72rem] flex-col gap-3">
        {project.opencodeUsage !== undefined && project.opencodeUsage !== null && (
          <div className="flex items-center gap-2">
            <OpenCodeUsageChip usage={project.opencodeUsage} detailed />
          </div>
        )}
        {/* 顶部 KPI 卡片 */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {kpis.map((kpi) => {
            const Icon = kpi.icon
            return (
              <div
                key={kpi.key}
                className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card/85 p-4 shadow-xs"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
                  <Icon className="size-4.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-muted-foreground">{kpi.label}</p>
                  <p className="mt-0.5 truncate text-[13.5px] font-semibold">{kpi.value}</p>
                </div>
              </div>
            )
          })}
        </div>

        {/* 项目里程碑与健康更新 */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <ProjectMilestonesSection projectId={project.id} tasks={projectTasks} />
          <ProjectUpdatesSection projectId={project.id} />
        </div>

        {/* 任务类型、自定义字段与可选 Estimate */}
        <ProjectFieldsSection project={project} />

        {/* 2x2 仪表盘卡片 */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {/* 状态概述 */}
          <div className={cn(CARD_CLASS, 'min-h-72')}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold">{t('状态概述')}</h2>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {t('获取工作项状态的快照。')}{' '}
                  <button
                    type="button"
                    onClick={() => onSwitchTab('board')}
                    className="text-primary hover:underline"
                  >
                    {t('查看所有工作项')}
                  </button>
                </p>
              </div>
            </div>
            <div className="flex flex-1 flex-col items-center justify-center gap-5 py-4 sm:flex-row sm:gap-10">
              <div
                className="relative flex size-44 shrink-0 items-center justify-center rounded-full bg-muted/60"
                style={donutGradient !== null ? { background: donutGradient } : undefined}
              >
                <div className="absolute inset-6 flex flex-col items-center justify-center rounded-full bg-card shadow-xs">
                  <span className="text-[26px] leading-8 font-semibold tabular-nums">
                    {totalTasks}
                  </span>
                  <span className="text-[11px] text-muted-foreground">{t('工作项总计')}</span>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                {STATUS_ORDER.filter((status) => statusCounts[status] > 0).map((status) => (
                  <div
                    key={status}
                    className="flex items-center gap-2 text-[12px] text-muted-foreground"
                  >
                    <span
                      className="size-2.5 shrink-0 rounded-[3px]"
                      style={{ backgroundColor: STATUS_CHART_COLORS[status] }}
                    />
                    <span>
                      {statusLabel(status)}:{' '}
                      <span className="font-medium text-foreground tabular-nums">
                        {statusCounts[status]}
                      </span>
                    </span>
                  </div>
                ))}
                {totalTasks === 0 && (
                  <p className="text-[12px] text-muted-foreground">{t('还没有工作项')}</p>
                )}
              </div>
            </div>
          </div>

          {/* 近期动态 */}
          <div className={cn(CARD_CLASS, 'min-h-72')}>
            <div>
              <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                <History className="size-3.5 text-muted-foreground" />
                {t('近期动态')}
              </h2>
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                {t('随时了解整个空间的最新动态。')}
              </p>
            </div>
            {recentEvents.length === 0 ? (
              <p className="py-10 text-center text-[12px] text-muted-foreground">
                {t('还没有近期动态。创建或更新任务后会出现在这里。')}
              </p>
            ) : (
              <div className="mt-3 flex max-h-60 flex-col gap-3 overflow-y-auto pr-1">
                {activityGroups.map(([date, events]) => (
                  <div key={date}>
                    <p className="text-[11.5px] font-semibold text-foreground/85">
                      {dateHeading(date, locale)}
                    </p>
                    <ul className="mt-1.5 flex flex-col gap-2">
                      {events.map((event) => (
                        <li key={event.id} className="flex items-start gap-2 text-[12px]">
                          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
                            {event.kind === 'completed' ? (
                              <CheckCircle2 className="size-3 text-emerald-600" />
                            ) : event.kind === 'updated' ? (
                              <Pencil className="size-2.5" />
                            ) : (
                              <FileText className="size-2.5" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-x-1 gap-y-0.5 leading-5">
                              <span className="font-medium">{actorName(event)}</span>
                              <span className="text-muted-foreground">
                                {event.kind === 'created'
                                  ? t('创建了')
                                  : event.kind === 'completed'
                                    ? t('完成了')
                                    : t('更新了')}
                              </span>
                              <button
                                type="button"
                                onClick={() => onOpenTask(event.task.id)}
                                className="max-w-full truncate text-left text-primary hover:underline"
                              >
                                {event.task.title}
                              </button>
                              <Badge
                                variant="outline"
                                className={cn(
                                  'h-4.5 rounded-md px-1.5 text-[10px] font-normal',
                                  isPendingTask(event.task)
                                    ? 'border-list-pending/30 text-list-pending'
                                    : 'border-border/80 text-muted-foreground',
                                )}
                              >
                                {taskStatusLabel(event.task)}
                              </Badge>
                            </p>
                            <p className="text-[10.5px] text-muted-foreground/70">
                              {relativeTime(event.at, locale, now)}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 优先级细分 */}
          <div className={cn(CARD_CLASS, 'min-h-72')}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                  <Flag className="size-3.5 text-muted-foreground" />
                  {t('优先级细分')}
                </h2>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {t('全面了解工作优先级的确定方式。')}{' '}
                  <button
                    type="button"
                    onClick={() => onSwitchTab('board')}
                    className="text-primary hover:underline"
                  >
                    {t('查看所有工作项')}
                  </button>
                </p>
              </div>
            </div>
            <div className="mt-5 flex flex-1 flex-col justify-end">
              <div className="relative flex h-36 items-end justify-around gap-6 border-b border-l border-border/70 px-4">
                <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
                  {[0, 1, 2, 3].map((line) => (
                    <span key={line} className="block border-t border-dashed border-border/40" />
                  ))}
                </div>
                {PRIORITY_ORDER.map((priority) => {
                  const count = priorityCounts[priority]
                  const meta = PRIORITY_META[priority]
                  const heightPercent =
                    count === 0 ? 0 : Math.max(8, (count / maxPriorityCount) * 100)
                  return (
                    <div
                      key={priority}
                      className="relative z-10 flex h-full flex-1 items-end justify-center"
                    >
                      <div
                        className="w-10 rounded-t-md transition-all"
                        style={{
                          height: `${heightPercent}%`,
                          backgroundColor: count === 0 ? 'transparent' : meta.color,
                        }}
                        title={`${tText(meta.label)}: ${count}`}
                      />
                    </div>
                  )
                })}
              </div>
              <div className="flex justify-around gap-6 px-4 pt-2">
                {PRIORITY_ORDER.map((priority) => {
                  const meta = PRIORITY_META[priority]
                  return (
                    <div key={priority} className="flex flex-1 flex-col items-center gap-0.5">
                      <span
                        className="flex items-center gap-1 text-[11px] font-medium"
                        style={{ color: meta.color }}
                      >
                        <Flag className="size-3" />
                        {tText(meta.label)}
                      </span>
                      <span className="text-[10.5px] text-muted-foreground tabular-nums">
                        {priorityCounts[priority]}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* 工作类型（按标签分布） */}
          <div className={cn(CARD_CLASS, 'min-h-72')}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                  <Layers className="size-3.5 text-muted-foreground" />
                  {t('工作类型')}
                </h2>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {t('按标签对工作项进行细分。')}{' '}
                  <button
                    type="button"
                    onClick={() => onSwitchTab('list')}
                    className="text-primary hover:underline"
                  >
                    {t('查看所有工作项')}
                  </button>
                </p>
              </div>
            </div>
            {totalTasks === 0 ? (
              <p className="py-10 text-center text-[12px] text-muted-foreground">
                {t('还没有工作项')}
              </p>
            ) : (
              <div className="mt-4 flex flex-1 flex-col justify-center gap-2.5">
                <div className="flex items-center gap-2 px-0.5 text-[10.5px] font-medium text-muted-foreground">
                  <span className="w-28 shrink-0">{t('类型')}</span>
                  <span className="flex-1">{t('分配')}</span>
                  <span className="w-10 shrink-0 text-right">{t('占比')}</span>
                </div>
                {typeRows.map((row) => (
                  <div key={row.key} className="flex items-center gap-2 text-[12px]">
                    <span className="flex w-28 shrink-0 items-center gap-1.5 truncate">
                      {row.emoji !== null ? (
                        <span className="text-[12px] leading-none">{row.emoji}</span>
                      ) : (
                        <Tags className="size-3.5 shrink-0 text-muted-foreground/70" />
                      )}
                      <span className="truncate" title={row.label}>
                        {row.label}
                      </span>
                    </span>
                    <div className="h-5 min-w-0 flex-1 overflow-hidden rounded bg-muted/70">
                      <div
                        className="h-full rounded bg-foreground/70 transition-all"
                        style={{ width: `${row.percent}%` }}
                      />
                    </div>
                    <span className="w-10 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">
                      {row.percent}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 项目概览文字 + README */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className={cn(CARD_CLASS, 'min-h-56')}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                  <FileText className="size-3.5 text-muted-foreground" />
                  {t('项目概览文字')}
                </h2>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {t('支持 Markdown，所有工作区成员共享。')}
                </p>
              </div>
              {!editing && (
                <Button
                  variant="outline"
                  size="xs"
                  className="gap-1"
                  onClick={() => {
                    setDraft(project.overview)
                    setOverviewError(null)
                    setEditing(true)
                  }}
                >
                  <Pencil className="size-3" />
                  {t('编辑')}
                </Button>
              )}
            </div>
            {editing ? (
              <div className="mt-3 flex flex-1 flex-col gap-2">
                <MarkdownEditor
                  value={draft}
                  onChange={(value) => {
                    setDraft(value)
                    setOverviewError(null)
                  }}
                  placeholder={t('介绍项目目标、范围、关键说明…（支持 Markdown）')}
                  minHeightClass="min-h-36"
                  ariaLabel={t('项目概览文字')}
                />
                {overviewError !== null && (
                  <p className="text-[11px] text-destructive">{overviewError}</p>
                )}
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={() => {
                      setDraft(project.overview)
                      setOverviewError(null)
                      setEditing(false)
                    }}
                  >
                    {t('取消')}
                  </Button>
                  <Button size="sm" disabled={saving} onClick={() => void saveOverview()}>
                    {saving ? t('保存中…') : t('保存')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex-1">
                {project.overview.trim().length > 0 ? (
                  <MarkdownView markdown={project.overview} />
                ) : (
                  <p className="rounded-xl border border-dashed border-border/70 px-3 py-6 text-center text-[11.5px] leading-5 text-muted-foreground">
                    {t('还没有项目概览文字。点击「编辑」添加项目目标、范围或说明。')}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className={cn(CARD_CLASS, 'min-h-56')}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                  <FileText className="size-3.5 text-muted-foreground" />
                  README
                </h2>
                <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                  {readme?.exists === true && readme.name !== null
                    ? readme.name
                    : t('项目说明')}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label={t('刷新')}
                onClick={loadReadme}
              >
                <RefreshCw className="size-3.5" />
              </Button>
            </div>
            <div className="mt-3 max-h-72 flex-1 overflow-y-auto pr-1">
              {readmeLoading ? (
                <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">
                  {t('正在读取 README…')}
                </p>
              ) : readme === null ? (
                <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">
                  {t('无法读取 README。')}
                </p>
              ) : !readme.exists ? (
                <p className="px-3 py-6 text-center text-[12px] leading-5 text-muted-foreground">
                  {t('工作区根目录下没有 `README.md`。在 `&lt;workspace&gt;/README.md` 写项目说明后会自动出现在这里。')}
                </p>
              ) : (
                <MarkdownView markdown={readme.body} />
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
