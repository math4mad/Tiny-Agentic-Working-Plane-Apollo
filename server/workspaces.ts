/**
 * 多工作区注册表与成员隔离。
 *
 * 注册表位于服务端私有目录 `~/.agentworking-plane/workspaces.json`；
 * 每个工作区拥有独立的数据根目录（`.agentworkingplane/`），
 * 请求通过 Cookie `wp_workspace`、请求头 `x-working-plane-workspace`
 * 或 Agent Bearer Token 绑定到对应工作区；未指定时回退默认工作区。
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

const REGISTRY_FILE = join(homedir(), '.agentworking-plane', 'workspaces.json')

/** 一个工作区注册记录。 */
export interface WorkspaceRecord {
  id: string
  name: string
  rootDir: string
  dataDir: string
  ownerId: string
  members: string[]
  isDefault: boolean
  createdAt: string
}

interface RegistryFile {
  workspaces: WorkspaceRecord[]
}

async function readRegistry(): Promise<WorkspaceRecord[]> {
  const parsed = (await readJsonOrNull(REGISTRY_FILE)) as Partial<RegistryFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.workspaces)) return []
  return parsed.workspaces.filter(
    (item): item is WorkspaceRecord =>
      typeof item === 'object' &&
      item !== null &&
      typeof item.id === 'string' &&
      typeof item.name === 'string' &&
      typeof item.rootDir === 'string' &&
      typeof item.dataDir === 'string' &&
      Array.isArray(item.members),
  )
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
        isDefault: true,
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
      const workspaceId = await resolveAgentWorkspaceId(match[1].trim())
      if (workspaceId !== null) {
        const record = records.find((item) => item.id === workspaceId)
        if (record) return runtimeOf(record)
      }
    }
  }

  const headerValue = req.headers['x-working-plane-workspace']
  const requested = Array.isArray(headerValue)
    ? headerValue[0]
    : (headerValue ?? parseCookies(req.headers.cookie).wp_workspace)
  if (typeof requested === 'string' && requested.length > 0) {
    const record = records.find((item) => item.id === requested)
    if (record) return runtimeOf(record)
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

/** 当前用户可访问的工作区列表。 */
export async function listWorkspacesForUser(userId: string): Promise<WorkspaceRecord[]> {
  const records = await readRegistry()
  return records
    .filter((item) => item.members.includes(userId))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.createdAt.localeCompare(b.createdAt))
}

/** 为当前工作区添加成员（owner 专属）；按用户名查找全局账号。 */
export async function addMemberByUsername(
  workspaceId: string,
  actorId: string,
  targetUserId: string | null,
): Promise<WorkspaceRecord> {
  const record = await getWorkspaceRecord(workspaceId)
  if (!record) throw new Error('工作区不存在')
  if (record.ownerId !== actorId) throw new Error('只有工作区所有者可以添加成员')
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
    isDefault: false,
    createdAt: new Date().toISOString(),
  }
  await enqueue(async () => {
    const records = await readRegistry()
    records.push(record)
    await writeRegistry(records)
  })
  return record
}

