/**
 * 项目 Overview 中的规划区段：
 * - ProjectMilestonesSection：里程碑增删改 + 实时进度（由任务状态派生）；
 * - ProjectUpdatesSection：项目健康更新（On track / At risk / Off track + Markdown）。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarDays, Flag, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import {
  createMilestone,
  createProjectUpdate,
  deleteMilestone,
  deleteProjectUpdate,
  fetchProjectMilestones,
  fetchProjectUpdates,
  updateMilestone,
} from '@/api/milestones'
import {
  fetchProjectUpdateDraft,
  fetchProjectUpdateReminder,
  updateProjectUpdateReminder,
} from '@/api/projectUpdateDraft'
import { MarkdownView } from '@/components/MarkdownView'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import {
  isIsoDate,
} from '@/domain/date'
import {
  milestoneProgress,
  type Milestone,
  type ProjectHealth,
  type ProjectUpdate,
} from '@/domain/milestone'
import type { Task } from '@/domain/task'
import { cn } from '@/lib/utils'

const HEALTH_OPTIONS: Array<{ value: ProjectHealth; label: string; className: string }> = [
  { value: 'on_track', label: '正常', className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  { value: 'at_risk', label: '有风险', className: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400' },
  { value: 'off_track', label: '偏离', className: 'border-destructive/30 bg-destructive/10 text-destructive' },
]

function healthMeta(health: ProjectHealth | string): { label: string; className: string } {
  const found = HEALTH_OPTIONS.find((item) => item.value === health)
  return found ?? { label: health, className: 'border-border/80 text-muted-foreground' }
}

function shortDate(iso: string | null): string {
  if (iso === null) return ''
  return iso.slice(0, 10)
}

export function ProjectMilestonesSection({
  projectId,
  tasks,
}: {
  projectId: string
  tasks: Task[]
}) {
  const { tText } = useT()
  const [milestones, setMilestones] = useState<Milestone[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDate, setEditDate] = useState('')

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      setMilestones(await fetchProjectMilestones(projectId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载里程碑失败'))
    } finally {
      setLoading(false)
    }
  }, [projectId, tText])

  useEffect(() => {
    void load()
  }, [load])

  const progressByMilestone = useMemo(() => {
    const map = new Map<string, ReturnType<typeof milestoneProgress>>()
    for (const milestone of milestones) {
      map.set(
        milestone.id,
        milestoneProgress(tasks.filter((task) => task.milestoneId === milestone.id)),
      )
    }
    return map
  }, [milestones, tasks])

  const addMilestone = async (): Promise<void> => {
    const trimmed = title.trim()
    if (trimmed.length === 0) {
      setError(tText('里程碑名称不能为空'))
      return
    }
    if (targetDate.length > 0 && !isIsoDate(targetDate)) {
      setError(tText('目标日期格式应为 yyyy-mm-dd'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await createMilestone({
        projectId,
        title: trimmed,
        description: description.trim() || undefined,
        targetDate: targetDate.length > 0 ? targetDate : null,
      })
      setMilestones((current) => [...current, created])
      setTitle('')
      setTargetDate('')
      setDescription('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('创建里程碑失败'))
    } finally {
      setBusy(false)
    }
  }

  const startEdit = (milestone: Milestone): void => {
    setEditingId(milestone.id)
    setEditTitle(milestone.title)
    setEditDate(milestone.targetDate ?? '')
  }

  const saveEdit = async (milestone: Milestone): Promise<void> => {
    const trimmed = editTitle.trim()
    if (trimmed.length === 0) {
      setError(tText('里程碑名称不能为空'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const updated = await updateMilestone({
        id: milestone.id,
        title: trimmed,
        targetDate: editDate.length > 0 ? editDate : null,
        expectedVersion: milestone.version,
      })
      setMilestones((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
      setEditingId(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('更新里程碑失败'))
    } finally {
      setBusy(false)
    }
  }

  const removeMilestone = async (milestone: Milestone): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await deleteMilestone(milestone.id)
      setMilestones((current) => current.filter((item) => item.id !== milestone.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('删除里程碑失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-border/70 bg-card/85 p-4 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
            <Flag className="size-3.5 text-muted-foreground" />
            {tText('项目里程碑')}
          </h2>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            {tText('按阶段组织项目工作，进度由任务状态实时派生。')}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-6 text-muted-foreground"
          disabled={loading}
          onClick={() => void load()}
          aria-label={tText('刷新里程碑')}
        >
          <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
        </Button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <input
          className="h-7 min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={tText('新里程碑名称')}
          aria-label={tText('新里程碑名称')}
        />
        <input
          type="date"
          className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
          value={targetDate}
          onChange={(event) => setTargetDate(event.target.value)}
          aria-label={tText('目标日期')}
        />
        <input
          className="h-7 w-40 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder={tText('说明（可选）')}
          aria-label={tText('里程碑说明')}
        />
        <Button size="xs" className="h-7 gap-1" disabled={busy} onClick={() => void addMilestone()}>
          <Plus className="size-3" />
          {tText('添加')}
        </Button>
      </div>

      {error !== null && <p className="mt-1.5 text-[11px] text-destructive">{error}</p>}

      <div className="mt-3 flex flex-col gap-2">
        {loading && milestones.length === 0 ? (
          <p className="py-4 text-center text-[12px] text-muted-foreground">{tText('正在加载里程碑…')}</p>
        ) : milestones.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/70 px-3 py-4 text-center text-[11.5px] text-muted-foreground">
            {tText('还没有里程碑。添加一个阶段目标，并为任务设置里程碑。')}
          </p>
        ) : (
          milestones.map((milestone) => {
            const progress = progressByMilestone.get(milestone.id) ?? milestoneProgress([])
            const editing = editingId === milestone.id
            return (
              <div key={milestone.id} className="rounded-xl border border-border/70 bg-background/40 p-2.5">
                {editing ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      className="h-7 min-w-0 flex-1 rounded-md border border-border/70 bg-card px-2 text-[11.5px]"
                      value={editTitle}
                      onChange={(event) => setEditTitle(event.target.value)}
                    />
                    <input
                      type="date"
                      className="h-7 rounded-md border border-border/70 bg-card px-2 text-[11.5px]"
                      value={editDate}
                      onChange={(event) => setEditDate(event.target.value)}
                    />
                    <Button size="xs" className="h-7" disabled={busy} onClick={() => void saveEdit(milestone)}>
                      {tText('保存')}
                    </Button>
                    <Button variant="ghost" size="xs" className="h-7" onClick={() => setEditingId(null)}>
                      {tText('取消')}
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium">{milestone.title}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10.5px] text-muted-foreground">
                        {milestone.targetDate !== null && (
                          <span className="inline-flex items-center gap-0.5">
                            <CalendarDays className="size-3" />
                            {shortDate(milestone.targetDate)}
                          </span>
                        )}
                        <span>
                          {progress.done}/{progress.total} {tText('完成')} · {progress.percent}%
                        </span>
                        {milestone.description.length > 0 && (
                          <span className="truncate">{milestone.description}</span>
                        )}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-6 px-1.5 text-[10.5px]"
                        onClick={() => startEdit(milestone)}
                      >
                        {tText('编辑')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="size-6 text-muted-foreground hover:text-destructive"
                        disabled={busy}
                        onClick={() => void removeMilestone(milestone)}
                        aria-label={tText('删除里程碑')}
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  </div>
                )}
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

export function ProjectUpdatesSection({ projectId }: { projectId: string }) {
  const { tText } = useT()
  const [updates, setUpdates] = useState<ProjectUpdate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [health, setHealth] = useState<ProjectHealth>('on_track')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [highlights, setHighlights] = useState<string[]>([])
  const [reminderEnabled, setReminderEnabled] = useState(false)
  const [reminderCron, setReminderCron] = useState('0 9 * * 1-5')
  const [reminderTimezone, setReminderTimezone] = useState('UTC')
  const [savingReminder, setSavingReminder] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      setUpdates(await fetchProjectUpdates(projectId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载项目更新失败'))
    } finally {
      setLoading(false)
    }
  }, [projectId, tText])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void fetchProjectUpdateReminder(projectId)
      .then((reminder) => {
        setReminderEnabled(reminder.enabled)
        setReminderCron(reminder.cron)
        setReminderTimezone(reminder.timezone)
      })
      .catch(() => undefined)
  }, [projectId])

  const generateDraft = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const draft = await fetchProjectUpdateDraft(projectId)
      setHealth(draft.health)
      setBody(draft.body)
      setHighlights(draft.highlights)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('生成项目更新草稿失败'))
    } finally {
      setBusy(false)
    }
  }

  const saveReminder = async (): Promise<void> => {
    setSavingReminder(true)
    setError(null)
    try {
      const reminder = await updateProjectUpdateReminder({
        projectId,
        enabled: reminderEnabled,
        cron: reminderCron.trim(),
        timezone: reminderTimezone.trim(),
      })
      setReminderEnabled(reminder.enabled)
      setReminderCron(reminder.cron)
      setReminderTimezone(reminder.timezone)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('保存提醒设置失败'))
    } finally {
      setSavingReminder(false)
    }
  }

  const publish = async (): Promise<void> => {
    const trimmed = body.trim()
    if (trimmed.length === 0) {
      setError(tText('项目更新内容不能为空'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await createProjectUpdate({ projectId, health, body: trimmed })
      setUpdates((current) => [created, ...current])
      setBody('')
      setHealth('on_track')
      setHighlights([])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('发布项目更新失败'))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: string): Promise<void> => {
    setBusy(true)
    try {
      await deleteProjectUpdate(id)
      setUpdates((current) => current.filter((item) => item.id !== id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('删除项目更新失败'))
    } finally {
      setBusy(false)
    }
  }

  const latest = updates[0] ?? null
  const latestMeta = latest !== null ? healthMeta(latest.health) : null

  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-border/70 bg-card/85 p-4 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
            <Flag className="size-3.5 text-muted-foreground" />
            {tText('项目健康更新')}
          </h2>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            {tText('用健康度 + Markdown 定期同步项目进展与风险。')}
          </p>
        </div>
        {latest !== null && latestMeta !== null && (
          <span className={cn('shrink-0 rounded-md border px-1.5 py-0.5 text-[10.5px]', latestMeta.className)}>
            {tText('当前')}：{tText(latestMeta.label)}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <select
            className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px]"
            value={health}
            onChange={(event) => setHealth(event.target.value as ProjectHealth)}
            aria-label={tText('项目健康度')}
          >
            {HEALTH_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {tText(option.label)}
              </option>
            ))}
          </select>
          <span className="text-[10.5px] text-muted-foreground">
            {tText('健康度将作为项目当前状态展示。')}
          </span>
          <Button
            variant="outline"
            size="xs"
            className="ml-auto h-7 gap-1"
            disabled={busy}
            onClick={() => void generateDraft()}
          >
            <Sparkles className="size-3" />
            {tText('生成草稿')}
          </Button>
        </div>
        {highlights.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {highlights.map((item) => (
              <span
                key={item}
                className="rounded-full border border-primary/25 bg-primary/5 px-2 py-0.5 text-[10.5px] text-primary"
              >
                {tText(item)}
              </span>
            ))}
          </div>
        )}
        <textarea
          className="min-h-16 w-full resize-y rounded-lg border border-border/70 bg-card px-2 py-1.5 text-[11.5px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder={tText('进展、风险、阻塞与下一步…（支持 Markdown）')}
          aria-label={tText('项目更新内容')}
          rows={2}
        />
        <div className="flex items-center justify-between gap-2">
          {error !== null ? (
            <span className="text-[11px] text-destructive">{error}</span>
          ) : (
            <span className="text-[10.5px] text-muted-foreground/70">
              {tText('最新更新会展示在项目概览与 Inbox 通知中（后续接入）。')}
            </span>
          )}
          <Button size="xs" className="h-7" disabled={busy} onClick={() => void publish()}>
            {busy ? tText('发布中…') : tText('发布更新')}
          </Button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-background/40 px-2 py-1.5 text-[11px]">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={reminderEnabled}
            onChange={(event) => setReminderEnabled(event.target.checked)}
          />
          <span>{tText('状态更新提醒')}</span>
        </label>
        <input
          aria-label={tText('提醒 cron')}
          value={reminderCron}
          onChange={(event) => setReminderCron(event.target.value)}
          placeholder="0 9 * * 1-5"
          className="h-6 w-28 rounded-md border border-border/70 bg-card px-1.5 font-mono text-[10.5px]"
        />
        <input
          aria-label={tText('提醒时区')}
          value={reminderTimezone}
          onChange={(event) => setReminderTimezone(event.target.value)}
          placeholder="Asia/Shanghai"
          className="h-6 w-28 rounded-md border border-border/70 bg-card px-1.5 text-[10.5px]"
        />
        <Button
          variant="outline"
          size="xs"
          className="h-6"
          disabled={savingReminder}
          onClick={() => void saveReminder()}
        >
          {tText('保存提醒')}
        </Button>
        <span className="text-[10px] text-muted-foreground/70">
          {tText('按 cron 通知工作区管理员更新状态')}
        </span>
      </div>

      <div className="mt-3 flex flex-col gap-2">
        {loading && updates.length === 0 ? (
          <p className="py-4 text-center text-[12px] text-muted-foreground">{tText('正在加载项目更新…')}</p>
        ) : updates.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/70 px-3 py-4 text-center text-[11.5px] text-muted-foreground">
            {tText('还没有项目更新。发布第一条进展同步。')}
          </p>
        ) : (
          updates.slice(0, 8).map((update) => {
            const meta = healthMeta(update.health)
            return (
              <article key={update.id} className="rounded-xl border border-border/70 bg-background/40 p-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={cn('rounded-md border px-1.5 py-px text-[10.5px]', meta.className)}>
                    {tText(meta.label)}
                  </span>
                  <span className="text-[10.5px] text-muted-foreground">
                    {update.authorName} · {new Date(update.createdAt).toLocaleString()}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="ml-auto size-6 text-muted-foreground hover:text-destructive"
                    disabled={busy}
                    onClick={() => void remove(update.id)}
                    aria-label={tText('删除项目更新')}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>
                <div className="mt-1.5 text-[12px]">
                  <MarkdownView markdown={update.body} />
                </div>
              </article>
            )
          })
        )}
      </div>
    </div>
  )
}
