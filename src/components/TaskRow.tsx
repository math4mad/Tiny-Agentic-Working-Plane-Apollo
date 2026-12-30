/**
 * 任务行：列表中的最小单元，负责展示与勾选，不直接访问数据层。
 */
import { Flag, Pin } from 'lucide-react'
import { AddLinkedIcon } from '@/components/AddLinkedIcon'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { CopyTaskLink } from '@/components/CopyTaskLink'
import { TaskClickCount } from '@/components/TaskClickCount'
import { TaskContextMenu } from '@/components/TaskContextMenu'
import { TaskPeople } from '@/components/TaskPeople'
import { TaskPiDispatchBadge } from '@/components/TaskPiDispatchBadge'
import { useT } from '@/i18n'
import { formatDueDate } from '@/domain/date'
import { customFieldAppliesToType, formatCustomFieldValue } from '@/domain/customField'
import { tagMeta } from '@/domain/tags'
import { isOverdue, type Task } from '@/domain/task'
import { useProjectFieldMeta } from '@/hooks/useProjectFieldMeta'
import { PRIORITY_META } from '@/lib/taskMeta'
import { cn } from '@/lib/utils'
import { useAppSelector } from '@/store/hooks'
import { selectProjects, selectWorkspaceId } from '@/store/workspaceSelectors'

/** 任务行属性。 */
export interface TaskRowProps {
  task: Task
  selected: boolean
  onSelect: (id: string) => void
  onToggle: (task: Task, completed: boolean) => void
  /** 以当前任务为父卡添加关联子卡。 */
  onAddChild?: (task: Task) => void
}

/** 单条任务行：勾选、标题、备注、标签与到期日；右键打开完整操作菜单。 */
export function TaskRow({ task, selected, onSelect, onToggle, onAddChild }: TaskRowProps) {
  const { lang, t, tText } = useT()
  const completed = task.status === 'completed'
  const overdue = isOverdue(task, new Date())
  const projects = useAppSelector(selectProjects)
  const workspaceId = useAppSelector(selectWorkspaceId)
  const { taskTypeById, customFields, userName } = useProjectFieldMeta(task.projectId)
  const project = task.projectId
    ? (projects.find((candidate) => candidate.id === task.projectId) ?? null)
    : null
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
  const priority = PRIORITY_META[task.priority]

  return (
    <TaskContextMenu task={task}>
      <div
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={() => onSelect(task.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onSelect(task.id)
          }
        }}
        className={cn(
          'group flex cursor-default items-start gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-accent/55 focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none',
          selected && 'bg-accent',
        )}
      >
        <Checkbox
          checked={completed}
          aria-label={
            completed
              ? t('取消完成 {{title}}', { title: task.title })
              : t('完成 {{title}}', { title: task.title })
          }
          style={!completed ? { borderColor: priority.color } : undefined}
          className="mt-0.75 size-4.5 rounded-full border-[1.5px] border-input/80 shadow-none"
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={(checked) => onToggle(task, checked === true)}
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            {task.pinned && (
              <Pin
                aria-label={t('已置顶')}
                className="size-3 shrink-0 self-center fill-primary/20 text-primary"
              />
            )}
            <span
              className={cn(
                'truncate text-[15px] leading-5.5',
                completed && 'text-muted-foreground line-through',
              )}
            >
              {task.title}
            </span>
            {task.parentId !== null && (
              <Badge
                variant="outline"
                className="h-4.25 shrink-0 rounded-md border-primary/30 px-1.5 text-[10px] font-normal text-primary"
              >
                {t('子卡')}
              </Badge>
            )}
            {task.dueDate !== null && (
              <span
                className={cn(
                  'ml-auto flex shrink-0 items-center gap-1 text-[11.5px] tabular-nums',
                  overdue ? 'text-flag' : 'text-muted-foreground',
                )}
              >
                {overdue && <Flag className="size-3" />}
                {formatDueDate(task.dueDate, new Date(), lang)}
              </span>
            )}
          </div>

          {task.notes.length > 0 && (
            <p className="mt-0.5 truncate text-[12.5px] leading-5 text-muted-foreground">
              {task.notes}
            </p>
          )}

          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Flag
              aria-hidden="true"
              className="size-3 shrink-0"
              style={{ color: priority.color, fill: priority.color }}
              strokeWidth={2.4}
            />
            <span className={completed ? undefined : priority.textClass}>{tText(priority.label)}</span>
            {project !== null && (
              <>
                <span className="text-border">·</span>
                <span className="truncate">{project.name}</span>
              </>
            )}
            {taskType !== undefined && (
              <>
                <span className="text-border">·</span>
                <Badge
                  variant="outline"
                  className="h-4.25 rounded-md border-border/80 px-1.5 text-[10px] font-normal text-muted-foreground"
                >
                  {taskType.name}
                </Badge>
              </>
            )}
            {task.estimate !== null && task.estimate.length > 0 && (
              <>
                <span className="text-border">·</span>
                <span className="shrink-0 tabular-nums">
                  {tText('估算')} {task.estimate}
                </span>
              </>
            )}
            {task.status === 'in_progress' && (
              <Badge
                variant="outline"
                className="h-4.25 rounded-md border-sky-600/30 px-1.5 text-[10px] font-normal text-sky-600"
              >
                {t('进行中')}
              </Badge>
            )}
            {task.status === 'review' && (
              <Badge
                variant="outline"
                className="h-4.25 rounded-md border-violet-600/30 px-1.5 text-[10px] font-normal text-violet-600"
              >
                {t('待评审')}
              </Badge>
            )}
            {task.bucket === 'pending' && task.status !== 'completed' && (
              <Badge
                variant="outline"
                className="h-4.25 rounded-md border-list-pending/30 px-1.5 text-[10px] font-normal text-list-pending"
              >
                {t('Pending 暂缓')}
              </Badge>
            )}
            <TaskClickCount task={task} className="ml-auto" />
            <TaskPiDispatchBadge task={task} />
          </div>

          <div className="mt-1.5 flex items-end justify-between gap-2">
            <div className="flex min-w-0 flex-wrap gap-1">
              {displayFields.map((field) => (
                <Badge
                  key={field.id}
                  variant="outline"
                  className="h-4.5 max-w-full truncate rounded-md border-primary/25 bg-primary/5 px-1.5 text-[10.5px] font-normal text-primary"
                >
                  {field.name}: {formatCustomFieldValue(field, task.customFields?.[field.id], userName)}
                </Badge>
              ))}
              {task.tags.map((tag) => {
                const meta = tagMeta(tag)
                return (
                  <Badge
                    key={tag}
                    variant="outline"
                    className="h-4.5 rounded-md border-border/80 px-1.5 text-[10.5px] font-normal text-muted-foreground"
                  >
                    {meta !== null ? `${meta.emoji} ${tag}` : tag}
                  </Badge>
                )
              })}
            </div>
            <TaskPeople task={task} className="ml-auto justify-end" />
          </div>
        </div>

        <div className="mt-0.5 flex shrink-0 items-center gap-0.5">
          {onAddChild !== undefined && (
            <button
              type="button"
              title={t('添加关联卡')}
              aria-label={t('为 {{title}} 添加关联卡', { title: task.title })}
              onClick={(event) => {
                event.stopPropagation()
                onAddChild(task)
              }}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              <AddLinkedIcon className="size-3.5" />
            </button>
          )}
          <CopyTaskLink
            task={task}
            workspaceId={workspaceId}
            className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
          />
        </div>
      </div>
    </TaskContextMenu>
  )
}
