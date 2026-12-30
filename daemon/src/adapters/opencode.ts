/**
 * `opencode run --format json --auto` 适配器。
 * 优先使用 `--standalone`（每 run 独立服务端，避免依赖后台 service）；若 CLI 不支持则回退默认。
 * 继承本机环境，使用 opencode 自身登录与配置。
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { killProcessTree } from '../process'
import { findExecutable } from '../detect'
import { extractUsage, type AdapterInput, type AdapterResult, type AdapterUsage, type CliAdapter } from './types'

function stringField(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = obj[key]
    if (typeof value === 'string' && value.length > 0) return value
  }
  return null
}

/** 从 opencode JSON 事件中尽力提取文本片段与工具事件。 */
function parseJsonEvent(raw: Record<string, unknown>): {
  text?: string
  toolName?: string
  toolStatus?: 'started' | 'finished'
  usage?: AdapterUsage
} {
  const type = typeof raw.type === 'string' ? raw.type : typeof raw.event === 'string' ? raw.event : ''
  const part = typeof raw.part === 'object' && raw.part !== null ? (raw.part as Record<string, unknown>) : null
  const properties =
    typeof raw.properties === 'object' && raw.properties !== null
      ? (raw.properties as Record<string, unknown>)
      : null
  const data =
    typeof raw.data === 'object' && raw.data !== null ? (raw.data as Record<string, unknown>) : null

  const toolName =
    stringField(raw, ['tool', 'toolName', 'name']) ??
    (part ? stringField(part, ['tool', 'toolName', 'name']) : null) ??
    (properties ? stringField(properties, ['tool', 'toolName', 'name']) : null)
  const lowered = type.toLowerCase()
  const toolStatus: 'started' | 'finished' | undefined = lowered.includes('tool')
    ? lowered.includes('result') || lowered.includes('finish') || lowered.includes('end') || lowered.includes('complete')
      ? 'finished'
      : lowered.includes('start') || lowered.includes('call') || lowered.includes('use')
        ? 'started'
        : undefined
    : undefined

  let text: string | null = null
  if (part && typeof part.text === 'string') text = part.text
  if (!text && properties) {
    const delta = properties.delta
    if (typeof delta === 'string') text = delta
    else if (typeof properties.text === 'string') text = properties.text
  }
  if (!text && data) {
    if (typeof data.delta === 'string') text = data.delta
    else if (typeof data.text === 'string') text = data.text
    else if (typeof data.content === 'string') text = data.content
  }
  if (!text) text = stringField(raw, ['delta', 'text', 'content'])
  // 跳过纯状态 / 工具事件里的文本，避免污染 assistant 输出
  if (toolStatus !== undefined || lowered.includes('tool')) text = null
  const usage = extractUsage(raw)
  return { text: text ?? undefined, toolName: toolName ?? undefined, toolStatus, usage }
}

export const opencodeAdapter: CliAdapter = {
  tool: 'opencode',
  async run(input: AdapterInput): Promise<AdapterResult> {
    const configured = process.env.WORKING_PLANE_OPENCODE_BIN?.trim() || 'opencode'
    const binary = findExecutable(configured) ?? configured
    const startedAt = Date.now()
    input.emit({ type: 'step_started', message: 'opencode CLI 启动', durationMs: 0 })

    const execute = async (withStandalone: boolean): Promise<AdapterResult> =>
      await new Promise<AdapterResult>((resolvePromise, rejectPromise) => {
        const args = ['run', '--format', 'json', '--auto']
        if (withStandalone) args.push('--standalone')
        args.push(input.prompt)
        const child = spawn(binary, args, {
          cwd: input.cwd,
          env: process.env,
          stdio: ['ignore', 'pipe', 'pipe'],
          shell: false,
          detached: process.platform !== 'win32',
        })
        const rl = createInterface({ input: child.stdout })
        let text = ''
        let stderr = ''
        let settled = false
        let timedOut = false
        let cancelled = false
        let usage: AdapterUsage | undefined

        const finish = (fn: () => void): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          input.signal.removeEventListener('abort', onAbort)
          rl.close()
          killProcessTree(child)
          fn()
        }
        const fail = (message: string): void => {
          finish(() => rejectPromise(new Error(message)))
        }
        const onAbort = (): void => {
          cancelled = true
          fail('opencode 任务已取消')
        }
        const timer = setTimeout(() => {
          timedOut = true
          fail(`opencode CLI 超时（${input.timeoutMs}ms）`)
        }, input.timeoutMs)
        timer.unref?.()
        if (input.signal.aborted) {
          onAbort()
          return
        }
        input.signal.addEventListener('abort', onAbort, { once: true })
        child.stderr?.on('data', (chunk: Buffer) => {
          stderr = (stderr + chunk.toString('utf8')).slice(-4000)
        })
        child.on('error', (cause) => {
          fail(`无法启动 opencode CLI（${binary}）：${cause.message}`)
        })
        child.on('close', (code) => {
          if (settled) return
          if (cancelled || timedOut) return
          const finalText = text.trim()
          if (code !== 0) {
            const detail = stderr.trim().slice(0, 800)
            fail(`opencode CLI 退出（code=${code ?? 'null'}）${detail ? `：${detail}` : ''}`)
            return
          }
          if (finalText.length === 0) {
            fail('opencode CLI 未返回文本内容')
            return
          }
          finish(() => {
            input.emit({
              type: 'step_finished',
              message: 'opencode CLI 完成',
              durationMs: Date.now() - startedAt,
              exitCode: 0,
            })
            resolvePromise({ output: finalText, usage })
          })
        })

        rl.on('line', (line) => {
          const trimmed = line.trim()
          if (trimmed.length === 0) return
          if (trimmed.startsWith('{')) {
            try {
              const parsed = JSON.parse(trimmed) as Record<string, unknown>
              const event = parseJsonEvent(parsed)
              if (event.usage) usage = { ...(usage ?? {}), ...event.usage }
              if (event.toolStatus && event.toolName) {
                input.emit({
                  type: event.toolStatus === 'started' ? 'tool_started' : 'tool_finished',
                  toolName: event.toolName,
                })
              }
              if (event.text) {
                // 兼容：若事件给出完整累计文本（startsWith 当前累计），只发增量；否则按 delta 追加。
                if (text.length > 0 && event.text.startsWith(text)) {
                  const suffix = event.text.slice(text.length)
                  if (suffix.length > 0) {
                    text = event.text
                    input.emit({ type: 'delta', delta: suffix })
                  }
                } else if (text.length === 0 || !event.text.startsWith(text)) {
                  if (event.text === text) return
                  text += event.text
                  input.emit({ type: 'delta', delta: event.text })
                }
              }
              return
            } catch {
              // fallthrough as plain text
            }
          }
          // 非 JSON 行按纯文本增量处理
          const piece = `${line}\n`
          text += piece
          input.emit({ type: 'delta', delta: piece })
        })
      })

    try {
      return await execute(true)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      if (message.includes('standalone') || message.includes('unknown flag') || message.includes('unexpected argument')) {
        return await execute(false)
      }
      throw cause
    }
  },
}
