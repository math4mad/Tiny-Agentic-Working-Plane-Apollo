/**
 * Asana 吸纳 P0-5：Status Update 草稿生成 + 提醒调度服务。
 *
 * - 草稿只读取当前主体可见的任务（canViewTask）、里程碑与历史更新，返回确定性 Markdown；
 * - 提醒设置存储 `<dataDir>/project-update-reminders.json`，按项目 cron + timezone 触发；
 * - tickProjectUpdateReminders 复用 automation 的 cron 匹配并在触发时通知工作区管理员。
 */
import { join } from 'node:path'
import { cronMatches, zonedMinuteKey } from '../src/domain/automation'
import { buildProjectUpdateDraft, normalizeProjectUpdateReminder, applyProjectUpdateReminderPatch, defaultProjectUpdateReminder, type ProjectUpdateDraft, type ProjectUpdateReminderSetting } from '../src/domain/projectUpdateDraft'
import { appendAuditEvent } from './audit'
import { notifyWorkspaceManagersSafe } from './inbox'
import { listMilestones, listProjectUpdates } from './milestones'
import { enqueue, getDataDir, readJsonOrNull, readTasks, workspaceInfo, writeTextAtomic } from './storage'
import { canViewTask, type AccessContext } from './taskAccess'
import { getWorkspaceOrg } from './workspaceOrg'

const REMINDERS_FILE = 'project-update-reminders.json'

interface ReminderIndex {
  settings: Record<string, ProjectUpdateReminderSetting>
}

function remindersPath(): string {
  return join(getDataDir(), REMINDERS_FILE)
}

async function readIndex(): Promise<ReminderIndex> {
  const parsed = (await readJsonOrNull(remindersPath())) as Partial<ReminderIndex> | null
  if (parsed === null || typeof parsed !== 'object' || typeof parsed.settings !== 'object' || parsed.settings === null) {
    return { settings: {} }
  }
  const settings: Record<string, ProjectUpdateReminderSetting> = {}
  for (const [projectId, raw] of Object.entries(parsed.settings)) {
    settings[projectId] = normalizeProjectUpdateReminder(raw, projectId)
  }
  return { settings }
}

async function writeIndex(index: ReminderIndex): Promise<void> {
  await writeTextAtomic(remindersPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function normalizeProjectId(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) throw new Error('项目不能为空')
  return raw.trim()
}

async function requireProject(projectId: string) {
  const org = await getWorkspaceOrg()
  const project = org.projects.find((item) => item.id === projectId)
  if (project === undefined) throw new Error('项目不存在或无权访问')
  return project
}

/** 生成项目状态更新草稿（仅使用当前主体可见的任务）。 */
export async function generateProjectUpdateDraft(
  access: AccessContext,
  rawProjectId: string,
  options: { now?: Date } = {},
): Promise<ProjectUpdateDraft> {
  const projectId = normalizeProjectId(rawProjectId)
  const project = await requireProject(projectId)
  const [allTasks, milestones, updates] = await Promise.all([
    readTasks(),
    listMilestones(projectId),
    listProjectUpdates(projectId),
  ])
  const visibleTasks = allTasks.filter((task) => canViewTask(task, access))
  return buildProjectUpdateDraft({
    projectId,
    projectName: project.name,
    tasks: visibleTasks,
    milestones,
    previousUpdates: updates,
    now: options.now,
  })
}

export async function getProjectUpdateReminder(
  rawProjectId: string,
): Promise<ProjectUpdateReminderSetting> {
  const projectId = normalizeProjectId(rawProjectId)
  const index = await readIndex()
  const stored = index.settings[projectId]
  return stored !== undefined ? stored : defaultProjectUpdateReminder(projectId)
}

export async function updateProjectUpdateReminder(
  rawProjectId: string,
  patch: { enabled?: boolean | null; cron?: string | null; timezone?: string | null },
): Promise<ProjectUpdateReminderSetting> {
  const projectId = normalizeProjectId(rawProjectId)
  await requireProject(projectId)
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.settings[projectId] ?? defaultProjectUpdateReminder(projectId)
    const next = applyProjectUpdateReminderPatch(current, patch)
    index.settings[projectId] = next
    await writeIndex(index)
    return next
  })
}

/** 扫描到期项目状态更新提醒；同一分钟只触发一次（在目标工作区上下文中调用）。 */
export async function tickProjectUpdateReminders(
  now: Date = new Date(),
): Promise<{ triggered: string[] }> {
  const index = await readIndex()
  const due: Array<{ setting: ProjectUpdateReminderSetting; minuteKey: string }> = []
  for (const setting of Object.values(index.settings)) {
    if (!setting.enabled) continue
    if (!cronMatches(setting.cron, now, setting.timezone)) continue
    const minuteKey = zonedMinuteKey(now, setting.timezone)
    if (setting.lastReminderKey === minuteKey) continue
    due.push({ setting, minuteKey })
  }
  const triggered: string[] = []
  for (const { setting, minuteKey } of due) {
    const claimed = await enqueue(async () => {
      const current = await readIndex()
      const existing = current.settings[setting.projectId]
      if (existing === undefined || !existing.enabled || existing.lastReminderKey === minuteKey) return false
      current.settings[setting.projectId] = {
        ...existing,
        lastReminderKey: minuteKey,
        lastRemindedAt: now.toISOString(),
      }
      await writeIndex(current)
      return true
    })
    if (!claimed) continue
    const org = await getWorkspaceOrg()
    const project = org.projects.find((item) => item.id === setting.projectId)
    if (project === undefined) continue
    const { workspaceId } = await workspaceInfo()
    await notifyWorkspaceManagersSafe({
      kind: 'project_update_reminder',
      priority: 'normal',
      title: `请更新项目状态：${project.name}`,
      summary: `到达项目状态更新提醒时间（cron ${setting.cron} · ${setting.timezone}）`,
      actorKind: 'system',
      actorName: 'Working Plane',
      projectId: setting.projectId,
      dedupeKey: `project_update_reminder:${setting.projectId}:${minuteKey}`,
    })
    await appendAuditEvent({
      actor: { id: null, name: 'system', kind: 'system' },
      action: 'project_update.reminder_triggered',
      targetType: 'project',
      targetId: setting.projectId,
      workspaceId,
      detail: `cron=${setting.cron}; timezone=${setting.timezone}; key=${minuteKey}`,
    })
    triggered.push(setting.projectId)
  }
  return { triggered }
}
