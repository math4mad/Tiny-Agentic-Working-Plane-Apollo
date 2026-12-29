/**
 * Goals / OKR 轻量实体页面（Asana P1-9）。
 */
import { useCallback, useEffect, useState } from 'react'
import { Flag, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import {
  createGoalApi,
  deleteGoalApi,
  fetchGoals,
  updateGoalApi,
  type Goal,
} from '@/api/goals'
import { selectProjects } from '@/store/workspaceSelectors'
import { useAppSelector } from '@/store/hooks'
import { cn } from '@/lib/utils'

const STATUS_LABEL: Record<Goal['status'], string> = {
  draft: '草稿',
  active: '进行中',
  paused: '暂停',
  completed: '已完成',
}

const STATUS_NEXT: Record<Goal['status'], Goal['status']> = {
  draft: 'active',
  active: 'completed',
  completed: 'active',
  paused: 'active',
}

interface KrDraft {
  title: string
  current: string
  target: string
  unit: string
}

export function GoalsPage() {
  const { tText } = useT()
  const projects = useAppSelector(selectProjects)
  const [goals, setGoals] = useState<Goal[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')
  const [projectIds, setProjectIds] = useState<string[]>([])
  const [keyResults, setKeyResults] = useState<KrDraft[]>([])

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      setGoals(await fetchGoals())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载 Goals 失败'))
    } finally {
      setLoading(false)
    }
  }, [tText])

  useEffect(() => {
    void load()
  }, [load])

  const submit = async (): Promise<void> => {
    if (title.trim().length === 0) {
      setError(tText('Goal 标题不能为空'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      await createGoalApi({
        title: title.trim(),
        description: description.trim(),
        status: 'active',
        periodStart: periodStart.length > 0 ? periodStart : null,
        periodEnd: periodEnd.length > 0 ? periodEnd : null,
        projectIds,
        keyResults: keyResults
          .filter((item) => item.title.trim().length > 0)
          .map((item) => ({
            title: item.title.trim(),
            current: Number(item.current || 0),
            target: Number(item.target || 1),
            unit: item.unit.trim(),
          })),
      })
      setTitle('')
      setDescription('')
      setPeriodStart('')
      setPeriodEnd('')
      setProjectIds([])
      setKeyResults([])
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('创建 Goal 失败'))
    } finally {
      setBusy(false)
    }
  }

  const cycleStatus = async (goal: Goal): Promise<void> => {
    setBusy(true)
    try {
      await updateGoalApi({ id: goal.id, expectedVersion: goal.version, status: STATUS_NEXT[goal.status] })
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('更新 Goal 失败'))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (goal: Goal): Promise<void> => {
    setBusy(true)
    try {
      await deleteGoalApi(goal.id)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('删除 Goal 失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col px-7 pt-10">
        <header className="flex items-center gap-2 pb-2">
          <Flag className="size-5 text-primary" strokeWidth={2.2} />
          <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em]">{tText('Goals / OKR')}</h1>
          <Button variant="outline" size="xs" className="ml-auto gap-1" onClick={() => void load()}>
            <RefreshCw className="size-3" />
            {tText('刷新')}
          </Button>
        </header>
        <p className="pb-3 text-[12.5px] text-muted-foreground">
          {tText('轻量目标与关键结果；进度按 KR 自动计算，无 KR 时按关联项目完成率推导。')}
        </p>
        {error !== null && (
          <div className="mb-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
            {error}
          </div>
        )}

        <section className="mb-4 rounded-xl border border-border/70 bg-card/70 p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              aria-label={tText('Goal 标题')}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={tText('目标标题')}
              maxLength={160}
              className="h-8 rounded-lg border border-border/70 bg-card px-2 text-[12px]"
            />
            <input
              aria-label={tText('Goal 描述')}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={tText('描述（可选）')}
              className="h-8 rounded-lg border border-border/70 bg-card px-2 text-[12px]"
            />
            <input
              type="date"
              aria-label={tText('开始日期')}
              value={periodStart}
              onChange={(event) => setPeriodStart(event.target.value)}
              className="h-8 rounded-lg border border-border/70 bg-card px-2 text-[12px]"
            />
            <input
              type="date"
              aria-label={tText('结束日期')}
              value={periodEnd}
              onChange={(event) => setPeriodEnd(event.target.value)}
              className="h-8 rounded-lg border border-border/70 bg-card px-2 text-[12px]"
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {projects.map((project) => (
              <label key={project.id} className="flex items-center gap-1 text-[11px]">
                <input
                  type="checkbox"
                  checked={projectIds.includes(project.id)}
                  onChange={(event) =>
                    setProjectIds((current) =>
                      event.target.checked
                        ? [...current, project.id]
                        : current.filter((id) => id !== project.id),
                    )
                  }
                />
                {project.name}
              </label>
            ))}
          </div>
          <div className="mt-2 flex flex-col gap-1.5">
            {keyResults.map((kr, index) => (
              <div key={index} className="flex flex-wrap items-center gap-1.5">
                <input
                  placeholder={tText('关键结果标题')}
                  value={kr.title}
                  onChange={(event) =>
                    setKeyResults((current) =>
                      current.map((item, i) => (i === index ? { ...item, title: event.target.value } : item)),
                    )
                  }
                  className="h-7 min-w-40 flex-1 rounded-md border border-border/70 bg-card px-1.5 text-[11px]"
                />
                <input
                  type="number"
                  placeholder="current"
                  value={kr.current}
                  onChange={(event) =>
                    setKeyResults((current) =>
                      current.map((item, i) => (i === index ? { ...item, current: event.target.value } : item)),
                    )
                  }
                  className="h-7 w-20 rounded-md border border-border/70 bg-card px-1.5 text-[11px]"
                />
                <input
                  type="number"
                  placeholder="target"
                  value={kr.target}
                  onChange={(event) =>
                    setKeyResults((current) =>
                      current.map((item, i) => (i === index ? { ...item, target: event.target.value } : item)),
                    )
                  }
                  className="h-7 w-20 rounded-md border border-border/70 bg-card px-1.5 text-[11px]"
                />
                <input
                  placeholder={tText('单位')}
                  value={kr.unit}
                  onChange={(event) =>
                    setKeyResults((current) =>
                      current.map((item, i) => (i === index ? { ...item, unit: event.target.value } : item)),
                    )
                  }
                  className="h-7 w-16 rounded-md border border-border/70 bg-card px-1.5 text-[11px]"
                />
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setKeyResults((current) => current.filter((_, i) => i !== index))}
                >
                  {tText('移除')}
                </Button>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="xs"
                onClick={() => setKeyResults((current) => [...current, { title: '', current: '0', target: '100', unit: '%' }])}
              >
                {tText('添加关键结果')}
              </Button>
              <Button size="xs" disabled={busy} onClick={() => void submit()}>
                {tText('创建 Goal')}
              </Button>
            </div>
          </div>
        </section>

        {loading ? (
          <p className="py-6 text-[13px] text-muted-foreground">{tText('正在加载 Goals…')}</p>
        ) : goals.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/70 px-3 py-6 text-center text-[12px] text-muted-foreground">
            {tText('还没有 Goal。')}
          </p>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto pb-6">
            <div className="flex flex-col gap-2">
              {goals.map((goal) => (
                <article key={goal.id} className="rounded-xl border border-border/70 bg-card/75 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold">{goal.title}</span>
                    <span className="rounded-md border border-border/70 px-1.5 py-px text-[10px] text-muted-foreground">
                      {tText(STATUS_LABEL[goal.status])}
                    </span>
                    {goal.periodStart !== null && (
                      <span className="text-[10px] text-muted-foreground">{goal.periodStart} – {goal.periodEnd}</span>
                    )}
                    <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{goal.progress}%</span>
                    <Button variant="ghost" size="xs" className="h-6" disabled={busy} onClick={() => void cycleStatus(goal)}>
                      {tText('推进状态')}
                    </Button>
                    <Button variant="ghost" size="xs" className="h-6 text-destructive" disabled={busy} onClick={() => void remove(goal)}>
                      <Trash2 className="size-3" />
                    </Button>
                  </div>
                  {goal.description.length > 0 && (
                    <p className="mt-1 text-[11.5px] text-muted-foreground">{goal.description}</p>
                  )}
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${goal.progress}%` }} />
                  </div>
                  {goal.keyResults.length > 0 && (
                    <ul className="mt-2 flex flex-col gap-1 text-[11px]">
                      {goal.keyResults.map((kr) => (
                        <li key={kr.id} className={cn('flex items-center gap-2 text-muted-foreground')}>
                          <span className="min-w-0 flex-1 truncate">{kr.title}</span>
                          <span className="tabular-nums">{kr.current}/{kr.target} {kr.unit}</span>
                          <span className="w-8 text-right tabular-nums">{kr.percent ?? 0}%</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
