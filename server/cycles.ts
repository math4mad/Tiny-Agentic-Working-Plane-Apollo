/**
 * 项目周期（Cycle）服务（Plane 吸纳 P1-1a）：`<workspace dataDir>/cycles.json`
 * `{ cycles: Cycle[] }`。
 *
 * - Cycle 归属单个项目；状态 draft / active / completed；标题 / 说明 / 起止日期 / 负责人；
 * - 一个任务最多属于一个 Cycle（Task.cycleId），且 Cycle 必须与任务同项目；
 * - completeCycle 支持可选 migrateToCycleId：将未完成任务迁移到同项目另一个未完成周期，
 *   默认保留在原（已完成）周期；
 * - deleteCycle 解除相关任务的 cycleId（保留任务）并递增任务 version；
 * - 进度由任务实时派生（cycleProgress），不存储冗余计数。
 */
import { join } from 'node:path'
import { isIsoDate } from '../src/domain/date'
import {
  cycleProgress,
  isValidCycleStatus,
  normalizeCycle,
  type Cycle,
  type CycleStatus,
} from '../src/domain/cycle'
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

const CYCLES_FILE = 'cycles.json'
const MAX_CYCLE_TITLE = 120
const MAX_CYCLE_DESCRIPTION = 2000
const MAX_CYCLE_ID = 120

function cyclesPath(): string {
  return join(getDataDir(), CYCLES_FILE)
}

async function readCycles(): Promise<Cycle[]> {
  const parsed = (await readJsonOrNull(cyclesPath())) as { cycles?: unknown } | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.cycles)) return []
  return parsed.cycles
    .map(normalizeCycle)
    .filter((cycle): cycle is Cycle => cycle !== null)
}

async function writeCycles(cycles: Cycle[]): Promise<void> {
  await writeTextAtomic(cyclesPath(), `${JSON.stringify({ cycles }, null, 2)}\n`)
}

async function requireProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new Error('项目不存在或无权访问')
  }
}

function validateTitle(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('周期名称不能为空')
  const title = raw.trim()
  if (title.length === 0) throw new Error('周期名称不能为空')
  if (title.length > MAX_CYCLE_TITLE) {
    throw new Error(`周期名称不能超过 ${MAX_CYCLE_TITLE} 个字符`)
  }
  return title
}

function validateDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('周期说明不合法')
  const description = raw.trim()
  if (description.length > MAX_CYCLE_DESCRIPTION) {
    throw new Error(`周期说明不能超过 ${MAX_CYCLE_DESCRIPTION} 个字符`)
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

/** 校验起止日期：要么都为空，要么都有值且 startDate <= endDate。 */
function validateDateRange(startDate: string | null, endDate: string | null): void {
  if (startDate === null && endDate === null) return
  if (startDate === null || endDate === null) {
    throw new Error('周期开始日期与结束日期必须同时填写或同时留空')
  }
  if (startDate > endDate) throw new Error('周期开始日期不能晚于结束日期')
}

function validateLeadId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('周期负责人不合法')
  const leadId = raw.trim()
  if (leadId.length === 0) return null
  if (leadId.length > MAX_CYCLE_ID) throw new Error('周期负责人不合法')
  return leadId
}

async function assertLeadMember(leadId: string | null): Promise<void> {
  if (leadId === null) return
  const { workspaceId } = await workspaceInfo()
  const memberIds = await getWorkspaceMemberIds(workspaceId)
  if (!memberIds.includes(leadId)) {
    throw new Error('周期负责人不存在或不是工作区成员')
  }
}

function validateStatusForCreate(raw: unknown): CycleStatus {
  if (raw === undefined || raw === null) return 'draft'
  if (!isValidCycleStatus(raw)) throw new Error('周期状态不合法（可用：draft / active / completed）')
  return raw
}

function validateStatusForUpdate(raw: unknown): CycleStatus {
  if (!isValidCycleStatus(raw)) throw new Error('周期状态不合法（可用：draft / active / completed）')
  return raw
}

/** 列出项目的周期（按开始日期升序，无日期排后；再按创建时间）。 */
export async function listCycles(projectId: string): Promise<Cycle[]> {
  const cycles = await readCycles()
  return cycles
    .filter((cycle) => cycle.projectId === projectId)
    .sort(
      (a, b) =>
        (a.startDate ?? '9999-99-99').localeCompare(b.startDate ?? '9999-99-99') ||
        a.createdAt.localeCompare(b.createdAt),
    )
}

/** 按 id 读取周期。 */
export async function getCycle(id: string): Promise<Cycle | null> {
  const cycleId = id.trim()
  if (cycleId.length === 0) return null
  return (await readCycles()).find((cycle) => cycle.id === cycleId) ?? null
}

/** 校验任务所属周期合法：周期必须存在、属于任务项目、且不是已完成周期。 */
export async function assertCycleForTask(
  cycleId: string,
  projectId: string | null,
): Promise<void> {
  if (projectId === null || projectId.trim().length === 0) {
    throw new Error('设置周期前必须先为任务指定项目')
  }
  const cycle = await getCycle(cycleId)
  if (cycle === null || cycle.projectId !== projectId) {
    throw new Error('周期不存在或不属于当前项目')
  }
  if (cycle.status === 'completed') {
    throw new Error('已完成的周期不能分配任务')
  }
}

/** 新建周期。 */
export async function createCycle(input: {
  projectId: string
  title: string
  description?: string | null
  startDate?: string | null
  endDate?: string | null
  leadId?: string | null
  status?: string | null
}): Promise<Cycle> {
  const projectId = input.projectId.trim()
  if (projectId.length === 0) throw new Error('项目不存在或无权访问')
  await requireProject(projectId)
  const title = validateTitle(input.title)
  const description = validateDescription(input.description)
  const startDate = validateDate(input.startDate, '周期开始日期')
  const endDate = validateDate(input.endDate, '周期结束日期')
  validateDateRange(startDate, endDate)
  const leadId = validateLeadId(input.leadId)
  await assertLeadMember(leadId)
  const status = validateStatusForCreate(input.status)
  return enqueue(async () => {
    const cycles = await readCycles()
    const now = new Date().toISOString()
    const cycle: Cycle = {
      id: crypto.randomUUID(),
      projectId,
      title,
      description,
      startDate,
      endDate,
      status,
      leadId,
      version: 1,
      createdAt: now,
      updatedAt: now,
    }
    cycles.push(cycle)
    await writeCycles(cycles)
    return cycle
  })
}

/** 更新周期（部分字段；支持 expectedVersion 乐观锁；状态更新不允许绕过 completeCycle 的迁移语义由调用方选择）。 */
export async function updateCycle(
  id: string,
  patch: {
    title?: string | null
    description?: string | null
    startDate?: string | null
    endDate?: string | null
    leadId?: string | null
    status?: string | null
  },
  options: { expectedVersion?: number } = {},
): Promise<Cycle> {
  const cycleId = id.trim()
  const title = patch.title !== undefined ? validateTitle(patch.title) : undefined
  const description =
    patch.description !== undefined ? validateDescription(patch.description) : undefined
  const startInput = patch.startDate !== undefined ? validateDate(patch.startDate, '周期开始日期') : undefined
  const endInput = patch.endDate !== undefined ? validateDate(patch.endDate, '周期结束日期') : undefined
  const leadId = patch.leadId !== undefined ? validateLeadId(patch.leadId) : undefined
  if (leadId !== undefined) await assertLeadMember(leadId)
  const status = patch.status !== undefined && patch.status !== null ? validateStatusForUpdate(patch.status) : undefined
  return enqueue(async () => {
    const cycles = await readCycles()
    const current = cycles.find((cycle) => cycle.id === cycleId)
    if (current === undefined) throw new Error('周期不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`周期版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const nextStart = startInput !== undefined ? startInput : current.startDate
    const nextEnd = endInput !== undefined ? endInput : current.endDate
    validateDateRange(nextStart, nextEnd)
    const updated: Cycle = {
      ...current,
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description } : {}),
      startDate: nextStart,
      endDate: nextEnd,
      ...(leadId !== undefined ? { leadId } : {}),
      ...(status !== undefined ? { status } : {}),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    await writeCycles(cycles.map((cycle) => (cycle.id === cycleId ? updated : cycle)))
    return updated
  })
}

/**
 * 完成周期：
 * - 将周期 status 置为 completed；
 * - 若传 migrateToCycleId：把该周期内未完成任务迁移到目标周期（同项目、非已完成、非自身），
 *   已完成任务保留在原周期；未传则全部任务保留在原周期；迁移会递增任务 version / updatedAt。
 */
export async function completeCycle(
  id: string,
  options: { migrateToCycleId?: string | null; expectedVersion?: number } = {},
): Promise<Cycle> {
  const cycleId = id.trim()
  return enqueue(async () => {
    const cycles = await readCycles()
    const position = cycles.findIndex((cycle) => cycle.id === cycleId)
    if (position < 0) throw new Error('周期不存在或已被删除')
    const current = cycles[position]
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`周期版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const migrateToCycleId =
      typeof options.migrateToCycleId === 'string' && options.migrateToCycleId.trim().length > 0
        ? options.migrateToCycleId.trim()
        : null
    let target: Cycle | null = null
    if (migrateToCycleId !== null) {
      if (migrateToCycleId === cycleId) throw new Error('不能将任务迁移到当前正在完成的周期')
      target = cycles.find((cycle) => cycle.id === migrateToCycleId) ?? null
      if (target === null || target.projectId !== current.projectId) {
        throw new Error('目标周期不存在或不属于当前项目')
      }
      if (target.status === 'completed') throw new Error('目标周期已完成，不能接收迁移任务')
    }
    if (current.status === 'completed') return current
    const now = new Date().toISOString()
    const updated: Cycle = {
      ...current,
      status: 'completed',
      updatedAt: now,
      version: current.version + 1,
    }
    cycles[position] = updated
    await writeCycles(cycles)
    if (target !== null) {
      const tasks = await readTasks()
      let changed = false
      const nextTasks = tasks.map((task) => {
        if (task.cycleId !== cycleId || task.status === 'completed') return task
        changed = true
        return { ...task, cycleId: target.id, version: task.version + 1, updatedAt: now }
      })
      if (changed) await writeTasks(nextTasks)
    }
    return updated
  })
}

/** 删除周期；同时解除相关任务的 cycleId（保留任务，递增 version）。 */
export async function deleteCycle(id: string): Promise<void> {
  const cycleId = id.trim()
  await enqueue(async () => {
    const cycles = await readCycles()
    if (!cycles.some((cycle) => cycle.id === cycleId)) {
      throw new Error('周期不存在或已被删除')
    }
    await writeCycles(cycles.filter((cycle) => cycle.id !== cycleId))
    const tasks = await readTasks()
    let changed = false
    const now = new Date().toISOString()
    const nextTasks = tasks.map((task) => {
      if (task.cycleId !== cycleId) return task
      changed = true
      return { ...task, cycleId: null, version: task.version + 1, updatedAt: now }
    })
    if (changed) await writeTasks(nextTasks)
  })
}

/** 读取项目下某周期的任务（供进度统计 / resolver 使用）。 */
export async function listCycleTasks(cycleId: string): Promise<Awaited<ReturnType<typeof readTasks>>> {
  const tasks = await readTasks()
  return tasks.filter((task) => task.cycleId === cycleId)
}

/** 进度纯函数导出（便于 resolver / 测试复用）。 */
export { cycleProgress }
