/**
 * 本地 daemon 配置：`~/.workingplane-daemon/config.json`（0600）。
 *
 * 仅保存 serverUrl / daemon token / runtimeId 等非敏感明文配置；
 * CLI 工具（pi / opencode）使用本机自身登录与配置，daemon 不保存模型密钥。
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export interface DaemonConfig {
  serverUrl: string
  token: string
  workspaceId?: string | null
  runtimeId?: string | null
  runtimeName?: string | null
  pollMs?: number
  /** 并发运行上限（1–10，默认 2）。 */
  maxConcurrent?: number
}

export function defaultConfigPath(): string {
  const custom = process.env.WORKING_PLANE_DAEMON_CONFIG?.trim()
  if (custom) return custom
  return join(homedir(), '.workingplane-daemon', 'config.json')
}

export async function loadDaemonConfig(path = defaultConfigPath()): Promise<DaemonConfig | null> {
  try {
    const raw = await readFile(path, 'utf8')
    const parsed = JSON.parse(raw) as Partial<DaemonConfig>
    if (typeof parsed.serverUrl !== 'string' || typeof parsed.token !== 'string') return null
    return {
      serverUrl: parsed.serverUrl.replace(/\/+$/, ''),
      token: parsed.token,
      workspaceId: typeof parsed.workspaceId === 'string' ? parsed.workspaceId : null,
      runtimeId: typeof parsed.runtimeId === 'string' ? parsed.runtimeId : null,
      runtimeName: typeof parsed.runtimeName === 'string' ? parsed.runtimeName : null,
      pollMs: typeof parsed.pollMs === 'number' ? parsed.pollMs : undefined,
      maxConcurrent:
        typeof parsed.maxConcurrent === 'number' && Number.isFinite(parsed.maxConcurrent)
          ? Math.min(10, Math.max(1, Math.trunc(parsed.maxConcurrent)))
          : undefined,
    }
  } catch {
    return null
  }
}

export async function saveDaemonConfig(config: DaemonConfig, path = defaultConfigPath()): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await writeFile(
    path,
    `${JSON.stringify({ ...config, serverUrl: config.serverUrl.replace(/\/+$/, '') }, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  try {
    await chmod(path, 0o600)
  } catch {
    // Windows 等平台可能不支持 chmod；忽略。
  }
}

export function resolveServerUrl(config: DaemonConfig | null): string {
  const env = process.env.WORKING_PLANE_SERVER_URL?.trim()
  if (env) return env.replace(/\/+$/, '')
  return (config?.serverUrl ?? 'http://127.0.0.1:4000').replace(/\/+$/, '')
}

export function resolveToken(config: DaemonConfig | null): string {
  const env = process.env.WORKING_PLANE_DAEMON_TOKEN?.trim()
  if (env) return env
  return config?.token ?? ''
}
