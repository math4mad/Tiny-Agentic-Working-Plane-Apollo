/**
 * Plane 吸纳 P1-5b：轻量 Time Tracking / Worklog 领域模型与纯函数。
 *
 * - Worklog 关联任务与执行人（User 或 Agent principal），记录起止时间与分钟数；
 * - ActiveTimer 每用户每工作区最多一个（工作区内活跃计时器），停止时生成 Worklog；
 * - 项目级 feature 开关（ProjectWorkflowSettings.timeTrackingEnabled）默认关闭；
 * - Task.trackedMinutes 为 worklogs 派生聚合，不写入任务本体；
 * - 报表按用户 / 任务 / 日期聚合；CSV 导出防公式注入。
 */
export const MAX_WORKLOG_MINUTES = 10080 // 7 天，避免单条日志异常巨大
export const MAX_WORKLOG_NOTE_LENGTH = 1000
export const MAX_WORKLOG_RANGE_DAYS = 366

export interface Worklog {
  id: string
  workspaceId: string
  taskId: string
  userId: string
  startedAt: string
  endedAt: string
  durationMinutes: number
  note: string
  createdAt: string
  updatedAt: string
  version: number
}

export interface ActiveTimer {
  id: string
  workspaceId: string
  userId: string
  taskId: string
  startedAt: string
  note: string
}

export interface WorklogFilter {
  taskId?: string | null
  userId?: string | null
  projectId?: string | null
  from?: string | null
  to?: string | null
}

export interface ResolvedWorklogFilter {
  taskId: string | null
  userId: string | null
  projectId: string | null
  fromMs: number | null
  toMs: number | null
}

export interface WorklogReportUserRow {
  userId: string
  userName: string
  totalMinutes: number
  worklogCount: number
}

export interface WorklogReportTaskRow {
  taskId: string
  taskTitle: string
  projectId: string | null
  totalMinutes: number
  worklogCount: number
}

export interface WorklogReportDayRow {
  date: string
  totalMinutes: number
  worklogCount: number
}

export interface WorklogReport {
  totalMinutes: number
  worklogCount: number
  byUser: WorklogReportUserRow[]
  byTask: WorklogReportTaskRow[]
  byDay: WorklogReportDayRow[]
}

export interface WorklogCsvLabels {
  userName: (userId: string) => string
  taskTitle: (taskId: string) => string
  projectName: (projectId: string | null) => string
  projectIdForTask: (taskId: string) => string | null
}

export const WORKLOG_CSV_HEADERS = [
  'id',
  'projectId',
  'projectName',
  'taskId',
  'taskTitle',
  'userId',
  'userName',
  'startedAt',
  'endedAt',
  'durationMinutes',
  'note',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseWorklogTimestamp(raw: unknown, field: string): string {
  if (typeof raw !== 'string') throw new Error(`${field} 必须为 ISO 时间`)
  const text = raw.trim()
  if (text.length === 0) throw new Error(`${field} 不能为空`)
  const ms = Date.parse(text)
  if (!Number.isFinite(ms)) throw new Error(`${field} 格式不合法`)
  return new Date(ms).toISOString()
}

/** 根据起止时间计算分钟数：向上取整，最少 1 分钟。 */
export function computeDurationMinutes(startedAt: string, endedAt: string): number {
  const start = Date.parse(startedAt)
  const end = Date.parse(endedAt)
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('起止时间格式不合法')
  if (end <= start) throw new Error('结束时间必须晚于开始时间')
  return Math.max(1, Math.ceil((end - start) / 60_000))
}

export function normalizeWorklogNote(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('备注必须为文本')
  const note = raw.trim()
  if (note.length > MAX_WORKLOG_NOTE_LENGTH) {
    throw new Error(`备注不能超过 ${MAX_WORKLOG_NOTE_LENGTH} 个字符`)
  }
  return note
}

export interface WorklogTimeInput {
  startedAt?: unknown
  endedAt?: unknown
  durationMinutes?: unknown
  note?: unknown
}

export interface ResolvedWorklogTime {
  startedAt: string
  endedAt: string
  durationMinutes: number
  note: string
}

/**
 * 校验并归一化一条 Worklog 的时间与备注：
 * - startedAt 必填；
 * - endedAt 与 durationMinutes 至少提供一个；两者都提供时必须一致；
 * - 仅提供 durationMinutes 时按 startedAt + duration 推导 endedAt；
 * - 单条最长 MAX_WORKLOG_MINUTES（7 天）。
 */
export function resolveWorklogTime(input: WorklogTimeInput): ResolvedWorklogTime {
  const startedAt = parseWorklogTimestamp(input.startedAt, '开始时间')
  const startedMs = Date.parse(startedAt)
  const note = normalizeWorklogNote(input.note)
  const hasEnded = input.endedAt !== undefined && input.endedAt !== null && input.endedAt !== ''
  const hasDuration =
    input.durationMinutes !== undefined && input.durationMinutes !== null
  let durationFromEnd: number | null = null
  let endedAt: string | null = null
  if (hasEnded) {
    endedAt = parseWorklogTimestamp(input.endedAt, '结束时间')
    durationFromEnd = computeDurationMinutes(startedAt, endedAt)
  }
  let durationMinutes: number
  if (hasDuration) {
    if (
      typeof input.durationMinutes !== 'number' ||
      !Number.isFinite(input.durationMinutes) ||
      !Number.isInteger(input.durationMinutes) ||
      input.durationMinutes < 1
    ) {
      throw new Error('时长必须为正整数分钟')
    }
    durationMinutes = input.durationMinutes
    if (durationFromEnd !== null && durationFromEnd !== durationMinutes) {
      throw new Error('durationMinutes 与起止时间不一致')
    }
  } else if (durationFromEnd !== null) {
    durationMinutes = durationFromEnd
  } else {
    throw new Error('必须提供结束时间或时长（分钟）')
  }
  if (durationMinutes > MAX_WORKLOG_MINUTES) {
    throw new Error(`单条工时不能超过 ${MAX_WORKLOG_MINUTES} 分钟（7 天）`)
  }
  if (endedAt === null) {
    endedAt = new Date(startedMs + durationMinutes * 60_000).toISOString()
  }
  return { startedAt, endedAt, durationMinutes, note }
}

export function normalizeWorklogStored(raw: unknown): Worklog | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null
  if (typeof raw.taskId !== 'string' || raw.taskId.length === 0) return null
  if (typeof raw.userId !== 'string' || raw.userId.length === 0) return null
  if (typeof raw.startedAt !== 'string' || typeof raw.endedAt !== 'string') return null
  const startMs = Date.parse(raw.startedAt)
  const endMs = Date.parse(raw.endedAt)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null
  const durationMinutes =
    typeof raw.durationMinutes === 'number' &&
    Number.isFinite(raw.durationMinutes) &&
    raw.durationMinutes >= 1
      ? Math.trunc(raw.durationMinutes)
      : Math.max(1, Math.ceil((endMs - startMs) / 60_000))
  const createdAt =
    typeof raw.createdAt === 'string' && raw.createdAt.length > 0
      ? raw.createdAt
      : new Date(startMs).toISOString()
  return {
    id: raw.id,
    workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : '',
    taskId: raw.taskId,
    userId: raw.userId,
    startedAt: new Date(startMs).toISOString(),
    endedAt: new Date(endMs).toISOString(),
    durationMinutes,
    note: typeof raw.note === 'string' ? raw.note.slice(0, MAX_WORKLOG_NOTE_LENGTH) : '',
    createdAt,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0 ? raw.updatedAt : createdAt,
    version:
      typeof raw.version === 'number' && Number.isFinite(raw.version) && raw.version >= 1
        ? Math.trunc(raw.version)
        : 1,
  }
}

export function normalizeActiveTimerStored(raw: unknown): ActiveTimer | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null
  if (typeof raw.taskId !== 'string' || raw.taskId.length === 0) return null
  if (typeof raw.userId !== 'string' || raw.userId.length === 0) return null
  if (typeof raw.startedAt !== 'string') return null
  const ms = Date.parse(raw.startedAt)
  if (!Number.isFinite(ms)) return null
  return {
    id: raw.id,
    workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : '',
    userId: raw.userId,
    taskId: raw.taskId,
    startedAt: new Date(ms).toISOString(),
    note: typeof raw.note === 'string' ? raw.note.slice(0, MAX_WORKLOG_NOTE_LENGTH) : '',
  }
}

function parseFilterDate(raw: unknown, field: string, endOfDay: boolean): number | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error(`${field} 必须为日期或 ISO 时间`)
  const text = raw.trim()
  if (text.length === 0) return null
  // 纯日期（YYYY-MM-DD）按 UTC 日界处理，包含当天。
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const ms = Date.parse(`${text}T00:00:00.000Z`)
    if (!Number.isFinite(ms)) throw new Error(`${field} 格式不合法`)
    return endOfDay ? ms + 86_400_000 - 1 : ms
  }
  const ms = Date.parse(text)
  if (!Number.isFinite(ms)) throw new Error(`${field} 格式不合法`)
  return ms
}

/** 归一化工作日志筛选条件（日期 / ISO；from ≤ to）。 */
export function resolveWorklogFilter(raw: WorklogFilter | null | undefined): ResolvedWorklogFilter {
  const input = raw ?? {}
  const taskId =
    typeof input.taskId === 'string' && input.taskId.trim().length > 0
      ? input.taskId.trim()
      : null
  const userId =
    typeof input.userId === 'string' && input.userId.trim().length > 0
      ? input.userId.trim()
      : null
  const projectId =
    typeof input.projectId === 'string' && input.projectId.trim().length > 0
      ? input.projectId.trim()
      : null
  const fromMs = parseFilterDate(input.from, 'from', false)
  const toMs = parseFilterDate(input.to, 'to', true)
  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    throw new Error('时间范围不合法：from 不能晚于 to')
  }
  if (fromMs !== null && toMs !== null && toMs - fromMs > MAX_WORKLOG_RANGE_DAYS * 86_400_000) {
    throw new Error(`时间范围不能超过 ${MAX_WORKLOG_RANGE_DAYS} 天`)
  }
  return { taskId, userId, projectId, fromMs, toMs }
}

/** 按筛选条件过滤工作日志（projectId 通过 taskId → projectId 映射判断）。 */
export function filterWorklogs(
  worklogs: readonly Worklog[],
  filter: ResolvedWorklogFilter,
  projectIdForTask: (taskId: string) => string | null,
): Worklog[] {
  return worklogs
    .filter((log) => (filter.taskId === null ? true : log.taskId === filter.taskId))
    .filter((log) => (filter.userId === null ? true : log.userId === filter.userId))
    .filter((log) =>
      filter.projectId === null ? true : projectIdForTask(log.taskId) === filter.projectId,
    )
    .filter((log) => {
      const startedMs = Date.parse(log.startedAt)
      if (!Number.isFinite(startedMs)) return false
      if (filter.fromMs !== null && startedMs < filter.fromMs) return false
      if (filter.toMs !== null && startedMs > filter.toMs) return false
      return true
    })
    .sort(
      (a, b) =>
        b.startedAt.localeCompare(a.startedAt) ||
        b.createdAt.localeCompare(a.createdAt) ||
        a.id.localeCompare(b.id),
    )
}

/** 汇总某任务累计分钟数。 */
export function sumTrackedMinutes(worklogs: readonly Worklog[], taskId: string): number {
  let total = 0
  for (const log of worklogs) {
    if (log.taskId === taskId) total += log.durationMinutes
  }
  return total
}

/** 按任务聚合 trackedMinutes map。 */
export function trackedMinutesByTask(worklogs: readonly Worklog[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const log of worklogs) {
    map.set(log.taskId, (map.get(log.taskId) ?? 0) + log.durationMinutes)
  }
  return map
}

export interface WorklogReportLabels {
  userName: (userId: string) => string
  taskTitle: (taskId: string) => string
  projectIdForTask: (taskId: string) => string | null
}

/** 构建简单报表：总计 + 按用户 / 任务 / 日期（UTC 日）聚合。 */
export function buildWorklogReport(
  worklogs: readonly Worklog[],
  labels: WorklogReportLabels,
): WorklogReport {
  const byUser = new Map<string, WorklogReportUserRow>()
  const byTask = new Map<string, WorklogReportTaskRow>()
  const byDay = new Map<string, WorklogReportDayRow>()
  let totalMinutes = 0
  for (const log of worklogs) {
    totalMinutes += log.durationMinutes
    const user = byUser.get(log.userId) ?? {
      userId: log.userId,
      userName: labels.userName(log.userId),
      totalMinutes: 0,
      worklogCount: 0,
    }
    user.totalMinutes += log.durationMinutes
    user.worklogCount += 1
    byUser.set(log.userId, user)
    const task = byTask.get(log.taskId) ?? {
      taskId: log.taskId,
      taskTitle: labels.taskTitle(log.taskId),
      projectId: labels.projectIdForTask(log.taskId),
      totalMinutes: 0,
      worklogCount: 0,
    }
    task.totalMinutes += log.durationMinutes
    task.worklogCount += 1
    byTask.set(log.taskId, task)
    const date = log.startedAt.slice(0, 10)
    const day = byDay.get(date) ?? { date, totalMinutes: 0, worklogCount: 0 }
    day.totalMinutes += log.durationMinutes
    day.worklogCount += 1
    byDay.set(date, day)
  }
  return {
    totalMinutes,
    worklogCount: worklogs.length,
    byUser: [...byUser.values()].sort(
      (a, b) => b.totalMinutes - a.totalMinutes || a.userId.localeCompare(b.userId),
    ),
    byTask: [...byTask.values()].sort(
      (a, b) => b.totalMinutes - a.totalMinutes || a.taskId.localeCompare(b.taskId),
    ),
    byDay: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
  }
}

function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value)
  // 防电子表格公式注入：= + - @ 以及制表符/回车开头的文本加单引号前缀。
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

/** 工作日志 CSV 导出（表头 + 每条记录一行；防公式注入）。 */
export function formatWorklogsCsv(
  worklogs: readonly Worklog[],
  labels: WorklogCsvLabels,
): string {
  const lines: string[] = [WORKLOG_CSV_HEADERS.join(',')]
  for (const log of worklogs) {
    const projectId = labels.projectIdForTask(log.taskId)
    const row: Array<string | number | null> = [
      log.id,
      projectId,
      labels.projectName(projectId),
      log.taskId,
      labels.taskTitle(log.taskId),
      log.userId,
      labels.userName(log.userId),
      log.startedAt,
      log.endedAt,
      log.durationMinutes,
      log.note,
    ]
    lines.push(row.map(csvCell).join(','))
  }
  return `${lines.join('\n')}\n`
}
