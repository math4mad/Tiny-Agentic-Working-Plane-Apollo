import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-p1c-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import { createExpert, type ExpertActor } from '../../server/experts'
import { createAgentToken } from '../../server/agents'
import { recordModelUsage } from '../../server/usage'
import {
  emitAgentRunEvent,
  resetAgentRunEventSeqForTests,
} from '../../server/agent/events'
import { listDurableRunEvents, normalizeAgentRunEventStore } from '../../server/agent/eventStore'
import {
  getAgentRunRecord,
  normalizeAgentRunRecord,
  startAgentRun,
  type AgentRunRecord,
} from '../../server/agent/runs'
import { requestAgentInput, submitAgentInput } from '../../server/agent/sessionInput'
import { assertAgentRunBudgetAvailable } from '../../server/agent/budget'
import { runAgent } from '../../server/agent/runtime'
import { listInboxNotifications } from '../../server/inbox'
import { listAuditEvents } from '../../server/audit'
import { createAutomation, triggerTaskEventAutomations } from '../../server/automations'
import {
  createMcpConnector,
  createMcpConnectorTools,
  getMcpConnector,
  updateMcpConnector,
} from '../../server/mcpConnectors'

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-p1c-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'P1c Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const { writeFileSync } = await import('node:fs')
  const user = (id: string, username: string, name: string) => ({
    id,
    username,
    name,
    passwordSalt: 'x',
    passwordHash: 'x',
    role: 'member',
    disabledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({
      users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob'), user('u3', 'carol', 'Carol')],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'P1c Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2', 'u3'],
          admins: ['u3'],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectId = (await createProject({ name: 'Project A' })).id
  resetAgentRunEventSeqForTests()
  delete process.env.TEST_MCP_TOKEN
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

function ownerActor(): ExpertActor {
  return {
    userId: 'u1',
    role: 'owner',
    auditActor: { id: 'u1', name: 'Alice', kind: 'human' },
  }
}

function runningRun(): AgentRunRecord {
  const record = normalizeAgentRunRecord({
    runId: 'run-input',
    taskId: 'task-1',
    workspaceId,
    role: 'coding',
    actorName: 'Agent',
    model: 'fake-model',
    status: 'running',
    lifecycleState: 'running',
    startedAt: '2026-12-29T00:00:00.000Z',
  })
  if (record === null) throw new Error('bad fixture')
  return record
}

describe('Agent activity stream events & Needs Input', () => {
  it('emits activityType/message, persists and replays by afterSeq, and derives old records', async () => {
    await emitAgentRunEvent({
      runId: 'run-1',
      taskId: 'task-1',
      role: 'coding',
      type: 'tool_started',
      model: 'fake',
      toolName: 'read_file',
    })
    const waiting = await emitAgentRunEvent({
      runId: 'run-1',
      taskId: 'task-1',
      role: 'coding',
      type: 'waiting_input',
      activityType: 'elicitation',
      message: '需要确认目标文件',
      lifecycleState: 'waiting_input',
      reason: 'needs_input',
      model: 'fake',
    })
    expect(waiting.seq).toBe(2)
    expect(waiting.activityType).toBe('elicitation')
    expect(waiting.message).toBe('需要确认目标文件')

    const replayAll = await listDurableRunEvents('run-1', 0)
    expect(replayAll.events.map((event) => event.activityType)).toEqual(['action', 'elicitation'])
    expect(replayAll.events[1]?.message).toBe('需要确认目标文件')
    const replayAfter = await listDurableRunEvents('run-1', 1)
    expect(replayAfter.events.map((event) => event.seq)).toEqual([2])
    expect(replayAfter.events[0]).toMatchObject({
      activityType: 'elicitation',
      message: '需要确认目标文件',
    })

    const store = normalizeAgentRunEventStore({
      version: 1,
      events: [
        {
          seq: 1,
          runId: 'old',
          taskId: 'task-1',
          workspaceId,
          type: 'tool_finished',
          role: 'coding',
          model: 'fake',
          at: '2026-12-29T00:00:00.000Z',
          delta: null,
          error: null,
          inputTokens: null,
          outputTokens: null,
          durationMs: null,
          stepIndex: null,
          toolName: 'run_command',
          lifecycleState: null,
          reason: null,
          resyncRequired: false,
          durable: true,
        },
      ],
      prunedBefore: {},
    })
    expect(store.events[0]?.activityType).toBe('action')
    expect(store.events[0]?.message).toBeNull()
  })

  it('requests input (waiting_input elicitation) and resumes via submitAgentInput', async () => {
    const record = runningRun()
    await startAgentRun(record)
    // 非等待状态不能提交输入。
    await expect(
      submitAgentInput('run-input', 'hello', {
        runner: (async () => {
          throw new Error('should not run')
        }) as never,
      }),
    ).rejects.toThrow('不在等待输入状态')

    const waiting = await requestAgentInput(record.runId, '请确认是否继续')
    expect(waiting.lifecycleState).toBe('waiting_input')
    const events = (await listDurableRunEvents(record.runId, 0)).events
    const waitingEvent = events.find((event) => event.type === 'waiting_input')
    expect(waitingEvent).toMatchObject({
      activityType: 'elicitation',
      message: '请确认是否继续',
    })
    expect((await getAgentRunRecord(record.runId))?.lifecycleState).toBe('waiting_input')

    const calls: Array<Record<string, unknown>> = []
    const fakeRunner = (async (input: Record<string, unknown>) => {
      calls.push(input)
      return {
        runId: 'run-resume',
        taskId: 'task-1',
        role: 'coding',
        model: 'fake',
        text: 'resumed',
        durationMs: 1,
        inputTokens: 1,
        outputTokens: 1,
        memo: null,
        submission: null,
        review: null,
        changedFiles: [],
        previousRunId: 'run-input',
        context: {
          taskId: 'task-1',
          workspaceId,
          memoCount: 0,
          submissionCount: 0,
          reviewCount: 0,
          contextMapEntries: 0,
          researchCount: 0,
          researchIncluded: 0,
          relatedCount: 0,
          relatedIncluded: 0,
          truncated: false,
          promptChars: 0,
        },
      }
    }) as never
    const result = await submitAgentInput(record.runId, '继续执行', {
      runner: fakeRunner,
      expertId: null,
    })
    expect(result.runId).toBe('run-resume')
    expect(String(calls[0]?.extraInstructions)).toContain('[Needs Input 回复]')
    expect(String(calls[0]?.extraInstructions)).toContain('继续执行')
    expect(calls[0]?.previousRunId).toBe('run-input')
    const old = await getAgentRunRecord(record.runId)
    expect(old?.lifecycleState).toBe('cancelled')
    expect(old?.transitions.at(-1)?.reason).toBe('needs_input_answered')
    const allEvents = (await listDurableRunEvents(record.runId, 0)).events
    expect(allEvents.find((event) => event.type === 'waiting_resumed')).toMatchObject({
      activityType: 'response',
      message: '继续执行',
    })
  })
})

describe('Automation triggers for comment mention and assigned_to_agent', () => {
  it('triggers on human events, blocks agent loop events, and audits', async () => {
    const task = await createTask({ title: 'Trigger task', projectId }, 'u1')
    const mentionAutomation = await createAutomation(
      {
        name: 'Mention responder',
        projectId,
        enabled: true,
        trigger: { type: 'task_event', event: 'comment_mention', filters: {} },
        role: 'research',
        instructions: 'Handle mention',
      },
      'u1',
    )
    const delegatedAutomation = await createAutomation(
      {
        name: 'Delegation responder',
        projectId,
        enabled: true,
        trigger: { type: 'task_event', event: 'assigned_to_agent', filters: {} },
        role: 'research',
        instructions: 'Handle delegation',
      },
      'u1',
    )
    const calls: Array<Record<string, unknown>> = []
    const runner = (async (input: Record<string, unknown>) => {
      calls.push(input)
      return {
        runId: `run-${calls.length}`,
        taskId: task.id,
        role: 'research',
        model: 'fake',
        text: 'ok',
        durationMs: 1,
        inputTokens: null,
        outputTokens: null,
        memo: null,
        submission: null,
        review: null,
        changedFiles: [],
        previousRunId: null,
        context: {},
      }
    }) as never

    // Agent-authored comment mention must not retrigger an Agent (anti-loop).
    const agentEvent = await triggerTaskEventAutomations(
      {
        type: 'comment_mention',
        task,
        actorKind: 'agent',
        comment: {
          id: 'c-agent',
          body: '@agent loop',
          authorKind: 'agent',
          authorName: 'Bot',
          mentionedAgentIds: ['agent-1'],
        },
      },
      { runner },
    )
    expect(agentEvent.triggered).toEqual([])

    const mentionEvent = await triggerTaskEventAutomations(
      {
        type: 'comment_mention',
        task,
        actorKind: 'human',
        comment: {
          id: 'c-human',
          body: '@agent please check',
          authorKind: 'human',
          authorName: 'Alice',
          mentionedAgentIds: ['agent-1'],
        },
      },
      { runner },
    )
    expect(mentionEvent.triggered).toEqual([mentionAutomation.id])
    expect(String(calls[0]?.extraInstructions)).toContain('@agent please check')

    const delegatedTask = {
      ...task,
      delegate: { kind: 'agent' as const, id: 'agent-1', name: 'Skill Bot', modelId: null },
    }
    const assignedEvent = await triggerTaskEventAutomations(
      { type: 'assigned_to_agent', task: delegatedTask, actorKind: 'human' },
      { runner },
    )
    expect(assignedEvent.triggered).toEqual([delegatedAutomation.id])

    const noDelegate = await triggerTaskEventAutomations(
      { type: 'assigned_to_agent', task, actorKind: 'human' },
      { runner },
    )
    expect(noDelegate.triggered).toEqual([])

    const actions = (await listAuditEvents({ workspaceId, limit: 100 })).events.map(
      (event) => event.action,
    )
    expect(actions).toContain('automation.task_event_triggered')
  })
})

describe('Expert / Agent monthly budget guard and notifications', () => {
  it('warns at 80%, blocks over-limit runs, notifies owner/admin and audits', async () => {
    const task = await createTask({ title: 'Budget task', projectId }, 'u1')
    const expert = await createExpert(
      {
        name: 'Budget Expert',
        job: 'work',
        baseRole: 'coding',
        monthlyTokenBudget: 100,
      },
      ownerActor(),
      workspaceId,
    )
    await recordModelUsage({
      workspaceId,
      projectId,
      taskId: task.id,
      runId: 'seed-run',
      role: 'coding',
      actorName: expert.name,
      expertId: expert.id,
      agentId: null,
      provider: 'fake',
      model: 'fake-model',
      status: 'success',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 1,
      inputTokens: 45,
      outputTokens: 45,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      reasoningTokens: null,
      totalTokens: 90,
      usageSource: 'unknown',
      errorSummary: null,
    })
    // 90% -> warning only, does not throw; owner and admin both get notified.
    await assertAgentRunBudgetAvailable({
      expert,
      agentId: null,
      task,
      project: null,
      runId: 'probe-run',
    })
    const aliceNotes = await listInboxNotifications('u1', {})
    const carolNotes = await listInboxNotifications('u3', {})
    expect(aliceNotes.some((n) => n.kind === 'agent_budget_alert')).toBe(true)
    expect(carolNotes.some((n) => n.kind === 'agent_budget_alert')).toBe(true)
    expect((await listInboxNotifications('u2', {})).some((n) => n.kind === 'agent_budget_alert')).toBe(false)

    // 超过 100% -> runtime blocks before model call.
    await recordModelUsage({
      workspaceId,
      projectId,
      taskId: task.id,
      runId: 'seed-run-2',
      role: 'coding',
      actorName: expert.name,
      expertId: expert.id,
      agentId: null,
      provider: 'fake',
      model: 'fake-model',
      status: 'success',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 1,
      inputTokens: 20,
      outputTokens: 20,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      reasoningTokens: null,
      totalTokens: 20,
      usageSource: 'unknown',
      errorSummary: null,
    })
    await expect(
      runAgent({ taskId: task.id, role: 'coding', expertId: expert.id }),
    ).rejects.toThrow('预算保护')
    await expect(
      assertAgentRunBudgetAvailable({ expert, agentId: null, task, runId: 'probe-run-2' }),
    ).rejects.toThrow('预算保护')

    // Agent Token budget: usage attributed by agentId.
    const token = await createAgentToken(
      { name: 'Budget Agent', scopes: ['TASKS_READ', 'TASKS_WRITE'], monthlyTokenBudget: 50 },
      'u1',
    )
    expect(token.agent.monthlyTokenBudget).toBe(50)
    await recordModelUsage({
      workspaceId,
      projectId,
      taskId: task.id,
      runId: 'agent-seed',
      role: 'coding',
      actorName: 'Budget Agent',
      expertId: null,
      agentId: token.agent.id,
      provider: 'fake',
      model: 'fake-model',
      status: 'success',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 1,
      inputTokens: 30,
      outputTokens: 30,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      reasoningTokens: null,
      totalTokens: 60,
      usageSource: 'unknown',
      errorSummary: null,
    })
    await expect(
      assertAgentRunBudgetAvailable({ expert: null, agentId: token.agent.id, task }),
    ).rejects.toThrow('Agent Token')

    const auditActions = (await listAuditEvents({ workspaceId, limit: 100 })).events.map(
      (event) => event.action,
    )
    expect(auditActions).toContain('agent_budget.warning')
    expect(auditActions).toContain('agent_budget.exceeded')
  })
})

describe('MCP connector credential policy', () => {
  it('persists policy/env name (no secret) and filters by expert/trigger user context', async () => {
    const created = await createMcpConnector(
      {
        name: 'Docs',
        url: 'https://example.com/mcp',
        enabled: true,
        allowedTools: ['list_docs'],
        credentialPolicy: 'expert',
        credentialEnvVar: 'TEST_MCP_TOKEN',
      },
      'u1',
    )
    expect(created.credentialPolicy).toBe('expert')
    expect(created.credentialEnvVar).toBe('TEST_MCP_TOKEN')
    const updated = await updateMcpConnector(created.id, { credentialPolicy: 'trigger_user' })
    expect((await getMcpConnector(created.id))).toMatchObject({
      credentialPolicy: 'trigger_user',
      credentialEnvVar: 'TEST_MCP_TOKEN',
    })
    await expect(
      updateMcpConnector(created.id, { credentialEnvVar: 'BAD=SECRET' }),
    ).rejects.toThrow('环境变量名')

    // Policy unmet -> skipped before any network request.
    const noTrigger = await createMcpConnectorTools({ role: 'plan', triggerUserId: null })
    expect(noTrigger.connectorIds).toEqual([])
    expect(noTrigger.errors).toContainEqual({
      connectorId: created.id,
      error: 'credential_policy:credential_requires_trigger_user',
    })
    // Policy met but env var missing -> skipped with credential_missing (no network).
    const envMissing = await createMcpConnectorTools({ role: 'plan', triggerUserId: 'u1' })
    expect(envMissing.connectorIds).toEqual([])
    expect(envMissing.errors).toContainEqual({
      connectorId: created.id,
      error: 'credential_missing:TEST_MCP_TOKEN',
    })
    void updated
  })
})
