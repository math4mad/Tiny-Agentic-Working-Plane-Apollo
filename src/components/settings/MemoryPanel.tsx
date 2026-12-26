/**
 * 长期记忆与规则（Notes）面板：
 * - 查看 / 搜索 / 筛选 / 新建 / 编辑 / 启停 / 删除工作区共享规则与专家私有 Notes；
 * - 支持 Background / Lessons / Done / 常驻规则；
 * - 展示来源（task / run / activity / URI）并支持跳转到相关任务；
 * - 可见性与编辑权限由服务端二次校验（本组件按 canEdit 隐藏/禁用编辑入口）。
 */
import { useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import { useNavigate } from '@tanstack/react-router'
import { Copy, ExternalLink, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { MEMORIES_QUERY } from '@/apollo/memoryGraphql'
import { TASKS_QUERY } from '@/apollo/tasksGraphql'
import {
  createMemory,
  deleteMemory,
  setMemoryEnabled,
  updateMemory,
  type MemoryEntryView,
  type MemoryKind,
  type MemoryScope,
} from '@/api/memory'
import type { ExpertView } from '@/api/experts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  MEMORY_KINDS,
  MEMORY_CONTENT_LIMITS,
} from '@/domain/memory'
import { useT, type MessageKey } from '@/i18n'
import { useAppDispatch } from '@/store/hooks'
import { uiActions } from '@/store/uiSlice'

interface MemoriesData {
  memories: MemoryEntryView[]
}

interface TasksData {
  tasks: Array<{ id: string; title: string; projectId: string | null }>
}

export interface MemoryPanelProps {
  /** all：可切换工作区 / 专家；workspace：固定工作区；expert：固定专家。 */
  mode: 'all' | 'workspace' | 'expert'
  experts: ExpertView[]
  canManageWorkspace: boolean
  fixedExpertId?: string | null
  onClose?: () => void
}

interface MemoryForm {
  id: string | null
  version: number
  scope: MemoryScope
  expertId: string
  kind: MemoryKind
  content: string
  alwaysInject: boolean
  enabled: boolean
  sourceTaskId: string
  sourceUri: string
}

function errorText(cause: unknown, fallback: string): string {
  const graphQLErrors = (cause as { graphQLErrors?: Array<{ message?: string }> })?.graphQLErrors
  if (Array.isArray(graphQLErrors) && typeof graphQLErrors[0]?.message === 'string') {
    return graphQLErrors[0].message
  }
  return cause instanceof Error ? cause.message : fallback
}

function isConflict(cause: unknown): boolean {
  const graphQLErrors = (
    cause as { graphQLErrors?: Array<{ message?: string; extensions?: { code?: string } }> }
  )?.graphQLErrors
  if (
    Array.isArray(graphQLErrors) &&
    graphQLErrors.some(
      (item) =>
        item.extensions?.code === 'CONFLICT' ||
        (typeof item.message === 'string' && item.message.includes('版本冲突')),
    )
  ) {
    return true
  }
  return cause instanceof Error && cause.message.includes('版本冲突')
}

function sourceTaskIdOf(entry: MemoryEntryView): string | null {
  if (entry.provenance.sourceTaskId !== null) return entry.provenance.sourceTaskId
  const uri = entry.provenance.sourceUri
  if (uri === null) return null
  const match = /\/task\/([^/]+)/.exec(uri)
  return match ? decodeURIComponent(match[1]) : null
}

function kindLabel(kind: MemoryKind, t: (key: MessageKey) => string): string {
  if (kind === 'rule') return t('常驻规则')
  if (kind === 'background') return t('背景知识')
  if (kind === 'lesson') return t('经验教训')
  return t('完成记录')
}

export function MemoryPanel({
  mode,
  experts,
  canManageWorkspace,
  fixedExpertId,
  onClose,
}: MemoryPanelProps) {
  const { t } = useT()
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const memoryQuery = useQuery<MemoriesData>(MEMORIES_QUERY, { fetchPolicy: 'network-only' })
  const { data: tasksData } = useQuery<TasksData>(TASKS_QUERY, { fetchPolicy: 'cache-first' })
  const entries = useMemo(() => memoryQuery.data?.memories ?? [], [memoryQuery.data])
  const tasks = useMemo(() => tasksData?.tasks ?? [], [tasksData])
  const taskMap = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks])

  const fixedExpert = experts.find((expert) => expert.id === fixedExpertId) ?? null
  const initialScopeFilter =
    mode === 'expert' && fixedExpertId
      ? `expert:${fixedExpertId}`
      : mode === 'workspace'
        ? 'workspace'
        : 'all'
  const [scopeFilter, setScopeFilter] = useState(initialScopeFilter)
  const [kindFilter, setKindFilter] = useState<'all' | MemoryKind>('all')
  const [enabledFilter, setEnabledFilter] = useState<'all' | 'enabled' | 'disabled'>('all')
  const [search, setSearch] = useState('')
  const [form, setForm] = useState<MemoryForm | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const activeScope: 'all' | 'workspace' | 'expert' =
    scopeFilter === 'all' ? 'all' : scopeFilter === 'workspace' ? 'workspace' : 'expert'
  const activeExpertId =
    activeScope === 'expert' ? (scopeFilter.includes(':') ? scopeFilter.slice(scopeFilter.indexOf(':') + 1) : null) : null
  const activeExpert = experts.find((expert) => expert.id === activeExpertId) ?? null
  const canCreateForActive =
    activeScope === 'workspace'
      ? canManageWorkspace
      : activeScope === 'expert'
        ? activeExpert?.canEdit === true
        : canManageWorkspace || experts.some((expert) => expert.canEdit)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return entries
      .filter((entry) => {
        if (activeScope === 'workspace' && entry.scope !== 'workspace') return false
        if (activeScope === 'expert' && (entry.scope !== 'expert' || entry.expertId !== activeExpertId)) {
          return false
        }
        if (kindFilter !== 'all' && entry.kind !== kindFilter) return false
        if (enabledFilter === 'enabled' && !entry.enabled) return false
        if (enabledFilter === 'disabled' && entry.enabled) return false
        if (keyword.length > 0) {
          const haystack = [
            entry.content,
            entry.kind,
            entry.provenance.sourceUri ?? '',
            entry.provenance.sourceTaskId ?? '',
            entry.provenance.sourceRunId ?? '',
            entry.provenance.sourceActivityId ?? '',
          ]
            .join(' ')
            .toLowerCase()
          if (!haystack.includes(keyword)) return false
        }
        return true
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
  }, [entries, activeScope, activeExpertId, kindFilter, enabledFilter, search])

  async function refresh(): Promise<void> {
    await memoryQuery.refetch()
  }

  function editableExperts(): ExpertView[] {
    return experts.filter((expert) => expert.canEdit)
  }

  function openCreate(): void {
    setError(null)
    setNotice(null)
    const scope: MemoryScope = activeScope === 'expert' ? 'expert' : 'workspace'
    const expertId =
      scope === 'expert'
        ? (activeExpertId ?? editableExperts()[0]?.id ?? '')
        : ''
    setForm({
      id: null,
      version: 0,
      scope,
      expertId,
      kind: 'lesson',
      content: '',
      alwaysInject: false,
      enabled: true,
      sourceTaskId: '',
      sourceUri: '',
    })
  }

  function openEdit(entry: MemoryEntryView): void {
    setError(null)
    setNotice(null)
    setForm({
      id: entry.id,
      version: entry.version,
      scope: entry.scope,
      expertId: entry.expertId ?? '',
      kind: entry.kind,
      content: entry.content,
      alwaysInject: entry.alwaysInject,
      enabled: entry.enabled,
      sourceTaskId: entry.provenance.sourceTaskId ?? '',
      sourceUri: entry.provenance.sourceUri ?? '',
    })
  }

  function updateForm(patch: Partial<MemoryForm>): void {
    setForm((current) => {
      if (current === null) return null
      const next = { ...current, ...patch }
      if (patch.kind !== undefined) {
        next.alwaysInject = patch.kind === 'rule' ? true : patch.alwaysInject ?? current.alwaysInject
      }
      return next
    })
  }

  async function handleSave(): Promise<void> {
    if (form === null) return
    if (form.content.trim().length === 0) {
      setError(t('记忆内容不能为空'))
      return
    }
    if (form.scope === 'expert' && form.expertId.trim().length === 0) {
      setError(t('专家私有记忆必须选择专家'))
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      if (form.id === null) {
        const hasProvenance = form.sourceTaskId.trim().length > 0 || form.sourceUri.trim().length > 0
        await createMemory({
          scope: form.scope,
          expertId: form.scope === 'expert' ? form.expertId : null,
          kind: form.kind,
          content: form.content.trim(),
          enabled: form.enabled,
          alwaysInject: form.kind === 'rule' ? true : form.alwaysInject,
          provenance: hasProvenance
            ? {
                sourceType: 'human',
                sourceTaskId: form.sourceTaskId.trim() || null,
                sourceUri: form.sourceUri.trim() || null,
              }
            : null,
        })
        setNotice(t('记忆已创建'))
      } else {
        await updateMemory({
          id: form.id,
          expectedVersion: form.version,
          content: form.content.trim(),
          kind: form.kind,
          enabled: form.enabled,
          alwaysInject: form.kind === 'rule' ? true : form.alwaysInject,
        })
        setNotice(t('记忆已更新'))
      }
      setForm(null)
      await refresh()
    } catch (cause) {
      if (isConflict(cause)) {
        setError(t('版本冲突：已刷新最新数据，请确认后重试'))
        await refresh()
      } else {
        setError(errorText(cause, t('保存失败')))
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleToggle(entry: MemoryEntryView): Promise<void> {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await setMemoryEnabled(entry.id, !entry.enabled, entry.version)
      setNotice(t(entry.enabled ? '记忆已停用' : '记忆已启用'))
      await refresh()
    } catch (cause) {
      if (isConflict(cause)) {
        setError(t('版本冲突：已刷新最新数据，请确认后重试'))
        await refresh()
      } else {
        setError(errorText(cause, t('操作失败')))
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(entry: MemoryEntryView): Promise<void> {
    const okay = window.confirm(
      t('确认删除这条长期记忆？删除后不可恢复。'),
    )
    if (!okay) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await deleteMemory(entry.id)
      if (form?.id === entry.id) setForm(null)
      setNotice(t('记忆已删除'))
      await refresh()
    } catch (cause) {
      setError(errorText(cause, t('操作失败')))
    } finally {
      setBusy(false)
    }
  }

  function jumpToTask(taskId: string): void {
    const task = taskMap.get(taskId)
    if (task === undefined) return
    dispatch(uiActions.settingsClosed())
    if (task.projectId !== null) {
      void navigate({
        to: '/projects/$projectId',
        params: { projectId: task.projectId },
        search: { task: taskId },
      })
    } else {
      void navigate({ to: '/$view', params: { view: 'today' }, search: { task: taskId } })
    }
  }

  async function copyUri(uri: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(uri)
      setNotice(t('已复制 URI'))
    } catch {
      setError(t('复制失败'))
    }
  }

  const contentLimit = form === null ? 0 : MEMORY_CONTENT_LIMITS[form.kind]
  const scopeSelectOptions = [
    { value: 'all', label: t('全部作用域') },
    { value: 'workspace', label: t('工作区共享') },
    ...experts.map((expert) => ({
      value: `expert:${expert.id}`,
      label: `${expert.avatar} ${expert.name}`,
    })),
  ]

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-[12px] font-semibold">
            {mode === 'expert'
              ? `${t('专家 Notes')}：${fixedExpert?.avatar ?? ''} ${fixedExpert?.name ?? fixedExpertId ?? ''}`
              : t('长期记忆与规则')}
          </h4>
          <p className="mt-0.5 text-[10.5px] text-muted-foreground">
            {t('常驻规则始终注入；Background / Lessons / Done 按需检索并可启停；每条附来源。')}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="xs"
            disabled={memoryQuery.loading || busy}
            onClick={() => void refresh()}
          >
            <RefreshCw className="size-3" />
            {t('刷新')}
          </Button>
          {onClose !== undefined && (
            <Button variant="ghost" size="xs" onClick={onClose}>
              {t('关闭')}
            </Button>
          )}
          <Button variant="outline" size="xs" disabled={!canCreateForActive || busy} onClick={openCreate}>
            <Plus className="size-3" />
            {t('新建记忆')}
          </Button>
        </div>
      </div>

      {(error !== null || notice !== null) && (
        <p className={error !== null ? 'text-[11px] text-destructive' : 'text-[11px] text-emerald-600'}>
          {error ?? notice}
        </p>
      )}

      {form !== null && (
        <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/40 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium">
              {form.id === null ? t('新建记忆') : t('编辑记忆')}
              {form.id !== null && (
                <span className="ml-1 font-mono text-[10px] text-muted-foreground">v{form.version}</span>
              )}
            </span>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="xs" disabled={busy} onClick={() => setForm(null)}>
                {t('取消')}
              </Button>
              <Button size="xs" disabled={busy} onClick={() => void handleSave()}>
                {t('保存')}
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
              {t('作用域')}
              <select
                value={form.scope === 'workspace' ? 'workspace' : 'expert'}
                disabled={busy || mode !== 'all'}
                onChange={(event) =>
                  updateForm({
                    scope: event.target.value as MemoryScope,
                    expertId:
                      event.target.value === 'expert'
                        ? (form.expertId || editableExperts()[0]?.id || '')
                        : '',
                  })
                }
                className="h-7 rounded-md border border-input bg-transparent px-2 text-[11px]"
              >
                {canManageWorkspace && <option value="workspace">{t('工作区共享')}</option>}
                <option value="expert">{t('专家私有')}</option>
              </select>
            </label>
            {form.scope === 'expert' && (
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('专家')}
                <select
                  value={form.expertId}
                  disabled={busy || mode !== 'all'}
                  onChange={(event) => updateForm({ expertId: event.target.value })}
                  className="h-7 rounded-md border border-input bg-transparent px-2 text-[11px]"
                >
                  <option value="">{t('请选择专家')}</option>
                  {(form.id === null ? editableExperts() : experts)
                    .filter((expert) => form.id !== null || expert.canEdit)
                    .map((expert) => (
                      <option key={expert.id} value={expert.id}>
                        {expert.avatar} {expert.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
              {t('类型')}
              <select
                value={form.kind}
                disabled={busy}
                onChange={(event) => updateForm({ kind: event.target.value as MemoryKind })}
                className="h-7 rounded-md border border-input bg-transparent px-2 text-[11px]"
              >
                {MEMORY_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {kindLabel(kind, t)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
            {t('内容')}（{form.content.length} / {contentLimit}）
            <textarea
              value={form.content}
              disabled={busy}
              rows={4}
              maxLength={contentLimit}
              onChange={(event) => updateForm({ content: event.target.value })}
              className="rounded-md border border-input bg-transparent px-2 py-1.5 text-[11px] disabled:opacity-60"
            />
          </label>
          {form.id === null && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('来源任务 ID（可选）')}
                <Input
                  value={form.sourceTaskId}
                  disabled={busy}
                  onChange={(event) => updateForm({ sourceTaskId: event.target.value })}
                  className="h-7 font-mono text-[10.5px]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('来源 URI（可选，须属于当前工作区）')}
                <Input
                  value={form.sourceUri}
                  disabled={busy}
                  onChange={(event) => updateForm({ sourceUri: event.target.value })}
                  placeholder="workingplane://workspace/…"
                  className="h-7 font-mono text-[10.5px]"
                />
              </label>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4 text-[10.5px]">
            <label className="flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={form.enabled}
                disabled={busy}
                onChange={(event) => updateForm({ enabled: event.target.checked })}
                className="size-3 accent-primary"
              />
              {t('启用')}
            </label>
            <label className="flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={form.kind === 'rule' ? true : form.alwaysInject}
                disabled={busy || form.kind === 'rule'}
                onChange={(event) => updateForm({ alwaysInject: event.target.checked })}
                className="size-3 accent-primary"
              />
              {t('始终注入（常驻）')}
            </label>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {mode === 'all' && (
          <select
            aria-label={t('作用域')}
            value={scopeFilter}
            onChange={(event) => setScopeFilter(event.target.value)}
            className="h-7 rounded-md border border-input bg-transparent px-2 text-[10.5px]"
          >
            {scopeSelectOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        )}
        {mode === 'expert' && fixedExpert !== null && (
          <span className="rounded-full border border-border/70 px-2 py-0.5 text-[10px] text-muted-foreground">
            {fixedExpert.avatar} {fixedExpert.name} · {fixedExpert.baseRole}
          </span>
        )}
        <select
          aria-label={t('类型')}
          value={kindFilter}
          onChange={(event) => setKindFilter(event.target.value as 'all' | MemoryKind)}
          className="h-7 rounded-md border border-input bg-transparent px-2 text-[10.5px]"
        >
          <option value="all">{t('全部类型')}</option>
          {MEMORY_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kindLabel(kind, t)}
            </option>
          ))}
        </select>
        <select
          aria-label={t('启用状态')}
          value={enabledFilter}
          onChange={(event) => setEnabledFilter(event.target.value as 'all' | 'enabled' | 'disabled')}
          className="h-7 rounded-md border border-input bg-transparent px-2 text-[10.5px]"
        >
          <option value="all">{t('全部状态')}</option>
          <option value="enabled">{t('已启用')}</option>
          <option value="disabled">{t('已停用')}</option>
        </select>
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('搜索记忆内容 / 来源…')}
          className="h-7 min-w-44 flex-1 text-[10.5px]"
        />
      </div>

      {memoryQuery.loading && entries.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">{t('读取中')}…</p>
      ) : filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-2.5 py-2 text-[10.5px] text-muted-foreground">
          {t('暂无长期记忆或规则。')}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {filtered.map((entry) => {
            const sourceTaskId = sourceTaskIdOf(entry)
            const sourceTask = sourceTaskId !== null ? taskMap.get(sourceTaskId) : undefined
            const expert = entry.expertId !== null ? experts.find((item) => item.id === entry.expertId) : null
            const uri = entry.provenance.sourceUri
            return (
              <li
                key={entry.id}
                className="flex flex-col gap-1 rounded-lg border border-border/70 bg-background/35 p-2 text-[11px]"
              >
                <div className="flex flex-wrap items-start justify-between gap-1.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span
                      className={
                        entry.kind === 'rule'
                          ? 'rounded-full border border-amber-500/40 px-1.5 py-px text-[9.5px] text-amber-700 dark:text-amber-400'
                          : 'rounded-full border border-border/80 px-1.5 py-px text-[9.5px] text-muted-foreground'
                      }
                    >
                      {kindLabel(entry.kind, t)}
                    </span>
                    <span className="rounded-full border border-border/80 px-1.5 py-px text-[9.5px] text-muted-foreground">
                      {entry.scope === 'workspace'
                        ? t('工作区共享')
                        : `${t('专家私有')} · ${expert?.avatar ?? ''} ${expert?.name ?? entry.expertId}`}
                    </span>
                    {entry.alwaysInject && entry.kind !== 'rule' && (
                      <span className="rounded-full border border-primary/40 px-1.5 py-px text-[9.5px] text-primary">
                        {t('常驻')}
                      </span>
                    )}
                    <span
                      className={
                        entry.enabled
                          ? 'rounded-full border border-emerald-500/40 px-1.5 py-px text-[9.5px] text-emerald-600'
                          : 'rounded-full border border-border px-1.5 py-px text-[9.5px] text-muted-foreground'
                      }
                    >
                      {entry.enabled ? t('已启用') : t('已停用')}
                    </span>
                    {!entry.canEdit && (
                      <span className="rounded-full border border-border/80 px-1.5 py-px text-[9.5px] text-muted-foreground">
                        {t('只读')}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {entry.canEdit && (
                      <>
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={busy}
                          onClick={() => openEdit(entry)}
                          title={t('编辑')}
                          aria-label={t('编辑')}
                        >
                          <Pencil className="size-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={busy}
                          onClick={() => void handleToggle(entry)}
                        >
                          {entry.enabled ? t('停用') : t('启用')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={busy}
                          onClick={() => void handleDelete(entry)}
                          title={t('删除')}
                          aria-label={t('删除')}
                        >
                          <Trash2 className="size-3" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                <p className="whitespace-pre-wrap break-words text-[11.5px] leading-5">
                  {entry.content}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 text-[9.5px] text-muted-foreground">
                  <span>
                    {t('来源')}：{entry.provenance.sourceType} / {entry.provenance.sourceActor.name}
                  </span>
                  {uri !== null && (
                    <>
                      <code className="max-w-72 truncate rounded bg-muted/60 px-1 py-px font-mono">
                        {uri}
                      </code>
                      <button
                        type="button"
                        className="inline-flex items-center gap-0.5 hover:text-foreground"
                        onClick={() => void copyUri(uri)}
                      >
                        <Copy className="size-2.5" />
                        {t('复制')}
                      </button>
                    </>
                  )}
                  {sourceTaskId !== null && sourceTask !== undefined && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-0.5 text-primary hover:underline"
                      onClick={() => jumpToTask(sourceTaskId)}
                    >
                      <ExternalLink className="size-2.5" />
                      {t('打开来源任务')}
                    </button>
                  )}
                  <span className="ml-auto font-mono">
                    {entry.updatedAt.slice(0, 19).replace('T', ' ')} · v{entry.version}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}


