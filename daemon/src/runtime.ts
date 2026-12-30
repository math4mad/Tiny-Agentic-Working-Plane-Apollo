/**
 * 本地 CLI daemon 主循环（支持多并发与运行中 Steering）：
 * 注册 Runtime → 心跳/续租 → 轮询 claimLocalRun（最多 maxConcurrent 个活动运行）
 * → 在独立 worktree 中执行 pi/opencode → 批量上报事件 → git commit/push → completeLocalRun。
 * 活动运行期间每 1 秒轮询 pollLocalRunCommands 获取取消标记与纠偏指令。
 */
import { hostname, platform, arch } from 'node:os'
import { resolveServerUrl, resolveToken, saveDaemonConfig, type DaemonConfig } from './config'
import { detectLocalCliTools } from './detect'
import { GraphqlClient } from './graphql'
import { finalizeWorktree, prepareWorktree } from './git'
import { opencodeAdapter } from './adapters/opencode'
import { piAdapter } from './adapters/pi'
import type { AdapterEvent, AdapterUsage, CliAdapter } from './adapters/types'

const REGISTER_MUTATION = `
  mutation RegisterLocalRuntime($input: RegisterLocalRuntimeInput!) {
    registerLocalRuntime(input: $input) {
      id
      name
      os
      arch
      online
      lastHeartbeatAt
      createdAt
      activeRunCount
      tools { tool version available }
    }
  }
`

const HEARTBEAT_MUTATION = `
  mutation HeartbeatLocalRuntime($input: HeartbeatLocalRuntimeInput!) {
    heartbeatLocalRuntime(input: $input) {
      ok
      cancelledRunIds
    }
  }
`

const POLL_COMMANDS_MUTATION = `
  mutation PollLocalRunCommands($input: PollLocalRunCommandsInput!) {
    pollLocalRunCommands(input: $input) {
      cancelledRunIds
      steeringMessages { runId messageId message }
    }
  }
`

const CLAIM_MUTATION = `
  mutation ClaimLocalRun($input: ClaimLocalRunInput!) {
    claimLocalRun(input: $input) {
      runId
      leaseId
      taskId
      taskTitle
      projectId
      cliTool
      prompt
      repoUrl
      baseBranch
      worktreeBranch
      localPath
      timeoutMs
    }
  }
`

const APPEND_EVENTS_MUTATION = `
  mutation AppendLocalRunEvents($input: AppendLocalRunEventsInput!) {
    appendLocalRunEvents(input: $input) {
      accepted
      lastSeq
    }
  }
`

const COMPLETE_MUTATION = `
  mutation CompleteLocalRun($input: CompleteLocalRunInput!) {
    completeLocalRun(input: $input) {
      taskId
      taskStatus
      memoId
      submissionId
      run { runId lifecycleState commitHash pushed }
    }
  }
`

const FAIL_MUTATION = `
  mutation FailLocalRun($input: FailLocalRunInput!) {
    failLocalRun(input: $input) {
      runId
      lifecycleState
      failureCategory
      errorSummary
    }
  }
`

interface RegisterResult {
  registerLocalRuntime: {
    id: string
    name: string
    os: string
    arch: string
    online: boolean
    lastHeartbeatAt: string | null
    createdAt: string
    activeRunCount: number
  }
}

interface ClaimPayload {
  runId: string
  leaseId: string
  taskId: string
  taskTitle: string
  projectId: string | null
  cliTool: string
  prompt: string
  repoUrl: string
  baseBranch: string
  worktreeBranch: string
  localPath: string | null
  timeoutMs: number
}

interface HeartbeatResult {
  heartbeatLocalRuntime: { ok: boolean; cancelledRunIds: string[] }
}

interface PollCommandsResult {
  pollLocalRunCommands: {
    cancelledRunIds: string[]
    steeringMessages: Array<{ runId: string; messageId: string; message: string }>
  }
}

interface CompleteResult {
  completeLocalRun: {
    taskId: string
    taskStatus: string
    memoId: string | null
    submissionId: string | null
    run: { runId: string; lifecycleState: string; commitHash: string | null; pushed: boolean | null }
  }
}

export interface RunDaemonOptions {
  name?: string | null
  pollMs?: number
  maxConcurrent?: number
  config?: DaemonConfig
}

interface ActiveRunState {
  runId: string
  leaseId: string
  abort: AbortController
  steeringHandler: ((message: string) => boolean) | null
}

const ADAPTERS: Record<string, CliAdapter> = {
  pi: piAdapter,
  opencode: opencodeAdapter,
}

function log(message: string): void {
  console.log(`[wp-daemon ${new Date().toISOString().slice(11, 19)}] ${message}`)
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function resolveMaxConcurrent(options: RunDaemonOptions, config: DaemonConfig | null): number {
  const envRaw = process.env.WORKING_PLANE_DAEMON_MAX_CONCURRENT?.trim()
  const envParsed = envRaw ? Number.parseInt(envRaw, 10) : undefined
  const raw =
    options.maxConcurrent ??
    (Number.isFinite(envParsed) ? envParsed : undefined) ??
    config?.maxConcurrent ??
    2
  return Math.min(10, Math.max(1, Math.trunc(raw) || 2))
}

export async function runDaemon(options: RunDaemonOptions = {}): Promise<void> {
  const config = options.config ?? null
  const serverUrl = resolveServerUrl(config)
  const token = resolveToken(config)
  if (token.trim().length === 0) {
    throw new Error('缺少 daemon Token：请先运行 wp-daemon login --server <url> --token wp_daemon_...')
  }
  const runtimeName =
    options.name?.trim() ||
    process.env.WORKING_PLANE_DAEMON_NAME?.trim() ||
    config?.runtimeName?.trim() ||
    hostname()
  const pollMs = Math.max(500, Math.trunc(options.pollMs ?? config?.pollMs ?? 1500))
  const maxConcurrent = resolveMaxConcurrent(options, config)
  const client = new GraphqlClient({
    serverUrl,
    token,
    workspaceId: config?.workspaceId ?? null,
  })

  let runtimeId: string | null = config?.runtimeId ?? null
  let tools = detectLocalCliTools()

  const register = async (): Promise<void> => {
    tools = detectLocalCliTools()
    const data = await client.request<RegisterResult>(REGISTER_MUTATION, {
      input: {
        runtimeId,
        name: runtimeName,
        os: platform(),
        arch: arch(),
        tools,
      },
    })
    runtimeId = data.registerLocalRuntime.id
    if (config !== null) {
      await saveDaemonConfig({
        ...config,
        serverUrl,
        token,
        runtimeId,
        runtimeName,
        maxConcurrent,
      })
    }
    const available = tools
      .filter((item) => item.available)
      .map((item) => `${item.tool}${item.version ? ` ${item.version}` : ''}`)
    log(`Runtime 已注册：${data.registerLocalRuntime.name} (${runtimeId})`)
    log(
      `检测到本地 CLI：${available.length > 0 ? available.join(', ') : '（无可用 pi / opencode）'} · 并发上限 ${maxConcurrent}`,
    )
  }

  await register()

  let stopping = false
  const active = new Map<string, ActiveRunState>()
  const runPromises = new Set<Promise<void>>()

  const cancelActive = (ids: string[]): void => {
    for (const id of ids) {
      const state = active.get(id)
      if (state !== undefined) {
        log(`收到取消指令，终止运行 ${id.slice(0, 8)}`)
        state.abort.abort()
      }
    }
  }

  const heartbeat = async (): Promise<void> => {
    if (runtimeId === null) return
    try {
      const data = await client.request<HeartbeatResult>(HEARTBEAT_MUTATION, {
        input: {
          runtimeId,
          activeRuns: [...active.values()].map((item) => ({
            runId: item.runId,
            leaseId: item.leaseId,
          })),
        },
      })
      cancelActive(data.heartbeatLocalRuntime.cancelledRunIds)
    } catch (cause) {
      const message = errorMessage(cause)
      log(`心跳失败：${message}`)
      if (message.includes('Runtime 不存在')) {
        runtimeId = null
        try {
          await register()
        } catch (registerError) {
          log(`重新注册失败：${errorMessage(registerError)}`)
        }
      }
    }
  }

  const pollCommands = async (): Promise<void> => {
    if (runtimeId === null || active.size === 0) return
    try {
      const data = await client.request<PollCommandsResult>(POLL_COMMANDS_MUTATION, {
        input: {
          runtimeId,
          activeRuns: [...active.values()].map((item) => ({
            runId: item.runId,
            leaseId: item.leaseId,
          })),
        },
      })
      const result = data.pollLocalRunCommands
      cancelActive(result.cancelledRunIds)
      for (const message of result.steeringMessages) {
        const state = active.get(message.runId)
        if (state === undefined) continue
        if (state.steeringHandler === null) {
          log(`运行 ${message.runId.slice(0, 8)} 不支持运行中纠偏，忽略指令`)
          continue
        }
        const delivered = state.steeringHandler(message.message)
        log(
          `运行 ${message.runId.slice(0, 8)} 纠偏指令${delivered ? '已投递 CLI' : '投递失败'}：${message.message.slice(0, 80)}`,
        )
      }
    } catch (cause) {
      log(`轮询控制命令失败：${errorMessage(cause)}`)
    }
  }

  const heartbeatTimer = setInterval(() => {
    void heartbeat()
  }, 10_000)
  heartbeatTimer.unref?.()
  const commandsTimer = setInterval(() => {
    void pollCommands()
  }, 1000)
  commandsTimer.unref?.()

  const executeRun = async (claim: ClaimPayload, state: ActiveRunState): Promise<void> => {
    const startedAt = Date.now()
    const shortId = claim.runId.slice(0, 8)
    log(
      `领取运行 ${shortId}：任务「${claim.taskTitle}」 CLI=${claim.cliTool} 分支=${claim.worktreeBranch}`,
    )
    let worktreePath: string | null = null
    let startCommit = ''
    let pendingEvents: AdapterEvent[] = []
    let flushChain: Promise<void> = Promise.resolve()

    const flushEvents = async (): Promise<void> => {
      if (pendingEvents.length === 0) return
      const batch = pendingEvents.splice(0, pendingEvents.length)
      try {
        await client.request(APPEND_EVENTS_MUTATION, {
          input: { runId: claim.runId, leaseId: claim.leaseId, events: batch },
        })
      } catch (cause) {
        pendingEvents = [...batch, ...pendingEvents].slice(-200)
        log(`[${shortId}] 事件上报失败（将重试）：${errorMessage(cause)}`)
      }
    }
    const scheduleFlush = (): void => {
      flushChain = flushChain.then(flushEvents, flushEvents)
    }
    const emit = (event: AdapterEvent): void => {
      pendingEvents.push(event)
      if (pendingEvents.length >= 20) scheduleFlush()
    }
    const flushTimer = setInterval(() => {
      if (pendingEvents.length > 0) scheduleFlush()
    }, 200)
    flushTimer.unref?.()

    const reportCancel = async (message = '运行已取消'): Promise<void> => {
      try {
        await client.request(FAIL_MUTATION, {
          input: { runId: claim.runId, leaseId: claim.leaseId, cancelled: true, error: message },
        })
        log(`运行已取消：${shortId}`)
      } catch (cause) {
        log(`[${shortId}] 上报取消失败：${errorMessage(cause)}`)
      }
    }
    const reportFailure = async (message: string, failureCategory?: string): Promise<void> => {
      try {
        await client.request(FAIL_MUTATION, {
          input: { runId: claim.runId, leaseId: claim.leaseId, error: message, failureCategory },
        })
        log(`运行失败：${shortId} · ${message}`)
      } catch (cause) {
        log(`[${shortId}] 上报失败状态出错：${errorMessage(cause)}`)
      }
    }

    try {
      try {
        const prepared = await prepareWorktree({
          repoUrl: claim.repoUrl,
          localPath: claim.localPath,
          defaultBranch: claim.baseBranch,
          branchName: claim.worktreeBranch,
          runId: claim.runId,
        })
        worktreePath = prepared.worktreePath
        startCommit = prepared.startCommit
        if (prepared.fetchWarning) log(`[${shortId}] ${prepared.fetchWarning}`)
        log(`[${shortId}] worktree 就绪：${worktreePath}`)
      } catch (cause) {
        await reportFailure(`准备 git worktree 失败：${errorMessage(cause)}`, 'tool_error')
        return
      }

      const adapter = ADAPTERS[claim.cliTool]
      if (adapter === undefined) {
        await reportFailure(`不支持的本地 CLI：${claim.cliTool}`, 'validation_error')
        return
      }
      let output = ''
      let usage: AdapterUsage | undefined
      try {
        const result = await adapter.run({
          prompt: claim.prompt,
          cwd: worktreePath,
          timeoutMs: claim.timeoutMs,
          signal: state.abort.signal,
          emit,
          onSteeringReady: (handler) => {
            state.steeringHandler = handler
          },
        })
        output = result.output
        usage = result.usage
      } catch (cause) {
        if (state.abort.signal.aborted) {
          await reportCancel('用户取消或 daemon 停止')
          return
        }
        await reportFailure(errorMessage(cause), 'tool_error')
        return
      }
      if (state.abort.signal.aborted) {
        await reportCancel('用户取消或 daemon 停止')
        return
      }

      let finalized
      try {
        finalized = await finalizeWorktree({
          worktreePath,
          branch: claim.worktreeBranch,
          startCommit,
          taskTitle: claim.taskTitle,
          runId: claim.runId,
        })
      } catch (cause) {
        await reportFailure(`Git 收尾失败：${errorMessage(cause)}`, 'tool_error')
        return
      }
      if (finalized.gitNote) log(`[${shortId}] Git 备注：${finalized.gitNote}`)
      scheduleFlush()
      await flushChain
      await flushEvents()
      const durationMs = Date.now() - startedAt
      try {
        const data = await client.request<CompleteResult>(COMPLETE_MUTATION, {
          input: {
            runId: claim.runId,
            leaseId: claim.leaseId,
            output,
            changedFiles: finalized.changedFiles,
            branch: finalized.branch,
            commitHash: finalized.commitHash,
            pushed: finalized.pushed,
            cliVersion: tools.find((item) => item.tool === claim.cliTool)?.version ?? null,
            worktreePath: finalized.worktreePath,
            durationMs,
            gitNote: finalized.gitNote,
            usage: usage ?? null,
          },
        })
        const completed = data.completeLocalRun
        log(
          `运行完成 ${shortId}：状态=${completed.taskStatus} commit=${completed.run.commitHash?.slice(0, 8) ?? '—'} pushed=${String(completed.run.pushed ?? false)} memo=${completed.memoId?.slice(0, 8) ?? '—'} submission=${completed.submissionId?.slice(0, 8) ?? '—'}`,
        )
      } catch (cause) {
        await reportFailure(`上报完成失败：${errorMessage(cause)}`, 'internal_error')
      }
    } finally {
      clearInterval(flushTimer)
      await flushChain
    }
  }

  const onStop = (): void => {
    if (stopping) return
    stopping = true
    log('收到退出信号，停止 daemon…')
    for (const state of active.values()) state.abort.abort()
  }
  process.on('SIGINT', onStop)
  process.on('SIGTERM', onStop)

  try {
    while (!stopping) {
      if (runtimeId === null) {
        await sleep(pollMs)
        continue
      }
      if (active.size >= maxConcurrent) {
        await sleep(150)
        continue
      }
      try {
        const data = await client.request<{ claimLocalRun: ClaimPayload | null }>(CLAIM_MUTATION, {
          input: { runtimeId },
        })
        const claim = data.claimLocalRun
        if (claim === null) {
          await sleep(active.size > 0 ? Math.min(pollMs, 500) : pollMs)
          continue
        }
        const state: ActiveRunState = {
          runId: claim.runId,
          leaseId: claim.leaseId,
          abort: new AbortController(),
          steeringHandler: null,
        }
        active.set(claim.runId, state)
        const promise: Promise<void> = executeRun(claim, state)
          .catch((cause) => {
            log(`运行 ${claim.runId.slice(0, 8)} 异常：${errorMessage(cause)}`)
          })
          .finally(() => {
            active.delete(claim.runId)
            runPromises.delete(promise)
          })
        runPromises.add(promise)
        // 立即继续尝试领取下一条，直到达到并发上限。
      } catch (cause) {
        const message = errorMessage(cause)
        log(`轮询领取失败：${message}`)
        if (message.includes('Runtime 不存在')) {
          runtimeId = null
          try {
            await register()
          } catch (registerError) {
            log(`重新注册失败：${errorMessage(registerError)}`)
          }
        }
        await sleep(pollMs)
      }
    }
  } finally {
    clearInterval(heartbeatTimer)
    clearInterval(commandsTimer)
    for (const state of active.values()) state.abort.abort()
    await Promise.race([Promise.allSettled([...runPromises]), sleep(2000)])
    process.off('SIGINT', onStop)
    process.off('SIGTERM', onStop)
  }
}
