/**
 * 项目视图的扩展页签外壳与 Overview / TimeLine。
 *
 * 面板视觉参照 Tiny-Todo：居中 max-w-3xl 卡片、带图标标题行与列表摘要。
 * Stage / Git Tree / Research 各自拆成独立文件，共享这里的布局与排序控件。
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  FileText,
  RefreshCw,
  ScrollText,
} from 'lucide-react'
import { MarkdownView } from '@/components/MarkdownView'
import { Button } from '@/components/ui/button'
import { fetchReadme } from '@/api/repo'
import { addDays, fromIsoDate, todayIso } from '@/domain/date'
import {
  fetchProjectTimeline,
  rescheduleTimelineTask,
  type TimelineReport,
} from '@/api/timeline'
import { useT } from '@/i18n'
import type { ReadmeResult } from '@/shared/repoApi'
import { cn } from '@/lib/utils'

/** 时间戳 → `MM-DD HH:mm`。 */
export function stamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 页签的通用外壳：居中卡片 + 标题行 + 刷新按钮。 */
export function PanelShell({
  icon,
  title,
  hint,
  onRefresh,
  children,
}: {
  icon: typeof ScrollText
  title: string
  hint: string
  onRefresh?: () => void
  children: ReactNode
}) {
  const { t } = useT()
  const Icon = icon
  return (
    <section className="flex min-h-0 w-full flex-1 flex-col overflow-hidden px-7 pb-5">
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center gap-2 px-1">
          <Icon className="size-4 text-primary/80" />
          <h2 className="text-[13px] font-semibold">{title}</h2>
          <span className="truncate text-[11px] text-muted-foreground/80">{hint}</span>
          {onRefresh !== undefined && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="ml-auto text-muted-foreground"
              aria-label={t('刷新')}
              onClick={onRefresh}
            >
              <RefreshCw className="size-3.5" />
            </Button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border/70 bg-card/85 p-2 shadow-xs">
          {children}
        </div>
      </div>
    </section>
  )
}

/** 空状态 / 提示行。 */
export function Hint({ children }: { children: ReactNode }) {
  return (
    <p className="px-3 py-8 text-center text-[12px] leading-5 text-muted-foreground/75">
      {children}
    </p>
  )
}

/** 面板内的小工具条：搜索 + 排序。 */
export function PanelToolbar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1.5 px-1 pt-1 pb-2">{children}</div>
}

/** 排序切换按钮组：时间倒序 / 正序。 */
export function SortToggle({
  descending,
  onChange,
  descendingLabel = '时间倒序',
  ascendingLabel = '时间正序',
}: {
  descending: boolean
  onChange: (descending: boolean) => void
  descendingLabel?: string
  ascendingLabel?: string
}) {
  const { tText } = useT()
  return (
    <div className="ml-auto flex items-center gap-1">
      <button
        type="button"
        onClick={() => onChange(true)}
        className={cn(
          'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] transition-colors',
          descending
            ? 'bg-primary/10 font-medium text-primary'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
      >
        <ArrowDownWideNarrow className="size-3.5" />
        {tText(descendingLabel)}
      </button>
      <button
        type="button"
        onClick={() => onChange(false)}
        className={cn(
          'inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] transition-colors',
          !descending
            ? 'bg-primary/10 font-medium text-primary'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
      >
        <ArrowUpNarrowWide className="size-3.5" />
        {tText(ascendingLabel)}
      </button>
    </div>
  )
}

/** Overview：渲染工作区根目录的 README。 */
export function ReadmePanel() {
  const { t } = useT()
  const [readme, setReadme] = useState<ReadmeResult | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback((): void => {
    setLoading(true)
    void fetchReadme()
      .then(setReadme)
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    load()
  }, [load])

  return (
    <PanelShell
      icon={FileText}
      title="README"
      hint={readme?.exists === true && readme.name !== null ? readme.name : t('项目说明')}
      onRefresh={load}
    >
      {loading ? (
        <Hint>{t('正在读取 README…')}</Hint>
      ) : readme === null ? (
        <Hint>{t('无法读取 README。')}</Hint>
      ) : !readme.exists ? (
        <Hint>
          {t('工作区根目录下没有 `README.md`。在 `&lt;workspace&gt;/README.md` 写项目说明后会自动出现在这里。')}
        </Hint>
      ) : (
        <article className="px-4 py-3 pb-6">
          <MarkdownView markdown={readme.body} />
        </article>
      )}
    </PanelShell>
  )
}

/** TimeLine：项目里程碑时间线（按目标日期展示阶段与进度）。 */
export function TimelinePanel({ projectId }: { projectId?: string }) {
  const { tText } = useT()
  const [report, setReport] = useState<TimelineReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragTaskId, setDragTaskId] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    if (projectId === undefined) return
    setLoading(true)
    setError(null)
    try {
      setReport(await fetchProjectTimeline(projectId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载项目时间线失败'))
    } finally {
      setLoading(false)
    }
  }, [projectId, tText])

  useEffect(() => {
    void load()
  }, [load])

  const dayIndex = (date: string): number =>
    Math.round((fromIsoDate(date).getTime() - fromIsoDate(startDate).getTime()) / 86_400_000)

  const startDate = report?.startDate ?? todayIso()
  const endDate = report?.endDate ?? todayIso()
  const totalDays = Math.max(1, dayIndex(endDate) + 1)
  const widthPercent = (days: number): number => Math.max(2, (days / totalDays) * 100)
  const todayOffset = Math.min(totalDays, Math.max(0, dayIndex(report?.today ?? todayIso())))

  const dropOn = async (event: React.DragEvent<HTMLDivElement>): Promise<void> => {
    event.preventDefault()
    const taskId = dragTaskId ?? event.dataTransfer.getData('text/timeline-task')
    setDragTaskId(null)
    if (!taskId || !report) return
    const bar = report.bars.find((item) => item.taskId === taskId)
    if (!bar) return
    const rect = event.currentTarget.getBoundingClientRect()
    const offsetDays = Math.max(0, Math.min(totalDays - 1, Math.floor(((event.clientX - rect.left) / rect.width) * totalDays)))
    const anchor = bar.dueDate ?? bar.endDate
    const baseStart = dayIndex(bar.dueDate !== null ? bar.dueDate : bar.startDate)
    const nextDue = addDays(startDate, Math.max(0, offsetDays))
    if (nextDue === bar.dueDate) return
    void anchor
    void baseStart
    setBusy(true)
    setError(null)
    try {
      await rescheduleTimelineTask({ taskId, dueDate: nextDue })
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('改期失败（请检查依赖截止日）'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <PanelShell icon={ScrollText} title="TimeLine" hint={tText('项目甘特图（只读依赖 + 拖拽改期）')}>
      <div className="flex items-center gap-2 px-3 pb-2">
        <span className="text-[10.5px] text-muted-foreground/75">
          {tText('拖动任务条到目标日期改期；自动校验前置/后续依赖截止日。')}
        </span>
        <Button variant="outline" size="xs" className="ml-auto" onClick={() => void load()}>
          {tText('刷新')}
        </Button>
      </div>
      {error !== null && (
        <div className="mx-3 mb-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">{error}</div>
      )}
      {loading && report === null ? (
        <Hint>{tText('正在加载时间线…')}</Hint>
      ) : report === null || report.bars.length === 0 ? (
        <div className="mt-2 flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/70 px-6 py-12 text-center">
          <ScrollText className="size-6 text-muted-foreground/40" />
          <p className="text-[13px] text-foreground/80">{tText('暂无可展示的任务时间线')}</p>
        </div>
      ) : (
        <div className="px-3 pb-4">
          <div className="overflow-x-auto">
            <div className="relative min-w-[36rem]" style={{ opacity: busy ? 0.6 : 1 }}>
              <div className="mb-1 flex justify-between text-[10px] text-muted-foreground">
                <span>{startDate}</span>
                <span>{report.today} · {tText('今天')}</span>
                <span>{endDate}</span>
              </div>
              <div
                className="relative rounded-lg border border-border/60 bg-background/40"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => void dropOn(event)}
              >
                <div
                  className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-primary/60"
                  style={{ left: `${(todayOffset / totalDays) * 100}%` }}
                />
                {report.bars.map((bar) => {
                  const barStart = Math.max(0, dayIndex(bar.startDate))
                  const barEnd = Math.max(barStart + 1, dayIndex(bar.endDate) + 1)
                  const left = (barStart / totalDays) * 100
                  const width = widthPercent(barEnd - barStart)
                  return (
                    <div key={bar.taskId} className="relative h-9 border-b border-border/40 last:border-b-0">
                      <div
                        draggable
                        onDragStart={(event) => {
                          setDragTaskId(bar.taskId)
                          event.dataTransfer.setData('text/timeline-task', bar.taskId)
                        }}
                        title={`${bar.title} · ${bar.startDate} → ${bar.endDate}${bar.blockedByOpen.length > 0 ? ' · 有未完成前置依赖' : ''}`}
                        className={cn(
                          'absolute top-1.5 flex h-6 cursor-grab items-center gap-1 overflow-hidden rounded-md px-1.5 text-[10.5px] text-white shadow-xs active:cursor-grabbing',
                          bar.isOverdue ? 'bg-destructive' : bar.status === 'completed' ? 'bg-emerald-600' : 'bg-primary',
                        )}
                        style={{ left: `${left}%`, width: `${width}%` }}
                      >
                        {bar.blockedByOpen.length > 0 && <span aria-hidden="true">🔒</span>}
                        <span className="truncate">{bar.title}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
              {report.edges.length > 0 && (
                <p className="mt-2 text-[10.5px] text-muted-foreground">
                  {tText('依赖')}：{report.edges.length} {tText('条')}（
                  {report.edges.filter((edge) => edge.crossProject).length} {tText('条跨项目')}）
                </p>
              )}
              {report.milestones.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {report.milestones.map((milestone) => (
                    <span key={milestone.id} className="rounded-md border border-border/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      ◆ {milestone.title} {milestone.targetDate ?? ''} · {milestone.progressPercent}%
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </PanelShell>
  )
}
