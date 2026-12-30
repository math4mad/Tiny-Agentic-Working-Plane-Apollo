/**
 * 本地 CLI Runtime / Daemon 领域类型与纯校验（MVP）。
 *
 * - LocalRuntime：一台电脑上的 daemon 注册的 runtime（含可用 CLI 工具与心跳状态）；
 * - LocalDaemonToken：daemon 专用凭据（`wp_daemon_...`，只存哈希）；
 * - ProjectRepositoryBinding：项目绑定的 Git 仓库与基线分支；
 * - 仅支持 pi / opencode 两个本地 CLI，使用 CLI 自身登录与配置。
 */

export const LOCAL_CLI_TOOLS = ['pi', 'opencode'] as const

export type LocalCliTool = (typeof LOCAL_CLI_TOOLS)[number]

export function isLocalCliTool(value: unknown): value is LocalCliTool {
  return typeof value === 'string' && (LOCAL_CLI_TOOLS as readonly string[]).includes(value)
}

export interface LocalCliToolInfo {
  tool: string
  version: string | null
  available: boolean
}

export interface LocalRuntimeView {
  id: string
  name: string
  os: string
  arch: string
  tools: LocalCliToolInfo[]
  online: boolean
  lastHeartbeatAt: string | null
  createdAt: string
  activeRunCount: number
}

export interface LocalDaemonTokenView {
  id: string
  name: string
  tokenPrefix: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

export interface ProjectRepositoryBinding {
  projectId: string
  repoUrl: string
  defaultBranch: string
  /** 可选：daemon 所在机器上已存在的本地仓库绝对路径（仅作为创建 worktree 的 base repo，不会被直接修改）。 */
  localPath: string | null
  updatedAt: string
}

export const DEFAULT_PROJECT_REPOSITORY_BRANCH = 'main'

/** 校验并规范化项目绑定的 Git 仓库 URL（允许 https/http/ssh/git@ 形式）。 */
export function normalizeRepositoryUrl(raw: string): string {
  const value = raw.trim()
  if (value.length === 0) throw new Error('仓库地址不能为空')
  if (value.length > 500) throw new Error('仓库地址不能超过 500 个字符')
  if (/\s/.test(value)) throw new Error('仓库地址不能包含空白字符')
  if (
    !(
      /^https?:\/\/\S+$/i.test(value) ||
      /^ssh:\/\/\S+$/i.test(value) ||
      /^git@[^\s:]+:\S+$/i.test(value)
    )
  ) {
    throw new Error('仓库地址必须是 http(s)://、ssh:// 或 git@host:path 形式')
  }
  return value
}

/** 校验并规范化默认分支名（允许字母数字 . _ / -）。 */
export function normalizeRepositoryBranch(raw: string | null | undefined): string {
  const value = (raw ?? '').trim()
  if (value.length === 0) return DEFAULT_PROJECT_REPOSITORY_BRANCH
  if (value.length > 120) throw new Error('分支名不能超过 120 个字符')
  if (!/^[A-Za-z0-9._/-]+$/.test(value) || value.startsWith('/') || value.endsWith('/')) {
    throw new Error('分支名包含非法字符')
  }
  return value
}

/** 校验本地仓库路径（可选；必须是绝对路径）。 */
export function normalizeLocalPath(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null
  const value = raw.trim()
  if (value.length === 0) return null
  if (value.length > 1000) throw new Error('本地路径不能超过 1000 个字符')
  if (!value.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(value)) {
    throw new Error('本地路径必须是绝对路径')
  }
  return value
}

/** 校验 CLI 工具信息并过滤非法项。 */
export function normalizeCliToolInfoList(raw: unknown): LocalCliToolInfo[] {
  if (!Array.isArray(raw)) return []
  const result: LocalCliToolInfo[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const value = item as Record<string, unknown>
    if (typeof value.tool !== 'string' || !isLocalCliTool(value.tool) || seen.has(value.tool)) {
      continue
    }
    seen.add(value.tool)
    result.push({
      tool: value.tool,
      version:
        typeof value.version === 'string' && value.version.trim().length > 0
          ? value.version.trim().slice(0, 80)
          : null,
      available: value.available !== false,
    })
  }
  return result
}

/** daemon 离线判定阈值（毫秒，默认 60 秒；daemon 心跳间隔 10 秒）。 */
export const DEFAULT_LOCAL_RUNTIME_OFFLINE_MS = 60_000

export function isLocalRuntimeOnline(
  lastHeartbeatAt: string | null,
  nowMs: number = Date.now(),
  thresholdMs: number = DEFAULT_LOCAL_RUNTIME_OFFLINE_MS,
): boolean {
  if (lastHeartbeatAt === null) return false
  const at = Date.parse(lastHeartbeatAt)
  if (!Number.isFinite(at)) return false
  return nowMs - at <= thresholdMs
}

/** 本地运行默认超时（毫秒）。 */
export const DEFAULT_LOCAL_RUN_TIMEOUT_MS = 600_000
/** 本地运行租约时长（毫秒）；daemon 心跳/事件上报会续租。 */
export const LOCAL_RUN_LEASE_MS = 90_000
