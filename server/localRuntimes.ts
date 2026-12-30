/**
 * 本地 CLI Runtime 与项目仓库绑定存储（MVP）。
 *
 * 存储：
 * - `<dataDir>/local-runtimes.json`：daemon 注册的 runtime（名称/OS/工具/心跳）
 * - `<dataDir>/project-repositories.json`：项目绑定的 Git 仓库（repoUrl / defaultBranch / 可选 localPath）
 *
 * 单机单用户 MVP：LocalRuntime 由 daemon Token 注册与心跳，Human UI 只读列表；
 * 仓库绑定由 Human 在设置面板配置，daemon 通过 claim 载荷获得绑定信息。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  DEFAULT_LOCAL_RUNTIME_OFFLINE_MS,
  normalizeCliToolInfoList,
  normalizeLocalPath,
  normalizeRepositoryBranch,
  normalizeRepositoryUrl,
  type LocalCliToolInfo,
  type LocalRuntimeView,
  type ProjectRepositoryBinding,
} from '../src/domain/localRuntime'

/** daemon 离线判定阈值（环境变量 `WORKING_PLANE_LOCAL_RUNTIME_OFFLINE_MS` 可覆盖）。 */
export function localRuntimeOfflineThresholdMs(): number {
  const raw = process.env.WORKING_PLANE_LOCAL_RUNTIME_OFFLINE_MS?.trim()
  if (!raw) return DEFAULT_LOCAL_RUNTIME_OFFLINE_MS
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_LOCAL_RUNTIME_OFFLINE_MS
}
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic, workspaceInfo } from './storage'

const RUNTIMES_FILE = 'local-runtimes.json'
const REPOS_FILE = 'project-repositories.json'

export interface LocalRuntimeRecord {
  id: string
  workspaceId: string
  name: string
  os: string
  arch: string
  tools: LocalCliToolInfo[]
  createdAt: string
  updatedAt: string
  lastHeartbeatAt: string | null
  ownerUserId: string | null
  ownerName: string | null
}

interface RuntimesFile {
  runtimes: LocalRuntimeRecord[]
}

interface ProjectRepositoryRecord extends ProjectRepositoryBinding {
  workspaceId: string
  updatedBy: string | null
}

interface ReposFile {
  repositories: ProjectRepositoryRecord[]
}

function runtimesPath(): string {
  return join(getDataDir(), RUNTIMES_FILE)
}

function reposPath(): string {
  return join(getDataDir(), REPOS_FILE)
}

function normalizeRuntimeRecord(raw: unknown): LocalRuntimeRecord | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.id !== 'string' ||
    typeof item.workspaceId !== 'string' ||
    typeof item.name !== 'string' ||
    typeof item.createdAt !== 'string'
  ) {
    return null
  }
  return {
    id: item.id,
    workspaceId: item.workspaceId,
    name: item.name,
    os: typeof item.os === 'string' ? item.os : 'unknown',
    arch: typeof item.arch === 'string' ? item.arch : 'unknown',
    tools: normalizeCliToolInfoList(item.tools),
    createdAt: item.createdAt,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : item.createdAt,
    lastHeartbeatAt: typeof item.lastHeartbeatAt === 'string' ? item.lastHeartbeatAt : null,
    ownerUserId: typeof item.ownerUserId === 'string' ? item.ownerUserId : null,
    ownerName: typeof item.ownerName === 'string' ? item.ownerName : null,
  }
}

async function readRuntimes(): Promise<LocalRuntimeRecord[]> {
  const parsed = (await readJsonOrNull(runtimesPath())) as Partial<RuntimesFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.runtimes)) return []
  return parsed.runtimes
    .map(normalizeRuntimeRecord)
    .filter((item): item is LocalRuntimeRecord => item !== null)
}

async function writeRuntimes(runtimes: LocalRuntimeRecord[]): Promise<void> {
  await writeTextAtomic(runtimesPath(), `${JSON.stringify({ runtimes }, null, 2)}\n`)
}

function normalizeRepoRecord(raw: unknown): ProjectRepositoryRecord | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.workspaceId !== 'string' ||
    typeof item.projectId !== 'string' ||
    typeof item.repoUrl !== 'string' ||
    typeof item.defaultBranch !== 'string'
  ) {
    return null
  }
  return {
    workspaceId: item.workspaceId,
    projectId: item.projectId,
    repoUrl: item.repoUrl,
    defaultBranch: item.defaultBranch,
    localPath: typeof item.localPath === 'string' ? item.localPath : null,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date(0).toISOString(),
    updatedBy: typeof item.updatedBy === 'string' ? item.updatedBy : null,
  }
}

async function readRepos(): Promise<ProjectRepositoryRecord[]> {
  const parsed = (await readJsonOrNull(reposPath())) as Partial<ReposFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.repositories)) return []
  return parsed.repositories
    .map(normalizeRepoRecord)
    .filter((item): item is ProjectRepositoryRecord => item !== null)
}

async function writeRepos(repositories: ProjectRepositoryRecord[]): Promise<void> {
  await writeTextAtomic(reposPath(), `${JSON.stringify({ repositories }, null, 2)}\n`)
}

export interface RegisterLocalRuntimeInput {
  runtimeId?: string | null
  name: string
  os: string
  arch: string
  tools: unknown
}

/** 注册或更新本地 Runtime（daemon 认证调用），刷新心跳时间。 */
export async function registerLocalRuntime(
  input: RegisterLocalRuntimeInput,
  owner: { userId: string | null; userName: string | null },
): Promise<LocalRuntimeRecord> {
  const name = input.name.trim()
  if (name.length === 0) throw new Error('Runtime 名称不能为空')
  if (name.length > 100) throw new Error('Runtime 名称不能超过 100 个字符')
  const os = input.os.trim().slice(0, 40) || 'unknown'
  const arch = input.arch.trim().slice(0, 40) || 'unknown'
  const tools = normalizeCliToolInfoList(input.tools)
  const { workspaceId } = await workspaceInfo()
  const now = new Date().toISOString()
  const requestedId =
    typeof input.runtimeId === 'string' && input.runtimeId.trim().length > 0
      ? input.runtimeId.trim()
      : null
  let saved: LocalRuntimeRecord | null = null
  await enqueue(async () => {
    const runtimes = await readRuntimes()
    const index = requestedId
      ? runtimes.findIndex((item) => item.id === requestedId && item.workspaceId === workspaceId)
      : -1
    if (index >= 0) {
      const current = runtimes[index] as LocalRuntimeRecord
      saved = {
        ...current,
        name,
        os,
        arch,
        tools,
        updatedAt: now,
        lastHeartbeatAt: now,
        ownerUserId: current.ownerUserId ?? owner.userId,
        ownerName: current.ownerName ?? owner.userName,
      }
      runtimes[index] = saved
    } else {
      saved = {
        id: randomUUID(),
        workspaceId,
        name,
        os,
        arch,
        tools,
        createdAt: now,
        updatedAt: now,
        lastHeartbeatAt: now,
        ownerUserId: owner.userId,
        ownerName: owner.userName,
      }
      runtimes.push(saved)
    }
    await writeRuntimes(runtimes)
  })
  if (saved === null) throw new Error('Runtime 注册失败')
  return saved
}

/** 当前工作区 Runtime 列表（原始记录）。 */
export async function listLocalRuntimeRecords(): Promise<LocalRuntimeRecord[]> {
  const { workspaceId } = await workspaceInfo()
  const runtimes = await readRuntimes()
  return runtimes
    .filter((item) => item.workspaceId === workspaceId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** 读取单个 Runtime（当前工作区）。 */
export async function getLocalRuntimeRecord(id: string): Promise<LocalRuntimeRecord | null> {
  const { workspaceId } = await workspaceInfo()
  const runtimes = await readRuntimes()
  return (
    runtimes.find((item) => item.id === id && item.workspaceId === workspaceId) ?? null
  )
}

/** 更新心跳时间（daemon heartbeat / 注册时调用）。 */
export async function touchLocalRuntimeHeartbeat(id: string): Promise<LocalRuntimeRecord | null> {
  const { workspaceId } = await workspaceInfo()
  let saved: LocalRuntimeRecord | null = null
  await enqueue(async () => {
    const runtimes = await readRuntimes()
    const index = runtimes.findIndex((item) => item.id === id && item.workspaceId === workspaceId)
    if (index < 0) return
    const now = new Date().toISOString()
    saved = { ...(runtimes[index] as LocalRuntimeRecord), lastHeartbeatAt: now, updatedAt: now }
    runtimes[index] = saved
    await writeRuntimes(runtimes)
  })
  return saved
}

/** 组装对外视图（online / activeRunCount 由调用方补充）。 */
export function toLocalRuntimeView(
  record: LocalRuntimeRecord,
  options: { online: boolean; activeRunCount: number },
): LocalRuntimeView {
  return {
    id: record.id,
    name: record.name,
    os: record.os,
    arch: record.arch,
    tools: record.tools,
    online: options.online,
    lastHeartbeatAt: record.lastHeartbeatAt,
    createdAt: record.createdAt,
    activeRunCount: options.activeRunCount,
  }
}

// —— 项目仓库绑定 ——

function toRepoBinding(record: ProjectRepositoryRecord): ProjectRepositoryBinding {
  return {
    projectId: record.projectId,
    repoUrl: record.repoUrl,
    defaultBranch: record.defaultBranch,
    localPath: record.localPath,
    updatedAt: record.updatedAt,
  }
}

export async function getProjectRepository(
  projectId: string,
): Promise<ProjectRepositoryBinding | null> {
  const { workspaceId } = await workspaceInfo()
  const repos = await readRepos()
  const record = repos.find(
    (item) => item.workspaceId === workspaceId && item.projectId === projectId,
  )
  return record ? toRepoBinding(record) : null
}

export async function listProjectRepositories(): Promise<ProjectRepositoryBinding[]> {
  const { workspaceId } = await workspaceInfo()
  const repos = await readRepos()
  return repos
    .filter((item) => item.workspaceId === workspaceId)
    .map(toRepoBinding)
    .sort((a, b) => a.projectId.localeCompare(b.projectId))
}

export async function setProjectRepository(
  input: {
    projectId: string
    repoUrl: string
    defaultBranch?: string | null
    localPath?: string | null
  },
  actor: { userId: string | null },
): Promise<ProjectRepositoryBinding> {
  const projectId = input.projectId.trim()
  if (projectId.length === 0) throw new Error('项目 id 不能为空')
  const repoUrl = normalizeRepositoryUrl(input.repoUrl)
  const defaultBranch = normalizeRepositoryBranch(input.defaultBranch)
  const localPath = normalizeLocalPath(input.localPath)
  const { workspaceId } = await workspaceInfo()
  const now = new Date().toISOString()
  let saved: ProjectRepositoryRecord | null = null
  await enqueue(async () => {
    const repos = await readRepos()
    const index = repos.findIndex(
      (item) => item.workspaceId === workspaceId && item.projectId === projectId,
    )
    if (index >= 0) {
      saved = {
        ...(repos[index] as ProjectRepositoryRecord),
        repoUrl,
        defaultBranch,
        localPath,
        updatedAt: now,
        updatedBy: actor.userId,
      }
      repos[index] = saved
    } else {
      saved = {
        workspaceId,
        projectId,
        repoUrl,
        defaultBranch,
        localPath,
        updatedAt: now,
        updatedBy: actor.userId,
      }
      repos.push(saved)
    }
    await writeRepos(repos)
  })
  if (saved === null) throw new Error('保存项目仓库绑定失败')
  return toRepoBinding(saved)
}

export async function clearProjectRepository(projectId: string): Promise<boolean> {
  const { workspaceId } = await workspaceInfo()
  let removed = false
  await enqueue(async () => {
    const repos = await readRepos()
    const next = repos.filter(
      (item) => !(item.workspaceId === workspaceId && item.projectId === projectId),
    )
    if (next.length !== repos.length) {
      removed = true
      await writeRepos(next)
    }
  })
  return removed
}
