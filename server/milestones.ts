/**
 * 项目里程碑（Milestone）与项目健康更新（Project Update）的 B/S 存储。
 *
 * 存储布局（`<workspace dataDir>/`）：
 *   milestones.json        `{ milestones: Milestone[] }`
 *   project-updates.json   `{ updates: ProjectUpdate[] }`
 *
 * 删除里程碑会解除相关任务的 `milestoneId`（保留任务），并递增任务 version。
 */
import { join } from 'node:path'
import { isIsoDate } from '../src/domain/date'
import {
  isValidProjectHealth,
  type Milestone,
  type ProjectHealth,
  type ProjectUpdate,
} from '../src/domain/milestone'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  readTasks,
  writeTasks,
  writeTextAtomic,
} from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const MILESTONES_FILE = 'milestones.json'
const UPDATES_FILE = 'project-updates.json'
const MAX_MILESTONE_TITLE = 120
const MAX_MILESTONE_DESCRIPTION = 2000
const MAX_UPDATE_BODY = 5000

function milestonesPath(): string {
  return join(getDataDir(), MILESTONES_FILE)
}

function updatesPath(): string {
  return join(getDataDir(), UPDATES_FILE)
}

function isMilestone(value: unknown): value is Milestone {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<Milestone>
  return (
    typeof item.id === 'string' &&
    typeof item.projectId === 'string' &&
    typeof item.title === 'string' &&
    typeof item.order === 'number' &&
    typeof item.createdAt === 'string' &&
    typeof item.updatedAt === 'string' &&
    typeof item.version === 'number'
  )
}

function normalizeMilestone(milestone: Milestone): Milestone {
  return {
    ...milestone,
    description: typeof milestone.description === 'string' ? milestone.description : '',
    targetDate: typeof milestone.targetDate === 'string' && milestone.targetDate.length > 0 ? milestone.targetDate : null,
    order: Number.isFinite(milestone.order) ? Math.trunc(milestone.order) : 0,
    version: milestone.version > 0 ? Math.floor(milestone.version) : 1,
  }
}

function isProjectUpdate(value: unknown): value is ProjectUpdate {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<ProjectUpdate>
  return (
    typeof item.id === 'string' &&
    typeof item.projectId === 'string' &&
    isValidProjectHealth(item.health) &&
    typeof item.body === 'string' &&
    typeof item.createdAt === 'string' &&
    typeof item.updatedAt === 'string' &&
    typeof item.version === 'number'
  )
}

function normalizeUpdate(update: ProjectUpdate): ProjectUpdate {
  return {
    ...update,
    authorId: typeof update.authorId === 'string' ? update.authorId : null,
    authorName: typeof update.authorName === 'string' ? update.authorName : '',
    body: typeof update.body === 'string' ? update.body : '',
    version: update.version > 0 ? Math.floor(update.version) : 1,
  }
}

async function readMilestones(): Promise<Milestone[]> {
  const parsed = (await readJsonOrNull(milestonesPath())) as { milestones?: unknown } | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.milestones)) return []
  return parsed.milestones.filter(isMilestone).map(normalizeMilestone)
}

async function writeMilestones(milestones: Milestone[]): Promise<void> {
  await writeTextAtomic(milestonesPath(), `${JSON.stringify({ milestones }, null, 2)}\n`)
}

async function readUpdates(): Promise<ProjectUpdate[]> {
  const parsed = (await readJsonOrNull(updatesPath())) as { updates?: unknown } | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.updates)) return []
  return parsed.updates.filter(isProjectUpdate).map(normalizeUpdate)
}

async function writeUpdates(updates: ProjectUpdate[]): Promise<void> {
  await writeTextAtomic(updatesPath(), `${JSON.stringify({ updates }, null, 2)}\n`)
}

async function requireProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

function validateTitle(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('里程碑名称不能为空')
  const title = raw.trim()
  if (title.length === 0) throw new Error('里程碑名称不能为空')
  if (title.length > MAX_MILESTONE_TITLE) throw new Error(`里程碑名称不能超过 ${MAX_MILESTONE_TITLE} 个字符`)
  return title
}

function validateDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('里程碑说明不合法')
  const description = raw.trim()
  if (description.length > MAX_MILESTONE_DESCRIPTION) {
    throw new Error(`里程碑说明不能超过 ${MAX_MILESTONE_DESCRIPTION} 个字符`)
  }
  return description
}

function validateTargetDate(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('目标日期格式应为 yyyy-mm-dd')
  const targetDate = raw.trim()
  if (targetDate.length === 0) return null
  if (!isIsoDate(targetDate)) throw new Error('目标日期格式应为 yyyy-mm-dd')
  return targetDate
}

function validateUpdateBody(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('项目更新内容不能为空')
  const body = raw.trim()
  if (body.length === 0) throw new Error('项目更新内容不能为空')
  if (body.length > MAX_UPDATE_BODY) throw new Error(`项目更新内容不能超过 ${MAX_UPDATE_BODY} 个字符`)
  return body
}

/** 列出项目的里程碑（按 order 升序，再按创建时间）。 */
export async function listMilestones(projectId: string): Promise<Milestone[]> {
  const milestones = await readMilestones()
  return milestones
    .filter((milestone) => milestone.projectId === projectId)
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt))
}

/** 按 id 读取里程碑。 */
export async function getMilestone(id: string): Promise<Milestone | null> {
  return (await readMilestones()).find((milestone) => milestone.id === id) ?? null
}

/** 校验任务所属里程碑合法：里程碑必须存在且属于任务的项目。 */
export async function assertMilestoneForTask(
  milestoneId: string,
  projectId: string | null,
): Promise<void> {
  if (projectId === null || projectId.trim().length === 0) {
    throw new Error('设置里程碑前必须先为任务指定项目')
  }
  const milestone = await getMilestone(milestoneId)
  if (milestone === null || milestone.projectId !== projectId) {
    throw new Error('里程碑不存在或不属于当前项目')
  }
}

/** 新建里程碑。 */
export async function createMilestone(
  input: {
    projectId: string
    title: string
    description?: string | null
    targetDate?: string | null
    order?: number | null
  },
): Promise<Milestone> {
  const projectId = input.projectId.trim()
  if (projectId.length === 0) throw new Error('项目不存在或无权访问')
  await requireProject(projectId)
  const title = validateTitle(input.title)
  const description = validateDescription(input.description)
  const targetDate = validateTargetDate(input.targetDate)
  return enqueue(async () => {
    const milestones = await readMilestones()
    const siblings = milestones.filter((milestone) => milestone.projectId === projectId)
    const maxOrder = siblings.reduce((max, milestone) => Math.max(max, milestone.order), -1)
    const order =
      typeof input.order === 'number' && Number.isFinite(input.order)
        ? Math.trunc(input.order)
        : maxOrder + 1
    const now = new Date().toISOString()
    const milestone: Milestone = {
      id: crypto.randomUUID(),
      projectId,
      title,
      description,
      targetDate,
      order,
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    milestones.push(milestone)
    await writeMilestones(milestones)
    return milestone
  })
}

/** 更新里程碑；expectedVersion 冲突时拒绝。 */
export async function updateMilestone(
  id: string,
  patch: {
    title?: string | null
    description?: string | null
    targetDate?: string | null
    order?: number | null
  },
  options: { expectedVersion?: number } = {},
): Promise<Milestone> {
  const title = patch.title !== undefined ? validateTitle(patch.title) : undefined
  const description = patch.description !== undefined ? validateDescription(patch.description) : undefined
  const targetDate = patch.targetDate !== undefined ? validateTargetDate(patch.targetDate) : undefined
  return enqueue(async () => {
    const milestones = await readMilestones()
    const current = milestones.find((milestone) => milestone.id === id)
    if (current === undefined) throw new Error('里程碑不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`里程碑版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const updated: Milestone = {
      ...current,
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(targetDate !== undefined ? { targetDate } : {}),
      ...(typeof patch.order === 'number' && Number.isFinite(patch.order)
        ? { order: Math.trunc(patch.order) }
        : {}),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    await writeMilestones(milestones.map((milestone) => (milestone.id === id ? updated : milestone)))
    return updated
  })
}

/** 删除里程碑；同时解除相关任务的 milestoneId（保留任务）。 */
export async function deleteMilestone(id: string): Promise<void> {
  await enqueue(async () => {
    const milestones = await readMilestones()
    if (!milestones.some((milestone) => milestone.id === id)) {
      throw new Error('里程碑不存在或已被删除')
    }
    await writeMilestones(milestones.filter((milestone) => milestone.id !== id))
    const tasks = await readTasks()
    let changed = false
    const now = new Date().toISOString()
    const nextTasks = tasks.map((task) => {
      if (task.milestoneId !== id) return task
      changed = true
      return { ...task, milestoneId: null, version: task.version + 1, updatedAt: now }
    })
    if (changed) await writeTasks(nextTasks)
  })
}

/** 列出项目的更新（新 → 旧）。 */
export async function listProjectUpdates(projectId: string): Promise<ProjectUpdate[]> {
  const updates = await readUpdates()
  return updates
    .map((update, index) => ({ update, index }))
    .filter(({ update }) => update.projectId === projectId)
    .sort(
      (a, b) =>
        b.update.createdAt.localeCompare(a.update.createdAt) || b.index - a.index,
    )
    .map(({ update }) => update)
}

/** 新建项目健康更新。 */
export async function createProjectUpdate(
  input: {
    projectId: string
    health: ProjectHealth | string
    body: string
  },
  author: { id: string | null; name: string },
): Promise<ProjectUpdate> {
  const projectId = input.projectId.trim()
  if (projectId.length === 0) throw new Error('项目不存在或无权访问')
  await requireProject(projectId)
  if (!isValidProjectHealth(input.health)) throw new Error('项目健康度不合法')
  const health: ProjectHealth = input.health
  const body = validateUpdateBody(input.body)
  return enqueue(async () => {
    const updates = await readUpdates()
    const now = new Date().toISOString()
    const update: ProjectUpdate = {
      id: crypto.randomUUID(),
      projectId,
      health,
      body,
      authorId: author.id,
      authorName: author.name,
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    updates.push(update)
    await writeUpdates(updates)
    return update
  })
}

/** 更新已有项目更新（健康度 / 正文）；支持 optimistic lock。 */
export async function updateProjectUpdate(
  id: string,
  patch: { health?: ProjectHealth | string | null; body?: string | null },
  options: { expectedVersion?: number } = {},
): Promise<ProjectUpdate> {
  const body = patch.body !== undefined ? validateUpdateBody(patch.body) : undefined
  if (patch.health !== undefined && !isValidProjectHealth(patch.health)) {
    throw new Error('项目健康度不合法')
  }
  return enqueue(async () => {
    const updates = await readUpdates()
    const current = updates.find((update) => update.id === id)
    if (current === undefined) throw new Error('项目更新不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`项目更新版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const updated: ProjectUpdate = {
      ...current,
      ...(patch.health !== undefined && isValidProjectHealth(patch.health) ? { health: patch.health } : {}),
      ...(body !== undefined ? { body } : {}),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    await writeUpdates(updates.map((update) => (update.id === id ? updated : update)))
    return updated
  })
}

/** 删除项目更新。 */
export async function deleteProjectUpdate(id: string): Promise<void> {
  await enqueue(async () => {
    const updates = await readUpdates()
    if (!updates.some((update) => update.id === id)) {
      throw new Error('项目更新不存在或已被删除')
    }
    await writeUpdates(updates.filter((update) => update.id !== id))
  })
}
