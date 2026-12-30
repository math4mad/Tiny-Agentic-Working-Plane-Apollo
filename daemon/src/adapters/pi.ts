/**
 * `pi --mode rpc` 适配器。
 * 复用服务端 `dispatchPiRpc` 的 JSON 行协议：stdin 发送 prompt，解析 message_update/assistantMessageEvent.text_delta，
 * 收到 agent_end 结束。继承本机环境，使用 pi 自身登录与配置。
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { killProcessTree } from '../process'
import { findExecutable } from '../detect'
import type { AdapterInput, AdapterResult, CliAdapter } from './types'

interface PiRpcEvent {
  type?: string
  id?: string
  success?: boolean
  error?: string
  assistantMessageEvent?: { type?: string; delta?: string }
}

export const piAdapter: CliAdapter = {
  tool: 'pi',
  async run(input: AdapterInput): Promise<AdapterResult> {
    const configured = process.env.WORKING_PLANE_PI_BIN?.trim() || 'pi'
    const binary = findExecutable(configured) ?? configured
    const args = [
      '--mode',
      'rpc',
      '--no-session',
      '--no-extensions',
      '--no-mcp',
      '--no-skills',
      '--no-prompt-templates',
      '--no-context-files',
      '--no-approve',
    ]
    const startedAt = Date.now()
    input.emit({ type: 'step_started', message: 'pi CLI 启动', durationMs: 0 })

    return await new Promise<AdapterResult>((resolvePromise, rejectPromise) => {
      const child = spawn(binary, args, {
        cwd: input.cwd,
        env: process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        detached: process.platform !== 'win32',
      })
      const rl = createInterface({ input: child.stdout })
      let text = ''
      let stderr = ''
      let settled = false
      let timedOut = false
      let cancelled = false
      let steerSeq = 0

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
        try {
          child.stdin?.write(`${JSON.stringify({ type: 'abort' })}\n`)
        } catch {
          // ignore
        }
        fail('pi 任务已取消')
      }

      const timer = setTimeout(() => {
        timedOut = true
        fail(`pi CLI 超时（${input.timeoutMs}ms）`)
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
        fail(`无法启动 pi CLI（${binary}）：${cause.message}`)
      })
      child.on('close', (code) => {
        if (settled) return
        if (cancelled || timedOut) return
        const detail = stderr.trim().slice(0, 600)
        fail(`pi CLI 在返回结果前退出（code=${code ?? 'null'}）${detail ? `：${detail}` : ''}`)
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
        if (type === 'response' && event.success === false) {
          fail(`pi RPC 命令失败：${event.error ?? 'unknown error'}`)
          return
        }
        if (type === 'extension_ui_request') {
          try {
            child.stdin?.write(
              `${JSON.stringify({ type: 'extension_ui_response', id: event.id, cancelled: true })}\n`,
            )
          } catch {
            // ignore
          }
          return
        }
        if (type === 'message_update' && event.assistantMessageEvent?.type === 'text_delta') {
          const delta = event.assistantMessageEvent.delta
          if (typeof delta === 'string' && delta.length > 0) {
            text += delta
            input.emit({ type: 'delta', delta })
          }
          return
        }
        if (type === 'agent_settled') {
          if (settled) return
          const finalText = text.trim()
          if (finalText.length === 0) {
            fail('pi CLI 未返回文本内容')
            return
          }
          finish(() => {
            input.emit({
              type: 'step_finished',
              message: 'pi CLI 完成',
              durationMs: Date.now() - startedAt,
              exitCode: 0,
            })
            resolvePromise({ output: finalText })
          })
        }
      })

      // 运行中纠偏：通过 pi RPC 的 `steer` 命令在下一轮 LLM 调用前注入新指令。
      input.onSteeringReady?.((message: string): boolean => {
        if (settled || cancelled || timedOut || child.exitCode !== null) return false
        if (!child.stdin || child.stdin.destroyed || !child.stdin.writable) return false
        try {
          steerSeq += 1
          child.stdin.write(
            `${JSON.stringify({ id: `steer-${steerSeq}`, type: 'steer', message })}\n`,
          )
          return true
        } catch {
          return false
        }
      })

      try {
        child.stdin?.write(`${JSON.stringify({ id: 'req-1', type: 'prompt', message: input.prompt })}\n`)
      } catch (cause) {
        fail(`向 pi CLI 写入 prompt 失败：${cause instanceof Error ? cause.message : String(cause)}`)
      }
    })
  },
}
