#!/usr/bin/env node
/**
 * Working Plane 本地 CLI daemon CLI（MVP）。
 *
 * 命令：
 *   wp-daemon login --server <url> --token <wp_daemon_...> [--workspace <id>] [--name <runtimeName>]
 *   wp-daemon start [--server <url>] [--token <token>] [--name <runtimeName>] [--poll-ms 1500]
 *   wp-daemon status
 */
import { arch, hostname, platform } from 'node:os'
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

async function main(): Promise<void> {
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
    const merged = {
      serverUrl,
      token,
      workspaceId,
      runtimeId: config?.runtimeId ?? null,
      runtimeName: name ?? config?.runtimeName ?? hostname(),
      pollMs: Number.isFinite(pollMs) ? pollMs : config?.pollMs,
    }
    await runDaemon({ name: merged.runtimeName, pollMs: merged.pollMs, config: merged })
    return
  }
  printHelp()
  process.exitCode = 1
}

main().catch((cause) => {
  console.error(`[wp-daemon] 错误：${cause instanceof Error ? cause.message : String(cause)}`)
  process.exitCode = 1
})
