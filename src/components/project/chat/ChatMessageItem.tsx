/**
 * Chat 消息气泡：
 * - 用户提问（右对齐气泡，不再重复挂任务标签，绑定关系只在会话输入区展示一次）；
 * - Agent 回复（左对齐，头部只保留角色 / 时间，模型信息收进 tooltip）；
 * - 失败 / 取消改为紧凑 System Event 行，支持重试与查看日志。
 */
import type { ReactNode } from 'react'
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  FileCode2,
  History,
  Loader2,
  RotateCcw,
  Star,
  Terminal,
  UserRound,
} from 'lucide-react'
import { MarkdownView } from '@/components/MarkdownView'
import {
  chatTimeLabel,
  formatDuration,
  formatTokens,
  type ChatMessage,
} from '@/domain/agentChat'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

/** 单条消息组件属性。 */
export interface ChatMessageItemProps {
  message: ChatMessage
  /** 连续同类失败合并数量（默认 1）。 */
  failureCount?: number
  /** 重试失败的 Agent 调用。 */
  onRetry?: () => void
  /** 展开底部 Terminal / Logs。 */
  onViewLogs?: () => void
}

/** 判断错误是否属于「Agent 未返回内容」这类空结果。 */
function isNoContentError(error: string): boolean {
  return /未返回任何内容|未返回内容|no content|empty/i.test(error)
}

/** 渲染一条 Chat 消息。 */
export function ChatMessageItem({
  message,
  failureCount = 1,
  onRetry,
  onViewLogs,
}: ChatMessageItemProps) {
  const { t } = useT()

  if (message.kind === 'user') {
    return (
      <div className="flex flex-col items-end">
        <div className="flex max-w-[86%] items-end gap-2">
          <span className="mb-0.5 shrink-0 text-[10px] text-muted-foreground/70 tabular-nums">
            {chatTimeLabel(message.createdAt)}
          </span>
          <div className="rounded-2xl rounded-br-md bg-primary px-3 py-2 text-[12.5px] leading-5 whitespace-pre-wrap text-primary-foreground shadow-sm">
            {message.text}
          </div>
          <div className="mb-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
            <UserRound className="size-3.5" />
          </div>
        </div>
      </div>
    )
  }

  const status = message.status ?? 'completed'
  const streaming = status === 'streaming'
  const hasText = message.text.trim().length > 0
  const startedAt = Date.parse(message.createdAt)
  const elapsedHint =
    streaming && !Number.isNaN(startedAt)
      ? `${formatDuration(Math.max(0, Date.now() - startedAt))}`
      : null

  const failureError = message.error ?? t('运行失败')
  const failureSummary = isNoContentError(failureError) ? t('Agent 未返回内容') : failureError
  const failureTitle =
    failureCount > 1
      ? isNoContentError(failureError)
        ? t('连续 {{n}} 次调用未返回内容', { n: failureCount })
        : t('连续 {{n}} 次失败：{{error}}', { n: failureCount, error: failureSummary })
      : failureSummary

  /** 失败 / 取消的紧凑 System Event 行。 */
  const systemEventRow = (tone: 'error' | 'warn', label: string): ReactNode => (
    <div
      className={cn(
        'flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] leading-4',
        tone === 'error'
          ? 'border-destructive/20 bg-destructive/[0.045] text-destructive'
          : 'border-amber-500/25 bg-amber-500/[0.06] text-amber-700 dark:text-amber-400',
      )}
    >
      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 break-words">{label}</span>
      {status === 'failed' && (onRetry !== undefined || onViewLogs !== undefined) && (
        <span className="flex shrink-0 items-center gap-1">
          {onRetry !== undefined && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-0.5 rounded-md border border-current/20 bg-background/45 px-1.5 py-0.5 text-[10px] transition-colors hover:bg-background/80"
            >
              <RotateCcw className="size-2.5" />
              {t('重试')}
            </button>
          )}
          {onViewLogs !== undefined && (
            <button
              type="button"
              onClick={onViewLogs}
              className="inline-flex items-center gap-0.5 rounded-md border border-current/20 bg-background/45 px-1.5 py-0.5 text-[10px] transition-colors hover:bg-background/80"
            >
              <Terminal className="size-2.5" />
              {t('查看日志')}
            </button>
          )}
        </span>
      )}
    </div>
  )

  // 空内容的失败直接渲染成一行 System Event，不再占一整块气泡。
  if (status === 'failed' && !hasText) {
    return (
      <div className="flex flex-col gap-1">
        {systemEventRow('error', failureTitle)}
        {failureCount === 1 && message.model !== undefined && message.model.length > 0 && (
          <span className="px-1 text-[9.5px] text-muted-foreground/55">{message.model}</span>
        )}
      </div>
    )
  }

  return (
    <div className="flex items-start gap-2">
      <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
        <Bot className="size-3.5" />
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex min-w-0 items-center gap-1.5 px-0.5 text-[11px] text-muted-foreground">
          <span
            className="min-w-0 truncate font-medium text-foreground/85"
            title={message.model !== undefined && message.model.length > 0 ? message.model : undefined}
          >
            {message.role ?? 'agent'}
          </span>
          {message.history === true && (
            <span
              className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1 py-px text-[9px] text-muted-foreground/80"
              title={t('历史')}
            >
              <History className="size-2.5" />
              {t('历史')}
            </span>
          )}
          <span className="ml-auto shrink-0 text-[10px] text-muted-foreground/65 tabular-nums">
            {chatTimeLabel(message.createdAt)}
          </span>
        </div>

        {hasText && (
          <div className="rounded-2xl rounded-tl-md border border-border/70 bg-card/80 px-3 py-2 shadow-xs">
            <MarkdownView markdown={message.text} className="text-[12.5px] leading-5" />
            {streaming && (
              <span
                aria-hidden="true"
                className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-primary/70 align-middle"
              />
            )}
          </div>
        )}

        {streaming && !hasText && (
          <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-md border border-border/70 bg-card/80 px-3 py-2 text-[11.5px] text-muted-foreground">
            <Loader2 className="size-3 animate-spin text-primary" />
            {t('思考中…')}
            {elapsedHint !== null && <span className="tabular-nums opacity-70">· {elapsedHint}</span>}
          </div>
        )}

        {streaming && hasText && (
          <p className="flex items-center gap-1 px-0.5 text-[10px] text-muted-foreground/70 tabular-nums">
            <Loader2 className="size-2.5 animate-spin text-primary" />
            {t('正在生成…')}
            {elapsedHint !== null && <span>· {elapsedHint}</span>}
          </p>
        )}

        {status === 'failed' && systemEventRow('error', failureTitle)}

        {status === 'cancelled' &&
          systemEventRow(
            'warn',
            message.error !== null && message.error !== undefined && message.error.length > 0
              ? `${t('已取消')} · ${message.error}`
              : t('已取消'),
          )}

        {status === 'completed' && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-0.5 text-[10px] text-muted-foreground">
            {message.durationMs !== null && message.durationMs !== undefined && (
              <span className="tabular-nums">{formatDuration(message.durationMs)}</span>
            )}
            {(message.inputTokens !== null && message.inputTokens !== undefined) ||
            (message.outputTokens !== null && message.outputTokens !== undefined) ? (
              <span className="tabular-nums">
                {formatTokens(message.inputTokens)} in / {formatTokens(message.outputTokens)} out
                tokens
              </span>
            ) : null}
            {message.memoId !== null && message.memoId !== undefined && (
              <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-px text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="size-2.5" />
                Memo
              </span>
            )}
            {message.reviewId !== null && message.reviewId !== undefined && (
              <span className="inline-flex items-center gap-0.5 rounded bg-violet-500/10 px-1.5 py-px text-violet-700 dark:text-violet-400">
                <Star className="size-2.5" />
                Review
              </span>
            )}
            {message.submissionId !== null && message.submissionId !== undefined && (
              <span className="inline-flex items-center gap-0.5 rounded bg-sky-500/10 px-1.5 py-px text-sky-700 dark:text-sky-400">
                <FileCode2 className="size-2.5" />
                Submission
              </span>
            )}
            {message.changedFiles !== undefined && message.changedFiles.length > 0 && (
              <span
                className={cn('max-w-full truncate font-mono text-[9.5px]')}
                title={message.changedFiles.join(', ')}
              >
                {t('改动文件：{{files}}', { files: message.changedFiles.join(', ') })}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
