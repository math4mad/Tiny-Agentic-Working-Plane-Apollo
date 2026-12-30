/**
 * 任务卡上的「派任务给 pi Agent」快捷标记：
 * 当有在线且支持 pi 的本地 Runtime 时显示；点击直接 startLocalRun（不改任务状态时由服务端处理）。
 */
import { useState, type MouseEvent } from 'react'
import { Check, Loader2, Play } from 'lucide-react'
import { usePiAgentDispatch } from '@/hooks/usePiRuntimeDispatch'
import { useT } from '@/i18n'
import type { Task } from '@/domain/task'
import { cn } from '@/lib/utils'

export function TaskPiDispatchBadge({
  task,
  className,
}: {
  task: Task
  className?: string
}) {
  const { tText } = useT()
  const { runtime, ready, busy, start } = usePiAgentDispatch()
  const [done, setDone] = useState(false)

  if (!ready || runtime === null) return null
  const disabled = busy || task.status === 'completed'
  const title =
    task.status === 'completed'
      ? tText('任务已完成，不能派给 pi Agent')
      : busy
        ? tText('正在派任务给 pi Agent…')
        : tText('派任务给 pi Agent（{{runtime}}）', { runtime: runtime.name })

  const handleClick = async (event: MouseEvent<HTMLButtonElement>): Promise<void> => {
    event.stopPropagation()
    if (disabled) return
    const result = await start(task.id)
    if (result.ok) {
      setDone(true)
      window.setTimeout(() => setDone(false), 2500)
    } else if (result.error !== undefined) {
      window.alert(result.error)
    }
  }

  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-label={tText('派任务给 pi Agent')}
      onClick={(event) => void handleClick(event)}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(
        'inline-flex h-4.5 shrink-0 items-center gap-0.5 rounded-md border border-primary/30 bg-primary/5 px-1.5 text-[10px] font-medium text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50',
        done && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
        className,
      )}
    >
      {busy ? (
        <Loader2 className="size-3 animate-spin" />
      ) : done ? (
        <Check className="size-3" />
      ) : (
        <Play className="size-2.5 fill-current" />
      )}
      <span>{done ? tText('已派单') : 'pi'}</span>
    </button>
  )
}
