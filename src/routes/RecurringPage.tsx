/** Recurring Tasks 最小管理页（Asana P1-16）。 */
import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { createTaskRecurrence, deleteTaskRecurrence, fetchTaskRecurrences, runTaskRecurrence, updateTaskRecurrence, type TaskRecurrence } from '@/api/recurrences'
import { selectProjects } from '@/store/workspaceSelectors'
import { useAppSelector } from '@/store/hooks'

export function RecurringPage() {
  const { tText } = useT()
  const projects = useAppSelector(selectProjects)
  const [items, setItems] = useState<TaskRecurrence[]>([])
  const [projectId, setProjectId] = useState('')
  const [action, setAction] = useState('create_task')
  const [title, setTitle] = useState('')
  const [frequency, setFrequency] = useState('daily')
  const [cron, setCron] = useState('0 9 * * *')
  const [timezone, setTimezone] = useState('UTC')
  const [tags, setTags] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => { try { setItems(await fetchTaskRecurrences()) } catch (e) { setError(e instanceof Error ? e.message : tText('加载循环任务失败')) } }, [tText])
  useEffect(() => { void load() }, [load])
  const create = async (): Promise<void> => {
    const syncAction = action === 'sync_opencode_go_usage'
    if (!syncAction && title.trim().length === 0) { setError(tText('标题不能为空')); return }
    if (syncAction && projectId.length === 0) { setError(tText('请选择要展示 OpenCode 用量的目标项目')); return }
    setBusy(true); setError(null)
    try {
      await createTaskRecurrence({
        action,
        frequency,
        cron: frequency === 'cron' ? cron : undefined,
        timezone,
        template: {
          title: syncAction ? '同步 OpenCode Go 月度剩余用量' : title.trim(),
          notes: syncAction ? '定时请求 OpenCode Go usage 接口并更新项目标题头部 🔋 剩余百分比 chips。' : undefined,
          projectId: projectId || null,
          tags: syncAction ? [] : tags.split(',').map((t) => t.trim()).filter(Boolean),
        },
      })
      setTitle(''); setTags(''); await load()
    } catch (e) { setError(e instanceof Error ? e.message : tText('创建失败')) } finally { setBusy(false) }
  }
  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col px-7 pt-10">
        <header className="flex items-center gap-2 pb-2">
          <Repeat className="size-5 text-primary" />
          <h1 className="text-[22px] font-semibold tracking-[-0.01em]">{tText('Recurring Tasks')}</h1>
          <Button variant="outline" size="xs" className="ml-auto gap-1" onClick={() => void load()}><RefreshCw className="size-3" />{tText('刷新')}</Button>
        </header>
        <p className="pb-3 text-[12.5px] text-muted-foreground">{tText('按日/周/月或自定义 cron 自动创建下一次任务，或同步 OpenCode Go 月度剩余用量到项目标题 chips（由后台 tick 触发，可手动立即运行）。')}</p>
        {error !== null && <div className="mb-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">{error}</div>}
        <section className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-border/70 bg-card/70 p-3 text-[11.5px]">
          <select value={action} onChange={(e) => { const next = e.target.value; setAction(next); if (next === 'sync_opencode_go_usage') { setFrequency('cron'); setCron('0 0,8,10,12,14,16,18,20,22 * * *'); setTimezone('Asia/Shanghai') } }} className="h-7 rounded-md border border-border/70 bg-card px-1.5">
            <option value="create_task">{tText('创建任务')}</option>
            <option value="sync_opencode_go_usage">{tText('同步 OpenCode Go 用量')}</option>
          </select>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-7 max-w-52 rounded-md border border-border/70 bg-card px-1.5"><option value="">{action === 'sync_opencode_go_usage' ? tText('选择目标项目') : tText('无项目')}</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {action === 'create_task' && <>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={tText('任务标题')} className="h-7 w-44 rounded-md border border-border/70 bg-card px-1.5" />
            <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder={tText('标签(逗号)')} className="h-7 w-24 rounded-md border border-border/70 bg-card px-1.5 text-[10.5px]" />
          </>}
          <select value={frequency} onChange={(e) => { setFrequency(e.target.value); if (e.target.value !== 'cron') setCron(e.target.value === 'daily' ? '0 9 * * *' : e.target.value === 'weekly' ? '0 9 * * 1' : '0 9 1 * *') }} className="h-7 rounded-md border border-border/70 bg-card px-1.5">{['daily', 'weekly', 'monthly', 'cron'].map((f) => <option key={f}>{f}</option>)}</select>
          {frequency === 'cron' && <input value={cron} onChange={(e) => setCron(e.target.value)} placeholder="0 9 * * 1-5" className="h-7 w-44 rounded-md border border-border/70 bg-card px-1.5 font-mono text-[10.5px]" />}
          <input value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="UTC" className="h-7 w-24 rounded-md border border-border/70 bg-card px-1.5 text-[10.5px]" />
          <Button size="xs" disabled={busy} onClick={() => void create()}>{tText('创建规则')}</Button>
          {action === 'sync_opencode_go_usage' && <span className="w-full text-[10.5px] text-muted-foreground">{tText('示例：cron 0 0,8,10,12,14,16,18,20,22 * * *，时区 Asia/Shanghai（北京时间 08:00–24:00 每 120 分钟）；显示 🔋剩余百分比。')}</span>}
        </section>
        <div className="min-h-0 flex-1 overflow-y-auto pb-6">
          <div className="flex flex-col gap-2">
            {items.map((item) => (
              <article key={item.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-card/75 p-3 text-[11.5px]">
                <span className="font-semibold">{item.name}</span>
                <span className="rounded-md border border-border/70 px-1.5 py-px text-[10px] text-muted-foreground">{item.action === 'sync_opencode_go_usage' ? tText('OpenCode 用量同步') : tText('创建任务')} · {item.frequency} · {item.cron} · {item.timezone}</span>
                <span className="text-[10.5px] text-muted-foreground">{tText('下次')}：{item.nextRunAt?.slice(0, 16).replace('T', ' ') ?? '—'} · {item.enabled ? tText('启用') : tText('停用')}</span>
                {item.lastRunError !== null && <span className="w-full text-[10.5px] text-destructive">{tText('最近一次失败')}：{item.lastRunError}</span>}
                <span className="ml-auto flex items-center gap-1">
                  <Button variant="outline" size="xs" disabled={busy} onClick={() => void runTaskRecurrence(item.id).then(load)}>{tText('立即运行')}</Button>
                  <Button variant="ghost" size="xs" disabled={busy} onClick={() => void updateTaskRecurrence({ id: item.id, expectedVersion: item.version, enabled: !item.enabled }).then(load)}>{item.enabled ? tText('停用') : tText('启用')}</Button>
                  <Button variant="ghost" size="xs" className="text-destructive" disabled={busy} onClick={() => void deleteTaskRecurrence(item.id).then(load)}>{tText('删除')}</Button>
                </span>
              </article>
            ))}
            {items.length === 0 && <p className="rounded-xl border border-dashed border-border/70 px-3 py-6 text-center text-[12px] text-muted-foreground">{tText('还没有循环任务规则。')}</p>}
          </div>
        </div>
      </div>
    </main>
  )
}
