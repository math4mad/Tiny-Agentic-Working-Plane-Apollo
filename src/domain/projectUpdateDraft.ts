/**
 * Asana 吸纳 P0-5：AI 辅助 Status Update 草稿 + 固定节奏提醒领域纯函数。
 *
 * - 草稿基于可见任务 / 里程碑 / 历史更新做确定性聚合（不依赖外部模型，安全降级）；
 * - 健康度推断：超载 overdue 较多 → off_track，有逾期/阻塞/待评审 → at_risk，否则 on_track；
 * - 提醒设置按项目保存 cron + timezone，校验复用 automation 的 cron / 时区规则。
 */
import {
  isValidCronExpression,
  isValidTimezone,
} from './automation'
import { compareIso, todayIso } from './date'
import type { Milestone, ProjectHealth, ProjectUpdate } from './milestone'
import type { Task } from './task'

export const DEFAULT_PROJECT_UPDATE_CRON = '0 9 * * 1-5'
export const DEFAULT_PROJECT_UPDATE_TIMEZONE = 'UTC'
export const MAX_DRAFT_BODY_LENGTH = 5000

export interface ProjectUpdateDraftStats {
  total: number
  completedRecent: number
  inProgress: number
  review: number
  open: number
  overdue: number
  blocked: number
  milestonesDone: number
  milestonesTotal: number
}

export interface ProjectUpdateDraft {
  projectId: string
  health: ProjectHealth
  body: string
  highlights: string[]
  generatedAt: string
  source: 'deterministic'
  stats: ProjectUpdateDraftStats
}

function truncateBody(text: string): string {
  if (text.length <= MAX_DRAFT_BODY_LENGTH) return text
  return `${text.slice(0, MAX_DRAFT_BODY_LENGTH - 1)}…`
}

function taskLine(task: Task): string {
  const due = task.dueDate !== null ? `（截止 ${task.dueDate}）` : ''
  return `- **${task.title}**${due}`
}

/** 构建项目状态更新草稿（输入任务需已按可见性过滤）。 */
export function buildProjectUpdateDraft(input: {
  projectId: string
  projectName?: string
  tasks: readonly Task[]
  milestones?: readonly Milestone[]
  previousUpdates?: readonly ProjectUpdate[]
  now?: Date
  highlightLimit?: number
}): ProjectUpdateDraft {
  const now = input.now ?? new Date()
  const today = todayIso(now)
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString()
  const projectTasks = input.tasks.filter((task) => task.projectId === input.projectId)
  const active = projectTasks.filter((task) => task.status !== 'completed')
  const completedRecent = projectTasks
    .filter(
      (task) =>
        task.status === 'completed' &&
        task.completedAt !== null &&
        task.completedAt >= weekAgo,
    )
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
  const inProgress = active.filter((task) => task.status === 'in_progress')
  const review = active.filter((task) => task.status === 'review')
  const open = active.filter((task) => task.status === 'open')
  const overdue = active.filter(
    (task) => task.dueDate !== null && compareIso(task.dueDate, today) < 0,
  )
  const blocked = active.filter((task) => (task.blockers ?? 0) > 0 || task.blockedBy.length > 0)
  const milestones = input.milestones ?? []
  const milestonesDone = milestones.filter((milestone) => (milestone.progress?.percent ?? 0) >= 100).length

  const stats: ProjectUpdateDraftStats = {
    total: projectTasks.length,
    completedRecent: completedRecent.length,
    inProgress: inProgress.length,
    review: review.length,
    open: open.length,
    overdue: overdue.length,
    blocked: blocked.length,
    milestonesDone,
    milestonesTotal: milestones.length,
  }

  let health: ProjectHealth = 'on_track'
  const activeCount = active.length
  if (
    (overdue.length >= 3 && overdue.length >= activeCount * 0.5) ||
    blocked.length >= 3
  ) {
    health = 'off_track'
  } else if (overdue.length > 0 || blocked.length > 0 || review.length > 0) {
    health = 'at_risk'
  }

  const highlights: string[] = []
  const limit = Math.max(1, input.highlightLimit ?? 5)
  if (completedRecent.length > 0) highlights.push(`近 7 天完成 ${completedRecent.length} 项任务`)
  if (review.length > 0) highlights.push(`${review.length} 项任务等待评审`)
  if (overdue.length > 0) highlights.push(`${overdue.length} 项任务已逾期`)
  if (blocked.length > 0) highlights.push(`${blocked.length} 项任务被阻塞`)
  if (milestones.length > 0) {
    highlights.push(`里程碑 ${milestonesDone}/${milestones.length} 达成`)
  }
  if (highlights.length === 0) highlights.push('暂无需要重点关注的风险')

  const sections: string[] = []
  const title = input.projectName !== undefined && input.projectName.length > 0
    ? `## ${input.projectName} · 状态更新草稿`
    : '## 项目状态更新草稿'
  sections.push(title)
  sections.push(`生成时间：${now.toISOString()}（确定性聚合草稿，可编辑后发布）`)
  sections.push('')
  sections.push('### 概览')
  sections.push(
    `- 活跃任务 ${activeCount} 项（进行中 ${inProgress.length} / 待评审 ${review.length} / 待办 ${open.length}），近 7 天完成 ${completedRecent.length} 项。`,
  )
  if (milestones.length > 0) {
    sections.push(
      `- 里程碑 ${milestonesDone}/${milestones.length} 已达成：${milestones
        .slice(0, 5)
        .map((milestone) => `${milestone.title}（${milestone.progress?.percent ?? 0}%）`)
        .join('、')}`,
    )
  }
  if (completedRecent.length > 0) {
    sections.push('', '### 近期完成')
    for (const task of completedRecent.slice(0, 5)) sections.push(taskLine(task))
  }
  if (review.length > 0) {
    sections.push('', '### 待评审')
    for (const task of review.slice(0, 5)) sections.push(taskLine(task))
  }
  if (overdue.length > 0 || blocked.length > 0) {
    sections.push('', '### 风险与阻塞')
    for (const task of overdue.slice(0, 5)) sections.push(`- 已逾期：**${task.title}**（${task.dueDate}）`)
    for (const task of blocked.slice(0, 5)) sections.push(`- 被阻塞：**${task.title}**`)
  }
  if (inProgress.length > 0) {
    sections.push('', '### 进行中')
    for (const task of inProgress.slice(0, 5)) sections.push(taskLine(task))
  }
  if (open.length > 0) {
    sections.push('', '### 待办')
    for (const task of open.slice(0, 5)) sections.push(taskLine(task))
  }
  const previous = (input.previousUpdates ?? [])[0]
  if (previous !== undefined) {
    sections.push('', `上一状态：${previous.health}（${previous.createdAt.slice(0, 10)}）`)
  }

  return {
    projectId: input.projectId,
    health,
    body: truncateBody(sections.join('\n').trim()),
    highlights: highlights.slice(0, limit),
    generatedAt: now.toISOString(),
    source: 'deterministic',
    stats,
  }
}

export interface ProjectUpdateReminderSetting {
  projectId: string
  enabled: boolean
  cron: string
  timezone: string
  lastReminderKey: string | null
  lastRemindedAt: string | null
  updatedAt: string
}

export function defaultProjectUpdateReminder(
  projectId: string,
  now: string = new Date().toISOString(),
): ProjectUpdateReminderSetting {
  return {
    projectId,
    enabled: false,
    cron: DEFAULT_PROJECT_UPDATE_CRON,
    timezone: DEFAULT_PROJECT_UPDATE_TIMEZONE,
    lastReminderKey: null,
    lastRemindedAt: null,
    updatedAt: now,
  }
}

export function normalizeProjectUpdateReminder(
  raw: unknown,
  projectId: string,
  now: string = new Date().toISOString(),
): ProjectUpdateReminderSetting {
  const base = defaultProjectUpdateReminder(projectId, now)
  if (typeof raw !== 'object' || raw === null) return base
  const item = raw as Partial<ProjectUpdateReminderSetting>
  let cron = base.cron
  if (typeof item.cron === 'string' && item.cron.trim().length > 0) {
    const candidate = item.cron.trim().replace(/\s+/g, ' ')
    if (isValidCronExpression(candidate)) cron = candidate
  }
  let timezone = base.timezone
  if (typeof item.timezone === 'string' && item.timezone.trim().length > 0) {
    const candidate = item.timezone.trim()
    if (isValidTimezone(candidate)) timezone = candidate
  }
  return {
    projectId,
    enabled: item.enabled === true,
    cron,
    timezone,
    lastReminderKey: typeof item.lastReminderKey === 'string' && item.lastReminderKey.length > 0 ? item.lastReminderKey : null,
    lastRemindedAt: typeof item.lastRemindedAt === 'string' && item.lastRemindedAt.length > 0 ? item.lastRemindedAt : null,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : now,
  }
}

export function applyProjectUpdateReminderPatch(
  current: ProjectUpdateReminderSetting,
  patch: { enabled?: boolean | null; cron?: string | null; timezone?: string | null },
  now: string = new Date().toISOString(),
): ProjectUpdateReminderSetting {
  let cron = current.cron
  if (patch.cron !== undefined && patch.cron !== null) {
    const normalized = patch.cron.trim().replace(/\s+/g, ' ')
    if (!isValidCronExpression(normalized)) {
      throw new Error('提醒 cron 表达式不合法（需 5 段：分 时 日 月 周，例如 0 9 * * 1-5）')
    }
    cron = normalized
  }
  let timezone = current.timezone
  if (patch.timezone !== undefined && patch.timezone !== null) {
    const normalized = patch.timezone.trim()
    if (!isValidTimezone(normalized)) throw new Error('提醒时区不合法（需 IANA 时区，如 Asia/Shanghai）')
    timezone = normalized
  }
  return {
    ...current,
    enabled: patch.enabled !== undefined && patch.enabled !== null ? patch.enabled === true : current.enabled,
    cron,
    timezone,
    updatedAt: now,
  }
}
