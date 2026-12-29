// FP: fp-ts (pipe, Array, Eq) - 视图归类与视图元数据的纯函数实现。
import { pipe } from 'fp-ts/function'
import * as A from 'fp-ts/Array'
import { addDays, compareIso, fromIsoDate, todayIso, type IsoDate } from './date'
import { sortTasks, type Task } from './task'

/** 侧栏视图标识，同时作为 URL 路径参数（`/today`、`/pending`、`/logbook`…）。 */
export type ViewId = 'inbox' | 'today' | 'upcoming' | 'anytime' | 'someday' | 'pending' | 'logbook'

/** 侧栏顺序即导航顺序。 */
export const VIEW_IDS = ['inbox', 'today', 'upcoming', 'anytime', 'someday', 'pending', 'logbook'] as const

/** 单个视图的展示元数据（标题、说明），与领域筛选规则一起构成视图定义。 */
export interface ViewMeta {
  id: ViewId
  label: string
  description: string
}

/** 全部视图的文案，供侧栏与页面标题复用。 */
export const VIEW_META: Record<ViewId, ViewMeta> = {
  inbox: { id: 'inbox', label: '收件箱', description: '尚未分类的念头与任务' },
  today: { id: 'today', label: '今天', description: '今天的计划与已逾期任务' },
  upcoming: { id: 'upcoming', label: '计划', description: '未来日期的任务' },
  anytime: { id: 'anytime', label: '随时', description: '有空就做的任务' },
  someday: { id: 'someday', label: '某天', description: '暂不安排时间的事情' },
  pending: { id: 'pending', label: 'Pending 暂缓', description: '提出了但现在不需要执行的任务' },
  logbook: { id: 'logbook', label: '日志', description: '已完成的任务' },
}

/** 类型守卫：URL 中的任意字符串是否可以当作视图。 */
export function isViewId(value: string): value is ViewId {
  return (VIEW_IDS as readonly string[]).includes(value)
}

/** 判断任务是否属于某个视图；`today` 以调用方传入的日期为准，便于测试。 */
export function matchesView(task: Task, view: ViewId, today: IsoDate): boolean {
  if (view === 'logbook') return task.status === 'completed'
  if (task.status === 'completed') return false
  if (view === 'pending') return task.bucket === 'pending'
  // Pending 是独立分类：即使旧数据仍带日期，也不让它出现在今天 / 计划等活跃视图。
  if (task.bucket === 'pending') return false

  switch (view) {
    case 'inbox':
      // 日期不会把任务移出收件箱：用户需要显式决定它的归属。
      return task.bucket === 'inbox'
    case 'today':
      return task.bucket === 'today' || (task.dueDate !== null && compareIso(task.dueDate, today) <= 0)
    case 'upcoming':
      return task.dueDate !== null && compareIso(task.dueDate, today) > 0
    case 'anytime':
      return task.bucket === 'anytime'
    case 'someday':
      return task.bucket === 'someday'
  }
}

/** 某视图下的任务集合（已筛选并排序）。 */
export function tasksForView(tasks: readonly Task[], view: ViewId, today: IsoDate): Task[] {
  return pipe(
    [...tasks],
    A.filter((task) => matchesView(task, view, today)),
    sortTasks,
  )
}

/** 侧栏徽标计数：收件箱、今天与日志三个视图需要数字。 */
export function viewCounts(tasks: readonly Task[], today: IsoDate): Record<ViewId, number> {
  return {
    inbox: tasksForView(tasks, 'inbox', today).length,
    today: tasksForView(tasks, 'today', today).length,
    upcoming: tasksForView(tasks, 'upcoming', today).length,
    anytime: tasksForView(tasks, 'anytime', today).length,
    someday: tasksForView(tasks, 'someday', today).length,
    pending: tasksForView(tasks, 'pending', today).length,
    logbook: tasksForView(tasks, 'logbook', today).length,
  }
}

/** 「计划」视图中的日期分组。 */
export interface TaskDateGroup {
  date: IsoDate | null
  tasks: Task[]
}

/**
 * 把任务按到期日分组，保持传入顺序（已排序）。
 * 无日期的任务单独成组并排在最后，避免分组键为空字符串。
 */
export function groupTasksByDueDate(tasks: readonly Task[]): TaskDateGroup[] {
  const dated = new Map<IsoDate, Task[]>()
  const undated: Task[] = []

  for (const task of tasks) {
    if (task.dueDate === null) {
      undated.push(task)
      continue
    }
    const bucket = dated.get(task.dueDate)
    if (bucket) bucket.push(task)
    else dated.set(task.dueDate, [task])
  }

  const groups: TaskDateGroup[] = [...dated.entries()]
    .sort(([a], [b]) => compareIso(a, b))
    .map(([date, groupTasks]) => ({ date, tasks: groupTasks }))

  if (undated.length > 0) groups.push({ date: null, tasks: undated })
  return groups
}


// —— Asana 吸纳 P0-1：个人工作台增强（最近分配 / 周视图 / 自动分区） ——

/** 计算包含指定日期的自然周范围（周一 → 周日）。 */
export function weekRange(iso: IsoDate): { start: IsoDate; end: IsoDate } {
  const date = fromIsoDate(iso)
  const offset = (date.getDay() + 6) % 7
  const start = addDays(iso, -offset)
  return { start, end: addDays(start, 6) }
}

/** 指定日期所在自然周内的活跃任务（按到期日升序）。 */
export function tasksInWeek(
  tasks: readonly Task[],
  now: Date = new Date(),
): Task[] {
  const { start, end } = weekRange(todayIso(now))
  return sortTasks(
    tasks.filter(
      (task) =>
        task.status !== 'completed' &&
        task.dueDate !== null &&
        compareIso(task.dueDate, start) >= 0 &&
        compareIso(task.dueDate, end) <= 0,
    ),
  )
}

/**
 * 最近分配给我的活跃任务：assigneeId 命中且最近 `days` 天内有更新。
 * 该函数只做纯数据推导，调用方负责传入当前用户 id（来自登录会话）。
 */
export function recentlyAssignedTasks(
  tasks: readonly Task[],
  userId: string,
  now: Date = new Date(),
  days = 7,
): Task[] {
  const safeDays = Math.max(1, Math.trunc(days))
  const cutoff = new Date(now.getTime() - safeDays * 86_400_000).toISOString()
  return tasks
    .filter(
      (task) =>
        task.status !== 'completed' &&
        task.assigneeId === userId &&
        (task.updatedAt >= cutoff || task.createdAt >= cutoff),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
}

/** 自动分区维度：按到期日 / 优先级 / 自定义字段。 */
export type AutoPartitionDimension = 'due' | 'priority' | 'customField'

export interface AutoPartitionOptions {
  today?: IsoDate
  dimension?: AutoPartitionDimension
  /** dimension=customField 时的自定义字段 id。 */
  customFieldId?: string | null
  /** 提供当前用户 id 时，due 维度额外生成「最近分配」分区。 */
  userId?: string | null
  recentDays?: number
}

export interface AutoPartitionSection {
  key: string
  label: string
  tasks: Task[]
}

function customFieldKey(task: Task, fieldId: string): string {
  const value = task.customFields[fieldId]
  if (value === undefined || value === null) return '未设置'
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : '未设置'
  if (typeof value === 'boolean') return value ? '是' : '否'
  const text = String(value).trim()
  return text.length > 0 ? text : '未设置'
}

/**
 * 自动分区规则（纯函数）：
 * - due：最近分配（可选）→ 已逾期 → 今天 → 本周 → 以后 → 无日期；
 * - priority：高 → 中 → 低；
 * - customField：按字段值聚合，未设置项归入「未设置」并排在最后。
 */
export function autoPartitionTasks(
  tasks: readonly Task[],
  options: AutoPartitionOptions = {},
): AutoPartitionSection[] {
  const dimension = options.dimension ?? 'due'
  if (dimension === 'priority') {
    const buckets = new Map<string, Task[]>()
    for (const task of tasks) {
      const list = buckets.get(task.priority)
      if (list) list.push(task)
      else buckets.set(task.priority, [task])
    }
    return (['high', 'medium', 'low'] as const)
      .filter((key) => (buckets.get(key)?.length ?? 0) > 0)
      .map((key) => ({
        key,
        label: key === 'high' ? '高优先级' : key === 'medium' ? '中优先级' : '低优先级',
        tasks: buckets.get(key) ?? [],
      }))
  }
  if (dimension === 'customField') {
    const fieldId = (options.customFieldId ?? '').trim()
    if (fieldId.length === 0) return [{ key: 'all', label: '全部', tasks: [...tasks] }]
    const buckets = new Map<string, Task[]>()
    for (const task of tasks) {
      const key = customFieldKey(task, fieldId)
      const list = buckets.get(key)
      if (list) list.push(task)
      else buckets.set(key, [task])
    }
    const keys = [...buckets.keys()].sort((a, b) => {
      if (a === '未设置') return 1
      if (b === '未设置') return -1
      return a.localeCompare(b)
    })
    return keys.map((key) => ({ key, label: key, tasks: buckets.get(key) ?? [] }))
  }

  const today = options.today ?? todayIso()
  const weekEnd = addDays(today, 6)
  const sections: AutoPartitionSection[] = []
  const buckets = new Map<string, Task[]>()
  const push = (key: string, task: Task): void => {
    const list = buckets.get(key)
    if (list) list.push(task)
    else buckets.set(key, [task])
  }
  const recentIds = new Set(
    options.userId
      ? recentlyAssignedTasks(tasks, options.userId, fromIsoDate(today), options.recentDays ?? 7).map(
          (task) => task.id,
        )
      : [],
  )
  for (const task of tasks) {
    if (task.status === 'completed') continue
    if (recentIds.has(task.id)) {
      push('recently_assigned', task)
      continue
    }
    if (task.dueDate === null) push('no_date', task)
    else if (compareIso(task.dueDate, today) < 0) push('overdue', task)
    else if (task.dueDate === today || task.bucket === 'today') push('today', task)
    else if (compareIso(task.dueDate, weekEnd) <= 0) push('this_week', task)
    else push('later', task)
  }
  const defs: Array<[string, string]> = [
    ['recently_assigned', '最近分配'],
    ['overdue', '已逾期'],
    ['today', '今天'],
    ['this_week', '本周'],
    ['later', '以后'],
    ['no_date', '无日期'],
  ]
  for (const [key, label] of defs) {
    const list = buckets.get(key)
    if (list && list.length > 0) sections.push({ key, label, tasks: list })
  }
  return sections
}
