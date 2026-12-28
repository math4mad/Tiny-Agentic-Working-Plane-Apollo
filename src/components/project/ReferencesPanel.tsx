/**
 * References 页签：外部网页 / 书籍 / 工具链接索引。
 *
 * 每条记录按 `[内容](地址)` 的思路保存核心内容与链接，附带分类、标签、
 * 阅读状态与备注；支持新建、编辑、搜索、分类筛选、排序与删除。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BookMarked,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { Textarea } from '@/components/ui/textarea'
import {
  clipReference,
  createReference,
  deleteReference,
  fetchReferenceEntries,
  updateReference,
} from '@/api/references'
import {
  REFERENCE_CATEGORY_OPTIONS,
  REFERENCE_STATUS_OPTIONS,
  formatTagInput,
  isHttpUrl,
  parseTagInput,
} from '@/domain/references'
import { useT } from '@/i18n'
import { copyToClipboard } from '@/lib/taskLink'
import { contentUrlFor, copyContentContext } from '@/lib/contentLink'
import type {
  ReferenceCategory,
  ReferenceEntry,
  ReferenceStatus,
} from '@/shared/referencesApi'
import { cn } from '@/lib/utils'
import { Hint, PanelShell, PanelToolbar, SortToggle, stamp } from './ProjectPanels'

const CATEGORY_ICONS: Record<ReferenceCategory, LucideIcon> = {
  article: FileText,
  book: BookOpen,
  tool: Wrench,
  case: Layers,
  other: Globe,
}

function categoryMeta(value: ReferenceCategory): (typeof REFERENCE_CATEGORY_OPTIONS)[number] {
  return REFERENCE_CATEGORY_OPTIONS.find((option) => option.value === value) ?? REFERENCE_CATEGORY_OPTIONS[0]
}

function statusMeta(value: ReferenceStatus): (typeof REFERENCE_STATUS_OPTIONS)[number] {
  return REFERENCE_STATUS_OPTIONS.find((option) => option.value === value) ?? REFERENCE_STATUS_OPTIONS[0]
}

/** References 页签属性。 */
export interface ReferencesPanelProps {
  projectId: string
}

/** 新建 / 编辑参考资料弹层。 */
function ReferenceDialog({
  projectId,
  entry,
  onClose,
  onSaved,
}: {
  projectId: string
  entry: ReferenceEntry | null
  onClose: () => void
  onSaved: (entry: ReferenceEntry, created: boolean) => void
}) {
  const { t, tText } = useT()
  const [content, setContent] = useState(entry?.content ?? '')
  const [url, setUrl] = useState(entry?.url ?? '')
  const [category, setCategory] = useState<ReferenceCategory>(entry?.category ?? 'article')
  const [status, setStatus] = useState<ReferenceStatus>(entry?.status ?? 'unread')
  const [tagsText, setTagsText] = useState(formatTagInput(entry?.tags ?? []))
  const [note, setNote] = useState(entry?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const save = async (): Promise<void> => {
    const nextContent = content.trim()
    const nextUrl = url.trim()
    if (nextContent.length === 0) {
      setError(t('请填写参考资料内容'))
      return
    }
    if (nextUrl.length === 0) {
      setError(t('请填写链接地址'))
      return
    }
    if (!isHttpUrl(nextUrl)) {
      setError(t('链接地址需以 http:// 或 https:// 开头'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const payload = {
        content: nextContent,
        url: nextUrl,
        category,
        tags: parseTagInput(tagsText),
        note: note.trim(),
        status,
      }
      const saved =
        entry === null
          ? await createReference({ projectId, ...payload })
          : await updateReference({ id: entry.id, ...payload })
      onSaved(saved, entry === null)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('保存失败'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={entry === null ? t('添加参考资料') : t('编辑参考资料')}
      subtitle={t('记录对项目有用的网页、书籍或工具链接')}
      widthClass="max-w-lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('取消')}
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={saving}>
            {saving ? t('保存中…') : t('保存')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('内容（一句话概括核心价值）')}
          <Input
            autoFocus
            value={content}
            onChange={(event) => {
              setContent(event.target.value)
              setError(null)
            }}
            placeholder={t('例如：GraphQL 多部分上传方案')}
            className="h-8 text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('链接地址')}
          <Input
            value={url}
            onChange={(event) => {
              setUrl(event.target.value)
              setError(null)
            }}
            placeholder="https://example.com"
            className="h-8 font-mono text-[12px]"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('分类')}
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value as ReferenceCategory)}
              className="h-8 rounded-lg border border-border/70 bg-background/60 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              {REFERENCE_CATEGORY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {tText(option.label)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('状态')}
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value as ReferenceStatus)}
              className="h-8 rounded-lg border border-border/70 bg-background/60 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              {REFERENCE_STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {tText(option.label)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('标签（空格或逗号分隔）')}
          <Input
            value={tagsText}
            onChange={(event) => setTagsText(event.target.value)}
            placeholder={t('例如：架构 Agent 前端')}
            className="h-8 text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('备注 / 用途')}
          <Textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t('为什么收藏它、重点看哪些章节，可选')}
            className="min-h-20 text-[12px]"
          />
        </label>
        {error !== null && <p className="text-[11px] text-destructive">{error}</p>}
      </div>
    </Modal>
  )
}

/** References：项目外部参考资料链接列表。 */
export function ReferencesPanel({ projectId }: ReferencesPanelProps) {
  const { t, tText } = useT()
  const [entries, setEntries] = useState<ReferenceEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<'all' | ReferenceCategory>('all')
  const [descending, setDescending] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ReferenceEntry | null>(null)
  const [confirm, setConfirm] = useState<ReferenceEntry | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copiedContextId, setCopiedContextId] = useState<string | null>(null)
  const [clippingId, setClippingId] = useState<string | null>(null)

  const load = useCallback((): void => {
    setLoading(true)
    setError(null)
    void fetchReferenceEntries(projectId)
      .then(setEntries)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : t('读取参考资料失败'))
      })
      .finally(() => setLoading(false))
  }, [projectId, t])

  useEffect(() => {
    load()
  }, [load])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const result = entries.filter((entry) => {
      if (category !== 'all' && entry.category !== category) return false
      if (keyword.length === 0) return true
      return (
        entry.content.toLowerCase().includes(keyword) ||
        entry.url.toLowerCase().includes(keyword) ||
        entry.note.toLowerCase().includes(keyword) ||
        entry.tags.some((tag) => tag.toLowerCase().includes(keyword))
      )
    })
    result.sort((a, b) => (descending ? -1 : 1) * a.updatedAt.localeCompare(b.updatedAt))
    return result
  }, [category, descending, entries, query])

  const handleDelete = async (): Promise<void> => {
    if (confirm === null) return
    const target = confirm
    setConfirm(null)
    setError(null)
    try {
      await deleteReference(target.id)
      setEntries((current) => current.filter((entry) => entry.id !== target.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('删除参考资料失败'))
    }
  }

  const handleSaved = (saved: ReferenceEntry, created: boolean): void => {
    setEntries((current) =>
      created ? [saved, ...current] : current.map((entry) => (entry.id === saved.id ? saved : entry)),
    )
  }

  const copyReference = (entry: ReferenceEntry): void => {
    const text = `[${entry.content}](${entry.url})`
    void copyToClipboard(text).then((ok) => {
      if (!ok) return
      setCopiedId(entry.id)
      window.setTimeout(
        () => setCopiedId((current) => (current === entry.id ? null : current)),
        1500,
      )
    })
  }

  /** 复制参考资料的站内上下文（固定 Markdown 快照 + 动态站内链接）。 */
  const copyReferenceContext = (entry: ReferenceEntry): void => {
    const fallback = `[${entry.content}](${contentUrlFor('reference', entry.id)})`
    void copyContentContext('reference', entry.id, fallback).then((ok) => {
      if (!ok) return
      setCopiedContextId(entry.id)
      window.setTimeout(
        () => setCopiedContextId((current) => (current === entry.id ? null : current)),
        1500,
      )
    })
  }

  /** 抓取网页正文并保存为固定站内 Markdown 快照。 */
  const handleClip = async (entry: ReferenceEntry): Promise<void> => {
    if (clippingId !== null) return
    setClippingId(entry.id)
    setError(null)
    try {
      const updated = await clipReference(entry.id)
      setEntries((current) => current.map((item) => (item.id === updated.id ? updated : item)))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('抓取上下文失败'))
    } finally {
      setClippingId(null)
    }
  }

  const countLabel =
    filtered.length === entries.length
      ? entries.length
      : `${filtered.length}/${entries.length}`

  return (
    <PanelShell
      icon={BookMarked}
      title="References"
      hint={t('参考资料 · {{count}}', { count: countLabel })}
      onRefresh={load}
    >
      <PanelToolbar>
        <Button
          size="sm"
          className="h-8"
          onClick={() => {
            setEditing(null)
            setDialogOpen(true)
          }}
        >
          <Plus className="size-3.5" />
          {t('添加参考资料')}
        </Button>
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('搜索内容、地址、标签或备注')}
            aria-label={t('搜索参考资料')}
            className="h-8 w-full rounded-lg border border-border/70 bg-background/50 pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
          />
        </div>
        <select
          value={category}
          onChange={(event) => setCategory(event.target.value as 'all' | ReferenceCategory)}
          aria-label={t('筛选分类')}
          className="h-8 rounded-lg border border-border/70 bg-background/50 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
        >
          <option value="all">{t('全部分类')}</option>
          {REFERENCE_CATEGORY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {tText(option.label)}
            </option>
          ))}
        </select>
        <SortToggle descending={descending} onChange={setDescending} />
      </PanelToolbar>

      {error !== null && (
        <p className="mx-2 mb-2 rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive">
          {error}
        </p>
      )}

      {loading ? (
        <Hint>{t('正在读取参考资料…')}</Hint>
      ) : entries.length === 0 ? (
        <Hint>
          {t('还没有参考资料。点击「添加参考资料」记录对项目有用的网页、书籍或工具链接。')}
        </Hint>
      ) : filtered.length === 0 ? (
        <Hint>{t('没有匹配筛选条件的参考资料。')}</Hint>
      ) : (
        <ul className="flex flex-col divide-y divide-border/60">
          {filtered.map((entry) => {
            const categoryOption = categoryMeta(entry.category)
            const statusOption = statusMeta(entry.status)
            const Icon = CATEGORY_ICONS[entry.category]
            return (
              <li
                key={entry.id}
                className="group flex items-start gap-2 rounded-lg px-2 py-2.5 transition-colors hover:bg-accent/40"
              >
                <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-muted-foreground">
                  <Icon className="size-3.5" strokeWidth={2} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isHttpUrl(entry.url) ? (
                      <a
                        href={entry.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex min-w-0 items-center gap-1 text-[13px] font-medium text-foreground hover:text-primary hover:underline"
                      >
                        <span className="truncate">{entry.content}</span>
                        <ExternalLink className="size-3 shrink-0 opacity-60" />
                      </a>
                    ) : (
                      <span className="truncate text-[13px] font-medium">{entry.content}</span>
                    )}
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                        categoryOption.badgeClass,
                      )}
                    >
                      {tText(categoryOption.label)}
                    </span>
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[10px]',
                        statusOption.badgeClass,
                      )}
                    >
                      {tText(statusOption.label)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground/70">
                    {entry.url}
                  </p>
                  {entry.note.length > 0 && (
                    <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-[11.5px] leading-5 text-muted-foreground">
                      {entry.note}
                    </p>
                  )}
                  {entry.snapshot !== null && (
                    <p
                      className={cn(
                        'mt-1 text-[10.5px]',
                        entry.snapshot.status === 'ready'
                          ? 'text-emerald-600'
                          : 'text-destructive',
                      )}
                    >
                      {entry.snapshot.status === 'ready'
                        ? `${t('已抓取网页上下文')} · ${entry.snapshot.bytes} B · ${stamp(entry.snapshot.fetchedAt)}`
                        : `${t('抓取失败')}：${entry.snapshot.error ?? t('未知错误')}`}
                    </p>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {entry.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-muted/70 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                      >
                        #{tag}
                      </span>
                    ))}
                    <span className="ml-auto text-[10px] tabular-nums text-muted-foreground/55">
                      {stamp(entry.updatedAt)}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                  <button
                    type="button"
                    title={
                      entry.snapshot?.status === 'ready'
                        ? t('重新抓取网页上下文')
                        : t('抓取网页上下文（固定站内 Markdown）')
                    }
                    aria-label={
                      entry.snapshot?.status === 'ready'
                        ? t('重新抓取网页上下文')
                        : t('抓取网页上下文（固定站内 Markdown）')
                    }
                    disabled={clippingId !== null}
                    onClick={() => void handleClip(entry)}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                  >
                    <RefreshCw
                      className={cn(
                        'size-3.5',
                        clippingId === entry.id && 'animate-spin text-primary',
                      )}
                    />
                  </button>
                  <button
                    type="button"
                    title={
                      copiedContextId === entry.id
                        ? t('已复制上下文')
                        : t('复制上下文（Markdown）')
                    }
                    aria-label={t('复制上下文（Markdown）')}
                    onClick={() => copyReferenceContext(entry)}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {copiedContextId === entry.id ? (
                      <Check className="size-3.5 text-emerald-600" />
                    ) : (
                      <FileText className="size-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    title={copiedId === entry.id ? t('已复制') : t('复制 Markdown 链接')}
                    aria-label={t('复制 Markdown 链接 {{title}}', { title: entry.content })}
                    onClick={() => copyReference(entry)}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {copiedId === entry.id ? (
                      <Check className="size-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                  <a
                    href={contentUrlFor('reference', entry.id)}
                    target="_blank"
                    rel="noreferrer noopener"
                    title={t('打开站内固定内容（Markdown）')}
                    aria-label={t('打开站内固定内容（Markdown）')}
                    onClick={(event) => event.stopPropagation()}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <Link2 className="size-3.5" />
                  </a>
                  <button
                    type="button"
                    title={t('编辑参考资料')}
                    aria-label={t('编辑参考资料 {{title}}', { title: entry.content })}
                    onClick={() => {
                      setEditing(entry)
                      setDialogOpen(true)
                    }}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    title={t('删除参考资料')}
                    aria-label={t('删除参考资料 {{title}}', { title: entry.content })}
                    onClick={() => setConfirm(entry)}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {dialogOpen && (
        <ReferenceDialog
          key={editing?.id ?? 'new'}
          projectId={projectId}
          entry={editing}
          onClose={() => {
            setDialogOpen(false)
            setEditing(null)
          }}
          onSaved={handleSaved}
        />
      )}

      {confirm !== null && (
        <Modal
          title={t('删除参考资料')}
          subtitle={t('删除后不可恢复')}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
                {t('取消')}
              </Button>
              <Button variant="destructive" size="sm" onClick={() => void handleDelete()}>
                {t('删除')}
              </Button>
            </>
          }
        >
          <p className="text-[12.5px]">
            {t('确定删除参考资料「{{title}}」？', { title: confirm.content })}
          </p>
        </Modal>
      )}
    </PanelShell>
  )
}
