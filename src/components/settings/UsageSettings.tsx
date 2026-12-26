/**
 * 用量与成本设置分区：展示模型调用账本的汇总、趋势、分维度统计与调用明细。
 *
 * 数据来自服务端用量账本（只含元数据，不含提示词/正文/密钥）；估算费用基于可选定价表，
 * 未配置定价表时只统计 token，费用显示为 — 并给出配置说明。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Download, RefreshCw } from 'lucide-react'
import {
  exportUsageCsv,
  fetchUsageCalls,
  fetchUsageMeta,
  fetchUsageOverview,
  type UsageBreakdownRow,
  type UsageCallPage,
  type UsageFilterInput,
  type UsageMeta,
  type UsageRecord,
  type UsageSeriesPoint,
  type UsageSummary,
} from '@/api/usage'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppDispatch } from '@/store/hooks'
import { uiActions } from '@/store/uiSlice'
import { SettingsSection } from './SettingsShared'

const PAGE_SIZE = 20
const MAX_BREAKDOWN_ROWS = 20

type BreakdownDimension = 'role' | 'model' | 'project' | 'task' | 'provider'
type StatusFilter = 'all' | 'success' | 'failed' | 'cancelled'
type RoleFilter = 'all' | 'plan' | 'coding' | 'test' | 'reviewer' | 'research'

const DAY_OPTIONS = [7, 30, 90] as const
const ROLE_OPTIONS: readonly RoleFilter[] = ['all', 'plan', 'coding', 'test', 'reviewer', 'research']
const DIMENSION_OPTIONS: ReadonlyArray<{
  id: BreakdownDimension
  label: '角色' | '模型' | '项目' | '任务' | '供应商'
}> = [
  { id: 'role', label: '角色' },
  { id: 'model', label: '模型' },
  { id: 'project', label: '项目' },
  { id: 'task', label: '任务' },
  { id: 'provider', label: '供应商' },
]

function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

function formatInteger(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(Math.max(0, Math.trunc(value || 0)))
}

function formatCost(usd: number | null, currency: string | null): string {
  if (usd === null) return '—'
  const unit = (currency ?? 'USD').toUpperCase()
  const digits = usd > 0 && usd < 0.01 ? 6 : 4
  return unit === 'USD' ? `$${usd.toFixed(digits)}` : `${usd.toFixed(digits)} ${unit}`
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${(ms / 60_000).toFixed(1)}m`
}

function formatTime(value: string, locale: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

const STATUS_CLASS: Record<UsageRecord['status'], string> = {
  success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  failed: 'bg-destructive/10 text-destructive',
  cancelled: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
}

function breakdownRowsFor(summary: UsageSummary, dimension: BreakdownDimension): UsageBreakdownRow[] {
  if (dimension === 'role') return summary.byRole
  if (dimension === 'model') return summary.byModel
  if (dimension === 'project') return summary.byProject
  if (dimension === 'task') return summary.byTask
  return summary.byProvider
}

/** 用量与成本设置视图。 */
export function UsageSettings() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()

  const [days, setDays] = useState<number>(30)
  const [status, setStatus] = useState<StatusFilter>('all')
  const [role, setRole] = useState<RoleFilter>('all')
  const [dimension, setDimension] = useState<BreakdownDimension>('role')
  const [offset, setOffset] = useState(0)
  const [refreshTick, setRefreshTick] = useState(0)

  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [points, setPoints] = useState<UsageSeriesPoint[]>([])
  const [meta, setMeta] = useState<UsageMeta | null>(null)
  const [callsPage, setCallsPage] = useState<UsageCallPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [callsLoading, setCallsLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [callsError, setCallsError] = useState<string | null>(null)

  const filter = useMemo<UsageFilterInput>(
    () => ({
      days,
      status: status === 'all' ? null : status,
      role: role === 'all' ? null : role,
    }),
    [days, status, role],
  )

  useEffect(() => {
    setOffset(0)
  }, [days, status, role])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void fetchUsageOverview(filter)
      .then((data) => {
        if (cancelled) return
        setSummary(data.summary)
        setPoints(data.points)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(errorText(cause, t('读取用量数据失败')))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [filter, refreshTick, t])

  useEffect(() => {
    let cancelled = false
    void fetchUsageMeta()
      .then((data) => {
        if (!cancelled) setMeta(data)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [refreshTick])

  useEffect(() => {
    let cancelled = false
    setCallsLoading(true)
    void fetchUsageCalls(filter, PAGE_SIZE, offset)
      .then((data) => {
        if (cancelled) return
        setCallsPage(data)
        setCallsError(null)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setCallsError(errorText(cause, t('读取调用明细失败')))
      })
      .finally(() => {
        if (!cancelled) setCallsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [filter, offset, refreshTick, t])

  const handleExport = useCallback(async (): Promise<void> => {
    setExporting(true)
    try {
      const csv = await exportUsageCsv(filter)
      const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `working-plane-usage-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    } catch (cause) {
      setError(errorText(cause, t('导出 CSV 失败')))
    } finally {
      setExporting(false)
    }
  }, [filter, t])

  const openRecord = useCallback(
    (record: UsageRecord): void => {
      if (record.projectId === null) return
      dispatch(uiActions.settingsClosed())
      void navigate({
        to: '/projects/$projectId',
        params: { projectId: record.projectId },
        search: record.taskId !== null ? { task: record.taskId } : { tab: 'chat' },
      })
    },
    [dispatch, navigate],
  )

  const totals = summary?.totals ?? null
  const rows = summary === null ? [] : breakdownRowsFor(summary, dimension)
  const visibleRows = rows.slice(0, MAX_BREAKDOWN_ROWS)
  const maxTokens = points.reduce((max, point) => Math.max(max, point.bucket.totalTokens), 1)
  const totalCalls = callsPage?.total ?? 0
  const pageIndex = Math.floor(offset / PAGE_SIZE) + 1
  const totalPages = Math.max(1, Math.ceil(totalCalls / PAGE_SIZE))
  const successRate =
    totals !== null && totals.calls > 0
      ? `${Math.round((totals.successCalls / totals.calls) * 100)}%`
      : '—'
  const avgDuration =
    totals !== null && totals.calls > 0 ? formatDuration(totals.durationMs / totals.calls) : '—'

  return (
    <div className="space-y-6">
      <SettingsSection
        title={t('模型用量与成本')}
        hint={t('统计服务端 Agent 的每次模型调用（仅元数据，不含提示词、正文与密钥）；费用为按可选定价表估算的参考值。')}
        scope="workspace"
        action={
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => setRefreshTick((value) => value + 1)}
              disabled={loading}
            >
              <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
              {t('刷新')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => void handleExport()}
              disabled={exporting || loading}
            >
              <Download className="size-3" />
              {exporting ? t('导出中…') : t('导出 CSV')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/80 bg-card p-2.5">
          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            {t('时间范围')}
            <select
              value={days}
              onChange={(event) => setDays(Number(event.target.value))}
              className="h-7 rounded-lg border border-border bg-card px-2 text-[11.5px] text-foreground"
            >
              {DAY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {t('最近 {{days}} 天', { days: option })}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            {t('状态')}
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value as StatusFilter)}
              className="h-7 rounded-lg border border-border bg-card px-2 text-[11.5px] text-foreground"
            >
              <option value="all">{t('全部')}</option>
              <option value="success">{t('成功')}</option>
              <option value="failed">{t('失败')}</option>
              <option value="cancelled">{t('取消')}</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            {t('角色')}
            <select
              value={role}
              onChange={(event) => setRole(event.target.value as RoleFilter)}
              className="h-7 rounded-lg border border-border bg-card px-2 text-[11.5px] text-foreground"
            >
              {ROLE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option === 'all' ? t('全部') : option}
                </option>
              ))}
            </select>
          </label>
          {meta !== null && (
            <span className="ml-auto text-[10px] text-muted-foreground/75">
              {t('定价表：{{version}} · 保留 {{days}} 天 / 最多 {{max}} 条', {
                version: meta.pricingVersion,
                days: meta.retentionDays,
                max: formatInteger(meta.maxRecords),
              })}
            </span>
          )}
        </div>

        {error !== null && (
          <p className="rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-[11.5px] text-destructive">
            {error}
          </p>
        )}

        {meta !== null && !meta.pricingConfigured && (
          <p className="rounded-xl border border-dashed border-border px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
            {t('未配置定价表，当前只统计 token 与调用次数，费用显示为 —。可在工作区数据目录放置 usage-pricing.json，或用环境变量 WORKING_PLANE_USAGE_PRICING_FILE 指定定价文件。')}
          </p>
        )}

        {summary !== null && meta?.pricingConfigured === true && totals !== null && totals.unpricedCalls > 0 && (
          <p className="rounded-xl border border-dashed border-border px-3 py-2 text-[11px] text-muted-foreground">
            {t('{{n}} 次调用未匹配到定价表（费用未估算）；请在 usage-pricing.json 的 models 中补充对应模型名。', {
              n: totals.unpricedCalls,
            })}
          </p>
        )}

        {loading && summary === null ? (
          <p className="text-[11.5px] text-muted-foreground">{t('正在读取用量数据…')}</p>
        ) : totals !== null ? (
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border/80 bg-card p-3">
              <p className="text-[10.5px] text-muted-foreground">{t('调用次数')}</p>
              <p className="mt-1 text-[19px] font-semibold tabular-nums">{formatInteger(totals.calls)}</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {t('成功 {{ok}} · 失败 {{fail}} · 取消 {{cancel}}', {
                  ok: formatInteger(totals.successCalls),
                  fail: formatInteger(totals.failedCalls),
                  cancel: formatInteger(totals.cancelledCalls),
                })}
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-card p-3">
              <p className="text-[10.5px] text-muted-foreground">{t('总 Token')}</p>
              <p className="mt-1 text-[19px] font-semibold tabular-nums">
                {formatInteger(totals.totalTokens)}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {t('输入 {{input}} / 输出 {{output}}', {
                  input: formatInteger(totals.inputTokens),
                  output: formatInteger(totals.outputTokens),
                })}
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-card p-3">
              <p className="text-[10.5px] text-muted-foreground">{t('估算费用')}</p>
              <p className="mt-1 text-[19px] font-semibold tabular-nums">
                {totals.pricedCalls > 0
                  ? formatCost(totals.estimatedCostUsd, meta?.currency ?? 'USD')
                  : '—'}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {t('已定价 {{priced}} · 未定价 {{unpriced}} · 无用量 {{noUsage}}', {
                  priced: formatInteger(totals.pricedCalls),
                  unpriced: formatInteger(totals.unpricedCalls),
                  noUsage: formatInteger(totals.noUsageCalls),
                })}
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-card p-3">
              <p className="text-[10.5px] text-muted-foreground">{t('成功率 / 平均耗时')}</p>
              <p className="mt-1 text-[19px] font-semibold tabular-nums">
                {successRate} <span className="text-[13px] font-medium text-muted-foreground">/ {avgDuration}</span>
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {t('缓存读取 {{cache}} · 推理 {{reasoning}}', {
                  cache: formatInteger(totals.cacheReadTokens),
                  reasoning: formatInteger(totals.reasoningTokens),
                })}
              </p>
            </div>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-border px-3 py-2.5 text-[11px] text-muted-foreground/80">
            {t('所选范围内还没有模型调用记录。')}
          </p>
        )}
      </SettingsSection>

      {points.length > 0 && (
        <SettingsSection
          title={t('每日趋势')}
          hint={t('按 UTC 日期汇总总 token；悬停柱子查看当日调用次数与估算费用。')}
          scope="workspace"
        >
          <div className="rounded-xl border border-border/80 bg-card p-3">
            <div
              role="img"
              aria-label={t('每日 token 用量柱状图')}
              className="flex h-24 items-end gap-px"
            >
              {points.map((point) => {
                const tokens = point.bucket.totalTokens
                const height = tokens === 0 ? 2 : Math.max(4, Math.round((tokens / maxTokens) * 100))
                return (
                  <div
                    key={point.date}
                    title={t('{{date}} · {{calls}} 次调用 · {{tokens}} tokens · 估算 {{cost}}', {
                      date: point.date,
                      calls: point.bucket.calls,
                      tokens: formatInteger(tokens),
                      cost:
                        point.bucket.pricedCalls > 0
                          ? formatCost(point.bucket.estimatedCostUsd, meta?.currency ?? 'USD')
                          : '—',
                    })}
                    className={cn(
                      'min-w-0 flex-1 rounded-t-sm transition-colors',
                      tokens === 0 ? 'bg-muted' : 'bg-primary/70 hover:bg-primary',
                    )}
                    style={{ height: `${height}%` }}
                  />
                )
              })}
            </div>
            <div className="mt-1.5 flex justify-between text-[10px] text-muted-foreground/70">
              <span>{points[0]?.date}</span>
              <span>{points[Math.floor(points.length / 2)]?.date}</span>
              <span>{points[points.length - 1]?.date}</span>
            </div>
          </div>
        </SettingsSection>
      )}

      {summary !== null && (
        <SettingsSection
          title={t('分维度统计')}
          hint={t('按角色、模型、项目、任务或供应商汇总。')}
          scope="workspace"
        >
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1">
              {DIMENSION_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setDimension(option.id)}
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-[10.5px] transition-colors',
                    dimension === option.id
                      ? 'bg-secondary font-medium text-secondary-foreground'
                      : 'border border-border/70 text-muted-foreground hover:bg-accent',
                  )}
                >
                  {t(option.label)}
                </button>
              ))}
            </div>
            {visibleRows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-3 py-2.5 text-[11px] text-muted-foreground/80">
                {t('当前筛选下没有分维度数据。')}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border/70">
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-border/70 bg-muted/30 text-left text-[10px] text-muted-foreground">
                      <th className="px-2.5 py-1.5 font-medium">{t('分组')}</th>
                      <th className="px-2 py-1.5 text-right font-medium">{t('次数')}</th>
                      <th className="px-2 py-1.5 text-right font-medium">{t('输入 / 输出')}</th>
                      <th className="px-2 py-1.5 text-right font-medium">{t('总 Token')}</th>
                      <th className="px-2.5 py-1.5 text-right font-medium">{t('估算费用')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr key={row.key} className="border-b border-border/50 last:border-b-0">
                        <td className="max-w-[230px] truncate px-2.5 py-1.5" title={row.label}>
                          {row.label}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums">
                          {formatInteger(row.bucket.calls)}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                          {formatInteger(row.bucket.inputTokens)} / {formatInteger(row.bucket.outputTokens)}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums">
                          {formatInteger(row.bucket.totalTokens)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right tabular-nums">
                          {row.bucket.pricedCalls > 0
                            ? formatCost(row.bucket.estimatedCostUsd, meta?.currency ?? 'USD')
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > MAX_BREAKDOWN_ROWS && (
              <p className="text-[10.5px] text-muted-foreground/75">
                {t('仅显示前 {{shown}} 项（共 {{total}} 项），可缩小时间范围或导出 CSV 查看全部。', {
                  shown: MAX_BREAKDOWN_ROWS,
                  total: rows.length,
                })}
              </p>
            )}
          </div>
        </SettingsSection>
      )}

      <SettingsSection
        title={t('调用明细')}
        hint={t('按时间倒序分页显示每次模型调用；可打开对应任务或项目对话。')}
        scope="workspace"
        action={
          <span className="text-[10.5px] text-muted-foreground tabular-nums">
            {t('共 {{n}} 条', { n: formatInteger(totalCalls) })}
          </span>
        }
      >
        {callsError !== null && (
          <p className="rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-[11.5px] text-destructive">
            {callsError}
          </p>
        )}
        {callsLoading && callsPage === null ? (
          <p className="text-[11.5px] text-muted-foreground">{t('正在读取调用明细…')}</p>
        ) : callsPage === null || callsPage.records.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-2.5 text-[11px] text-muted-foreground/80">
            {t('所选范围内没有调用明细。')}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="overflow-x-auto rounded-xl border border-border/70">
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-border/70 bg-muted/30 text-left text-[10px] text-muted-foreground">
                    <th className="px-2.5 py-1.5 font-medium">{t('时间')}</th>
                    <th className="px-2 py-1.5 font-medium">{t('角色 / 模型')}</th>
                    <th className="px-2 py-1.5 font-medium">{t('状态')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('Token（输入/输出）')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('耗时')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('估算费用')}</th>
                    <th className="px-2.5 py-1.5 text-right font-medium">{t('操作')}</th>
                  </tr>
                </thead>
                <tbody>
                  {callsPage.records.map((record) => (
                    <tr key={record.id} className="border-b border-border/50 align-top last:border-b-0">
                      <td className="whitespace-nowrap px-2.5 py-1.5">
                        <p>{formatTime(record.startedAt, locale)}</p>
                        <p className="font-mono text-[9.5px] text-muted-foreground/70" title={record.runId}>
                          {record.runId.slice(0, 8)}
                        </p>
                      </td>
                      <td className="max-w-[240px] px-2 py-1.5">
                        <p className="truncate" title={`${record.actorName} · ${record.role}`}>
                          {record.role} · {record.actorName}
                        </p>
                        <p className="truncate text-[10px] text-muted-foreground" title={record.model}>
                          {record.model}
                        </p>
                      </td>
                      <td className="px-2 py-1.5">
                        <span
                          className={cn(
                            'inline-flex rounded-full px-1.5 py-0.5 text-[9.5px] font-medium',
                            STATUS_CLASS[record.status],
                          )}
                        >
                          {record.status === 'success'
                            ? t('成功')
                            : record.status === 'failed'
                              ? t('失败')
                              : t('取消')}
                        </span>
                        {record.errorSummary !== null && (
                          <p
                            className="mt-0.5 max-w-[160px] truncate text-[9.5px] text-muted-foreground"
                            title={record.errorSummary}
                          >
                            {record.errorSummary}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">
                        {record.inputTokens === null && record.outputTokens === null
                          ? '—'
                          : `${record.inputTokens === null ? '—' : formatInteger(record.inputTokens)} / ${
                              record.outputTokens === null ? '—' : formatInteger(record.outputTokens)
                            }`}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">
                        {formatDuration(record.durationMs)}
                      </td>
                      <td
                        className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums"
                        title={
                          record.pricingStatus === 'unpriced'
                            ? t('未匹配定价表')
                            : record.pricingStatus === 'no_usage'
                              ? t('无 token 用量')
                              : undefined
                        }
                      >
                        {record.pricingStatus === 'priced'
                          ? formatCost(record.estimatedCostUsd, record.currency)
                          : '—'}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-1.5 text-right">
                        {record.projectId !== null ? (
                          <button
                            type="button"
                            onClick={() => openRecord(record)}
                            className="text-[10.5px] text-primary hover:underline"
                          >
                            {record.taskId !== null ? t('打开任务') : t('打开项目')}
                          </button>
                        ) : (
                          <span className="font-mono text-[9.5px] text-muted-foreground/65" title={record.runId}>
                            run
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
              <span>
                {t('第 {{page}} / {{pages}} 页', { page: pageIndex, pages: totalPages })}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[10.5px]"
                  onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
                  disabled={callsLoading || offset === 0}
                >
                  {t('上一页')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[10.5px]"
                  onClick={() =>
                    setOffset((value) =>
                      value + PAGE_SIZE < totalCalls ? value + PAGE_SIZE : value,
                    )
                  }
                  disabled={callsLoading || offset + PAGE_SIZE >= totalCalls}
                >
                  {t('下一页')}
                </Button>
              </div>
            </div>
          </div>
        )}
      </SettingsSection>
    </div>
  )
}
