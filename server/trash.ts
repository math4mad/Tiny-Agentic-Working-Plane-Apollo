/**
 * 任务垃圾箱服务：`<workspace dataDir>/task-trash.json` + `trash-settings.json`。
 *
 * - `trashTask(id, deletedBy)`：把任务从 tasks.json 移入垃圾箱（不删除协作记录 / 评论 / KDEC / worklog）；
 * - `restoreTrashedTask(id)`：从垃圾箱恢复任务（保留原协作记录；清理失效 parentId / claim；version+1）；
 * - `purgeTrashEntry(id)`：从垃圾箱移除并永久清理关联记录（复用 `deleteTask` 的级联清理）；
 * - `purgeExpiredTrash(now)`：按当前保留天数清理到期条目；
 * - `getTrashSettings` / `updateTrashSettings`：工作区级保留天数（默认 30 天，1–365 天）。
 */
import { join } from 'node:path'
import type { Actor } from '../src/domain/activity'
import {
  computeTrashExpiresAt,
  DEFAULT_TRASH_SETTINGS,
  isTrashEntryExpired,
  normalizeTrashEntry,
  normalizeTrashRetentionDays,
  normalizeTrashSettings,
  sortTrashEntries,
  type TrashEntry,
  type TrashSettings,
} from '../src/domain/trash'
import type { Task } from '../src/domain/task'
import { enqueue, getDataDir, readJsonOrNull, readTasks, writeTasks, writeTextAtomic } from './storage'
import { deleteTask } from './tasks'

const TRASH_FILE = 'task-trash.json'
const TRASH_SETTINGS_FILE = 'trash-settings.json'

interface TrashIndex {
  version: 1
  entries: TrashEntry[]
}

export interface TaskTrashEntryView {
  id: string
  title: string
  notes: string
  status: Task['status']
  priority: Task['priority']
  bucket: Task['bucket']
  projectId: string | null
  tags: string[]
  deletedAt: string
  expiresAt: string
  retentionDays: number
  deletedBy: Actor
}

function trashPath(): string {
  return join(getDataDir(), TRASH_FILE)
}

function settingsPath(): string {
  return join(getDataDir(), TRASH_SETTINGS_FILE)
}

function normalizeTrashIndex(raw: unknown): TrashIndex {
  if (Array.isArray(raw)) {
    return {
      version: 1,
      entries: raw.map(normalizeTrashEntry).filter((entry): entry is TrashEntry => entry !== null),
    }
  }
  if (typeof raw !== 'object' || raw === null) return { version: 1, entries: [] }
  const record = raw as { entries?: unknown }
  if (!Array.isArray(record.entries)) return { version: 1, entries: [] }
  return {
    version: 1,
    entries: record.entries
      .map(normalizeTrashEntry)
      .filter((entry): entry is TrashEntry => entry !== null),
  }
}

async function readTrashIndex(): Promise<TrashIndex> {
  return normalizeTrashIndex(await readJsonOrNull(trashPath()))
}

async function writeTrashIndex(index: TrashIndex): Promise<void> {
  await writeTextAtomic(trashPath(), `${JSON.stringify(index, null, 2)}\n`)
}

async function readTrashEntries(): Promise<TrashEntry[]> {
  return sortTrashEntries((await readTrashIndex()).entries)
}

async function writeTrashEntries(entries: readonly TrashEntry[]): Promise<void> {
  await writeTrashIndex({ version: 1, entries: sortTrashEntries(entries) })
}

/** 读取工作区垃圾箱保留设置（默认 30 天）。 */
export async function getTrashSettings(): Promise<TrashSettings> {
  const raw = await readJsonOrNull(settingsPath())
  if (raw === null) return { ...DEFAULT_TRASH_SETTINGS }
  return normalizeTrashSettings(raw)
}

/** 更新垃圾箱保留天数（1–365 天）。 */
export async function updateTrashSettings(
  retentionDays: number,
): Promise<TrashSettings> {
  const normalized = normalizeTrashRetentionDays(retentionDays)
  return enqueue(async () => {
    const next: TrashSettings = {
      retentionDays: normalized,
      updatedAt: new Date().toISOString(),
    }
    await writeTextAtomic(settingsPath(), `${JSON.stringify(next, null, 2)}\n`)
    return next
  })
}

/** 列出全部垃圾箱条目（按删除时间倒序；不过滤可见性，由 resolver 用 canViewTask 过滤）。 */
export async function listTrashEntries(): Promise<TrashEntry[]> {
  return readTrashEntries()
}

/** 按任务 id 读取垃圾箱条目。 */
export async function getTrashEntry(id: string): Promise<TrashEntry | null> {
  const trimmed = id.trim()
  if (trimmed.length === 0) return null
  const entries = await readTrashEntries()
  return entries.find((entry) => entry.task.id === trimmed) ?? null
}

/** 把任务移入垃圾箱（不清理关联数据；子任务 parentId 解除并保留独立任务）。 */
export async function trashTask(
  id: string,
  deletedBy: Actor,
): Promise<TrashEntry | null> {
  const taskId = id.trim()
  if (taskId.length === 0) return null
  return enqueue(async () => {
    const tasks = await readTasks()
    const target = tasks.find((task) => task.id === taskId)
    if (target === undefined) return null
    const now = new Date().toISOString()
    const nextTasks = tasks
      .filter((task) => task.id !== taskId)
      .map((task) =>
        task.parentId === taskId
          ? { ...task, parentId: null, version: task.version + 1, updatedAt: now }
          : task,
      )
    await writeTasks(nextTasks)
    const entries = await readTrashEntries()
    const filtered = entries.filter((entry) => entry.task.id !== taskId)
    const entry: TrashEntry = {
      task: { ...target, claimedBy: null, claimedAt: null },
      deletedAt: now,
      deletedBy,
    }
    filtered.push(entry)
    await writeTrashEntries(filtered)
    return entry
  })
}

/** 从垃圾箱恢复任务；保留关联活动 / 评论 / KDEC / worklogs；失效 parentId 置空。 */
export async function restoreTrashedTask(id: string): Promise<Task | null> {
  const taskId = id.trim()
  if (taskId.length === 0) return null
  return enqueue(async () => {
    const entries = await readTrashEntries()
    const entry = entries.find((item) => item.task.id === taskId)
    if (entry === undefined) return null
    const tasks = await readTasks()
    if (tasks.some((task) => task.id === taskId)) {
      throw new Error('任务已处于活动列表，不能重复恢复')
    }
    const now = new Date().toISOString()
    const parentId =
      entry.task.parentId !== null && tasks.some((task) => task.id === entry.task.parentId)
        ? entry.task.parentId
        : null
    const restored: Task = {
      ...entry.task,
      parentId,
      claimedBy: null,
      claimedAt: null,
      version: entry.task.version + 1,
      updatedAt: now,
    }
    await writeTasks([...tasks, restored])
    await writeTrashEntries(entries.filter((item) => item.task.id !== taskId))
    return restored
  })
}

/** 永久删除垃圾箱条目并清理其关联数据（活动 / 评论 / KDEC / 关系 / worklogs）。 */
export async function purgeTrashEntry(id: string): Promise<TrashEntry | null> {
  const taskId = id.trim()
  if (taskId.length === 0) return null
  const entry = await enqueue(async () => {
    const entries = await readTrashEntries()
    const target = entries.find((item) => item.task.id === taskId)
    if (target === undefined) return null
    await writeTrashEntries(entries.filter((item) => item.task.id !== taskId))
    return target
  })
  if (entry !== null) {
    // deleteTask 会先尝试从 tasks.json 移除（已不在），再级联清理各类关联记录。
    await deleteTask(entry.task.id)
  }
  return entry
}

/** 清理所有已到期垃圾箱条目（返回被清理的任务 id 列表）。 */
export async function purgeExpiredTrash(
  now: Date = new Date(),
): Promise<{ purged: string[] }> {
  const settings = await getTrashSettings()
  const expired = await enqueue(async () => {
    const entries = await readTrashEntries()
    const due = entries.filter((entry) => isTrashEntryExpired(entry, settings.retentionDays, now))
    if (due.length === 0) return []
    const remaining = entries.filter(
      (entry) => !isTrashEntryExpired(entry, settings.retentionDays, now),
    )
    await writeTrashEntries(remaining)
    return due
  })
  for (const entry of expired) {
    await deleteTask(entry.task.id)
  }
  return { purged: expired.map((entry) => entry.task.id) }
}

/** 把垃圾箱条目转换为 GraphQL / UI 视图（按当前 retentionDays 计算 expiresAt）。 */
export function toTaskTrashEntryView(
  entry: TrashEntry,
  retentionDays: number,
): TaskTrashEntryView {
  return {
    id: entry.task.id,
    title: entry.task.title,
    notes: entry.task.notes,
    status: entry.task.status,
    priority: entry.task.priority,
    bucket: entry.task.bucket,
    projectId: entry.task.projectId,
    tags: entry.task.tags,
    deletedAt: entry.deletedAt,
    expiresAt: computeTrashExpiresAt(entry.deletedAt, retentionDays),
    retentionDays,
    deletedBy: entry.deletedBy,
  }
}
