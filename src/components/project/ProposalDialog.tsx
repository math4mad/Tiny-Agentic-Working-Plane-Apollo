/**
 * 新建 / 编辑 Proposal 弹层：标题、目标、状态与名下任务分配。
 */
import { useState } from 'react'
import { Check, Layers } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { createProposal, updateProposal } from '@/api/proposals'
import { updateTask } from '@/api/tasks'
import { useT } from '@/i18n'
import {
  PROPOSAL_STATUSES,
  type Proposal,
  type ProposalStatus,
} from '@/domain/proposal'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'
import type { Task } from '@/domain/task'
import { cn } from '@/lib/utils'
import { useAppDispatch } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'

/** 提案状态展示配置。 */
export const PROPOSAL_STATUS_META: Record<
  ProposalStatus,
  { label: string; badgeClass: string }
> = {
  backlog: { label: '长期计划', badgeClass: 'border-border/80 text-muted-foreground' },
  drafting: { label: '草拟中', badgeClass: 'border-sky-600/30 text-sky-600' },
  active: { label: '进行中', badgeClass: 'border-primary/30 text-primary' },
  done: { label: '已完成', badgeClass: 'border-emerald-600/30 text-emerald-600' },
  archived: { label: '已归档', badgeClass: 'border-border/70 text-muted-foreground/70' },
}

/** 提案弹层属性。 */
export interface ProposalDialogProps {
  projectId: string
  /** 传入 proposal 表示编辑，否则为新建。 */
  proposal?: Proposal
  /** 新建模式：作为该提案的关联子卡创建（自动写入 parentId 并继承状态）。 */
  parentProposal?: Proposal
  /** 当前项目的全部任务（用于选择归属）。 */
  tasks: Task[]
  onClose: () => void
  onSaved: () => void
}

/** 新建 / 编辑提案。 */
export function ProposalDialog({
  projectId,
  proposal,
  parentProposal,
  tasks,
  onClose,
  onSaved,
}: ProposalDialogProps) {
  const { t, tText } = useT()
  const dispatch = useAppDispatch()
  const [title, setTitle] = useState(proposal?.title ?? '')
  const [goal, setGoal] = useState(proposal?.goal ?? '')
  const [status, setStatus] = useState<ProposalStatus>(
    proposal?.status ?? parentProposal?.status ?? 'drafting',
  )
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(tasks.filter((task) => task.proposalId === proposal?.id).map((task) => task.id)),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const toggleTask = (id: string, checked: boolean): void => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const save = async (): Promise<void> => {
    const nextTitle = title.trim()
    if (nextTitle.length === 0) {
      setError(t('请输入提案标题'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const target: Proposal =
        proposal === undefined
          ? await createProposal({
              projectId,
              title: nextTitle,
              goal,
              status,
              parentId: parentProposal?.id ?? null,
            })
          : await updateProposal(
              proposal.id,
              { title: nextTitle, goal, status },
              proposal.version,
            )

      // 同步任务归属：勾选的归入当前提案，取消勾选的从当前提案解除。
      for (const task of tasks) {
        const shouldBelong = selectedIds.has(task.id)
        if (shouldBelong && task.proposalId !== target.id) {
          const updated = await updateTask(task.id, { proposalId: target.id })
          dispatch(todoActions.taskSynced(updated))
        } else if (!shouldBelong && task.proposalId === target.id) {
          const updated = await updateTask(task.id, { proposalId: null })
          dispatch(todoActions.taskSynced(updated))
        }
      }
      onSaved()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('保存失败'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={
        proposal === undefined
          ? parentProposal !== undefined
            ? t('添加子提案')
            : t('新建提案')
          : t('编辑提案')
      }
      subtitle={
        proposal === undefined && parentProposal !== undefined
          ? t('关联到「{{title}}」', { title: parentProposal.title })
          : t('把多个任务聚合成一张总卡片，完成度由名下任务实时推导')
      }
      widthClass="max-w-2xl"
      onClose={onClose}
      footer={
        <>
          {error !== null ? (
            <span className="mr-auto truncate text-[11.5px] text-destructive">{error}</span>
          ) : (
            <span className="mr-auto text-[11px] text-muted-foreground">
              {t('一个任务只能归属一张提案；已勾选 {{n}} 个任务', { n: selectedIds.size })}
            </span>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('取消')}
          </Button>
          <Button size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? t('保存中…') : proposal === undefined ? t('创建提案') : t('保存修改')}
          </Button>
        </>
      }
    >
      <div className="flex max-h-[64vh] flex-col gap-3 overflow-y-auto pr-1">
        {parentProposal !== undefined && proposal === undefined && (
          <div className="inline-flex max-w-full items-center gap-1.5 self-start rounded-full border border-primary/25 bg-primary/5 px-2 py-0.5 text-[11px] text-primary">
            <Layers className="size-3 shrink-0" />
            <span className="truncate">
              {t('将作为「{{title}}」的子卡创建并自动关联', { title: parentProposal.title })}
            </span>
          </div>
        )}
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('提案标题')}
          <Input
            autoFocus
            value={title}
            onChange={(event) => {
              setTitle(event.target.value)
              setError(null)
            }}
            placeholder={t('例如：Proposals 聚合卡片迭代')}
            aria-label={t('提案标题')}
            className="h-9 text-[13px]"
          />
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_12rem]">
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('提案目标')}
            <textarea
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder={t('一句话说清这个提案要达成的中心目标…')}
              aria-label={t('提案目标')}
              rows={3}
              className="min-h-20 w-full resize-none rounded-lg border border-border/70 bg-background/60 px-2.5 py-2 text-[12px] leading-5 text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('提案状态')}
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value as ProposalStatus)}
              aria-label={t('提案状态')}
              className="h-8 rounded-lg border border-border/70 bg-background/60 px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              {PROPOSAL_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {tText(PROPOSAL_STATUS_META[item].label)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div>
          <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
            {t('包含的任务')}
          </p>
          {tasks.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border/70 px-3 py-4 text-center text-[11.5px] text-muted-foreground">
              {t('当前项目还没有任务。可先创建提案，稍后在任务表单或详情中关联。')}
            </p>
          ) : (
            <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto rounded-lg border border-border/70 bg-background/35 p-1.5">
              {tasks.map((task) => {
                const checked = selectedIds.has(task.id)
                const otherProposal = task.proposalId !== null && task.proposalId !== proposal?.id
                const priority = PRIORITY_META[task.priority]
                return (
                  <li key={task.id}>
                    <label
                      className={cn(
                        'flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-[12px] transition-colors hover:bg-accent/50',
                        checked && 'bg-primary/5',
                      )}
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(value) => toggleTask(task.id, value === true)}
                        aria-label={t('选择任务 {{title}}', { title: task.title })}
                      />
                      <span
                        className="size-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: priority.color }}
                      />
                      <span className="min-w-0 flex-1 truncate">{task.title}</span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {tText(STATUS_META[task.status].label)}
                      </span>
                      {otherProposal && (
                        <span className="shrink-0 rounded border border-border/70 px-1 text-[9.5px] text-muted-foreground/80">
                          {t('其他提案')}
                        </span>
                      )}
                      {checked && <Check className="size-3 shrink-0 text-primary" />}
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}
