import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-worklogs-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createTask, getTask } from '../../server/tasks'
import { listWorklogs, listActiveTimers } from '../../server/worklogs'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let taskId: string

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
    u1: makeUser('u1', 'alice_secret', 'Alice Display'),
    u2: makeUser('u2', 'bob_secret', 'Bob Display'),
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

function fakeAgentContext(): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-worklog-1',
    name: 'Worklog Bot',
    modelId: null,
    description: '',
    scopes: ['TASKS_READ', 'TASKS_WRITE', 'WORKSPACE_READ'],
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
  }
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

async function runGql(
  source: string,
  context: GraphQLContext,
  variables: Record<string, unknown> = {},
) {
  const result = await graphql({ schema, source, contextValue: context, variableValues: variables })
  return result as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

const enableWorkflowMutation = `
  mutation($input: UpdateProjectWorkflowSettingsInput!) {
    updateProjectWorkflowSettings(input: $input) {
      projectId triageEnabled timeTrackingEnabled version
    }
  }
`
const workflowQuery = `
  query($projectId: ID!) {
    projectWorkflowSettings(projectId: $projectId) { projectId timeTrackingEnabled version }
  }
`
const trackedQuery = `query($id: ID!) { task(id: $id) { id title trackedMinutes } }`
const worklogFields = `
  id workspaceId taskId userId startedAt endedAt durationMinutes note createdAt updatedAt version
`
const createWorklogMutation = `
  mutation($input: CreateWorklogInput!) {
    createWorklog(input: $input) { ${worklogFields} }
  }
`
const updateWorklogMutation = `
  mutation($input: UpdateWorklogInput!) {
    updateWorklog(input: $input) { ${worklogFields} }
  }
`
const deleteWorklogMutation = `mutation($id: ID!) { deleteWorklog(id: $id) }`
const worklogsQuery = `
  query($filter: WorklogFilterInput) {
    worklogs(filter: $filter) { ${worklogFields} }
  }
`
const worklogReportQuery = `
  query($filter: WorklogFilterInput) {
    worklogReport(filter: $filter) {
      totalMinutes worklogCount
      byUser { userId userName totalMinutes worklogCount }
      byTask { taskId taskTitle projectId totalMinutes worklogCount }
      byDay { date totalMinutes worklogCount }
    }
  }
`
const exportCsvQuery = `
  query($filter: WorklogFilterInput) { exportWorklogsCsv(filter: $filter) }
`
const startTimerMutation = `
  mutation($input: StartTimerInput!) {
    startTimer(input: $input) { id workspaceId userId taskId startedAt note }
  }
`
const activeTimerQuery = `
  query { activeTimer { id workspaceId userId taskId startedAt note } }
`
const stopTimerMutation = `
  mutation($input: StopTimerInput) {
    stopTimer(input: $input) { ${worklogFields} }
  }
`
const cancelTimerMutation = `mutation { cancelTimer }`

async function enableTimeTracking(value = true) {
  const res = await runGql(enableWorkflowMutation, fakeUserContext('u1'), {
    input: { projectId, timeTrackingEnabled: value },
  })
  expect(res.errors).toBeUndefined()
  return res
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-worklog-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Worklog Test',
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
      users: [user('u1', 'alice_secret', 'Alice Display'), user('u2', 'bob_secret', 'Bob Display')],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Worklog Test',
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
  projectId = (await createProject({ name: 'Worklog Project' })).id
  taskId = (await createTask({ title: 'Tracked Task', projectId }, 'u1')).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Worklog GraphQL / Time Tracking', () => {
  it('defaults off, enforces the project feature switch, supports CRUD, visibility, report and CSV with audit', async () => {
    const owner = fakeUserContext('u1')
    const member = fakeUserContext('u2')
    const agent = fakeAgentContext()

    const initial = await runGql(workflowQuery, owner, { projectId })
    expect(initial.data?.projectWorkflowSettings.timeTrackingEnabled).toBe(false)

    const disabled = await runGql(createWorklogMutation, owner, {
      input: { taskId, startedAt: '2026-03-01T09:00:00Z', durationMinutes: 30 },
    })
    expect(disabled.errors?.[0]?.message).toContain('未开启时间记录')
    const timerDisabled = await runGql(startTimerMutation, owner, { input: { taskId } })
    expect(timerDisabled.errors?.[0]?.message).toContain('未开启时间记录')

    const enabled = await enableTimeTracking(true)
    expect(enabled.data?.updateProjectWorkflowSettings.timeTrackingEnabled).toBe(true)
    const workflowAudit = (await listAuditEvents({ workspaceId, limit: 50 })).events.find(
      (event) => event.action === 'project_workflow.updated',
    )
    expect(workflowAudit?.detail).toContain('"timeTrackingEnabled":true')

    const first = await runGql(createWorklogMutation, owner, {
      input: {
        taskId,
        startedAt: '2026-03-01T09:00:00Z',
        durationMinutes: 90,
        note: '=SUM(1,2)',
      },
    })
    expect(first.errors).toBeUndefined()
    const ownerLog = first.data?.createWorklog
    expect(ownerLog).toMatchObject({
      workspaceId,
      taskId,
      userId: 'u1',
      startedAt: '2026-03-01T09:00:00.000Z',
      endedAt: '2026-03-01T10:30:00.000Z',
      durationMinutes: 90,
      note: '=SUM(1,2)',
      version: 1,
    })
    const second = await runGql(createWorklogMutation, member, {
      input: {
        taskId,
        startedAt: '2026-03-01T10:00:00Z',
        endedAt: '2026-03-01T10:30:00Z',
        note: 'has, comma\nand newline',
      },
    })
    expect(second.errors).toBeUndefined()
    expect(second.data?.createWorklog).toMatchObject({
      userId: 'u2',
      durationMinutes: 30,
      version: 1,
    })
    const secondLogId = second.data?.createWorklog.id as string

    // Agent Token 也可记录自己的工时。
    const agentLog = await runGql(createWorklogMutation, agent, {
      input: { taskId, startedAt: '2026-03-01T11:00:00Z', durationMinutes: 15, note: 'agent work' },
    })
    expect(agentLog.errors).toBeUndefined()
    expect(agentLog.data?.createWorklog.userId).toBe('agent-worklog-1')

    // Task.trackedMinutes 实时派生。
    expect((await runGql(trackedQuery, owner, { id: taskId })).data?.task.trackedMinutes).toBe(135)
    expect((await runGql(trackedQuery, member, { id: taskId })).data?.task.trackedMinutes).toBe(135)

    // worklogs 筛选与排序。
    const all = await runGql(worklogsQuery, owner, { filter: { taskId } })
    expect(all.data?.worklogs).toHaveLength(3)
    expect(all.data?.worklogs.map((log: any) => log.userId)).toEqual(['agent-worklog-1', 'u2', 'u1'])
    const byUser = await runGql(worklogsQuery, owner, { filter: { taskId, userId: 'u1' } })
    expect(byUser.data?.worklogs).toHaveLength(1)
    const byDay = await runGql(worklogsQuery, owner, {
      filter: { taskId, from: '2026-03-01', to: '2026-03-01' },
    })
    expect(byDay.data?.worklogs).toHaveLength(3)
    const nextDay = await runGql(worklogsQuery, owner, {
      filter: { taskId, from: '2026-03-02', to: '2026-03-02' },
    })
    expect(nextDay.data?.worklogs).toHaveLength(0)
    const badRange = await runGql(worklogsQuery, owner, {
      filter: { from: '2026-03-02', to: '2026-03-01' },
    })
    expect(badRange.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT')

    // 简单报表。
    const report = await runGql(worklogReportQuery, owner, { filter: { taskId } })
    expect(report.errors).toBeUndefined()
    expect(report.data?.worklogReport).toMatchObject({ totalMinutes: 135, worklogCount: 3 })
    expect(report.data?.worklogReport.byUser).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: 'u1', userName: 'Alice Display', totalMinutes: 90 }),
        expect.objectContaining({ userId: 'u2', userName: 'Bob Display', totalMinutes: 30 }),
        expect.objectContaining({ userId: 'agent-worklog-1', totalMinutes: 15 }),
      ]),
    )
    expect(report.data?.worklogReport.byTask[0]).toMatchObject({
      taskId,
      taskTitle: 'Tracked Task',
      projectId,
      totalMinutes: 135,
      worklogCount: 3,
    })
    expect(report.data?.worklogReport.byDay).toEqual([
      { date: '2026-03-01', totalMinutes: 135, worklogCount: 3 },
    ])

    // CSV 导出 + 防公式注入 + 审计。
    const csv = await runGql(exportCsvQuery, owner, { filter: { taskId } })
    expect(csv.errors).toBeUndefined()
    const csvText = csv.data?.exportWorklogsCsv as string
    expect(csvText.split('\n')[0]).toBe(
      'id,projectId,projectName,taskId,taskTitle,userId,userName,startedAt,endedAt,durationMinutes,note',
    )
    expect(csvText).toContain("'=SUM(1,2)")
    expect(csvText).toContain('"has, comma\nand newline"')
    expect(csvText).toContain('Tracked Task')
    expect(csvText).toContain('Alice Display')

    // 私有任务工时不对其他成员泄露。
    const privateTask = await createTask(
      {
        title: 'Private Tracked',
        projectId,
        visibility: 'private',
        visibleUserIds: ['u1'],
      },
      'u1',
    )
    const privateLog = await runGql(createWorklogMutation, owner, {
      input: { taskId: privateTask.id, startedAt: '2026-03-01T12:00:00Z', durationMinutes: 20 },
    })
    expect(privateLog.errors).toBeUndefined()
    expect((await runGql(worklogsQuery, member, { filter: { taskId: privateTask.id } })).data?.worklogs).toHaveLength(0)
    const privateCsv = await runGql(exportCsvQuery, member, { filter: { taskId: privateTask.id } })
    expect((privateCsv.data?.exportWorklogsCsv as string).trim().split('\n')).toHaveLength(1)
    expect((await runGql(worklogReportQuery, member, { filter: { taskId: privateTask.id } })).data?.worklogReport)
      .toMatchObject({ totalMinutes: 0, worklogCount: 0 })
    const memberPrivateCreate = await runGql(createWorklogMutation, member, {
      input: { taskId: privateTask.id, startedAt: '2026-03-01T12:00:00Z', durationMinutes: 20 },
    })
    expect(memberPrivateCreate.errors?.length).toBeGreaterThan(0)

    // 编辑权限：成员不能改他人；owner/admin 可改他人；本人可改。
    const forbiddenUpdate = await runGql(updateWorklogMutation, member, {
      input: { id: ownerLog.id, durationMinutes: 10 },
    })
    expect(forbiddenUpdate.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const managerUpdate = await runGql(updateWorklogMutation, owner, {
      input: { id: secondLogId, expectedVersion: 1, durationMinutes: 45 },
    })
    expect(managerUpdate.errors).toBeUndefined()
    expect(managerUpdate.data?.updateWorklog).toMatchObject({
      durationMinutes: 45,
      endedAt: '2026-03-01T10:45:00.000Z',
      version: 2,
    })
    const ownUpdate = await runGql(updateWorklogMutation, member, {
      input: { id: secondLogId, expectedVersion: 2, note: 'updated note' },
    })
    expect(ownUpdate.errors).toBeUndefined()
    expect(ownUpdate.data?.updateWorklog).toMatchObject({ note: 'updated note', version: 3 })
    const staleUpdate = await runGql(updateWorklogMutation, owner, {
      input: { id: secondLogId, expectedVersion: 2, durationMinutes: 60 },
    })
    expect(staleUpdate.errors?.[0]?.message).toContain('版本冲突')
    expect((await runGql(trackedQuery, owner, { id: taskId })).data?.task.trackedMinutes).toBe(150)

    // 删除权限与删除后 trackedMinutes 派生变化。
    const forbiddenDelete = await runGql(deleteWorklogMutation, member, { id: ownerLog.id })
    expect(forbiddenDelete.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const deleted = await runGql(deleteWorklogMutation, owner, { id: ownerLog.id })
    expect(deleted.errors).toBeUndefined()
    expect(deleted.data?.deleteWorklog).toBe(true)
    expect((await runGql(trackedQuery, owner, { id: taskId })).data?.task.trackedMinutes).toBe(60)

    const audit = await listAuditEvents({ workspaceId, limit: 100 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toEqual(
      expect.arrayContaining([
        'worklog.created',
        'worklog.updated',
        'worklog.deleted',
        'worklog.csv_exported',
      ]),
    )
    expect(
      audit.events.some(
        (event) => event.action === 'worklog.csv_exported' && event.detail?.includes(`taskId=${taskId}`),
      ),
    ).toBe(true)

    // 任务删除清理关联工时。
    await (await import('../../server/tasks')).deleteTask(taskId)
    expect(await getTask(taskId)).toBeNull()
    expect((await listWorklogs()).filter((log) => log.taskId === taskId)).toHaveLength(0)
  })

  it('supports a single active timer per user per workspace with start/stop/cancel and audit', async () => {
    const owner = fakeUserContext('u1')
    const member = fakeUserContext('u2')
    await enableTimeTracking(true)

    const started = await runGql(startTimerMutation, owner, {
      input: { taskId, note: 'deep work' },
    })
    expect(started.errors).toBeUndefined()
    const timer = started.data?.startTimer
    expect(timer).toMatchObject({
      workspaceId,
      userId: 'u1',
      taskId,
      note: 'deep work',
    })
    expect((await runGql(activeTimerQuery, owner)).data?.activeTimer.id).toBe(timer.id)
    expect((await runGql(activeTimerQuery, member)).data?.activeTimer).toBeNull()
    const duplicate = await runGql(startTimerMutation, owner, { input: { taskId } })
    expect(duplicate.errors?.[0]?.message).toContain('已有进行中的计时器')
    const memberStarted = await runGql(startTimerMutation, member, {
      input: { taskId, note: 'member timer' },
    })
    expect(memberStarted.errors).toBeUndefined()
    expect((await listActiveTimers()).length).toBe(2)

    const stopped = await runGql(stopTimerMutation, owner, { input: null })
    expect(stopped.errors).toBeUndefined()
    expect(stopped.data?.stopTimer).toMatchObject({
      taskId,
      userId: 'u1',
      note: 'deep work',
      version: 1,
    })
    expect(stopped.data?.stopTimer.durationMinutes).toBeGreaterThanOrEqual(1)
    expect((await runGql(activeTimerQuery, owner)).data?.activeTimer).toBeNull()
    const stopAgain = await runGql(stopTimerMutation, owner, { input: null })
    expect(stopAgain.errors?.[0]?.message).toContain('没有进行中的计时器')

    const cancelled = await runGql(cancelTimerMutation, member)
    expect(cancelled.errors).toBeUndefined()
    expect(cancelled.data?.cancelTimer).toBe(true)
    expect((await runGql(activeTimerQuery, member)).data?.activeTimer).toBeNull()
    expect((await runGql(cancelTimerMutation, member)).data?.cancelTimer).toBe(false)

    const audit = await listAuditEvents({ workspaceId, limit: 50 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toEqual(
      expect.arrayContaining([
        'worklog.timer_started',
        'worklog.timer_stopped',
        'worklog.timer_cancelled',
      ]),
    )

    // 关闭开关后不允许开始新计时，但已有工时仍可读取。
    await enableTimeTracking(false)
    const afterDisable = await runGql(startTimerMutation, owner, { input: { taskId } })
    expect(afterDisable.errors?.[0]?.message).toContain('未开启时间记录')
    expect((await runGql(worklogsQuery, owner, { filter: { taskId } })).data?.worklogs).toHaveLength(1)
  })

  it('validates manual worklog inputs and task existence', async () => {
    const owner = fakeUserContext('u1')
    await enableTimeTracking(true)
    const missingTime = await runGql(createWorklogMutation, owner, {
      input: { taskId, startedAt: '2026-03-01T09:00:00Z' },
    })
    expect(missingTime.errors?.[0]?.message).toContain('必须提供')
    const inverted = await runGql(createWorklogMutation, owner, {
      input: {
        taskId,
        startedAt: '2026-03-01T09:00:00Z',
        endedAt: '2026-03-01T08:00:00Z',
      },
    })
    expect(inverted.errors?.[0]?.message).toContain('晚于')
    const mismatch = await runGql(createWorklogMutation, owner, {
      input: {
        taskId,
        startedAt: '2026-03-01T09:00:00Z',
        endedAt: '2026-03-01T10:00:00Z',
        durationMinutes: 30,
      },
    })
    expect(mismatch.errors?.[0]?.message).toContain('不一致')
    const longNote = await runGql(createWorklogMutation, owner, {
      input: {
        taskId,
        startedAt: '2026-03-01T09:00:00Z',
        durationMinutes: 10,
        note: 'x'.repeat(1001),
      },
    })
    expect(longNote.errors?.[0]?.message).toContain('备注')
    const missingTask = await runGql(createWorklogMutation, owner, {
      input: { taskId: 'missing', startedAt: '2026-03-01T09:00:00Z', durationMinutes: 10 },
    })
    expect(missingTask.errors?.[0]?.message).toContain('任务不存在')
  })
})
