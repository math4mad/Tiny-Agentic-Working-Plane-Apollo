/**
 * 任务详情中的「本地 CLI Agent」面板：
 * - 选择在线本地 Runtime 与可用 CLI（pi / opencode），可选补充指令；
 * - 发起 startLocalRun（入队），订阅 agentRunEvent 实时显示流式输出与状态；
 * - 支持取消运行；展示项目仓库绑定提示。
 */
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import { Play, Server, Square } from 'lucide-react'
import { apolloClient } from '@/apollo/client'
import { AGENT_RUN_EVENT_SUBSCRIPTION } from '@/apollo/agentRuntimeGraphql'
import {
  LOCAL_RUNTIMES_QUERY,
  PROJECT_REPOSITORY_QUERY,
} from '@/apollo/localRuntimeGraphql'
import { cancelAgentRun, fetchAgentRun } from '@/api/agentRuntime'
import { startLocalRun, steerLocalRun } from '@/api/localRuntimes'
import { Button } from '@/components/ui/button'
import type { AgentRunEvent } from '@/domain/agentChat'
import type { LocalRuntimeView, ProjectRepositoryBinding } from '@/domain/localRuntime'
import type { Task } from '@/domain/task'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

interface LocalRuntimesData {
  localRuntimes: LocalRuntimeView[]
}

interface ProjectRepositoryData {
  projectRepository: ProjectRepositoryBinding | null
}

interface StartedRun {
  runId: string
  cliTool: string | null
  runtimeName: string | null
  lifecycleState: string
}

const ACTIVE_STATES = new Set(['queued', 'running', 'waiting_approval', 'waiting_input'])

function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

const STATUS_LABELS: Record<string, string> = {
  queued: '排队中（等待 daemon 领取）',
  running: '运行中',
  waiting_approval: '等待审批',
  waiting_input: '等待输入',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export function TaskLocalRunPanel({ task }: { task: Task }) {
  const { tText } = useT()
  const { data: runtimeData } = useQuery<LocalRuntimesData>(LOCAL_RUNTIMES_QUERY, {
    fetchPolicy: 'network-only',
    pollInterval: 5000,
  })
  const { data: repoData } = useQuery<ProjectRepositoryData>(PROJECT_REPOSITORY_QUERY, {
    variables: { projectId: task.projectId ?? '' },
    skip: task.projectId === null,
    fetchPolicy: 'network-only',
    pollInterval: 10_000,
  })
  const runtimes = useMemo(() => runtimeData?.localRuntimes ?? [], [runtimeData])
  const repo = task.projectId !== null ? (repoData?.projectRepository ?? null) : null

  const options = useMemo(() => {
    const list: Array<{
      value: string
      runtimeId: string
      runtimeName: string
      cliTool: string
      label: string
    }> = []
    for (const runtime of runtimes) {
      if (!runtime.online) continue
      for (const tool of runtime.tools) {
        if (!tool.available) continue
        list.push({
          value: `${runtime.id}:${tool.tool}`,
          runtimeId: runtime.id,
          runtimeName: runtime.name,
          cliTool: tool.tool,
          label: `${runtime.name} · ${tool.tool}${tool.version ? ` (${tool.version})` : ''}`,
        })
      }
    }
    return list
  }, [runtimes])
  const piOption = useMemo(
    () => options.find((item) => item.cliTool === 'pi') ?? null,
    [options],
  )

  const [selection, setSelection] = useState('')
  const [instructions, setInstructions] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [currentRun, setCurrentRun] = useState<StartedRun | null>(null)
  const [status, setStatus] = useState<string>('idle')
  const [liveOutput, setLiveOutput] = useState('')
  const [eventLog, setEventLog] = useState<string[]>([])
  const [steerText, setSteerText] = useState('')
  const [steerBusy, setSteerBusy] = useState(false)

  useEffect(() => {
    if (options.length === 0) {
      setSelection('')
      return
    }
    if (!options.some((item) => item.value === selection)) {
      setSelection(options[0]?.value ?? '')
    }
  }, [options, selection])

  const currentRunId = currentRun?.runId ?? null
  useEffect(() => {
    if (currentRunId === null) return
    const subscription = apolloClient
      .subscribe<{ agentRunEvent: AgentRunEvent }>({
        query: AGENT_RUN_EVENT_SUBSCRIPTION,
        variables: { taskId: task.id },
      })
      .subscribe({
        next: ({ data }) => {
          const event = data?.agentRunEvent
          if (!event || event.runId !== currentRunId) return
          if (event.type === 'delta' && typeof event.delta === 'string') {
            setLiveOutput((previous) => {
              const next = previous + event.delta
              return next.length > 40_000 ? next.slice(-40_000) : next
            })
            return
          }
          if (event.type === 'started' || event.type === 'state_changed') {
            if (typeof event.lifecycleState === 'string' && event.lifecycleState.length > 0) {
              setStatus(event.lifecycleState)
            }
            if (event.message) {
              setEventLog((previous) => [...previous.slice(-29), event.message as string])
            }
            return
          }
          if (
            event.type === 'completed' ||
            event.type === 'failed' ||
            event.type === 'cancelled'
          ) {
            setStatus(event.type)
            return
          }
          const line =
            event.message ??
            (event.toolName
              ? `${event.type}: ${event.toolName}`
              : event.error ?? event.reason ?? null)
          if (line) setEventLog((previous) => [...previous.slice(-29), line])
        },
        error: () => {
          // 订阅意外中断时忽略；UI 下次操作/刷新会重新获取状态。
        },
      })
    return () => subscription.unsubscribe()
  }, [currentRunId, task.id])

  // 轮询当前运行状态（避免订阅建立前错过状态变更事件）。
  useEffect(() => {
    if (currentRunId === null) return
    let alive = true
    const sync = async (): Promise<void> => {
      try {
        const record = await fetchAgentRun(currentRunId)
        if (alive && record !== null) {
          setStatus(record.lifecycleState)
        }
      } catch {
        // ignore
      }
    }
    const timer = window.setInterval(() => {
      void sync()
    }, 2500)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [currentRunId])

  async function startWith(selected: {
    runtimeId: string
    cliTool: string
  }): Promise<void> {
    if (busy) return
    if (repo === null) {
      setError(tText('项目尚未绑定仓库：请先在设置 → 本地 Runtime 绑定仓库'))
      return
    }
    setBusy(true)
    setError(null)
    setMessage(null)
    setLiveOutput('')
    setEventLog([])
    setStatus('queued')
    try {
      const started = await startLocalRun({
        taskId: task.id,
        runtimeId: selected.runtimeId,
        cliTool: selected.cliTool,
        extraInstructions: instructions.trim().length > 0 ? instructions.trim() : null,
      })
      setCurrentRun({
        runId: started.run.runId,
        cliTool: started.run.cliTool,
        runtimeName: started.run.runtimeName,
        lifecycleState: started.run.lifecycleState,
      })
      setStatus(started.run.lifecycleState)
      setMessage(
        tText('已提交本地运行（{{cli}} · {{runId}}），等待 daemon 领取…', {
          cli: selected.cliTool,
          runId: started.run.runId.slice(0, 8),
        }),
      )
      setInstructions('')
    } catch (cause) {
      setError(errorText(cause, tText('发起本地运行失败')))
      setStatus('idle')
    } finally {
      setBusy(false)
    }
  }

  async function start(): Promise<void> {
    if (busy) return
    const selected = options.find((item) => item.value === selection)
    if (selected === undefined) {
      setError(tText('没有在线的本地 Runtime 或可用 CLI'))
      return
    }
    await startWith({ runtimeId: selected.runtimeId, cliTool: selected.cliTool })
  }

  async function cancel(): Promise<void> {
    if (currentRun === null) return
    setError(null)
    try {
      const ok = await cancelAgentRun(currentRun.runId)
      if (!ok) setError(tText('运行已结束，无法取消'))
      else setMessage(tText('已请求取消本地运行'))
    } catch (cause) {
      setError(errorText(cause, tText('取消运行失败')))
    }
  }

  async function steer(): Promise<void> {
    if (currentRun === null || steerBusy) return
    const text = steerText.trim()
    if (text.length === 0) {
      setError(tText('纠偏指令不能为空'))
      return
    }
    setSteerBusy(true)
    setError(null)
    try {
      await steerLocalRun(currentRun.runId, text)
      setSteerText('')
      setMessage(tText('纠偏指令已提交给运行中的 pi Agent'))
    } catch (cause) {
      setError(errorText(cause, tText('发送纠偏指令失败')))
    } finally {
      setSteerBusy(false)
    }
  }

  const isActive = ACTIVE_STATES.has(status)
  const taskCompleted = task.status === 'completed'

  return (
    <div className="mx-1.5 mt-3 rounded-lg border border-border/70 bg-background/35 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Server className="size-3.5" />
          {tText('本地 CLI Agent（daemon）')}
        </span>
        {currentRun !== null && (
          <span
            className={cn(
              'rounded-md border px-1.5 py-px text-[10px]',
              status === 'completed'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : status === 'failed'
                  ? 'border-destructive/30 bg-destructive/10 text-destructive'
                  : status === 'cancelled'
                    ? 'border-border/80 text-muted-foreground'
                    : 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400',
            )}
          >
            {tText(STATUS_LABELS[status] ?? status)}
          </span>
        )}
      </div>

      {task.projectId === null ? (
        <p className="mt-2 text-[10.5px] text-muted-foreground">
          {tText('本地 CLI 运行需要任务归属项目（并在项目中绑定仓库）。')}
        </p>
      ) : repo === null ? (
        <p className="mt-2 text-[10.5px] text-amber-700 dark:text-amber-400">
          {tText('项目尚未绑定 Git 仓库：请在 设置 → 本地 Runtime 中设置仓库地址与默认分支。')}
        </p>
      ) : (
        <p className="mt-1.5 break-all text-[10px] text-muted-foreground">
          {tText('仓库：{{repo}} @ {{branch}}', {
            repo: repo.repoUrl,
            branch: repo.defaultBranch,
          })}
        </p>
      )}

      {options.length === 0 ? (
        <div className="mt-2 rounded-md border border-border/70 bg-card/60 p-2 text-[10.5px] leading-relaxed text-muted-foreground">
          {tText('暂无在线本地 Runtime。请在 设置 → 本地 Runtime 创建 daemon Token，然后在仓库根目录运行：')}
          <pre className="mt-1 whitespace-pre-wrap break-all">pnpm daemon:dev -- login --server &lt;serverUrl&gt; --token wp_daemon_...</pre>
          <pre className="whitespace-pre-wrap break-all">pnpm daemon:dev -- start</pre>
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-1.5">
          {piOption !== null && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/25 bg-primary/5 px-2.5 py-2">
              <span className="min-w-0 flex-1 text-[10.5px] leading-relaxed text-muted-foreground">
                {tText('快速派单：使用在线 Runtime「{{runtime}}」的 pi CLI 在独立 worktree 中执行', {
                  runtime: piOption.runtimeName,
                })}
              </span>
              <Button
                size="xs"
                className="h-7 shrink-0 gap-1 text-[11px]"
                disabled={busy || taskCompleted || repo === null}
                onClick={() =>
                  void startWith({ runtimeId: piOption.runtimeId, cliTool: piOption.cliTool })
                }
              >
                <Play className="size-3" />
                {busy ? tText('提交中…') : tText('派任务给 pi Agent')}
              </Button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <span className="w-[4.5rem] shrink-0 text-[11px] text-muted-foreground">
              {tText('本地 Runtime')}
            </span>
            <select
              className="h-7 min-w-0 flex-1 rounded-md border border-border/70 bg-card px-2 text-[11.5px] text-foreground/90"
              value={selection}
              onChange={(event) => setSelection(event.target.value)}
              aria-label={tText('选择本地 Runtime 与 CLI')}
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <textarea
            className="min-h-12 w-full resize-y rounded-md border border-border/70 bg-card px-2 py-1.5 text-[11.5px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder={tText('补充指令（可选）…')}
            aria-label={tText('本地运行补充指令')}
            rows={2}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              className="h-7 gap-1 text-[11px]"
              disabled={busy || taskCompleted || repo === null || selection.length === 0}
              onClick={() => void start()}
            >
              <Play className="size-3" />
              {busy ? tText('提交中…') : tText('运行本地 Agent')}
            </Button>
            {currentRun !== null && isActive && (
              <Button
                variant="outline"
                size="xs"
                className="h-7 gap-1 text-[11px]"
                onClick={() => void cancel()}
              >
                <Square className="size-3" />
                {tText('取消')}
              </Button>
            )}
            <span className="text-[10px] text-muted-foreground/80">
              {tText('在独立 git worktree 中执行；完成后生成 Memo / Submission 并进入 review')}
            </span>
          </div>
        </div>
      )}

      {message !== null && (
        <p className="mt-1.5 text-[10.5px] text-emerald-600 dark:text-emerald-400">{message}</p>
      )}
      {error !== null && <p className="mt-1.5 text-[10.5px] text-destructive">{error}</p>}

      {currentRun !== null && (
        <div className="mt-2.5 space-y-1.5 border-t border-border/60 pt-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className="font-medium text-foreground/80">
              {currentRun.cliTool ?? 'local'} · {currentRun.runtimeName ?? 'runtime'}
            </span>
            <span className="font-mono">{currentRun.runId.slice(0, 8)}</span>
          </div>
          {isActive && currentRun.cliTool === 'pi' && (
            <div className="flex flex-col gap-1 rounded-md border border-primary/25 bg-primary/5 p-2">
              <span className="text-[10px] font-medium text-muted-foreground">
                {tText('纠偏指令（Steering）：在下一轮 LLM 调用前注入当前 pi 运行')}
              </span>
              <div className="flex items-end gap-1.5">
                <textarea
                  className="min-h-9 min-w-0 flex-1 resize-y rounded-md border border-border/70 bg-card px-2 py-1 text-[11px] outline-none focus-visible:border-ring"
                  value={steerText}
                  onChange={(event) => setSteerText(event.target.value)}
                  placeholder={tText('例如：不要修改 xxx，改为先运行测试 / 保持现有接口不变…')}
                  aria-label={tText('纠偏指令')}
                  rows={2}
                />
                <Button
                  size="xs"
                  className="h-7 shrink-0 gap-1 text-[11px]"
                  disabled={steerBusy}
                  onClick={() => void steer()}
                >
                  {steerBusy ? tText('发送中…') : tText('发送纠偏')}
                </Button>
              </div>
            </div>
          )}
          {isActive && currentRun.cliTool !== 'pi' && (
            <p className="text-[10px] text-muted-foreground">
              {tText('当前本地 CLI（{{cli}}）不支持运行中纠偏（当前仅 pi 支持）。', {
                cli: currentRun.cliTool ?? 'unknown',
              })}
            </p>
          )}
          {eventLog.length > 0 && (
            <ul className="flex max-h-24 flex-col gap-0.5 overflow-y-auto text-[10px] text-muted-foreground">
              {eventLog.slice(-10).map((line, index) => (
                <li key={index} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          )}
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-card/70 p-2 text-[10.5px] leading-relaxed text-foreground/85">
            {liveOutput.length > 0 ? liveOutput : tText('（等待 CLI 输出…）')}
          </pre>
        </div>
      )}
    </div>
  )
}
