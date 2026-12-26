/**
 * 任务表单大弹窗（既是创建表单，也是编辑 / 显示视图）。
 *
 * 分块排列：
 * - 标题 + 宏信息（项目 / 状态 / 优先级 / 归属 / 到期日 / 标签）
 * - 任务描述（Markdown）
 * - 创建模式：初始备忘（可选）、提交信息（可选）、评论 / 时间轴提示
 * - 编辑模式：复用 TaskActivityPanel（备忘 / 提交信息 / 评论 / 时间轴）
 * - 样式展示 Snapshot：实时任务卡片预览（标题 / 元信息 / 标签 / 描述）
 * - 快速添加模式（`quick`）：顶部通栏标题 + 两列布局（左列设置、右列备注与备忘录）；
 *   备忘录默认折叠，隐藏提交信息、评论、时间轴、Snapshot 等区块。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  CalendarDays,
  ChevronDown,
  FileText,
  Flag,
  FolderKanban,
  Inbox,
  Layers,
  MessageCircle,
  Plus,
  Send,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Tags,
  X,
} from 'lucide-react'
import { TaskActivityPanel } from '@/components/activity/TaskActivityPanel'
import { MarkdownEditor } from '@/components/MarkdownEditor'
import { MarkdownView } from '@/components/MarkdownView'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { addMemo, addSubmission } from '@/api/activity'
import { fetchProposals } from '@/api/proposals'
import { createTask, updateTask } from '@/api/tasks'
import { useT } from '@/i18n'
import { addDays, formatDueDate, todayIso } from '@/domain/date'
import {
  DEFAULT_HUMAN,
  type Actor,
} from '@/domain/activity'
import type { Proposal } from '@/domain/proposal'
import { DEFAULT_TAGS, normalizeTag, tagMeta } from '@/domain/tags'
import type { TaskTemplate } from '@/domain/taskTemplates'
import type { Task, TaskBucket, TaskPriority, TaskStatus } from '@/domain/task'
import { parseTags } from '@/domain/validation'
import { cn } from '@/lib/utils'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'
import { selectAllTasks } from '@/store/todoSelectors'
import { selectProjects, selectWorkspaceId } from '@/store/workspaceSelectors'

const STATUS_OPTIONS: TaskStatus[] = ['open', 'in_progress', 'review', 'completed']
const PRIORITY_OPTIONS: TaskPriority[] = ['high', 'medium', 'low']
const BUCKET_OPTIONS: TaskBucket[] = ['inbox', 'today', 'anytime', 'someday', 'pending']

/** 状态胶囊配色（快速弹窗顶部的上下文标识）。 */
const STATUS_PILL_CLASS: Record<TaskStatus, string> = {
  open: 'bg-muted/70 text-muted-foreground',
  in_progress: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
  review: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
  completed: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
}

/** 任务表单弹窗属性：传 task 为编辑 / 显示，传 template 为按模板创建。 */
export interface TaskFormDialogProps {
  /** 默认所属项目（创建模式）。 */
  defaultProjectId: string
  /** 创建模板（创建模式）。 */
  template?: TaskTemplate
  /** 已存在的任务（编辑 / 显示模式）。 */
  task?: Task
  /** 快速添加模式：顶部标题 + 两列布局，只保留设置、备注与备忘录。 */
  quick?: boolean
  onClose: () => void
  onCreated?: (task: Task) => void
  onSaved?: (task: Task) => void
}

/** 统一的下拉框外壳：隐藏原生双箭头，改用明确的向下箭头与可选前置图标。 */
function SelectControl({
  value,
  onChange,
  ariaLabel,
  leading,
  title,
  children,
}: {
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  leading?: ReactNode
  title?: string
  children: ReactNode
}) {
  return (
    <div className="relative min-w-0" title={title}>
      {leading !== undefined && (
        <span className="pointer-events-none absolute top-1/2 left-2.5 flex -translate-y-1/2 items-center">
          {leading}
        </span>
      )}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={ariaLabel}
        className={cn(
          'h-9 w-full appearance-none rounded-lg border border-border/70 bg-background/75 pr-8 text-[12.5px] text-foreground shadow-xs transition-colors hover:border-border focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none',
          leading !== undefined ? 'pl-8' : 'pl-2.5',
        )}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
    </div>
  )
}

/** 快速添加的标签输入：胶囊 Chip + 回车 / 逗号确认 + 已有标签建议。 */
function QuickTagInput({
  tags,
  onChange,
}: {
  tags: string[]
  onChange: (tags: string[]) => void
}) {
  const { t } = useT()
  const allTasks = useAppSelector(selectAllTasks)
  const [draft, setDraft] = useState('')

  const suggestions = useMemo(() => {
    const seen = new Set(tags.map((tag) => tag.toLowerCase()))
    const options: Array<{ name: string; emoji: string }> = []
    for (const tag of DEFAULT_TAGS) {
      if (seen.has(tag.name.toLowerCase())) continue
      seen.add(tag.name.toLowerCase())
      options.push({ name: tag.name, emoji: tag.emoji })
    }
    for (const task of allTasks) {
      for (const name of task.tags) {
        if (seen.has(name.toLowerCase())) continue
        seen.add(name.toLowerCase())
        options.push({ name, emoji: tagMeta(name)?.emoji ?? '🏷️' })
      }
    }
    return options.slice(0, 8)
  }, [allTasks, tags])

  const addTags = (raw: string): void => {
    const pieces = raw
      .split(/[,，]/)
      .map(normalizeTag)
      .filter((piece) => piece.length > 0)
    if (pieces.length === 0) return
    const next = [...tags]
    for (const piece of pieces) {
      if (!next.some((tag) => tag.toLowerCase() === piece.toLowerCase())) next.push(piece)
    }
    onChange(next)
    setDraft('')
  }

  const removeTag = (name: string): void => {
    onChange(tags.filter((tag) => tag !== name))
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-9 w-full flex-wrap items-center gap-1 rounded-lg border border-border/70 bg-background/75 px-2 py-1 shadow-xs transition-colors focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/40">
        {tags.map((tag) => {
          const meta = tagMeta(tag)
          return (
            <span
              key={tag}
              className="inline-flex h-5 max-w-full items-center gap-1 rounded-md bg-primary/10 px-1.5 text-[11px] text-foreground"
            >
              <span className="shrink-0 text-[10px] leading-none">{meta?.emoji ?? '🏷️'}</span>
              <span className="truncate">{tag}</span>
              <button
                type="button"
                aria-label={t('移除标签 {{tag}}', { tag })}
                onClick={() => removeTag(tag)}
                className="ml-0.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </span>
          )
        })}
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft.trim().length > 0) addTags(draft)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
              event.preventDefault()
              if (draft.trim().length > 0) addTags(draft)
              return
            }
            if (event.key === 'Backspace' && draft.length === 0 && tags.length > 0) {
              event.preventDefault()
              onChange(tags.slice(0, -1))
            }
          }}
          placeholder={tags.length === 0 ? t('输入标签后按回车或逗号') : t('添加标签…')}
          aria-label={t('标签')}
          className="h-6 min-w-24 flex-1 bg-transparent px-0.5 text-[12px] outline-none placeholder:text-muted-foreground/60"
        />
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {suggestions.map((option) => (
            <button
              key={option.name}
              type="button"
              onClick={() => addTags(option.name)}
              className="inline-flex h-5 items-center gap-1 rounded-md border border-border/60 bg-background/45 px-1.5 text-[10px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              <Plus className="size-2.5" />
              <span className="leading-none">{option.emoji}</span>
              {option.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** 任务表单大弹窗。 */
export function TaskFormDialog({
  defaultProjectId,
  template,
  task,
  quick = false,
  onClose,
  onCreated,
  onSaved,
}: TaskFormDialogProps) {
  const { lang, t, tText } = useT()
  const dispatch = useAppDispatch()
  const projects = useAppSelector(selectProjects)
  const workspaceId = useAppSelector(selectWorkspaceId)
  const editing = task !== undefined

  const [title, setTitle] = useState(task?.title ?? template?.defaultTitle ?? '')
  const [notes, setNotes] = useState(task?.notes ?? template?.defaultNotes ?? '')
  const [projectId, setProjectId] = useState(
    task?.projectId ?? defaultProjectId ?? projects[0]?.id ?? '',
  )
  const [proposalId, setProposalId] = useState(task?.proposalId ?? '')
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? 'open')
  const [priority, setPriority] = useState<TaskPriority>(
    task?.priority ?? template?.defaultPriority ?? 'medium',
  )
  const [bucket, setBucket] = useState<TaskBucket>(task?.bucket ?? 'inbox')
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '')
  const [tagsText, setTagsText] = useState((task?.tags ?? template?.defaultTags ?? []).join(', '))

  // —— 创建模式的初始备忘 / 提交信息 ——
  const [memoTitle, setMemoTitle] = useState('')
  const [memoBody, setMemoBody] = useState('')
  const [memoExpanded, setMemoExpanded] = useState(!quick)
  const [subHash, setSubHash] = useState('')
  const [subMachine, setSubMachine] = useState('')
  const [subNote, setSubNote] = useState('')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const titleInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let alive = true
    void fetchProposals(projectId === '' ? undefined : projectId)
      .then((items) => {
        if (alive) setProposals(items)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [projectId])

  const parsedTags = parseTags(tagsText)
  const project = projects.find((item) => item.id === projectId)
  const effectiveDueDate = bucket === 'pending' || dueDate === '' ? null : dueDate
  const today = todayIso()
  const weekEnd = addDays(today, (7 - new Date().getDay()) % 7)
  const canSubmit = title.trim().length > 0 && !saving

  const selectClass =
    'h-8 w-full rounded-lg border border-border/70 bg-background/60 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none'

  const save = async (keepOpen = false): Promise<void> => {
    const nextTitle = title.trim()
    if (nextTitle.length === 0) {
      setError(t('请输入任务标题'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      if (editing && task !== undefined) {
        const updated = await updateTask(task.id, {
          title: nextTitle,
          notes,
          projectId: projectId === '' ? null : projectId,
          proposalId: proposalId === '' ? null : proposalId,
          status,
          priority,
          bucket,
          dueDate: effectiveDueDate,
          tags: parsedTags,
        })
        dispatch(todoActions.taskSynced(updated))
        onSaved?.(updated)
        onClose()
        return
      }

      const created = await createTask({
        title: nextTitle,
        notes,
        projectId: projectId === '' ? null : projectId,
        proposalId: proposalId === '' ? null : proposalId,
        bucket,
        priority,
        dueDate: effectiveDueDate,
        tags: parsedTags,
      })
      dispatch(todoActions.taskSynced(created))

      // 创建后可选写入初始备忘 / 提交记录；失败不撤销已创建的任务。
      const actor: Actor = DEFAULT_HUMAN
      if (memoBody.trim().length > 0) {
        try {
          await addMemo({
            taskId: created.id,
            title: memoTitle.trim() || nextTitle,
            body: memoBody.trim(),
            actor,
          })
        } catch (cause) {
          console.error(
            '初始备忘创建失败：',
            cause instanceof Error ? cause.message : cause,
          )
        }
      }
      if (subHash.trim() || subMachine.trim() || subNote.trim()) {
        try {
          await addSubmission({
            taskId: created.id,
            actor,
            hash: subHash.trim(),
            machine: subMachine.trim(),
            note: subNote.trim(),
          })
        } catch (cause) {
          console.error(
            '初始提交记录创建失败：',
            cause instanceof Error ? cause.message : cause,
          )
        }
      }
      onCreated?.(created)
      if (quick && keepOpen) {
        // 连续添加：保留项目 / 状态 / 优先级等设置，清空内容字段。
        setTitle('')
        setNotes('')
        setTagsText('')
        setMemoTitle('')
        setMemoBody('')
        setMemoExpanded(false)
        setError(null)
        window.requestAnimationFrame(() => titleInputRef.current?.focus())
        return
      }
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('保存失败'))
    } finally {
      setSaving(false)
    }
  }

  // 快速添加快捷键：⌘/Ctrl + Enter 创建（Esc 由 Modal 统一处理）。
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    if (!quick) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        if (canSubmit) void saveRef.current(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [quick, canSubmit])

  const modalTitle = quick
    ? t('快速添加任务')
    : editing
      ? `${t('任务表单')} · ${tText(STATUS_META[status].label)}`
      : `${t('添加任务')} · ${template !== undefined ? tText(template.name) : t('空白表单')}`
  const modalSubtitle = quick
    ? undefined
    : editing
      ? `workingplane://workspace/${workspaceId}/task/${task.id}`
      : template?.description

  return (
    <Modal
      title={modalTitle}
      subtitle={modalSubtitle}
      subtitleMono={!quick && editing}
      widthClass={quick ? 'max-w-4xl' : 'max-w-5xl'}
      onClose={onClose}
      footer={
        <>
          {error !== null ? (
            <span className="mr-auto min-w-0 flex-1 truncate text-[11.5px] text-destructive">
              {error}
            </span>
          ) : (
            <span
              className={cn(
                'mr-auto min-w-0 flex-1 truncate text-[11px]',
                quick ? 'text-muted-foreground/70' : 'text-muted-foreground',
              )}
            >
              {quick
                ? t('快速创建任务；稍后可在任务表单中继续添加提交、评论与时间轴')
                : editing
                  ? t('编辑并保存任务信息')
                  : t('创建后可在表单中继续添加备忘、提交与评论')}
            </span>
          )}
          {quick && (
            <span className="hidden shrink-0 items-center gap-1 text-[10.5px] text-muted-foreground/65 lg:inline-flex">
              <kbd className="rounded border border-border/70 bg-muted/40 px-1 py-px font-sans">
                ⌘/Ctrl + Enter
              </kbd>
              {t('创建')}
              <kbd className="ml-1 rounded border border-border/70 bg-muted/40 px-1 py-px font-sans">
                Esc
              </kbd>
              {t('取消')}
            </span>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('取消')}
          </Button>
          {quick && (
            <Button
              variant="outline"
              size="sm"
              disabled={!canSubmit}
              onClick={() => void save(true)}
            >
              {t('创建并继续添加')}
            </Button>
          )}
          <Button size="sm" disabled={quick ? !canSubmit : saving} onClick={() => void save(false)}>
            {saving ? t('保存中…') : editing ? t('保存修改') : t('创建任务')}
          </Button>
        </>
      }
    >
      {quick ? (
        <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto px-0.5 py-0.5">
          {/* 标题主视觉区：通栏输入 + 上下文胶囊 */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Plus className="size-4" />
              </span>
              <Input
                ref={titleInputRef}
                autoFocus
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value)
                  setError(null)
                }}
                placeholder={t('输入任务标题')}
                aria-label={t('任务标题')}
                aria-invalid={error !== null}
                className="h-11 min-w-0 flex-1 border-transparent bg-transparent px-0 text-[20px] font-semibold tracking-[-0.01em] shadow-none placeholder:text-muted-foreground/45 focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pl-10">
              <span
                title={project?.name}
                className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full bg-muted/60 px-2 text-[11px] text-muted-foreground"
              >
                <FolderKanban className="size-3 shrink-0" />
                <span className="max-w-56 truncate">{project?.name ?? t('无项目')}</span>
              </span>
              <span
                className={cn(
                  'inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium',
                  STATUS_PILL_CLASS[status],
                )}
              >
                <span className={cn('size-1.5 rounded-full', STATUS_META[status].dotClass)} />
                {tText(STATUS_META[status].label)}
              </span>
              <span
                className="inline-flex h-6 items-center gap-1 rounded-full bg-muted/60 px-2 text-[11px] font-medium"
                style={{ color: PRIORITY_META[priority].color }}
              >
                <Flag
                  className="size-3 shrink-0"
                  style={{ color: PRIORITY_META[priority].color, fill: PRIORITY_META[priority].color }}
                />
                {tText(PRIORITY_META[priority].label)}
              </span>
              {effectiveDueDate !== null && (
                <span className="inline-flex h-6 items-center gap-1 rounded-full bg-muted/60 px-2 text-[11px] text-muted-foreground">
                  <CalendarDays className="size-3 shrink-0" />
                  {formatDueDate(effectiveDueDate, new Date(), lang)}
                </span>
              )}
            </div>
          </section>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
            {/* 左列：设置 */}
            <section className="flex min-w-0 flex-col gap-3 rounded-2xl bg-muted/25 p-4">
              <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground/90">
                <SlidersHorizontal className="size-3.5 text-muted-foreground" />
                {t('设置')}
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <label className="col-span-2 flex flex-col gap-1.5">
                  <span className="text-[10.5px] font-medium text-muted-foreground">
                    {t('所属项目')}
                  </span>
                  <SelectControl
                    value={projectId}
                    onChange={setProjectId}
                    ariaLabel={t('所属项目')}
                    title={project?.name}
                    leading={<FolderKanban className="size-3.5 text-muted-foreground" />}
                  >
                    <option value="">{t('无项目')}</option>
                    {projects.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </SelectControl>
                </label>

                <label className="col-span-2 flex flex-col gap-1.5">
                  <span className="text-[10.5px] font-medium text-muted-foreground">
                    {t('所属提案')}
                  </span>
                  <SelectControl
                    value={proposalId}
                    onChange={setProposalId}
                    ariaLabel={t('所属提案')}
                    leading={<Layers className="size-3.5 text-muted-foreground" />}
                  >
                    <option value="">{t('无提案')}</option>
                    {proposals.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                  </SelectControl>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10.5px] font-medium text-muted-foreground">
                    {t('状态')}
                  </span>
                  <SelectControl
                    value={status}
                    onChange={(value) => setStatus(value as TaskStatus)}
                    ariaLabel={t('状态')}
                    leading={
                      <span className={cn('size-2 rounded-full', STATUS_META[status].dotClass)} />
                    }
                  >
                    {STATUS_OPTIONS.map((item) => (
                      <option key={item} value={item}>
                        {tText(STATUS_META[item].label)}
                      </option>
                    ))}
                  </SelectControl>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10.5px] font-medium text-muted-foreground">
                    {t('优先级')}
                  </span>
                  <SelectControl
                    value={priority}
                    onChange={(value) => setPriority(value as TaskPriority)}
                    ariaLabel={t('优先级')}
                    leading={
                      <Flag
                        className="size-3.5"
                        style={{
                          color: PRIORITY_META[priority].color,
                          fill: PRIORITY_META[priority].color,
                        }}
                      />
                    }
                  >
                    {PRIORITY_OPTIONS.map((item) => (
                      <option key={item} value={item}>
                        {tText(PRIORITY_META[item].label)}
                      </option>
                    ))}
                  </SelectControl>
                </label>

                <label className="col-span-2 flex flex-col gap-1.5">
                  <span className="text-[10.5px] font-medium text-muted-foreground">
                    {t('归属')}
                  </span>
                  <SelectControl
                    value={bucket}
                    onChange={(value) => setBucket(value as TaskBucket)}
                    ariaLabel={t('归属')}
                    leading={<Inbox className="size-3.5 text-muted-foreground" />}
                  >
                    {BUCKET_OPTIONS.map((item) => (
                      <option key={item} value={item}>
                        {tText(
                          item === 'pending'
                            ? 'Pending 暂缓'
                            : item === 'inbox'
                              ? '收件箱'
                              : item === 'today'
                                ? '今天'
                                : item === 'anytime'
                                  ? '随时'
                                  : '某天',
                        )}
                      </option>
                    ))}
                  </SelectControl>
                </label>

                <div className="col-span-2 flex flex-col gap-1.5">
                  <span className="text-[10.5px] font-medium text-muted-foreground">
                    {t('到期日')}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="relative min-w-32 flex-1">
                      <CalendarDays className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        type="date"
                        value={dueDate}
                        disabled={bucket === 'pending'}
                        onChange={(event) => setDueDate(event.target.value)}
                        aria-label={t('到期日')}
                        className="h-9 pl-8 text-[12px]"
                      />
                    </div>
                    {[
                      { label: t('今天'), value: today },
                      { label: t('明天'), value: addDays(today, 1) },
                      { label: t('本周'), value: weekEnd },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        disabled={bucket === 'pending'}
                        onClick={() => {
                          setDueDate(preset.value)
                          setBucket((current) => (current === 'pending' ? 'inbox' : current))
                        }}
                        className={cn(
                          'h-7 rounded-full border px-2.5 text-[11px] transition-colors disabled:opacity-40',
                          dueDate === preset.value
                            ? 'border-primary/40 bg-primary/10 font-medium text-primary'
                            : 'border-border/70 bg-background/60 text-muted-foreground hover:border-primary/30 hover:text-foreground',
                        )}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="col-span-2 flex flex-col gap-1.5">
                  <span className="flex items-center gap-1 text-[10.5px] font-medium text-muted-foreground">
                    <Tags className="size-3" />
                    {t('标签')}
                  </span>
                  <QuickTagInput tags={parsedTags} onChange={(next) => setTagsText(next.join(', '))} />
                </div>
              </div>
            </section>

            {/* 右列：备注和备忘录 */}
            <section className="flex min-w-0 flex-col gap-3 rounded-2xl bg-muted/25 p-4">
              <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground/90">
                <FileText className="size-3.5 text-muted-foreground" />
                {t('备注和备忘录')}
              </h3>

              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[12px] font-medium">{t('任务描述')}</span>
                  <span className="text-[10px] text-muted-foreground/65">Markdown</span>
                </div>
                <MarkdownEditor
                  value={notes}
                  onChange={setNotes}
                  minHeightClass="min-h-40"
                  ariaLabel={t('任务描述')}
                  placeholder={t('补充验收标准、上下文或子项清单… 输入 / 唤起快捷格式')}
                />
              </div>

              <div className="border-t border-border/55 pt-3">
                {memoExpanded ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-[12px] font-medium">
                        <StickyNote className="size-3.5 text-muted-foreground" />
                        {t('初始备忘录（可选）')}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setMemoExpanded(false)}
                        className="text-[10.5px] text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {t('收起')}
                      </button>
                    </div>
                    <Input
                      value={memoTitle}
                      onChange={(event) => setMemoTitle(event.target.value)}
                      placeholder={t('备忘标题（默认使用任务标题）')}
                      aria-label={t('备忘标题')}
                      className="h-8 text-[12px]"
                    />
                    <MarkdownEditor
                      value={memoBody}
                      onChange={setMemoBody}
                      minHeightClass="min-h-24"
                      ariaLabel={t('初始备忘正文')}
                      placeholder={t('可选的初始备忘正文…（支持 Markdown）')}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMemoExpanded(true)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-border/70 px-3 py-2 text-[11.5px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-background/45 hover:text-foreground"
                  >
                    <Plus className="size-3.5" />
                    {memoBody.trim().length > 0 ? t('编辑初始备忘录') : t('添加初始备忘录')}
                  </button>
                )}
              </div>
            </section>
          </div>
        </div>
      ) : (
        <div className="flex max-h-[72vh] flex-col gap-3 overflow-y-auto pr-1">
          {/* 1. 标题 + 宏信息 */}
          <section className="rounded-xl border border-border/70 bg-background/35 p-3">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-muted-foreground">{t('标题')}</span>
              <Input
                autoFocus
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value)
                  setError(null)
                }}
                placeholder={template?.titlePlaceholder ?? t('输入任务标题')}
                aria-label={t('任务标题')}
                className="h-10 text-[15px] font-medium"
              />
            </label>

            <p className="mt-3 mb-1.5 text-[11px] font-medium text-muted-foreground">
              {t('宏信息')}
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('所属项目')}
                <select
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                  className={selectClass}
                  aria-label={t('所属项目')}
                >
                  <option value="">{t('无项目')}</option>
                  {projects.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('所属提案')}
                <select
                  value={proposalId}
                  onChange={(event) => setProposalId(event.target.value)}
                  className={selectClass}
                  aria-label={t('所属提案')}
                >
                  <option value="">{t('无提案')}</option>
                  {proposals.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('状态')}
                <select
                  value={status}
                  onChange={(event) => setStatus(event.target.value as TaskStatus)}
                  className={selectClass}
                  aria-label={t('状态')}
                >
                  {STATUS_OPTIONS.map((item) => (
                    <option key={item} value={item}>
                      {tText(STATUS_META[item].label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('优先级')}
                <select
                  value={priority}
                  onChange={(event) => setPriority(event.target.value as TaskPriority)}
                  className={selectClass}
                  aria-label={t('优先级')}
                >
                  {PRIORITY_OPTIONS.map((item) => (
                    <option key={item} value={item}>
                      {tText(PRIORITY_META[item].label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('归属')}
                <select
                  value={bucket}
                  onChange={(event) => setBucket(event.target.value as TaskBucket)}
                  className={selectClass}
                  aria-label={t('归属')}
                >
                  {BUCKET_OPTIONS.map((item) => (
                    <option key={item} value={item}>
                      {tText(
                        item === 'pending'
                          ? 'Pending 暂缓'
                          : item === 'inbox'
                            ? '收件箱'
                            : item === 'today'
                              ? '今天'
                              : item === 'anytime'
                                ? '随时'
                                : '某天',
                      )}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('到期日')}
                <Input
                  type="date"
                  value={dueDate}
                  disabled={bucket === 'pending'}
                  onChange={(event) => setDueDate(event.target.value)}
                  aria-label={t('到期日')}
                  className="h-8 text-[12px]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                {t('标签（逗号分隔）')}
                <Input
                  value={tagsText}
                  onChange={(event) => setTagsText(event.target.value)}
                  placeholder={t('例如：Feature, Design')}
                  aria-label={t('标签')}
                  className="h-8 text-[12px]"
                />
              </label>
            </div>
          </section>

          {/* 2. 任务描述 */}
          <section className="rounded-xl border border-border/70 bg-background/35 p-3">
            <div className="mb-2">
              <h3 className="text-[12.5px] font-semibold">{t('任务描述')}</h3>
              <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                {template?.descriptionPlaceholder ?? t('补充上下文、验收标准或说明…（支持 Markdown）')}
              </p>
            </div>
            <MarkdownEditor
              value={notes}
              onChange={setNotes}
              minHeightClass="min-h-32"
              ariaLabel={t('任务描述')}
            />
          </section>

          {editing && task !== undefined ? (
            /* 编辑 / 显示模式：备忘、提交信息、评论、时间轴 */
            <section className="rounded-xl border border-border/70 bg-background/35 p-3">
              <TaskActivityPanel task={task} workspaceId={workspaceId} />
            </section>
          ) : (
            /* 创建模式：可选的初始备忘 / 提交信息 */
            <>
              <section className="rounded-xl border border-border/70 bg-background/35 p-3">
                <div className="mb-2 flex items-center gap-1.5">
                  <StickyNote className="size-3.5 text-muted-foreground" />
                  <h3 className="text-[12.5px] font-semibold">{t('备忘（可选）')}</h3>
                </div>
                <div className="flex flex-col gap-2">
                  <Input
                    value={memoTitle}
                    onChange={(event) => setMemoTitle(event.target.value)}
                    placeholder={t('备忘标题（默认使用任务标题）')}
                    aria-label={t('备忘标题')}
                    className="h-8 text-[12px]"
                  />
                  <MarkdownEditor
                    value={memoBody}
                    onChange={setMemoBody}
                    minHeightClass="min-h-24"
                    ariaLabel={t('初始备忘正文')}
                    placeholder={t('可选的初始备忘正文…（支持 Markdown）')}
                  />
                </div>
              </section>

              <section className="rounded-xl border border-border/70 bg-background/35 p-3">
                <div className="mb-2 flex items-center gap-1.5">
                  <Send className="size-3.5 text-muted-foreground" />
                  <h3 className="text-[12.5px] font-semibold">{t('提交信息（可选）')}</h3>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Input
                    value={subHash}
                    onChange={(event) => setSubHash(event.target.value)}
                    placeholder={t('提交 hash')}
                    aria-label={t('提交 hash')}
                    className="h-8 text-[12px]"
                  />
                  <Input
                    value={subMachine}
                    onChange={(event) => setSubMachine(event.target.value)}
                    placeholder={t('提交机器')}
                    aria-label={t('提交机器')}
                    className="h-8 text-[12px]"
                  />
                  <Input
                    value={subNote}
                    onChange={(event) => setSubNote(event.target.value)}
                    placeholder={t('说明（可选）')}
                    aria-label={t('说明（可选）')}
                    className="h-8 text-[12px]"
                  />
                </div>
              </section>
            </>
          )}

          {/* 3. 样式展示 Snapshot */}
          <section className="rounded-xl border border-border/70 bg-background/35 p-3">
            <div className="mb-2 flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-muted-foreground" />
              <h3 className="text-[12.5px] font-semibold">{t('样式展示 Snapshot')}</h3>
              <span className="text-[10.5px] text-muted-foreground">{t('实时预览')}</span>
            </div>
            <div className="rounded-xl border border-border/70 bg-card p-3 shadow-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Flag
                  className="size-3.5 shrink-0"
                  style={{ color: PRIORITY_META[priority].color, fill: PRIORITY_META[priority].color }}
                />
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium">
                  {title.trim() || t('未命名任务')}
                </span>
                <Badge
                  variant="outline"
                  className="h-4.5 rounded-md border-border/80 px-1.5 text-[10px] font-normal text-muted-foreground"
                >
                  {tText(STATUS_META[status].label)}
                </Badge>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 pl-5 text-[10.5px] text-muted-foreground">
                <span>{project?.name ?? t('无项目')}</span>
                <span aria-hidden="true">·</span>
                <span>{tText(PRIORITY_META[priority].label)}</span>
                {effectiveDueDate !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-0.5">
                      <CalendarDays className="size-3" />
                      {formatDueDate(effectiveDueDate, new Date(), lang)}
                    </span>
                  </>
                )}
                {parsedTags.map((tag) => (
                  <Badge
                    key={tag}
                    variant="outline"
                    className="h-4 rounded-md border-border/80 px-1.5 text-[9.5px] font-normal text-muted-foreground"
                  >
                    {tag}
                  </Badge>
                ))}
              </div>
              <div className="mt-2 border-t border-border/60 pt-2">
                {notes.trim().length > 0 ? (
                  <div className="max-h-36 overflow-y-auto">
                    <MarkdownView markdown={notes} />
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground/70">{t('暂无描述内容')}</p>
                )}
              </div>
            </div>
          </section>

          {!editing && (
            <section className="flex items-center gap-2 rounded-xl border border-dashed border-border/70 px-3 py-2.5 text-[11px] text-muted-foreground">
              <MessageCircle className="size-3.5 shrink-0" />
              {t('评论与时间轴：创建任务后会显示在任务表单中。')}
            </section>
          )}
        </div>
      )}
    </Modal>
  )
}
