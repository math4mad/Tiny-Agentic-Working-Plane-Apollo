/**
 * 任务卡互动计数存储（Human / Agent 的点击与阅读次数）。
 *
 * 存储布局：`<workspace dataDir>/task-engagement.json`
 *   { "version": 1, "tasks": { "<taskId>": { humanClicks, humanReads, agentClicks, agentReads } } }
 *
 * - 与 tasks.json 分离，统计不改变 Task.version / updatedAt，也不触发现有任务更新钩子；
 * - 所有写入经 storage.enqueue 串行化并原子写；
 * - 按工作区 dataDir 隔离；旧文件/损坏字段归一化非负整数；
 * - Human 与 Agent 计数严格分开：只展示 humanClicks，全部计数均可经 GraphQL 读取。
 */
import { join } from 'node:path'
import type { Task } from '../src/domain/task'
import {
  emptyTaskEngagement,
  normalizeTaskEngagement,
  type TaskEngagement,
} from '../src/domain/task'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'

export type TaskEngagementActorKind = 'human' | 'agent'
export type TaskEngagementEvent = 'click' | 'read' | 'click+read'

export interface TaskEngagementDelta {
  clicks?: number
  reads?: number
}

export interface TaskEngagementChangePayload {
  workspaceId: string
  task: Task
  engagement: TaskEngagement
  actorKind: TaskEngagementActorKind
  event: TaskEngagementEvent
  at: string
}

export const TASK_ENGAGEMENT_CHANGED = 'TASK_ENGAGEMENT_CHANGED'
export const TASK_ENGAGEMENT_FILE = 'task-engagement.json'

interface TaskEngagementFile {
  version: 1
  tasks: Record<string, TaskEngagement>
}

function engagementPath(): string {
  return join(getDataDir(), TASK_ENGAGEMENT_FILE)
}

function normalizeFile(raw: unknown): TaskEngagementFile {
  if (typeof raw !== 'object' || raw === null) return { version: 1, tasks: {} }
  const record = raw as Record<string, unknown>
  const rawTasks = record.tasks
  const tasks: Record<string, TaskEngagement> = {}
  if (typeof rawTasks === 'object' && rawTasks !== null) {
    for (const [taskId, value] of Object.entries(rawTasks as Record<string, unknown>)) {
      const key = taskId.trim()
      if (key.length === 0) continue
      tasks[key] = normalizeTaskEngagement(value)
    }
  }
  return { version: 1, tasks }
}

function normalizeDelta(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0
  return Math.max(0, Math.trunc(value))
}

async function readFile(): Promise<TaskEngagementFile> {
  return normalizeFile(await readJsonOrNull(engagementPath()))
}

async function writeFile(file: TaskEngagementFile): Promise<void> {
  await writeTextAtomic(
    engagementPath(),
    `${JSON.stringify({ version: 1, tasks: file.tasks }, null, 2)}\n`,
  )
}

/** 读取当前工作区全部任务的互动计数映射（只读，不创建文件）。 */
export async function readTaskEngagementMap(): Promise<Record<string, TaskEngagement>> {
  return (await readFile()).tasks
}

/** 读取单个任务的互动计数；没有记录时返回全 0（不写文件）。 */
export async function getTaskEngagement(taskId: string): Promise<TaskEngagement> {
  const file = await readFile()
  const stored = file.tasks[taskId]
  return stored === undefined ? emptyTaskEngagement() : normalizeTaskEngagement(stored)
}

/**
 * 原子递增某任务的互动计数并返回最新值。
 * actorKind 决定累加到 human* 还是 agent*；clicks/reads 支持一次提交多个事件（如 Agent 单次取任务同时记点击+阅读）。
 */
export async function incrementTaskEngagement(
  taskId: string,
  actorKind: TaskEngagementActorKind,
  delta: TaskEngagementDelta,
): Promise<TaskEngagement> {
  const id = taskId.trim()
  if (id.length === 0) throw new Error('任务 id 不能为空')
  if (actorKind !== 'human' && actorKind !== 'agent') throw new Error('互动计数主体类型不合法')
  const clicks = normalizeDelta(delta.clicks)
  const reads = normalizeDelta(delta.reads)
  if (clicks === 0 && reads === 0) return getTaskEngagement(id)

  return enqueue(async () => {
    const file = await readFile()
    const current = file.tasks[id] ?? emptyTaskEngagement()
    const next: TaskEngagement = {
      humanClicks: current.humanClicks + (actorKind === 'human' ? clicks : 0),
      humanReads: current.humanReads + (actorKind === 'human' ? reads : 0),
      agentClicks: current.agentClicks + (actorKind === 'agent' ? clicks : 0),
      agentReads: current.agentReads + (actorKind === 'agent' ? reads : 0),
    }
    file.tasks[id] = next
    await writeFile(file)
    return next
  })
}

/** 删除任务时清理其互动计数（保留其他任务）。 */
export async function deleteTaskEngagement(taskId: string): Promise<void> {
  const id = taskId.trim()
  if (id.length === 0) return
  await enqueue(async () => {
    const file = await readFile()
    if (!(id in file.tasks)) return
    delete file.tasks[id]
    await writeFile(file)
  })
}
