/**
 * 任务详情中的 Agent 委派与会话时间线面板。
 *
 * - delegate 与 Human 负责人（assigneeId）分离；支持选择工作区 Agent 或专家；
 * - 展示最近运行状态与时间线（复用 AgentRun 生命周期记录）；
 * - 已委派专家时可一键触发 runDelegatedAgent；外部 Agent 需通过 MCP / 委派 webhook 处理；
 * - 会话时间线的每条运行可跳转到项目页 Runs 面板（`/projects/$projectId?tab=runs&run=<runId>`）。
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Bot, Clock3, ExternalLink, Play, RefreshCw, Sparkles } from 'lucide-react'
import { fetchTaskAgentSession, runDelegatedAgent, type TaskAgentSessionData } from '@/api/agentRuntime'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import type { Expert } from '@/domain/expert'
import type { Task, TaskDelegate, TaskPatch } from '@/domain/task'
import { cn } from '@/lib/utils'

const STATE_LABELS: Record<string, string> = {
  idle: '空闲',
  active: '运行中',
  waiting_input: '等待输入/审批',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export interface TaskAgentPanelProps {
  task: Task
  agents: Array<{ id: string; name: string; modelId: string | null }>
  experts: Expert[]
  onUpdate: (patch: TaskPatch) => void
}

export function TaskAgentPanel({ task, agents, experts, onUpdate }: TaskAgentPanelProps) {
  const { tText } = useT()
  const navigate = useNavigate()
  const [session, setSession] = useState<TaskAgentSessionData | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [instructions, setInstructions] = useState('')
  const [runMessage, setRunMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setSession(await fetchTaskAgentSession(task.id))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载 Agent 会话失败'))
    } finally {
      setLoading(false)
    }
  }, [task.id, tText])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      void refresh()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [refresh, task.delegate?.kind, task.delegate?.id])

  const delegatedValue =
    task.delegate === null ? '' : `${task.delegate.kind}:${task.delegate.id}`

  const selectDelegate = (value: string): void => {
    if (value === '') {
      onUpdate({ delegate: null })
      return
    }
    const [kind, ...rest] = value.split(':')
    const id = rest.join(':')
    let delegate: TaskDelegate | null = null
    if (kind === 'agent') {
      const agent = agents.find((candidate) => candidate.id === id)
      if (agent !== undefined) {
        delegate = { kind: 'agent', id: agent.id, name: agent.name, modelId: agent.modelId }
      }
    } else if (kind === 'expert') {
      const expert = experts.find((candidate) => candidate.id === id)
      if (expert !== undefined) {
        delegate = { kind: 'expert', id: expert.id, name: expert.name, modelId: expert.model ?? null }
      }
    }
    if (delegate !== null) onUpdate({ delegate })
  }

  /** 跳转到项目页 Runs 页签；传入 runId 时聚焦到该运行（`?tab=runs&run=<runId>`）。 */
  const openRuns = (runId?: string): void => {
    if (task.projectId === null) return
    void navigate({
      to: '/projects/$projectId',
      params: { projectId: task.projectId },
      search: runId === undefined ? { tab: 'runs' } : { tab: 'runs', run: runId },
    })
  }

  const run = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setRunMessage(null)
    setError(null)
    try {
      const result = await runDelegatedAgent(task.id, instructions.trim() || null)
      setRunMessage(tText('已触发委派运行（{{role}} · {{runId}}）', { role: result.role, runId: result.runId.slice(0, 8) }))
      setInstructions('')
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('委派运行失败'))
    } finally {
      setBusy(false)
    }
  }

  const state = session?.state ?? 'idle'

  return (
    <div className="mx-1.5 mt-3 rounded-lg border border-border/70 bg-background/35 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Bot className="size-3.5" />
          {tText('Agent 委派与会话')}
        </span>
        <div className="flex items-center gap-1">
          <span
            className={cn(
              'rounded-md border px-1.5 py-px text-[10px]',
              state === 'active' || state === 'waiting_input'
                ? 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                : state === 'failed'
                  ? 'border-destructive/30 bg-destructive/10 text-destructive'
                  : state === 'completed'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'border-border/80 text-muted-foreground',
            )}
          >
            {tText(STATE_LABELS[state] ?? state)}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6 text-muted-foreground"
            disabled={loading}
            onClick={() => void refresh()}
            aria-label={tText('刷新 Agent 会话')}
            title={tText('刷新 Agent 会话')}
          >
            <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
          </Button>
          {task.projectId !== null && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6 text-muted-foreground"
              onClick={() => openRuns()}
              aria-label={tText('在 Runs 中查看')}
              title={tText('在 Runs 中查看')}
            >
              <ExternalLink className="size-3" />
            </Button>
          )}
        </div>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <span className="w-[4.5rem] shrink-0 text-[11px] text-muted-foreground">
          {tText('被委派者')}
        </span>
        <select
          className="h-7 min-w-0 flex-1 rounded-md border border-border/70 bg-card px-2 text-[11.5px] text-foreground/90"
          value={delegatedValue}
          onChange={(event) => selectDelegate(event.target.value)}
          aria-label={tText('被委派者')}
        >
          <option value="">{tText('未委派')}</option>
          {agents.length > 0 && (
            <optgroup label={tText('工作区 Agent')}>
              {agents.map((agent) => (
                <option key={`agent:${agent.id}`} value={`agent:${agent.id}`}>
                  {agent.name}
                  {agent.modelId !== null ? ` · ${agent.modelId}` : ''}
                </option>
              ))}
            </optgroup>
          )}
          {experts.filter((expert) => expert.enabled).length > 0 && (
            <optgroup label={tText('专家')}>
              {experts
                .filter((expert) => expert.enabled)
                .map((expert) => (
                  <option key={`expert:${expert.id}`} value={`expert:${expert.id}`}>
                    {expert.name} · {expert.baseRole}
                  </option>
                ))}
            </optgroup>
          )}
        </select>
      </div>

      {task.delegate?.kind === 'expert' && (
        <div className="mt-2 flex flex-col gap-1.5">
          <textarea
            className="min-h-12 w-full resize-y rounded-md border border-border/70 bg-card px-2 py-1.5 text-[11.5px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder={tText('补充指令（可选）…')}
            aria-label={tText('补充指令')}
            rows={2}
          />
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              className="h-7 gap-1 text-[11px]"
              disabled={busy}
              onClick={() => void run()}
            >
              <Play className="size-3" />
              {busy ? tText('运行中…') : tText('委派并运行')}
            </Button>
            <span className="text-[10.5px] text-muted-foreground/80">
              {tText('使用该专家配置运行一次（结果写入 Memo / Submission / Review）')}
            </span>
          </div>
        </div>
      )}

      {task.delegate?.kind === 'agent' && (
        <p className="mt-2 flex items-start gap-1.5 text-[10.5px] leading-4 text-muted-foreground">
          <Sparkles className="mt-0.5 size-3 shrink-0" />
          {tText('外部 Agent 通过 MCP / GraphQL 认领处理；如已配置出站 webhook，委派变化与运行状态会推送至订阅方。')}
        </p>
      )}

      {runMessage !== null && <p className="mt-1.5 text-[10.5px] text-emerald-600 dark:text-emerald-400">{runMessage}</p>}
      {error !== null && <p className="mt-1.5 text-[10.5px] text-destructive">{error}</p>}

      {session !== null && session.runs.length > 0 && (
        <div className="mt-2.5 border-t border-border/60 pt-2">
          <p className="mb-1 flex items-center gap-1 text-[10.5px] font-medium text-muted-foreground">
            <Clock3 className="size-3" />
            {tText('会话时间线')}
          </p>
          <ul className="flex flex-col gap-1">
            {session.runs.slice(0, 6).map((runItem) => (
              <li key={runItem.runId}>
                <button
                  type="button"
                  disabled={task.projectId === null}
                  onClick={() => openRuns(runItem.runId)}
                  className={cn(
                    'flex w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md px-1 py-0.5 text-left text-[10.5px] text-muted-foreground',
                    task.projectId !== null && 'hover:bg-accent/60',
                  )}
                  title={runItem.errorSummary ?? tText('在 Runs 中查看该运行')}
                >
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      runItem.lifecycleState === 'completed'
                        ? 'bg-emerald-500'
                        : runItem.lifecycleState === 'failed'
                          ? 'bg-destructive'
                          : runItem.lifecycleState === 'cancelled'
                            ? 'bg-muted-foreground'
                            : 'bg-sky-500',
                    )}
                  />
                  <span className="font-medium text-foreground/80">{runItem.role}</span>
                  <span>{runItem.lifecycleState}</span>
                  <span className="ml-auto tabular-nums">
                    {new Date(runItem.startedAt).toLocaleString()}
                  </span>
                  {task.projectId !== null && (
                    <ExternalLink className="size-2.5 shrink-0 opacity-60" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
