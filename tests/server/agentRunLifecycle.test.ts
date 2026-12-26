/**
 * Agent 运行生命周期 / 可观测性测试：
 * - 状态机迁移白名单与终态不可逆；
 * - 失败分类与错误脱敏（含 URL 凭证 / Bearer / sk- / api_key=）；
 * - 运行记录迁移历史、旧记录兼容、保留策略、查询筛选、重试关系；
 * - 重启孤儿运行标记（幂等、不伪造成功、保留 trace/token）；
 * - 事件 seq / 持久化（delta 不落盘）/ 重放 / 裁剪 resync；
 * - Trace 上限截断纯函数与运行记录元信息。
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AGENT_LIFECYCLE_STATES,
  assertValidAgentLifecycleTransition,
  createAgentRunTransition,
  isTerminalAgentLifecycleState,
  isValidAgentLifecycleTransition,
  legacyStatusFromLifecycleState,
  lifecycleStateFromLegacyStatus,
} from '../../server/agent/lifecycle'
import {
  buildAgentFailureDiagnostics,
  classifyAgentRunFailure,
  isAgentRunFailureCategory,
  sanitizeAgentError,
} from '../../server/agent/failure'
import {
  applyAgentRunRetention,
  assertAgentRunRetryable,
  finishAgentRun,
  getAgentRunRecord,
  getAgentRunRetriedBy,
  isAgentRunRetryable,
  listAgentRunRecordsFiltered,
  listAllAgentRunRecordsFiltered,
  normalizeAgentRunRecord,
  startAgentRun,
  sweepOrphanAgentRuns,
  transitionAgentRunState,
  type AgentRunRecord,
} from '../../server/agent/runs'
import {
  emitAgentRunEvent,
  resetAgentRunEventSeqForTests,
} from '../../server/agent/events'
import {
  AGENT_RUN_EVENT_FILE,
  appendDurableAgentRunEvent,
  listDurableRunEvents,
  normalizeAgentRunEventStore,
} from '../../server/agent/eventStore'
import {
  getAgentRunTrace,
  getAgentRunTraceSpanLimit,
  sliceTraceSpans,
} from '../../server/agent/runtime'
import {
  getDataDir,
  initWorkspaceData,
  runWithWorkspace,
  setDefaultWorkspaceRuntime,
  writeTextAtomic,
  type WorkspaceRuntime,
} from '../../server/storage'

let testHome: string
let runtime: WorkspaceRuntime

function makeRun(overrides: Partial<AgentRunRecord> = {}): AgentRunRecord {
  return {
    runId: 'run-1',
    taskId: 'task-1',
    projectId: 'project-1',
    workspaceId: 'ws-test',
    role: 'plan',
    actorName: 'plan-agent',
    model: 'opencode-go/deepseek-v4.1-flash',
    status: 'running',
    lifecycleState: 'running',
    transitions: [],
    startedAt: '2026-12-26T10:00:00.000Z',
    endedAt: null,
    durationMs: null,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    traceId: null,
    spanId: null,
    resourceId: 'workspace:ws-test',
    threadId: 'thread-1',
    changedFiles: [],
    error: null,
    failureCategory: null,
    errorSummary: null,
    memoId: null,
    submissionId: null,
    reviewId: null,
    previousRunId: null,
    orphanedAt: null,
    ...overrides,
  }
}

function runsPath(): string {
  return join(getDataDir(), 'agent-runs.json')
}

beforeEach(async () => {
  resetAgentRunEventSeqForTests()
  testHome = mkdtempSync(join(tmpdir(), 'wp-agent-lifecycle-test-'))
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: 'ws-test',
    name: 'Lifecycle Test',
  })
  setDefaultWorkspaceRuntime(runtime)
})

afterEach(() => {
  delete process.env.WORKING_PLANE_AGENT_RUN_EVENT_MAX_RECORDS
  delete process.env.WORKING_PLANE_AGENT_RUN_EVENT_RETENTION_DAYS
  delete process.env.WORKING_PLANE_AGENT_RUN_MAX_RECORDS
  delete process.env.WORKING_PLANE_AGENT_RUN_RETENTION_DAYS
  rmSync(testHome, { recursive: true, force: true })
})

describe('lifecycle state machine', () => {
  it('allows configured transitions and rejects invalid ones', () => {
    expect(isValidAgentLifecycleTransition('queued', 'running')).toBe(true)
    expect(isValidAgentLifecycleTransition('running', 'waiting_approval')).toBe(true)
    expect(isValidAgentLifecycleTransition('waiting_approval', 'running')).toBe(true)
    expect(isValidAgentLifecycleTransition('waiting_input', 'failed')).toBe(true)
    expect(isValidAgentLifecycleTransition('running', 'completed')).toBe(true)
    expect(isValidAgentLifecycleTransition('running', 'failed')).toBe(true)
    expect(isValidAgentLifecycleTransition('running', 'cancelled')).toBe(true)
    // 非法：跳过 queued 到 waiting / 终态回退 / 终态互转
    expect(isValidAgentLifecycleTransition('queued', 'completed')).toBe(false)
    expect(isValidAgentLifecycleTransition('queued', 'waiting_input')).toBe(false)
    expect(isValidAgentLifecycleTransition('waiting_approval', 'completed')).toBe(false)
    expect(isValidAgentLifecycleTransition('completed', 'running')).toBe(false)
    expect(isValidAgentLifecycleTransition('failed', 'cancelled')).toBe(false)
    expect(() => assertValidAgentLifecycleTransition('completed', 'failed')).toThrow(
      /非法的 Agent 生命周期迁移/,
    )
  })

  it('marks exactly completed / failed / cancelled as terminal', () => {
    const terminal = AGENT_LIFECYCLE_STATES.filter((state) => isTerminalAgentLifecycleState(state))
    expect(terminal).toEqual(['completed', 'failed', 'cancelled'])
  })

  it('maps legacy statuses both ways', () => {
    expect(lifecycleStateFromLegacyStatus('running')).toBe('running')
    expect(lifecycleStateFromLegacyStatus('wat')).toBe('running')
    expect(legacyStatusFromLifecycleState('queued')).toBe('running')
    expect(legacyStatusFromLifecycleState('waiting_input')).toBe('running')
    expect(legacyStatusFromLifecycleState('failed')).toBe('failed')
  })
})

describe('failure classification and redaction', () => {
  it('classifies failure categories', () => {
    expect(classifyAgentRunFailure({ message: 'Agent 运行已取消', aborted: true })).toBe('cancelled')
    expect(classifyAgentRunFailure({ message: '工具 write_file 需要人工审批（piGate）' })).toBe(
      'approval_denied',
    )
    expect(classifyAgentRunFailure({ message: 'request timed out after 30s' })).toBe('timeout')
    expect(classifyAgentRunFailure({ message: 'plan Agent 未返回任何内容' })).toBe('empty_response')
    expect(
      classifyAgentRunFailure({
        message: 'Upstream LLM API error from opencode-go: HTTP 400 invalid model',
      }),
    ).toBe('model_error')
    expect(classifyAgentRunFailure({ message: '工具 run_command 执行失败' })).toBe('tool_error')
    expect(classifyAgentRunFailure({ message: '缺少任务或项目' })).toBe('validation_error')
    expect(classifyAgentRunFailure({ message: '' })).toBe('unknown')
    expect(classifyAgentRunFailure({ message: 'unexpected explosion' })).toBe('internal_error')
    expect(isAgentRunFailureCategory('model_error')).toBe(true)
    expect(isAgentRunFailureCategory('nope')).toBe(false)
  })

  it('redacts secrets and URL credentials in error summaries', () => {
    const raw =
      'fetch https://user:pass@example.com/v1 failed: Authorization Bearer sk-abcdef123456 api_key=verysecret'
    const safe = sanitizeAgentError(raw)
    expect(safe).not.toContain('user:pass')
    expect(safe).not.toContain('sk-abcdef123456')
    expect(safe).not.toContain('verysecret')
    expect(safe).toContain('https://[redacted]@example.com/v1')
    expect(sanitizeAgentError('x'.repeat(500), 50)?.length).toBeLessThanOrEqual(50)
    expect(sanitizeAgentError('   ')).toBeNull()

    const diagnostics = buildAgentFailureDiagnostics(new Error('HTTP 502 bad gateway Bearer sk-secret999999'))
    expect(diagnostics.category).toBe('model_error')
    expect(diagnostics.errorSummary).not.toContain('sk-secret999999')
    expect(buildAgentFailureDiagnostics('cancelled', { aborted: true }).category).toBe('cancelled')
  })
})

describe('run records lifecycle & storage', () => {
  it('starts with an initial transition and appends transitions with validation', async () => {
    await startAgentRun(makeRun({ runId: 'run-a', lifecycleState: 'queued', status: 'running' }))
    let record = await getAgentRunRecord('run-a')
    expect(record?.transitions).toHaveLength(1)
    expect(record?.transitions[0]).toMatchObject({
      from: null,
      to: 'queued',
      reason: 'created',
    })

    record = await transitionAgentRunState('run-a', 'running', { reason: 'started' })
    expect(record.lifecycleState).toBe('running')
    expect(record.status).toBe('running')
    expect(record.transitions.map((item) => `${item.from}->${item.to}`)).toEqual([
      'null->queued',
      'queued->running',
    ])

    record = await transitionAgentRunState('run-a', 'waiting_approval', {
      reason: 'tool_approval_requested',
    })
    expect(record.lifecycleState).toBe('waiting_approval')
    expect(record.status).toBe('running')

    record = await transitionAgentRunState('run-a', 'waiting_approval', {
      reason: 'noop_duplicate',
    })
    expect(record.transitions).toHaveLength(3)

    record = await transitionAgentRunState('run-a', 'running', { reason: 'approval_resolved' })
    record = await finishAgentRun(
      'run-a',
      {
        status: 'completed',
        endedAt: '2026-12-26T10:00:10.000Z',
        durationMs: 10_000,
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
      },
      { reason: 'completed' },
    )
    expect(record?.lifecycleState).toBe('completed')
    expect(record?.endedAt).toBe('2026-12-26T10:00:10.000Z')
    expect(record?.durationMs).toBe(10_000)
    expect(record?.transitions.at(-1)?.reason).toBe('completed')

    await expect(
      transitionAgentRunState('run-a', 'running', { reason: 'illegal' }),
    ).rejects.toThrow(/非法的 Agent 生命周期迁移/)
    await expect(
      finishAgentRun('run-a', { status: 'failed' }, { reason: 'failed' }),
    ).rejects.toThrow(/非法的 Agent 生命周期迁移/)
  })

  it('finishes failed run with failure category and sanitized summary', async () => {
    await startAgentRun(makeRun({ runId: 'run-fail' }))
    const record = await finishAgentRun(
      'run-fail',
      {
        status: 'failed',
        error: 'HTTP 401 Bearer sk-secret123456',
        errorSummary: 'HTTP 401 Bearer sk-secret123456',
        failureCategory: 'model_error',
      },
      { reason: 'model_error' },
    )
    expect(record?.lifecycleState).toBe('failed')
    expect(record?.failureCategory).toBe('model_error')
    expect(record?.errorSummary).not.toContain('sk-secret123456')
    expect(record?.error).not.toContain('sk-secret123456')
    expect(record?.transitions.at(-1)?.reason).toBe('model_error')
  })

  it('normalizes legacy run records without new fields', () => {
    const normalized = normalizeAgentRunRecord({
      runId: 'legacy-1',
      taskId: 'task-1',
      workspaceId: 'ws-test',
      role: 'coding',
      actorName: 'coding-agent',
      model: 'm',
      status: 'completed',
      startedAt: '2026-12-25T10:00:00.000Z',
      endedAt: '2026-12-25T10:00:05.000Z',
      durationMs: 5000,
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      traceId: null,
      spanId: null,
      resourceId: 'r',
      threadId: 't',
      changedFiles: [],
      error: null,
      memoId: null,
      submissionId: null,
      reviewId: null,
    })
    expect(normalized).not.toBeNull()
    expect(normalized?.lifecycleState).toBe('completed')
    expect(normalized?.projectId).toBeNull()
    expect(normalized?.failureCategory).toBeNull()
    expect(normalized?.previousRunId).toBeNull()
    expect(normalized?.orphanedAt).toBeNull()
    expect(normalized?.transitions[0]).toMatchObject({ from: null, to: 'completed', reason: 'legacy_record' })
    expect(normalizeAgentRunRecord({ broken: true })).toBeNull()
  })

  it('applies retention without dropping active runs', () => {
    const now = Date.parse('2026-12-26T12:00:00.000Z')
    const runs = [
      makeRun({ runId: 'old-done', lifecycleState: 'completed', status: 'completed', endedAt: '2026-01-01T00:00:00.000Z' }),
      makeRun({ runId: 'new-done', lifecycleState: 'completed', status: 'completed', endedAt: '2026-12-25T00:00:00.000Z' }),
      makeRun({ runId: 'running', lifecycleState: 'running', status: 'running' }),
      makeRun({ runId: 'waiting', lifecycleState: 'waiting_input', status: 'running' }),
    ]
    const kept = applyAgentRunRetention(runs, now, { maxRecords: 2, retentionDays: 30 })
    // old-done 过期被删；剩 3 条 > 2，裁剪最旧终态 new-done，保留 active
    expect(kept.map((run) => run.runId).sort()).toEqual(['running', 'waiting'])
  })

  it('filters and paginates runs by project / task / lifecycle / failure / active / time', async () => {
    await writeTextAtomic(
      runsPath(),
      JSON.stringify({
        runs: [
          makeRun({ runId: 'r1', projectId: 'p1', taskId: 't1', lifecycleState: 'completed', status: 'completed', startedAt: '2026-12-20T00:00:00Z' }),
          makeRun({ runId: 'r2', projectId: 'p1', taskId: 't2', lifecycleState: 'failed', status: 'failed', failureCategory: 'model_error', startedAt: '2026-12-24T00:00:00Z' }),
          makeRun({ runId: 'r3', projectId: 'p1', taskId: 't1', lifecycleState: 'running', status: 'running', startedAt: '2026-12-25T00:00:00Z' }),
          makeRun({ runId: 'r4', projectId: 'p2', taskId: 't9', lifecycleState: 'waiting_approval', status: 'running', startedAt: '2026-12-26T00:00:00Z' }),
        ],
      }),
    )
    const all = await listAgentRunRecordsFiltered({ projectId: 'p1', limit: 10, offset: 0 })
    expect(all.total).toBe(3)
    expect(all.records.map((run) => run.runId)).toEqual(['r3', 'r2', 'r1'])
    const page = await listAgentRunRecordsFiltered({ projectId: 'p1', limit: 1, offset: 1 })
    expect(page.total).toBe(3)
    expect(page.records.map((run) => run.runId)).toEqual(['r2'])

    expect((await listAllAgentRunRecordsFiltered({ lifecycleState: 'waiting_approval' })).map((r) => r.runId)).toEqual(['r4'])
    expect((await listAllAgentRunRecordsFiltered({ status: 'running' })).map((r) => r.runId)).toEqual(['r4', 'r3'])
    expect((await listAllAgentRunRecordsFiltered({ failureCategory: 'model_error' })).map((r) => r.runId)).toEqual(['r2'])
    expect((await listAllAgentRunRecordsFiltered({ activeOnly: true })).map((r) => r.runId)).toEqual(['r4', 'r3'])
    expect((await listAllAgentRunRecordsFiltered({ from: '2026-12-24T00:00:00Z', to: '2026-12-25T00:00:00Z' })).map((r) => r.runId)).toEqual(['r3', 'r2'])
    expect((await listAllAgentRunRecordsFiltered({ taskId: 't1' })).map((r) => r.runId)).toEqual(['r3', 'r1'])
    await expect(
      listAgentRunRecordsFiltered({ from: '2026-12-26T00:00:00Z', to: '2026-12-25T00:00:00Z' }),
    ).rejects.toThrow(/时间范围不合法/)
  })

  it('tracks retry links and retryable rules', async () => {
    await startAgentRun(makeRun({ runId: 'orig', lifecycleState: 'failed', status: 'failed', endedAt: '2026-12-26T10:00:01.000Z' }))
    await startAgentRun(makeRun({ runId: 'retry-1', previousRunId: 'orig', startedAt: '2026-12-26T10:05:00.000Z' }))
    await startAgentRun(makeRun({ runId: 'retry-2', previousRunId: 'orig', lifecycleState: 'failed', status: 'failed', startedAt: '2026-12-26T10:06:00.000Z' }))
    expect(await getAgentRunRetriedBy('orig')).toEqual(['retry-1', 'retry-2'])
    const failed = await getAgentRunRecord('orig')
    const running = await getAgentRunRecord('retry-1')
    expect(failed !== null && isAgentRunRetryable(failed)).toBe(true)
    expect(running !== null && isAgentRunRetryable(running)).toBe(false)
    expect(() => assertAgentRunRetryable(running as AgentRunRecord)).toThrow(/只有已结束的运行可以重试/)
    expect(() => assertAgentRunRetryable(failed as AgentRunRecord)).not.toThrow()
  })

  it('sweeps orphan non-terminal runs on startup idempotently without faking success', async () => {
    await writeTextAtomic(
      runsPath(),
      JSON.stringify({
        runs: [
          makeRun({ runId: 'queued-1', lifecycleState: 'queued', status: 'running', transitions: [createAgentRunTransition(null, 'queued', '2026-12-26T09:00:00Z', 'created')] }),
          makeRun({ runId: 'running-1', lifecycleState: 'running', status: 'running', traceId: 'trace-1', inputTokens: 42, totalTokens: 42 }),
          makeRun({ runId: 'waiting-1', lifecycleState: 'waiting_approval', status: 'running' }),
          makeRun({ runId: 'done-1', lifecycleState: 'completed', status: 'completed', endedAt: '2026-12-26T09:10:00Z' }),
          makeRun({ runId: 'cancelled-1', lifecycleState: 'cancelled', status: 'cancelled', endedAt: '2026-12-26T09:11:00Z' }),
        ],
      }),
    )
    const now = new Date('2026-12-26T12:00:00.000Z')
    const first = await sweepOrphanAgentRuns({ now })
    expect(first.marked.map((run) => run.runId).sort()).toEqual(['queued-1', 'running-1', 'waiting-1'])
    for (const marked of first.marked) {
      expect(marked.lifecycleState).toBe('failed')
      expect(marked.status).toBe('failed')
      expect(marked.failureCategory).toBe('server_restart')
      expect(marked.orphanedAt).toBe(now.toISOString())
      expect(marked.errorSummary).toContain('服务重启')
      expect(marked.transitions.at(-1)).toMatchObject({
        to: 'failed',
        reason: 'server_restart',
      })
    }
    const preserved = await getAgentRunRecord('running-1')
    expect(preserved?.traceId).toBe('trace-1')
    expect(preserved?.inputTokens).toBe(42)
    expect(preserved?.outputTokens).toBeNull()
    expect(preserved?.memoId).toBeNull()
    expect((await getAgentRunRecord('done-1'))?.lifecycleState).toBe('completed')

    const second = await sweepOrphanAgentRuns({ now })
    expect(second.marked).toEqual([])
  })

  it('isolates run storage per workspace', async () => {
    await startAgentRun(makeRun({ runId: 'ws-a-run' }))
    const other = await initWorkspaceData(join(testHome, 'other-ws'), {
      workspaceId: 'ws-other',
      name: 'Other',
    })
    const otherRuns = await runWithWorkspace(other, () => listAllAgentRunRecordsFiltered({}))
    expect(otherRuns).toEqual([])
    expect((await getAgentRunRecord('ws-a-run'))?.runId).toBe('ws-a-run')
  })
})

describe('run events seq, persistence and replay', () => {
  it('assigns monotonic seq, persists durable events only and skips delta', async () => {
    const started = await emitAgentRunEvent({
      runId: 'evt-run-1',
      taskId: 'task-1',
      role: 'plan',
      type: 'started',
      model: 'm',
    })
    const delta = await emitAgentRunEvent({
      runId: 'evt-run-1',
      taskId: 'task-1',
      role: 'plan',
      type: 'delta',
      model: 'm',
      delta: 'hello',
    })
    const step = await emitAgentRunEvent({
      runId: 'evt-run-1',
      taskId: 'task-1',
      role: 'plan',
      type: 'step_finished',
      model: 'm',
      stepIndex: 1,
      durationMs: 120,
      inputTokens: 10,
      outputTokens: 5,
    })
    expect([started.seq, delta.seq, step.seq]).toEqual([1, 2, 3])
    expect(started.durable).toBe(true)
    expect(delta.durable).toBe(false)
    expect(step.stepIndex).toBe(1)

    const replay = await listDurableRunEvents('evt-run-1', 0)
    expect(replay.events.map((event) => event.seq)).toEqual([1, 3])
    expect(replay.events.map((event) => event.type)).toEqual(['started', 'step_finished'])
    expect(replay.resyncRequired).toBe(false)
    expect(replay.lastSeq).toBe(3)
    const raw = readFileSync(join(getDataDir(), AGENT_RUN_EVENT_FILE), 'utf8')
    expect(raw).not.toContain('hello')

    const afterOne = await listDurableRunEvents('evt-run-1', 1)
    expect(afterOne.events.map((event) => event.seq)).toEqual([3])
    const afterThree = await listDurableRunEvents('evt-run-1', 3)
    expect(afterThree.events).toEqual([])
    expect(afterThree.lastSeq).toBe(3)
  })

  it('prunes old durable events by max records and reports resync for missing window', async () => {
    process.env.WORKING_PLANE_AGENT_RUN_EVENT_MAX_RECORDS = '2'
    for (const reason of ['one', 'two', 'three']) {
      await emitAgentRunEvent({
        runId: 'evt-prune',
        taskId: 'task-1',
        role: 'plan',
        type: 'state_changed',
        model: 'm',
        lifecycleState: 'running',
        reason,
      })
    }
    const fromZero = await listDurableRunEvents('evt-prune', 0)
    expect(fromZero.resyncRequired).toBe(true)
    expect(fromZero.prunedBefore).toBe(1)
    expect(fromZero.events.map((event) => event.seq)).toEqual([2, 3])
    const fromOne = await listDurableRunEvents('evt-prune', 1)
    expect(fromOne.resyncRequired).toBe(false)
    expect(fromOne.events.map((event) => event.seq)).toEqual([2, 3])
  })

  it('prunes events older than retention days and records prunedBefore', async () => {
    process.env.WORKING_PLANE_AGENT_RUN_EVENT_RETENTION_DAYS = '1'
    const oldAt = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString()
    await writeTextAtomic(
      join(getDataDir(), AGENT_RUN_EVENT_FILE),
      JSON.stringify({
        version: 1,
        events: [
          {
            seq: 1,
            runId: 'old-run',
            taskId: 'task-1',
            workspaceId: 'ws-test',
            type: 'started',
            role: 'plan',
            model: 'm',
            at: oldAt,
            delta: null,
            error: null,
            inputTokens: null,
            outputTokens: null,
            durationMs: null,
            stepIndex: null,
            toolName: null,
            lifecycleState: 'running',
            reason: 'started',
            resyncRequired: false,
            durable: true,
          },
        ],
        prunedBefore: {},
      }),
    )
    await appendDurableAgentRunEvent({
      seq: 1,
      runId: 'new-run',
      taskId: 'task-1',
      workspaceId: 'ws-test',
      type: 'started',
      role: 'plan',
      model: 'm',
      at: new Date().toISOString(),
      delta: null,
      error: null,
      inputTokens: null,
      outputTokens: null,
      durationMs: null,
      stepIndex: null,
      toolName: null,
      lifecycleState: 'running',
      reason: 'started',
      resyncRequired: false,
      durable: true,
    })
    const oldReplay = await listDurableRunEvents('old-run', 0)
    expect(oldReplay.events).toEqual([])
    expect(oldReplay.resyncRequired).toBe(true)
    expect(oldReplay.prunedBefore).toBe(1)
    expect((await listDurableRunEvents('new-run', 0)).events).toHaveLength(1)
    expect(normalizeAgentRunEventStore({ broken: true })).toEqual({
      version: 1,
      events: [],
      prunedBefore: {},
    })
  })
})

describe('trace helpers', () => {
  it('enforces trace span limit and truncation metadata', async () => {
    process.env.WORKING_PLANE_AGENT_TRACE_MAX_SPANS = '2'
    expect(getAgentRunTraceSpanLimit(null)).toBe(2)
    expect(getAgentRunTraceSpanLimit(1)).toBe(1)
    expect(getAgentRunTraceSpanLimit(9999)).toBe(1000)
    delete process.env.WORKING_PLANE_AGENT_TRACE_MAX_SPANS
    expect(getAgentRunTraceSpanLimit(null)).toBe(200)

    const sliced = sliceTraceSpans([1, 2, 3, 4, 5], 2)
    expect(sliced).toEqual({ spans: [1, 2], totalSpans: 5, truncated: true })
    expect(sliceTraceSpans([1], 10)).toEqual({ spans: [1], totalSpans: 1, truncated: false })

    await startAgentRun(makeRun({ runId: 'no-trace', lifecycleState: 'completed', status: 'completed' }))
    const trace = await getAgentRunTrace('no-trace', { limit: 5 })
    expect(trace).toEqual({
      runId: 'no-trace',
      traceId: null,
      spans: [],
      totalSpans: 0,
      truncated: false,
      limit: 5,
    })
    expect(await getAgentRunTrace('missing-run')).toBeNull()
  })
})
