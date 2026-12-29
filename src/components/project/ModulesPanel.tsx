/**
 * 项目交付模块（Module）页签（Plane P1-1b）：
 * - 模块列表：标题 / 说明 / 状态 / 负责人 / 成员 / 起止日期 / 实时进度；
 * - 创建模块、更新状态、删除模块；
 * - 为模块添加 / 移除项目任务（写 Task.moduleIds，进度实时刷新）。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import { Package, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { USERS_QUERY } from '@/apollo/authGraphql'
import {
  createModule,
  deleteModule,
  fetchProjectModules,
  updateModule,
} from '@/api/modules'
import { updateTask } from '@/api/tasks'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { isIsoDate } from '@/domain/date'
import {
  MODULE_STATUSES,
  moduleProgress,
  type Module,
  type ModuleStatus,
} from '@/domain/module'
import type { Task } from '@/domain/task'
import { cn } from '@/lib/utils'
import { useAppDispatch } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'

const STATUS_LABEL: Record<ModuleStatus, string> = {
  planned: '计划中',
  in_progress: '进行中',
  paused: '已暂停',
  completed: '已完成',
}

const STATUS_CLASS: Record<ModuleStatus, string> = {
  planned: 'bg-muted text-muted-foreground',
  in_progress: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
  paused: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  completed: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
}

export interface ModulesPanelProps {
  projectId: string
  tasks: Task[]
  onOpenTask?: (id: string) => void
  onChanged?: () => void
}

export function ModulesPanel({ projectId, tasks, onOpenTask, onChanged }: ModulesPanelProps) {
  const { t, tText } = useT()
  const dispatch = useAppDispatch()
  const [modules, setModules] = useState<Module[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<ModuleStatus>('planned')
  const [startDate, setStartDate] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [leadId, setLeadId] = useState('')
  const [memberIds, setMemberIds] = useState<string[]>([])

  const { data: usersData } = useQuery<{
    users: Array<{ id: string; username: string; name: string }>
  }>(USERS_QUERY, { fetchPolicy: 'cache-first' })
  const users = useMemo(() => usersData?.users ?? [], [usersData?.users])
  const userName = useCallback(
    (id: string | null): string => {
      if (id === null) return tText('未指定')
      const found = users.find((user) => user.id === id)
      return found ? found.name || found.username : id
    },
    [tText, users],
  )

  const projectTasks = useMemo(
    () => tasks.filter((task) => task.projectId === projectId),
    [projectId, tasks],
  )

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      setModules(await fetchProjectModules(projectId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载模块失败'))
    } finally {
      setLoading(false)
    }
  }, [projectId, tText])

  useEffect(() => {
    void load()
  }, [load])

  const refreshTasks = useCallback((): void => {
    dispatch(todoActions.loadRequested())
    onChanged?.()
  }, [dispatch, onChanged])

  const addModule = async (): Promise<void> => {
    const trimmed = title.trim()
    if (trimmed.length === 0) {
      setError(tText('模块名称不能为空'))
      return
    }
    if (
      (startDate.length > 0 && !isIsoDate(startDate)) ||
      (targetDate.length > 0 && !isIsoDate(targetDate))
    ) {
      setError(tText('日期格式应为 yyyy-mm-dd'))
      return
    }
    if ((startDate.length > 0) !== (targetDate.length > 0)) {
      setError(tText('模块开始日期与目标日期必须同时填写或同时留空'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await createModule({
        projectId,
        title: trimmed,
        description: description.trim() || undefined,
        leadId: leadId === '' ? null : leadId,
        memberIds,
        status,
        startDate: startDate === '' ? null : startDate,
        targetDate: targetDate === '' ? null : targetDate,
      })
      setModules((current) => [...current, created])
      setTitle('')
      setDescription('')
      setStatus('planned')
      setStartDate('')
      setTargetDate('')
      setLeadId('')
      setMemberIds([])
      onChanged?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('创建模块失败'))
    } finally {
      setBusy(false)
    }
  }

  const changeStatus = async (module: Module, nextStatus: ModuleStatus): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const updated = await updateModule({
        id: module.id,
        status: nextStatus,
        expectedVersion: module.version,
      })
      setModules((current) => current.map((item) => (item.id === updated.id ? updated : item)))
      onChanged?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('更新模块失败'))
    } finally {
      setBusy(false)
    }
  }

  const removeModule = async (module: Module): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await deleteModule(module.id)
      setModules((current) => current.filter((item) => item.id !== module.id))
      refreshTasks()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('删除模块失败'))
    } finally {
      setBusy(false)
    }
  }

  const addTaskToModule = async (moduleId: string, task: Task): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const next = [...new Set([...(task.moduleIds ?? []), moduleId])]
      await updateTask(task.id, { moduleIds: next })
      const updated = await fetchProjectModules(projectId)
      setModules(updated)
      refreshTasks()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('添加任务到模块失败'))
    } finally {
      setBusy(false)
    }
  }

  const removeTaskFromModule = async (moduleId: string, task: Task): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const next = (task.moduleIds ?? []).filter((id) => id !== moduleId)
      await updateTask(task.id, { moduleIds: next })
      const updated = await fetchProjectModules(projectId)
      setModules(updated)
      refreshTasks()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('从模块移除任务失败'))
    } finally {
      setBusy(false)
    }
  }

  const toggleMember = (id: string): void => {
    setMemberIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  return (
    <section className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-4 overflow-y-auto px-7 py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[15px] font-semibold">
            <Package className="size-4 text-muted-foreground" />
            {tText('交付模块')}
          </h2>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            {tText('按交付范围与时间边界组织任务；一个任务可属于多个模块，进度由任务状态实时派生。')}
          </p>
        </div>
        <Button
          variant="outline"
          size="xs"
          className="gap-1"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
          {t('刷新')}
        </Button>
      </div>

      {error && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card/70 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            className="h-7 min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={tText('新模块名称')}
            aria-label={tText('新模块名称')}
          />
          <select
            className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
            value={status}
            onChange={(event) => setStatus(event.target.value as ModuleStatus)}
            aria-label={tText('模块状态')}
          >
            {MODULE_STATUSES.map((item) => (
              <option key={item} value={item}>
                {tText(STATUS_LABEL[item])}
              </option>
            ))}
          </select>
          <select
            className="h-7 max-w-40 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
            value={leadId}
            onChange={(event) => setLeadId(event.target.value)}
            aria-label={tText('模块负责人')}
          >
            <option value="">{tText('无负责人')}</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name || user.username}
              </option>
            ))}
          </select>
          <input
            type="date"
            className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            aria-label={tText('开始日期')}
          />
          <input
            type="date"
            className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
            value={targetDate}
            onChange={(event) => setTargetDate(event.target.value)}
            aria-label={tText('目标日期')}
          />
          <Button size="xs" className="h-7 gap-1" disabled={busy} onClick={() => void addModule()}>
            <Plus className="size-3" />
            {tText('添加模块')}
          </Button>
        </div>
        <input
          className="h-7 rounded-lg border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder={tText('说明（可选）')}
          aria-label={tText('模块说明')}
        />
        {users.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>{tText('成员')}：</span>
            {users.map((user) => (
              <label key={user.id} className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  className="size-3 accent-primary"
                  checked={memberIds.includes(user.id)}
                  onChange={() => toggleMember(user.id)}
                />
                {user.name || user.username}
              </label>
            ))}
          </div>
        )}
      </div>

      {modules.length === 0 && !loading ? (
        <p className="rounded-xl border border-dashed border-border/70 px-4 py-8 text-center text-[12px] text-muted-foreground">
          {tText('还没有交付模块，先创建一个。')}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {modules.map((module) => {
            const moduleTasks = projectTasks.filter((task) =>
              (task.moduleIds ?? []).includes(module.id),
            )
            const progress = module.progress ?? moduleProgress(moduleTasks)
            const candidates = projectTasks.filter(
              (task) => !(task.moduleIds ?? []).includes(module.id),
            )
            return (
              <article
                key={module.id}
                className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border/70 bg-card/85 p-4 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-[13px] font-semibold">{module.title}</h3>
                    {module.description.length > 0 && (
                      <p className="mt-0.5 line-clamp-2 text-[11.5px] text-muted-foreground">
                        {module.description}
                      </p>
                    )}
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                      STATUS_CLASS[module.status],
                    )}
                  >
                    {tText(STATUS_LABEL[module.status])}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-muted-foreground">
                  <span>{tText('负责人')}：{userName(module.leadId)}</span>
                  {module.memberIds.length > 0 && (
                    <span>
                      {tText('成员')}：{module.memberIds.map((id) => userName(id)).join('、')}
                    </span>
                  )}
                  {module.startDate !== null && module.targetDate !== null && (
                    <span>
                      {module.startDate} → {module.targetDate}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-[width]"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                  <span className="text-[10.5px] tabular-nums text-muted-foreground">
                    {progress.done}/{progress.total} · {progress.percent}%
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    className="h-6 rounded-md border border-border/70 bg-card px-1.5 text-[10.5px] outline-none focus-visible:border-ring"
                    value={module.status}
                    disabled={busy}
                    onChange={(event) =>
                      void changeStatus(module, event.target.value as ModuleStatus)
                    }
                    aria-label={tText('更新模块状态')}
                  >
                    {MODULE_STATUSES.map((item) => (
                      <option key={item} value={item}>
                        {tText(STATUS_LABEL[item])}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="ml-auto size-6 text-muted-foreground hover:text-destructive"
                    disabled={busy}
                    onClick={() => void removeModule(module)}
                    aria-label={tText('删除模块')}
                    title={tText('删除模块')}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>

                <div className="border-t border-border/60 pt-2">
                  <div className="mb-1 text-[10.5px] font-medium text-muted-foreground">
                    {tText('模块任务')}（{moduleTasks.length}）
                  </div>
                  <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                    {moduleTasks.map((task) => (
                      <li key={task.id} className="flex items-center gap-1.5 text-[11.5px]">
                        <button
                          type="button"
                          className="min-w-0 flex-1 truncate text-left hover:underline"
                          onClick={() => onOpenTask?.(task.id)}
                        >
                          {task.title}
                        </button>
                        <button
                          type="button"
                          className="shrink-0 text-[10px] text-muted-foreground hover:text-destructive"
                          disabled={busy}
                          onClick={() => void removeTaskFromModule(module.id, task)}
                        >
                          {tText('移除')}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {candidates.length > 0 && (
                    <select
                      className="mt-1.5 h-7 w-full rounded-lg border border-border/70 bg-card px-2 text-[11px] outline-none focus-visible:border-ring"
                      value=""
                      disabled={busy}
                      onChange={(event) => {
                        const task = candidates.find((item) => item.id === event.target.value)
                        if (task !== undefined) void addTaskToModule(module.id, task)
                      }}
                      aria-label={tText('添加任务到模块')}
                    >
                      <option value="">{tText('添加项目任务到模块…')}</option>
                      {candidates.map((task) => (
                        <option key={task.id} value={task.id}>
                          {task.title}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
