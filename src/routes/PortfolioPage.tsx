/**
 * Portfolio / Program 只读组合视图（Asana P1-8）。
 */
import { useCallback, useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Briefcase, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import {
  fetchPortfolio,
  fetchPortfolioInitiatives,
  type InitiativeOption,
  type PortfolioReport,
} from '@/api/portfolio'
import { cn } from '@/lib/utils'

const HEALTH_LABEL: Record<string, string> = {
  on_track: '正常',
  at_risk: '有风险',
  off_track: '偏离',
}

const HEALTH_CLASS: Record<string, string> = {
  on_track: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  at_risk: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  off_track: 'border-destructive/35 bg-destructive/10 text-destructive',
}

function hours(minutes: number): string {
  return (minutes / 60).toFixed(1).replace(/\.0$/, '')
}

export function PortfolioPage() {
  const { tText } = useT()
  const [report, setReport] = useState<PortfolioReport | null>(null)
  const [initiatives, setInitiatives] = useState<InitiativeOption[]>([])
  const [initiativeId, setInitiativeId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const next = await fetchPortfolio({ initiativeId: initiativeId.length > 0 ? initiativeId : null })
      setReport(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载组合视图失败'))
    } finally {
      setLoading(false)
    }
  }, [initiativeId, tText])

  useEffect(() => {
    void fetchPortfolioInitiatives()
      .then(setInitiatives)
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-7 pt-10">
        <header className="flex flex-wrap items-center gap-2 pb-2">
          <Briefcase className="size-5 text-primary" strokeWidth={2.2} />
          <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em]">
            {tText('Portfolio 组合视图')}
          </h1>
          <div className="ml-auto flex items-center gap-2">
            <select
              aria-label={tText('按 Initiative 筛选')}
              value={initiativeId}
              onChange={(event) => setInitiativeId(event.target.value)}
              className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
            >
              <option value="">{tText('全部项目')}</option>
              {initiatives.map((initiative) => (
                <option key={initiative.id} value={initiative.id}>
                  {initiative.title}
                </option>
              ))}
            </select>
            <Button variant="outline" size="xs" className="gap-1" onClick={() => void load()}>
              <RefreshCw className="size-3" />
              {tText('刷新')}
            </Button>
          </div>
        </header>
        <p className="pb-3 text-[12.5px] text-muted-foreground">
          {tText('跨项目聚合健康度、进度、里程碑与工时；仅统计当前主体可见的项目与任务。')}
        </p>
        {error !== null && (
          <div className="mb-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
            {error}
          </div>
        )}
        {loading ? (
          <p className="py-6 text-[13px] text-muted-foreground">{tText('正在加载组合视图…')}</p>
        ) : report === null ? null : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                [tText('项目'), report.projectCount],
                [tText('任务'), report.totalTasks],
                [tText('已完成'), report.doneTasks],
                [tText('逾期'), report.overdueTasks],
                [tText('记录工时 (h)'), hours(report.totalTrackedMinutes)],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border border-border/70 bg-card/70 px-3 py-2">
                  <p className="text-[10.5px] text-muted-foreground">{label}</p>
                  <p className="text-[16px] font-semibold tabular-nums">{value}</p>
                </div>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pb-6">
              <div className="flex flex-col gap-2">
                {report.projects.map((project) => (
                  <article key={project.projectId} className="rounded-xl border border-border/70 bg-card/75 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to="/projects/$projectId"
                        params={{ projectId: project.projectId }}
                        className="text-[13px] font-semibold hover:text-primary hover:underline"
                      >
                        {project.name}
                      </Link>
                      {project.kind === 'branch' && (
                        <span className="rounded border border-border/70 px-1 text-[10px] text-muted-foreground">branch</span>
                      )}
                      <span className="text-[10.5px] text-muted-foreground">{project.areaName ?? tText('未分组')}</span>
                      {project.health !== null && (
                        <span className={cn('rounded-md border px-1.5 py-px text-[10px]', HEALTH_CLASS[project.health] ?? '')}>
                          {tText(HEALTH_LABEL[project.health] ?? project.health)}
                        </span>
                      )}
                      <span className="ml-auto text-[10.5px] text-muted-foreground tabular-nums">
                        {project.progressPercent}% · {project.doneTasks}/{project.totalTasks}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${project.progressPercent}%` }} />
                    </div>
                    <p className="mt-1.5 flex flex-wrap gap-x-3 text-[10.5px] text-muted-foreground">
                      <span>{tText('逾期')} {project.overdueTasks}</span>
                      <span>{tText('里程碑')} {project.milestonesDone}/{project.milestoneCount}</span>
                      <span>{tText('工时')} {hours(project.trackedMinutes)} h</span>
                      <span>{tText('估算')} {hours(project.estimateMinutes)} h</span>
                      {project.latestUpdateAt !== null && (
                        <span>{tText('最近更新')} {project.latestUpdateAt.slice(0, 10)}</span>
                      )}
                    </p>
                    {project.latestUpdateBody !== null && (
                      <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground/85">{project.latestUpdateBody}</p>
                    )}
                  </article>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  )
}
