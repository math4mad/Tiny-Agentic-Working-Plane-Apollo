/**
 * Asana 吸纳 P0-3：Workload / Capacity 只读聚合服务。
 *
 * - 存储 `<dataDir>/workload-capacity.json`：工作区默认周容量 + 成员覆盖（小时）；
 * - 任务读取先经 canViewTask（private / 项目角色 / Agent Token 项目范围）过滤，再交给领域聚合；
 * - 只读，不修改任务；改派 / 改期由前端复用现有 updateTask。
 */
import { join } from 'node:path'
import {
  applyWorkloadCapacityPatch,
  buildWorkloadReport,
  normalizeWorkloadCapacity,
  type WorkloadCapacity,
  type WorkloadReport,
} from '../src/domain/workload'
import { listUsers } from './auth'
import { enqueue, getDataDir, readJsonOrNull, readTasks, workspaceInfo, writeTextAtomic } from './storage'
import { canViewTask, type AccessContext } from './taskAccess'
import { listWorklogs } from './worklogs'
import { getWorkspaceMemberIds } from './workspaces'

const CAPACITY_FILE = 'workload-capacity.json'

function capacityPath(): string {
  return join(getDataDir(), CAPACITY_FILE)
}

export async function getWorkloadCapacity(): Promise<WorkloadCapacity> {
  const parsed = await readJsonOrNull(capacityPath())
  return normalizeWorkloadCapacity(parsed)
}

export async function updateWorkloadCapacity(patch: {
  defaultWeeklyHours?: number | null
  memberWeeklyHours?: Record<string, number> | null
}): Promise<WorkloadCapacity> {
  return enqueue(async () => {
    const current = await getWorkloadCapacity()
    const next = applyWorkloadCapacityPatch(current, patch)
    await writeTextAtomic(capacityPath(), `${JSON.stringify(next, null, 2)}\n`)
    return next
  })
}

export interface WorkloadQueryOptions {
  from?: string | null
  to?: string | null
  projectId?: string | null
  now?: Date
}

/** 读取当前主体可见的 Workload 报告（已按 canViewTask 过滤）。 */
export async function getWorkloadReport(
  access: AccessContext,
  options: WorkloadQueryOptions = {},
): Promise<WorkloadReport> {
  const { workspaceId } = await workspaceInfo()
  const [allTasks, worklogs, capacity, memberIds, users] = await Promise.all([
    readTasks(),
    listWorklogs(),
    getWorkloadCapacity(),
    getWorkspaceMemberIds(workspaceId),
    listUsers(),
  ])
  const memberSet = new Set(memberIds)
  const members = users
    .filter((user) => memberSet.has(user.id))
    .map((user) => ({ id: user.id, name: user.name, username: user.username }))
  const visibleTasks = allTasks.filter((task) => canViewTask(task, access))
  return buildWorkloadReport({
    tasks: visibleTasks,
    worklogs,
    members,
    capacity,
    now: options.now,
    from: options.from ?? null,
    to: options.to ?? null,
    projectId: options.projectId ?? null,
  })
}
