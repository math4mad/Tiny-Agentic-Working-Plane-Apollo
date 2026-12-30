/**
 * 本地 CLI daemon 运行编排（MVP）。
 *
 * 生命周期：startLocalRun（入队 queued）→ claimLocalRun（daemon 领取，queued→running，租约）
 * → appendLocalRunEvents（事件批量上报，复用 agentRunEvent 持久化/订阅）
 * → completeLocalRun / failLocalRun（终态，服务端生成 Memo/Submission/用量/审计，并推进 review）
 *
 * - 本地运行仍走现有 AgentRunRecord 生命周期与事件存储；
 * - 证据门禁不变：服务端先生成 Memo/Submission，再由 Agent 身份进入 review；
 * - 仅支持项目已绑定仓库（worktree 由 daemon 创建），单机单用户 MVP。
 */
import { randomUUID } from 'node:crypto'
import type { Actor } from '../src/domain/activity'
import {
  DEFAULT_LOCAL_RUN_TIMEOUT_MS,
  LOCAL_RUN_LEASE_MS,
  isLocalCliTool,
  isLocalRuntimeOnline,
  type LocalCliTool,
  type LocalRuntimeView,
} from '../src/domain/localRuntime'
import { buildTaskAgentPrompt } from '../src/domain/taskPrompt'
import { createMemo, createSubmission, listActivity } from './activity'
import { appendAuditEvent } from './audit'
import {
  finishAgentRun,
  getAgentRunRecord,
  listAllAgentRunRecordsFiltered,
  patchAgentRunFields,
  startAgentRun,
  transitionAgentRunState,
  type AgentRunRecord,
  type AgentRunSteeringMessage,
} from './agent/runs'
import { buildAgentFailureDiagnostics, isAgentRunFailureCategory, sanitizeAgentError } from './agent/failure'
import { emitAgentRunEvent, type AgentRunEventInput } from './agent/events'
import {
  getLocalRuntimeRecord,
  getProjectRepository,
  listLocalRuntimeRecords,
  localRuntimeOfflineThresholdMs,
  touchLocalRuntimeHeartbeat,
  toLocalRuntimeView,
} from './localRuntimes'
import { getTask, transitionTaskStatus } from './tasks'
import { recordModelUsage } from './usage'
import { workspaceInfo } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

/** 串行化本地运行控制操作（领取/完成/失败/心跳/取消），避免并发重复领取。 */
let localControlQueue: Promise<unknown> = Promise.resolve()
function withLocalControl<T>(work: () => Promise<T>): Promise<T> {
  const next = localControlQueue.then(work, work)
  localControlQueue = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

export interface StartLocalRunInput {
  taskId: string
  runtimeId: string
  cliTool: string
  extraInstructions?: string | null
  actor: { id: string; kind: 'human' | 'agent'; name: string }
}

export interface StartLocalRunResult {
  run: AgentRunRecord
  taskStatus: string
}

function clipText(value: string, max: number): string {
  const trimmed = value.trim()
  if (trimmed.length <= max) return trimmed
  return `${trimmed.slice(0, Math.max(0, max - 30))}\n…（已截断，原文 ${trimmed.length} 字符）`
}

function safeBranchName(taskId: string, runId: string): string {
  const taskPart = taskId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase() || 'task'
  const runPart = runId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase() || 'run'
  return `wp/task-${taskPart}-${runPart}`
}

async function buildLocalPrompt(input: {
  taskId: string
  workspaceId: string
  cliTool: LocalCliTool
  repoUrl: string
  baseBranch: string
  worktreeBranch: string
  extraInstructions: string | null
}): Promise<string> {
  const task = await getTask(input.taskId)
  if (task === null) throw new Error('任务不存在或已被访问')
  const org = await getWorkspaceOrg()
  const project = task.projectId
    ? (org.projects.find((item) => item.id === task.projectId) ?? null)
    : null
  const [activity, runs] = await Promise.all([
    listActivity(task.id),
    listAllAgentRunRecordsFiltered({ taskId: task.id, limit: 5 }),
  ])
  const base = buildTaskAgentPrompt({
    task: {
      id: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      bucket: task.bucket,
      notes: task.notes,
      tags: task.tags,
      dueDate: task.dueDate,
      projectId: task.projectId,
      proposalId: task.proposalId,
      estimate: task.estimate,
      delegate: task.delegate ?? null,
    },
    workspaceId: input.workspaceId,
    projectName: project?.name ?? null,
    memos: activity.memos.map((memo) => ({
      title: memo.title,
      summary: memo.summary,
      createdAt: memo.createdAt,
    })),
    submissions: activity.submissions.map((submission) => ({
      actorName: submission.actor.name,
      createdAt: submission.createdAt,
      hash: submission.hash,
      machine: submission.machine,
      note: submission.note,
      prUrl: submission.prUrl ?? null,
      commitUrl: submission.commitUrl ?? null,
      branch: submission.branch ?? null,
    })),
    acceptances: activity.acceptances.map((acceptance) => ({
      conclusion: acceptance.conclusion,
      reviewerName: acceptance.reviewer.name,
      createdAt: acceptance.createdAt,
      commit: acceptance.commit ?? null,
      comment: acceptance.comment ?? null,
    })),
    recentRuns: runs.map((run) => ({
      runId: run.runId,
      role: run.role,
      status: run.status,
      lifecycleState: run.lifecycleState,
      model: run.model ?? null,
      startedAt: run.startedAt,
    })),
    maxChars: 12_000,
  })
  const lines = [base, '', '## Local CLI Runtime Context', '']
  lines.push(`- 本地 CLI：${input.cliTool}（使用本机 CLI 自身登录与配置）`)
  lines.push(`- 仓库：${input.repoUrl}`)
  lines.push(`- 基线分支：${input.baseBranch}`)
  lines.push(`- 当前工作目录是 daemon 创建的独立 git worktree，对应分支：${input.worktreeBranch}`)
  lines.push('- 只允许在当前工作树目录内修改文件；不要切换分支、不要删除工作树或操作仓库外文件。')
  lines.push('- 直接在目录里完成代码修改与必要的验证命令。git commit 与 git push 由 daemon 负责；如你自行 commit，daemon 会保留最新提交。')
  lines.push('- 完成后用中文总结：## 变更内容、## 验证结果、## 遗留问题（没有则写「无」）。')
  if (project?.overview?.trim()) {
    lines.push('', '## Project Overview', '', clipText(project.overview, 2000))
  }
  if (input.extraInstructions !== null && input.extraInstructions.trim().length > 0) {
    lines.push('', '## Extra Instructions', '', clipText(input.extraInstructions.trim(), 4000))
  }
  return lines.join('\n')
}

/** 用户发起一次本地 CLI 运行：校验 Runtime/仓库/任务，入队并推进任务到 in_progress。 */
export async function startLocalRun(input: StartLocalRunInput): Promise<StartLocalRunResult> {
  if (!isLocalCliTool(input.cliTool)) {
    throw new Error(`不支持的本地 CLI：${input.cliTool}（当前仅支持 pi / opencode）`)
  }
  const cliTool: LocalCliTool = input.cliTool
  const task = await getTask(input.taskId)
  if (task === null) throw new Error('任务不存在或无权访问')
  if (task.projectId === null) throw new Error('本地 CLI 运行需要任务归属项目，以便绑定仓库')
  if (task.status === 'completed') throw new Error('已完成任务不能再次发起本地运行')
  const runtime = await getLocalRuntimeRecord(input.runtimeId)
  if (runtime === null) throw new Error('本地 Runtime 不存在或无权访问')
  if (!isLocalRuntimeOnline(runtime.lastHeartbeatAt, Date.now(), localRuntimeOfflineThresholdMs())) {
    throw new Error('本地 Runtime 离线：请先启动本机 daemon')
  }
  const tool = runtime.tools.find((item) => item.tool === cliTool)
  if (tool === undefined || !tool.available) {
    throw new Error(`该 Runtime 不支持本地 CLI：${cliTool}`)
  }
  const repo = await getProjectRepository(task.projectId)
  if (repo === null) {
    throw new Error('项目尚未绑定 Git 仓库：请先在设置 → 本地 Runtime 中绑定仓库')
  }
  const { workspaceId } = await workspaceInfo()
  const runId = randomUUID()
  const branchName = safeBranchName(task.id, runId)
  const prompt = await buildLocalPrompt({
    taskId: task.id,
    workspaceId,
    cliTool,
    repoUrl: repo.repoUrl,
    baseBranch: repo.defaultBranch,
    worktreeBranch: branchName,
    extraInstructions: input.extraInstructions ?? null,
  })
  const now = new Date().toISOString()
  const startedAt = now
  const actorName = `local:${cliTool}`
  const model = `cli:${cliTool}`

  // 先推进任务状态（open/review → in_progress），失败则不入队。
  let taskStatus: string = task.status
  if (task.status !== 'in_progress') {
    const updated = await transitionTaskStatus(task.id, 'in_progress', {
      actor: { id: input.runtimeId, kind: 'agent', name: actorName },
      reason: 'local_run_started',
    })
    taskStatus = updated.status
  }

  const run: AgentRunRecord = {
    runId,
    taskId: task.id,
    projectId: task.projectId,
    workspaceId,
    role: 'coding',
    actorName,
    model,
    status: 'running',
    lifecycleState: 'queued',
    transitions: [],
    startedAt,
    endedAt: null,
    durationMs: null,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    traceId: null,
    spanId: null,
    resourceId: '',
    threadId: '',
    changedFiles: [],
    error: null,
    failureCategory: null,
    errorSummary: null,
    memoId: null,
    submissionId: null,
    reviewId: null,
    previousRunId: null,
    orphanedAt: null,
    executionMode: 'local',
    runtimeId: runtime.id,
    runtimeName: runtime.name,
    cliTool,
    cliVersion: tool.version,
    baseBranch: repo.defaultBranch,
    worktreeBranch: branchName,
    prompt,
    repoUrl: repo.repoUrl,
    localPath: repo.localPath,
    timeoutMs: DEFAULT_LOCAL_RUN_TIMEOUT_MS,
  }
  await startAgentRun(run)
  await appendAuditEvent({
    actor: {
      id: input.actor.id,
      name: input.actor.name,
      kind: input.actor.kind,
    },
    action: 'local_run.started',
    targetType: 'task',
    targetId: task.id,
    workspaceId,
    projectId: task.projectId,
    detail: `run=${run.runId}; runtime=${runtime.name}; cli=${cliTool}; branch=${branchName}`,
    metadata: { runId: run.runId, runtimeId: runtime.id, cliTool, projectId: task.projectId },
  })
  return { run, taskStatus }
}

export interface LocalRunClaimPayload {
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

async function sweepExpiredLocalRunsInternal(): Promise<void> {
  const all = await listAllAgentRunRecordsFiltered({ activeOnly: true })
  const now = Date.now()
  for (const run of all) {
    if (run.executionMode !== 'local') continue
    if (run.lifecycleState !== 'running') continue
    const expires = run.leaseExpiresAt ? Date.parse(run.leaseExpiresAt) : NaN
    if (!Number.isFinite(expires) || expires >= now) continue
    try {
      await finishAgentRun(
        run.runId,
        {
          status: 'failed',
          error: '本地 daemon 租约过期（心跳超时）',
          errorSummary: 'lease_expired',
          failureCategory: 'timeout',
        },
        { reason: 'lease_expired' },
      )
      const { workspaceId } = await workspaceInfo()
      await appendAuditEvent({
        actor: { id: run.runtimeId ?? null, name: run.runtimeName ?? 'local-daemon', kind: 'agent' },
        action: 'local_run.expired',
        targetType: 'task',
        targetId: run.taskId,
        workspaceId,
        projectId: run.projectId,
        detail: `run=${run.runId}; runtime=${run.runtimeId ?? ''}`,
      })
    } catch (cause) {
      console.warn(
        `[local-runtime] 过期运行清理失败（${run.runId.slice(0, 8)}）:`,
        cause instanceof Error ? cause.message : String(cause),
      )
    }
  }
}

/** daemon 领取一条排队中的本地运行。 */
export async function claimLocalRun(
  runtimeId: string,
  _daemonName: string,
): Promise<LocalRunClaimPayload | null> {
  return withLocalControl(async () => {
    const runtime = await getLocalRuntimeRecord(runtimeId)
    if (runtime === null) throw new Error('本地 Runtime 不存在或已失效')
    if (!isLocalRuntimeOnline(runtime.lastHeartbeatAt, Date.now(), localRuntimeOfflineThresholdMs())) {
      await touchLocalRuntimeHeartbeat(runtimeId)
    }
    await sweepExpiredLocalRunsInternal()
    const queued = (
      await listAllAgentRunRecordsFiltered({ activeOnly: true })
    )
      .filter(
        (run) =>
          run.executionMode === 'local' &&
          run.runtimeId === runtimeId &&
          run.lifecycleState === 'queued',
      )
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    const run = queued[0]
    if (run === undefined) return null
    const leaseId = randomUUID()
    const now = Date.now()
    const leaseExpiresAt = new Date(now + LOCAL_RUN_LEASE_MS).toISOString()
    await patchAgentRunFields(run.runId, {
      leaseId,
      leaseExpiresAt,
      heartbeatAt: new Date(now).toISOString(),
    })
    const started = await transitionAgentRunState(run.runId, 'running', {
      reason: 'local_dispatched',
      actor: 'system',
    })
    try {
      await emitAgentRunEvent({
        runId: started.runId,
        taskId: started.taskId,
        role: started.role,
        type: 'started',
        model: started.model,
        lifecycleState: 'running',
        message: `本地 CLI ${run.cliTool ?? ''} 已由 ${runtime.name} 领取`,
      })
    } catch {
      // ignore
    }
    const task = await getTask(started.taskId)
    return {
      runId: started.runId,
      leaseId,
      taskId: started.taskId,
      taskTitle: task?.title ?? '',
      projectId: started.projectId,
      cliTool: started.cliTool ?? '',
      prompt: started.prompt ?? '',
      repoUrl: started.repoUrl ?? '',
      baseBranch: started.baseBranch ?? 'main',
      worktreeBranch: started.worktreeBranch ?? `wp/${started.runId.slice(0, 8)}`,
      localPath: started.localPath ?? null,
      timeoutMs: started.timeoutMs ?? DEFAULT_LOCAL_RUN_TIMEOUT_MS,
    }
  })
}

export interface LocalRunEventInput {
  type: string
  delta?: string | null
  error?: string | null
  message?: string | null
  toolName?: string | null
  activityType?: string | null
  durationMs?: number | null
  exitCode?: number | null
  contentHash?: string | null
  stepIndex?: number | null
  reason?: string | null
}

const ALLOWED_LOCAL_EVENT_TYPES = new Set([
  'delta',
  'step_started',
  'step_finished',
  'tool_started',
  'tool_finished',
  'waiting_input',
  'waiting_resumed',
  'steering',
  'started',
])

const ACTIVITY_TYPES = new Set(['thought', 'action', 'response', 'elicitation', 'error'])

async function requireActiveLocalRun(
  runtimeId: string,
  runId: string,
  leaseId: string,
): Promise<AgentRunRecord> {
  const run = await getAgentRunRecord(runId)
  if (run === null || run.executionMode !== 'local') throw new Error('本地运行不存在')
  if (run.runtimeId !== runtimeId) throw new Error('无权操作该本地运行')
  if (run.leaseId !== leaseId) throw new Error('租约不匹配或运行已被重新领取')
  if (run.lifecycleState !== 'running') throw new Error(`运行不在运行中（${run.lifecycleState}）`)
  return run
}

/** 批量上报 daemon 事件（仅租约持有者可写），复用现有事件持久化与订阅。 */
export async function appendLocalRunEvents(
  runtimeId: string,
  input: { runId: string; leaseId: string; events: LocalRunEventInput[] },
): Promise<{ accepted: number; lastSeq: number }> {
  return withLocalControl(async () => {
    const run = await requireActiveLocalRun(runtimeId, input.runId, input.leaseId)
    const now = Date.now()
    await patchAgentRunFields(run.runId, {
      heartbeatAt: new Date(now).toISOString(),
      leaseExpiresAt: new Date(now + LOCAL_RUN_LEASE_MS).toISOString(),
    })
    const events = input.events.slice(0, 200)
    let accepted = 0
    let lastSeq = 0
    for (const event of events) {
      if (typeof event.type !== 'string' || !ALLOWED_LOCAL_EVENT_TYPES.has(event.type)) continue
      const payload: AgentRunEventInput = {
        runId: run.runId,
        taskId: run.taskId,
        role: run.role,
        type: event.type as AgentRunEventInput['type'],
        model: run.model,
        delta: typeof event.delta === 'string' ? event.delta.slice(0, 16_000) : null,
        error: typeof event.error === 'string' ? event.error : null,
        message: typeof event.message === 'string' ? event.message : null,
        toolName: typeof event.toolName === 'string' ? event.toolName : null,
        activityType:
          typeof event.activityType === 'string' && ACTIVITY_TYPES.has(event.activityType)
            ? (event.activityType as AgentRunEventInput['activityType'])
            : undefined,
        durationMs:
          typeof event.durationMs === 'number' && Number.isFinite(event.durationMs)
            ? Math.max(0, Math.trunc(event.durationMs))
            : null,
        exitCode:
          typeof event.exitCode === 'number' && Number.isFinite(event.exitCode)
            ? Math.trunc(event.exitCode)
            : null,
        contentHash: typeof event.contentHash === 'string' ? event.contentHash : null,
        stepIndex:
          typeof event.stepIndex === 'number' && Number.isFinite(event.stepIndex)
            ? Math.trunc(event.stepIndex)
            : null,
        reason: typeof event.reason === 'string' ? event.reason : null,
      }
      const emitted = await emitAgentRunEvent(payload)
      lastSeq = emitted.seq
      accepted += 1
    }
    return { accepted, lastSeq }
  })
}

export interface CompleteLocalRunInput {
  runId: string
  leaseId: string
  output: string
  changedFiles?: string[] | null
  branch?: string | null
  commitHash?: string | null
  pushed?: boolean | null
  cliVersion?: string | null
  worktreePath?: string | null
  durationMs?: number | null
  gitNote?: string | null
  usage?: {
    model?: string | null
    inputTokens?: number | null
    outputTokens?: number | null
    totalTokens?: number | null
    cacheReadTokens?: number | null
    cacheWriteTokens?: number | null
  } | null
}

export interface LocalRunFinalizeResult {
  run: AgentRunRecord
  taskId: string
  taskStatus: string
  memoId: string | null
  submissionId: string | null
}

/** daemon 上报运行完成：写 Memo/Submission/用量/审计，并把任务从 in_progress 推进到 review。 */
export async function completeLocalRun(
  runtimeId: string,
  input: CompleteLocalRunInput,
): Promise<LocalRunFinalizeResult> {
  return withLocalControl(async () => {
    const run = await requireActiveLocalRun(runtimeId, input.runId, input.leaseId)
    if (run.cancelRequestedAt !== null && run.cancelRequestedAt !== undefined) {
      await finishAgentRun(
        run.runId,
        { status: 'cancelled', error: '运行已取消', errorSummary: '运行已取消', failureCategory: 'cancelled' },
        { reason: 'cancelled' },
      )
      throw new Error('本地运行已取消')
    }
    const task = await getTask(run.taskId)
    if (task === null) throw new Error('任务不存在或已被删除')
    const cliTool = run.cliTool ?? 'cli'
    const runtime = await getLocalRuntimeRecord(runtimeId)
    const runtimeName = runtime?.name ?? run.runtimeName ?? 'local-runtime'
    const branch = (input.branch ?? run.worktreeBranch ?? '').trim()
    const commitHash = (input.commitHash ?? '').trim() || null
    const pushed = input.pushed === true
    const changedFiles = Array.isArray(input.changedFiles)
      ? input.changedFiles.filter((item): item is string => typeof item === 'string' && item.length > 0).slice(0, 500)
      : []
    const output = typeof input.output === 'string' ? input.output.trim() : ''
    const safeOutput = output.length > 0 ? clipText(output, 60_000) : '（本地 CLI 未返回文本输出）'
    const nowIso = new Date().toISOString()
    const durationMs =
      typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)
        ? Math.max(0, Math.trunc(input.durationMs))
        : Math.max(0, Date.parse(nowIso) - Date.parse(run.startedAt) || 0)
    const actor: Actor = {
      kind: 'agent',
      name: run.actorName,
      modelId: run.model,
    }

    const memoLines: string[] = [
      `# 本地 CLI 执行报告：${task.title}`,
      '',
      '## 执行信息',
      '',
      `- 运行：\`${run.runId}\``,
      `- 本地 Runtime：${runtimeName}`,
      `- CLI：${cliTool}${input.cliVersion ?? run.cliVersion ? ` (${input.cliVersion ?? run.cliVersion})` : ''}`,
      `- 仓库：${run.repoUrl ?? ''}`,
      `- 基线分支：${run.baseBranch ?? ''}`,
      `- 工作分支：${branch || '—'}`,
      `- Commit：${commitHash ?? '（无新提交）'}`,
      `- Push：${pushed ? '已推送' : '未推送'}`,
      `- 耗时：${durationMs} ms`,
      `- 变更文件：${changedFiles.length > 0 ? changedFiles.join(', ') : '无'}`,
    ]
    if (input.usage && (input.usage.inputTokens != null || input.usage.outputTokens != null)) {
      memoLines.push(
        `- Token：input=${input.usage.inputTokens ?? 'n/a'} output=${input.usage.outputTokens ?? 'n/a'}`,
      )
    }
    if (input.gitNote && input.gitNote.trim().length > 0) {
      memoLines.push(`- Git 备注：${clipText(input.gitNote, 1000)}`)
    }
    if (input.worktreePath) memoLines.push(`- 工作树：\`${input.worktreePath}\``)
    memoLines.push('', '## CLI 输出', '', safeOutput)
    const memoBody = memoLines.join('\n')
    const memo = await createMemo({
      taskId: task.id,
      title: `本地 CLI(${cliTool}) 执行报告：${clipTitle(task.title, 70)}`,
      body: memoBody,
      actor,
    })
    const submissionNoteParts = [
      `本地 CLI（${cliTool}${input.cliVersion ?? run.cliVersion ? ` ${input.cliVersion ?? run.cliVersion}` : ''}）执行完成`,
      `分支：${branch || '—'}`,
      `Commit：${commitHash ?? '（无新提交）'}`,
      `Push：${pushed ? '是' : '否'}`,
      changedFiles.length > 0 ? `变更文件 ${changedFiles.length} 个` : '无文件变更',
    ]
    if (input.gitNote && input.gitNote.trim().length > 0) {
      submissionNoteParts.push(`Git 备注：${clipText(input.gitNote, 500)}`)
    }
    const submission = await createSubmission({
      taskId: task.id,
      actor,
      hash: commitHash ? `commit:${commitHash}` : `branch:${branch || 'worktree'}`,
      machine: `${runtimeName} · ${cliTool}`,
      note: submissionNoteParts.join('；'),
      branch: branch.length > 0 ? branch : null,
    })

    const usage = input.usage ?? null
    const inputTokens = usage?.inputTokens ?? null
    const outputTokens = usage?.outputTokens ?? null
    const totalTokens = usage?.totalTokens ?? null
    if (usage !== null && (inputTokens !== null || outputTokens !== null || totalTokens !== null)) {
      try {
        await recordModelUsage({
          workspaceId: run.workspaceId,
          projectId: run.projectId,
          taskId: run.taskId,
          runId: run.runId,
          role: run.role,
          actorName: run.actorName,
          provider: cliTool,
          model: usage.model?.trim() || `cli:${cliTool}`,
          status: 'success',
          startedAt: run.startedAt,
          finishedAt: nowIso,
          durationMs,
          inputTokens,
          outputTokens,
          totalTokens,
          cacheReadTokens: usage.cacheReadTokens ?? null,
          cacheWriteTokens: usage.cacheWriteTokens ?? null,
          reasoningTokens: null,
          usageSource: 'unknown',
          errorSummary: null,
        })
      } catch (cause) {
        console.warn(
          `[local-runtime] 用量账本写入失败（${run.runId.slice(0, 8)}）:`,
          cause instanceof Error ? cause.message : String(cause),
        )
      }
    }

    await finishAgentRun(
      run.runId,
      {
        status: 'completed',
        endedAt: nowIso,
        durationMs,
        inputTokens,
        outputTokens,
        totalTokens,
        changedFiles,
        error: null,
        errorSummary: null,
        failureCategory: null,
        memoId: memo.id,
        submissionId: submission.id,
        commitHash,
        pushed,
        cliVersion: input.cliVersion ?? run.cliVersion ?? null,
        worktreePath: input.worktreePath ?? run.worktreePath ?? null,
      },
      { reason: 'local_completed' },
    )
    let taskStatus = task.status
    if (task.status === 'in_progress') {
      try {
        const updated = await transitionTaskStatus(task.id, 'review', {
          actor: { id: runtimeId, kind: 'agent', name: run.actorName },
          reason: 'local_run_completed',
        })
        taskStatus = updated.status
      } catch (cause) {
        console.warn(
          `[local-runtime] 本地运行完成但任务未能进入 review（${task.id}）:`,
          cause instanceof Error ? cause.message : String(cause),
        )
      }
    }
    await appendAuditEvent({
      actor: { id: runtimeId, name: `${runtimeName}/${cliTool}`, kind: 'agent' },
      action: 'local_run.completed',
      targetType: 'task',
      targetId: task.id,
      workspaceId: run.workspaceId,
      projectId: run.projectId,
      detail: `run=${run.runId}; cli=${cliTool}; branch=${branch || '—'}; commit=${commitHash ?? '—'}; pushed=${pushed}; memo=${memo.id}; submission=${submission.id}`,
      metadata: { runId: run.runId, runtimeId, cliTool, projectId: run.projectId, memoId: memo.id, submissionId: submission.id },
    })
    const finalRun = await getAgentRunRecord(run.runId)
    return {
      run: finalRun ?? run,
      taskId: task.id,
      taskStatus,
      memoId: memo.id,
      submissionId: submission.id,
    }
  })
}

function clipTitle(raw: string, limit: number): string {
  const trimmed = raw.trim()
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit)}…`
}

/** daemon 上报运行失败/取消。 */
export async function failLocalRun(
  runtimeId: string,
  input: {
    runId: string
    leaseId: string
    error?: string | null
    cancelled?: boolean | null
    failureCategory?: string | null
  },
): Promise<AgentRunRecord> {
  return withLocalControl(async () => {
    const run = await getAgentRunRecord(input.runId)
    if (run === null || run.executionMode !== 'local') throw new Error('本地运行不存在')
    if (run.runtimeId !== runtimeId) throw new Error('无权操作该本地运行')
    if (run.leaseId !== input.leaseId) throw new Error('租约不匹配或运行已被重新领取')
    if (run.lifecycleState === 'completed' || run.lifecycleState === 'failed' || run.lifecycleState === 'cancelled') {
      return run
    }
    const cancelled =
      input.cancelled === true ||
      input.failureCategory === 'cancelled' ||
      (run.cancelRequestedAt !== null && run.cancelRequestedAt !== undefined)
    const message =
      typeof input.error === 'string' && input.error.trim().length > 0
        ? input.error.trim()
        : cancelled
          ? '运行已取消'
          : '本地 CLI 运行失败'
    let failureCategory: AgentRunRecord['failureCategory']
    let errorSummary: string | null
    if (cancelled) {
      failureCategory = 'cancelled'
      errorSummary = '运行已取消'
    } else if (isAgentRunFailureCategory(input.failureCategory)) {
      failureCategory = input.failureCategory
      errorSummary = sanitizeAgentError(message)
    } else {
      const diagnostics = buildAgentFailureDiagnostics({ message }, { source: 'tool' })
      failureCategory = diagnostics.category
      errorSummary = diagnostics.errorSummary
    }
    await finishAgentRun(
      run.runId,
      {
        status: cancelled ? 'cancelled' : 'failed',
        error: message,
        errorSummary,
        failureCategory,
      },
      { reason: cancelled ? 'cancelled' : 'local_failed' },
    )
    const runtime = await getLocalRuntimeRecord(runtimeId)
    await appendAuditEvent({
      actor: {
        id: runtimeId,
        name: runtime?.name ?? run.runtimeName ?? 'local-daemon',
        kind: 'agent',
      },
      action: cancelled ? 'local_run.cancelled' : 'local_run.failed',
      targetType: 'task',
      targetId: run.taskId,
      workspaceId: run.workspaceId,
      projectId: run.projectId,
      detail: `run=${run.runId}; cli=${run.cliTool ?? ''}; error=${errorSummary ?? ''}`,
      metadata: { runId: run.runId, runtimeId, failureCategory },
    })
    return (await getAgentRunRecord(run.runId)) ?? run
  })
}

/**
 * 向运行中的本地 CLI 运行提交纠偏指令（Steering）。
 * 当前仅 pi RPC 支持运行中 steer；opencode 暂不支持。
 */
export async function steerLocalRun(
  runId: string,
  message: string,
  actor: { kind: 'human' | 'agent'; name: string },
): Promise<boolean> {
  const text = message.trim()
  if (text.length === 0) throw new Error('纠偏指令不能为空')
  if (text.length > 4000) throw new Error('纠偏指令不能超过 4000 个字符')
  return withLocalControl(async () => {
    const run = await getAgentRunRecord(runId)
    if (run === null || run.executionMode !== 'local') throw new Error('本地运行不存在')
    if (run.lifecycleState !== 'running') throw new Error('只有运行中的本地运行可以发送纠偏')
    if (run.cliTool !== 'pi') {
      throw new Error(`当前本地 CLI（${run.cliTool ?? 'unknown'}）不支持运行中纠偏（当前仅 pi 支持）`)
    }
    const entry: AgentRunSteeringMessage = {
      id: randomUUID(),
      message: text,
      createdAt: new Date().toISOString(),
      createdByKind: actor.kind,
      createdByName: actor.name,
      deliveredAt: null,
    }
    const nextMessages = [...(run.steeringMessages ?? []), entry]
    await patchAgentRunFields(run.runId, { steeringMessages: nextMessages })
    await emitAgentRunEvent({
      runId: run.runId,
      taskId: run.taskId,
      role: run.role,
      type: 'steering',
      activityType: 'action',
      model: run.model,
      message: `纠偏指令已提交：${clipText(text, 200)}`,
      reason: 'steering_submitted',
    })
    await appendAuditEvent({
      actor: { id: null, name: actor.name, kind: actor.kind },
      action: 'local_run.steered',
      targetType: 'task',
      targetId: run.taskId,
      workspaceId: run.workspaceId,
      projectId: run.projectId,
      detail: `run=${run.runId}; messageId=${entry.id}`,
      metadata: { runId: run.runId, messageId: entry.id },
    })
    return true
  })
}

export interface LocalRunCommand {
  cancelledRunIds: string[]
  steeringMessages: Array<{ runId: string; messageId: string; message: string }>
}

/**
 * daemon 高频轮询（约 1s）：拉取活动运行的取消标记与待投递纠偏指令。
 * 校验 runtimeId + leaseId；返回的纠偏指令会标记 deliveredAt（避免重复投递）。
 */
export async function pollLocalRunCommands(
  runtimeId: string,
  activeRuns: Array<{ runId: string; leaseId: string }>,
): Promise<LocalRunCommand> {
  return withLocalControl(async () => {
    const runtime = await getLocalRuntimeRecord(runtimeId)
    if (runtime === null) throw new Error('本地 Runtime 不存在或已失效')
    const cancelledRunIds: string[] = []
    const steeringMessages: Array<{ runId: string; messageId: string; message: string }> = []
    const nowIso = new Date().toISOString()
    for (const active of activeRuns.slice(0, 50)) {
      const run = await getAgentRunRecord(active.runId)
      if (
        run === null ||
        run.executionMode !== 'local' ||
        run.runtimeId !== runtimeId ||
        run.leaseId !== active.leaseId ||
        run.lifecycleState !== 'running'
      ) {
        continue
      }
      if (run.cancelRequestedAt !== null && run.cancelRequestedAt !== undefined) {
        cancelledRunIds.push(run.runId)
      }
      const pending = (run.steeringMessages ?? []).filter((item) => item.deliveredAt === null)
      if (pending.length > 0) {
        let changed = false
        const nextMessages = (run.steeringMessages ?? []).map((item) => {
          if (item.deliveredAt !== null) return item
          changed = true
          return { ...item, deliveredAt: nowIso }
        })
        if (changed) {
          await patchAgentRunFields(run.runId, {
            steeringMessages: nextMessages,
            heartbeatAt: nowIso,
            leaseExpiresAt: new Date(Date.now() + LOCAL_RUN_LEASE_MS).toISOString(),
          })
        }
        for (const item of pending.slice(0, 10)) {
          steeringMessages.push({ runId: run.runId, messageId: item.id, message: item.message })
          await emitAgentRunEvent({
            runId: run.runId,
            taskId: run.taskId,
            role: run.role,
            type: 'steering',
            activityType: 'response',
            model: run.model,
            message: `CLI 已接收纠偏指令：${clipText(item.message, 160)}`,
            reason: 'steering_delivered',
          })
        }
      }
    }
    return { cancelledRunIds, steeringMessages }
  })
}

/** daemon 心跳：刷新 runtime 心跳、续租活动运行，并返回需要取消的 runId 列表。 */
export async function heartbeatLocalRuntime(
  runtimeId: string,
  activeRuns: Array<{ runId: string; leaseId: string }>,
): Promise<{ ok: boolean; cancelledRunIds: string[] }> {
  return withLocalControl(async () => {
    const runtime = await getLocalRuntimeRecord(runtimeId)
    if (runtime === null) throw new Error('本地 Runtime 不存在或已失效')
    await touchLocalRuntimeHeartbeat(runtimeId)
    const now = Date.now()
    const nowIso = new Date(now).toISOString()
    const leaseExpiresAt = new Date(now + LOCAL_RUN_LEASE_MS).toISOString()
    for (const active of activeRuns.slice(0, 50)) {
      const run = await getAgentRunRecord(active.runId)
      if (
        run !== null &&
        run.executionMode === 'local' &&
        run.runtimeId === runtimeId &&
        run.leaseId === active.leaseId &&
        run.lifecycleState === 'running'
      ) {
        await patchAgentRunFields(run.runId, { heartbeatAt: nowIso, leaseExpiresAt })
      }
    }
    await sweepExpiredLocalRunsInternal()
    const active = await listAllAgentRunRecordsFiltered({ activeOnly: true })
    const cancelledRunIds = active
      .filter(
        (run) =>
          run.executionMode === 'local' &&
          run.runtimeId === runtimeId &&
          run.lifecycleState === 'running' &&
          run.cancelRequestedAt !== null &&
          run.cancelRequestedAt !== undefined,
      )
      .map((run) => run.runId)
    return { ok: true, cancelledRunIds }
  })
}

/** 取消本地运行：排队中直接取消；运行中标记 cancelRequestedAt 由 daemon 心跳感知并终止。 */
export async function cancelLocalRun(runId: string): Promise<boolean> {
  return withLocalControl(async () => {
    const run = await getAgentRunRecord(runId)
    if (run === null || run.executionMode !== 'local') return false
    if (run.lifecycleState === 'queued') {
      await finishAgentRun(
        runId,
        { status: 'cancelled', error: '用户取消', errorSummary: '用户取消', failureCategory: 'cancelled' },
        { reason: 'cancelled' },
      )
      return true
    }
    if (
      run.lifecycleState === 'running' ||
      run.lifecycleState === 'waiting_approval' ||
      run.lifecycleState === 'waiting_input'
    ) {
      await patchAgentRunFields(runId, { cancelRequestedAt: new Date().toISOString() })
      return true
    }
    return false
  })
}

/** 本地 Runtime 列表（含在线状态与活动运行数）。 */
export async function listLocalRuntimesView(): Promise<LocalRuntimeView[]> {
  const records = await listLocalRuntimeRecords()
  const active = await listAllAgentRunRecordsFiltered({ activeOnly: true })
  const countByRuntime = new Map<string, number>()
  for (const run of active) {
    if (run.executionMode !== 'local' || !run.runtimeId) continue
    countByRuntime.set(run.runtimeId, (countByRuntime.get(run.runtimeId) ?? 0) + 1)
  }
  return records.map((record) =>
    toLocalRuntimeView(record, {
      online: isLocalRuntimeOnline(record.lastHeartbeatAt, Date.now(), localRuntimeOfflineThresholdMs()),
      activeRunCount: countByRuntime.get(record.id) ?? 0,
    }),
  )
}

/** 启动时不需要清理本地运行（由租约/心跳机制处理）。 */
export function isLocalRunRecord(record: Pick<AgentRunRecord, 'executionMode'>): boolean {
  return record.executionMode === 'local'
}
