/**
 * 垃圾箱页面（/trash）：展示被软删除的任务卡，支持恢复与永久删除；
 * 保留天数在工作区设置中配置；到期任务由服务端在查询 / 后台 tick 时自动清理。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Clock3,
  RefreshCw,
  RotateCcw,
  Settings,
  Trash2,
  XCircle,
} from 'lucide-react'
import {
  fetchTrashSettings,
  fetchTrashTasks,
  purgeTrashTask,
  restoreTrashTask,
  type TrashSettingsData,
  type TrashTaskItem,
} from '@/api/trash'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useT } from '@/i18n'
import { remainingTrashDays } from '@/domain/trash'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { selectProjects } from '@/store/workspaceSelectors'
import { todoActions } from '@/store/todoSlice'
import { uiActions } from '@/store/uiSlice'

function formatDateTime(iso: string, locale: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function TrashPage() {
  const { locale, tText } = useT()
  const dispatch = useAppDispatch()
  const projects = useAppSelector(selectProjects)
  const [tasks, setTasks] = useState<TrashTaskItem[]>([])
  const [settings, setSettings] = useState<TrashSettingsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const projectNames = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects],
  )

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const [nextTasks, nextSettings] = await Promise.all([
        fetchTrashTasks(),
        fetchTrashSettings(),
      ])
      setTasks(nextTasks)
      setSettings(nextSettings)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('读取垃圾箱失败'))
    } finally {
      setLoading(false)
    }
  }, [tText])

  useEffect(() => {
    void load()
  }, [load])

  const restore = async (item: TrashTaskItem): Promise<void> => {
    if (busyId !== null) return
    setBusyId(item.id)
    setError(null)
    setNotice(null)
    try {
      await restoreTrashTask(item.id)
      dispatch(todoActions.loadRequested())
      setNotice(tText('已恢复「{{title}}」', { title: item.title }))
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('恢复任务失败'))
    } finally {
      setBusyId(null)
    }
  }

  const purge = async (item: TrashTaskItem): Promise<void> => {
    if (busyId !== null) return
    const confirmed = window.confirm(
      tText('确定永久删除「{{title}}」？关联的 Memo / 评论 / 关键决策证据等将被清理且不可恢复。', {
        title: item.title,
      }),
    )
    if (!confirmed) return
    setBusyId(item.id)
    setError(null)
    setNotice(null)
    try {
      await purgeTrashTask(item.id)
      setNotice(tText('已永久删除「{{title}}」', { title: item.title }))
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('永久删除任务失败'))
    } finally {
      setBusyId(null)
    }
  }

  const retentionDays = settings?.retentionDays ?? 30

  return (
    <div className="flex min-w-0 flex-1">
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="mx-auto flex min-h-0 w-full max-w-180 flex-1 flex-col px-7">
          <header className="flex items-end justify-between pt-10 pb-1">
            <div className="flex items-center gap-2">
              <Trash2 className="size-5 shrink-0 text-muted-foreground" strokeWidth={2.2} />
              <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em]">
                {tText('垃圾箱')}
              </h1>
            </div>
            <div className="flex items-center gap-1.5 pb-0.5">
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {tText('{{n}} 项', { n: tasks.length })}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7 text-muted-foreground"
                onClick={() => void load()}
                disabled={loading}
                aria-label={tText('刷新垃圾箱')}
                title={tText('刷新垃圾箱')}
              >
                <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
              </Button>
            </div>
          </header>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 pb-3 text-[12.5px] text-muted-foreground">
            <span>
              {tText('已删除的任务卡会暂时保留，默认保留 {{days}} 天后自动永久清理。', {
                days: retentionDays,
              })}
            </span>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-[11.5px] text-primary hover:underline"
              onClick={() => dispatch(uiActions.settingsOpened('workspace'))}
            >
              <Settings className="size-3" />
              {tText('调整保留时间')}
            </button>
          </p>

          {notice !== null && (
            <p className="mb-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11.5px] text-emerald-700 dark:text-emerald-400">
              {notice}
            </p>
          )}
          {error !== null && (
            <p className="mb-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11.5px] text-destructive">
              {error}
            </p>
          )}

          <ScrollArea className="min-h-0 flex-1">
            {loading && tasks.length === 0 ? (
              <p className="py-8 text-center text-[12px] text-muted-foreground">
                {tText('正在读取垃圾箱…')}
              </p>
            ) : tasks.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-20 text-center">
                <Trash2 className="size-6 text-muted-foreground/50" />
                <p className="text-[13px] text-muted-foreground">{tText('垃圾箱是空的')}</p>
                <p className="text-[11.5px] text-muted-foreground/70">
                  {tText('删除的任务卡会先保留在这里，超过保留天数后自动清理。')}
                </p>
              </div>
            ) : (
              <ul className="flex flex-col gap-2 pb-6">
                {tasks.map((item) => {
                  const daysLeft = remainingTrashDays(item.expiresAt)
                  const projectName =
                    item.projectId !== null ? projectNames.get(item.projectId) ?? null : null
                  const statusMeta = STATUS_META[item.status]
                  const priorityMeta = PRIORITY_META[item.priority]
                  const busy = busyId === item.id
                  return (
                    <li
                      key={item.id}
                      className="rounded-xl border border-border/70 bg-card px-3 py-2.5 shadow-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h2 className="min-w-0 truncate text-[13.5px] font-medium text-foreground">
                              {item.title}
                            </h2>
                            <span className="rounded border border-border/70 bg-muted/30 px-1.5 py-px text-[9.5px] text-muted-foreground">
                              {tText(statusMeta?.label ?? item.status)}
                            </span>
                            <span
                              className={cn(
                                'rounded border border-border/70 px-1.5 py-px text-[9.5px]',
                                priorityMeta?.textClass ?? 'text-muted-foreground',
                              )}
                            >
                              {tText(priorityMeta?.label ?? item.priority)}
                            </span>
                          </div>
                          {item.notes.trim().length > 0 && (
                            <p className="mt-1 line-clamp-2 break-words text-[11px] leading-4 text-muted-foreground/85">
                              {item.notes}
                            </p>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-muted-foreground">
                            {projectName !== null && (
                              <span className="rounded bg-muted/50 px-1.5 py-px">{projectName}</span>
                            )}
                            {item.tags.map((tag) => (
                              <span key={tag} className="rounded bg-muted/40 px-1.5 py-px">
                                #{tag}
                              </span>
                            ))}
                            <span className="inline-flex items-center gap-1">
                              <Clock3 className="size-2.5" />
                              {tText('删除于')} {formatDateTime(item.deletedAt, locale)}
                            </span>
                            <span>{tText('删除人')}：{item.deletedBy.name}</span>
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                            {daysLeft <= 1 ? (
                              <AlertTriangle className="size-3 text-amber-600 dark:text-amber-400" />
                            ) : (
                              <Clock3 className="size-3" />
                            )}
                            {tText('{{days}} 天后自动清理', { days: daysLeft })}
                          </span>
                          <span className="text-[9.5px] text-muted-foreground/70 tabular-nums">
                            {formatDateTime(item.expiresAt, locale)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="xs"
                              variant="outline"
                              className="h-6 gap-1 px-2 text-[10.5px]"
                              disabled={busyId !== null}
                              onClick={() => void restore(item)}
                            >
                              <RotateCcw className="size-3" />
                              {busy ? tText('处理中…') : tText('恢复')}
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              className="h-6 gap-1 border-destructive/50 px-2 text-[10.5px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                              disabled={busyId !== null}
                              onClick={() => void purge(item)}
                            >
                              <XCircle className="size-3" />
                              {tText('永久删除')}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </ScrollArea>
        </div>
      </main>
    </div>
  )
}
