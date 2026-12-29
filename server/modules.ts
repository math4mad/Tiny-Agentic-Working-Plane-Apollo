/**
 * 项目交付模块（Module）服务（Plane 吸纳 P1-1b）：`<workspace dataDir>/modules.json`
 * `{ modules: Module[] }`。
 *
 * - Module 归属单个项目；标题项目内唯一（忽略大小写）；
 * - 状态 planned / in_progress / paused / completed；标题 / 说明 / 负责人 / 成员 / 起止日期；
 * - 一个任务可以属于多个 Module（Task.moduleIds），且 Module 必须与任务同项目；
 * - deleteModule 从相关任务的 moduleIds 中移除该模块（保留任务）并递增任务 version；
 * - 进度由任务实时派生（moduleProgress），不存储冗余计数。
 */
import { join } from 'node:path'
import { isIsoDate } from '../src/domain/date'
import {
  isValidModuleStatus,
  moduleProgress,
  normalizeModule,
  normalizeModuleMemberIds,
  type Module,
  type ModuleStatus,
} from '../src/domain/module'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  readTasks,
  workspaceInfo,
  writeTasks,
  writeTextAtomic,
} from './storage'
import { getWorkspaceMemberIds } from './workspaces'
import { getWorkspaceOrg } from './workspaceOrg'

const MODULES_FILE = 'modules.json'
const MAX_MODULE_TITLE = 120
const MAX_MODULE_DESCRIPTION = 2000
const MAX_MODULE_ID = 120

function modulesPath(): string {
  return join(getDataDir(), MODULES_FILE)
}

async function readModules(): Promise<Module[]> {
  const parsed = (await readJsonOrNull(modulesPath())) as { modules?: unknown } | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.modules)) return []
  return parsed.modules
    .map(normalizeModule)
    .filter((module): module is Module => module !== null)
}

async function writeModules(modules: Module[]): Promise<void> {
  await writeTextAtomic(modulesPath(), `${JSON.stringify({ modules }, null, 2)}\n`)
}

async function requireProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

function validateTitle(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('模块名称不能为空')
  const title = raw.trim()
  if (title.length === 0) throw new Error('模块名称不能为空')
  if (title.length > MAX_MODULE_TITLE) {
    throw new Error(`模块名称不能超过 ${MAX_MODULE_TITLE} 个字符`)
  }
  return title
}

function validateDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('模块说明不合法')
  const description = raw.trim()
  if (description.length > MAX_MODULE_DESCRIPTION) {
    throw new Error(`模块说明不能超过 ${MAX_MODULE_DESCRIPTION} 个字符`)
  }
  return description
}

function validateDate(raw: unknown, label: string): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error(`${label}格式应为 yyyy-mm-dd`)
  const value = raw.trim()
  if (value.length === 0) return null
  if (!isIsoDate(value)) throw new Error(`${label}格式应为 yyyy-mm-dd`)
  return value
}

/** 校验起止日期：要么都为空，要么都有值且 startDate <= targetDate。 */
function validateDateRange(startDate: string | null, targetDate: string | null): void {
  if (startDate === null && targetDate === null) return
  if (startDate === null || targetDate === null) {
    throw new Error('模块开始日期与目标日期必须同时填写或同时留空')
  }
  if (startDate > targetDate) throw new Error('模块开始日期不能晚于目标日期')
}

function validateLeadId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('模块负责人不合法')
  const leadId = raw.trim()
  if (leadId.length === 0) return null
  if (leadId.length > MAX_MODULE_ID) throw new Error('模块负责人不合法')
  return leadId
}

function validateMemberIds(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined
  if (raw === null) return []
  if (!Array.isArray(raw)) throw new Error('模块成员不合法')
  const memberIds = normalizeModuleMemberIds(raw)
  if (memberIds.some((id) => id.length > MAX_MODULE_ID)) throw new Error('模块成员不合法')
  return memberIds
}

async function assertMembers(leadId: string | null, memberIds: readonly string[]): Promise<void> {
  if (leadId === null && memberIds.length === 0) return
  const { workspaceId } = await workspaceInfo()
  const allowed = new Set(await getWorkspaceMemberIds(workspaceId))
  if (leadId !== null && !allowed.has(leadId)) {
    throw new Error('模块负责人不存在或不是工作区成员')
  }
  const invalid = memberIds.filter((id) => !allowed.has(id))
  if (invalid.length > 0) {
    throw new Error('模块成员不存在或不是工作区成员')
  }
}

function validateStatusForCreate(raw: unknown): ModuleStatus {
  if (raw === undefined || raw === null) return 'planned'
  if (!isValidModuleStatus(raw)) {
    throw new Error('模块状态不合法（可用：planned / in_progress / paused / completed）')
  }
  return raw
}

function validateStatusForUpdate(raw: unknown): ModuleStatus {
  if (!isValidModuleStatus(raw)) {
    throw new Error('模块状态不合法（可用：planned / in_progress / paused / completed）')
  }
  return raw
}

function assertUniqueTitle(modules: readonly Module[], projectId: string, title: string, selfId?: string): void {
  const normalized = title.trim().toLowerCase()
  const duplicate = modules.some(
    (module) =>
      module.projectId === projectId &&
      module.id !== selfId &&
      module.title.trim().toLowerCase() === normalized,
  )
  if (duplicate) throw new Error('当前项目已存在同名模块')
}

/** 列出项目的模块（按开始日期升序，无日期排后；再按创建时间）。 */
export async function listModules(projectId: string): Promise<Module[]> {
  const modules = await readModules()
  return modules
    .filter((module) => module.projectId === projectId)
    .sort(
      (a, b) =>
        (a.startDate ?? '9999-99-99').localeCompare(b.startDate ?? '9999-99-99') ||
        a.createdAt.localeCompare(b.createdAt),
    )
}

/** 按 id 读取模块。 */
export async function getModule(id: string): Promise<Module | null> {
  const moduleId = id.trim()
  if (moduleId.length === 0) return null
  return (await readModules()).find((module) => module.id === moduleId) ?? null
}

/** 校验任务所属模块列表合法：项目非空、每个模块都存在且属于任务项目。 */
export async function assertModulesForTask(
  moduleIds: readonly string[],
  projectId: string | null,
): Promise<void> {
  const normalized = normalizeModuleMemberIds(moduleIds)
  if (normalized.length === 0) return
  if (projectId === null || projectId.trim().length === 0) {
    throw new Error('设置模块前必须先为任务指定项目')
  }
  const modules = await readModules()
  const byId = new Map(modules.map((module) => [module.id, module]))
  for (const moduleId of normalized) {
    const module = byId.get(moduleId)
    if (module === undefined || module.projectId !== projectId) {
      throw new Error('模块不存在或不属于当前项目')
    }
  }
}

/** 新建模块。 */
export async function createModule(input: {
  projectId: string
  title: string
  description?: string | null
  leadId?: string | null
  memberIds?: string[] | null
  status?: string | null
  startDate?: string | null
  targetDate?: string | null
}): Promise<Module> {
  const projectId = input.projectId.trim()
  if (projectId.length === 0) throw new Error('项目不存在或无权访问')
  await requireProject(projectId)
  const title = validateTitle(input.title)
  const description = validateDescription(input.description)
  const leadId = validateLeadId(input.leadId)
  const memberIds = validateMemberIds(input.memberIds) ?? []
  await assertMembers(leadId, memberIds)
  const startDate = validateDate(input.startDate, '模块开始日期')
  const targetDate = validateDate(input.targetDate, '模块目标日期')
  validateDateRange(startDate, targetDate)
  const status = validateStatusForCreate(input.status)
  return enqueue(async () => {
    const modules = await readModules()
    assertUniqueTitle(modules, projectId, title)
    const now = new Date().toISOString()
    const module: Module = {
      id: crypto.randomUUID(),
      projectId,
      title,
      description,
      leadId,
      memberIds,
      status,
      startDate,
      targetDate,
      version: 1,
      createdAt: now,
      updatedAt: now,
    }
    modules.push(module)
    await writeModules(modules)
    return module
  })
}

/** 更新模块（部分字段；支持 expectedVersion 乐观锁）。 */
export async function updateModule(
  id: string,
  patch: {
    title?: string | null
    description?: string | null
    leadId?: string | null
    memberIds?: string[] | null
    status?: string | null
    startDate?: string | null
    targetDate?: string | null
  },
  options: { expectedVersion?: number } = {},
): Promise<Module> {
  const moduleId = id.trim()
  const title = patch.title !== undefined ? validateTitle(patch.title) : undefined
  const description =
    patch.description !== undefined ? validateDescription(patch.description) : undefined
  const leadId = patch.leadId !== undefined ? validateLeadId(patch.leadId) : undefined
  const memberIds = validateMemberIds(patch.memberIds)
  if (leadId !== undefined || memberIds !== undefined) {
    await assertMembers(leadId ?? null, memberIds ?? [])
  }
  const startInput =
    patch.startDate !== undefined ? validateDate(patch.startDate, '模块开始日期') : undefined
  const targetInput =
    patch.targetDate !== undefined ? validateDate(patch.targetDate, '模块目标日期') : undefined
  const status =
    patch.status !== undefined && patch.status !== null
      ? validateStatusForUpdate(patch.status)
      : undefined
  return enqueue(async () => {
    const modules = await readModules()
    const current = modules.find((module) => module.id === moduleId)
    if (current === undefined) throw new Error('模块不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`模块版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    if (title !== undefined) {
      assertUniqueTitle(modules, current.projectId, title, current.id)
    }
    const nextStart = startInput !== undefined ? startInput : current.startDate
    const nextTarget = targetInput !== undefined ? targetInput : current.targetDate
    validateDateRange(nextStart, nextTarget)
    const updated: Module = {
      ...current,
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(leadId !== undefined ? { leadId } : {}),
      ...(memberIds !== undefined ? { memberIds } : {}),
      status: status ?? current.status,
      startDate: nextStart,
      targetDate: nextTarget,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    await writeModules(modules.map((module) => (module.id === moduleId ? updated : module)))
    return updated
  })
}

/** 删除模块；同时从相关任务的 moduleIds 中移除该模块（保留任务，递增 version）。 */
export async function deleteModule(id: string): Promise<void> {
  const moduleId = id.trim()
  await enqueue(async () => {
    const modules = await readModules()
    if (!modules.some((module) => module.id === moduleId)) {
      throw new Error('模块不存在或已被删除')
    }
    await writeModules(modules.filter((module) => module.id !== moduleId))
    const tasks = await readTasks()
    let changed = false
    const now = new Date().toISOString()
    const nextTasks = tasks.map((task) => {
      if (!Array.isArray(task.moduleIds) || !task.moduleIds.includes(moduleId)) return task
      changed = true
      return {
        ...task,
        moduleIds: task.moduleIds.filter((item) => item !== moduleId),
        version: task.version + 1,
        updatedAt: now,
      }
    })
    if (changed) await writeTasks(nextTasks)
  })
}

/** 读取项目下某模块的任务（供进度统计 / resolver 使用）。 */
export async function listModuleTasks(
  moduleId: string,
): Promise<Awaited<ReturnType<typeof readTasks>>> {
  const tasks = await readTasks()
  return tasks.filter((task) => Array.isArray(task.moduleIds) && task.moduleIds.includes(moduleId))
}

/** 进度纯函数导出（便于 resolver / 测试复用）。 */
export { moduleProgress }
