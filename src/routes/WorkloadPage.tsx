/**
 * Workload / Capacity 轻量视图（Asana 吸纳 P0-3）：
 * 跨项目按成员聚合活跃任务、估算与工时，红/黄/绿超载提示，并支持快速改派/改期。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import { Gauge, RefreshCw } from 'lucide-react'
import { USERS_QUERY } from '@/apollo/authGraphql'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { todayIso } from '@/domain/date'
import { weekRange } from '@/domain/views'
import {
  fetchWorkloadCapacity,
  fetchWorkloadReport,
  updateWorkloadCapacity,
  type WorkloadReport,
  type WorkloadRow,
} from '@/api/workload'
import { updateTask } from '@/api/tasks'
import { selectProjects } from '@/store/workspaceSelectors'
import { useAppSelector } from '@/store/hooks'
import { cn } from '@/lib/utils'

const TONE_CLASS: Record<WorkloadRow['tone'], string> = {
  ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  near: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  over: 'border-destructive/35 bg-destructive/10 text-destructive',
}

const TONE_BAR: Record<WorkloadRow['tone'], string> = {
  ok: 'bg-emerald-500',
  near: 'bg-amber-500',
  over: 'bg-destructive',
}

const TONE_LABEL: Record<WorkloadRow['tone'], string> = {
  ok: '正常',
  near: '接近上限',
  over: '超载',
}

function hours(minutes: number): string {
  return (minutes / 60).toFixed(1).replace(/\.0$/, '')
}

/** 工作负荷页面（/workload）。 */
export function WorkloadPage() {
  const { tText } = useT()
  const projects = useAppSelector(selectProjects)
  const initialWeek = useMemo(() => weekRange(todayIso()), [])
  const [from, setFrom] = useState(initialWeek.start)
  const [to, setTo] = useState(initialWeek.end)
  const [projectId, setProjectId] = useState('')
  const [report, setReport] = useState<WorkloadReport | null>(null)
  const [defaultHours, setDefaultHours] = useState('40')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { data: usersData } = useQuery<{
    users: Array<{ id: string; username: string; name: string }>
  }>(USERS_QUERY, { fetchPolicy: 'cache-first' })
  const users = useMemo(() => usersData?.users ?? [], [usersData?.users])

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const [nextReport, capacity] = await Promise.all([
        fetchWorkloadReport({ from, to, projectId: projectId.length > 0 ? projectId : null }),
        fetchWorkloadCapacity(),
      ])
      setReport(nextReport)
      setDefaultHours(String(capacity.defaultWeeklyHours))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载工作负荷失败'))
    } finally {
      setLoading(false)
    }
  }, [from, to, projectId, tText])

  useEffect(() => {
    void load()
  }, [load])

  const saveCapacity = async (): Promise<void> => {
    const parsed = Number(defaultHours)
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError(tText('周容量必须为非负数字'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      await updateWorkloadCapacity({ defaultWeeklyHours: parsed })
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('保存失败'))
    } finally {
      setBusy(false)
    }
  }

  const patchTask = async (
    taskId: string,
    patch: { assigneeId?: string | null; dueDate?: string | null },
  ): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await updateTask(taskId, patch)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('更新任务失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-7 pt-10">
        <header className="flex flex-wrap items-end justify-between gap-3 pb-2">
          <div className="flex items-center gap-2">
            <Gauge className="size-5 shrink-0 text-primary" strokeWidth={2.2} />
            <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em]">
              {tText('工作负荷 / Capacity')}
            </h1>
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="xs" className="gap-1" onClick={() => void load()}>
              <RefreshCw className="size-3" />
              {tText('刷新')}
            </Button>
          </div>
        </header>
        <p className="pb-3 text-[12.5px] text-muted-foreground">
          {tText('按成员工时与估算聚合跨项目负荷；仅统计当前主体可见的任务。')}
        </p>

        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-card/60 px-3 py-2 text-[11.5px]">
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{tText('从')}</span>
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{tText('至')}</span>
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{tText('项目')}</span>
            <select
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
            >
              <option value="">{tText('全部项目')}</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>
          <span className="ml-auto flex items-center gap-1.5">
            <span className="text-muted-foreground">{tText('默认周容量（小时）')}</span>
            <input
              type="number"
              min={0}
              max={168}
              step={0.5}
              value={defaultHours}
              onChange={(event) => setDefaultHours(event.target.value)}
              className="h-7 w-16 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
            />
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void saveCapacity()}>
              {tText('保存容量')}
            </Button>
          </span>
        </div>

        {error !== null && (
          <div className="mb-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <p className="px-1 py-6 text-[13px] text-muted-foreground">{tText('正在加载工作负荷…')}</p>
        ) : report === null || report.rows.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 pb-16 text-center">
            <Gauge className="size-6 text-muted-foreground/40" />
            <p className="text-[13px] text-muted-foreground">{tText('暂无负荷数据')}</p>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto pb-6">
            <p className="mb-2 text-[11px] text-muted-foreground/80">
              {tText('总记录工时')}：{hours(report.totalTrackedMinutes)} h · {tText('生成时间')}：
              {new Date(report.generatedAt).toLocaleString()}
            </p>
            <div className="flex flex-col gap-3">
              {report.rows.map((row) => {
                const width = Math.min(100, row.utilizationPercent)
                return (
                  <section
                    key={row.assigneeId}
                    className={cn(
                      'rounded-xl border p-3 transition-colors',
                      TONE_CLASS[row.tone],
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold">{row.assigneeName}</span>
                      <span className="rounded-md border border-current/30 px-1.5 py-px text-[10.5px] font-medium">
                        {tText(TONE_LABEL[row.tone])}
                      </span>
                      <span className="text-[11.5px] tabular-nums">
                        {row.utilizationPercent}% · {hours(row.loadMinutes)} / {hours(row.capacityMinutes)} h
                      </span>
                      <span className="ml-auto text-[10.5px] opacity-80">
                        {tText('任务')} {row.taskCount} · {tText('逾期')} {row.overdueCount} ·{' '}
                        {tText('工时')} {hours(row.trackedMinutes)} h · {tText('估算')}{' '}
                        {hours(row.estimateMinutes)} h
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-background/60">
                      <div
                        className={cn('h-full rounded-full', TONE_BAR[row.tone])}
                        style={{ width: `${width}%` }}
                      />
                    </div>
                    {row.tasks.length > 0 && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-[11px] text-muted-foreground select-none">
                          {tText('查看 / 改派 / 改期')}（{row.tasks.length}）
                        </summary>
                        <ul className="mt-2 flex flex-col gap-1.5">
                          {row.tasks.map((task) => (
                            <li
                              key={task.taskId}
                              className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-card/70 px-2 py-1.5 text-[11.5px]"
                            >
                              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                                {task.title}
                              </span>
                              <select
                                aria-label={tText('改派负责人')}
                                disabled={busy}
                                value={row.assigneeId === 'unassigned' ? '' : row.assigneeId}
                                onChange={(event) =>
                                  void patchTask(task.taskId, {
                                    assigneeId: event.target.value.length > 0 ? event.target.value : null,
                                  })
                                }
                                className="h-6 rounded-md border border-border/70 bg-card px-1 text-[10.5px]"
                              >
                                <option value="">{tText('未分配')}</option>
                                {users.map((user) => (
                                  <option key={user.id} value={user.id}>
                                    {user.name || user.username}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="date"
                                aria-label={tText('改期')}
                                disabled={busy}
                                value={task.dueDate ?? ''}
                                onChange={(event) =>
                                  void patchTask(task.taskId, {
                                    dueDate: event.target.value.length > 0 ? event.target.value : null,
                                  })
                                }
                                className="h-6 rounded-md border border-border/70 bg-card px-1 text-[10.5px]"
                              />
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </section>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
