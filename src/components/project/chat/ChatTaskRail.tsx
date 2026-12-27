/**
 * Chat 页面右侧栏：环境状态条、Proposals / Tasks 标签、可拖拽任务卡片与展开卡片浮层。
 *
 * 参照 Tiny-Agentic-Working-Plane 的 ChatTaskRail；任务卡可拖入输入区或点击 + 关联到对话，
 * 展开浮层展示任务备注（Problem / Context / Deliverables & Acceptance）与所属提案。
 */
import { useState, type DragEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Check, GripVertical, Maximize2, Plus } from 'lucide-react'
import { AddLinkedIcon } from '@/components/AddLinkedIcon'
import { recordTaskClick, recordTaskRead } from '@/api/taskEngagement'
import { ChatTaskPopover } from './ChatTaskPopover'
import { CardStack } from '@/components/CardStack'
import { TaskClickCount } from '@/components/TaskClickCount'
import { TaskPeople } from '@/components/TaskPeople'
import { groupIntoStacks } from '@/domain/cardStack'
import { proposalProgress, type Proposal } from '@/domain/proposal'
import { sortTasks, type Task } from '@/domain/task'
import { useT } from '@/i18n'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { cn } from '@/lib/utils'
import { useAppDispatch } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'

/** 右侧栏当前标签。 */
export type ChatRailTab = 'proposals' | 'tasks'

/** 右侧任务栏属性。 */
export interface ChatTaskRailProps {
  /** 所属项目名。 */
  projectName: string
  /** 所属 Area 名称。 */
  areaName: string
  /** 项目内任务（可拖拽到输入区）。 */
  tasks: Task[]
  /** 项目内提案（用于卡片标题与聚合进度）。 */
  proposals: Proposal[]
  /** 已关联到当前对话的任务 id。 */
  attachedTaskIds: string[]
  /** 当前标签：Proposals 或 Tasks。 */
  activeTab: ChatRailTab
  /** 切换标签。 */
  onTabChange: (tab: ChatRailTab) => void
  /** 把任务附加到对话输入区。 */
  onAttachTask: (id: string) => void
  /** 去 Board 看板新建任务。 */
  onSwitchBoard: () => void
  /** 以任务卡为父卡添加关联子卡。 */
  onAddChildTask?: (task: Task) => void
  /** 关联卡片堆的展开集合（按顶层父卡 id）。 */
  expandedStackIds?: ReadonlySet<string>
  onToggleStack?: (rootId: string, next: boolean) => void
}

/** 按任务状态估算卡片进度（无提案归属时用于视觉展示）。 */
function progressForTask(task: Task): number {
  if (task.status === 'completed') return 100
  if (task.status === 'in_progress') return 60
  return task.pinned ? 35 : 25
}

/** 任务卡上的小标签。 */
function MiniTag({ children, tone }: { children: string; tone?: 'accent' | 'muted' }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 max-w-28 shrink-0 items-center truncate rounded-md border px-1.5 text-[10px]',
        tone === 'accent'
          ? 'border-primary/30 bg-primary/8 text-primary'
          : 'border-border/80 bg-background/60 text-muted-foreground',
      )}
    >
      {children}
    </span>
  )
}

/** 可拖拽任务卡：支持拖到输入区、点击展开浮层、悬停添加到对话。 */
function RailTaskCard({
  task,
  proposal,
  progress,
  expanded,
  attached,
  onToggleExpand,
  onAttachTask,
  onAddChild,
}: {
  task: Task
  proposal: Proposal | null
  progress: number
  expanded: boolean
  attached: boolean
  onToggleExpand: () => void
  onAttachTask: (id: string) => void
  onAddChild?: (task: Task) => void
}) {
  const { t, tText } = useT()
  const priority = PRIORITY_META[task.priority]
  const status = STATUS_META[task.status]

  const handleDragStart = (event: DragEvent<HTMLDivElement>): void => {
    event.dataTransfer.setData('text/task-id', task.id)
    event.dataTransfer.setData('text/plain', task.id)
    event.dataTransfer.effectAllowed = 'copy'
  }

  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={handleDragStart}
      onClick={onToggleExpand}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onToggleExpand()
        }
      }}
      className={cn(
        'group cursor-grab rounded-2xl border bg-card p-2.5 text-left shadow-xs transition-all hover:border-border hover:shadow-md active:cursor-grabbing focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none',
        expanded || attached ? 'border-primary/45 ring-2 ring-primary/10' : 'border-border/80',
      )}
    >
      <div className="flex items-start gap-2">
        <GripVertical className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/45" />
        <div className="min-w-0 flex-1">
          <p
            className="truncate text-[9.5px] font-medium tracking-[0.08em] text-muted-foreground/70 uppercase"
            title={proposal !== null ? proposal.title : undefined}
          >
            {proposal !== null ? 'Proposal Task Card' : 'Task Card'}
          </p>
          <p
            title={task.title}
            className="mt-0.5 line-clamp-2 text-[12.5px] leading-4.5 font-medium break-words"
          >
            {task.title}
          </p>
          {proposal !== null && (
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground/75" title={proposal.title}>
              {proposal.title}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {onAddChild !== undefined && (
            <button
              type="button"
              aria-label={t('为 {{title}} 添加关联卡', { title: task.title })}
              title={t('添加关联卡')}
              onClick={(event) => {
                event.stopPropagation()
                onAddChild(task)
              }}
              className="flex size-5 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-primary/10 hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              <AddLinkedIcon className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            aria-label={
              attached
                ? t('已添加到对话')
                : t('添加任务到对话 {{title}}', { title: task.title })
            }
            title={attached ? t('已添加到对话') : t('添加到对话')}
            disabled={attached}
            onClick={(event) => {
              event.stopPropagation()
              onAttachTask(task.id)
            }}
            className={cn(
              'flex size-5 items-center justify-center rounded-md text-muted-foreground/55 transition-all hover:bg-primary/10 hover:text-primary focus-visible:opacity-100 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-primary',
              attached ? 'text-primary opacity-100' : 'opacity-0 group-hover:opacity-100',
            )}
          >
            {attached ? <Check className="size-3" /> : <Plus className="size-3" />}
          </button>
          <button
            type="button"
            aria-label={
              expanded
                ? t('收起提案 {{title}}', { title: task.title })
                : t('展开提案 {{title}}', { title: task.title })
            }
            title={expanded ? t('收起提案') : t('展开提案')}
            onClick={(event) => {
              event.stopPropagation()
              onToggleExpand()
            }}
            className="flex size-5 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
          >
            <Maximize2 className="size-3" />
          </button>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1 pl-5.5">
        <MiniTag tone="accent">{tText(status.label)}</MiniTag>
        <MiniTag>{tText(priority.label).replace(/优先级$/, '')}</MiniTag>
        {task.tags.slice(0, 2).map((tag) => (
          <MiniTag key={tag}>{tag}</MiniTag>
        ))}
        <TaskClickCount task={task} className="ml-auto pl-1" />
      </div>

      <div className="mt-2 flex items-center gap-2 pl-5.5">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              'h-full rounded-full transition-all',
              progress >= 100 ? 'bg-emerald-500/80' : 'bg-primary/75',
            )}
            style={{ width: `${progress}%` }}
          />
        </div>
        <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">
          {progress}%
        </span>
      </div>

      <TaskPeople task={task} className="mt-1.5 w-full justify-end" />
    </div>
  )
}

/** Chat 右侧任务 / 提案栏。 */
export function ChatTaskRail({
  projectName,
  areaName,
  tasks,
  proposals,
  attachedTaskIds,
  activeTab,
  onTabChange,
  onAttachTask,
  onSwitchBoard,
  onAddChildTask,
  expandedStackIds,
  onToggleStack,
}: ChatTaskRailProps) {
  const { t } = useT()
  const dispatch = useAppDispatch()
  // 卡片浮层默认关闭（示意图中的展开只是展示，不是默认状态）；点击卡片 / 展开按钮才显示。
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null)
  const [internalExpandedStacks, setInternalExpandedStacks] = useState<Set<string>>(
    () => new Set(),
  )
  const expandedStacks = expandedStackIds ?? internalExpandedStacks
  const toggleStack = (rootId: string, next: boolean): void => {
    if (onToggleStack !== undefined) {
      onToggleStack(rootId, next)
      return
    }
    setInternalExpandedStacks((current) => {
      const set = new Set(current)
      if (next) set.add(rootId)
      else set.delete(rootId)
      return set
    })
  }

  const sorted = sortTasks(tasks)
  const proposalMap = new Map(proposals.map((proposal) => [proposal.id, proposal]))
  const proposalPercent = (proposalId: string | null): number | null => {
    if (proposalId === null) return null
    const members = sorted.filter((task) => task.proposalId === proposalId)
    if (members.length === 0) return null
    return proposalProgress(members).percent
  }

  const activeTasks = sorted.filter((task) => task.status !== 'completed')
  const visibleTasks =
    activeTab === 'proposals' ? (activeTasks.length > 0 ? activeTasks : sorted.slice(0, 3)) : sorted
  const expandedTask =
    expandedTaskId === null ? undefined : sorted.find((task) => task.id === expandedTaskId)

  const toggleExpand = (taskId: string): void => {
    if (expandedTaskId === taskId) {
      setExpandedTaskId(null)
      return
    }
    setExpandedTaskId(taskId)
    // 展开任务卡浮层：记录一次 Human 点击与阅读（失败不阻塞浏览）。
    void recordTaskClick(taskId)
      .then((engagement) => {
        dispatch(todoActions.engagementUpdated({ taskId, engagement }))
      })
      .catch(() => undefined)
    void recordTaskRead(taskId)
      .then((engagement) => {
        dispatch(todoActions.engagementUpdated({ taskId, engagement }))
      })
      .catch(() => undefined)
  }

  return (
    <aside className="relative flex w-[320px] shrink-0 flex-col overflow-hidden border-l border-border/60 bg-card/30">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border/60 px-3">
        {(['proposals', 'tasks'] as const).map((tab, index) => {
          const active = activeTab === tab
          return (
            <span key={tab} className="inline-flex items-center">
              {index > 0 && <span className="px-1 text-[11px] text-muted-foreground/35">/</span>}
              <button
                type="button"
                onClick={() => onTabChange(tab)}
                className={cn(
                  'relative inline-flex h-9 items-center px-1.5 text-[12px] transition-colors',
                  active
                    ? 'font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {tab === 'proposals' ? 'Proposals' : 'Tasks'}
                {active && (
                  <motion.span
                    layoutId="chat-rail-tab-underline"
                    className="absolute inset-x-1 -bottom-px h-[2px] rounded-full bg-primary"
                    transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                  />
                )}
              </button>
            </span>
          )
        })}
        <button
          type="button"
          aria-label={t('去 Board 看板新建任务')}
          title={t('去 Board 看板新建任务')}
          onClick={onSwitchBoard}
          className="ml-auto flex size-6 items-center justify-center rounded-lg border border-border/80 bg-background/60 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Plus className="size-3.5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2 pb-4">
        {visibleTasks.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border/75 px-4 py-8 text-center">
            <p className="text-[12px] font-medium text-foreground/80">{t('还没有任务卡')}</p>
            <p className="text-[11px] leading-4 text-muted-foreground">
              {t('去 Board 看板创建任务后，可拖拽到这里关联对话。')}
            </p>
            <button
              type="button"
              onClick={onSwitchBoard}
              className="mt-1 inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2.5 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <Plus className="size-3" />
              {t('去 Board 看板')}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {groupIntoStacks(visibleTasks).map((stack) => {
              const renderRailCard = (task: Task) => {
                const proposal =
                  task.proposalId !== null ? (proposalMap.get(task.proposalId) ?? null) : null
                const percent = proposalPercent(task.proposalId)
                const progress = percent !== null ? percent : progressForTask(task)
                return (
                  <RailTaskCard
                    key={task.id}
                    task={task}
                    proposal={proposal}
                    progress={progress}
                    expanded={expandedTaskId === task.id}
                    attached={attachedTaskIds.includes(task.id)}
                    onToggleExpand={() => toggleExpand(task.id)}
                    onAttachTask={onAttachTask}
                    onAddChild={onAddChildTask}
                  />
                )
              }
              return (
                <CardStack
                  key={`rail-stack:${stack.root.id}`}
                  stackId={`rail:${stack.root.id}`}
                  count={1 + stack.children.length}
                  expanded={expandedStacks.has(stack.root.id)}
                  onToggle={(next) => toggleStack(stack.root.id, next)}
                  front={renderRailCard(stack.root)}
                >
                  {stack.children.map(renderRailCard)}
                </CardStack>
              )
            })}
          </div>
        )}
      </div>

      <AnimatePresence>
        {expandedTask !== undefined && (
          <ChatTaskPopover
            key={expandedTask.id}
            task={expandedTask}
            proposal={
              expandedTask.proposalId !== null
                ? (proposalMap.get(expandedTask.proposalId) ?? null)
                : null
            }
            projectName={projectName}
            areaName={areaName}
            attached={attachedTaskIds.includes(expandedTask.id)}
            onAttach={onAttachTask}
            onAddChild={onAddChildTask}
            onClose={() => setExpandedTaskId(null)}
          />
        )}
      </AnimatePresence>
    </aside>
  )
}
