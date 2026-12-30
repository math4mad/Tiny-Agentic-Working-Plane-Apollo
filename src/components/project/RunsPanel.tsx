/**
 * 项目页「Runs 运行」页签：Agent 运行生命周期可观测与恢复操作面板。
 *
 * - 运行列表：按项目 / 状态（活动、等待、终态）/ 失败分类 / 时间范围筛选与分页；
 * - 运行详情：生命周期状态、状态迁移时间线、失败分类与脱敏错误摘要、重试链、token/耗时；
 * - Trace：展示 Mastra span 列表与截断信息（只展示元数据，不展示正文/密钥）；
 * - 操作：取消进行中的运行、重试终态运行（创建新 run，记录 previousRunId）、打开关联任务/项目；
 * - 深链：`?tab=runs&run=<runId>` 聚焦指定运行（来自任务详情会话时间线）。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import {
  AlertTriangle,
  Ban,
  Clock3,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import {
  cancelAgentRun,
  fetchAgentRun,
  fetchAgentRunList,
  fetchAgentRunTrace,
  retryAgentRun,
  type AgentRunFilterInput,
  type AgentRunListData,
} from '@/api/agentRuntime'
import { fetchRunDecisionEvidence } from '@/api/keyDecision'
import { DecisionEvidenceCard } from '@/components/DecisionEvidenceCard'
import { Button } from '@/components/ui/button'
import type {
  AgentRunFailureCategory,
  AgentRunLifecycleState,
  AgentRunRecord,
  AgentRunTrace,
} from '@/domain/agentChat'
import { formatDuration, formatTokens } from '@/domain/agentChat'
import type { KeyDecisionEvidence } from '@/domain/keyDecision'
import type { Task } from '@/domain/task'
import { useT, type MessageKey } from '@/i18n'
import { cn } from '@/lib/utils'

const PAGE_SIZE = 25
const TRACE_LIMIT = 200

type LifecycleFilter =
  | 'active'
  | 'all'
  | AgentRunLifecycleState

const LIFECYCLE_FILTERS: ReadonlyArray<{ id: LifecycleFilter; label: MessageKey }> = [
  { id: 'active', label: '活动运行' },
  { id: 'all', label: '全部' },
  { id: 'queued', label: '排队中' },
  { id: 'running', label: '运行中' },
  { id: 'waiting_approval', label: '等待审批' },
  { id: 'waiting_input', label: '等待输入' },
  { id: 'completed', label: '已完成' },
  { id: 'failed', label: '失败' },
  { id: 'cancelled', label: '已取消' },
]

const FAILURE_FILTERS: ReadonlyArray<{ id: 'all' | AgentRunFailureCategory; label: MessageKey }> = [
  { id: 'all', label: '全部失败分类' },
  { id: 'model_error', label: '模型错误' },
  { id: 'tool_error', label: '工具错误' },
  { id: 'approval_denied', label: '审批拒绝' },
  { id: 'timeout', label: '超时' },
  { id: 'cancelled', label: '取消' },
  { id: 'empty_response', label: '空输出' },
  { id: 'validation_error', label: '校验错误' },
  { id: 'server_restart', label: '服务重启中断' },
  { id: 'internal_error', label: '内部错误' },
  { id: 'unknown', label: '未知' },
]

const TIME_RANGES: ReadonlyArray<{ id: 'all' | '24h' | '7d' | '30d'; label: MessageKey }> = [
  { id: 'all', label: '不限时间' },
  { id: '24h', label: '最近 24 小时' },
  { id: '7d', label: '最近 7 天' },
  { id: '30d', label: '最近 30 天' },
]

const TERMINAL_STATES = new Set<AgentRunLifecycleState>(['completed', 'failed', 'cancelled'])

function isTerminal(state: AgentRunLifecycleState): boolean {
  return TERMINAL_STATES.has(state)
}

function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

function formatTime(iso: string | null | undefined, locale: string): string {
  if (iso === null || iso === undefined || iso.length === 0) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function lifecycleLabelKey(state: AgentRunLifecycleState): string {
  switch (state) {
    case 'queued':
      return '排队中'
    case 'running':
      return '运行中'
    case 'waiting_approval':
      return '等待审批'
    case 'waiting_input':
      return '等待输入'
    case 'completed':
      return '已完成'
    case 'failed':
      return '失败'
    case 'cancelled':
      return '已取消'
  }
}

function failureLabelKey(category: AgentRunFailureCategory): string {
  switch (category) {
    case 'model_error':
      return '模型错误'
    case 'tool_error':
      return '工具错误'
    case 'approval_denied':
      return '审批拒绝'
    case 'timeout':
      return '超时'
    case 'cancelled':
      return '取消'
    case 'empty_response':
      return '空输出'
    case 'validation_error':
      return '校验错误'
    case 'server_restart':
      return '服务重启中断'
    case 'internal_error':
      return '内部错误'
    case 'unknown':
      return '未知'
  }
}

const STATE_BADGE_CLASS: Record<AgentRunLifecycleState, string> = {
  queued: 'bg-muted text-muted-foreground',
  running: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  waiting_approval: 'bg-amber-500/12 text-amber-700 dark:text-amber-400',
  waiting_input: 'bg-amber-500/12 text-amber-700 dark:text-amber-400',
  completed: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  failed: 'bg-destructive/10 text-destructive',
  cancelled: 'bg-muted text-muted-foreground',
}

const STATE_DOT_CLASS: Record<AgentRunLifecycleState, string> = {
  queued: 'bg-muted-foreground/50',
  running: 'bg-sky-500 animate-pulse',
  waiting_approval: 'bg-amber-500 animate-pulse',
  waiting_input: 'bg-amber-500 animate-pulse',
  completed: 'bg-emerald-500',
  failed: 'bg-destructive',
  cancelled: 'bg-muted-foreground/60',
}

export interface RunsPanelProps {
  projectId: string
  tasks: Task[]
}

/** 项目页 Runs 面板。 */
export function RunsPanel({ projectId, tasks }: RunsPanelProps) {
  const { t, tText, locale } = useT()
  const navigate = useNavigate()
  const search = useSearch({ from: '/projects/$projectId' })
  /** 深链指定的运行 id（`?tab=runs&run=<runId>`）；未指定为 null。 */
  const focusRunId = typeof search.run === 'string' && search.run.length > 0 ? search.run : null

  const [lifecycleFilter, setLifecycleFilter] = useState<LifecycleFilter>('active')
  const [failureFilter, setFailureFilter] = useState<'all' | AgentRunFailureCategory>('all')
  const [timeRange, setTimeRange] = useState<'all' | '24h' | '7d' | '30d'>('all')
  const [offset, setOffset] = useState(0)
  const [refreshTick, setRefreshTick] = useState(0)
  const [list, setList] = useState<AgentRunListData | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AgentRunRecord | null>(null)
  const [trace, setTrace] = useState<AgentRunTrace | null>(null)
  const [decisions, setDecisions] = useState<KeyDecisionEvidence[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const taskTitles = useMemo(() => new Map(tasks.map((task) => [task.id, task.title])), [tasks])

  const filter = useMemo<AgentRunFilterInput>(() => {
    const from =
      timeRange === 'all'
        ? null
        : new Date(
            Date.now() -
              (timeRange === '24h' ? 1 : timeRange === '7d' ? 7 : 30) * 24 * 60 * 60 * 1000,
          ).toISOString()
    if (lifecycleFilter === 'active') {
      return {
        projectId,
        activeOnly: true,
        failureCategory: failureFilter === 'all' ? null : failureFilter,
        from,
      }
    }
    if (lifecycleFilter === 'all') {
      return {
        projectId,
        failureCategory: failureFilter === 'all' ? null : failureFilter,
        from,
      }
    }
    return {
      projectId,
      lifecycleState: lifecycleFilter,
      failureCategory: failureFilter === 'all' ? null : failureFilter,
      from,
    }
  }, [projectId, lifecycleFilter, failureFilter, timeRange])

  const refresh = useCallback((): void => {
    setRefreshTick((value) => value + 1)
  }, [])

  // 深链聚焦：`?run=<runId>` 变化时切到「全部」筛选并选中该运行；
  // 即使该运行不在当前页列表内，右侧详情也会按 id 单独加载。
  useEffect(() => {
    if (focusRunId === null) return
    setLifecycleFilter('all')
    setOffset(0)
    setSelectedRunId(focusRunId)
  }, [focusRunId])

  useEffect(() => {
    setOffset(0)
  }, [lifecycleFilter, failureFilter, timeRange])

  useEffect(() => {
    let cancelled = false
    setListLoading(true)
    void fetchAgentRunList(filter, PAGE_SIZE, offset)
      .then((data) => {
        if (cancelled) return
        setList(data)
        setListError(null)
        setSelectedRunId((current) => {
          if (
            current !== null &&
            (current === focusRunId || data.records.some((record) => record.runId === current))
          ) {
            return current
          }
          return focusRunId ?? data.records[0]?.runId ?? null
        })
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setListError(errorText(cause, t('读取运行列表失败')))
      })
      .finally(() => {
        if (!cancelled) setListLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [filter, offset, refreshTick, t, focusRunId])

  // 有活动运行或当前详情非终态时 5 秒轮询刷新（单页内轻量刷新；用户也可手动刷新）。
  const hasActive = useMemo(() => {
    const listActive = list?.records.some((record) => !isTerminal(record.lifecycleState)) ?? false
    const detailActive = detail !== null && !isTerminal(detail.lifecycleState)
    return listActive || detailActive
  }, [list, detail])

  useEffect(() => {
    if (!hasActive) return
    const timer = window.setInterval(refresh, 5000)
    return () => window.clearInterval(timer)
  }, [hasActive, refresh])

  useEffect(() => {
    if (selectedRunId === null) {
      setDetail(null)
      setTrace(null)
      setDecisions([])
      return
    }
    let cancelled = false
    setDetailLoading(true)
    setActionError(null)
    void Promise.all([
      fetchAgentRun(selectedRunId),
      fetchAgentRunTrace(selectedRunId, TRACE_LIMIT),
      fetchRunDecisionEvidence(selectedRunId).catch(() => [] as KeyDecisionEvidence[]),
    ])
      .then(([run, traceData, decisionData]) => {
        if (cancelled) return
        setDetail(run)
        setTrace(traceData)
        setDecisions(decisionData)
        setDetailError(null)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setDetailError(errorText(cause, t('读取运行详情失败')))
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedRunId, refreshTick, t])

  const openTask = (record: AgentRunRecord): void => {
    if (record.taskId.startsWith('project:')) {
      void navigate({
        to: '/projects/$projectId',
        params: { projectId },
        search: { tab: 'chat' },
      })
      return
    }
    void navigate({
      to: '/projects/$projectId',
      params: { projectId },
      search: { task: record.taskId, tab: 'board' },
    })
  }

  const handleCancel = async (runId: string): Promise<void> => {
    if (actionBusy) return
    setActionBusy(true)
    setActionError(null)
    try {
      await cancelAgentRun(runId)
      refresh()
    } catch (cause) {
      setActionError(errorText(cause, t('取消运行失败')))
    } finally {
      setActionBusy(false)
    }
  }

  const handleRetry = async (runId: string): Promise<void> => {
    if (actionBusy) return
    setActionBusy(true)
    setActionError(null)
    try {
      const result = await retryAgentRun(runId)
      setSelectedRunId(result.runId)
      refresh()
    } catch (cause) {
      setActionError(errorText(cause, t('重试运行失败')))
    } finally {
      setActionBusy(false)
    }
  }

  const total = list?.total ?? 0
  const page = Math.floor(offset / PAGE_SIZE) + 1
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* 左侧列表 */}
      <aside className="flex w-[360px] shrink-0 flex-col border-r border-border/60">
        <div className="flex flex-col gap-2 border-b border-border/60 px-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold">{t('Agent 运行')}</h2>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[10.5px]"
              onClick={refresh}
              disabled={listLoading}
            >
              <RefreshCw className={cn('size-3', listLoading && 'animate-spin')} />
              {t('刷新')}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1">
            {LIFECYCLE_FILTERS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setLifecycleFilter(option.id)}
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10.5px] transition-colors',
                  lifecycleFilter === option.id
                    ? 'bg-primary/12 font-medium text-primary'
                    : 'border border-border/70 text-muted-foreground hover:bg-accent',
                )}
              >
                {t(option.label)}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <select
              value={failureFilter}
              onChange={(event) =>
                setFailureFilter(event.target.value as 'all' | AgentRunFailureCategory)
              }
              className="h-7 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-[11px] text-foreground"
            >
              {FAILURE_FILTERS.map((option) => (
                <option key={option.id} value={option.id}>
                  {t(option.label)}
                </option>
              ))}
            </select>
            <select
              value={timeRange}
              onChange={(event) =>
                setTimeRange(event.target.value as 'all' | '24h' | '7d' | '30d')
              }
              className="h-7 rounded-lg border border-border bg-card px-2 text-[11px] text-foreground"
            >
              {TIME_RANGES.map((option) => (
                <option key={option.id} value={option.id}>
                  {t(option.label)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {listError !== null && (
            <p className="mb-2 rounded-lg border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-[11px] text-destructive">
              {listError}
            </p>
          )}
          {listLoading && list === null ? (
            <p className="px-2 py-4 text-[11.5px] text-muted-foreground">{t('正在读取运行列表…')}</p>
          ) : list === null || list.records.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-[11.5px] text-muted-foreground">
              {t('当前筛选下没有 Agent 运行记录。')}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {list.records.map((record) => {
                const active = record.runId === selectedRunId
                const taskTitle = record.taskId.startsWith('project:')
                  ? t('项目对话')
                  : (taskTitles.get(record.taskId) ?? `${t('任务')} ${record.taskId.slice(0, 8)}`)
                return (
                  <button
                    key={record.runId}
                    type="button"
                    onClick={() => setSelectedRunId(record.runId)}
                    className={cn(
                      'flex w-full flex-col gap-1 rounded-xl border px-2.5 py-2 text-left transition-colors',
                      active
                        ? 'border-primary/45 bg-primary/6'
                        : 'border-border/70 bg-card/70 hover:bg-accent/50',
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          STATE_DOT_CLASS[record.lifecycleState],
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium">
                        {taskTitle}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium',
                          STATE_BADGE_CLASS[record.lifecycleState],
                        )}
                      >
                        {tText(lifecycleLabelKey(record.lifecycleState))}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                      <span className="font-mono">{record.role}</span>
                      <span>·</span>
                      <span className="min-w-0 flex-1 truncate font-mono">{record.model}</span>
                      <span className="shrink-0 tabular-nums">
                        {formatDuration(record.durationMs)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[9.5px] text-muted-foreground/80">
                      <span className="tabular-nums">{formatTime(record.startedAt, locale)}</span>
                      {record.failureCategory !== null && (
                        <span className="ml-auto rounded bg-destructive/8 px-1 text-destructive">
                          {tText(failureLabelKey(record.failureCategory))}
                        </span>
                      )}
                    </div>
                    {record.errorSummary !== null && (
                      <p className="truncate text-[10px] text-destructive/85" title={record.errorSummary}>
                        {record.errorSummary}
                      </p>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border/60 px-3 py-2 text-[10px] text-muted-foreground">
          <span>{t('共 {{n}} 条', { n: total })}</span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[10px]"
              disabled={offset === 0 || listLoading}
              onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
            >
              {t('上一页')}
            </Button>
            <span className="tabular-nums">
              {page}/{totalPages}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[10px]"
              disabled={offset + PAGE_SIZE >= total || listLoading}
              onClick={() => setOffset((value) => value + PAGE_SIZE)}
            >
              {t('下一页')}
            </Button>
          </div>
        </div>
      </aside>

      {/* 右侧详情 */}
      <section className="min-w-0 flex-1 overflow-y-auto px-5 py-4">
        {selectedRunId === null ? (
          <div className="flex h-full items-center justify-center text-[12px] text-muted-foreground">
            {t('选择左侧一条运行查看生命周期、失败诊断与 Trace。')}
          </div>
        ) : detailLoading && detail === null ? (
          <p className="text-[12px] text-muted-foreground">{t('正在读取运行详情…')}</p>
        ) : detailError !== null ? (
          <p className="rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
            {detailError}
          </p>
        ) : detail === null ? (
          <p className="text-[12px] text-muted-foreground">{t('运行不存在或无权访问。')}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-semibold">
                    {detail.role} · {detail.actorName}
                  </h2>
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10px] font-medium',
                      STATE_BADGE_CLASS[detail.lifecycleState],
                    )}
                  >
                    {tText(lifecycleLabelKey(detail.lifecycleState))}
                  </span>
                  {detail.orphanedAt !== null && (
                    <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] text-destructive">
                      {t('服务重启孤儿运行')}
                    </span>
                  )}
                </div>
                <p className="mt-1 font-mono text-[10.5px] text-muted-foreground">
                  run {detail.runId}
                </p>
                <p className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">
                  {detail.model}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {!isTerminal(detail.lifecycleState) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-[11px]"
                    disabled={actionBusy}
                    onClick={() => void handleCancel(detail.runId)}
                  >
                    <Ban className="size-3" />
                    {t('取消运行')}
                  </Button>
                )}
                {detail.retryable && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-[11px]"
                    disabled={actionBusy}
                    onClick={() => void handleRetry(detail.runId)}
                  >
                    {actionBusy ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <RotateCcw className="size-3" />
                    )}
                    {t('重试')}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => openTask(detail)}
                >
                  <ExternalLink className="size-3" />
                  {detail.taskId.startsWith('project:') ? t('打开项目对话') : t('打开任务')}
                </Button>
              </div>
            </header>

            {actionError !== null && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-[11.5px] text-destructive">
                {actionError}
              </p>
            )}

            {detail.failureCategory !== null && (
              <div className="flex items-start gap-2 rounded-xl border border-destructive/35 bg-destructive/5 px-3 py-2.5 text-[11.5px]">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                <div className="min-w-0">
                  <p className="font-medium text-destructive">
                    {t('失败分类')}：{tText(failureLabelKey(detail.failureCategory))}
                  </p>
                  {detail.errorSummary !== null && (
                    <p className="mt-0.5 break-words text-destructive/85">
                      {detail.errorSummary}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Metric
                label={t('开始时间')}
                value={formatTime(detail.startedAt, locale)}
              />
              <Metric
                label={t('耗时 / 结束')}
                value={`${formatDuration(detail.durationMs)} · ${formatTime(detail.endedAt, locale)}`}
              />
              <Metric
                label={t('Token（输入/输出）')}
                value={`${formatTokens(detail.inputTokens)} / ${formatTokens(detail.outputTokens)}`}
              />
              <Metric
                label={t('总 Token')}
                value={formatTokens(detail.totalTokens)}
              />
            </div>

            {(detail.previousRunId !== null || detail.retriedBy.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-card px-3 py-2 text-[11px]">
                <span className="text-muted-foreground">{t('重试关系')}：</span>
                {detail.previousRunId !== null && (
                  <button
                    type="button"
                    onClick={() => setSelectedRunId(detail.previousRunId)}
                    className="rounded-md border border-border/80 px-2 py-0.5 font-mono text-[10px] text-primary hover:bg-accent"
                  >
                    ← {t('原运行')} {detail.previousRunId.slice(0, 8)}
                  </button>
                )}
                {detail.retriedBy.map((runId) => (
                  <button
                    key={runId}
                    type="button"
                    onClick={() => setSelectedRunId(runId)}
                    className="rounded-md border border-border/80 px-2 py-0.5 font-mono text-[10px] text-primary hover:bg-accent"
                  >
                    {t('重试运行')} {runId.slice(0, 8)} →
                  </button>
                ))}
              </div>
            )}

            <section>
              <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold">
                <Clock3 className="size-3.5 text-muted-foreground" />
                {t('状态迁移时间线')}
              </h3>
              <ol className="flex flex-col gap-1.5 rounded-xl border border-border/70 bg-card p-3">
                {detail.transitions.map((transition, index) => (
                  <li
                    key={`${transition.at}:${index}`}
                    className="flex flex-wrap items-center gap-2 text-[11px]"
                  >
                    <span className="w-28 shrink-0 text-[10px] text-muted-foreground tabular-nums">
                      {formatTime(transition.at, locale)}
                    </span>
                    <span className="font-mono text-[10.5px]">
                      {transition.from ?? '∅'} → {transition.to}
                    </span>
                    <span className="rounded bg-muted/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {transition.reason}
                    </span>
                    {transition.detail !== null && (
                      <span className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground/80" title={transition.detail}>
                        {transition.detail}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </section>

            <section>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[12px] font-semibold">{tText('关键决策证据')}</h3>
                {decisions.length > 0 && (
                  <span className="text-[10px] text-muted-foreground">
                    {tText('共 {{total}} 条', { total: decisions.length })}
                  </span>
                )}
              </div>
              {decisions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-3 py-3 text-[11px] text-muted-foreground">
                  {tText('该运行尚未生成关键决策证据（旧运行或尚未完成提取）。')}
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {[...decisions]
                    .sort((a, b) => Number(b.surfaced) - Number(a.surfaced))
                    .map((decision) => (
                      <DecisionEvidenceCard key={decision.id} decision={decision} compact />
                    ))}
                </div>
              )}
            </section>

            <section>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[12px] font-semibold">{t('Trace / Span')}</h3>
                {trace !== null && (
                  <span className="text-[10px] text-muted-foreground">
                    {trace.truncated
                      ? t('已截断：显示前 {{shown}} / 共 {{total}} 个 span（上限 {{limit}}）', {
                          shown: trace.spans.length,
                          total: trace.totalSpans,
                          limit: trace.limit,
                        })
                      : t('共 {{total}} 个 span（上限 {{limit}}）', {
                          total: trace.totalSpans,
                          limit: trace.limit,
                        })}
                  </span>
                )}
              </div>
              {trace === null || trace.spans.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-3 py-3 text-[11px] text-muted-foreground">
                  {t('暂无 Trace span（运行尚未产生观测数据或已被清理）。')}
                </p>
              ) : (
                <div className="max-h-[40vh] overflow-auto rounded-xl border border-border/70">
                  <table className="w-full border-collapse text-[10.5px]">
                    <thead className="sticky top-0 bg-muted/60">
                      <tr className="border-b border-border/70 text-left text-muted-foreground">
                        <th className="px-2.5 py-1.5 font-medium">{t('类型')}</th>
                        <th className="px-2 py-1.5 font-medium">{t('名称')}</th>
                        <th className="px-2 py-1.5 font-medium">{t('模型 / 供应商')}</th>
                        <th className="px-2 py-1.5 text-right font-medium">{t('耗时')}</th>
                        <th className="px-2.5 py-1.5 font-medium">{t('开始')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trace.spans.map((span) => (
                        <tr
                          key={`${span.spanId}:${span.startedAt}`}
                          className="border-b border-border/45 last:border-b-0"
                        >
                          <td className="whitespace-nowrap px-2.5 py-1 font-mono text-[9.5px] text-muted-foreground">
                            {span.spanType || '—'}
                          </td>
                          <td className="max-w-[220px] truncate px-2 py-1" title={span.name}>
                            {span.name || '—'}
                          </td>
                          <td className="max-w-[180px] truncate px-2 py-1 font-mono text-[9.5px] text-muted-foreground">
                            {span.model ?? '—'}
                            {span.provider !== null ? ` · ${span.provider}` : ''}
                          </td>
                          <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums">
                            {formatDuration(span.durationMs)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-1 text-[9.5px] text-muted-foreground tabular-nums">
                            {formatTime(span.startedAt, locale)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </section>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 truncate text-[11.5px] font-medium tabular-nums" title={value}>
        {value}
      </p>
    </div>
  )
}
