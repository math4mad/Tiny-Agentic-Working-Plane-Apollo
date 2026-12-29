import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-linear-p1-core-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  readTasks,
  setDefaultWorkspaceRuntime,
  writeTasks,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createMemo, listActivity } from '../../server/activity'
import { createSubmission } from '../../server/activity'
import { createTask, deleteTask, getTask, updateTask } from '../../server/tasks'
import {
  acceptTriageTask,
  createTriageRule,
  declineTriageTask,
  deleteTriageRule,
  listTriageQueue,
  listTriageRules,
  markTriageDuplicate,
  snoozeTriageTask,
  updateTriageRule,
} from '../../server/triage'
import {
  createTaskRelation,
  deleteTaskRelation,
  listTaskRelations,
  mergeDuplicateTasks,
} from '../../server/taskRelations'
import {
  getProjectWorkflowSettings,
  updateProjectWorkflowSettings,
} from '../../server/workflowSettings'
import { getTaskInsights } from '../../server/insights'
import { listReviewQueue } from '../../server/reviewQueue'
import { searchWorkspace } from '../../server/search'
import { orderedTaskStatuses } from '../../src/domain/workflowSettings'
import type { GraphQLContext } from '../../server/context'

const HUMAN = { id: 'u1', kind: 'human' as const, name: 'Alice' }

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

function fakeContext(userId: string | null): GraphQLContext {
  const user = userId === 'u1' ? makeUser('u1', 'alice', 'Alice') : userId === 'u2' ? makeUser('u2', 'bob', 'Bob') : null
  return {
    account: user,
    user,
    agent: null,
    actor: user ? { kind: 'human', name: user.name, modelId: null } : { kind: 'human', name: 'Anonymous', modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-p1-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'P1 Core Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const user = (id: string, username: string, name: string) => ({
    ...makeUser(id, username, name),
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({ users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')] }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'P1 Core Test',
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
  projectId = (await createProject({ name: 'P1 Project' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('P1-1 Triage', () => {
  it('applies rules, routes agent tasks into triage, and supports actions', async () => {
    expect((await getProjectWorkflowSettings(projectId)).triageEnabled).toBe(false)
    await updateProjectWorkflowSettings(projectId, { triageEnabled: true })

    const rule = await createTriageRule({
      name: 'Bug routing',
      conditions: { origins: ['agent'], tags: ['bug'] },
      actions: { priority: 'high', assigneeId: 'u2', addTags: ['triaged'] },
    })
    expect(await listTriageRules()).toHaveLength(1)
    const updatedRule = await updateTriageRule(rule.id, { enabled: false, expectedVersion: 1 })
    expect(updatedRule.version).toBe(2)
    await updateTriageRule(rule.id, { enabled: true, expectedVersion: 2 })
    await expect(createTriageRule({ name: ' ' })).rejects.toThrow('规则名称不能为空')

    const manual = await createTask({ title: 'Manual task', projectId }, 'u1')
    expect(manual.origin).toBe('manual')
    expect(manual.triageState).toBe('none')

    const matched: string[] = []
    const agentTask = await createTask(
      { title: 'Agent bug', projectId, tags: ['bug'] },
      null,
      { actorKind: 'agent', origin: 'agent', onRuleMatch: (ids) => matched.push(...ids) },
    )
    expect(matched).toEqual([rule.id])
    expect(agentTask.origin).toBe('agent')
    expect(agentTask.triageState).toBe('pending')
    expect(agentTask.priority).toBe('high')
    expect(agentTask.assigneeId).toBe('u2')
    expect(agentTask.tags).toEqual(['bug', 'triaged'])

    const queue = await listTriageQueue({ projectId })
    expect(queue.map((task) => task.id)).toContain(agentTask.id)
    expect(queue.map((task) => task.id)).not.toContain(manual.id)

    const accepted = await acceptTriageTask(agentTask.id)
    expect(accepted.triageState).toBe('accepted')
    expect((await listTriageQueue({ projectId })).map((task) => task.id)).not.toContain(agentTask.id)

    const second = await createTask({ title: 'Decline me', projectId, tags: ['bug'] }, null, {
      actorKind: 'agent',
      origin: 'agent',
    })
    await expect(declineTriageTask(second.id, '  ')).rejects.toThrow('拒绝任务需要填写原因')
    const declined = await declineTriageTask(second.id, 'not actionable')
    expect(declined.triageState).toBe('declined')
    expect(declined.triageReason).toBe('not actionable')

    const third = await createTask({ title: 'Duplicate me', projectId }, null, {
      actorKind: 'agent',
      origin: 'agent',
    })
    await expect(markTriageDuplicate(third.id, third.id)).rejects.toThrow('自身的重复项')
    const duplicate = await markTriageDuplicate(third.id, agentTask.id)
    expect(duplicate.triageState).toBe('duplicate')
    expect(duplicate.duplicateOf).toBe(agentTask.id)

    const fourth = await createTask({ title: 'Snooze me', projectId }, null, {
      actorKind: 'agent',
      origin: 'agent',
    })
    const until = new Date(Date.now() + 3_600_000).toISOString()
    const snoozed = await snoozeTriageTask(fourth.id, until)
    expect(snoozed.triageState).toBe('snoozed')
    expect((await listTriageQueue({ projectId })).map((task) => task.id)).not.toContain(fourth.id)
    // 模拟 snooze 到期：直接改存储时间，队列应重新出现。
    const tasks = await readTasks()
    await writeTasks(
      tasks.map((task) =>
        task.id === fourth.id
          ? { ...task, triageSnoozedUntil: new Date(Date.now() - 1000).toISOString() }
          : task,
      ),
    )
    expect((await listTriageQueue({ projectId })).map((task) => task.id)).toContain(fourth.id)

    await deleteTriageRule(rule.id)
    expect(await listTriageRules()).toHaveLength(0)
  })
})

describe('P1-2 task relations & workflow refinement', () => {
  it('syncs blocking/blocked_by with blockedBy and merges duplicates with activity transfer', async () => {
    const a = await createTask({ title: 'Task A', projectId }, 'u1')
    const b = await createTask({ title: 'Task B', projectId }, 'u1')
    const relation = await createTaskRelation(
      { taskId: b.id, relatedTaskId: a.id, type: 'blocked_by' },
      'u1',
    )
    expect((await getTask(b.id))?.blockedBy).toEqual([a.id])
    await expect(
      createTaskRelation({ taskId: b.id, relatedTaskId: a.id, type: 'blocked_by' }, 'u1'),
    ).rejects.toThrow('已存在')
    expect((await listTaskRelations(b.id))[0].direction).toBe('outgoing')
    await deleteTaskRelation(relation.id)
    expect((await getTask(b.id))?.blockedBy).toEqual([])

    await createMemo({
      taskId: b.id,
      title: 'Dup memo',
      body: 'moved memo body',
      actor: { kind: 'agent', name: 'Agent', modelId: null },
    })
    const merged = await mergeDuplicateTasks(b.id, a.id, 'u1')
    expect(merged.movedActivity).toBe(1)
    expect(merged.duplicate.triageState).toBe('duplicate')
    expect(merged.duplicate.duplicateOf).toBe(a.id)
    expect((await listActivity(a.id)).memos.map((memo) => memo.title)).toContain('Dup memo')
    expect((await listActivity(b.id)).memos).toHaveLength(0)
    expect((await listTaskRelations(a.id)).some((item) => item.type === 'duplicate')).toBe(true)

    await deleteTask(b.id)
    expect((await listTaskRelations(a.id)).filter((item) => item.relatedTaskId === b.id)).toHaveLength(0)
  })

  it('runs parent/child auto-complete rules only when enabled and maps status categories', async () => {
    const parent = await createTask({ title: 'Parent', projectId }, 'u1')
    const child1 = await createTask({ title: 'Child 1', projectId, parentId: parent.id }, 'u1')
    const child2 = await createTask({ title: 'Child 2', projectId, parentId: parent.id }, 'u1')

    await updateTask(parent.id, { status: 'completed' }, { actor: HUMAN })
    expect((await getTask(child1.id))?.status).toBe('open')

    const settings = await updateProjectWorkflowSettings(
      projectId,
      { autoCompleteChildrenOnParentDone: true, autoCompleteParentOnAllChildrenDone: true },
      { expectedVersion: 1 },
    )
    expect(settings.version).toBe(2)
    await expect(
      updateProjectWorkflowSettings(projectId, { triageEnabled: true }, { expectedVersion: 1 }),
    ).rejects.toThrow('版本冲突')
    const reopenedParent = await updateTask(parent.id, { status: 'in_progress' }, { actor: HUMAN })
    expect(reopenedParent.status).toBe('in_progress')

    await updateTask(parent.id, { status: 'completed' }, { actor: HUMAN })
    expect((await getTask(child1.id))?.status).toBe('completed')
    expect((await getTask(child2.id))?.status).toBe('completed')

    const parent2 = await createTask({ title: 'Parent 2', projectId }, 'u1')
    const child = await createTask({ title: 'Child 3', projectId, parentId: parent2.id }, 'u1')
    await updateTask(child.id, { status: 'completed' }, { actor: HUMAN })
    expect((await getTask(parent2.id))?.status).toBe('completed')

    const ordered = orderedTaskStatuses(await getProjectWorkflowSettings(projectId))
    expect(ordered.map((item) => item.category)).toEqual(['todo', 'in_progress', 'review', 'done'])
  })
})

describe('P1-6 insights & P1-4 search', () => {
  it('aggregates visible tasks and hides private tasks from other users', async () => {
    const open = await createTask({ title: 'Visible open', projectId, tags: ['api'] }, 'u1')
    const priv = await createTask(
      { title: 'Secret private', projectId, visibility: 'private' },
      'u1',
    )
    const done = await createTask({ title: 'Visible done', projectId }, 'u1')
    await updateTask(done.id, { status: 'completed' }, { actor: HUMAN })

    const u1Insights = await getTaskInsights(fakeContext('u1'), { projectId })
    // fakeContext doesn't include private whitelist fields? creator u1 can view own private task.
    expect(u1Insights.total).toBe(3)
    expect(u1Insights.completed).toBe(1)
    expect(u1Insights.completionRate).toBeCloseTo(33.3, 1)
    const u2Insights = await getTaskInsights(fakeContext('u2'), { projectId })
    expect(u2Insights.total).toBe(2)

    const u1Results = await searchWorkspace(fakeContext('u1'), 'Secret', 10)
    expect(u1Results.map((item) => item.id)).toContain(priv.id)
    const u2Results = await searchWorkspace(fakeContext('u2'), 'Secret', 10)
    expect(u2Results.map((item) => item.id)).not.toContain(priv.id)
    const apiResults = await searchWorkspace(fakeContext('u2'), 'api', 10)
    expect(apiResults.map((item) => item.id)).toContain(open.id)
  })
})

describe('P1-9 review queue & submission code links', () => {
  it('validates PR/commit/branch fields and derives queue states', async () => {
    const task = await createTask({ title: 'Review me', projectId }, 'u1')
    await updateTask(task.id, { status: 'review' }, { actor: HUMAN })
    const submission = await createSubmission({
      taskId: task.id,
      actor: { kind: 'agent', name: 'Coder', modelId: null },
      hash: 'sha256:abc',
      machine: 'server',
      note: 'ready',
      prUrl: 'https://github.com/acme/repo/pull/7',
      branch: 'feat/review-queue',
    })
    expect(submission.prUrl).toBe('https://github.com/acme/repo/pull/7')
    expect(submission.branch).toBe('feat/review-queue')
    expect(submission.commitUrl).toBeNull()
    await expect(
      createSubmission({
        taskId: task.id,
        actor: { kind: 'agent', name: 'Coder', modelId: null },
        hash: '',
        machine: '',
        note: 'bad',
        prUrl: 'javascript:alert(1)',
      }),
    ).rejects.toThrow('http/https')

    const item = (await listReviewQueue(fakeContext('u1'), { projectId })).find(
      (entry) => entry.task.id === task.id,
    )
    expect(item?.state).toBe('pending_human')
    expect(item?.codeLinks?.prUrl).toBe('https://github.com/acme/repo/pull/7')
    expect(item?.codeLinks?.branch).toBe('feat/review-queue')

    const approvedTask = await updateTask(task.id, { reviewStatus: 'approved' } as never, { actor: HUMAN })
    expect(approvedTask.id).toBe(task.id)
    const approved = (await listReviewQueue(fakeContext('u1'), { state: 'approved' })).find(
      (entry) => entry.task.id === task.id,
    )
    expect(approved?.state).toBe('approved')
  })
})
