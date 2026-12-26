/**
 * 任务表单大弹窗（既是创建表单，也是编辑 / 显示视图）。
 *
 * 分块排列：
 * - 标题 + 宏信息（项目 / 状态 / 优先级 / 归属 / 到期日 / 标签）
 * - 任务描述（Markdown）
 * - 创建模式：初始备忘（可选）、提交信息（可选）、评论 / 时间轴提示
 * - 编辑模式：复用 TaskActivityPanel（备忘 / 提交信息 / 评论 / 时间轴）
 * - 样式展示 Snapshot：实时任务卡片预览（标题 / 元信息 / 标签 / 描述）
 * - 快速添加模式（`quick`）：两列布局，左列设置、右列备注与备忘录；
 *   隐藏提交信息、评论、时间轴、Snapshot 等未填写的区块。
 */
import { useEffect, useState } from 'react'
import { CalendarDays, Flag, MessageCircle, Send, Sparkles, StickyNote } from 'lucide-react'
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
import { formatDueDate } from '@/domain/date'
import {
  DEFAULT_HUMAN,
  type Actor,
} from '@/domain/activity'
import type { Proposal } from '@/domain/proposal'
import type { TaskTemplate } from '@/domain/taskTemplates'
import type { Task, TaskBucket, TaskPriority, TaskStatus } from '@/domain/task'
import { parseTags } from '@/domain/validation'
import { cn } from '@/lib/utils'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'
import { selectProjects, selectWorkspaceId } from '@/store/workspaceSelectors'

const STATUS_OPTIONS: TaskStatus[] = ['open', 'in_progress', 'review', 'completed']
const PRIORITY_OPTIONS: TaskPriority[] = ['high', 'medium', 'low']
const BUCKET_OPTIONS: TaskBucket[] = ['inbox', 'today', 'anytime', 'someday', 'pending']

/** 任务表单弹窗属性：传 task 为编辑 / 显示，传 template 为按模板创建。 */
export interface TaskFormDialogProps {
  /** 默认所属项目（创建模式）。 */
  defaultProjectId: string
  /** 创建模板（创建模式）。 */
  template?: TaskTemplate
  /** 已存在的任务（编辑 / 显示模式）。 */
  task?: Task
  /** 快速添加模式：两列布局，只保留设置、备注与备忘录。 */
  quick?: boolean
  onClose: () => void
  onCreated?: (task: Task) => void
  onSaved?: (task: Task) => void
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
  const [subHash, setSubHash] = useState('')
  const [subMachine, setSubMachine] = useState('')
  const [subNote, setSubNote] = useState('')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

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

  const selectClass =
    'h-8 w-full rounded-lg border border-border/70 bg-background/60 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none'

  const save = async (): Promise<void> => {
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
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const modalTitle = quick
    ? t('快速添加任务')
    : editing
      ? `${t('任务表单')} · ${tText(STATUS_META[status].label)}`
      : `${t('添加任务')} · ${template !== undefined ? tText(template.name) : t('空白表单')}`
  const modalSubtitle = quick
    ? project?.name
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
            <span className="mr-auto text-[11px] text-muted-foreground">
              {quick
                ? t('快速创建任务；稍后可在任务表单中继续添加提交、评论与时间轴')
                : editing
                  ? t('编辑并保存任务信息')
                  : t('创建后可在表单中继续添加备忘、提交与评论')}
            </span>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('取消')}
          </Button>
          <Button size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? t('保存中…') : editing ? t('保存修改') : t('创建任务')}
          </Button>
        </>
      }
    >
      <div
        className={cn(
          'max-h-[72vh] overflow-y-auto pr-1',
          quick ? 'grid grid-cols-1 items-start gap-3 md:grid-cols-2' : 'flex flex-col gap-3',
        )}
      >
        <div className="flex min-w-0 flex-col gap-3">
          {quick && (
            <h3 className="px-0.5 text-[12px] font-semibold">{t('设置')}</h3>
          )}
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
        </div>

        <div className="flex min-w-0 flex-col gap-3">
        {quick && (
          <h3 className="px-0.5 text-[12px] font-semibold">{t('备注和备忘录')}</h3>
        )}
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

            {!quick && (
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
            )}
          </>
        )}

        {/* 3. 样式展示 Snapshot（快速添加模式隐藏） */}
        {!quick && (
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
        )}

        {!quick && !editing && (
          <section className="flex items-center gap-2 rounded-xl border border-dashed border-border/70 px-3 py-2.5 text-[11px] text-muted-foreground">
            <MessageCircle className="size-3.5 shrink-0" />
            {t('评论与时间轴：创建任务后会显示在任务表单中。')}
          </section>
        )}
        </div>
      </div>
    </Modal>
  )
}
