/**
 * Asana 吸纳 P1-10：自定义 Reporting Dashboard 服务（`<dataDir>/dashboards.json`）。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  buildDashboardData,
  normalizeDashboardStored,
  normalizeWidgets,
  validateDashboardName,
  type Dashboard,
  type DashboardData,
  type DashboardWidget,
} from '../src/domain/dashboard'
import type { GraphQLContext } from './context'
import { ensureProjectAccess, hasProjectCapabilityNow } from './projectMembers'
import { enqueue, getDataDir, readJsonOrNull, readTasks, writeTextAtomic } from './storage'
import { agentCanAccessProject, canViewTask } from './taskAccess'
import { getWorkspaceOrg } from './workspaceOrg'
import { trackedMinutesMap } from './worklogs'

const DASHBOARDS_FILE = 'dashboards.json'
interface DashboardIndex { dashboards: Dashboard[] }
function filePath(): string { return join(getDataDir(), DASHBOARDS_FILE) }
async function readIndex(): Promise<DashboardIndex> {
  const parsed = (await readJsonOrNull(filePath())) as Partial<DashboardIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.dashboards)) return { dashboards: [] }
  return { dashboards: parsed.dashboards.map(normalizeDashboardStored).filter((item): item is Dashboard => item !== null) }
}
async function writeIndex(index: DashboardIndex): Promise<void> {
  await writeTextAtomic(filePath(), `${JSON.stringify(index, null, 2)}\n`)
}
function normalizeDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('Dashboard 描述不合法')
  return raw.trim().slice(0, 2000)
}
async function assertProject(projectId: string | null): Promise<void> {
  if (projectId === null) return
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) throw new Error('项目不存在或无权访问')
}

export async function listDashboards(): Promise<Dashboard[]> {
  return [...(await readIndex()).dashboards].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name))
}
export async function getDashboard(id: string): Promise<Dashboard | null> {
  return (await readIndex()).dashboards.find((item) => item.id === id.trim()) ?? null
}

export async function createDashboard(
  input: { name: string; description?: string | null; projectId?: string | null; widgets?: unknown },
  actorId: string,
): Promise<Dashboard> {
  const name = validateDashboardName(input.name)
  const description = normalizeDescription(input.description)
  const projectId = typeof input.projectId === 'string' && input.projectId.trim().length > 0 ? input.projectId.trim() : null
  await assertProject(projectId)
  const widgets = normalizeWidgets(input.widgets)
  return enqueue(async () => {
    const index = await readIndex()
    const now = new Date().toISOString()
    const dashboard: Dashboard = {
      id: randomUUID(), name, description, projectId, widgets,
      createdBy: actorId, createdAt: now, updatedAt: now, version: 1,
    }
    index.dashboards.push(dashboard)
    await writeIndex(index)
    return dashboard
  })
}

export async function updateDashboard(
  id: string,
  patch: { name?: string | null; description?: string | null; projectId?: string | null; widgets?: unknown },
  options: { expectedVersion?: number } = {},
): Promise<Dashboard> {
  const dashboardId = id.trim()
  const name = patch.name !== undefined && patch.name !== null ? validateDashboardName(patch.name) : undefined
  const description = patch.description !== undefined ? normalizeDescription(patch.description) : undefined
  const widgets = patch.widgets !== undefined ? normalizeWidgets(patch.widgets) : undefined
  if (patch.projectId !== undefined) await assertProject(typeof patch.projectId === 'string' && patch.projectId.trim().length > 0 ? patch.projectId.trim() : null)
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.dashboards.find((item) => item.id === dashboardId)
    if (current === undefined) throw new Error('Dashboard 不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`Dashboard 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const updated: Dashboard = {
      ...current,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(patch.projectId !== undefined
        ? { projectId: typeof patch.projectId === 'string' && patch.projectId.trim().length > 0 ? patch.projectId.trim() : null }
        : {}),
      ...(widgets !== undefined ? { widgets } : {}),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.dashboards = index.dashboards.map((item) => (item.id === dashboardId ? updated : item))
    await writeIndex(index)
    return updated
  })
}

export async function deleteDashboard(id: string): Promise<boolean> {
  const dashboardId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    if (!index.dashboards.some((item) => item.id === dashboardId)) throw new Error('Dashboard 不存在或已被删除')
    index.dashboards = index.dashboards.filter((item) => item.id !== dashboardId)
    await writeIndex(index)
    return true
  })
}

export async function canViewDashboard(context: GraphQLContext, dashboard: Dashboard): Promise<boolean> {
  if (dashboard.projectId === null) return context.projectAccess?.hasGuestMembership !== true
  if (context.agent !== null && !agentCanAccessProject(context.agent, dashboard.projectId)) return false
  return hasProjectCapabilityNow(context, dashboard.projectId, 'view_project')
}

export async function getDashboardData(id: string, context: GraphQLContext): Promise<DashboardData | null> {
  await ensureProjectAccess(context)
  const dashboard = await getDashboard(id)
  if (dashboard === null) return null
  if (!(await canViewDashboard(context, dashboard))) return null
  const [tasks, tracked] = await Promise.all([readTasks(), trackedMinutesMap()])
  const visible = tasks.filter((task) => canViewTask(task, context))
  return buildDashboardData(dashboard, visible, { trackedMinutesByTask: tracked })
}

export type { DashboardWidget }
