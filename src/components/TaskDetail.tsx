/**
 * 右侧任务详情面板：查看与编辑单个任务。
 *
 * 视觉上是一张「纸」：标题区、字段列表、备注与页脚工具条，
 * 对应 Things 打开待办后展开的样式。
 */
import { fetchTaskAgentPrompt } from '@/api/linearP1'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import {
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDot,
  Copy,
  Eye,
  FileText,
  Flag,
  Folder,
  Layers,
  Link2,
  Maximize2,
  Pin,
  PinOff,
  Tags,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react'
import { AGENTS_QUERY } from '@/apollo/agentsGraphql'
import { EXPERTS_QUERY } from '@/apollo/expertsGraphql'
import { ME_QUERY, USERS_QUERY } from '@/apollo/authGraphql'
import { fetchProposals } from '@/api/proposals'
import { fetchProjectMilestones } from '@/api/milestones'
import { recordTaskRead } from '@/api/taskEngagement'
import { claimTask, releaseTask } from '@/api/tasks'
import { AddLinkedIcon } from '@/components/AddLinkedIcon'
import { CustomFieldInputs } from '@/components/CustomFieldInputs'
import { TaskActivityPanel } from '@/components/activity/TaskActivityPanel'
import { EntityLinksPanel } from '@/components/links/EntityLinksPanel'
import { TaskNotesField } from '@/components/task-detail/TaskNotesField'
import { TaskPriorityField } from '@/components/task-detail/TaskPriorityField'
import { TaskTagsField } from '@/components/task-detail/TaskTagsField'
import { TaskTeamField } from '@/components/task-detail/TaskTeamField'
import { TaskAgentPanel } from '@/components/task-detail/TaskAgentPanel'
import { TaskLocalRunPanel } from '@/components/task-detail/TaskLocalRunPanel'
import { TaskAcceptancePanel } from '@/components/task-detail/TaskAcceptancePanel'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useT } from '@/i18n'
import type { Proposal } from '@/domain/proposal'
import type { Milestone } from '@/domain/milestone'
import type { Expert } from '@/domain/expert'
import { customFieldAppliesToType } from '@/domain/customField'
import { useProjectFieldMeta } from '@/hooks/useProjectFieldMeta'
import type { Task, TaskBucket, TaskPatch, TaskStatus } from '@/domain/task'
import { VIEW_META } from '@/domain/views'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { copyToClipboard, taskMarkdownLink, taskUri } from '@/lib/taskLink'
import { contentUrlFor, copyContentContext } from '@/lib/contentLink'
import { scopedTaskUri } from '@/domain/workingPlaneUri'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'
import { selectAllTasks } from '@/store/todoSelectors'
import { selectProjects, selectWorkspaceId } from '@/store/workspaceSelectors'

/** 任务详情面板属性。 */
export interface TaskDetailProps {
  task: Task
  onClose: () => void
  /** 在大表单弹窗中打开当前任务（编辑 / 显示）。 */
  onExpand?: (task: Task) => void
  /** 以当前任务为父卡添加关联子卡。 */
  onAddChild?: (task: Task) => void
  /** 打开关联的父卡 / 子卡详情。 */
  onOpenRelated?: (id: string) => void
}

/** 可选归属清单（与视图同名的归属桶，另含 Pending 暂缓）。 */
const BUCKETS: TaskBucket[] = ['inbox', 'today', 'anytime', 'someday', 'pending']

/** 字段行的标题列。 */
function FieldLabel({ icon: Icon, children }: { icon: typeof Flag; children: string }) {
  const { tText } = useT()
  return (
    <span className="flex w-[4.5rem] shrink-0 items-center gap-1.5 text-[12px] whitespace-nowrap text-muted-foreground">
      <Icon className="size-3.5 text-muted-foreground/70" />
      {tText(children)}
    </span>
  )
}

/**
 * 右侧任务详情：编辑标题、备注、日期、归属，完成或删除任务。
 *
 * 所有写入都 dispatch 到 Redux，由 `todoSaga` 落盘并回写实体表。
 */
export function TaskDetail({
  task,
  onClose,
  onExpand,
  onAddChild,
  onOpenRelated,
}: TaskDetailProps) {
  const { t, tText } = useT()
  const [title, setTitle] = useState(task.title)
  const [copied, setCopied] = useState<'uri' | 'markdown' | 'context' | 'prompt' | null>(null)
  const [copyNotice, setCopyNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [notes, setNotes] = useState(task.notes)
  const [error, setError] = useState<string | null>(null)
  const [claimBusy, setClaimBusy] = useState(false)
  /** 详情滚动后标题区收缩为紧凑吸顶条（仍保留完成勾选 / 标题 / 状态）。 */
  const [titleStuck, setTitleStuck] = useState(false)
  const scrollContentRef = useRef<HTMLDivElement | null>(null)
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [milestones, setMilestones] = useState<Milestone[]>([])
  const [estimateDraft, setEstimateDraft] = useState(task.estimate ?? '')
  const dispatch = useAppDispatch()
  const { taskTypes, customFields: projectCustomFields } = useProjectFieldMeta(task.projectId)
  const projects = useAppSelector(selectProjects)
  const allTasks = useAppSelector(selectAllTasks)
  const workspaceId = useAppSelector(selectWorkspaceId)
  const { data: usersData } = useQuery<{
    users: Array<{ id: string; username: string; name: string }>
  }>(USERS_QUERY, { fetchPolicy: 'cache-first' })
  const { data: meData } = useQuery<{ me: { id: string } | null }>(ME_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: agentsData } = useQuery<{
    agents: Array<{ id: string; name: string; modelId: string | null }>
  }>(AGENTS_QUERY, { fetchPolicy: 'cache-first' })
  const { data: expertsData } = useQuery<{ experts: Expert[] }>(EXPERTS_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const users = usersData?.users ?? []
  const agents = agentsData?.agents ?? []
  const experts = expertsData?.experts ?? []
  const me = meData?.me ?? null
  const completed = task.status === 'completed'
  const project = projects.find((candidate) => candidate.id === task.projectId) ?? null
  const assignee = users.find((candidate) => candidate.id === task.assigneeId) ?? null
  const reporter = users.find((candidate) => candidate.id === task.reporterId) ?? null
  const claimer = users.find((candidate) => candidate.id === task.claimedBy) ?? null
  const claimerAgent = agents.find((candidate) => candidate.id === task.claimedBy) ?? null
  const claimedByMe = me !== null && task.claimedBy === me.id
  const visibleUserIds = task.visibleUserIds ?? []
  const currentProposal =
    proposals.find((candidate) => candidate.id === task.proposalId) ?? null
  const parentTask =
    task.parentId !== null
      ? (allTasks.find((candidate) => candidate.id === task.parentId) ?? null)
      : null
  const childTasks = allTasks.filter((candidate) => candidate.parentId === task.id)

  useEffect(() => {
    let alive = true
    void fetchProposals(task.projectId ?? undefined)
      .then((items) => {
        if (alive) setProposals(items)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [task.projectId])

  useEffect(() => {
    let alive = true
    const projectId = task.projectId
    if (projectId === null) {
      setMilestones([])
      return
    }
    void fetchProjectMilestones(projectId)
      .then((items) => {
        if (alive) setMilestones(items)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [task.projectId])

  useEffect(() => {
    setEstimateDraft(task.estimate ?? '')
  }, [task.estimate])

  // 监听详情滚动容器：滚过顶部后标题区进入紧凑吸顶态，方便随时标记完成。
  useEffect(() => {
    const viewport = scrollContentRef.current?.closest('[data-slot="scroll-area-viewport"]')
    if (!(viewport instanceof HTMLElement)) return
    const onScroll = (): void => {
      setTitleStuck(viewport.scrollTop > 8)
    }
    onScroll()
    viewport.addEventListener('scroll', onScroll, { passive: true })
    return () => viewport.removeEventListener('scroll', onScroll)
  }, [task.id])

  // Human 打开任务详情即记录一次阅读；组件按 task.id 挂载，不随任务字段更新重复计数。
  useEffect(() => {
    let alive = true
    void recordTaskRead(task.id)
      .then((engagement) => {
        if (alive) dispatch(todoActions.engagementUpdated({ taskId: task.id, engagement }))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [dispatch, task.id])

  const update = (patch: TaskPatch): void => {
    dispatch(todoActions.updateRequested({ id: task.id, patch }))
  }

  /** 认领或释放任务；结果直接同步回 Redux。 */
  const toggleClaim = async (): Promise<void> => {
    if (claimBusy) return
    setClaimBusy(true)
    setError(null)
    try {
      const next = claimedByMe ? await releaseTask(task.id) : await claimTask(task.id)
      dispatch(todoActions.taskSynced(next))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('操作失败，请稍后重试'))
    } finally {
      setClaimBusy(false)
    }
  }

  const commitTitle = (): void => {
    const next = title.trim()
    if (next === task.title) return
    if (next.length === 0) {
      setError(t('任务标题不能为空'))
      setTitle(task.title)
      return
    }
    setError(null)
    update({ title: next })
  }

  const commitNotes = (): void => {
    if (notes === task.notes) return
    update({ notes })
  }

  /** 复制 URI / Markdown 链接 / 任务上下文（Markdown），短暂显示完成态。 */
  const copy = (kind: 'uri' | 'markdown' | 'context' | 'prompt'): void => {
    const markCopied = (ok: boolean): void => {
      if (!ok) {
        setCopied(null)
        setCopyNotice({ ok: false, text: t('复制失败，请重试') })
        window.setTimeout(() => setCopyNotice(null), 2500)
        return
      }
      setCopied(kind)
      setCopyNotice({
        ok: true,
        text:
          kind === 'prompt'
            ? t('已复制为 Agent prompt')
            : kind === 'context'
              ? t('已复制上下文')
              : kind === 'uri'
                ? t('已复制链接')
                : t('已复制为链接'),
      })
      window.setTimeout(() => {
        setCopied(null)
        setCopyNotice(null)
      }, 2500)
    }
    if (kind === 'context') {
      const fallback = [
        `# ${task.title}`,
        '',
        `> 站内内容链接：${contentUrlFor('task', task.id)}`,
        `> 工作区 URI：${taskUri(workspaceId, task.id)}`,
        '',
        task.notes.trim(),
      ].join('\n')
      void copyContentContext('task', task.id, fallback).then(markCopied)
      return
    }
    if (kind === 'prompt') {
      void fetchTaskAgentPrompt(task.id)
        .then((prompt) => copyToClipboard(prompt))
        .then(markCopied)
        .catch(() => markCopied(false))
      return
    }
    const text = kind === 'uri' ? taskUri(workspaceId, task.id) : taskMarkdownLink(task, workspaceId)
    void copyToClipboard(text).then(markCopied)
  }

  /** 字段行右侧的触发器样式。 */
  const triggerClass =
    'flex h-8 min-w-0 flex-1 items-center justify-end gap-1 rounded-md px-1 text-[12.5px] text-foreground/90 transition-colors hover:bg-accent/60 hover:text-foreground'

  return (
    <aside className="relative flex w-105 shrink-0 flex-col border-l border-border bg-card">
      {copyNotice !== null && (
        <div
          role="status"
          className={`pointer-events-none absolute top-12 right-3 z-50 rounded-md border px-2.5 py-1.5 text-[11.5px] shadow-md ${
            copyNotice.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-destructive/30 bg-destructive/10 text-destructive'
          }`}
        >
          {copyNotice.text}
        </div>
      )}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/70 pr-2 pl-4">
        <span className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground/80 uppercase">
          {t('任务详情')}
        </span>
        <div className="flex items-center gap-0.5">
          {onAddChild !== undefined && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onAddChild(task)}
              aria-label={t('添加关联卡')}
              title={t('添加关联卡')}
            >
              <AddLinkedIcon className="size-4 text-muted-foreground" />
            </Button>
          )}
          {onExpand !== undefined && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onExpand(task)}
              aria-label={t('在大表单中打开')}
              title={t('在大表单中打开')}
            >
              <Maximize2 className="size-4 text-muted-foreground" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => update({ pinned: !task.pinned })}
            aria-label={task.pinned ? t('取消置顶') : t('置顶')}
            title={task.pinned ? t('取消置顶') : t('置顶')}
          >
            {task.pinned ? (
              <PinOff className="size-4 text-primary" />
            ) : (
              <Pin className="size-4 text-muted-foreground" />
            )}
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t('关闭详情')}>
            <X className="size-4 text-muted-foreground" />
          </Button>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div ref={scrollContentRef} className="flex min-w-0 flex-col px-4 pb-5">
          {/* 任务标题区：滚动时吸顶并收缩为紧凑条，始终可勾选完成 / 查看状态 / 快速标记完成。 */}
          <div
            data-task-title-sticky
            data-stuck={titleStuck ? 'true' : 'false'}
            className={cn(
              'sticky top-0 z-30 -mx-4 flex flex-col bg-card/95 backdrop-blur transition-all duration-200 ease-out',
              titleStuck
                ? 'border-b border-border/70 px-4 py-1.5 shadow-[0_6px_16px_-12px_rgba(0,0,0,0.35)]'
                : 'px-4 pt-4 pb-1',
            )}
          >
            <div className="flex items-start gap-2.5">
              <Checkbox
                checked={completed}
                aria-label={completed ? t('标记为未完成') : t('标记为已完成')}
                style={
                  !completed ? { borderColor: PRIORITY_META[task.priority].color } : undefined
                }
                className={cn(
                  'size-4.5 shrink-0 rounded-full border-[1.5px] border-input/80 shadow-none transition-all duration-200',
                  titleStuck ? 'mt-1' : 'mt-2',
                )}
                onCheckedChange={(checked) =>
                  update({ status: checked === true ? 'completed' : 'open' })
                }
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <Input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    onBlur={commitTitle}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur()
                      if (event.key === 'Escape') {
                        setTitle(task.title)
                        event.currentTarget.blur()
                      }
                    }}
                    aria-label={t('任务标题')}
                    className={cn(
                      'min-w-0 flex-1 border-transparent bg-transparent px-1 shadow-none transition-all duration-200 focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent',
                      titleStuck
                        ? 'h-7 text-[13.5px] font-semibold'
                        : 'h-9 text-[17px] font-medium',
                    )}
                  />
                  {titleStuck && (
                    <span
                      title={tText(STATUS_META[task.status].label)}
                      aria-label={tText(STATUS_META[task.status].label)}
                      className={cn(
                        'size-2 shrink-0 rounded-full',
                        STATUS_META[task.status].dotClass,
                      )}
                    />
                  )}
                  {titleStuck && !completed && (
                    <Button
                      size="xs"
                      variant="outline"
                      className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                      onClick={() => update({ status: 'completed' })}
                    >
                      <Check className="size-3" />
                      {t('标记完成')}
                    </Button>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0 text-muted-foreground"
                        aria-label={t('复制链接')}
                        title={t('复制链接')}
                      >
                        {copied !== null ? (
                          <Check className="size-3.5 text-emerald-600" />
                        ) : (
                          <Link2 className="size-3.5" />
                        )}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                      <DropdownMenuItem onSelect={() => copy('markdown')}>
                        <Link2 className="size-3.5" />
                        {t('复制为链接（标题+链接）')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => copy('uri')}>
                        <Copy className="size-3.5" />
                        {t('复制链接')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => copy('context')}>
                        <FileText className="size-3.5" />
                        {t('复制上下文（Markdown）')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => copy('prompt')}>
                        <FileText className="size-3.5" />
                        {t('复制为 Agent prompt')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {/* 元信息行：紧凑吸顶时平滑收起，减少吸顶高度。 */}
                <div
                  className={cn(
                    'grid transition-all duration-200 ease-out',
                    titleStuck ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100',
                  )}
                >
                  <div className="overflow-hidden">
                    <p className="px-1 text-[11.5px] text-muted-foreground">
                      {project?.name ?? t('无项目')} · {tText(VIEW_META[task.bucket].label)}
                    </p>
                  </div>
                </div>
                {error !== null && (
                  <p className="px-1 text-[11px] text-destructive">{error}</p>
                )}
              </div>
            </div>
          </div>

          {(() => {
            const applicableFields = projectCustomFields.filter((field) =>
              customFieldAppliesToType(field, task.typeId),
            )
            if (applicableFields.length === 0) return null
            return (
              <div className="mt-4 rounded-lg border border-border/70 px-2.5 py-2">
                <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                  {tText('自定义字段')}
                </div>
                <CustomFieldInputs
                  fields={projectCustomFields}
                  typeId={task.typeId}
                  values={task.customFields ?? {}}
                  onChange={(next) => update({ customFields: next })}
                  users={users}
                  compact
                />
              </div>
            )
          })()}

          <div className="mt-4 flex min-w-0 flex-col divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70">
            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={CalendarDays}>{t('到期日')}</FieldLabel>
              <Input
                id="task-due-date"
                type="date"
                value={task.dueDate ?? ''}
                aria-label={t('到期日')}
                onChange={(event) =>
                  update({
                    dueDate: event.target.value === '' ? null : event.target.value,
                  })
                }
                className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0 text-right text-[12.5px] text-foreground/90 shadow-none focus-visible:border-0 focus-visible:ring-0 dark:bg-transparent"
              />
            </div>

            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={Layers}>{t('归属')}</FieldLabel>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className={triggerClass}>
                    {tText(VIEW_META[task.bucket].label)}
                    <ChevronDown className="size-3.5 text-muted-foreground/60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuLabel>{t('移动到')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={task.bucket}
                    onValueChange={(value) =>
                      value === 'pending'
                        ? update({ bucket: 'pending', dueDate: null })
                        : update({ bucket: value as TaskBucket })
                    }
                  >
                    {BUCKETS.map((bucket) => (
                      <DropdownMenuRadioItem key={bucket} value={bucket}>
                        {tText(VIEW_META[bucket].label)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={Layers}>{t('所属提案')}</FieldLabel>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className={triggerClass}>
                    <span className="truncate">
                      {currentProposal?.title ?? t('无提案')}
                    </span>
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground/60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>{t('归属到提案')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={task.proposalId ?? 'none'}
                    onValueChange={(value) =>
                      update({ proposalId: value === 'none' ? null : value })
                    }
                  >
                    <DropdownMenuRadioItem value="none">{t('无提案')}</DropdownMenuRadioItem>
                    {proposals.map((proposal) => (
                      <DropdownMenuRadioItem key={proposal.id} value={proposal.id}>
                        {proposal.title}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={Flag}>{tText('里程碑')}</FieldLabel>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className={triggerClass}>
                    <span className="truncate">
                      {task.milestoneId !== null
                        ? (milestones.find((item) => item.id === task.milestoneId)?.title ?? tText('里程碑'))
                        : tText('无里程碑')}
                    </span>
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground/60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>{tText('所属里程碑')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={task.milestoneId ?? 'none'}
                    onValueChange={(value) =>
                      update({ milestoneId: value === 'none' ? null : value })
                    }
                  >
                    <DropdownMenuRadioItem value="none">{tText('无里程碑')}</DropdownMenuRadioItem>
                    {milestones.map((milestone) => (
                      <DropdownMenuRadioItem key={milestone.id} value={milestone.id}>
                        {milestone.title}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="flex min-h-9 items-center gap-2 px-2.5 py-1">
              <FieldLabel icon={Layers}>{tText('任务类型')}</FieldLabel>
              <select
                value={task.typeId ?? ''}
                aria-label={tText('任务类型')}
                onChange={(event) =>
                  update({ typeId: event.target.value === '' ? null : event.target.value })
                }
                className="h-7 min-w-0 flex-1 rounded-md border-0 bg-transparent px-0 text-right text-[12.5px] text-foreground/90 outline-none focus-visible:ring-0"
              >
                <option value="">{tText('无类型')}</option>
                {taskTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>
            </div>

            {((project?.estimateSystem ?? 'none') !== 'none' || task.estimate !== null) && (
              <div className="flex h-9 items-center gap-2 px-2.5">
                <FieldLabel icon={CircleDot}>{tText('估算')}</FieldLabel>
                <Input
                  value={estimateDraft}
                  aria-label={tText('估算')}
                  placeholder={
                    project?.estimateSystem === 'points'
                      ? tText('点数')
                      : project?.estimateSystem === 'categories'
                        ? tText('分类')
                        : tText('工时')
                  }
                  onChange={(event) => setEstimateDraft(event.target.value)}
                  onBlur={() => {
                    const next = estimateDraft.trim() === '' ? null : estimateDraft.trim()
                    if (next !== (task.estimate ?? null)) update({ estimate: next })
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                  className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0 text-right text-[12.5px] text-foreground/90 shadow-none focus-visible:border-0 focus-visible:ring-0 dark:bg-transparent"
                />
              </div>
            )}

            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={CircleDot}>{t('状态')}</FieldLabel>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className={triggerClass}>
                    <span className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          'size-1.5 rounded-full',
                          STATUS_META[task.status].dotClass,
                        )}
                      />
                      {tText(STATUS_META[task.status].label)}
                    </span>
                    <ChevronDown className="size-3.5 text-muted-foreground/60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuLabel>{t('看板列')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={task.status}
                    onValueChange={(value) => update({ status: value as TaskStatus })}
                  >
                    {(['open', 'in_progress', 'review', 'completed'] as TaskStatus[]).map((status) => (
                      <DropdownMenuRadioItem key={status} value={status}>
                        {tText(STATUS_META[status].label)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={Flag}>{t('优先级')}</FieldLabel>
              <TaskPriorityField
                value={task.priority}
                onChange={(priority) => update({ priority })}
              />
            </div>

            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={Folder}>{t('项目')}</FieldLabel>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className={triggerClass}>
                    <span className="truncate">{project?.name ?? t('无项目')}</span>
                    <ChevronDown className="size-3.5 text-muted-foreground/60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuLabel>{t('移动到项目')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={task.projectId ?? 'none'}
                    onValueChange={(value) =>
                      update({ projectId: value === 'none' ? null : value })
                    }
                  >
                    <DropdownMenuRadioItem value="none">{t('无项目')}</DropdownMenuRadioItem>
                    {projects.map((candidate) => (
                      <DropdownMenuRadioItem key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={Eye}>{t('可见性')}</FieldLabel>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className={triggerClass}>
                    <span className="truncate">
                      {task.visibility === 'private' ? t('私有（仅参与者）') : t('工作区可见')}
                    </span>
                    <ChevronDown className="size-3.5 text-muted-foreground/60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuLabel>{t('任务可见性')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={task.visibility}
                    onValueChange={(value) =>
                      update({ visibility: value as 'workspace' | 'private' })
                    }
                  >
                    <DropdownMenuRadioItem value="workspace">{t('工作区可见')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="private">{t('私有（仅参与者）')}</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {task.visibility === 'private' && (
              <div className="flex h-9 items-center gap-2 px-2.5">
                <FieldLabel icon={Users}>{t('指定可见成员')}</FieldLabel>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className={triggerClass}>
                      <span className="truncate">
                        {visibleUserIds.length === 0
                          ? t('仅参与者')
                          : t('已选 {{n}} 人', { n: visibleUserIds.length })}
                      </span>
                      <ChevronDown className="size-3.5 text-muted-foreground/60" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuLabel>{t('额外可见成员')}</DropdownMenuLabel>
                    {users.map((candidate) => (
                      <DropdownMenuCheckboxItem
                        key={candidate.id}
                        checked={visibleUserIds.includes(candidate.id)}
                        onCheckedChange={(value) =>
                          update({
                            visibleUserIds:
                              value === true
                                ? [...visibleUserIds, candidate.id]
                                : visibleUserIds.filter((id) => id !== candidate.id),
                          })
                        }
                        onSelect={(event) => event.preventDefault()}
                      >
                        {candidate.name || candidate.username}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}

            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={UserRound}>{t('负责人')}</FieldLabel>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className={triggerClass}>
                    <span className="truncate">
                      {assignee !== null ? assignee.name || assignee.username : t('未分配')}
                    </span>
                    <ChevronDown className="size-3.5 text-muted-foreground/60" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuLabel>{t('指派负责人')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={task.assigneeId ?? 'none'}
                    onValueChange={(value) =>
                      update({ assigneeId: value === 'none' ? null : value })
                    }
                  >
                    <DropdownMenuRadioItem value="none">{t('未分配')}</DropdownMenuRadioItem>
                    {users.map((candidate) => (
                      <DropdownMenuRadioItem key={candidate.id} value={candidate.id}>
                        {candidate.name || candidate.username}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="flex h-9 items-center gap-2 px-2.5">
              <FieldLabel icon={CircleDot}>{t('认领')}</FieldLabel>
              <span className="flex min-w-0 flex-1 items-center justify-end gap-1 truncate text-right text-[12.5px] text-foreground/90">
                {claimerAgent !== null && (
                  <Bot className="size-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
                )}
                {claimerAgent !== null
                  ? claimerAgent.name
                  : claimer !== null
                    ? claimer.name || claimer.username
                    : t('无人认领')}
              </span>
              <Button
                variant="outline"
                size="xs"
                disabled={claimBusy}
                onClick={() => void toggleClaim()}
              >
                {claimedByMe ? t('释放任务') : t('认领任务')}
              </Button>
            </div>

            <div className="flex min-h-9 items-center gap-2 px-2.5 py-1">
              <FieldLabel icon={Tags}>{t('标签')}</FieldLabel>
              <TaskTagsField tags={task.tags} onChange={(tags) => update({ tags })} />
            </div>

            <div className="flex min-h-9 items-start gap-2 px-2.5 py-1.5">
              <FieldLabel icon={Users}>{t('协作团队')}</FieldLabel>
              <TaskTeamField team={task.team} onChange={(team) => update({ team })} />
            </div>

            <div className="flex min-h-8 flex-wrap items-center gap-x-2 px-2.5 py-1 text-[11px] text-muted-foreground">
              <span>
                {t('上报人')}：{reporter !== null ? reporter.name || reporter.username : '—'}
              </span>
              <span>·</span>
              <span>v{task.version}</span>
              <span>·</span>
              <span>
                {t('阻塞')}：{task.blockers ?? 0}
              </span>
            </div>
          </div>

          <TaskAgentPanel task={task} agents={agents} experts={experts} onUpdate={update} />

          <TaskLocalRunPanel task={task} />

          {/* 关联卡片：上级卡片 + 子卡列表；支持从详情继续追加子卡。 */}
          <div className="mx-1.5 mt-3 rounded-lg border border-border/70 bg-background/35 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <Layers className="size-3.5" />
                {t('关联卡片')}
              </span>
              {onAddChild !== undefined && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => onAddChild(task)}
                >
                  <AddLinkedIcon className="size-3.5" />
                  {t('添加关联卡')}
                </Button>
              )}
            </div>

            {parentTask !== null && (
              <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px]">
                <span className="shrink-0 text-[10.5px] text-muted-foreground">
                  {t('上级卡片')}
                </span>
                <button
                  type="button"
                  disabled={onOpenRelated === undefined}
                  onClick={() => onOpenRelated?.(parentTask.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-accent/55 disabled:cursor-default"
                >
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      STATUS_META[parentTask.status].dotClass,
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">{parentTask.title}</span>
                </button>
                <button
                  type="button"
                  onClick={() => update({ parentId: null })}
                  className="shrink-0 rounded px-1 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  {t('解除关联')}
                </button>
              </div>
            )}

            {childTasks.length > 0 ? (
              <ul className="mt-1.5 flex flex-col gap-1">
                {childTasks.map((child) => (
                  <li key={child.id}>
                    <button
                      type="button"
                      disabled={onOpenRelated === undefined}
                      onClick={() => onOpenRelated?.(child.id)}
                      className="flex w-full items-center gap-1.5 rounded-md px-1 py-1 text-left text-[11.5px] transition-colors hover:bg-accent/55 disabled:cursor-default"
                    >
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          STATUS_META[child.status].dotClass,
                        )}
                      />
                      <span
                        className={cn(
                          'min-w-0 flex-1 truncate',
                          child.status === 'completed' &&
                            'text-muted-foreground line-through decoration-1',
                        )}
                      >
                        {child.title}
                      </span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {tText(STATUS_META[child.status].label)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : parentTask === null ? (
              <p className="mt-1.5 text-[11px] text-muted-foreground/70">
                {t('暂无关联子卡')}
              </p>
            ) : null}
          </div>


          <TaskNotesField value={notes} onChange={setNotes} onBlur={commitNotes} />

          <TaskAcceptancePanel task={task} />

          <EntityLinksPanel
            uri={scopedTaskUri(workspaceId, task.id, projects.find((project) => project.id === task.projectId) ?? null)}
            title={task.title}
            className="mx-1.5"
          />

          <TaskActivityPanel task={task} workspaceId={workspaceId} />
        </div>
      </ScrollArea>

      <div className="flex h-11 shrink-0 items-center justify-between border-t border-border/70 px-2">
        <Button
          variant="ghost"
          size="xs"
          className="gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => {
            dispatch(todoActions.deleteRequested(task.id))
            onClose()
          }}
        >
          <Trash2 className="size-3.5" />
          {t('删除任务')}
        </Button>
      </div>
    </aside>
  )
}
