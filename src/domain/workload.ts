/**
 * Asana 吸纳 P0-3：Workload / Capacity 轻量聚合领域纯函数。
 *
 * - 输入任务与工时必须已由服务层按 canViewTask / 项目角色 / Agent Token 项目范围过滤；
 * - 按成员聚合活跃任务数、到期/逾期、估算分钟与 trackedMinutes；
 * - 容量为工作区级默认周工时 + 成员覆盖（小时），支持红/黄/绿超载提示。
 */
import { compareIso, type IsoDate } from './date'
import type { Task, TaskPriority, TaskStatus } from './task'
import type { Worklog } from './worklog'

export const WORKLOAD_TONES = ['ok', 'near', 'over'] as const
export type WorkloadTone = (typeof WORKLOAD_TONES)[number]

export const WORKLOAD_DEFAULT_WEEKLY_HOURS = 40
export const WORKLOAD_NEAR_THRESHOLD_PERCENT = 80
export const WORKLOAD_MAX_WEEKLY_HOURS = 168

export interface WorkloadCapacity {
  defaultWeeklyHours: number
  /** userId → 每周容量小时数覆盖。 */
  memberWeeklyHours: Record<string, number>
  updatedAt: string
}

export const DEFAULT_WORKLOAD_CAPACITY: WorkloadCapacity = {
  defaultWeeklyHours: WORKLOAD_DEFAULT_WEEKLY_HOURS,
  memberWeeklyHours: {},
  updatedAt: new Date(0).toISOString(),
}

function validateWeeklyHours(raw: unknown, label: string): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error(`${label}必须为数字`)
  }
  if (raw < 0 || raw > WORKLOAD_MAX_WEEKLY_HOURS) {
    throw new Error(`${label}必须在 0–${WORKLOAD_MAX_WEEKLY_HOURS} 小时之间`)
  }
  return Math.round(raw * 100) / 100
}

/** 归一化容量配置（放松旧数据，保留合法成员覆盖）。 */
export function normalizeWorkloadCapacity(
  raw: unknown,
  now: string = new Date().toISOString(),
): WorkloadCapacity {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_WORKLOAD_CAPACITY, updatedAt: now }
  }
  const item = raw as Partial<WorkloadCapacity>
  let defaultWeeklyHours = WORKLOAD_DEFAULT_WEEKLY_HOURS
  try {
    if (item.defaultWeeklyHours !== undefined) {
      defaultWeeklyHours = validateWeeklyHours(item.defaultWeeklyHours, '默认周容量')
    }
  } catch {
    defaultWeeklyHours = WORKLOAD_DEFAULT_WEEKLY_HOURS
  }
  const memberWeeklyHours: Record<string, number> = {}
  if (typeof item.memberWeeklyHours === 'object' && item.memberWeeklyHours !== null) {
    for (const [userId, value] of Object.entries(item.memberWeeklyHours)) {
      if (userId.trim().length === 0) continue
      try {
        memberWeeklyHours[userId] = validateWeeklyHours(value, '成员周容量')
      } catch {
        // 忽略损坏的成员容量覆盖。
      }
    }
  }
  return {
    defaultWeeklyHours,
    memberWeeklyHours,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : now,
  }
}

export function applyWorkloadCapacityPatch(
  current: WorkloadCapacity,
  patch: { defaultWeeklyHours?: number | null; memberWeeklyHours?: Record<string, number> | null },
  now: string = new Date().toISOString(),
): WorkloadCapacity {
  const defaultWeeklyHours =
    patch.defaultWeeklyHours !== undefined && patch.defaultWeeklyHours !== null
      ? validateWeeklyHours(patch.defaultWeeklyHours, '默认周容量')
      : current.defaultWeeklyHours
  const memberWeeklyHours = { ...current.memberWeeklyHours }
  if (patch.memberWeeklyHours !== undefined && patch.memberWeeklyHours !== null) {
    if (typeof patch.memberWeeklyHours !== 'object' || Array.isArray(patch.memberWeeklyHours)) {
      throw new Error('成员周容量必须为对象')
    }
    for (const [userId, value] of Object.entries(patch.memberWeeklyHours)) {
      const id = userId.trim()
      if (id.length === 0) continue
      if (value === null || value === undefined) {
        delete memberWeeklyHours[id]
        continue
      }
      memberWeeklyHours[id] = validateWeeklyHours(value, '成员周容量')
    }
  }
  return { defaultWeeklyHours, memberWeeklyHours, updatedAt: now }
}

/** 解析估算字符串为分钟（支持 `2h` / `1.5h` / `90m` / `1h30m`）；无法解析返回 null。 */
export function parseEstimateMinutes(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim().toLowerCase()
  if (text.length === 0) return null
  const hourMatch = /^(\d+(?:\.\d+)?)\s*h(?:\s*(\d+)\s*m)?$/.exec(text)
  if (hourMatch) {
    return Math.round(Number(hourMatch[1]) * 60 + (hourMatch[2] ? Number(hourMatch[2]) : 0))
  }
  const minuteMatch = /^(\d+)\s*m$/.exec(text)
  if (minuteMatch) return Number(minuteMatch[1])
  return null
}

/** 根据利用率返回红/黄/绿状态：>=100 over，>=80 near，否则 ok。 */
export function workloadTone(utilizationPercent: number): WorkloadTone {
  if (utilizationPercent >= 100) return 'over'
  if (utilizationPercent >= WORKLOAD_NEAR_THRESHOLD_PERCENT) return 'near'
  return 'ok'
}

export interface WorkloadMember {
  id: string
  name: string
  username: string
}

export interface WorkloadTaskRow {
  taskId: string
  title: string
  status: TaskStatus
  priority: TaskPriority
  dueDate: string | null
  projectId: string | null
  estimate: string | null
  trackedMinutes: number
}

export interface WorkloadRow {
  assigneeId: string
  assigneeName: string
  taskCount: number
  openTaskCount: number
  overdueCount: number
  dueThisWeek: number
  trackedMinutes: number
  estimateMinutes: number
  loadMinutes: number
  capacityMinutes: number
  utilizationPercent: number
  tone: WorkloadTone
  tasks: WorkloadTaskRow[]
}

export interface WorkloadReport {
  generatedAt: string
  from: string | null
  to: string | null
  totalTrackedMinutes: number
  rows: WorkloadRow[]
}

export interface BuildWorkloadReportInput {
  tasks: readonly Task[]
  worklogs: readonly Worklog[]
  members: readonly WorkloadMember[]
  capacity: WorkloadCapacity
  now?: Date
  from?: IsoDate | null
  to?: IsoDate | null
  projectId?: string | null
}

const PRIORITY_RANK: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 }

/** 按成员聚合负荷报告（纯函数；输入需已按可见性过滤）。 */
export function buildWorkloadReport(input: BuildWorkloadReportInput): WorkloadReport {
  const now = input.now ?? new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const from = input.from ?? null
  const to = input.to ?? null
  const projectId = input.projectId ?? null

  const trackedByTask = new Map<string, number>()
  for (const log of input.worklogs) {
    const day = log.startedAt.slice(0, 10)
    if (from !== null && compareIso(day, from) < 0) continue
    if (to !== null && compareIso(day, to) > 0) continue
    trackedByTask.set(log.taskId, (trackedByTask.get(log.taskId) ?? 0) + log.durationMinutes)
  }

  const includedTasks = input.tasks.filter((task) => {
    if (projectId !== null && task.projectId !== projectId) return false
    if (task.status === 'completed') return false
    if (to !== null && task.dueDate !== null && compareIso(task.dueDate, to) > 0) return false
    return true
  })

  const memberName = new Map(input.members.map((member) => [member.id, member.name || member.username]))
  const rows = new Map<string, WorkloadRow>()
  for (const member of input.members) {
    rows.set(member.id, {
      assigneeId: member.id,
      assigneeName: member.name || member.username || member.id,
      taskCount: 0,
      openTaskCount: 0,
      overdueCount: 0,
      dueThisWeek: 0,
      trackedMinutes: 0,
      estimateMinutes: 0,
      loadMinutes: 0,
      capacityMinutes: 0,
      utilizationPercent: 0,
      tone: 'ok',
      tasks: [],
    })
  }

  for (const task of includedTasks) {
    const assigneeId = task.assigneeId ?? 'unassigned'
    let row = rows.get(assigneeId)
    if (row === undefined) {
      row = {
        assigneeId,
        assigneeName:
          assigneeId === 'unassigned' ? '未分配' : memberName.get(assigneeId) ?? assigneeId,
        taskCount: 0,
        openTaskCount: 0,
        overdueCount: 0,
        dueThisWeek: 0,
        trackedMinutes: 0,
        estimateMinutes: 0,
        loadMinutes: 0,
        capacityMinutes: 0,
        utilizationPercent: 0,
        tone: 'ok',
        tasks: [],
      }
      rows.set(assigneeId, row)
    }
    const trackedMinutes = trackedByTask.get(task.id) ?? 0
    const estimateMinutes = parseEstimateMinutes(task.estimate) ?? 0
    row.taskCount += 1
    row.openTaskCount += 1
    row.trackedMinutes += trackedMinutes
    row.estimateMinutes += estimateMinutes
    if (task.dueDate !== null && compareIso(task.dueDate, today) < 0) row.overdueCount += 1
    if (to !== null && task.dueDate !== null && compareIso(task.dueDate, to) <= 0 && compareIso(task.dueDate, from ?? today) >= 0) {
      row.dueThisWeek += 1
    }
    row.tasks.push({
      taskId: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      dueDate: task.dueDate,
      projectId: task.projectId,
      estimate: task.estimate,
      trackedMinutes,
    })
  }

  const reportRows = [...rows.values()].map((row) => {
    const weeklyHours =
      row.assigneeId === 'unassigned'
        ? 0
        : input.capacity.memberWeeklyHours[row.assigneeId] ?? input.capacity.defaultWeeklyHours
    const capacityMinutes = Math.round(weeklyHours * 60)
    const loadMinutes = row.trackedMinutes + row.estimateMinutes
    const utilizationPercent =
      capacityMinutes > 0
        ? Math.round((loadMinutes / capacityMinutes) * 100)
        : loadMinutes > 0
          ? 100
          : 0
    row.tasks.sort(
      (a, b) =>
        (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') ||
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        a.title.localeCompare(b.title),
    )
    return {
      ...row,
      capacityMinutes,
      loadMinutes,
      utilizationPercent,
      tone: workloadTone(utilizationPercent),
    }
  })
  reportRows.sort((a, b) => {
    if (a.assigneeId === 'unassigned') return 1
    if (b.assigneeId === 'unassigned') return -1
    return b.utilizationPercent - a.utilizationPercent || a.assigneeName.localeCompare(b.assigneeName)
  })

  return {
    generatedAt: now.toISOString(),
    from,
    to,
    totalTrackedMinutes: reportRows
      .filter((row) => row.assigneeId !== 'unassigned')
      .reduce((sum, row) => sum + row.trackedMinutes, 0),
    rows: reportRows,
  }
}
