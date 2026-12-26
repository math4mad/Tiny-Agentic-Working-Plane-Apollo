/**
 * 工作区限域文件操作、受控命令执行与本地 CLI 转发（pi --mode rpc）。
 *
 * 安全边界：
 * - 所有路径必须相对于当前工作区根目录（`activeWorkspace().rootDir`），拒绝绝对路径 / `..` / 符号链接逃逸；
 * - 禁止访问 `.agentworkingplane`、`.git`、`node_modules` 与顶层 `workspaces`（避免跨工作区读取）；
 *   唯一例外：允许读写 `.agentworkingplane/Stage/<name>.md` 与 `.agentworkingplane/Research/<name>.md`
 *   （Stage / Research 报告统一存放目录）；
 * - 子进程不继承模型 API Key 等敏感环境变量，只保留最小环境；
 * - 命令 / CLI 白名单、超时与 AbortSignal 取消；Office 高风险工具由 `approval.ts` 审批。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readdir, readFile, realpath, stat, writeFile, mkdir } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { activeWorkspace } from '../storage'

/** 路径 / 工具边界错误。 */
export class WorkspaceAccessError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspaceAccessError'
  }
}

/** 无论读写都禁止访问的顶层目录。 */
const FORBIDDEN_TOP_LEVEL = new Set(['.agentworkingplane', '.git', 'node_modules', 'workspaces'])
/** 受保护数据目录中允许 Agent 访问的 Stage / Research 报告路径。 */
function isAllowedReportDataPath(segments: string[]): boolean {
  if (segments[0] !== '.agentworkingplane') return false
  if (segments[1] !== 'Stage' && segments[1] !== 'Research') return false
  if (segments.length === 2) return true
  if (segments.length !== 3) return false
  const name = segments[2]
  return !name.startsWith('.') && /^[^/\\]+\.md$/i.test(name)
}
/** 遍历 / 搜索时额外跳过的目录。 */
const SKIP_WALK_DIRS = new Set([...FORBIDDEN_TOP_LEVEL, 'dist', 'dist-server', '.venv', 'coverage'])

const DEFAULT_MAX_READ_CHARS = 60_000
const MAX_WRITE_CHARS = 200_000
const MAX_SEARCH_FILE_BYTES = 512 * 1024
const MAX_SEARCH_RESULTS = 30
const MAX_COMMAND_OUTPUT_CHARS = 20_000
const DEFAULT_COMMAND_TIMEOUT_MS = 30_000
const MAX_COMMAND_TIMEOUT_MS = 120_000
const DEFAULT_CLI_TIMEOUT_MS = 120_000
const MAX_CLI_TIMEOUT_MS = 600_000

/** 当前工作区根目录（真实路径）。 */
export async function getWorkspaceRoot(): Promise<string> {
  const root = activeWorkspace().rootDir
  try {
    return await realpath(root)
  } catch {
    return resolve(root)
  }
}

export interface ResolvedWorkspacePath {
  root: string
  absolute: string
  relative: string
}

/**
 * 把输入路径解析到工作区内的真实位置；拒绝绝对路径、越界 `..`、受保护目录与符号链接逃逸。
 */
export async function resolveWorkspacePath(inputPath: string): Promise<ResolvedWorkspacePath> {
  if (typeof inputPath !== 'string' || inputPath.trim().length === 0) {
    throw new WorkspaceAccessError('路径不能为空')
  }
  const raw = inputPath.trim()
  if (raw.includes('\0')) throw new WorkspaceAccessError('路径包含非法字符')
  if (isAbsolute(raw)) throw new WorkspaceAccessError('路径必须相对于工作区根目录（不允许绝对路径）')

  const root = await getWorkspaceRoot()
  const absolute = resolve(root, raw)
  const rel = relative(root, absolute)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new WorkspaceAccessError(`路径越界：${inputPath}`)
  }
  const segments = rel.length === 0 ? [] : rel.split(sep)
  if (
    segments.length > 0 &&
    FORBIDDEN_TOP_LEVEL.has(segments[0]) &&
    !isAllowedReportDataPath(segments)
  ) {
    throw new WorkspaceAccessError(`禁止访问受保护目录：${segments[0]}`)
  }

  // 符号链接逃逸检查：对目标或其最近的已存在祖先取 realpath，必须仍在工作区内。
  let probe = absolute
  while (true) {
    try {
      const real = await realpath(probe)
      const realRel = relative(root, real)
      if (realRel.startsWith('..') || isAbsolute(realRel)) {
        throw new WorkspaceAccessError(`路径经符号链接逃逸工作区：${inputPath}`)
      }
      break
    } catch (cause) {
      if (cause instanceof WorkspaceAccessError) throw cause
      const code = (cause as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') throw cause
      const parent = dirname(probe)
      if (parent === probe) break
      probe = parent
    }
  }

  return { root, absolute, relative: segments.join('/') }
}

export interface ReadWorkspaceFileResult {
  path: string
  content: string
  size: number
  truncated: boolean
}

/** 读取工作区内文本文件（限制大小，按 maxChars 截断）。 */
export async function readWorkspaceFile(input: {
  path: string
  maxChars?: number
}): Promise<ReadWorkspaceFileResult> {
  const resolved = await resolveWorkspacePath(input.path)
  if (resolved.relative.length === 0) throw new WorkspaceAccessError('不能把工作区根目录当作文件读取')
  const info = await stat(resolved.absolute)
  if (!info.isFile()) throw new WorkspaceAccessError(`不是文件：${resolved.relative}`)
  if (info.size > 2 * 1024 * 1024) {
    throw new WorkspaceAccessError(`文件过大（${info.size} 字节 > 2MB）：${resolved.relative}`)
  }
  const maxChars = Math.min(
    Math.max(Math.trunc(input.maxChars ?? DEFAULT_MAX_READ_CHARS), 100),
    DEFAULT_MAX_READ_CHARS,
  )
  const raw = await readFile(resolved.absolute, 'utf8')
  const truncated = raw.length > maxChars
  return {
    path: resolved.relative,
    content: truncated ? `${raw.slice(0, maxChars)}\n…（已截断，原文 ${raw.length} 字符）` : raw,
    size: info.size,
    truncated,
  }
}

export interface WriteWorkspaceFileResult {
  path: string
  absolute: string
  bytes: number
  created: boolean
}

/** 写入工作区内文本文件；自动创建目录（不跟随越界符号链接）。 */
export async function writeWorkspaceFile(input: {
  path: string
  content: string
}): Promise<WriteWorkspaceFileResult> {
  if (typeof input.content !== 'string') throw new WorkspaceAccessError('content 必须是字符串')
  if (input.content.length > MAX_WRITE_CHARS) {
    throw new WorkspaceAccessError(`写入内容过长（${input.content.length} 字符 > ${MAX_WRITE_CHARS}）`)
  }
  const resolved = await resolveWorkspacePath(input.path)
  if (resolved.relative.length === 0) throw new WorkspaceAccessError('不能写入工作区根目录')
  let existed = true
  try {
    const info = await stat(resolved.absolute)
    if (info.isDirectory()) throw new WorkspaceAccessError(`目标是目录：${resolved.relative}`)
  } catch (cause) {
    if (cause instanceof WorkspaceAccessError) throw cause
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') existed = false
    else throw cause
  }
  await mkdir(dirname(resolved.absolute), { recursive: true })
  // mkdir 之后再次做真实路径校验，防止祖先目录中的符号链接在检查后被利用。
  const finalCheck = await resolveWorkspacePath(resolved.relative)
  await writeFile(finalCheck.absolute, input.content, 'utf8')
  return {
    path: resolved.relative,
    absolute: finalCheck.absolute,
    bytes: Buffer.byteLength(input.content, 'utf8'),
    created: !existed,
  }
}

export interface ListWorkspaceFilesResult {
  files: string[]
  truncated: boolean
}

/** 列出工作区内文件（相对路径；跳过受保护 / 构建目录与符号链接）。 */
export async function listWorkspaceFiles(input: {
  dir?: string
  maxDepth?: number
  limit?: number
} = {}): Promise<ListWorkspaceFilesResult> {
  const resolved = await resolveWorkspacePath(input.dir?.trim() || '.')
  const maxDepth = Math.min(Math.max(Math.trunc(input.maxDepth ?? 3), 0), 6)
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 200), 1), 500)
  const files: string[] = []
  let truncated = false

  async function walk(current: string, depth: number): Promise<void> {
    if (truncated) return
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (truncated) return
      if (entry.isSymbolicLink()) continue
      const abs = join(current, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_WALK_DIRS.has(entry.name) || depth >= maxDepth) continue
        await walk(abs, depth + 1)
      } else if (entry.isFile()) {
        const rel = relative(resolved.root, abs).split(sep).join('/')
        if (files.length >= limit) {
          truncated = true
          return
        }
        files.push(rel)
      }
    }
  }

  await walk(resolved.absolute, 0)
  return { files, truncated }
}

export interface SearchMatch {
  path: string
  line: number
  text: string
}

export interface SearchWorkspaceTextResult {
  matches: SearchMatch[]
  truncated: boolean
}

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.tgz', '.woff', '.woff2', '.ttf', '.eot', '.mp4', '.mp3', '.wav', '.bin', '.exe', '.dll', '.so', '.dylib',
])

/** 在工作区文本文件中做大小写不敏感的子串搜索。 */
export async function searchWorkspaceText(input: {
  query: string
  maxResults?: number
  maxDepth?: number
}): Promise<SearchWorkspaceTextResult> {
  const query = input.query.trim()
  if (query.length === 0) throw new WorkspaceAccessError('query 不能为空')
  const maxResults = Math.min(Math.max(Math.trunc(input.maxResults ?? 20), 1), MAX_SEARCH_RESULTS)
  const maxDepth = Math.min(Math.max(Math.trunc(input.maxDepth ?? 8), 0), 10)
  const root = await getWorkspaceRoot()
  const needle = query.toLowerCase()
  const matches: SearchMatch[] = []
  let truncated = false

  async function walk(current: string, depth: number): Promise<void> {
    if (truncated) return
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (truncated) return
      if (entry.isSymbolicLink()) continue
      const abs = join(current, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_WALK_DIRS.has(entry.name) || depth >= maxDepth) continue
        await walk(abs, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      if (BINARY_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue
      let info
      try {
        info = await stat(abs)
      } catch {
        continue
      }
      if (info.size === 0 || info.size > MAX_SEARCH_FILE_BYTES) continue
      let content: string
      try {
        const buf = await readFile(abs)
        if (buf.includes(0)) continue
        content = buf.toString('utf8')
      } catch {
        continue
      }
      const rel = relative(root, abs).split(sep).join('/')
      const lines = content.split(/\r?\n/)
      for (let index = 0; index < lines.length; index += 1) {
        if (lines[index].toLowerCase().includes(needle)) {
          if (matches.length >= maxResults) {
            truncated = true
            return
          }
          matches.push({ path: rel, line: index + 1, text: lines[index].trim().slice(0, 240) })
        }
      }
    }
  }

  await walk(root, 0)
  return { matches, truncated }
}

/** 默认允许执行的命令白名单；可用环境变量覆盖（逗号分隔）。 */
export const DEFAULT_ALLOWED_COMMANDS = ['node', 'pnpm', 'npm', 'npx', 'tsx', 'git']

/** 解析允许执行的命令白名单。 */
export function getAllowedCommands(): string[] {
  const raw = process.env.WORKING_PLANE_AGENT_ALLOWED_COMMANDS?.trim()
  if (!raw) return [...DEFAULT_ALLOWED_COMMANDS]
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

/** 子进程最小环境：不传递模型 Key / Token / 密码等敏感变量。 */
export function buildChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const key of ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'TMP', 'TEMP', 'SHELL', 'TERM']) {
    const value = process.env[key]
    if (typeof value === 'string' && value.length > 0) env[key] = value
  }
  env.NODE_ENV = 'test'
  env.CI = '1'
  return env
}

export interface RunCommandResult {
  command: string
  args: string[]
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  cancelled: boolean
  durationMs: number
}

function killChild(child: ChildProcess): void {
  if (child.killed || child.exitCode !== null) return
  try {
    child.kill('SIGTERM')
  } catch {
    return
  }
  const timer = setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill('SIGKILL')
      } catch {
        // ignore
      }
    }
  }, 800)
  timer.unref?.()
}

/**
 * 受控执行命令（无 shell、白名单、工作区根目录 cwd、最小环境、输出上限、超时与 AbortSignal 取消）。
 */
export async function runWorkspaceCommand(input: {
  command: string
  args?: string[]
  timeoutMs?: number
  signal?: AbortSignal
}): Promise<RunCommandResult> {
  const command = input.command.trim()
  if (!/^[a-zA-Z0-9._-]+$/.test(command)) throw new WorkspaceAccessError(`非法命令名：${input.command}`)
  const allowed = getAllowedCommands()
  if (!allowed.includes(command)) {
    throw new WorkspaceAccessError(`命令不在白名单中：${command}（允许：${allowed.join(', ')}）`)
  }
  const args = (input.args ?? []).map((item) => String(item))
  const timeoutMs = Math.min(
    Math.max(Math.trunc(input.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS), 100),
    MAX_COMMAND_TIMEOUT_MS,
  )
  if (input.signal?.aborted) throw new Error('命令已取消（AbortSignal）')
  const root = await getWorkspaceRoot()
  const startedAt = Date.now()

  return await new Promise<RunCommandResult>((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: root,
      env: buildChildEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let cancelled = false
    let settled = false

    const append = (current: string, chunk: Buffer): string => {
      const next = current + chunk.toString('utf8')
      return next.length > MAX_COMMAND_OUTPUT_CHARS
        ? `${next.slice(0, MAX_COMMAND_OUTPUT_CHARS)}\n…（输出过长已截断）`
        : next
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = append(stdout, chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = append(stderr, chunk)
    })

    const finish = (exitCode: number | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      resolvePromise({
        command,
        args,
        exitCode,
        stdout: stdout.trimEnd(),
        stderr: stderr.trimEnd(),
        timedOut,
        cancelled,
        durationMs: Date.now() - startedAt,
      })
    }

    const timer = setTimeout(() => {
      timedOut = true
      killChild(child)
      // 给子进程一点退出时间；即使未退出也返回超时结果（已在 killChild 内安排 SIGKILL）。
      setTimeout(() => finish(child.exitCode), 300).unref?.()
    }, timeoutMs)

    const onAbort = (): void => {
      cancelled = true
      killChild(child)
      setTimeout(() => finish(child.exitCode), 300).unref?.()
    }
    input.signal?.addEventListener('abort', onAbort, { once: true })

    child.on('error', (cause) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      rejectPromise(new Error(`命令启动失败（${command}）：${cause.message}`))
    })
    child.on('close', (code) => finish(code))
  })
}

export interface CliEvent {
  type: 'started' | 'delta' | 'completed' | 'failed'
  delta?: string
  error?: string
  durationMs?: number
}

export interface DispatchPiResult {
  agent: 'pi'
  text: string
  durationMs: number
  eventCounts: Record<string, number>
}

/** 允许转发的本地 CLI 白名单。 */
export function getAllowedCliAgents(): string[] {
  const raw = process.env.WORKING_PLANE_AGENT_CLI_ALLOWLIST?.trim()
  if (!raw) return ['pi']
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

interface PiRpcEvent {
  type?: string
  id?: string
  success?: boolean
  error?: string
  command?: string
  assistantMessageEvent?: { type?: string; delta?: string }
  message?: unknown
}

/**
 * 通过 `pi --mode rpc --no-session` 子进程把任务转发给本地 pi CLI。
 *
 * - 关闭 pi 的扩展 / MCP / 技能 / 上下文文件自动发现，保证输出协议干净；
 * - 流式 `text_delta` 通过 `onEvent` 回调映射为订阅事件；
 * - 支持超时（默认 120s）与 AbortSignal 取消（向子进程发送 abort 并 kill）。
 */
export async function dispatchPiRpc(input: {
  prompt: string
  model?: string | null
  timeoutMs?: number
  signal?: AbortSignal
  onEvent?: (event: CliEvent) => void | Promise<void>
}): Promise<DispatchPiResult> {
  const prompt = input.prompt.trim()
  if (prompt.length === 0) throw new WorkspaceAccessError('prompt 不能为空')
  if (!getAllowedCliAgents().includes('pi')) {
    throw new WorkspaceAccessError('本地 CLI 白名单未启用 pi')
  }
  const timeoutMs = Math.min(
    Math.max(Math.trunc(input.timeoutMs ?? DEFAULT_CLI_TIMEOUT_MS), 100),
    MAX_CLI_TIMEOUT_MS,
  )
  const binary = process.env.WORKING_PLANE_PI_BIN?.trim() || 'pi'
  const args = [
    '--mode', 'rpc',
    '--no-session',
    '--no-extensions',
    '--no-mcp',
    '--no-skills',
    '--no-prompt-templates',
    '--no-context-files',
    '--no-approve',
  ]
  const model = input.model?.trim()
  if (model) args.push('--model', model)
  const root = await getWorkspaceRoot()
  const startedAt = Date.now()
  if (input.signal?.aborted) throw new Error('CLI 任务已取消（AbortSignal）')

  const emit = async (event: CliEvent): Promise<void> => {
    try {
      await input.onEvent?.(event)
    } catch {
      // 事件上报失败不影响 CLI 执行
    }
  }
  await emit({ type: 'started', durationMs: 0 })

  return await new Promise<DispatchPiResult>((resolvePromise, rejectPromise) => {
    const child = spawn(binary, args, {
      cwd: root,
      env: buildChildEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    })
    const rl = createInterface({ input: child.stdout })
    const eventCounts: Record<string, number> = {}
    let text = ''
    let stderr = ''
    let stderrBuffer = ''
    let settled = false
    let timedOut = false
    let cancelled = false

    const cleanup = (): void => {
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      rl.close()
    }
    const finalizeError = async (message: string): Promise<void> => {
      if (settled) return
      settled = true
      cleanup()
      killChild(child)
      const durationMs = Date.now() - startedAt
      await emit({ type: 'failed', error: message, durationMs })
      rejectPromise(new Error(message))
    }
    const onAbort = (): void => {
      cancelled = true
      try {
        child.stdin?.write(`${JSON.stringify({ type: 'abort' })}\n`)
      } catch {
        // ignore
      }
      void finalizeError('CLI 任务已取消（AbortSignal）')
    }
    const timer = setTimeout(() => {
      timedOut = true
      void finalizeError(`CLI(pi) 超时（${timeoutMs}ms）`)
    }, timeoutMs)
    input.signal?.addEventListener('abort', onAbort, { once: true })

    child.stderr?.on('data', (chunk: Buffer) => {
      // stderr 可能是多行日志；保留最近 4k 字符用于错误诊断。
      const piece = chunk.toString('utf8')
      stderr = (stderr + piece).slice(-4_000)
      stderrBuffer += piece
      if (stderrBuffer.length > 2_000) stderrBuffer = stderrBuffer.slice(-2_000)
    })
    child.on('error', (cause) => {
      void finalizeError(`无法启动 pi CLI（${binary}）：${cause.message}`)
    })
    child.on('close', (code) => {
      if (settled) return
      if (cancelled) return
      const detail = (stderr || stderrBuffer).trim().slice(0, 600)
      void finalizeError(`pi CLI 在返回结果前退出（code=${code ?? 'null'}）${detail ? `：${detail}` : ''}`)
    })

    rl.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) return
      let event: PiRpcEvent
      try {
        event = JSON.parse(trimmed) as PiRpcEvent
      } catch {
        return
      }
      const type = typeof event.type === 'string' ? event.type : 'unknown'
      eventCounts[type] = (eventCounts[type] ?? 0) + 1

      if (type === 'response' && event.success === false) {
        void finalizeError(`pi RPC 命令失败：${event.error ?? 'unknown error'}`)
        return
      }
      if (type === 'extension_ui_request') {
        // 已关闭扩展发现；若仍有交互式请求，统一取消以避免阻塞。
        try {
          child.stdin?.write(`${JSON.stringify({ type: 'extension_ui_response', id: event.id, cancelled: true })}\n`)
        } catch {
          // ignore
        }
        return
      }
      if (type === 'message_update' && event.assistantMessageEvent?.type === 'text_delta') {
        const delta = event.assistantMessageEvent.delta
        if (typeof delta === 'string' && delta.length > 0) {
          text += delta
          void emit({ type: 'delta', delta, durationMs: Date.now() - startedAt })
        }
        return
      }
      if (type === 'agent_end') {
        if (settled) return
        if (timedOut || cancelled) return
        settled = true
        cleanup()
        const durationMs = Date.now() - startedAt
        const finalText = text.trim()
        if (finalText.length === 0) {
          killChild(child)
          void emit({ type: 'failed', error: 'pi CLI 未返回文本内容', durationMs })
          rejectPromise(new Error('pi CLI 未返回文本内容'))
          return
        }
        killChild(child)
        void emit({ type: 'completed', durationMs })
        resolvePromise({ agent: 'pi', text: finalText, durationMs, eventCounts })
      }
    })

    try {
      child.stdin?.write(`${JSON.stringify({ id: 'req-1', type: 'prompt', message: prompt })}\n`)
    } catch (cause) {
      void finalizeError(`向 pi CLI 写入 prompt 失败：${cause instanceof Error ? cause.message : String(cause)}`)
    }
  })
}
