#!/usr/bin/env node
/**
 * Working Plane 本地 CLI daemon CLI（MVP）。
 *
 * 命令：
 *   wp-daemon login --server <url> --token <wp_daemon_...> [--workspace <id>] [--name <runtimeName>]
 *   wp-daemon start [--server <url>] [--token <token>] [--name <runtimeName>] [--poll-ms 1500]
 *   wp-daemon status
 */
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { arch, homedir, hostname, platform } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import {
  defaultConfigPath,
  loadDaemonConfig,
  resolveServerUrl,
  resolveToken,
  saveDaemonConfig,
} from './config'
import { detectLocalCliTools } from './detect'
import { runDaemon } from './runtime'

interface ParsedArgs {
  command: string
  options: Record<string, string | boolean>
}

function parseArgs(rawArgv: string[]): ParsedArgs {
  // pnpm 通过 `pnpm daemon:dev -- <args>` 传递参数时会把分隔符 `--` 也带入 argv，需要过滤。
  const argv = rawArgv.filter((item) => item !== '--')
  const [command = 'help', ...rest] = argv
  const options: Record<string, string | boolean> = {}
  for (let i = 0; i < rest.length; i += 1) {
    const item = rest[i] ?? ''
    if (!item.startsWith('--')) continue
    const eq = item.indexOf('=')
    if (eq > 2) {
      options[item.slice(2, eq)] = item.slice(eq + 1)
    } else {
      const key = item.slice(2)
      const next = rest[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        options[key] = next
        i += 1
      } else {
        options[key] = true
      }
    }
  }
  return { command, options }
}

function stringOption(options: Record<string, string | boolean>, key: string): string | null {
  const value = options[key]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function printHelp(): void {
  console.log(`wp-daemon — Working Plane 本地 CLI daemon（MVP）

用法：
  wp-daemon login --server <url> --token <wp_daemon_...> [--workspace <id>] [--name <name>]
  wp-daemon start [--server <url>] [--token <token>] [--name <name>] [--poll-ms 1500]
  wp-daemon status

说明：
  - 本地 CLI 支持 pi 与 opencode，使用本机 CLI 自身登录与配置；
  - 运行在项目绑定的 Git 仓库独立 worktree 中；
  - 配置文件：${defaultConfigPath()}`)
}

/**
 * 从桌面 App（TinyJS / Finder）启动时 PATH 往往只有系统目录，补全常见用户 CLI 路径，
 * 让 pi / opencode / git 等能被探测与 spawn。
 */
function augmentPath(): void {
  if (process.platform === 'win32') return
  const extras = [
    join(homedir(), '.local', 'bin'),
    join(homedir(), '.opencode', 'bin'),
    join(homedir(), '.bun', 'bin'),
    join(homedir(), '.npm-global', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
  const current = (process.env.PATH ?? '').split(delimiter).filter((item) => item.length > 0)
  const merged = [...new Set([...current, ...extras])].join(delimiter)
  process.env.PATH = merged
}

function daemonLockPath(): string {
  return join(dirname(defaultConfigPath()), 'daemon.lock')
}

async function isProcessAlive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0)
    return true
  } catch (cause) {
    return (cause as NodeJS.ErrnoException | null)?.code === 'EPERM'
  }
}

/** 单实例锁：避免桌面 App 与终端同时运行两个 daemon（同一 token 重复轮询）。 */
async function acquireDaemonLock(): Promise<() => Promise<void>> {
  const lockPath = daemonLockPath()
  await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 })
  try {
    const raw = await readFile(lockPath, 'utf8')
    const parsed = JSON.parse(raw) as { pid?: unknown }
    if (typeof parsed.pid === 'number' && parsed.pid !== process.pid && (await isProcessAlive(parsed.pid))) {
      throw new Error(`已有 daemon 正在运行（pid ${parsed.pid}），请先停止它或复用已运行的 daemon`)
    }
  } catch (cause) {
    if (cause instanceof Error && cause.message.startsWith('已有 daemon')) throw cause
    // 锁文件不存在 / 内容损坏 / 过期：覆盖。
  }
  await writeFile(lockPath, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
  return async () => {
    try {
      const raw = await readFile(lockPath, 'utf8')
      const parsed = JSON.parse(raw) as { pid?: unknown }
      if (parsed.pid === process.pid) await unlink(lockPath)
    } catch {
      // ignore
    }
  }
}

async function main(): Promise<void> {
  augmentPath()
  const { command, options } = parseArgs(process.argv.slice(2))
  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp()
    return
  }
  if (command === 'version' || command === '--version') {
    console.log('wp-daemon 0.1.0 (MVP)')
    return
  }
  if (command === 'login') {
    const existing = await loadDaemonConfig()
    const serverUrl = stringOption(options, 'server') ?? resolveServerUrl(existing)
    const token =
      stringOption(options, 'token') ?? process.env.WORKING_PLANE_DAEMON_TOKEN?.trim() ?? ''
    if (!token.startsWith('wp_daemon_')) {
      throw new Error('请通过 --token 提供 daemon Token（wp_daemon_...）')
    }
    const workspaceId = stringOption(options, 'workspace') ?? existing?.workspaceId ?? null
    const name = stringOption(options, 'name') ?? existing?.runtimeName ?? hostname()
    await saveDaemonConfig({
      serverUrl,
      token,
      workspaceId,
      runtimeId: existing?.runtimeId ?? null,
      runtimeName: name,
    })
    console.log(`已保存 daemon 配置：${defaultConfigPath()}`)
    console.log(`Server：${serverUrl}`)
    console.log(`Runtime 名称：${name}`)
    return
  }
  if (command === 'status') {
    const config = await loadDaemonConfig()
    const tools = detectLocalCliTools()
    console.log(`配置文件：${defaultConfigPath()}`)
    console.log(`已配置：${config === null ? '否' : '是'}`)
    if (config !== null) {
      console.log(`Server：${resolveServerUrl(config)}`)
      console.log(`Token：${resolveToken(config).slice(0, 14)}…`)
      console.log(`Runtime：${config.runtimeName ?? hostname()} (${config.runtimeId ?? '未注册'})`)
    }
    console.log(
      `本地 CLI：${tools.map((item) => `${item.tool}=${item.available ? (item.version ?? 'available') : '未安装'}`).join(', ')}`,
    )
    console.log(`本机：${platform()} ${arch()} · ${hostname()}`)
    return
  }
  if (command === 'start') {
    const config = await loadDaemonConfig()
    const serverUrl = stringOption(options, 'server') ?? resolveServerUrl(config)
    const token = stringOption(options, 'token') ?? resolveToken(config)
    const workspaceId = stringOption(options, 'workspace') ?? config?.workspaceId ?? null
    const name = stringOption(options, 'name') ?? config?.runtimeName ?? null
    const pollRaw = stringOption(options, 'poll-ms')
    const pollMs = pollRaw ? Number.parseInt(pollRaw, 10) : undefined
    const concurrentRaw = stringOption(options, 'max-concurrent')
    const maxConcurrentFromArg = concurrentRaw ? Number.parseInt(concurrentRaw, 10) : undefined
    const envConcurrent = process.env.WORKING_PLANE_DAEMON_MAX_CONCURRENT?.trim()
    const envConcurrentParsed = envConcurrent ? Number.parseInt(envConcurrent, 10) : undefined
    const maxConcurrentCandidate =
      maxConcurrentFromArg ??
      (Number.isFinite(envConcurrentParsed) ? envConcurrentParsed : undefined) ??
      config?.maxConcurrent ??
      2
    const maxConcurrent = Math.min(10, Math.max(1, Math.trunc(maxConcurrentCandidate) || 2))
    const merged = {
      serverUrl,
      token,
      workspaceId,
      runtimeId: config?.runtimeId ?? null,
      runtimeName: name ?? config?.runtimeName ?? hostname(),
      pollMs: Number.isFinite(pollMs) ? pollMs : config?.pollMs,
      maxConcurrent,
    }
    const releaseLock = await acquireDaemonLock()
    try {
      await runDaemon({
        name: merged.runtimeName,
        pollMs: merged.pollMs,
        maxConcurrent: merged.maxConcurrent,
        config: merged,
      })
    } finally {
      await releaseLock()
    }
    return
  }
  printHelp()
  process.exitCode = 1
}

main().catch((cause) => {
  console.error(`[wp-daemon] 错误：${cause instanceof Error ? cause.message : String(cause)}`)
  process.exitCode = 1
})
