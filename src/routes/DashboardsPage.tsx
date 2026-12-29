/**
 * 自定义 Reporting Dashboard 页面（Asana P1-10）：保存图表配置并渲染 6 类图表。
 */
import { useCallback, useEffect, useState } from 'react'
import { BarChart3, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import {
  createDashboardApi,
  deleteDashboardApi,
  fetchDashboardData,
  fetchDashboards,
  type Dashboard,
  type DashboardData,
  type DashboardWidget,
} from '@/api/dashboards'
import { selectProjects } from '@/store/workspaceSelectors'
import { useAppSelector } from '@/store/hooks'

const TYPES: DashboardWidget['type'][] = ['column', 'line', 'donut', 'number', 'burnUp', 'lollipop']
const METRICS: DashboardWidget['metric'][] = ['taskCount', 'completed', 'overdue', 'trackedMinutes', 'estimateMinutes', 'completionRate']
const GROUPS: DashboardWidget['groupBy'][] = ['status', 'priority', 'bucket', 'assignee', 'project', 'dueMonth', 'none']
const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#84cc16', '#ec4899']

function Chart({ widget }: { widget: DashboardData['widgets'][number] }) {
  if (widget.type === 'number') {
    return (
      <div className="flex h-28 items-center justify-center">
        <span className="text-[28px] font-semibold tabular-nums">{widget.total}</span>
      </div>
    )
  }
  const max = Math.max(1, ...widget.series.map((item) => item.value))
  if (widget.type === 'donut') {
    const total = Math.max(1, widget.series.reduce((sum, item) => sum + item.value, 0))
    const stops = widget.series
      .reduce<{ cursor: number; stops: string[] }>(
        (acc, item, index) => {
          const start = (acc.cursor / total) * 100
          const next = acc.cursor + item.value
          const end = (next / total) * 100
          return {
            cursor: next,
            stops: [...acc.stops, `${COLORS[index % COLORS.length]} ${start}% ${end}%`],
          }
        },
        { cursor: 0, stops: [] },
      )
      .stops
    return (
      <div className="flex items-center gap-3">
        <div className="size-24 rounded-full" style={{ background: `conic-gradient(${stops.join(', ') || '#e5e7eb 0% 100%'})` }} />
        <ul className="flex flex-col gap-1 text-[10.5px]">
          {widget.series.map((item, index) => (
            <li key={item.label} className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: COLORS[index % COLORS.length] }} />
              {item.label} · {item.value}
            </li>
          ))}
        </ul>
      </div>
    )
  }
  if (widget.type === 'line' || widget.type === 'burnUp') {
    const points = widget.series.map((item, index) => {
      const x = widget.series.length <= 1 ? 0 : (index / (widget.series.length - 1)) * 100
      const y = 100 - (item.value / max) * 100
      return [x, y]
    })
    const cumulative = widget.series.reduce<number[]>(
      (acc, item) => [...acc, (acc[acc.length - 1] ?? 0) + item.value],
      [],
    )
    const shown = widget.type === 'burnUp'
      ? cumulative.map((value, index) => {
          const x = widget.series.length <= 1 ? 0 : (index / (widget.series.length - 1)) * 100
          return [x, 100 - (value / Math.max(1, cumulative[cumulative.length - 1] ?? 1)) * 100]
        })
      : points
    return (
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-28 w-full">
        <polyline fill="none" stroke="#3b82f6" strokeWidth="2" vectorEffect="non-scaling-stroke" points={shown.map(([x, y]) => `${x},${y}`).join(' ')} />
      </svg>
    )
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {widget.series.slice(0, 8).map((item, index) => (
        <li key={item.label} className="flex items-center gap-2 text-[11px]">
          <span className="w-20 truncate text-muted-foreground">{item.label}</span>
          {widget.type === 'lollipop' ? (
            <span className="relative h-2 flex-1">
              <span className="absolute top-1/2 left-0 h-px bg-muted-foreground/40" style={{ width: `${(item.value / max) * 100}%` }} />
              <span className="absolute top-1/2 size-2 -translate-y-1/2 rounded-full" style={{ left: `${(item.value / max) * 100}%`, background: COLORS[index % COLORS.length] }} />
            </span>
          ) : (
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full" style={{ width: `${(item.value / max) * 100}%`, background: COLORS[index % COLORS.length] }} />
            </span>
          )}
          <span className="w-10 text-right tabular-nums">{item.value}</span>
        </li>
      ))}
    </ul>
  )
}

export function DashboardsPage() {
  const { tText } = useT()
  const projects = useAppSelector(selectProjects)
  const [dashboards, setDashboards] = useState<Dashboard[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [widgets, setWidgets] = useState<DashboardWidget[]>([{ title: '任务状态分布', type: 'column', metric: 'taskCount', groupBy: 'status', projectId: null }])
  const [projectId, setProjectId] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const list = await fetchDashboards()
      setDashboards(list)
      setSelectedId((current) => current ?? list[0]?.id ?? null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载 Dashboard 失败'))
    } finally {
      setLoading(false)
    }
  }, [tText])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (selectedId === null) { setData(null); return }
    void fetchDashboardData(selectedId).then(setData).catch(() => undefined)
  }, [selectedId])

  const create = async (): Promise<void> => {
    if (name.trim().length === 0) { setError(tText('Dashboard 名称不能为空')); return }
    setBusy(true)
    try {
      const created = await createDashboardApi({
        name: name.trim(),
        projectId: projectId.length > 0 ? projectId : null,
        widgets,
      })
      setName('')
      setSelectedId(created.id)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('创建 Dashboard 失败'))
    } finally { setBusy(false) }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-7 pt-10">
        <header className="flex items-center gap-2 pb-2">
          <BarChart3 className="size-5 text-primary" />
          <h1 className="text-[22px] font-semibold tracking-[-0.01em]">{tText('Reporting Dashboards')}</h1>
          <Button variant="outline" size="xs" className="ml-auto gap-1" onClick={() => void load()}>
            <RefreshCw className="size-3" />{tText('刷新')}
          </Button>
        </header>
        <p className="pb-3 text-[12.5px] text-muted-foreground">
          {tText('6 类图表（column / line / donut / number / burnUp / lollipop），按可见任务实时聚合。')}
        </p>
        {error !== null && <div className="mb-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">{error}</div>}

        <section className="mb-4 rounded-xl border border-border/70 bg-card/70 p-3">
          <div className="flex flex-wrap gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tText('Dashboard 名称')} className="h-8 w-48 rounded-lg border border-border/70 bg-card px-2 text-[12px]" />
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-8 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]">
              <option value="">{tText('工作区级')}</option>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
            <Button variant="outline" size="xs" onClick={() => setWidgets((list) => [...list, { title: '新图表', type: 'column', metric: 'taskCount', groupBy: 'status', projectId: null }])}>
              <Plus className="size-3" />{tText('添加图表')}
            </Button>
            <Button size="xs" disabled={busy} onClick={() => void create()}>{tText('创建 Dashboard')}</Button>
          </div>
          <div className="mt-2 flex flex-col gap-1.5">
            {widgets.map((widget, index) => (
              <div key={index} className="flex flex-wrap items-center gap-1.5">
                <input value={widget.title} onChange={(e) => setWidgets((list) => list.map((w, i) => i === index ? { ...w, title: e.target.value } : w))} className="h-7 w-40 rounded-md border border-border/70 bg-card px-1.5 text-[11px]" />
                <select value={widget.type} onChange={(e) => setWidgets((list) => list.map((w, i) => i === index ? { ...w, type: e.target.value as DashboardWidget['type'] } : w))} className="h-7 rounded-md border border-border/70 bg-card px-1 text-[10.5px]">{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
                <select value={widget.metric} onChange={(e) => setWidgets((list) => list.map((w, i) => i === index ? { ...w, metric: e.target.value as DashboardWidget['metric'] } : w))} className="h-7 rounded-md border border-border/70 bg-card px-1 text-[10.5px]">{METRICS.map((m) => <option key={m}>{m}</option>)}</select>
                <select value={widget.groupBy} onChange={(e) => setWidgets((list) => list.map((w, i) => i === index ? { ...w, groupBy: e.target.value as DashboardWidget['groupBy'] } : w))} className="h-7 rounded-md border border-border/70 bg-card px-1 text-[10.5px]">{GROUPS.map((g) => <option key={g}>{g}</option>)}</select>
                <Button variant="ghost" size="xs" className="h-6 text-destructive" onClick={() => setWidgets((list) => list.filter((_, i) => i !== index))}><Trash2 className="size-3" /></Button>
              </div>
            ))}
          </div>
        </section>

        {loading ? <p className="py-6 text-[13px] text-muted-foreground">{tText('正在加载 Dashboards…')}</p> : (
          <div className="grid min-h-0 flex-1 gap-4 overflow-hidden lg:grid-cols-[14rem_minmax(0,1fr)]">
            <div className="flex flex-col gap-1 overflow-y-auto pb-6">
              {dashboards.map((dashboard) => (
                <div key={dashboard.id} className="flex items-center gap-1">
                  <button type="button" onClick={() => setSelectedId(dashboard.id)} className={`min-w-0 flex-1 truncate rounded-lg px-2 py-1.5 text-left text-[12px] ${selectedId === dashboard.id ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-accent/50'}`}>
                    {dashboard.name}
                  </button>
                  <Button variant="ghost" size="xs" className="h-6 text-destructive" onClick={() => void deleteDashboardApi(dashboard.id).then(() => { if (selectedId === dashboard.id) setSelectedId(null); return load() })}>
                    <Trash2 className="size-3" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="min-h-0 overflow-y-auto pb-6">
              {data === null ? <p className="py-6 text-center text-[12px] text-muted-foreground">{tText('选择或创建 Dashboard')}</p> : (
                <div className="grid gap-3 md:grid-cols-2">
                  {data.widgets.map((widget) => (
                    <section key={widget.widgetId} className="rounded-xl border border-border/70 bg-card/75 p-3">
                      <h3 className="mb-2 text-[12px] font-semibold">{widget.title} <span className="font-normal text-muted-foreground">· {widget.type}</span></h3>
                      <Chart widget={widget} />
                    </section>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
