/**
 * 多工作区注册表与成员隔离。
 *
 * 注册表位于服务端私有目录 `~/.agentworking-plane/workspaces.json`；
 * 每个工作区拥有独立的数据根目录（`.agentworkingplane/`），
 * 请求通过 Cookie `wp_workspace`、请求头 `x-working-plane-workspace`
 * 或 Agent Bearer Token 绑定到对应工作区；未指定时回退默认工作区。
 *
 * 成员角色：
 * - ownerId：唯一所有者（可转让、归档、升降管理员）；
 * - admins[]：工作区管理员（可添加 / 移除普通成员、管理 Agent Token 与策略）；
 * - members[]：全部成员（含 owner 与 admins）。
 * 归档（archivedAt 非空）为软归档：数据保留，但不再出现在可选工作区列表，也不能作为请求目标工作区。
 */
import type { IncomingMessage } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  enqueue,
  getDefaultWorkspaceRuntime,
  initWorkspaceData,
  readJsonOrNull,
  runWithWorkspace,
  writeTextAtomic,
  type WorkspaceRuntime,
} from './storage'
import { resolveAgentWorkspaceId } from './agents'
import { resolveDaemonWorkspaceId } from './localDaemonTokens'

const REGISTRY_FILE = join(homedir(), '.agentworking-plane', 'workspaces.json')

/** 工作区成员在管理视角下的角色。 */
export type WorkspaceMemberRole = 'owner' | 'admin' | 'member'

/** 一个工作区注册记录。 */
export interface WorkspaceRecord {
  id: string
  name: string
  rootDir: string
  dataDir: string
  ownerId: string
  members: string[]
  /** 工作区管理员（由所有者任命）；旧数据为空数组。 */
  admins: string[]
  isDefault: boolean
  /** 软归档时间；未归档为 null。 */
  archivedAt: string | null
  createdAt: string
}

interface RegistryFile {
  workspaces: WorkspaceRecord[]
}

function normalizeRecord(item: unknown): WorkspaceRecord | null {
  if (typeof item !== 'object' || item === null) return null
  const raw = item as Partial<WorkspaceRecord>
  if (
    typeof raw.id !== 'string' ||
    typeof raw.name !== 'string' ||
    typeof raw.rootDir !== 'string' ||
    typeof raw.dataDir !== 'string' ||
    !Array.isArray(raw.members)
  ) {
    return null
  }
  const members = raw.members.filter((id): id is string => typeof id === 'string')
  const admins = Array.isArray(raw.admins)
    ? raw.admins.filter((id): id is string => typeof id === 'string' && members.includes(id))
    : []
  return {
    id: raw.id,
    name: raw.name,
    rootDir: raw.rootDir,
    dataDir: raw.dataDir,
    ownerId: typeof raw.ownerId === 'string' ? raw.ownerId : '',
    members,
    admins,
    isDefault: raw.isDefault === true,
    archivedAt: typeof raw.archivedAt === 'string' ? raw.archivedAt : null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  }
}

async function readRegistry(): Promise<WorkspaceRecord[]> {
  const parsed = (await readJsonOrNull(REGISTRY_FILE)) as Partial<RegistryFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.workspaces)) return []
  const records: WorkspaceRecord[] = []
  for (const item of parsed.workspaces) {
    const record = normalizeRecord(item)
    if (record !== null) records.push(record)
  }
  return records
}

async function writeRegistry(workspaces: WorkspaceRecord[]): Promise<void> {
  await writeTextAtomic(REGISTRY_FILE, `${JSON.stringify({ workspaces }, null, 2)}\n`)
}

/** 启动时把默认工作区写入注册表（已存在则更新路径与名称）。 */
export async function initWorkspaceRegistry(): Promise<void> {
  const runtime = getDefaultWorkspaceRuntime()
  await enqueue(async () => {
    const records = await readRegistry()
    const index = records.findIndex((item) => item.id === runtime.workspaceId)
    if (index >= 0) {
      records[index] = {
        ...records[index],
        name: runtime.name,
        rootDir: runtime.rootDir,
        dataDir: runtime.dataDir,
        isDefault: true,
      }
    } else {
      records.push({
        id: runtime.workspaceId,
        name: runtime.name,
        rootDir: runtime.rootDir,
        dataDir: runtime.dataDir,
        ownerId: '',
        members: [],
        admins: [],
        isDefault: true,
        archivedAt: null,
        createdAt: new Date().toISOString(),
      })
    }
    await writeRegistry(records)
  })
}

/** 记录转请求运行目录。 */
export function runtimeOf(record: WorkspaceRecord): WorkspaceRuntime {
  return {
    workspaceId: record.id,
    name: record.name,
    rootDir: record.rootDir,
    dataDir: record.dataDir,
  }
}

/** 根据注册表 id 获取工作区记录。 */
export async function getWorkspaceRecord(id: string): Promise<WorkspaceRecord | null> {
  const records = await readRegistry()
  return records.find((item) => item.id === id) ?? null
}

/** 全部工作区记录（含已归档，实例管理台盘点用）。 */
export async function listAllWorkspaces(): Promise<WorkspaceRecord[]> {
  const records = await readRegistry()
  return records.sort(
    (a, b) => Number(b.isDefault) - Number(a.isDefault) || a.createdAt.localeCompare(b.createdAt),
  )
}

/** 解析 Cookie。 */
function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  if (typeof header !== 'string' || header.length === 0) return result
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim())
  }
  return result
}

/** 为一次 HTTP / WebSocket 请求解析目标工作区（返回可运行目录）。 */
export async function resolveRequestWorkspace(req: IncomingMessage): Promise<WorkspaceRuntime> {
  const defaultRuntime = getDefaultWorkspaceRuntime()
  const records = await readRegistry()
  const defaultRecord = records.find((item) => item.id === defaultRuntime.workspaceId)

  // Agent Bearer Token 直接决定其所属工作区（MCP 调用不带 Cookie）。
  const authorization = req.headers.authorization
  if (typeof authorization === 'string' && authorization.trim().length > 0) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim())
    if (match) {
      const rawToken = match[1].trim()
      const daemonWorkspaceId = await resolveDaemonWorkspaceId(rawToken)
      const workspaceId = daemonWorkspaceId ?? (await resolveAgentWorkspaceId(rawToken))
      if (workspaceId !== null) {
        const record = records.find((item) => item.id === workspaceId)
        // 已归档工作区不接受 Agent/daemon Token 请求；回退默认工作区后 Token 校验会失败。
        if (record && record.archivedAt === null) return runtimeOf(record)
      }
    }
  }

  const headerValue = req.headers['x-working-plane-workspace']
  const requested = Array.isArray(headerValue)
    ? headerValue[0]
    : (headerValue ?? parseCookies(req.headers.cookie).wp_workspace)
  if (typeof requested === 'string' && requested.length > 0) {
    const record = records.find((item) => item.id === requested)
    if (record && record.archivedAt === null) return runtimeOf(record)
  }

  return defaultRecord ? runtimeOf(defaultRecord) : defaultRuntime
}

/** 在请求目标工作区上下文中执行函数。 */
export async function withRequestWorkspace<T>(
  req: IncomingMessage,
  work: (runtime: WorkspaceRuntime) => Promise<T>,
): Promise<T> {
  const runtime = await resolveRequestWorkspace(req)
  return runWithWorkspace(runtime, () => work(runtime))
}

/** 读取指定工作区的成员 id 列表（供成员过滤查询使用）。 */
export async function getWorkspaceMemberIds(workspaceId: string): Promise<string[]> {
  const record = await getWorkspaceRecord(workspaceId)
  return record?.members ?? []
}

/** 判断某用户是否为指定工作区成员。 */
export async function isWorkspaceMember(workspaceId: string, userId: string): Promise<boolean> {
  const record = await getWorkspaceRecord(workspaceId)
  return record?.members.includes(userId) ?? false
}

/** 计算某用户在工作区中的角色；非成员返回 null。 */
export function workspaceMemberRole(
  record: WorkspaceRecord,
  userId: string,
): WorkspaceMemberRole | null {
  if (!record.members.includes(userId)) return null
  if (record.ownerId === userId) return 'owner'
  if (record.admins.includes(userId)) return 'admin'
  return 'member'
}

/** 是否可管理该工作区（所有者或管理员）。 */
export function canManageWorkspace(record: WorkspaceRecord, userId: string): boolean {
  const role = workspaceMemberRole(record, userId)
  return role === 'owner' || role === 'admin'
}

/** 注册 / 登录时自动加入默认工作区；首个用户成为默认工作区 owner。 */
export async function joinDefaultWorkspace(userId: string): Promise<void> {
  const runtime = getDefaultWorkspaceRuntime()
  await enqueue(async () => {
    const records = await readRegistry()
    const record = records.find((item) => item.id === runtime.workspaceId)
    if (!record) return
    if (!record.members.includes(userId)) record.members.push(userId)
    if (record.ownerId.length === 0) record.ownerId = userId
    await writeRegistry(records)
  })
}

/** 当前用户可访问的工作区列表（默认排除已归档）。 */
export async function listWorkspacesForUser(
  userId: string,
  options: { includeArchived?: boolean } = {},
): Promise<WorkspaceRecord[]> {
  const records = await readRegistry()
  return records
    .filter((item) => item.members.includes(userId))
    .filter((item) => options.includeArchived === true || item.archivedAt === null)
    .sort(
      (a, b) => Number(b.isDefault) - Number(a.isDefault) || a.createdAt.localeCompare(b.createdAt),
    )
}

function assertNotArchived(record: WorkspaceRecord): void {
  if (record.archivedAt !== null) throw new Error('工作区已归档，请先恢复')
}

/** 为工作区添加成员（所有者或管理员）；按用户名查找全局账号。 */
export async function addMemberByUsername(
  workspaceId: string,
  actorId: string,
  targetUserId: string | null,
): Promise<WorkspaceRecord> {
  const record = await getWorkspaceRecord(workspaceId)
  if (!record) throw new Error('工作区不存在')
  if (!canManageWorkspace(record, actorId)) {
    throw new Error('只有工作区所有者或管理员可以添加成员')
  }
  assertNotArchived(record)
  if (targetUserId === null) throw new Error('用户不存在')
  return enqueue(async () => {
    const records = await readRegistry()
    const current = records.find((item) => item.id === workspaceId)
    if (!current) throw new Error('工作区不存在')
    if (!current.members.includes(targetUserId)) current.members.push(targetUserId)
    await writeRegistry(records)
    return current
  })
}

/** 设置成员角色（admin / member）；仅所有者可操作，且不能变更所有者。 */
export async function updateWorkspaceMemberRole(
  workspaceId: string,
  actorId: string,
  targetUserId: string,
  role: 'admin' | 'member',
): Promise<WorkspaceRecord> {
  if (role !== 'admin' && role !== 'member') throw new Error('非法工作区成员角色')
  return enqueue(async () => {
    const records = await readRegistry()
    const current = records.find((item) => item.id === workspaceId)
    if (!current) throw new Error('工作区不存在')
    if (current.ownerId !== actorId) throw new Error('只有工作区所有者可以调整成员角色')
    if (targetUserId === current.ownerId) throw new Error('不能变更工作区所有者的角色')
    if (!current.members.includes(targetUserId)) throw new Error('该用户不是工作区成员')
    const has = current.admins.includes(targetUserId)
    if (role === 'admin' && !has) current.admins.push(targetUserId)
    if (role === 'member' && has) current.admins = current.admins.filter((id) => id !== targetUserId)
    await writeRegistry(records)
    return current
  })
}

/** 移除成员（所有者或管理员；管理员不能移除所有者或其他管理员）。 */
export async function removeWorkspaceMember(
  workspaceId: string,
  actorId: string,
  targetUserId: string,
): Promise<WorkspaceRecord> {
  return enqueue(async () => {
    const records = await readRegistry()
    const current = records.find((item) => item.id === workspaceId)
    if (!current) throw new Error('工作区不存在')
    const actorRole = workspaceMemberRole(current, actorId)
    if (actorRole !== 'owner' && actorRole !== 'admin') {
      throw new Error('只有工作区所有者或管理员可以移除成员')
    }
    if (targetUserId === current.ownerId) throw new Error('不能移除工作区所有者')
    if (!current.members.includes(targetUserId)) throw new Error('该用户不是工作区成员')
    if (actorRole === 'admin' && current.admins.includes(targetUserId)) {
      throw new Error('工作区管理员不能移除其他管理员')
    }
    current.members = current.members.filter((id) => id !== targetUserId)
    current.admins = current.admins.filter((id) => id !== targetUserId)
    await writeRegistry(records)
    return current
  })
}

/** 转让工作区所有权（仅当前所有者；新所有者必须是成员）。 */
export async function transferWorkspaceOwnership(
  workspaceId: string,
  actorId: string,
  newOwnerId: string,
): Promise<WorkspaceRecord> {
  return enqueue(async () => {
    const records = await readRegistry()
    const current = records.find((item) => item.id === workspaceId)
    if (!current) throw new Error('工作区不存在')
    if (current.ownerId !== actorId) throw new Error('只有工作区所有者可以转让所有权')
    if (newOwnerId === actorId) throw new Error('新所有者不能是当前所有者')
    if (!current.members.includes(newOwnerId)) throw new Error('新所有者必须是工作区成员')
    current.ownerId = newOwnerId
    current.admins = current.admins.filter((id) => id !== newOwnerId)
    await writeRegistry(records)
    return current
  })
}

/** 归档 / 恢复工作区（软归档，不删除数据）。归档需为所有者；恢复允许所有者或实例管理员。 */
export async function setWorkspaceArchived(
  workspaceId: string,
  actor: { id: string; isInstanceAdmin: boolean },
  archived: boolean,
): Promise<WorkspaceRecord> {
  return enqueue(async () => {
    const records = await readRegistry()
    const current = records.find((item) => item.id === workspaceId)
    if (!current) throw new Error('工作区不存在')
    if (current.isDefault && archived) throw new Error('默认工作区不能归档')
    const allowed = archived
      ? current.ownerId === actor.id
      : current.ownerId === actor.id || actor.isInstanceAdmin
    if (!allowed) throw new Error('只有工作区所有者可以归档或恢复该工作区')
    current.archivedAt = archived ? new Date().toISOString() : null
    await writeRegistry(records)
    return current
  })
}

/** 新建工作区，创建者成为 owner 与首个成员；数据目录由服务端自动分配。 */
export async function createWorkspace(
  input: { name: string },
  ownerId: string,
): Promise<WorkspaceRecord> {
  const name = input.name.trim()
  if (name.length === 0) throw new Error('工作区名称不能为空')
  if (name.length > 64) throw new Error('工作区名称不能超过 64 个字符')

  const id = crypto.randomUUID()
  // 工作区完全由应用管理：数据目录固定在服务端受管目录下，用户无需也不能指定外部路径。
  const rootDir = join(getDefaultWorkspaceRuntime().rootDir, 'workspaces', id)
  const runtime = await initWorkspaceData(rootDir, { workspaceId: id, name })
  const record: WorkspaceRecord = {
    id,
    name,
    rootDir: runtime.rootDir,
    dataDir: runtime.dataDir,
    ownerId,
    members: [ownerId],
    admins: [],
    isDefault: false,
    archivedAt: null,
    createdAt: new Date().toISOString(),
  }
  await enqueue(async () => {
    const records = await readRegistry()
    records.push(record)
    await writeRegistry(records)
  })
  return record
}
