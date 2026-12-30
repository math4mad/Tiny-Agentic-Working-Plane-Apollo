/**
 * Asana 吸纳 P1-16：Recurring Tasks 服务（task-recurrences.json）。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  buildRecurringTaskDraft,
  computeNextRunAt,
  normalizeRecurrenceAction,
  normalizeRecurrenceCron,
  normalizeRecurrenceFrequency,
  normalizeRecurrenceStored,
  normalizeRecurrenceTemplate,
  normalizeRecurrenceTimezone,
  type TaskRecurrence,
  type TaskRecurrenceDraft,
} from '../src/domain/taskRecurrence'
import type { ProjectOpenCodeUsage } from '../src/domain/opencodeUsage'
import { todayIso } from '../src/domain/date'
import { createTask } from './tasks'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'
import { syncOpenCodeGoUsageToProject } from './opencodeUsage'

const FILE = 'task-recurrences.json'
interface Index { recurrences: TaskRecurrence[] }
function filePath(): string { return join(getDataDir(), FILE) }
async function readIndex(): Promise<Index> {
  const parsed = (await readJsonOrNull(filePath())) as Partial<Index> | null
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.recurrences)) return { recurrences: [] }
  return { recurrences: parsed.recurrences.map(normalizeRecurrenceStored).filter((r): r is TaskRecurrence => r !== null) }
}
async function writeIndex(index: Index): Promise<void> {
  await writeTextAtomic(filePath(), `${JSON.stringify(index, null, 2)}\n`)
}
async function validateTemplateProject(template: { projectId: string | null }): Promise<void> {
  if (template.projectId === null) return
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === template.projectId)) throw new Error('项目不存在或无权访问')
}

export async function listTaskRecurrences(projectId?: string | null): Promise<TaskRecurrence[]> {
  return (await readIndex()).recurrences
    .filter((item) => projectId === undefined || projectId === null || projectId.length === 0 ? true : item.template.projectId === projectId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
export async function getTaskRecurrence(id: string): Promise<TaskRecurrence | null> {
  return (await readIndex()).recurrences.find((item) => item.id === id.trim()) ?? null
}
export async function createTaskRecurrence(draft: TaskRecurrenceDraft, createdBy: string): Promise<TaskRecurrence> {
  const template = normalizeRecurrenceTemplate(draft.template)
  const action = normalizeRecurrenceAction(draft.action)
  if (action === 'sync_opencode_go_usage' && template.projectId === null) {
    throw new Error('OpenCode 用量同步动作必须指定目标项目')
  }
  await validateTemplateProject(template)
  const frequency = normalizeRecurrenceFrequency(draft.frequency)
  const cron = normalizeRecurrenceCron(frequency, draft.cron)
  const timezone = normalizeRecurrenceTimezone(draft.timezone)
  const name = typeof draft.name === 'string' && draft.name.trim().length > 0 ? draft.name.trim().slice(0, 120) : `循环：${template.title}`
  const now = new Date()
  const startAt = draft.startAt !== undefined && draft.startAt !== null ? new Date(draft.startAt) : now
  const nextRunAt = computeNextRunAt(cron, timezone, Number.isNaN(startAt.getTime()) ? now : startAt)
  if (nextRunAt === null) throw new Error('无法计算下一次触发时间')
  return enqueue(async () => {
    const index = await readIndex()
    const nowIso = now.toISOString()
    const recurrence: TaskRecurrence = {
      id: randomUUID(), name, cron, timezone, frequency, action, template,
      enabled: draft.enabled !== false,
      nextRunAt, lastRunAt: null, lastCreatedTaskId: null, lastRunError: null,
      createdBy, createdAt: nowIso, updatedAt: nowIso, version: 1,
    }
    index.recurrences.push(recurrence)
    await writeIndex(index)
    return recurrence
  })
}
export async function updateTaskRecurrence(
  id: string,
  patch: {
    name?: string | null
    frequency?: string | null
    cron?: string | null
    timezone?: string | null
    action?: string | null
    template?: unknown
    enabled?: boolean | null
    nextRunAt?: string | null
  },
  options: { expectedVersion?: number } = {},
): Promise<TaskRecurrence> {
  const recurrenceId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.recurrences.find((item) => item.id === recurrenceId)
    if (!current) throw new Error('循环任务规则不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`循环任务规则版本冲突：当前版本为 ${current.version}`)
    }
    const frequency = patch.frequency !== undefined && patch.frequency !== null ? normalizeRecurrenceFrequency(patch.frequency) : current.frequency
    const cron = patch.cron !== undefined && patch.cron !== null ? normalizeRecurrenceCron(frequency, patch.cron) : frequency === current.frequency ? current.cron : normalizeRecurrenceCron(frequency, null)
    const timezone = patch.timezone !== undefined && patch.timezone !== null ? normalizeRecurrenceTimezone(patch.timezone) : current.timezone
    const action =
      patch.action !== undefined && patch.action !== null
        ? normalizeRecurrenceAction(patch.action)
        : current.action
    const template = patch.template !== undefined ? normalizeRecurrenceTemplate(patch.template) : current.template
    if (action === 'sync_opencode_go_usage' && template.projectId === null) {
      throw new Error('OpenCode 用量同步动作必须指定目标项目')
    }
    await validateTemplateProject(template)
    const nextRunAt = patch.nextRunAt !== undefined
      ? patch.nextRunAt !== null && patch.nextRunAt.length > 0
        ? new Date(patch.nextRunAt).toISOString()
        : computeNextRunAt(cron, timezone, new Date())
      : cron !== current.cron || timezone !== current.timezone
        ? computeNextRunAt(cron, timezone, new Date())
        : current.nextRunAt
    if (nextRunAt !== null && Number.isNaN(new Date(nextRunAt).getTime())) throw new Error('nextRunAt 时间格式不合法')
    const updated: TaskRecurrence = {
      ...current,
      name: patch.name !== undefined && patch.name !== null && patch.name.trim().length > 0 ? patch.name.trim().slice(0, 120) : current.name,
      frequency, cron, timezone, action, template, nextRunAt,
      enabled: patch.enabled !== undefined && patch.enabled !== null ? patch.enabled === true : current.enabled,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.recurrences = index.recurrences.map((item) => (item.id === recurrenceId ? updated : item))
    await writeIndex(index)
    return updated
  })
}
export async function deleteTaskRecurrence(id: string): Promise<boolean> {
  const recurrenceId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    if (!index.recurrences.some((item) => item.id === recurrenceId)) throw new Error('循环任务规则不存在或已被删除')
    index.recurrences = index.recurrences.filter((item) => item.id !== recurrenceId)
    await writeIndex(index)
    return true
  })
}
export interface RunTaskRecurrenceResult {
  recurrence: TaskRecurrence
  taskId: string | null
  usage: ProjectOpenCodeUsage | null
  error: string | null
}

export async function runTaskRecurrence(id: string, actorId: string | null = null, now: Date = new Date()): Promise<RunTaskRecurrenceResult> {
  const recurrence = await getTaskRecurrence(id)
  if (!recurrence) throw new Error('循环任务规则不存在或已被删除')
  let taskId: string | null = null
  let usage: ProjectOpenCodeUsage | null = null
  let error: string | null = null
  try {
    if (recurrence.action === 'sync_opencode_go_usage') {
      const projectId = recurrence.template.projectId
      if (projectId === null) throw new Error('OpenCode 用量同步动作必须指定目标项目')
      usage = await syncOpenCodeGoUsageToProject(projectId)
    } else {
      const task = await createTask(buildRecurringTaskDraft(recurrence.template, todayIso(now)), actorId, { actorKind: 'human' })
      taskId = task.id
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  }
  const nextRunAt = computeNextRunAt(recurrence.cron, recurrence.timezone, now)
  const updated = await enqueue(async () => {
    const index = await readIndex()
    const position = index.recurrences.findIndex((item) => item.id === recurrence.id)
    if (position < 0) throw new Error('循环任务规则不存在或已被删除')
    const current = index.recurrences[position]
    const next: TaskRecurrence = {
      ...current,
      lastRunAt: now.toISOString(),
      lastCreatedTaskId: taskId ?? current.lastCreatedTaskId,
      lastRunError: error,
      nextRunAt,
      updatedAt: now.toISOString(),
      version: current.version + 1,
    }
    index.recurrences[position] = next
    await writeIndex(index)
    return next
  })
  return { recurrence: updated, taskId, usage, error }
}
export async function tickTaskRecurrences(now: Date = new Date()): Promise<{ triggered: string[]; createdTaskIds: string[]; errors: Array<{ id: string; error: string }> }> {
  const recurrences = (await readIndex()).recurrences
  const due = recurrences.filter((item) => item.enabled && item.nextRunAt !== null && Date.parse(item.nextRunAt) <= now.getTime())
  const triggered: string[] = []
  const createdTaskIds: string[] = []
  const errors: Array<{ id: string; error: string }> = []
  for (const recurrence of due) {
    try {
      const result = await runTaskRecurrence(recurrence.id, recurrence.createdBy || null, now)
      triggered.push(recurrence.id)
      if (result.taskId !== null) createdTaskIds.push(result.taskId)
      if (result.error !== null) errors.push({ id: recurrence.id, error: result.error })
    } catch (cause) {
      errors.push({ id: recurrence.id, error: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  return { triggered, createdTaskIds, errors }
}
