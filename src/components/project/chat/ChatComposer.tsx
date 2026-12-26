/**
 * Chat 页面的输入区：实线圆角容器 + 输入框 + 底部工具栏（上下文 chips / 发送）。
 *
 * 去掉外层虚线框与悬浮提示胶囊；Repo / Docs / 关联任务卡下沉到输入框底部，
 * 与发送按钮同一水平线，节省垂直空间并降低视觉碎片。
 */
import { useRef, useState, type DragEvent } from 'react'
import {
  FileText,
  FolderGit2,
  Loader2,
  Plus,
  Send,
  Square,
  X,
} from 'lucide-react'
import type { Task } from '@/domain/task'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

/** 输入投放区属性。 */
export interface ChatComposerProps {
  /** 当前项目名，显示为仓库上下文档。 */
  projectName: string
  /** 已拖入或添加的关联任务卡。 */
  attachedTasks: Task[]
  /** 输入框草稿。 */
  draft: string
  /** 服务端 Agent 角色是否已加载（可发送）。 */
  ready: boolean
  /** 是否正在运行某一轮回答。 */
  sending: boolean
  /** 当前运行方式文案（用于输入框 aria / 提示）。 */
  roleLabel: string
  /** 当前运行状态文案。 */
  statusText: string | null
  /** 底部说明文案。 */
  footerHint: string
  /** 输入框占位文案。 */
  placeholder: string
  /** 更新草稿。 */
  onDraftChange: (value: string) => void
  /** 关联一个任务（按 id 去重）。 */
  onAttachTask: (id: string) => void
  /** 移除关联任务。 */
  onDetachTask: (id: string) => void
  /** 发送消息。 */
  onSubmit: () => void
  /** 停止当前运行。 */
  onStop: () => void
  /** 通知右侧切换到 Tasks 列表。 */
  onShowTasks: () => void
}

/** 输入投放区：支持拖拽任务卡片、点击添加任务、Enter 发送。 */
export function ChatComposer({
  projectName,
  attachedTasks,
  draft,
  ready,
  sending,
  roleLabel,
  statusText,
  footerHint,
  placeholder,
  onDraftChange,
  onAttachTask,
  onDetachTask,
  onSubmit,
  onStop,
  onShowTasks,
}: ChatComposerProps) {
  const { t } = useT()
  const [dragOver, setDragOver] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDragOver(false)
    const id =
      event.dataTransfer.getData('text/task-id') || event.dataTransfer.getData('text/plain')
    if (id.length === 0 || sending) return
    onAttachTask(id)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const canSend = ready && !sending && attachedTasks.length > 0

  return (
    <div className="shrink-0 px-4 pt-1 pb-3">
      <div
        onDragOver={(event) => {
          if (!ready || sending) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setDragOver(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOver(false)
        }}
        onDrop={handleDrop}
        className={cn(
          'rounded-2xl border bg-card/85 p-2 shadow-xs transition-all',
          dragOver
            ? 'border-primary/70 bg-primary/[0.06] ring-4 ring-primary/10'
            : 'border-border/80 hover:border-primary/35 focus-within:border-primary/55 focus-within:ring-4 focus-within:ring-primary/8',
        )}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (canSend) onSubmit()
            }
          }}
          placeholder={placeholder}
          aria-label={t('给 {{role}} 发消息', { role: roleLabel })}
          disabled={!ready}
          className="block max-h-[110px] min-h-9 w-full resize-none overflow-x-hidden overflow-y-auto bg-transparent px-1.5 py-1.5 text-[12.5px] leading-5 [overflow-wrap:anywhere] outline-none placeholder:text-muted-foreground/55 disabled:cursor-not-allowed"
        />

        <div className="mt-1 flex items-end gap-1.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            <span
              title={projectName}
              className="inline-flex h-5 max-w-44 items-center gap-1 rounded-md bg-muted/55 px-1.5 text-[10px] text-muted-foreground"
            >
              <FolderGit2 className="size-3 shrink-0 text-primary/70" />
              <span className="truncate">Repo · {projectName}</span>
            </span>
            <span
              title={t('服务端 Agent 会自动读取任务上下文、协作记录、上下文地图与 Research 文档')}
              className="inline-flex h-5 items-center gap-1 rounded-md bg-muted/55 px-1.5 text-[10px] text-muted-foreground"
            >
              <FileText className="size-3 shrink-0 text-primary/70" />
              Docs
            </span>
            {attachedTasks.map((task) => (
              <span
                key={task.id}
                title={task.title}
                className="inline-flex h-5 max-w-40 items-center gap-1 rounded-md bg-primary/10 px-1.5 text-[10px] font-medium text-primary"
              >
                <span className="size-1.5 shrink-0 rounded-full bg-primary" />
                <span className="truncate">Task · {task.title}</span>
                <button
                  type="button"
                  aria-label={t('移除关联任务 {{title}}', { title: task.title })}
                  title={t('移除')}
                  disabled={sending}
                  onClick={() => onDetachTask(task.id)}
                  className="ml-0.5 flex size-3 shrink-0 items-center justify-center rounded hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <X className="size-2.5" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={onShowTasks}
              disabled={sending}
              title={t('添加任务到对话')}
              className="inline-flex h-5 items-center gap-0.5 rounded-md border border-dashed border-border/80 px-1.5 text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus className="size-2.5" />
              {t('添加')}
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {sending && statusText !== null && (
              <span className="hidden max-w-36 items-center gap-1 truncate text-[10px] text-muted-foreground sm:flex">
                <Loader2 className="size-2.5 shrink-0 animate-spin" />
                <span className="truncate">{statusText}</span>
              </span>
            )}
            {sending ? (
              <button
                type="button"
                aria-label={t('停止运行')}
                title={t('停止')}
                onClick={onStop}
                className="flex size-7 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Square className="size-3" />
              </button>
            ) : (
              <button
                type="button"
                aria-label={t('发送')}
                title={t('发送')}
                disabled={!canSend}
                onClick={onSubmit}
                className="flex size-7 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="size-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {(!ready || attachedTasks.length === 0) && (
        <div className="mt-1.5 flex items-center gap-2 px-1 text-[10px] leading-4 text-muted-foreground/80">
          <span className="ml-auto truncate">{footerHint}</span>
        </div>
      )}
    </div>
  )
}
