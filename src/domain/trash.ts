/**
 * 任务垃圾箱（Trash）领域模型与时间计算。
 *
 * - 删除任务卡改为「移入垃圾箱」：任务对象连同协作记录暂时保留，超过保留天数后自动永久清理；
 * - 保留天数由工作区设置 `trash-settings.json` 控制（默认 30 天，1–365 天）；
 * - 到期时间按「deletedAt + 当前 retentionDays」动态计算（修改设置对已在垃圾箱的任务立即生效）。
 */
import type { Actor } from './activity'
import { normalizeTask, type Task } from './task'

export const DEFAULT_TRASH_RETENTION_DAYS = 30
export const MIN_TRASH_RETENTION_DAYS = 1
export const MAX_TRASH_RETENTION_DAYS = 365

const DAY_MS = 24 * 60 * 60 * 1000

export interface TrashEntry {
  task: Task
  deletedAt: string
  deletedBy: Actor
}

export interface TrashSettings {
  retentionDays: number
  updatedAt: string
}

export const DEFAULT_TRASH_SETTINGS: TrashSettings = {
  retentionDays: DEFAULT_TRASH_RETENTION_DAYS,
  updatedAt: new Date(0).toISOString(),
}

/** 把输入归一化为合法保留天数；非法值抛出可读错误。 */
export function normalizeTrashRetentionDays(value: unknown): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim().length > 0
        ? Number(value)
        : Number.NaN
  if (!Number.isFinite(numeric)) {
    throw new Error(`垃圾箱保留天数必须是 ${MIN_TRASH_RETENTION_DAYS}–${MAX_TRASH_RETENTION_DAYS} 的整数`)
  }
  const days = Math.trunc(numeric)
  if (days < MIN_TRASH_RETENTION_DAYS || days > MAX_TRASH_RETENTION_DAYS) {
    throw new Error(`垃圾箱保留天数必须在 ${MIN_TRASH_RETENTION_DAYS}–${MAX_TRASH_RETENTION_DAYS} 天之间`)
  }
  return days
}

/** 归一化垃圾箱设置（读盘兼容旧数据 / 损坏数据）。 */
export function normalizeTrashSettings(raw: unknown, now: string = new Date().toISOString()): TrashSettings {
  if (typeof raw !== 'object' || raw === null) {
    return { retentionDays: DEFAULT_TRASH_RETENTION_DAYS, updatedAt: now }
  }
  const record = raw as { retentionDays?: unknown; updatedAt?: unknown }
  let retentionDays = DEFAULT_TRASH_RETENTION_DAYS
  try {
    if (record.retentionDays !== undefined) {
      retentionDays = normalizeTrashRetentionDays(record.retentionDays)
    }
  } catch {
    retentionDays = DEFAULT_TRASH_RETENTION_DAYS
  }
  const updatedAt =
    typeof record.updatedAt === 'string' && Number.isFinite(Date.parse(record.updatedAt))
      ? record.updatedAt
      : now
  return { retentionDays, updatedAt }
}

/** 计算到期时间（ISO）；deletedAt 非法时回退当前时间。 */
export function computeTrashExpiresAt(
  deletedAt: string,
  retentionDays: number,
  nowMs: number = Date.now(),
): string {
  const parsed = Date.parse(deletedAt)
  const base = Number.isFinite(parsed) ? parsed : nowMs
  const days = Number.isFinite(retentionDays) ? Math.max(0, retentionDays) : DEFAULT_TRASH_RETENTION_DAYS
  return new Date(base + days * DAY_MS).toISOString()
}

/** 某条垃圾箱记录在当前保留天数 / 当前时间下是否已到期。 */
export function isTrashEntryExpired(
  entry: Pick<TrashEntry, 'deletedAt'>,
  retentionDays: number,
  now: Date | string = new Date(),
): boolean {
  const nowMs = typeof now === 'string' ? Date.parse(now) : now.getTime()
  if (!Number.isFinite(nowMs)) return false
  const expiresAt = Date.parse(computeTrashExpiresAt(entry.deletedAt, retentionDays, nowMs))
  return Number.isFinite(expiresAt) && expiresAt <= nowMs
}

/** 距离到期剩余天数（向上取整，最小 0；用于 UI 展示）。 */
export function remainingTrashDays(expiresAt: string, now: Date = new Date()): number {
  const diff = Date.parse(expiresAt) - now.getTime()
  if (!Number.isFinite(diff) || diff <= 0) return 0
  return Math.ceil(diff / DAY_MS)
}

/** 归一化单条垃圾箱记录；任务本体必须可归一化，否则丢弃。 */
export function normalizeTrashEntry(raw: unknown): TrashEntry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as { task?: unknown; deletedAt?: unknown; deletedBy?: unknown }
  if (typeof record.task !== 'object' || record.task === null) return null
  const rawTask = record.task as { id?: unknown; title?: unknown }
  if (typeof rawTask.id !== 'string' || typeof rawTask.title !== 'string') return null
  const task = normalizeTask(rawTask as Task)
  const deletedAt =
    typeof record.deletedAt === 'string' && Number.isFinite(Date.parse(record.deletedAt))
      ? record.deletedAt
      : new Date().toISOString()
  const rawActor =
    typeof record.deletedBy === 'object' && record.deletedBy !== null
      ? (record.deletedBy as { kind?: unknown; name?: unknown; modelId?: unknown })
      : null
  const deletedBy: Actor = {
    kind: rawActor?.kind === 'agent' ? 'agent' : 'human',
    name:
      typeof rawActor?.name === 'string' && rawActor.name.trim().length > 0
        ? rawActor.name.trim()
        : 'Unknown',
    modelId:
      typeof rawActor?.modelId === 'string' && rawActor.modelId.trim().length > 0
        ? rawActor.modelId.trim()
        : null,
  }
  return { task, deletedAt, deletedBy }
}

/** 垃圾箱列表排序：最近删除的在前。 */
export function sortTrashEntries(entries: readonly TrashEntry[]): TrashEntry[] {
  return [...entries].sort(
    (a, b) => b.deletedAt.localeCompare(a.deletedAt) || a.task.id.localeCompare(b.task.id),
  )
}
