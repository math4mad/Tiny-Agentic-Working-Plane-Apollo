/**
 * Retro 页签：跨阶段复盘沉淀（踩坑教训 / 最佳实践 / 关键决策 / Human-Agent 协作）。
 *
 * 每条记录按模板保存时间阶段、背景问题、根因分析、可复用的沉淀结论与关联项；
 * 支持新增、编辑、搜索、类型筛选、排序与删除。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Frame,
  Lightbulb,
  Link2,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { Textarea } from '@/components/ui/textarea'
import { createRetroEntry, deleteRetroEntry, fetchRetroEntries, updateRetroEntry } from '@/api/retro'
import { RETRO_KIND_OPTIONS } from '@/domain/retro'
import { useT } from '@/i18n'
import type { RetroEntry, RetroKind } from '@/shared/retroApi'
import { cn } from '@/lib/utils'
import { Hint, PanelShell, PanelToolbar, SortToggle, stamp } from './ProjectPanels'

function kindMeta(value: RetroKind): (typeof RETRO_KIND_OPTIONS)[number] {
  return RETRO_KIND_OPTIONS.find((option) => option.value === value) ?? RETRO_KIND_OPTIONS[0]
}

/** Retro 页签属性。 */
export interface RetroPanelProps {
  projectId: string
}

/** 新建 / 编辑复盘条目弹层。 */
function RetroDialog({
  projectId,
  entry,
  onClose,
  onSaved,
}: {
  projectId: string
  entry: RetroEntry | null
  onClose: () => void
  onSaved: (entry: RetroEntry, created: boolean) => void
}) {
  const { t, tText } = useT()
  const [title, setTitle] = useState(entry?.title ?? '')
  const [phase, setPhase] = useState(entry?.phase ?? '')
  const [kind, setKind] = useState<RetroKind>(entry?.kind ?? 'lesson')
  const [background, setBackground] = useState(entry?.background ?? '')
  const [cause, setCause] = useState(entry?.cause ?? '')
  const [conclusion, setConclusion] = useState(entry?.conclusion ?? '')
  const [links, setLinks] = useState(entry?.links ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const save = async (): Promise<void> => {
    const nextTitle = title.trim()
    const nextConclusion = conclusion.trim()
    if (nextTitle.length === 0) {
      setError(t('请填写复盘标题'))
      return
    }
    if (nextConclusion.length === 0) {
      setError(t('请填写沉淀结论'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const payload = {
        title: nextTitle,
        phase: phase.trim(),
        kind,
        background: background.trim(),
        cause: cause.trim(),
        conclusion: nextConclusion,
        links: links.trim(),
      }
      const saved =
        entry === null
          ? await createRetroEntry({ projectId, ...payload })
          : await updateRetroEntry({ id: entry.id, ...payload })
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
      title={entry === null ? t('新增复盘沉淀') : t('编辑复盘沉淀')}
      subtitle={t('沉淀可复用的规则与教训，供后续阶段和 Agent 复用')}
      widthClass="max-w-xl"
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
          {t('标题')}
          <Input
            autoFocus
            value={title}
            onChange={(event) => {
              setTitle(event.target.value)
              setError(null)
            }}
            placeholder={t('例如：避免 Agent 长上下文丢失任务约束')}
            className="h-8 text-[12px]"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('时间 / 阶段')}
            <Input
              value={phase}
              onChange={(event) => setPhase(event.target.value)}
              placeholder={t('例如：Stage 12 / v1.2')}
              className="h-8 text-[12px]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('类型')}
            <select
              value={kind}
              onChange={(event) => setKind(event.target.value as RetroKind)}
              className="h-8 rounded-lg border border-border/70 bg-background/60 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              {RETRO_KIND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {tText(option.label)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('背景与问题')}
          <Textarea
            value={background}
            onChange={(event) => setBackground(event.target.value)}
            placeholder={t('发生了什么，具体现象是什么')}
            className="min-h-18 text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('根因分析')}
          <Textarea
            value={cause}
            onChange={(event) => setCause(event.target.value)}
            placeholder={t('为什么会发生')}
            className="min-h-16 text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('沉淀结论（以后必须遵守的 1~3 条规则 / SOP）')}
          <Textarea
            value={conclusion}
            onChange={(event) => {
              setConclusion(event.target.value)
              setError(null)
            }}
            placeholder={t('以后如何避免或复用')}
            className="min-h-20 text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('关联（Proposals / Runs / 任务 ID 等）')}
          <Input
            value={links}
            onChange={(event) => setLinks(event.target.value)}
            placeholder={t('可选，例如：Proposal xxx / Task xxx')}
            className="h-8 text-[12px]"
          />
        </label>
        {error !== null && <p className="text-[11px] text-destructive">{error}</p>}
      </div>
    </Modal>
  )
}

/** Retro：项目复盘沉淀列表。 */
export function RetroPanel({ projectId }: RetroPanelProps) {
  const { t, tText } = useT()
  const [entries, setEntries] = useState<RetroEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | RetroKind>('all')
  const [descending, setDescending] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<RetroEntry | null>(null)
  const [confirm, setConfirm] = useState<RetroEntry | null>(null)

  const load = useCallback((): void => {
    setLoading(true)
    setError(null)
    void fetchRetroEntries(projectId)
      .then(setEntries)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : t('读取复盘记录失败'))
      })
      .finally(() => setLoading(false))
  }, [projectId, t])

  useEffect(() => {
    load()
  }, [load])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const result = entries.filter((entry) => {
      if (kind !== 'all' && entry.kind !== kind) return false
      if (keyword.length === 0) return true
      return (
        entry.title.toLowerCase().includes(keyword) ||
        entry.phase.toLowerCase().includes(keyword) ||
        entry.background.toLowerCase().includes(keyword) ||
        entry.cause.toLowerCase().includes(keyword) ||
        entry.conclusion.toLowerCase().includes(keyword) ||
        entry.links.toLowerCase().includes(keyword)
      )
    })
    result.sort((a, b) => (descending ? -1 : 1) * a.updatedAt.localeCompare(b.updatedAt))
    return result
  }, [descending, entries, kind, query])

  const handleDelete = async (): Promise<void> => {
    if (confirm === null) return
    const target = confirm
    setConfirm(null)
    setError(null)
    try {
      await deleteRetroEntry(target.id)
      setEntries((current) => current.filter((entry) => entry.id !== target.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('删除复盘记录失败'))
    }
  }

  const handleSaved = (saved: RetroEntry, created: boolean): void => {
    setEntries((current) =>
      created ? [saved, ...current] : current.map((entry) => (entry.id === saved.id ? saved : entry)),
    )
  }

  const countLabel =
    filtered.length === entries.length
      ? entries.length
      : `${filtered.length}/${entries.length}`

  return (
    <PanelShell
      icon={Lightbulb}
      title="Retro"
      hint={t('复盘沉淀 · {{count}}', { count: countLabel })}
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
          {t('新增复盘')}
        </Button>
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('搜索标题、背景、结论或关联')}
            aria-label={t('搜索复盘记录')}
            className="h-8 w-full rounded-lg border border-border/70 bg-background/50 pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
          />
        </div>
        <select
          value={kind}
          onChange={(event) => setKind(event.target.value as 'all' | RetroKind)}
          aria-label={t('筛选类型')}
          className="h-8 rounded-lg border border-border/70 bg-background/50 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
        >
          <option value="all">{t('全部类型')}</option>
          {RETRO_KIND_OPTIONS.map((option) => (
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
        <Hint>{t('正在读取复盘记录…')}</Hint>
      ) : entries.length === 0 ? (
        <Hint>
          {t('还没有复盘沉淀。点击「新增复盘」记录踩坑教训、最佳实践或可复用规则。')}
        </Hint>
      ) : filtered.length === 0 ? (
        <Hint>{t('没有匹配筛选条件的复盘记录。')}</Hint>
      ) : (
        <ul className="flex flex-col divide-y divide-border/60">
          {filtered.map((entry) => {
            const meta = kindMeta(entry.kind)
            return (
              <li
                key={entry.id}
                className="group flex items-start gap-2 rounded-lg px-2 py-3 transition-colors hover:bg-accent/40"
              >
                <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-muted-foreground">
                  <Lightbulb className="size-3.5" strokeWidth={2} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                        meta.badgeClass,
                      )}
                    >
                      {tText(meta.label)}
                    </span>
                    <h3 className="min-w-0 truncate text-[13px] font-semibold">{entry.title}</h3>
                    {entry.phase.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        <Frame className="size-2.5" />
                        {entry.phase}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-col gap-1.5 text-[11.5px] leading-5">
                    {entry.background.length > 0 && (
                      <div>
                        <span className="mr-1.5 font-medium text-muted-foreground">
                          {t('背景与问题')}
                        </span>
                        <span className="whitespace-pre-wrap break-words text-foreground/85">
                          {entry.background}
                        </span>
                      </div>
                    )}
                    {entry.cause.length > 0 && (
                      <div>
                        <span className="mr-1.5 font-medium text-muted-foreground">
                          {t('根因分析')}
                        </span>
                        <span className="whitespace-pre-wrap break-words text-foreground/85">
                          {entry.cause}
                        </span>
                      </div>
                    )}
                    {entry.conclusion.length > 0 && (
                      <div className="rounded-lg border border-primary/15 bg-primary/4 px-2.5 py-1.5">
                        <span className="mr-1.5 font-medium text-primary">
                          {t('沉淀结论')}
                        </span>
                        <span className="whitespace-pre-wrap break-words text-foreground/90">
                          {entry.conclusion}
                        </span>
                      </div>
                    )}
                    {entry.links.length > 0 && (
                      <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                        <Link2 className="size-3 shrink-0" />
                        <span className="break-all">{entry.links}</span>
                      </div>
                    )}
                  </div>
                  <p className="mt-1 text-[10px] tabular-nums text-muted-foreground/55">
                    {stamp(entry.updatedAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                  <button
                    type="button"
                    title={t('编辑复盘沉淀')}
                    aria-label={t('编辑复盘沉淀 {{title}}', { title: entry.title })}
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
                    title={t('删除复盘沉淀')}
                    aria-label={t('删除复盘沉淀 {{title}}', { title: entry.title })}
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
        <RetroDialog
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
          title={t('删除复盘沉淀')}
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
            {t('确定删除复盘沉淀「{{title}}」？', { title: confirm.title })}
          </p>
        </Modal>
      )}
    </PanelShell>
  )
}
