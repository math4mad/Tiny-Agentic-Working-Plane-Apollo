/**
 * RAG 知识检索（LightRAG）项目页签：
 * - 展示 LightRAG 连接状态与工作区共享知识索引构成（文档 / Research / Stage / Memo / Task / Proposal）；
 * - 支持增量同步（force 重建）与状态自动轮询；
 * - 语义检索（mix/local/global/hybrid/naive）返回答案 + 带 workingplane:// 引用溯源的结果卡片；
 * - 服务不可用时自动回退本地关键词检索并在界面标明。
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react'
import { fetchRagStatus, searchKnowledge, syncRagIndex } from '@/api/rag'
import { MarkdownView } from '@/components/MarkdownView'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import {
  RAG_QUERY_MODES,
  RAG_SOURCE_LABELS,
  type RagCitation,
  type RagQueryMode,
  type RagSearchResult,
  type RagStatus,
} from '@/domain/rag'
import { toWebPath } from '@/domain/workingPlaneUri'
import { cn } from '@/lib/utils'

const PAGE_SIZE = 500

function fmtTime(iso: string | null): string {
  if (iso === null || iso.length === 0) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString()
}

function statusTone(status: string): string {
  if (status === 'indexed') return 'bg-emerald-500/10 text-emerald-600'
  if (status === 'failed') return 'bg-destructive/10 text-destructive'
  if (status === 'processing') return 'bg-sky-500/10 text-sky-600'
  return 'bg-amber-500/10 text-amber-600'
}

export function RagPanel({ projectId }: { projectId: string }) {
  const { t, tText } = useT()
  const [status, setStatus] = useState<RagStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<RagQueryMode>('mix')
  const [searching, setSearching] = useState(false)
  const [result, setResult] = useState<RagSearchResult | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [showEntries, setShowEntries] = useState(false)
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const loadStatus = useCallback(async (options: { silent?: boolean } = {}) => {
    if (!options.silent) setLoading(true)
    try {
      const next = await fetchRagStatus()
      setStatus(next)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('读取 RAG 状态失败'))
    } finally {
      if (!options.silent) setLoading(false)
    }
  }, [tText])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  // 有待处理条目时轮询刷新索引状态（LightRAG 文档处理为异步）。
  useEffect(() => {
    if (status === null || status.pending <= 0) return
    pollTimer.current = setTimeout(() => {
      void loadStatus({ silent: true })
    }, 4000)
    return () => {
      if (pollTimer.current !== null) clearTimeout(pollTimer.current)
    }
  }, [status, loadStatus])

  const runSync = async (force: boolean): Promise<void> => {
    setSyncing(true)
    setError(null)
    try {
      await syncRagIndex(force)
      await loadStatus({ silent: true })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('同步失败'))
    } finally {
      setSyncing(false)
    }
  }

  const runSearch = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const trimmed = query.trim()
    if (trimmed.length === 0) return
    setSearching(true)
    setSearchError(null)
    try {
      const next = await searchKnowledge(trimmed, { mode, limit: 8 })
      setResult(next)
    } catch (cause) {
      setSearchError(cause instanceof Error ? cause.message : tText('检索失败'))
    } finally {
      setSearching(false)
    }
  }

  const citationHref = (citation: RagCitation): string | null =>
    toWebPath(citation.uri, { projectId: citation.projectId ?? projectId })

  return (
    <section className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-4 overflow-y-auto px-7 py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold">{tText('知识检索（RAG）')}</h2>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            {tText('在工作区共享知识（文档 / Research / Stage / Memo / Task / Proposal）中语义检索，结果带引用溯源；private 任务与私有文档不进入共享索引。')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="outline" onClick={() => void loadStatus()} disabled={loading}>
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            {t('刷新')}
          </Button>
          <Button
            size="xs"
            onClick={() => void runSync(false)}
            disabled={syncing || status === null || !status.enabled || !status.available}
          >
            {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5" />}
            {tText('同步索引')}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => void runSync(true)}
            disabled={syncing || status === null || !status.enabled || !status.available}
          >
            {tText('重建索引')}
          </Button>
        </div>
      </div>

      {error !== null && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
          {error}
        </p>
      )}

      {status !== null && (
        <div className="rounded-xl border border-border/70 bg-card p-4">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                status.enabled && status.available
                  ? 'bg-emerald-500/10 text-emerald-600'
                  : status.enabled
                    ? 'bg-amber-500/10 text-amber-600'
                    : 'bg-muted text-muted-foreground',
              )}
            >
              {status.enabled && status.available ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <AlertTriangle className="h-3 w-3" />
              )}
              {!status.enabled
                ? tText('RAG 未启用')
                : status.available
                  ? tText('LightRAG 已连接')
                  : tText('LightRAG 不可用')}
            </span>
            <span className="text-muted-foreground">
              {tText('LightRAG 地址')}：{status.baseUrl ?? '—'}
            </span>
            <span className="text-muted-foreground">
              {tText('最近同步')}：{fmtTime(status.lastSyncAt)}
            </span>
          </div>
          {status.reason !== null && (
            <p className="mt-2 text-[11.5px] text-muted-foreground">
              {tText('状态说明')}：{status.reason}
            </p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: tText('知识源'), value: status.total },
              { label: tText('已索引'), value: status.indexed },
              { label: tText('处理中'), value: status.pending },
              { label: tText('失败'), value: status.failed },
            ].map((item) => (
              <div key={item.label} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2">
                <div className="text-[10.5px] text-muted-foreground">{item.label}</div>
                <div className="text-[16px] font-semibold">{item.value}</div>
              </div>
            ))}
          </div>
          {status.pending > 0 && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              {tText('LightRAG 正在后台处理文档（实体抽取 / 向量化），页面会自动刷新索引状态。')}
            </p>
          )}
          {status.entries.length > 0 && (
            <div className="mt-3">
              <button
                type="button"
                className="text-[11.5px] text-muted-foreground underline-offset-2 hover:underline"
                onClick={() => setShowEntries((value) => !value)}
              >
                {showEntries ? tText('收起索引来源') : tText('查看索引来源')}（{status.entries.length}）
              </button>
              {showEntries && (
                <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto pr-1">
                  {status.entries.slice(0, PAGE_SIZE).map((entry) => (
                    <li
                      key={entry.sourceUri}
                      className="flex items-start gap-2 rounded-md border border-border/50 px-2 py-1 text-[11.5px]"
                    >
                      <span
                        className={cn(
                          'mt-0.5 shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                          statusTone(entry.status),
                        )}
                      >
                        {entry.status}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{entry.title}</span>{' '}
                        <span className="text-muted-foreground">
                          · {tText(RAG_SOURCE_LABELS[entry.kind] ?? entry.kind)}
                        </span>
                        {entry.error !== null && (
                          <span className="mt-0.5 block truncate text-destructive">{entry.error}</span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      <form onSubmit={(event) => void runSearch(event)} className="rounded-xl border border-border/70 bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tText('输入问题或关键词，例如：RAG 选型结论是什么？')}
              className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-3 text-[12.5px] outline-none focus:border-primary/60"
            />
          </div>
          <select
            value={mode}
            onChange={(event) => setMode(event.target.value as RagQueryMode)}
            className="h-8 rounded-md border border-border bg-background px-2 text-[12px]"
            aria-label={tText('检索模式')}
          >
            {RAG_QUERY_MODES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <Button type="submit" size="xs" disabled={searching || query.trim().length === 0}>
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            {tText('检索')}
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          {tText('默认 mix 模式（知识图谱 + 向量）；LightRAG 不可用时自动回退本地关键词检索，结果会标注来源方式。')}
        </p>
      </form>

      {searchError !== null && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
          {searchError}
        </p>
      )}

      {result !== null && (
        <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card p-4">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span
              className={cn(
                'rounded-full px-2 py-0.5 font-medium',
                result.usedLightRag
                  ? 'bg-primary/10 text-primary'
                  : 'bg-amber-500/10 text-amber-600',
              )}
            >
              {result.usedLightRag ? `LightRAG · ${result.mode}` : tText('本地关键词回退')}
            </span>
            {result.responseTimeMs !== null && (
              <span>{tText('耗时')} {result.responseTimeMs} ms</span>
            )}
            <span>
              {tText('{{n}} 条引用', { n: result.citations.length })}
            </span>
          </div>
          {result.fallbackReason !== null && (
            <p className="rounded-md border border-amber-500/25 bg-amber-500/5 px-2.5 py-1.5 text-[11.5px] text-amber-700 dark:text-amber-400">
              {result.fallbackReason}
            </p>
          )}
          <MarkdownView markdown={result.answer} />
          {result.citations.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-[12.5px] font-semibold">{tText('引用与溯源')}</h3>
              {result.citations.map((citation) => {
                const href = citationHref(citation)
                return (
                  <div
                    key={`${citation.referenceId}-${citation.uri}`}
                    className="rounded-lg border border-border/60 bg-background/60 px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        [{citation.referenceId}]
                      </span>
                      <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                        {tText(RAG_SOURCE_LABELS[citation.kind] ?? citation.kind)}
                      </span>
                      {href !== null ? (
                        <a
                          href={href}
                          className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline"
                        >
                          <span className="truncate">{citation.title}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="font-medium">{citation.title}</span>
                      )}
                    </div>
                    {citation.snippet !== null && citation.snippet.length > 0 && (
                      <p className="mt-1 line-clamp-3 text-[11.5px] leading-4 text-muted-foreground">
                        {citation.snippet}
                      </p>
                    )}
                    <p className="mt-1 break-all font-mono text-[10.5px] text-muted-foreground/80">
                      {citation.uri}
                    </p>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
