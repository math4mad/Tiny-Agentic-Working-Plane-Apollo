import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { normalizeTask, type Task } from '../src/domain/task'
import type { WorkspaceInfo } from '../src/shared/workspaceApi'
import { incCounter, incGauge, observeHistogram } from './metrics'

/**
 * B/S 模式的 Node 文件存储。
 *
 * - 支持多工作区隔离：请求通过 AsyncLocalStorage 绑定当前工作区运行目录；
 * - 兼容 `<root>/.agentworkingplane/` 的数据布局（JSON + Markdown）；
 * - 默认工作区根目录可通过 `WORKING_PLANE_ROOT` 或 `~/.agentworking-plane/server.json` 配置。
 */

const WORKSPACE_DIR = '.agentworkingplane'
const MEMO_DIR = 'Memo'
const REVIEW_DIR = 'Review'
const RESEARCH_DIR = 'Research'
const ATTACHMENT_DIR = 'Attachments'
const STAGE_DIR = 'Stage'
/** B/S 模式默认工作区的根目录偏好（放在用户主目录，不属于任何工作区仓库）。 */
const SERVER_CONFIG_FILE = join(homedir(), '.agentworking-plane', 'server.json')

const rootFromEnv = process.env.WORKING_PLANE_ROOT?.trim() ?? ''

/** 一个工作区的运行目录信息。 */
export interface WorkspaceRuntime {
  workspaceId: string
  name: string
  rootDir: string
  dataDir: string
}

/** 仓库身份文件结构。 */
export interface WorkspaceMeta {
  version: number
  workspaceId: string
  name: string
  createdAt: string
}

let defaultRuntime: WorkspaceRuntime | null = null
const workspaceAls = new AsyncLocalStorage<WorkspaceRuntime>()

/** 单进程内串行队列：保证并发写请求不会互相覆盖。 */
let queue: Promise<unknown> = Promise.resolve()

/** 等待前面的写入完成，再执行当前工作（记录队列深度 / 等待 / 执行指标）。 */
export function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const enqueuedAt = performance.now()
  incGauge('wp_write_queue_depth', 1)
  const run = async (): Promise<T> => {
    const waitMs = performance.now() - enqueuedAt
    observeHistogram('wp_write_queue_wait_ms', waitMs)
    const startedAt = performance.now()
    try {
      return await work()
    } catch (cause) {
      incCounter('wp_write_queue_errors_total')
      throw cause
    } finally {
      observeHistogram('wp_write_queue_exec_ms', performance.now() - startedAt)
      incGauge('wp_write_queue_depth', -1)
    }
  }
  const next = queue.then(run, run)
  queue = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

/** 当前请求绑定的工作区运行目录。 */
export function activeWorkspace(): WorkspaceRuntime {
  const current = workspaceAls.getStore() ?? defaultRuntime
  if (current === null) throw new Error('存储尚未初始化')
  return current
}

/** 在指定工作区上下文中执行函数（HTTP 请求 / 工作区操作）。 */
export function runWithWorkspace<T>(runtime: WorkspaceRuntime, work: () => T): T {
  return workspaceAls.run(runtime, work)
}

/** 默认工作区运行目录（用于根目录设置、启动日志）。 */
export function getDefaultWorkspaceRuntime(): WorkspaceRuntime {
  if (defaultRuntime === null) throw new Error('存储尚未初始化')
  return defaultRuntime
}

/** 更新默认工作区运行目录（根目录切换后）。 */
export function setDefaultWorkspaceRuntime(runtime: WorkspaceRuntime): void {
  defaultRuntime = runtime
}

/** 当前工作区根目录。 */
export function getRootDir(): string {
  return activeWorkspace().rootDir
}

/** 当前数据目录 `<root>/.agentworkingplane`。 */
export function getDataDir(): string {
  return activeWorkspace().dataDir
}

/** 工作区路径信息（启动日志与调试用）。 */
export function workspacePaths(): { rootDir: string; dataDir: string; tasksFile: string } {
  const runtime = activeWorkspace()
  return {
    rootDir: runtime.rootDir,
    dataDir: runtime.dataDir,
    tasksFile: join(runtime.dataDir, 'tasks.json'),
  }
}

/** 确保目录存在。 */
export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true })
}

/** 读取文本；失败返回 null。 */
export async function readTextOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

/** 原子写入文本（同目录临时文件 + rename）。 */
export async function writeTextAtomic(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tempFile = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`
  await writeFile(tempFile, content, 'utf8')
  await rename(tempFile, path)
}

/** 写入文本（不带临时文件，用于正文文件）。 */
export async function writeText(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content, 'utf8')
}

/** 删除文件；不存在时忽略。 */
export async function removeFileIfExists(path: string): Promise<void> {
  await rm(path, { force: true })
}

/** 读取 JSON；失败或非法 JSON 返回 null。 */
export async function readJsonOrNull(path: string): Promise<unknown | null> {
  const text = await readTextOrNull(path)
  if (text === null) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

/** 规范化根路径：去掉末尾斜杠，必须是绝对路径且不是数据目录本身。 */
export function normalizeRoot(path: string): string {
  const trimmed = path.trim().replace(/\/+$/, '')
  if (!trimmed.startsWith('/')) throw new Error('工作区路径必须是绝对路径')
  if (trimmed === WORKSPACE_DIR || trimmed.endsWith(`/${WORKSPACE_DIR}`)) {
    throw new Error('请填写工作区根目录，而不是 .agentworkingplane 目录')
  }
  return trimmed
}

/** 规范化独立数据目录（允许位于仓库外，必须是绝对路径）。 */
export function normalizeDataDir(path: string): string {
  const trimmed = path.trim().replace(/\/+$/, '')
  if (trimmed.length === 0) throw new Error('数据目录不能为空')
  if (!isAbsolute(trimmed)) throw new Error('数据目录必须是绝对路径')
  if (trimmed === '/') throw new Error('数据目录不能是文件系统根目录')
  return trimmed
}

/** 读取工作区身份；缺失或损坏时重建（可指定复用已有 workspaceId）。 */
async function ensureMeta(runtime: {
  rootDir: string
  dataDir: string
  workspaceId?: string
  name?: string
}): Promise<WorkspaceMeta> {
  const path = join(runtime.dataDir, 'workspace.json')
  const parsed = await readJsonOrNull(path)
  const candidate = parsed as Partial<WorkspaceMeta> | null
  if (
    candidate !== null &&
    typeof candidate === 'object' &&
    typeof candidate.workspaceId === 'string' &&
    candidate.workspaceId.length > 0
  ) {
    return {
      version: typeof candidate.version === 'number' ? candidate.version : 1,
      workspaceId: candidate.workspaceId,
      name: typeof candidate.name === 'string' ? candidate.name : basename(runtime.rootDir),
      createdAt:
        typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
    }
  }

  const meta: WorkspaceMeta = {
    version: 1,
    workspaceId: runtime.workspaceId ?? crypto.randomUUID(),
    name: runtime.name ?? (basename(runtime.rootDir) || 'workspace'),
    createdAt: new Date().toISOString(),
  }
  await writeTextAtomic(path, `${JSON.stringify(meta, null, 2)}\n`)
  return meta
}

/** 准备数据目录、索引文件与工作区身份文件。 */
async function prepareWorkspace(runtime: {
  rootDir: string
  dataDir: string
  workspaceId?: string
  name?: string
}): Promise<WorkspaceMeta> {
  const { dataDir } = runtime
  await mkdir(dataDir, { recursive: true })
  await Promise.all([
    mkdir(join(dataDir, MEMO_DIR), { recursive: true }),
    mkdir(join(dataDir, REVIEW_DIR), { recursive: true }),
    mkdir(join(dataDir, RESEARCH_DIR), { recursive: true }),
    mkdir(join(dataDir, ATTACHMENT_DIR), { recursive: true }),
    mkdir(join(dataDir, STAGE_DIR), { recursive: true }),
  ])
  const defaults: Array<[string, string]> = [
    [join(dataDir, 'tasks.json'), '[]\n'],
    [
      join(dataDir, 'task-activity.json'),
      `${JSON.stringify({ memos: [], submissions: [], reviews: [], acceptances: [] }, null, 2)}\n`,
    ],
    [join(dataDir, 'research.json'), `${JSON.stringify({ reports: [] }, null, 2)}\n`],
    [join(dataDir, 'proposals.json'), `${JSON.stringify({ proposals: [] }, null, 2)}\n`],
    [
      join(dataDir, 'attachments.json'),
      `${JSON.stringify({ attachments: [] }, null, 2)}\n`,
    ],
  ]
  for (const [path, content] of defaults) {
    if ((await readTextOrNull(path)) === null) await writeTextAtomic(path, content)
  }
  return ensureMeta(runtime)
}

/** 初始化任意工作区目录（首次创建或复用已有数据），返回运行目录信息。 */
export async function initWorkspaceData(
  root: string,
  options: { workspaceId?: string; name?: string; dataDir?: string } = {},
): Promise<WorkspaceRuntime> {
  const rootDir = normalizeRoot(root)
  const dataDir =
    options.dataDir !== undefined && options.dataDir.trim().length > 0
      ? normalizeDataDir(options.dataDir)
      : join(rootDir, WORKSPACE_DIR)
  const meta = await prepareWorkspace({
    rootDir,
    dataDir,
    workspaceId: options.workspaceId,
    name: options.name,
  })
  return {
    workspaceId: meta.workspaceId,
    name: meta.name,
    rootDir,
    dataDir,
  }
}

/** 读取上次保存的根目录与数据目录偏好（环境变量优先，不覆盖）。 */
async function loadSavedConfig(): Promise<{ root: string | null; dataDir: string | null }> {
  const parsed = (await readJsonOrNull(SERVER_CONFIG_FILE)) as {
    root?: unknown
    dataDir?: unknown
  } | null
  if (parsed === null || typeof parsed !== 'object') return { root: null, dataDir: null }
  const savedRoot =
    typeof parsed.root === 'string' && parsed.root.trim().startsWith('/')
      ? parsed.root.trim()
      : null
  const savedDataDir =
    typeof parsed.dataDir === 'string' && parsed.dataDir.trim().startsWith('/')
      ? parsed.dataDir.trim()
      : null
  return {
    root: rootFromEnv.length > 0 ? null : savedRoot,
    dataDir: savedDataDir,
  }
}

/** 保存根目录偏好（仅当未通过 WORKING_PLANE_ROOT 固定时）；保留已有 dataDir 配置。 */
export async function saveRootPreference(root: string): Promise<void> {
  if (rootFromEnv.length > 0) return
  const existing = (await readJsonOrNull(SERVER_CONFIG_FILE)) as Record<string, unknown> | null
  const next = existing !== null && typeof existing === 'object' ? { ...existing, root } : { root }
  await writeTextAtomic(SERVER_CONFIG_FILE, `${JSON.stringify(next, null, 2)}\n`)
}

/** 确保默认工作区数据目录、任务/协作/研究索引与身份文件存在。 */
export async function initStorage(): Promise<void> {
  const saved = await loadSavedConfig()
  const baseRoot = saved.root ?? (rootFromEnv || process.cwd())
  const envDataDir = process.env.WORKING_PLANE_DATA_DIR?.trim() ?? ''
  const dataDir = envDataDir.length > 0 ? envDataDir : (saved.dataDir ?? undefined)
  defaultRuntime = await initWorkspaceData(baseRoot, { dataDir })
}

/** 工作区信息（供 GraphQL `workspace` 查询与界面展示）。 */
export async function workspaceInfo(): Promise<WorkspaceInfo> {
  const runtime = activeWorkspace()
  const meta = await ensureMeta(runtime)
  return {
    workspaceId: runtime.workspaceId,
    name: meta.name,
  }
}

/**
 * 切换默认工作区根目录（保留原 workspaceId），并初始化新目录的数据文件。
 * 仅默认工作区支持该旧版入口；多工作区场景由 workspaces.ts 管理。
 */
export async function setWorkspaceRoot(root: string): Promise<WorkspaceInfo> {
  const previousId = activeWorkspace().workspaceId
  const nextRuntime = await initWorkspaceData(root, { workspaceId: previousId })
  if (defaultRuntime !== null && defaultRuntime.workspaceId === previousId) {
    defaultRuntime = nextRuntime
  }
  await saveRootPreference(nextRuntime.rootDir)
  return workspaceInfo()
}

/** 读取任务集合；文件缺失或损坏时降级为空集合（与桌面端存储行为一致）。 */
export async function readTasks(): Promise<Task[]> {
  const parsed = await readJsonOrNull(join(getDataDir(), 'tasks.json'))
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter(
      (item): item is Task =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { id?: unknown }).id === 'string' &&
        typeof (item as { title?: unknown }).title === 'string',
    )
    .map(normalizeTask)
}

/** 原子写回任务集合。 */
export async function writeTasks(tasks: readonly Task[]): Promise<void> {
  await writeTextAtomic(join(getDataDir(), 'tasks.json'), `${JSON.stringify(tasks, null, 2)}\n`)
}
