/**
 * 项目看板卡片与头部小型展示组件（从 ProjectPage 抽离）。
 */
import type { DragEvent as ReactDragEvent } from 'react'
import { motion } from 'motion/react'
import { CalendarDays, Flag, Link2, MoreHorizontal, Pin } from 'lucide-react'
import { AddLinkedIcon } from '@/components/AddLinkedIcon'
import { TaskClickCount } from '@/components/TaskClickCount'
import { TaskContextMenu } from '@/components/TaskContextMenu'
import { TaskPeople } from '@/components/TaskPeople'
import { TaskPiDispatchBadge } from '@/components/TaskPiDispatchBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useT } from '@/i18n'
import { formatDueDate } from '@/domain/date'
import { customFieldAppliesToType, formatCustomFieldValue } from '@/domain/customField'
import { tagMeta } from '@/domain/tags'
import { isOverdue, type Task, type TaskStatus } from '@/domain/task'
import { useProjectFieldMeta } from '@/hooks/useProjectFieldMeta'
import { PRIORITY_META } from '@/lib/taskMeta'
import { copyToClipboard, taskMarkdownLink } from '@/lib/taskLink'
import { cn } from '@/lib/utils'
import { useAppSelector } from '@/store/hooks'
import { selectWorkspaceId } from '@/store/workspaceSelectors'

/** 看板列定义：待办 → 进行中 → Review 待评审 → 已完成。 */
export const COLUMNS: Array<{ status: TaskStatus; label: string }> = [
  { status: 'open', label: '待办' },
  { status: 'in_progress', label: '进行中' },
  { status: 'review', label: 'Review 待评审' },
  { status: 'completed', label: '已完成' },
]

/** 已完成列默认只渲染最近的 20 张卡片，避免大量完成项拖慢看板。 */
export const DONE_PREVIEW = 20

/** 看板卡片：勾选完成、右键菜单、拖拽换列，视觉参照 Tiny-Todo 的任务行。 */
export function KanbanCard({
  task,
  dragging,
  onOpen,
  onMove,
  onToggle,
  onDragStart,
  onDragEnd,
  onAddChild,
}: {
  task: Task
  dragging: boolean
  onOpen: (id: string) => void
  onMove: (task: Task, status: TaskStatus) => void
  onToggle: (task: Task, completed: boolean) => void
  onDragStart: (task: Task, event: ReactDragEvent<HTMLDivElement>) => void
  onDragEnd: () => void
  /** 以当前卡片为父卡添加关联子卡（自动写入 parentId）。 */
  onAddChild?: (task: Task) => void
}) {
  const { lang, t, tText } = useT()
  const priority = PRIORITY_META[task.priority]
  const overdue = isOverdue(task)
  const done = task.status === 'completed'
  const workspaceId = useAppSelector(selectWorkspaceId)
  const { taskTypeById, customFields, userName } = useProjectFieldMeta(task.projectId)
  const taskType = task.typeId ? taskTypeById.get(task.typeId) : undefined
  const displayFields = customFields
    .filter((field) => {
      if (!customFieldAppliesToType(field, task.typeId)) return false
      const value = task.customFields?.[field.id]
      if (value === null || value === undefined) return false
      if (typeof value === 'string' && value.trim().length === 0) return false
      if (Array.isArray(value) && value.length === 0) return false
      return true
    })
    .slice(0, 2)

  return (
    <TaskContextMenu task={task}>
      <div
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(event) => onDragStart(task, event)}
        onDragEnd={onDragEnd}
        onClick={() => onOpen(task.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onOpen(task.id)
          }
        }}
        className="cursor-grab rounded-xl active:cursor-grabbing focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
      >
        <motion.div
          layout="position"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: dragging ? 0.45 : 1, y: 0 }}
          exit={{ opacity: 0, x: -6, transition: { duration: 0.12 } }}
          transition={{
            duration: 0.18,
            layout: { type: 'spring', stiffness: 500, damping: 40 },
          }}
          className="group/card flex items-start gap-1.5 rounded-xl border border-border/70 bg-card p-2 transition-all hover:border-border hover:shadow-sm"
        >
          <Checkbox
            checked={done}
            aria-label={
              done
                ? t('取消完成 {{title}}', { title: task.title })
                : t('完成 {{title}}', { title: task.title })
            }
            style={!done ? { borderColor: priority.color } : undefined}
            className="mt-0.5 size-4 shrink-0 rounded-full border-[1.5px] border-input/80 shadow-none"
            onClick={(event) => event.stopPropagation()}
            onCheckedChange={(checked) => onToggle(task, checked === true)}
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-1">
              {task.pinned && (
                <Pin
                  aria-label={t('已置顶')}
                  className="mt-0.75 size-3 shrink-0 fill-primary/20 text-primary"
                />
              )}
              <Flag
                aria-label={tText(priority.label)}
                className="mt-0.75 size-3 shrink-0"
                style={{ color: priority.color, fill: priority.color }}
                strokeWidth={2.4}
              />
              <p
                className={cn(
                  'line-clamp-3 min-w-0 flex-1 text-[12.5px] leading-[1.4] break-words [overflow-wrap:anywhere]',
                  done && 'text-muted-foreground line-through decoration-1',
                )}
              >
                {task.title}
              </p>
              {onAddChild !== undefined && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('为 {{title}} 添加关联卡', { title: task.title })}
                  title={t('添加关联卡')}
                  className="-mt-1 size-6 shrink-0 text-muted-foreground/70 transition-colors hover:text-foreground"
                  onClick={(event) => {
                    event.stopPropagation()
                    onAddChild(task)
                  }}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <AddLinkedIcon className="size-3.5" />
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('移动 {{title}}', { title: task.title })}
                    className="-mt-1 -mr-1 size-6 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/card:opacity-100 focus-visible:opacity-100"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <MoreHorizontal className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40">
                  <DropdownMenuItem onSelect={() => onToggle(task, !done)}>
                    {done ? t('取消完成') : t('标记完成')}
                  </DropdownMenuItem>
                  <DropdownMenuLabel>{t('移动到')}</DropdownMenuLabel>
                  {COLUMNS.map((column) => (
                    <DropdownMenuItem
                      key={column.status}
                      disabled={column.status === task.status}
                      onSelect={() => onMove(task, column.status)}
                    >
                      {tText(column.label)}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuItem
                    onSelect={() => {
                      void copyToClipboard(taskMarkdownLink(task, workspaceId))
                    }}
                  >
                    <Link2 className="mr-1.5 size-3.5" />
                    {t('复制 Markdown 链接')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[10.5px] text-muted-foreground">
              {task.dueDate !== null && (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px whitespace-nowrap',
                    overdue ? 'bg-destructive/8 text-destructive' : 'bg-muted/60',
                  )}
                >
                  <CalendarDays className="size-3" />
                  {formatDueDate(task.dueDate, new Date(), lang)}
                </span>
              )}
              {taskType !== undefined && (
                <span className="inline-flex max-w-full shrink-0 items-center truncate rounded bg-muted/60 px-1.5 py-px text-[10px]">
                  {taskType.name}
                </span>
              )}
              {task.estimate !== null && task.estimate.length > 0 && (
                <span className="inline-flex shrink-0 items-center rounded bg-muted/60 px-1.5 py-px text-[10px] tabular-nums">
                  {task.estimate}
                </span>
              )}
              {displayFields.map((field) => (
                <span
                  key={field.id}
                  title={`${field.name}: ${formatCustomFieldValue(field, task.customFields?.[field.id], userName)}`}
                  className="inline-flex max-w-full shrink-0 items-center truncate rounded bg-primary/5 px-1.5 py-px text-[10px] text-primary"
                >
                  {field.name}: {formatCustomFieldValue(field, task.customFields?.[field.id], userName)}
                </span>
              ))}
              {task.tags.slice(0, 2).map((tag) => {
                const meta = tagMeta(tag)
                return (
                  <Badge
                    key={tag}
                    variant="outline"
                    title={tag}
                    className="h-4.25 max-w-full truncate rounded-md border-border/80 px-1.5 text-[10px] font-normal text-muted-foreground"
                  >
                    {meta !== null ? `${meta.emoji} ${tag}` : tag}
                  </Badge>
                )
              })}
              <TaskClickCount task={task} className="ml-auto" />
              <TaskPiDispatchBadge task={task} />
            </div>

            <TaskPeople task={task} className="mt-1.5 w-full justify-end" />
          </div>
        </motion.div>
      </div>
    </TaskContextMenu>
  )
}

/** 项目进度圆环：与 Things 的项目标题图标一致。 */
export function ProgressRing({ value }: { value: number }) {
  const radius = 9
  const circumference = 2 * Math.PI * radius
  const clamped = Math.min(1, Math.max(0, value))
  return (
    <svg viewBox="0 0 24 24" className="size-5.5 shrink-0 -rotate-90 text-primary" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.18}
        strokeWidth={2.5}
      />
      <circle
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - clamped)}
        strokeLinecap="round"
        className="text-primary"
      />
    </svg>
  )
}

/** 摘要指标：数字在前、标签在后的一行文本。 */
export function Stat({ label, value, accent }: { label: string; value: number; accent?: string }) {
  return (
    <span className="flex items-baseline gap-1">
      <span
        className={cn('text-[13.5px] font-semibold tabular-nums', accent ?? 'text-foreground')}
      >
        {value}
      </span>
      {label}
    </span>
  )
}

