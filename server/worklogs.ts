/**
 * 轻量 Time Tracking / Worklog 服务（Plane P1-5b）：`<workspace dataDir>/worklogs.json`
 * `{ worklogs: Worklog[], timers: ActiveTimer[] }`。
 *
 * - 项目开关 `ProjectWorkflowSettings.timeTrackingEnabled` 默认关闭，未开启时拒绝所有写操作；
 * - ActiveTimer 每用户每工作区最多一个（按 userId 唯一），停止时生成 Worklog；
 * - Worklog 支持手工补录 / 编辑（expectedVersion 乐观锁）/ 删除；
 * - Task.trackedMinutes 由 worklogs 派生，不写入 tasks.json。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  MAX_WORKLOG_MINUTES,
  computeDurationMinutes,
  normalizeActiveTimerStored,
  normalizeWorklogNote,
  normalizeWorklogStored,
  resolveWorklogTime,
  sumTrackedMinutes,
  trackedMinutesByTask,
  type ActiveTimer,
  type Worklog,
} from '../src/domain/worklog'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  readTasks,
  workspaceInfo,
  writeTextAtomic,
} from './storage'
import { isProjectTimeTrackingEnabled } from './workflowSettings'

const WORKLOGS_FILE = 'worklogs.json'

interface WorklogsIndex {
  worklogs: Worklog[]
  timers: ActiveTimer[]
}

function indexPath(): string {
  return join(getDataDir(), WORKLOGS_FILE)
}

async function readIndex(): Promise<WorklogsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<WorklogsIndex> | null
  if (parsed === null || typeof parsed !== 'object') return { worklogs: [], timers: [] }
  return {
    worklogs: Array.isArray(parsed.worklogs)
      ? parsed.worklogs
          .map(normalizeWorklogStored)
          .filter((log): log is Worklog => log !== null)
      : [],
    timers: Array.isArray(parsed.timers)
      ? parsed.timers
          .map(normalizeActiveTimerStored)
          .filter((timer): timer is ActiveTimer => timer !== null)
      : [],
  }
}

async function writeIndex(index: WorklogsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

async function findTaskById(taskId: string) {
  const tasks = await readTasks()
  return tasks.find((task) => task.id === taskId) ?? null
}

async function requireTrackableTask(taskId: string): Promise<{
  taskId: string
  projectId: string
}> {
  const task = await findTaskById(taskId)
  if (task === null) throw new Error('任务不存在或无权访问')
  if (task.projectId === null || task.projectId.trim().length === 0) {
    throw new Error('任务未归属项目，无法记录工时')
  }
  if (!(await isProjectTimeTrackingEnabled(task.projectId))) {
    throw new Error('项目未开启时间记录（请先在项目工作流设置中启用 timeTrackingEnabled）')
  }
  return { taskId: task.id, projectId: task.projectId }
}

/** 列出全部 Worklog（未过滤，按 startedAt 新 → 旧）；由 resolver 做权限与筛选。 */
export async function listWorklogs(): Promise<Worklog[]> {
  const index = await readIndex()
  return [...index.worklogs].sort(
    (a, b) =>
      b.startedAt.localeCompare(a.startedAt) ||
      b.createdAt.localeCompare(a.createdAt) ||
      a.id.localeCompare(b.id),
  )
}

/** 按 id 读取 Worklog。 */
export async function getWorklog(id: string): Promise<Worklog | null> {
  const logId = id.trim()
  if (logId.length === 0) return null
  const index = await readIndex()
  return index.worklogs.find((log) => log.id === logId) ?? null
}

/** 手工补录 Worklog。 */
export async function createWorklog(
  input: {
    taskId: string
    startedAt: string
    endedAt?: string | null
    durationMinutes?: number | null
    note?: string | null
  },
  userId: string,
): Promise<Worklog> {
  const task = await requireTrackableTask(input.taskId.trim())
  const time = resolveWorklogTime({
    startedAt: input.startedAt,
    endedAt: input.endedAt ?? undefined,
    durationMinutes: input.durationMinutes ?? undefined,
    note: input.note ?? undefined,
  })
  const { workspaceId } = await workspaceInfo()
  const now = new Date().toISOString()
  const log: Worklog = {
    id: randomUUID(),
    workspaceId,
    taskId: task.taskId,
    userId,
    startedAt: time.startedAt,
    endedAt: time.endedAt,
    durationMinutes: time.durationMinutes,
    note: time.note,
    createdAt: now,
    updatedAt: now,
    version: 1,
  }
  return enqueue(async () => {
    const index = await readIndex()
    index.worklogs.push(log)
    await writeIndex(index)
    return log
  })
}

/** 更新 Worklog（支持 expectedVersion 乐观锁；时间字段任意变更会重算时长）。 */
export async function updateWorklog(
  id: string,
  patch: {
    startedAt?: string | null
    endedAt?: string | null
    durationMinutes?: number | null
    note?: string | null
    expectedVersion?: number | null
  },
): Promise<Worklog> {
  const logId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.worklogs.findIndex((log) => log.id === logId)
    if (position < 0) throw new Error('Worklog 不存在')
    const current = index.worklogs[position]
    if (
      patch.expectedVersion !== undefined &&
      patch.expectedVersion !== null &&
      patch.expectedVersion !== current.version
    ) {
      throw new Error(`Worklog 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const hasStart = patch.startedAt !== undefined && patch.startedAt !== null
    const hasEnd = patch.endedAt !== undefined && patch.endedAt !== null
    const hasDuration = patch.durationMinutes !== undefined && patch.durationMinutes !== null
    let nextTimes = {
      startedAt: current.startedAt,
      endedAt: current.endedAt,
      durationMinutes: current.durationMinutes,
    }
    if (hasStart || hasEnd || hasDuration) {
      const startedAt = hasStart ? (patch.startedAt as string) : current.startedAt
      const endedAt = hasEnd ? (patch.endedAt as string) : undefined
      const durationMinutes = hasDuration
        ? (patch.durationMinutes as number)
        : endedAt === undefined
          ? current.durationMinutes
          : undefined
      const resolved = resolveWorklogTime({
        startedAt,
        endedAt,
        durationMinutes,
        note: patch.note !== undefined ? patch.note : current.note,
      })
      nextTimes = {
        startedAt: resolved.startedAt,
        endedAt: resolved.endedAt,
        durationMinutes: resolved.durationMinutes,
      }
    }
    const note =
      patch.note !== undefined ? normalizeWorklogNote(patch.note) : current.note
    const updated: Worklog = {
      ...current,
      ...nextTimes,
      note,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.worklogs[position] = updated
    await writeIndex(index)
    return updated
  })
}

/** 删除 Worklog。 */
export async function deleteWorklog(id: string): Promise<boolean> {
  const logId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const next = index.worklogs.filter((log) => log.id !== logId)
    if (next.length === index.worklogs.length) throw new Error('Worklog 不存在')
    await writeIndex({ worklogs: next, timers: index.timers })
    return true
  })
}

/** 任务删除时清理关联的工作日志与计时器。 */
export async function deleteWorklogsForTask(taskId: string): Promise<void> {
  return enqueue(async () => {
    const index = await readIndex()
    const nextWorklogs = index.worklogs.filter((log) => log.taskId !== taskId)
    const nextTimers = index.timers.filter((timer) => timer.taskId !== taskId)
    if (
      nextWorklogs.length === index.worklogs.length &&
      nextTimers.length === index.timers.length
    ) {
      return
    }
    await writeIndex({ worklogs: nextWorklogs, timers: nextTimers })
  })
}

/** 读取某用户的进行中计时器（每用户最多一个）。 */
export async function getActiveTimer(userId: string): Promise<ActiveTimer | null> {
  const id = userId.trim()
  if (id.length === 0) return null
  const index = await readIndex()
  return index.timers.find((timer) => timer.userId === id) ?? null
}

/** 列出全部进行中计时器（测试 / 管理用）。 */
export async function listActiveTimers(): Promise<ActiveTimer[]> {
  const index = await readIndex()
  return [...index.timers].sort((a, b) => a.startedAt.localeCompare(b.startedAt))
}

/** 开始计时：每用户每工作区最多一个计时器。 */
export async function startTimer(
  input: { taskId: string; note?: string | null },
  userId: string,
): Promise<ActiveTimer> {
  const task = await requireTrackableTask(input.taskId.trim())
  const note = normalizeWorklogNote(input.note ?? undefined)
  const { workspaceId } = await workspaceInfo()
  return enqueue(async () => {
    const index = await readIndex()
    if (index.timers.some((timer) => timer.userId === userId)) {
      throw new Error('已有进行中的计时器，请先停止或取消')
    }
    const timer: ActiveTimer = {
      id: randomUUID(),
      workspaceId,
      userId,
      taskId: task.taskId,
      startedAt: new Date().toISOString(),
      note,
    }
    index.timers.push(timer)
    await writeIndex(index)
    return timer
  })
}

/** 停止计时并生成 Worklog（可覆盖备注）。 */
export async function stopTimer(
  userId: string,
  note?: string | null,
): Promise<Worklog> {
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.timers.findIndex((timer) => timer.userId === userId)
    if (position < 0) throw new Error('没有进行中的计时器')
    const timer = index.timers[position]
    const endMsRaw = Date.now()
    const startMs = Date.parse(timer.startedAt)
    const maxEndMs = startMs + MAX_WORKLOG_MINUTES * 60_000
    const endMs = Math.min(endMsRaw, maxEndMs)
    const endedAt = new Date(endMs).toISOString()
    const durationMinutes = Math.max(
      1,
      Math.min(MAX_WORKLOG_MINUTES, computeDurationMinutes(timer.startedAt, endedAt)),
    )
    if (!(await isProjectTimeTrackingEnabledForTask(timer.taskId))) {
      throw new Error('项目未开启时间记录（请先在项目工作流设置中启用 timeTrackingEnabled）')
    }
    const finalNote =
      note !== undefined && note !== null ? normalizeWorklogNote(note) : timer.note
    const now = new Date().toISOString()
    const log: Worklog = {
      id: randomUUID(),
      workspaceId: timer.workspaceId,
      taskId: timer.taskId,
      userId,
      startedAt: timer.startedAt,
      endedAt,
      durationMinutes,
      note: finalNote,
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    index.timers.splice(position, 1)
    index.worklogs.push(log)
    await writeIndex(index)
    return log
  })
}

async function isProjectTimeTrackingEnabledForTask(taskId: string): Promise<boolean> {
  const task = await findTaskById(taskId)
  if (task === null || task.projectId === null) return false
  return isProjectTimeTrackingEnabled(task.projectId)
}

/** 取消当前用户进行中的计时器（不生成 Worklog）。 */
export async function cancelTimer(userId: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readIndex()
    const next = index.timers.filter((timer) => timer.userId !== userId)
    if (next.length === index.timers.length) return false
    await writeIndex({ worklogs: index.worklogs, timers: next })
    return true
  })
}

/** 某任务累计工时（分钟）。 */
export async function trackedMinutesForTask(taskId: string): Promise<number> {
  const index = await readIndex()
  return sumTrackedMinutes(index.worklogs, taskId)
}

/** 全部任务累计工时 map（Task.trackedMinutes 派生使用）。 */
export async function trackedMinutesMap(): Promise<Map<string, number>> {
  const index = await readIndex()
  return trackedMinutesByTask(index.worklogs)
}
