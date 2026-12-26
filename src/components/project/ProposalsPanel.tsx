/**
 * Proposals 提案页签：把复杂任务聚合成总卡片。
 *
 * - 展示提案标题、目标、状态与实时聚合进度（已完成 / 全部任务 + 进度条 + 状态分布）；
 * - 每张提案卡片列出名下任务（实时来自 Redux 任务表），点击打开任务详情；
 * - 新建 / 编辑提案弹层可选择归属任务；删除提案保留任务并解除归属；
 * - 任务归属也可通过任务详情 / 任务表单大弹窗的「所属提案」选择器调整。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Flag, Layers, Pencil, Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TaskClickCount } from '@/components/TaskClickCount'
import { Modal } from '@/components/ui/modal'
import { deleteProposal } from '@/api/proposals'
import { EntityLinksPanel } from '@/components/links/EntityLinksPanel'
import { proposalEntityUri } from '@/domain/workingPlaneUri'
import { useT } from '@/i18n'
import {
  groupProposalsBySection,
  proposalProgress,
  type Proposal,
  type ProposalSectionId,
} from '@/domain/proposal'
import { sortTasks, type Task } from '@/domain/task'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import { cn } from '@/lib/utils'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'
import { selectAllTasks } from '@/store/todoSelectors'
import { selectWorkspaceId } from '@/store/workspaceSelectors'
import { ProposalDialog, PROPOSAL_STATUS_META } from './ProposalDialog'
import { ProposalLinkMenu } from './ProposalLinkMenu'

/** 分区标题（静态文案，已收录于 i18n 词典）。 */
const SECTION_LABEL: Record<ProposalSectionId, '进行中' | '长期' | '所有 task 完成'> = {
  'in-progress': '进行中',
  'long-term': '长期',
  'all-done': '所有 task 完成',
}

/** Proposals 页签属性。 */
export interface ProposalsPanelProps {
  projectId: string
  proposals: Proposal[]
  /** 是否已完成首次提案列表加载（避免深链未命中提示在加载前闪现）。 */
  proposalsLoaded?: boolean
  /** 当前 URL 选中的提案 id（`?proposal=<id>`）。 */
  selectedProposalId?: string | null
  /** 选中 / 定位某个提案并写入 URL。 */
  onSelectProposal?: (id: string) => void
  /** 清除 URL 中的提案选中参数。 */
  onClearProposal?: () => void
  onRefresh: () => void
  onOpenTask: (id: string) => void
}

/** Proposals 页签。 */
export function ProposalsPanel({
  projectId,
  proposals,
  proposalsLoaded = true,
  selectedProposalId = null,
  onSelectProposal,
  onClearProposal,
  onRefresh,
  onOpenTask,
}: ProposalsPanelProps) {
  const { t, tText } = useT()
  const dispatch = useAppDispatch()
  const workspaceId = useAppSelector(selectWorkspaceId)
  const allTasks = useAppSelector(selectAllTasks)
  const projectTasks = useMemo(
    () => allTasks.filter((task) => task.projectId === projectId),
    [allTasks, projectId],
  )
  const cardRefs = useRef(new Map<string, HTMLElement>())
  const tasksByProposal = useMemo(() => {
    const map = new Map<string, Task[]>()
    for (const task of projectTasks) {
      if (task.proposalId === null) continue
      const list = map.get(task.proposalId)
      if (list) list.push(task)
      else map.set(task.proposalId, [task])
    }
    for (const [id, list] of map) map.set(id, sortTasks(list))
    return map
  }, [projectTasks])
  const sections = useMemo(
    () => groupProposalsBySection(proposals, tasksByProposal),
    [proposals, tasksByProposal],
  )

  const [dialog, setDialog] = useState<{ proposal?: Proposal } | null>(null)
  const [confirm, setConfirm] = useState<Proposal | null>(null)
  const [error, setError] = useState<string | null>(null)
  // 默认只展开「进行中」分区；其余分区折叠为标题，点击展开。
  const [expandedSections, setExpandedSections] = useState<Set<ProposalSectionId>>(
    () => new Set<ProposalSectionId>(['in-progress']),
  )
  // 每张提案卡内的任务集合默认折叠，点击卡片里的任务栏展开。
  const [expandedTaskLists, setExpandedTaskLists] = useState<Set<string>>(() => new Set())

  const toggleSection = (id: ProposalSectionId): void => {
    setExpandedSections((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleTaskList = (proposalId: string): void => {
    setExpandedTaskLists((current) => {
      const next = new Set(current)
      if (next.has(proposalId)) next.delete(proposalId)
      else next.add(proposalId)
      return next
    })
  }

  // 深链 / 点击选中提案时：若其所在分区折叠则先展开，再滚动到对应卡片。
  useEffect(() => {
    if (selectedProposalId === null) return
    const section = sections.find((entry) =>
      entry.proposals.some((proposal) => proposal.id === selectedProposalId),
    )
    if (section === undefined) return
    const sectionId = section.id
    setExpandedSections((current) => {
      if (current.has(sectionId)) return current
      const next = new Set(current)
      next.add(sectionId)
      return next
    })
  }, [selectedProposalId, sections])

  useEffect(() => {
    if (selectedProposalId === null) return
    const element = cardRefs.current.get(selectedProposalId)
    if (element !== undefined) {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [selectedProposalId, sections, expandedSections])

  const selectedMissing =
    proposalsLoaded &&
    selectedProposalId !== null &&
    !proposals.some((proposal) => proposal.id === selectedProposalId)

  const handleDelete = async (): Promise<void> => {
    if (confirm === null) return
    const target = confirm
    setConfirm(null)
    setError(null)
    try {
      await deleteProposal(target.id)
      // 删除提案会解除名下任务的 proposalId：重新拉取任务与提案以同步界面。
      dispatch(todoActions.loadRequested())
      onRefresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('删除提案失败'))
    }
  }

  return (
    <section className="mt-2 min-h-0 flex-1 overflow-y-auto px-5 pb-5">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-[20px] font-semibold tracking-[-0.01em]">
              <Layers className="size-5 text-primary/80" />
              {t('Proposals 提案')}
              <span className="text-[12px] font-normal text-muted-foreground tabular-nums">
                {proposals.length}
              </span>
            </h2>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
              {t('把复杂任务聚合成一张总卡片：完成度、当前任务与状态分布由名下任务实时推导。')}
            </p>
          </div>
          <Button size="sm" className="h-8 gap-1" onClick={() => setDialog({})}>
            <Plus className="size-3.5" />
            {t('新建提案')}
          </Button>
        </div>

        {error !== null && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
            <span className="min-w-0 flex-1 truncate">{error}</span>
            <Button
              variant="ghost"
              size="xs"
              className="text-destructive"
              onClick={() => setError(null)}
            >
              {t('关闭')}
            </Button>
          </div>
        )}

        {selectedMissing && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-400">
            <span className="min-w-0 flex-1">{t('链接中的提案不存在或已被删除')}</span>
            {onClearProposal !== undefined && (
              <Button variant="ghost" size="xs" onClick={onClearProposal}>
                {t('关闭')}
              </Button>
            )}
          </div>
        )}

        {proposals.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border/70 px-4 py-12 text-center">
            <Layers className="size-7 text-muted-foreground/40" />
            <p className="text-[13px] font-medium">{t('还没有提案')}</p>
            <p className="max-w-96 text-[11.5px] leading-5 text-muted-foreground">
              {t('创建提案把多个任务聚合成总卡片；也可以先在任务表单或任务详情中选择所属提案。')}
            </p>
            <Button size="sm" variant="outline" className="mt-1" onClick={() => setDialog({})}>
              <Plus className="size-3.5" />
              {t('新建提案')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {sections.map((section) => {
              if (section.proposals.length === 0) return null
              const expanded = expandedSections.has(section.id)
              const sectionLabel = t(SECTION_LABEL[section.id])
              return (
                <div
                  key={section.id}
                  data-proposal-section={section.id}
                  className="flex flex-col gap-2.5"
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={
                      expanded
                        ? t('收起分区 {{title}}', { title: sectionLabel })
                        : t('展开分区 {{title}}', { title: sectionLabel })
                    }
                    onClick={() => toggleSection(section.id)}
                    className="flex w-full items-center gap-1.5 rounded-lg px-1 py-1 text-left text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
                  >
                    {expanded ? (
                      <ChevronDown className="size-3.5 shrink-0" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0" />
                    )}
                    <h3 className="text-[13px] font-semibold">{sectionLabel}</h3>
                    <span className="rounded-md border border-border/70 bg-background/60 px-1.5 text-[10px] tabular-nums">
                      {section.proposals.length}
                    </span>
                  </button>

                  {expanded && (
                    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                      {section.proposals.map((proposal) => {
                        const linkedTasks = tasksByProposal.get(proposal.id) ?? []
                        const progress = proposalProgress(linkedTasks)
                        const statusMeta = PROPOSAL_STATUS_META[proposal.status]
                        const selected = selectedProposalId === proposal.id
                        const tasksExpanded = expandedTaskLists.has(proposal.id)
                        return (
                          <article
                            key={proposal.id}
                            data-proposal-id={proposal.id}
                            data-proposal-selected={selected ? 'true' : undefined}
                            aria-current={selected ? 'true' : undefined}
                            tabIndex={0}
                            ref={(element) => {
                              if (element === null) cardRefs.current.delete(proposal.id)
                              else cardRefs.current.set(proposal.id, element)
                            }}
                            onClick={() => onSelectProposal?.(proposal.id)}
                            onKeyDown={(event) => {
                              if (
                                event.target === event.currentTarget &&
                                (event.key === 'Enter' || event.key === ' ')
                              ) {
                                event.preventDefault()
                                onSelectProposal?.(proposal.id)
                              }
                            }}
                            className={cn(
                              'flex min-w-0 cursor-pointer flex-col rounded-2xl border bg-card/85 p-4 shadow-xs transition-all focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none',
                              selected
                                ? 'border-primary/55 ring-2 ring-primary/15'
                                : 'border-border/70 hover:border-border hover:shadow-sm',
                            )}
                          >
                            <div className="flex items-start gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <h3 className="min-w-0 truncate text-[14px] font-semibold">
                                    {proposal.title}
                                  </h3>
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      'h-4.5 shrink-0 rounded-md px-1.5 text-[10px] font-normal',
                                      statusMeta.badgeClass,
                                    )}
                                  >
                                    {tText(statusMeta.label)}
                                  </Badge>
                                  <span className="shrink-0 text-[10px] text-muted-foreground/60">
                                    v{proposal.version}
                                  </span>
                                </div>
                                <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-muted-foreground">
                                  {proposal.goal.trim().length > 0
                                    ? proposal.goal
                                    : t('暂无目标说明')}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-0.5">
                                <ProposalLinkMenu proposal={proposal} workspaceId={workspaceId} />
                                <button
                                  type="button"
                                  title={t('编辑提案')}
                                  aria-label={t('编辑提案 {{title}}', { title: proposal.title })}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    setDialog({ proposal })
                                  }}
                                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
                                >
                                  <Pencil className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title={t('删除提案')}
                                  aria-label={t('删除提案 {{title}}', { title: proposal.title })}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    setConfirm(proposal)
                                  }}
                                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground/50 transition-colors hover:bg-destructive/10 hover:text-destructive"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </div>
                            </div>

                            {selected && (
                              <div
                                className="mt-2"
                                onClick={(event) => event.stopPropagation()}
                              >
                                <EntityLinksPanel
                                  uri={proposalEntityUri(workspaceId, proposal.id)}
                                  title={proposal.title}
                                  compact
                                />
                              </div>
                            )}

                            {/* 聚合进度 */}
                            <div className="mt-3 rounded-xl border border-border/60 bg-background/45 p-2.5">
                              <div className="flex items-baseline justify-between gap-2 text-[11px]">
                                <span className="text-muted-foreground">
                                  {t('已完成 {{done}} / {{total}}', {
                                    done: progress.done,
                                    total: progress.total,
                                  })}
                                </span>
                                <span className="font-semibold tabular-nums">
                                  {progress.percent}%
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted/80">
                                <div
                                  className="h-full rounded-full bg-primary transition-all"
                                  style={{ width: `${progress.percent}%` }}
                                />
                              </div>
                              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
                                <span>
                                  {tText(STATUS_META.open.label)} {progress.todo}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {tText(STATUS_META.in_progress.label)} {progress.inProgress}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {tText(STATUS_META.review.label)} {progress.review}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {tText(STATUS_META.completed.label)} {progress.done}
                                </span>
                              </div>
                            </div>

                            {/* 名下任务（默认折叠，点击任务栏展开） */}
                            {linkedTasks.length === 0 ? (
                              <p className="mt-3 rounded-xl border border-dashed border-border/60 px-3 py-4 text-center text-[11px] leading-5 text-muted-foreground">
                                {t('还没有任务归属此提案。点击编辑提案勾选任务，或在任务表单 / 详情中选择所属提案。')}
                              </p>
                            ) : (
                              <div className="mt-3">
                                <button
                                  type="button"
                                  aria-expanded={tasksExpanded}
                                  aria-label={
                                    tasksExpanded ? t('收起任务列表') : t('展开任务列表')
                                  }
                                  title={tasksExpanded ? t('收起任务列表') : t('展开任务列表')}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    toggleTaskList(proposal.id)
                                  }}
                                  className="flex w-full items-center gap-1.5 rounded-lg border border-border/60 bg-background/40 px-2 py-1.5 text-left text-[11px] text-muted-foreground transition-colors hover:bg-accent/55 hover:text-foreground"
                                >
                                  {tasksExpanded ? (
                                    <ChevronDown className="size-3 shrink-0" />
                                  ) : (
                                    <ChevronRight className="size-3 shrink-0" />
                                  )}
                                  <span>{t('名下任务 {{n}}', { n: linkedTasks.length })}</span>
                                </button>
                                {tasksExpanded && (
                                  <ul className="mt-1.5 flex flex-col gap-1">
                                    {linkedTasks.map((task) => {
                                      const priority = PRIORITY_META[task.priority]
                                      return (
                                        <li key={task.id}>
                                          <button
                                            type="button"
                                            onClick={(event) => {
                                              event.stopPropagation()
                                              onOpenTask(task.id)
                                            }}
                                            className="group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-accent/55"
                                          >
                                            <span
                                              className={cn(
                                                'size-1.5 shrink-0 rounded-full',
                                                STATUS_META[task.status].dotClass,
                                              )}
                                            />
                                            <Flag
                                              className="size-3 shrink-0"
                                              style={{
                                                color: priority.color,
                                                fill: priority.color,
                                              }}
                                            />
                                            <span
                                              className={cn(
                                                'min-w-0 flex-1 truncate',
                                                task.status === 'completed' &&
                                                  'text-muted-foreground line-through decoration-1',
                                              )}
                                            >
                                              {task.title}
                                            </span>
                                            <TaskClickCount task={task} className="shrink-0" />
                                            <span className="shrink-0 text-[10px] text-muted-foreground">
                                              {tText(STATUS_META[task.status].label)}
                                            </span>
                                          </button>
                                        </li>
                                      )
                                    })}
                                  </ul>
                                )}
                              </div>
                            )}
                          </article>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {dialog !== null && (
        <ProposalDialog
          key={dialog.proposal?.id ?? 'new'}
          projectId={projectId}
          proposal={dialog.proposal}
          tasks={projectTasks}
          onClose={() => setDialog(null)}
          onSaved={onRefresh}
        />
      )}

      {confirm !== null && (
        <Modal
          title={t('删除提案')}
          subtitle={t('任务本身会保留，只是解除与提案的归属关系')}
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
            {t('确定删除提案「{{title}}」？名下任务会保留并解除归属。', {
              title: confirm.title,
            })}
          </p>
        </Modal>
      )}
    </section>
  )
}
