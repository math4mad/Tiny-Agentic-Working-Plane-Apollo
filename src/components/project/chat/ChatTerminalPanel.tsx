/**
 * Chat 页面底部的 Terminal / Logs 面板：展示服务端 Agent Runtime 的运行日志
 * （运行命令、started / streaming / completed / failed / cancelled、写回的协作记录）。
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
}

/** 终端样式日志面板，支持复制与折叠。 */
export function ChatTerminalPanel({
  logs,
  running,
  statusText,
  roleCount,
}: ChatTerminalPanelProps) {
  const { t } = useT()
  const [collapsed, setCollapsed] = useState(false)
  const [copied, setCopied] = useState(false)
  const bodyRef = useRef<HTMLDivElement | null>(null)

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

  useEffect(() => {
    const el = bodyRef.current
    if (el !== null && !collapsed) el.scrollTop = el.scrollHeight
  }, [lines, collapsed])

  const copyLogs = (): void => {
    void copyToClipboard(lines.map((line) => line.text).join('\n')).then((ok) => {
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className="shrink-0 border-t border-border/70 bg-card/45">
      <div className="flex h-8 shrink-0 items-center gap-1.5 px-4 text-[11px]">
        <Terminal className="size-3.5 text-primary/80" />
        <span className="font-medium">Terminal / Logs</span>
        <span className="ml-1 font-mono text-[10px] text-muted-foreground/70">
          {lines.length} lines
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          <button
            type="button"
            aria-label={t('复制日志')}
            title={t('复制日志')}
            onClick={copyLogs}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
          </button>
          <button
            type="button"
            aria-label={collapsed ? t('展开日志') : t('折叠日志')}
            title={collapsed ? t('展开') : t('折叠')}
            onClick={() => setCollapsed((value) => !value)}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            {collapsed ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
        </div>
      </div>
      {!collapsed && (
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
