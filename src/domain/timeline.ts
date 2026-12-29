/**
 * Asana 吸纳 P1-12：跨项目依赖 + Timeline/Gantt 只读聚合与依赖校验纯函数。
 */
import { compareIso, isIsoDate, todayIso, type IsoDate } from './date'
import type { Milestone } from './milestone'
import type { Task } from './task'

export interface TimelineBar {
  taskId: string
  title: string
  status: string
  priority: string
  projectId: string | null
  assigneeId: string | null
  startDate: IsoDate
  endDate: IsoDate
  dueDate: IsoDate | null
  milestoneId: string | null
  isOverdue: boolean
  dependencies: string[]
  blockedByOpen: string[]
}

export interface TimelineEdge {
  fromTaskId: string
  toTaskId: string
  crossProject: boolean
}

export interface TimelineMilestone {
  id: string
  title: string
  targetDate: IsoDate | null
  projectId: string
  progressPercent: number
}

export interface TimelineReport {
  generatedAt: string
  startDate: IsoDate | null
  endDate: IsoDate | null
  today: IsoDate
  bars: TimelineBar[]
  edges: TimelineEdge[]
  milestones: TimelineMilestone[]
}

export interface BuildTimelineInput {
  tasks: readonly Task[]
  allTasks?: readonly Task[]
  milestones?: readonly Milestone[]
  now?: Date
  visibleTaskIds?: ReadonlySet<string> | null
}

function isoDay(iso: string): IsoDate {
  const candidate = iso.slice(0, 10)
  return isIsoDate(candidate) ? candidate : todayIso()
}

/** 任务日期区间：开始日取创建日，结束日取截止日（无截止日取创建日）；必要时保证 start <= end。 */
export function taskDateRange(task: Pick<Task, 'createdAt' | 'dueDate'>): { startDate: IsoDate; endDate: IsoDate } {
  const created = isoDay(task.createdAt)
  if (task.dueDate === null) return { startDate: created, endDate: created }
  if (compareIso(task.dueDate, created) < 0) return { startDate: task.dueDate, endDate: task.dueDate }
  return { startDate: created, endDate: task.dueDate }
}

export function buildTimeline(input: BuildTimelineInput): TimelineReport {
  const now = input.now ?? new Date()
  const today = todayIso(now)
  const allTasks = input.allTasks ?? input.tasks
  const byId = new Map(allTasks.map((task) => [task.id, task]))
  const visible = input.visibleTaskIds ?? new Set(input.tasks.map((task) => task.id))
  const bars: TimelineBar[] = input.tasks.map((task) => {
    const range = taskDateRange(task)
    const dependencies = task.blockedBy.filter((id) => visible.has(id))
    const blockedByOpen = task.blockedBy.filter((id) => {
      const dep = byId.get(id)
      return dep !== undefined && dep.status !== 'completed' && visible.has(id)
    })
    return {
      taskId: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      projectId: task.projectId,
      assigneeId: task.assigneeId,
      startDate: range.startDate,
      endDate: range.endDate,
      dueDate: task.dueDate,
      milestoneId: task.milestoneId,
      isOverdue: task.status !== 'completed' && task.dueDate !== null && compareIso(task.dueDate, today) < 0,
      dependencies,
      blockedByOpen,
    }
  })
  const edges: TimelineEdge[] = []
  for (const task of input.tasks) {
    for (const depId of task.blockedBy) {
      const dep = byId.get(depId)
      if (dep === undefined || !visible.has(depId)) continue
      edges.push({
        fromTaskId: depId,
        toTaskId: task.id,
        crossProject: dep.projectId !== task.projectId,
      })
    }
  }
  const milestones: TimelineMilestone[] = (input.milestones ?? []).map((milestone) => {
    const linked = input.tasks.filter((task) => task.milestoneId === milestone.id)
    const done = linked.filter((task) => task.status === 'completed').length
    return {
      id: milestone.id,
      title: milestone.title,
      targetDate: milestone.targetDate,
      projectId: milestone.projectId,
      progressPercent: linked.length === 0 ? 0 : Math.round((done / linked.length) * 100),
    }
  })
  const dates = [
    ...bars.map((bar) => bar.startDate),
    ...bars.map((bar) => bar.endDate),
    ...milestones.map((m) => m.targetDate).filter((d): d is IsoDate => d !== null),
  ].sort(compareIso)
  return {
    generatedAt: now.toISOString(),
    startDate: dates[0] ?? null,
    endDate: dates[dates.length - 1] ?? null,
    today,
    bars: bars.sort((a, b) => compareIso(a.startDate, b.startDate) || a.title.localeCompare(b.title)),
    edges,
    milestones,
  }
}

export interface DependencyRescheduleCheck {
  blockers: Array<{ taskId: string; title: string; dueDate: IsoDate }>
  dependents: Array<{ taskId: string; title: string; dueDate: IsoDate }>
}

/** 改期校验：不能早于前置依赖的截止日，也不能晚于依赖它的后续任务截止日。 */
export function validateDependencyReschedule(
  task: Task,
  newDueDate: IsoDate | null,
  allTasks: readonly Task[],
  visibleTaskIds: ReadonlySet<string>,
): DependencyRescheduleCheck {
  if (newDueDate !== null && !isIsoDate(newDueDate)) throw new Error('截止日期格式应为 yyyy-mm-dd')
  const blockers: DependencyRescheduleCheck['blockers'] = []
  const dependents: DependencyRescheduleCheck['dependents'] = []
  if (newDueDate !== null) {
    for (const depId of task.blockedBy) {
      if (!visibleTaskIds.has(depId)) continue
      const dep = allTasks.find((item) => item.id === depId)
      if (dep && dep.dueDate !== null && compareIso(newDueDate, dep.dueDate) < 0) {
        blockers.push({ taskId: dep.id, title: dep.title, dueDate: dep.dueDate })
      }
    }
    for (const other of allTasks) {
      if (!visibleTaskIds.has(other.id) || !other.blockedBy.includes(task.id)) continue
      if (other.dueDate !== null && compareIso(newDueDate, other.dueDate) > 0) {
        dependents.push({ taskId: other.id, title: other.title, dueDate: other.dueDate })
      }
    }
  }
  if (blockers.length > 0) {
    throw new Error(`改期早于前置依赖截止日：${blockers.map((item) => `${item.title}（${item.dueDate}）`).join('、')}`)
  }
  if (dependents.length > 0) {
    throw new Error(`改期晚于后续依赖任务截止日：${dependents.map((item) => `${item.title}（${item.dueDate}）`).join('、')}`)
  }
  return { blockers, dependents }
}
