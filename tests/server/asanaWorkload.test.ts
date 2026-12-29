import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-workload-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask, updateTask } from '../../server/tasks'
import { updateProjectWorkflowSettings } from '../../server/workflowSettings'
import { createWorklog } from '../../server/worklogs'
import { listAuditEvents } from '../../server/audit'
import {
  applyWorkloadCapacityPatch,
  buildWorkloadReport,
  parseEstimateMinutes,
  workloadTone,
  type WorkloadCapacity,
} from '../../src/domain/workload'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let otherProjectId: string
let sharedTaskId: string
let privateTaskId: string
let doneTaskId: string

function makeUser(id: 'u1' | 'u2') {
  return {
    id,
    username: id === 'u1' ? 'alice' : 'bob',
    name: id === 'u1' ? 'Alice' : 'Bob',
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
    passwordSalt: 'x',
    passwordHash: 'x',
  }
}

function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user = makeUser(userId)
  return {
    account: user,
    user,
    agent: null,
    actor: { kind: 'human', name: user.name, modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

function agentContext(allowedProjectIds: string[]): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-1',
    workspaceId,
    name: 'Workload Agent',
    modelId: null,
    scopes: ['TASKS_READ'],
    readOnly: false,
    allowedProjectIds,
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    revokedAt: null,
    description: '',
    lastUsedAt: null,
  } as PublicAgent
  return {
    account: null,
    user: null,
    agent,
    actor: { kind: 'agent', name: agent.name, modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

async function runGql(source: string, ctx: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: ctx, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-workload-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Workload Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Workload Test',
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
  projectId = (await createProject({ name: 'Workload Project' })).id
  otherProjectId = (await createProject({ name: 'Other Project' })).id
  const shared = await createTask(
    { title: 'Shared task', projectId, assigneeId: 'u2', estimate: '2h', dueDate: '2026-01-07' },
    'u1',
  )
  sharedTaskId = shared.id
  const privateTask = await createTask(
    {
      title: 'Bob private task',
      projectId,
      assigneeId: 'u2',
      reporterId: 'u2',
      visibility: 'private',
      visibleUserIds: [],
      dueDate: '2026-01-08',
    },
    'u2',
  )
  privateTaskId = privateTask.id
  const done = await createTask(
    { title: 'Done task', projectId, assigneeId: 'u1', estimate: '1h' },
    'u1',
  )
  doneTaskId = done.id
  await updateTask(done.id, { status: 'completed' }, { actor: { id: 'u1', kind: 'human', name: 'Alice' } })
  await updateProjectWorkflowSettings(projectId, { timeTrackingEnabled: true })
  await createWorklog(
    {
      taskId: sharedTaskId,
      startedAt: '2026-01-07T09:00:00.000Z',
      endedAt: '2026-01-07T10:30:00.000Z',
      note: 'work',
    },
    'u2',
  )
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

const WORKLOAD_QUERY = `query($from: String, $to: String, $projectId: ID) {
  workload(from: $from, to: $to, projectId: $projectId) {
    generatedAt from to totalTrackedMinutes
    rows { assigneeId assigneeName taskCount overdueCount trackedMinutes estimateMinutes loadMinutes capacityMinutes utilizationPercent tone tasks { taskId title dueDate } }
  }
}`

describe('Asana P0-3 workload aggregation & capacity', () => {
  it('domain helpers parse estimates, capacity patches and tones', () => {
    expect(parseEstimateMinutes('2h')).toBe(120)
    expect(parseEstimateMinutes('1.5h')).toBe(90)
    expect(parseEstimateMinutes('1h30m')).toBe(90)
    expect(parseEstimateMinutes('45m')).toBe(45)
    expect(parseEstimateMinutes('points')).toBeNull()
    expect(workloadTone(79)).toBe('ok')
    expect(workloadTone(80)).toBe('near')
    expect(workloadTone(100)).toBe('over')
    const base: WorkloadCapacity = {
      defaultWeeklyHours: 40,
      memberWeeklyHours: {},
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    const next = applyWorkloadCapacityPatch(base, {
      defaultWeeklyHours: 30,
      memberWeeklyHours: { u2: 10, empty: 5 },
    })
    expect(next.defaultWeeklyHours).toBe(30)
    expect(next.memberWeeklyHours.u2).toBe(10)
    expect(() => applyWorkloadCapacityPatch(base, { defaultWeeklyHours: 200 })).toThrow('0–168')
  })

  it('builds report excluding completed tasks and summing tracked + estimate minutes', () => {
    const build = (from?: string) =>
      buildWorkloadReport({
        tasks: [
          {
            id: 't1',
            title: 'T1',
            notes: '',
            bucket: 'today',
            status: 'open',
            priority: 'high',
            projectId,
            proposalId: null,
            parentId: null,
            milestoneId: null,
            cycleId: null,
            moduleIds: [],
            typeId: null,
            customFields: {},
            estimate: '2h',
            delegate: null,
            reviewStatus: 'pending',
            reviewedBy: null,
            reviewedAt: null,
            reviewCommit: null,
            dueDate: '2026-01-07',
            tags: [],
            pinned: false,
            createdAt: '2026-01-01T00:00:00.000Z',
            completedAt: null,
            team: [],
            assigneeId: 'u2',
            reporterId: null,
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            claimedBy: null,
            claimedAt: null,
            blockedBy: [],
            blockers: 0,
            visibility: 'workspace',
            visibleUserIds: [],
            origin: 'manual',
            triageState: 'none',
            triageReason: null,
            duplicateOf: null,
            triageSnoozedUntil: null,
            branchMeta: null,
            engagement: { clicks: 0, lastOpenedAt: null },
            trackedMinutes: 0,
          } as never,
        ],
        worklogs: [
          {
            id: 'w1',
            workspaceId,
            taskId: 't1',
            userId: 'u2',
            startedAt: '2026-01-07T09:00:00.000Z',
            endedAt: '2026-01-07T10:00:00.000Z',
            durationMinutes: 60,
            note: '',
            createdAt: '2026-01-07T10:00:00.000Z',
            updatedAt: '2026-01-07T10:00:00.000Z',
            version: 1,
          },
        ],
        members: [{ id: 'u2', name: 'Bob', username: 'bob' }],
        capacity: { defaultWeeklyHours: 4, memberWeeklyHours: {}, updatedAt: '2026-01-01T00:00:00.000Z' },
        now: new Date('2026-01-07T12:00:00.000Z'),
        from: from ?? null,
        to: '2026-01-11',
      })
    const report = build('2026-01-05')
    expect(report.rows[0]).toMatchObject({
      assigneeId: 'u2',
      taskCount: 1,
      overdueCount: 0,
      trackedMinutes: 60,
      estimateMinutes: 120,
      loadMinutes: 180,
      capacityMinutes: 240,
      utilizationPercent: 75,
      tone: 'ok',
    })
    // 范围外的工作日志不计入。
    expect(build('2026-01-08').rows[0].trackedMinutes).toBe(0)
  })

  it('enforces private visibility, project/agent scope and capacity mutations via GraphQL', async () => {
    const bobResult = await runGql(WORKLOAD_QUERY, context('u2'), {
      from: '2026-01-05',
      to: '2026-01-11',
    })
    expect(bobResult.errors).toBeUndefined()
    const bobRow = bobResult.data?.workload.rows.find((row: any) => row.assigneeId === 'u2')
    expect(bobRow.taskCount).toBe(2)
    expect(bobRow.tasks.map((task: any) => task.taskId).sort()).toEqual(
      [sharedTaskId, privateTaskId].sort(),
    )
    expect(bobRow.trackedMinutes).toBe(90)
    expect(bobRow.estimateMinutes).toBe(120)
    expect(bobRow.loadMinutes).toBe(210)
    expect(
      bobResult.data?.workload.rows.find((row: any) => row.assigneeId === 'u1')?.taskCount,
    ).toBe(0)
    expect(doneTaskId).toBeTruthy()

    // u1 看不到 u2 的 private 任务。
    const aliceResult = await runGql(WORKLOAD_QUERY, context('u1'), {
      from: '2026-01-05',
      to: '2026-01-11',
    })
    const aliceBobRow = aliceResult.data?.workload.rows.find((row: any) => row.assigneeId === 'u2')
    expect(aliceBobRow.taskCount).toBe(1)
    expect(aliceBobRow.tasks.map((task: any) => task.taskId)).toEqual([sharedTaskId])

    // Agent 项目范围限制。
    const restrictedAgent = await runGql(WORKLOAD_QUERY, agentContext([otherProjectId]), {
      from: '2026-01-05',
      to: '2026-01-11',
    })
    expect(restrictedAgent.data?.workload.totalTrackedMinutes).toBe(0)
    expect(restrictedAgent.data?.workload.rows.every((row: any) => row.taskCount === 0)).toBe(true)

    // 更新容量：默认 3 小时 → 超载；成员覆盖 10 小时 → ok。
    const denied = await runGql(
      `mutation($input: UpdateWorkloadCapacityInput!) { updateWorkloadCapacity(input: $input) { defaultWeeklyHours } }`,
      agentContext([projectId]),
      { input: { defaultWeeklyHours: 3 } },
    )
    expect(denied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    const updated = await runGql(
      `mutation($input: UpdateWorkloadCapacityInput!) { updateWorkloadCapacity(input: $input) { defaultWeeklyHours memberWeeklyHours } }`,
      context('u1'),
      { input: { defaultWeeklyHours: 3 } },
    )
    expect(updated.data?.updateWorkloadCapacity.defaultWeeklyHours).toBe(3)
    const over = await runGql(WORKLOAD_QUERY, context('u2'), {
      from: '2026-01-05',
      to: '2026-01-11',
    })
    const overRow = over.data?.workload.rows.find((row: any) => row.assigneeId === 'u2')
    expect(overRow.tone).toBe('over')
    expect(overRow.capacityMinutes).toBe(180)

    await runGql(
      `mutation($input: UpdateWorkloadCapacityInput!) { updateWorkloadCapacity(input: $input) { memberWeeklyHours } }`,
      context('u1'),
      { input: { memberWeeklyHours: { u2: 10 } } },
    )
    const relaxed = await runGql(WORKLOAD_QUERY, context('u2'), {
      from: '2026-01-05',
      to: '2026-01-11',
    })
    const relaxedRow = relaxed.data?.workload.rows.find((row: any) => row.assigneeId === 'u2')
    expect(relaxedRow.capacityMinutes).toBe(600)
    expect(relaxedRow.tone).toBe('ok')

    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((event) => event.action)).toContain('workload.capacity_updated')
  })
})
