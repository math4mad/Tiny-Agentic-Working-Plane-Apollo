/**
 * Chat 页面底部的 Terminal / Logs 面板：默认收起为一行状态条，点击展开运行日志。
 * 展示服务端 Agent Runtime 的运行命令、流式状态、失败/取消与写回的协作记录。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Copy, Terminal } from 'lucide-react'
import type { ChatLogLine } from '@/domain/agentChat'
import { useT } from '@/i18n'
import { copyToClipboard } from '@/lib/taskLink'
import { cn } from '@/lib/utils'

/** 终端日志面板属性。 */
export interface ChatTerminalPanelProps {
  logs: ChatLogLine[]
  running: boolean
  statusText: string | null
  /** 当前全局已加载的角色数量（0 表示尚未就绪）。 */
  roleCount: number
  /** 受控展开状态；不传时默认收起并由组件内部维护。 */
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
}

/** 终端样式日志面板，默认折叠为一行，支持复制与展开查看。 */
export function ChatTerminalPanel({
  logs,
  running,
  statusText,
  roleCount,
  expanded,
  onExpandedChange,
}: ChatTerminalPanelProps) {
  const { t } = useT()
  const [internalExpanded, setInternalExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  const isExpanded = expanded ?? internalExpanded
  const setExpanded = (next: boolean): void => {
    if (expanded !== undefined) onExpandedChange?.(next)
    else setInternalExpanded(next)
  }

  const lines = useMemo<ChatLogLine[]>(() => {
    if (logs.length === 0) {
      return [
        {
          id: 'boot-cmd',
          at: new Date(0).toISOString(),
          kind: 'cmd',
          text: '$ mastra agent runtime --server',
        },
        {
          id: 'boot-ok',
          at: new Date(0).toISOString(),
          kind: roleCount > 0 ? 'ok' : 'info',
          text:
            roleCount > 0
              ? `roles ready · ${roleCount} (plan / coding / test / reviewer / research)`
              : 'loading agent roles…',
        },
        {
          id: 'boot-info',
          at: new Date(0).toISOString(),
          kind: 'info',
          text: 'attach a task card on the right to start a conversation',
        },
      ]
    }
    const list = logs.slice(-120)
    if (running && statusText !== null) {
      list.push({
        id: 'running-status',
        at: new Date().toISOString(),
        kind: 'info',
        text: `… ${statusText}`,
      })
    }
    return list
  }, [logs, running, statusText, roleCount])

  const hasRecentError = useMemo(() => {
    let inspected = 0
    for (let index = logs.length - 1; index >= 0 && inspected < 8; index -= 1) {
      if (logs[index].kind === 'error') return true
      inspected += 1
    }
    return false
  }, [logs])

  useEffect(() => {
    const el = bodyRef.current
    if (el !== null && isExpanded) el.scrollTop = el.scrollHeight
  }, [lines, isExpanded])

  const copyLogs = (): void => {
    void copyToClipboard(lines.map((line) => line.text).join('\n')).then((ok) => {
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className="shrink-0 border-t border-border/60 bg-card/35">
      <div className="flex h-7 shrink-0 items-center gap-1 px-3 text-[10.5px]">
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-label={isExpanded ? t('折叠日志') : t('展开日志')}
          onClick={() => setExpanded(!isExpanded)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-1 text-left text-muted-foreground transition-colors hover:text-foreground"
        >
          <Terminal className="size-3 shrink-0 text-primary/75" />
          <span className="font-medium">Terminal / Logs</span>
          <span className="font-mono text-[9.5px] text-muted-foreground/65">
            {lines.length} lines
          </span>
          {hasRecentError && (
            <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-1.5 py-px text-[9.5px] text-destructive">
              <span className="size-1.5 rounded-full bg-destructive" />
              {t('最近失败')}
            </span>
          )}
        </button>
        {isExpanded && (
          <button
            type="button"
            aria-label={t('复制日志')}
            title={t('复制日志')}
            onClick={copyLogs}
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
          </button>
        )}
        <button
          type="button"
          aria-label={isExpanded ? t('折叠日志') : t('展开日志')}
          title={isExpanded ? t('折叠') : t('展开')}
          onClick={() => setExpanded(!isExpanded)}
          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
        </button>
      </div>
      {isExpanded && (
        <div
          ref={bodyRef}
          className="h-[118px] overflow-y-auto border-t border-border/50 bg-foreground/[0.025] px-4 py-2 font-mono text-[10.5px] leading-4 dark:bg-black/15"
        >
          {lines.map((line) => (
            <p
              key={line.id}
              className={cn(
                'break-all whitespace-pre-wrap',
                line.kind === 'cmd' && 'text-primary',
                line.kind === 'info' && 'text-muted-foreground',
                line.kind === 'ok' && 'text-emerald-600 dark:text-emerald-400',
                line.kind === 'warn' && 'text-amber-600 dark:text-amber-400',
                line.kind === 'error' && 'text-destructive',
              )}
            >
              {line.text}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
