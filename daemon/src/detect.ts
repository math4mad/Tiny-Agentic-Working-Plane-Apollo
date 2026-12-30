/** 检测本机已安装的本地 CLI（MVP 仅 pi / opencode）与版本。 */
import { spawnSync } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import type { LocalCliToolInfo } from '../../src/domain/localRuntime'

function isExecutable(path: string): boolean {
  try {
    const info = statSync(path)
    if (!info.isFile()) return false
    if (process.platform === 'win32') return true
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function findExecutable(name: string): string | null {
  if (name.includes('/') || isAbsolute(name)) return isExecutable(name) ? name : null
  const pathEnv = process.env.PATH ?? ''
  const dirs = pathEnv.split(delimiter).filter((item) => item.length > 0)
  const extensions =
    process.platform === 'win32'
      ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : ['']
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = join(dir, process.platform === 'win32' && !name.toLowerCase().endsWith(ext.toLowerCase()) ? `${name}${ext}` : name)
      if (isExecutable(candidate)) return candidate
    }
  }
  return null
}

function readVersion(binary: string): string | null {
  try {
    const result = spawnSync(binary, ['--version'], {
      encoding: 'utf8',
      timeout: 4000,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const raw = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim()
    if (raw.length === 0) return null
    const line = raw
      .split('\n')
      .map((item) => item.trim())
      .find((item) => item.length > 0)
    return line ? line.slice(0, 80) : null
  } catch {
    return null
  }
}

const TOOL_BINS: Array<{ tool: 'pi' | 'opencode'; env: string; defaultBin: string }> = [
  { tool: 'pi', env: 'WORKING_PLANE_PI_BIN', defaultBin: 'pi' },
  { tool: 'opencode', env: 'WORKING_PLANE_OPENCODE_BIN', defaultBin: 'opencode' },
]

export function detectLocalCliTools(): LocalCliToolInfo[] {
  return TOOL_BINS.map((item) => {
    const configured = process.env[item.env]?.trim() || item.defaultBin
    const binary = findExecutable(configured)
    if (binary === null) {
      return { tool: item.tool, version: null, available: false }
    }
    return { tool: item.tool, version: readVersion(binary), available: true }
  })
}
