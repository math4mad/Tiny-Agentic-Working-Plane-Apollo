import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-key-decision-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createTask, deleteTask, updateTask } from '../../server/tasks'
import {
  createDecisionEvidence,
  listDecisionEvidenceForRun,
  listDecisionEvidenceForTask,
} from '../../server/decisionEvidence'
import { buildRunAnchors, collectRunAnchors } from '../../server/decisionAnchors'
import type { AgentRunRecord } from '../../server/agent/runs'
import type { DurableAgentRunEvent } from '../../server/agent/eventStore'
import {
  appendDurableAgentRunEvent,
  listDurableRunEvents,
} from '../../server/agent/eventStore'
import {
  buildDecisionLedgerPrompt,
  extractKeyDecisionsForRun,
  parseDecisionLedgerOutput,
  shouldAutoExtractKeyDecisions,
} from '../../server/agent/keyDecisionExtraction'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'
import { listAuditEvents } from '../../server/audit'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

function makeUser(id: string, username: string, name: string) {
  return {
    id,
    username,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
  }
}

function fakeUserContext(userId: string): GraphQLContext {
  const users: Record<string, ReturnType<typeof makeUser>> = {
    u1: makeUser('u1', 'alice', 'Alice'),
    u2: makeUser('u2', 'bob', 'Bob'),
  }
  const user = users[userId] ?? null
  return {
    account: user,
    user,
    agent: null,
    actor: user
      ? { kind: 'human', name: user.name, modelId: null }
      : { kind: 'human', name: 'Anonymous', modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

function fakeAgentContext(overrides: Partial<PublicAgent> = {}): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-1',
    name: 'Triage Bot',
    modelId: null,
    description: '',
    scopes: [
      'TASKS_READ',
      'TASKS_WRITE',
      'ACTIVITY_READ',
      'ACTIVITY_WRITE',
      'WORKSPACE_READ',
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
    ...overrides,
  }
  return {
    account: null,
    user: null,
    agent,
    actor: { kind: 'agent', name: agent.name, modelId: agent.modelId },
    workspaceId,
    req: null,
    res: null,
  }
}

async function runGql(
  source: string,
  context: GraphQLContext,
  variables: Record<string, unknown> = {},
) {
  const result = await graphql({
    schema,
    source,
    contextValue: context,
    variableValues: variables,
  })
  return result as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

function writeRunFiles(taskId: string, runId: string): void {
  const startedAt = '2026-12-30T00:00:00.000Z'
  const endedAt = '2026-12-30T00:01:00.000Z'
  const record: Partial<AgentRunRecord> & { runId: string; taskId: string; role: string; startedAt: string } = {
    runId,
    taskId,
    projectId,
    workspaceId,
    role: 'coding',
    actorName: 'coding-agent',
    model: 'test-model',
    status: 'completed',
    lifecycleState: 'completed',
    startedAt,
    endedAt,
    changedFiles: ['src/router.tsx'],
    memoId: null,
    submissionId: null,
    reviewId: null,
  }
  writeFileSync(
    join(runtime.dataDir, 'agent-runs.json'),
    JSON.stringify({ runs: [record] }, null, 2),
  )
  const base = {
    runId,
    taskId,
    workspaceId,
    role: 'coding',
    model: 'test-model',
    delta: null,
    error: null,
    inputTokens: null,
    outputTokens: null,
    durationMs: null,
    stepIndex: null,
    toolName: null,
    lifecycleState: null,
    reason: null,
    resyncRequired: false,
    durable: true as const,
  }
  const events: DurableAgentRunEvent[] = [
    { ...base, seq: 1, type: 'started', at: startedAt },
    {
      ...base,
      seq: 2,
      type: 'tool_started',
      toolName: 'write_file',
      at: '2026-12-30T00:00:10.000Z',
    },
    {
      ...base,
      seq: 3,
      type: 'tool_finished',
      toolName: 'write_file',
      at: '2026-12-30T00:00:20.000Z',
    },
    {
      ...base,
      seq: 4,
      type: 'approval_resolved',
      toolName: 'write_file',
      reason: 'approved',
      at: '2026-12-30T00:00:15.000Z',
    },
  ]
  writeFileSync(
    join(runtime.dataDir, 'agent-run-events.json'),
    JSON.stringify({ version: 1, events, prunedBefore: {} }, null, 2),
  )
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-kdec-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Key Decision Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const user = (id: string, username: string, name: string) => ({
    ...makeUser(id, username, name),
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({
      users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Key Decision Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectId = (await createProject({ name: 'KDEC Project' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

function decisionInput(taskId: string, runId: string, overrides: Record<string, unknown> = {}) {
  return {
    taskId,
    runId,
    kind: 'decision',
    title: '复用现有路由协议',
    claim: '选择 ?tab=runs&run=<runId>，不新增独立路由',
    alternatives: [{ option: '新增独立 /runs 路由', rejectedReason: '现有路由协议已支持' }],
    evidence: [
      {
        kind: 'file_change',
        ref: 'file:src/router.tsx',
        label: 'router.tsx',
        semanticLinkConfirmedBy: 'validator',
      },
    ],
    uncertainty: { source: 'ambiguity', level: 'medium', remediable: true, action: 'escalate' },
    impact: { reversibility: 'easy', blastRadius: 'medium', touches: ['router.tsx'] },
    verification: { question: '深链是否直达选中 run？', status: 'pending' },
    ...overrides,
  }
}

describe('KDEC anchors', () => {
  it('builds existence anchors for files/events and support anchor for successful write_file', async () => {
    const task = await createTask({ title: 'Anchors', projectId }, 'u1')
    writeRunFiles(task.id, 'run-anchor')
    const anchors = await collectRunAnchors('run-anchor')
    const byRef = new Map(anchors.map((item) => [item.ref, item]))
    expect(byRef.get('file:src/router.tsx')).toMatchObject({
      kind: 'file_change',
      strength: 'existence',
      verifiedBy: 'tool_verified',
    })
    expect(byRef.get('run:run-anchor#seq:3')).toMatchObject({
      kind: 'file_change',
      strength: 'support',
      verifiedBy: 'tool_verified',
    })
    expect(byRef.get('run:run-anchor#seq:2')).toMatchObject({
      kind: 'event',
      strength: 'existence',
    })
    expect(byRef.get('run:run-anchor#seq:4')).toMatchObject({
      kind: 'approval',
      strength: 'existence',
    })
    expect(byRef.get('run:run-anchor')).toBeDefined()
  })
})

describe('KDEC GraphQL + storage', () => {
  it('creates via Agent (mcp provenance), validates surfacing, lists, and updates with Human verdict', async () => {
    const task = await createTask({ title: 'KDEC target', projectId }, 'u1')
    writeRunFiles(task.id, 'run-1')
    const createMutation = `
      mutation($input: CreateDecisionEvidenceInput!) {
        createDecisionEvidence(input: $input) {
          id
          taskId
          runId
          kind
          title
          surfaced
          surfacedReason
          humanVerdict
          version
          provenance { assertedBy generator }
          evidence { ref strength verifiedBy semanticLinkConfirmedBy kind }
          alternatives { option rejectedReason }
          uncertainty { source level action }
        }
      }
    `
    const first = await runGql(createMutation, fakeAgentContext(), {
      input: decisionInput(task.id, 'run-1'),
    })
    expect(first.errors).toBeUndefined()
    const created = first.data?.createDecisionEvidence
    expect(created).toMatchObject({
      taskId: task.id,
      runId: 'run-1',
      kind: 'decision',
      surfaced: true,
      humanVerdict: 'pending',
      version: 1,
      provenance: { assertedBy: 'model', generator: 'mcp:Triage Bot' },
    })
    expect(created.evidence[0]).toMatchObject({
      ref: 'file:src/router.tsx',
      kind: 'file_change',
      strength: 'existence',
      verifiedBy: 'tool_verified',
      semanticLinkConfirmedBy: 'validator',
    })

    // verification 类用 write_file 成功事件（support 锚点）才 surfaced
    const verification = await runGql(
      createMutation,
      fakeAgentContext(),
      {
        input: decisionInput(task.id, 'run-1', {
          kind: 'verification',
          title: '文件已写入',
          claim: '写入 router.tsx 成功',
          alternatives: [],
          evidence: [
            {
              kind: 'command',
              ref: 'run:run-1#seq:3',
              semanticLinkConfirmedBy: 'unconfirmed',
            },
          ],
          verification: { question: 'write_file 成功？', status: 'passed' },
        }),
      },
    )
    expect(verification.errors).toBeUndefined()
    expect(verification.data?.createDecisionEvidence).toMatchObject({
      kind: 'verification',
      surfaced: true,
      surfacedReason: 'risk_signal',
    })
    expect(verification.data?.createDecisionEvidence.evidence[0]).toMatchObject({
      ref: 'run:run-1#seq:3',
      strength: 'support',
      verifiedBy: 'tool_verified',
    })

    // decision 缺 alternatives -> 自动降级 assumption 且折叠
    const downgraded = await runGql(createMutation, fakeAgentContext(), {
      input: decisionInput(task.id, 'run-1', {
        title: '没有备选的决策',
        alternatives: [],
      }),
    })
    expect(downgraded.errors).toBeUndefined()
    expect(downgraded.data?.createDecisionEvidence).toMatchObject({
      kind: 'assumption',
      surfaced: false,
    })

    // 列表查询：Human 用户可见，按 time 升序
    const listQuery = `
      query($taskId: ID!) {
        taskDecisionEvidence(taskId: $taskId) {
          id title kind surfaced surfacedReason version humanVerdict
        }
      }
    `
    const listed = await runGql(listQuery, fakeUserContext('u1'), { taskId: task.id })
    expect(listed.errors).toBeUndefined()
    expect(listed.data?.taskDecisionEvidence).toHaveLength(3)
    expect(listed.data?.taskDecisionEvidence.map((d: { title: string }) => d.title)).toContain(
      '复用现有路由协议',
    )

    // 跨运行查询：需要运行可见
    const runQuery = `
      query($runId: ID!) { runDecisionEvidence(runId: $runId) { id } }
    `
    const listedByRun = await runGql(runQuery, fakeUserContext('u1'), { runId: 'run-1' })
    expect(listedByRun.errors).toBeUndefined()
    expect(listedByRun.data?.runDecisionEvidence).toHaveLength(3)

    // 更新：仅 Human 可裁定；版本冲突返回 CONFLICT
    const updateMutation = `
      mutation($input: UpdateDecisionEvidenceInput!) {
        updateDecisionEvidence(input: $input) {
          id humanVerdict humanNote version surfaced surfacedReason
          verification { question status checkedBy }
        }
      }
    `
    const updated = await runGql(updateMutation, fakeUserContext('u1'), {
      input: {
        id: created.id,
        expectedVersion: 1,
        humanVerdict: 'accepted',
        humanNote: '认可该选择',
        verification: { status: 'passed', checkedBy: 'human' },
      },
    })
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateDecisionEvidence).toMatchObject({
      humanVerdict: 'accepted',
      humanNote: '认可该选择',
      version: 2,
      verification: { status: 'passed', checkedBy: 'human' },
    })

    const conflict = await runGql(updateMutation, fakeUserContext('u1'), {
      input: { id: created.id, expectedVersion: 1, humanVerdict: 'rejected' },
    })
    expect(conflict.errors?.[0].extensions?.code).toBe('CONFLICT')

    const agentUpdate = await runGql(updateMutation, fakeAgentContext(), {
      input: { id: created.id, humanVerdict: 'rejected' },
    })
    expect(agentUpdate.errors?.[0].extensions?.code).toBe('FORBIDDEN')

    const audits = (await listAuditEvents()).events
    expect(audits.some((event) => event.action === 'key_decision.created')).toBe(true)
    expect(audits.some((event) => event.action === 'key_decision.updated')).toBe(true)
  })

  it('enforces task visibility for private tasks and cascades delete with task deletion', async () => {
    const privateTask = await createTask(
      { title: 'Private KDEC', projectId, visibility: 'private' },
      'u1',
    )
    writeRunFiles(privateTask.id, 'run-private')
    const created = await createDecisionEvidence(
      {
        ...decisionInput(privateTask.id, 'run-private'),
        kind: 'decision',
      } as Parameters<typeof createDecisionEvidence>[0],
      { requireMcpGenerator: true, provenanceDefaults: { generator: 'mcp:Triage Bot' } },
    )
    expect(created.taskId).toBe(privateTask.id)

    const query = `query($taskId: ID!){ taskDecisionEvidence(taskId:$taskId){ id } }`
    const otherUser = await runGql(query, fakeUserContext('u2'), { taskId: privateTask.id })
    expect(otherUser.errors?.[0].extensions?.code).toBe('FORBIDDEN')
    const hiddenAgent = await runGql(query, fakeAgentContext(), { taskId: privateTask.id })
    expect(hiddenAgent.errors?.[0].extensions?.code).toBe('FORBIDDEN')

    await deleteTask(privateTask.id)
    expect(await listDecisionEvidenceForTask(privateTask.id)).toEqual([])
    expect(await listDecisionEvidenceForRun('run-private')).toEqual([])
  })

  it('enforces per-run max 7 and run/task consistency', async () => {
    const task = await createTask({ title: 'Limit target', projectId }, 'u1')
    const otherTask = await createTask({ title: 'Other', projectId }, 'u1')
    writeRunFiles(task.id, 'run-2')
    for (let i = 0; i < 7; i += 1) {
      await createDecisionEvidence({
        ...decisionInput(task.id, 'run-2', { title: `决策 ${i}`, kind: 'decision' }),
      } as Parameters<typeof createDecisionEvidence>[0])
    }
    await expect(
      createDecisionEvidence(
        decisionInput(task.id, 'run-2', { title: '第 8 条' }) as Parameters<
          typeof createDecisionEvidence
        >[0],
      ),
    ).rejects.toThrow('每次运行最多 7 条')
    await expect(
      createDecisionEvidence(
        decisionInput(otherTask.id, 'run-2', { title: '错任务' }) as Parameters<
          typeof createDecisionEvidence
        >[0],
      ),
    ).rejects.toThrow('运行记录不属于该任务')
  })

  it('links decisionIds to TaskAcceptance with validation', async () => {
    const task = await createTask({ title: 'Acceptance target', projectId }, 'u1')
    writeRunFiles(task.id, 'run-3')
    const decision = await createDecisionEvidence({
      ...decisionInput(task.id, 'run-3'),
    } as Parameters<typeof createDecisionEvidence>[0])
    // open -> in_progress -> review（Human 操作；Agent 不能自行完成）
    const humanActor = { kind: 'human' as const, id: 'u1', name: 'Alice' }
    await updateTask(task.id, { status: 'in_progress' }, { actor: humanActor })
    await updateTask(task.id, { status: 'review' }, { actor: humanActor })

    const mutation = `
      mutation($input: SubmitTaskAcceptanceInput!) {
        submitTaskAcceptance(input: $input) { id status reviewStatus }
      }
    `
    const invalid = await runGql(mutation, fakeUserContext('u1'), {
      input: {
        taskId: task.id,
        conclusion: 'approved',
        decisionIds: ['missing-id'],
      },
    })
    expect(invalid.errors?.[0].extensions?.code).toBe('BAD_USER_INPUT')

    const submitted = await runGql(mutation, fakeUserContext('u1'), {
      input: {
        taskId: task.id,
        conclusion: 'approved',
        comment: '通过',
        evidence: 'check ok',
        commit: 'abc1234',
        decisionIds: [decision.id],
      },
    })
    expect(submitted.errors).toBeUndefined()
    expect(submitted.data?.submitTaskAcceptance).toMatchObject({
      status: 'review',
      reviewStatus: 'approved',
    })

    const acceptances = await runGql(
      `query($taskId: ID!){ taskAcceptances(taskId:$taskId){ conclusion decisionIds commit } }`,
      fakeUserContext('u1'),
      { taskId: task.id },
    )
    expect(acceptances.errors).toBeUndefined()
    expect(acceptances.data?.taskAcceptances[0]).toMatchObject({
      conclusion: 'approved',
      decisionIds: [decision.id],
      commit: 'abc1234',
    })
  })
})

describe('KDEC anchor pure function', () => {
  it('marks run_command with exitCode 0 as support and non-zero/unknown as existence', () => {
    const record = {
      runId: 'r-x',
      taskId: 't-x',
      projectId: null,
      workspaceId: 'w',
      role: 'coding',
      actorName: 'coding-agent',
      model: 'm',
      status: 'completed' as const,
      lifecycleState: 'completed' as const,
      transitions: [],
      startedAt: '2026-12-30T00:00:00.000Z',
      endedAt: '2026-12-30T00:01:00.000Z',
      durationMs: 60000,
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
    } satisfies AgentRunRecord
    const base = {
      runId: 'r-x',
      taskId: 't-x',
      workspaceId: 'w',
      role: 'coding',
      model: 'm',
      type: 'tool_finished',
      toolName: 'run_command',
      at: '2026-12-30T00:00:30.000Z',
      delta: null,
      error: null,
      inputTokens: null,
      outputTokens: null,
      durationMs: 10,
      stepIndex: 1,
      lifecycleState: null,
      reason: null,
      resyncRequired: false,
      durable: true as const,
    }
    const events = [
      { ...base, seq: 1, exitCode: 0 },
      { ...base, seq: 2, exitCode: 1 },
      { ...base, seq: 3 },
    ] as unknown as DurableAgentRunEvent[]
    const anchors = buildRunAnchors(record, events)
    const byRef = new Map(anchors.map((item) => [item.ref, item]))
    expect(byRef.get('run:r-x#seq:1')).toMatchObject({
      kind: 'command',
      strength: 'support',
      verifiedBy: 'tool_verified',
    })
    expect(byRef.get('run:r-x#seq:2')).toMatchObject({ strength: 'existence' })
    expect(byRef.get('run:r-x#seq:3')).toMatchObject({ strength: 'existence' })
  })
})


describe('KDEC extraction (post-processing default B)', () => {
  it('persists exitCode/contentHash on durable events and marks support anchor', async () => {
    const task = await createTask({ title: 'Event fields', projectId }, 'u1')
    writeRunFiles(task.id, 'run-fields')
    await appendDurableAgentRunEvent({
      seq: 5,
      runId: 'run-fields',
      taskId: task.id,
      workspaceId,
      type: 'tool_finished',
      activityType: 'action',
      message: null,
      role: 'coding',
      model: 'test-model',
      at: '2026-12-30T00:00:30.000Z',
      delta: null,
      error: null,
      inputTokens: null,
      outputTokens: null,
      durationMs: 12,
      exitCode: 0,
      contentHash: 'sha256:abc',
      stepIndex: 1,
      toolName: 'run_command',
      lifecycleState: null,
      reason: null,
      resyncRequired: false,
      durable: true,
    })
    const replay = await listDurableRunEvents('run-fields', 4)
    const event = replay.events.find((item) => item.seq === 5)
    expect(event?.exitCode).toBe(0)
    expect(event?.contentHash).toBe('sha256:abc')
    const anchors = await collectRunAnchors('run-fields')
    expect(anchors.find((item) => item.ref === 'run:run-fields#seq:5')).toMatchObject({
      kind: 'command',
      strength: 'support',
      verifiedBy: 'tool_verified',
      contentHash: 'sha256:abc',
    })
  })

  it('builds prompt without CoT and parses fenced / object outputs', () => {
    const task = { id: 't1', title: '标题', notes: 'notes' }
    const record = {
      runId: 'r1',
      taskId: 't1',
      projectId: null,
      workspaceId,
      role: 'coding',
      actorName: 'coding-agent',
      model: 'test-model',
      status: 'completed' as const,
      lifecycleState: 'completed' as const,
      transitions: [],
      startedAt: '2026-12-30T00:00:00.000Z',
      endedAt: '2026-12-30T00:01:00.000Z',
      durationMs: 60000,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      traceId: null,
      spanId: null,
      resourceId: '',
      threadId: '',
      changedFiles: ['src/router.tsx'],
      error: null,
      failureCategory: null,
      errorSummary: null,
      memoId: null,
      submissionId: null,
      reviewId: null,
      previousRunId: null,
      orphanedAt: null,
    } satisfies AgentRunRecord
    const prompt = buildDecisionLedgerPrompt({
      task,
      record,
      anchors: [
        {
          ref: 'file:src/router.tsx',
          kind: 'file_change',
          label: 'router.tsx',
          strength: 'existence',
          verifiedBy: 'tool_verified',
        },
      ],
      memoBody: null,
      reviewBody: null,
      submissionNote: null,
    })
    expect(prompt).toContain('file:src/router.tsx')
    expect(prompt).toContain('不要输出完整思考过程')
    expect(prompt).toContain('decision 类必须至少有 1 条被否决的 alternatives')
    expect(parseDecisionLedgerOutput('```json\n[{"title":"a"}]\n```')).toEqual([{ title: 'a' }])
    expect(parseDecisionLedgerOutput('{"decisions":[{"title":"b"}]}')).toEqual([{ title: 'b' }])
    expect(parseDecisionLedgerOutput('{"title":"c"}')).toEqual([{ title: 'c' }])
    expect(() => parseDecisionLedgerOutput('not json')).toThrow('不是合法 JSON')
    expect(() => parseDecisionLedgerOutput('')).toThrow('为空')
  })

  it('respects auto extraction switch and environment defaults', () => {
    expect(shouldAutoExtractKeyDecisions({ NODE_ENV: 'production' })).toBe(true)
    expect(shouldAutoExtractKeyDecisions({ NODE_ENV: 'production', WORKING_PLANE_KDEC_EXTRACTION: 'off' })).toBe(false)
    expect(shouldAutoExtractKeyDecisions({ NODE_ENV: 'test' })).toBe(false)
    expect(shouldAutoExtractKeyDecisions({ VITEST: 'true' })).toBe(false)
    expect(shouldAutoExtractKeyDecisions({ NODE_ENV: 'production', WORKING_PLANE_KDEC_EXTRACTION: 'on' })).toBe(true)
  })

  it('extracts with injected generator, validates anchors / alternatives and is idempotent', async () => {
    const task = await createTask({ title: 'Extract target', projectId }, 'u1')
    writeRunFiles(task.id, 'run-extract')
    let seenPrompt = ''
    const result = await extractKeyDecisionsForRun('run-extract', {
      force: true,
      generator: async ({ prompt }) => {
        seenPrompt = prompt
        return JSON.stringify([
          {
            kind: 'decision',
            title: '复用现有路由协议',
            claim: '选择 ?tab=runs&run=<runId>，不新增独立路由',
            alternatives: [{ option: '新增独立 /runs 路由', rejectedReason: '现有路由协议已支持' }],
            evidence: [{ kind: 'file_change', ref: 'file:src/router.tsx', label: 'router' }],
            uncertainty: { source: 'ambiguity', level: 'medium', remediable: true, action: 'answer' },
            impact: { reversibility: 'easy', blastRadius: 'medium', touches: ['router.tsx'] },
            verification: { question: '深链是否生效？', status: 'pending' },
          },
          {
            kind: 'decision',
            title: '缺少备选的决策',
            claim: '将被降级为 assumption',
            alternatives: [],
            evidence: [{ kind: 'file_change', ref: 'file:src/router.tsx' }],
            uncertainty: { source: 'unknown', level: 'low', remediable: true, action: 'answer' },
            impact: { reversibility: 'easy', blastRadius: 'low', touches: [] },
            verification: { question: '?', status: 'pending' },
          },
          {
            kind: 'verification',
            title: '伪造引用',
            claim: '引用了不存在的证据',
            alternatives: [],
            evidence: [{ kind: 'command', ref: 'run:run-extract#seq:999' }],
            verification: { question: '?', status: 'passed' },
          },
        ])
      },
    })
    expect(seenPrompt).toContain('file:src/router.tsx')
    expect(result.status).toBe('extracted')
    expect(result.taskId).toBe(task.id)
    expect(result.created).toHaveLength(3)
    const first = result.created[0]
    expect(first).toMatchObject({
      kind: 'decision',
      surfaced: true,
      surfacedReason: 'tradeoff_decision',
      actorName: 'coding-agent',
      modelId: 'test-model',
      provenance: {
        assertedBy: 'model',
        generator: 'decision-ledger-v1',
        promptVersion: 'kdec-v1',
      },
    })
    expect(first.uncertainty.action).toBe('escalate')
    expect(first.evidence[0]).toMatchObject({
      ref: 'file:src/router.tsx',
      strength: 'existence',
      verifiedBy: 'tool_verified',
    })
    expect(result.created[1]).toMatchObject({
      kind: 'assumption',
      surfaced: false,
    })
    expect(result.created[2]).toMatchObject({
      kind: 'verification',
      surfaced: false,
      verification: { status: 'pending' },
    })
    expect(result.created[2].evidence).toEqual([])

    const again = await extractKeyDecisionsForRun('run-extract', { force: true })
    expect(again.status).toBe('skipped')
    expect(again.reason).toBe('already_extracted')
    expect(again.created).toHaveLength(3)
  })

  it('returns failed result instead of throwing when generator output invalid or throws', async () => {
    const task = await createTask({ title: 'Extract fail', projectId }, 'u1')
    writeRunFiles(task.id, 'run-fail')
    const bad = await extractKeyDecisionsForRun('run-fail', {
      force: true,
      generator: async () => 'not json at all',
    })
    expect(bad.status).toBe('failed')
    expect(bad.issues.length).toBeGreaterThan(0)
    expect(bad.reason).toBe('extraction_error')

    const thrown = await extractKeyDecisionsForRun('run-fail-2', {
      force: true,
      generator: async () => {
        throw new Error('model down')
      },
    })
    expect(thrown.status).toBe('skipped')
    expect(thrown.reason).toBe('run_not_found')
  })
})
