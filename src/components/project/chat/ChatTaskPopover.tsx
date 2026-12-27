/**
 * 右侧任务栏上方的展开卡片：Problem / Context / Deliverables & Acceptance。
 * 展示任务卡备注与所属提案信息，并可直接把任务卡添加到当前对话。
 */
import { motion } from 'motion/react'
import { Check, Plus, X } from 'lucide-react'
import { AddLinkedIcon } from '@/components/AddLinkedIcon'
import { MarkdownView } from '@/components/MarkdownView'
import { Button } from '@/components/ui/button'
import type { Proposal } from '@/domain/proposal'
import type { Task } from '@/domain/task'
import { useT } from '@/i18n'
import { PRIORITY_META, STATUS_META } from '@/lib/taskMeta'

/** 展开提案卡片属性。 */
export interface ChatTaskPopoverProps {
  /** 当前展开的任务卡。 */
  task: Task
  /** 任务所属提案（没有时为 null）。 */
  proposal: Proposal | null
  /** 所属项目名。 */
  projectName: string
  /** 所属 Area 名称。 */
  areaName: string
  /** 是否已添加到当前对话。 */
  attached: boolean
  /** 把任务卡添加到对话。 */
  onAttach: (id: string) => void
  /** 以当前任务卡为父卡添加关联子卡。 */
  onAddChild?: (task: Task) => void
  /** 关闭浮层。 */
  onClose: () => void
}

/** 浮在右侧任务栏上方的展开卡片。 */
export function ChatTaskPopover({
  task,
  proposal,
  projectName,
  areaName,
  attached,
  onAttach,
  onAddChild,
  onClose,
}: ChatTaskPopoverProps) {
  const { t, tText } = useT()

  const contextLines = [
    t('项目：{{value}}', {
      value: `${projectName}${areaName.length > 0 ? ` · ${areaName}` : ''}`,
    }),
    t('状态：{{status}} · 优先级：{{priority}}', {
      status: tText(STATUS_META[task.status].label),
      priority: tText(PRIORITY_META[task.priority].label),
    }),
  ]
  if (task.tags.length > 0) contextLines.push(t('标签：{{tags}}', { tags: task.tags.join(' / ') }))
  if (proposal !== null) {
    contextLines.push(
      t('提案：{{title}}', { title: proposal.title }),
      proposal.goal.trim().length > 0
        ? t('提案目标：{{goal}}', { goal: proposal.goal.trim() })
        : t('暂无提案目标'),
    )
  }
  if (task.team.length > 0) {
    contextLines.push(
      t('Team：{{value}}', {
        value: task.team
          .map(
            (member) =>
              `${member.role}: ${member.assignee}${member.kind === 'agent' ? ` (agent${member.modelId !== null ? ` · ${member.modelId}` : ''})` : ''}`,
          )
          .join('；'),
      }),
    )
  }

  const notes = task.notes.trim()

  return (
    <motion.aside
      initial={{ opacity: 0, y: -4, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -3, scale: 0.98 }}
      transition={{ duration: 0.14 }}
      aria-label={proposal !== null ? 'Proposal Task Card' : 'Task Card'}
      className="absolute top-[6.25rem] right-3 z-30 w-72 overflow-hidden rounded-2xl border border-border/90 bg-card p-3 text-card-foreground shadow-xl"
    >
      <div className="flex items-center gap-2 border-b border-dashed border-border/70 pb-2">
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold">
          {proposal !== null ? 'Proposal Task Card' : 'Task Card'}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('收起提案卡片')}
          className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      </div>

      <div className="mt-2 flex max-h-[46vh] flex-col gap-2.5 overflow-y-auto">
        <section>
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-foreground/90">
            <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-primary/40 text-[9px] text-primary">
              1
            </span>
            {t('问题 Problem')}
          </p>
          <p className="mt-1 pl-5 text-[10.5px] leading-4 break-words text-muted-foreground">
            {task.title}
          </p>
        </section>

        <section>
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-foreground/90">
            <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-primary/40 text-[9px] text-primary">
              2
            </span>
            {t('上下文 Context')}
          </p>
          <div className="mt-1 flex flex-col gap-0.5 pl-5 text-[10.5px] leading-4 text-muted-foreground">
            {contextLines.map((line, index) => (
              <p key={index} className="break-words">
                · {line}
              </p>
            ))}
          </div>
        </section>

        <section>
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-foreground/90">
            <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-primary/40 text-[9px] text-primary">
              3
            </span>
            {t('待完成内容 Deliverables & Acceptance')}
          </p>
          {notes.length > 0 ? (
            <div className="mt-1 ml-5 rounded-lg border border-border/60 bg-muted/20 px-2 py-1.5">
              <MarkdownView markdown={notes} className="text-[10.5px] leading-4" />
            </div>
          ) : (
            <div className="mt-1 flex flex-col gap-0.5 pl-5 text-[10.5px] leading-4 text-muted-foreground">
              <p>· {t('暂无备注；可在任务详情中补充上下文与验收标准。')}</p>
              <p>· {t('验收：状态更新为已完成，并留下提交记录')}</p>
              <p>· {t('协作：讨论与结论写回任务活动流')}</p>
            </div>
          )}
        </section>
      </div>

      <div className="mt-3 flex items-center gap-1.5 border-t border-dashed border-border/70 pt-2.5">
        <Button
          size="xs"
          className="flex-1 gap-1"
          disabled={attached}
          onClick={() => onAttach(task.id)}
        >
          {attached ? <Check className="size-3" /> : <Plus className="size-3" />}
          {attached ? t('已添加到对话') : t('添加到对话')}
        </Button>
        {onAddChild !== undefined && (
          <Button
            size="xs"
            variant="outline"
            className="gap-1"
            onClick={() => onAddChild(task)}
          >
            <AddLinkedIcon className="size-3.5" />
            {t('添加关联卡')}
          </Button>
        )}
        <Button size="xs" variant="outline" onClick={onClose}>
          {t('关闭')}
        </Button>
      </div>
    </motion.aside>
  )
}
