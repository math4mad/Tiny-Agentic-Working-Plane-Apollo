/**
 * 任务工作流硬约束测试：
 * - Agent 跳步（open→completed / open→review / 任意→completed）被硬拒绝；
 * - Agent 进入 review 前必须存在本次执行开始后创建的 Memo 或非空 Submission；
 * - 返工后旧证据不可复用；Human 可 override 且审计标记 override；
 * - 每次成功迁移追加审计记录；ClaimTask 自动 open→in_progress 同样受约束；
 * - 非状态字段更新不受影响。
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-workflow-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { createMemo, createSubmission } from '../../server/activity'
import { listAuditEvents } from '../../server/audit'
import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import {
  TASK_STATUS_TRANSITION_ACTION,
  claimTask,
  createTask,
  getTask,
  transitionTaskStatus,
  updateTask,
} from '../../server/tasks'
import { TaskWorkflowError, type TaskTransitionActor } from '../../src/domain/taskWorkflow'

const human: TaskTransitionActor = { id: 'human-1', kind: 'human', name: 'Alice' }
const agent: TaskTransitionActor = { id: 'agent-1', kind: 'agent', name: 'Worker Agent' }
const agentActor = { kind: 'agent' as const, name: 'Worker Agent', modelId: 'test/model' }

let runtime: WorkspaceRuntime

async function expectWorkflowError(
  work: Promise<unknown>,
  code: TaskWorkflowError['code'],
): Promise<TaskWorkflowError> {
  const error = await work.then(
    () => null,
    (cause: unknown) => cause,
  )
  expect(error).toBeInstanceOf(TaskWorkflowError)
  expect((error as TaskWorkflowError).code).toBe(code)
  return error as TaskWorkflowError
}

function wait(ms = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: 'ws-workflow',
    name: 'Workflow Test',
  })
  setDefaultWorkspaceRuntime(runtime)
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('task workflow transitions', () => {
  it('rejects agent skipping states and leaves the task unchanged', async () => {
    const task = await createTask({ title: 'Skip states' })

    const forbidden = await expectWorkflowError(
      updateTask(task.id, { status: 'completed' }, { actor: agent }),
      'FORBIDDEN_STATUS_TRANSITION',
    )
    expect(forbidden.allowedTargets).toEqual(['in_progress'])

    const invalid = await expectWorkflowError(
      updateTask(task.id, { status: 'review' }, { actor: agent }),
      'INVALID_STATUS_TRANSITION',
    )
    expect(invalid.allowedTargets).toEqual(['in_progress'])
    expect(invalid.message).toContain('open → review')

    const current = await getTask(task.id)
    expect(current?.status).toBe('open')
    expect(current?.version).toBe(task.version)

    const audit = await listAuditEvents({
      action: TASK_STATUS_TRANSITION_ACTION,
      targetId: task.id,
      limit: 20,
    })
    expect(audit.total).toBe(0)
  })

  it('requires fresh evidence before agent enters review and audits the transition', async () => {
    const task = await createTask({ title: 'Evidence required' })
    await updateTask(task.id, { status: 'in_progress' }, { actor: agent })

    const firstAudit = await listAuditEvents({
      action: TASK_STATUS_TRANSITION_ACTION,
      targetId: task.id,
      limit: 20,
    })
    expect(firstAudit.events[0]?.metadata).toMatchObject({
      from: 'open',
      to: 'in_progress',
      actorKind: 'agent',
      reason: 'update',
      override: false,
    })

    const missing = await expectWorkflowError(
      updateTask(task.id, { status: 'review' }, { actor: agent }),
      'EVIDENCE_REQUIRED',
    )
    expect(missing.missingEvidence).toEqual(['memo_or_submission_after_attempt_start'])
    expect((await getTask(task.id))?.status).toBe('in_progress')

    await createMemo({
      taskId: task.id,
      title: 'Plan',
      body: 'Implementation notes and verification.',
      actor: agentActor,
    })
    const reviewed = await updateTask(task.id, { status: 'review' }, { actor: agent })
    expect(reviewed.status).toBe('review')
  })

  it('does not reuse evidence from a previous attempt after rework', async () => {
    const task = await createTask({ title: 'Rework evidence' })
    await updateTask(task.id, { status: 'in_progress' }, { actor: agent })
    await createMemo({
      taskId: task.id,
      title: 'Old memo',
      body: 'Previous attempt evidence.',
      actor: agentActor,
    })
    await updateTask(task.id, { status: 'review' }, { actor: agent })

    await wait()
    await updateTask(task.id, { status: 'in_progress' }, { actor: agent })

    await expectWorkflowError(
      updateTask(task.id, { status: 'review' }, { actor: agent }),
      'EVIDENCE_REQUIRED',
    )

    // 空提交不算完成证据。
    await createSubmission({
      taskId: task.id,
      hash: '  ',
      machine: '',
      note: '',
      actor: agentActor,
    })
    await expectWorkflowError(
      updateTask(task.id, { status: 'review' }, { actor: agent }),
      'EVIDENCE_REQUIRED',
    )

    await createSubmission({
      taskId: task.id,
      hash: 'sha256:abc123',
      machine: 'ci',
      note: 'tests passed',
      actor: agentActor,
    })
    const reviewed = await updateTask(task.id, { status: 'review' }, { actor: agent })
    expect(reviewed.status).toBe('review')
  })

  it('prevents agent from completing and lets a human complete after review', async () => {
    const task = await createTask({ title: 'Human completion' })
    await updateTask(task.id, { status: 'in_progress' }, { actor: agent })
    await createMemo({
      taskId: task.id,
      title: 'Done work',
      body: 'Evidence for review.',
      actor: agentActor,
    })
    await updateTask(task.id, { status: 'review' }, { actor: agent })

    await expectWorkflowError(
      updateTask(task.id, { status: 'completed' }, { actor: agent }),
      'FORBIDDEN_STATUS_TRANSITION',
    )

    const done = await updateTask(task.id, { status: 'completed' }, { actor: human })
    expect(done.status).toBe('completed')
    expect(done.completedAt).not.toBeNull()

    const audit = await listAuditEvents({
      action: TASK_STATUS_TRANSITION_ACTION,
      targetId: task.id,
      limit: 20,
    })
    expect(audit.events[0]?.metadata).toMatchObject({
      from: 'review',
      to: 'completed',
      actorKind: 'human',
      override: false,
    })
  })

  it('allows human overrides and marks them in the audit log', async () => {
    const direct = await createTask({ title: 'Human direct done' })
    const done = await updateTask(direct.id, { status: 'completed' }, { actor: human })
    expect(done.status).toBe('completed')
    const doneAudit = await listAuditEvents({
      action: TASK_STATUS_TRANSITION_ACTION,
      targetId: direct.id,
      limit: 20,
    })
    expect(doneAudit.events[0]?.metadata).toMatchObject({
      from: 'open',
      to: 'completed',
      actorKind: 'human',
      override: true,
    })

    const noEvidence = await createTask({ title: 'Human review without memo' })
    await updateTask(noEvidence.id, { status: 'in_progress' }, { actor: human })
    const reviewed = await updateTask(noEvidence.id, { status: 'review' }, { actor: human })
    expect(reviewed.status).toBe('review')
    const reviewAudit = await listAuditEvents({
      action: TASK_STATUS_TRANSITION_ACTION,
      targetId: noEvidence.id,
      limit: 20,
    })
    expect(reviewAudit.events[0]?.metadata).toMatchObject({
      from: 'in_progress',
      to: 'review',
      actorKind: 'human',
      override: true,
    })
  })

  it('routes standalone transitions and claim auto-transition through the same guard', async () => {
    const task = await createTask({ title: 'Standalone transition' })
    const started = await transitionTaskStatus(task.id, 'in_progress', {
      actor: agent,
      reason: 'start',
    })
    expect(started.status).toBe('in_progress')
    const startedAudit = await listAuditEvents({
      action: TASK_STATUS_TRANSITION_ACTION,
      targetId: task.id,
      limit: 20,
    })
    expect(startedAudit.events[0]?.metadata).toMatchObject({
      from: 'open',
      to: 'in_progress',
      reason: 'start',
    })

    await expectWorkflowError(
      transitionTaskStatus(task.id, 'completed', { actor: agent }),
      'FORBIDDEN_STATUS_TRANSITION',
    )

    const claimedTask = await createTask({ title: 'Claim transition' })
    const claimed = await claimTask(claimedTask.id, agent.id, agent)
    expect(claimed.status).toBe('in_progress')
    expect(claimed.claimedBy).toBe(agent.id)
    const claimAudit = await listAuditEvents({
      action: TASK_STATUS_TRANSITION_ACTION,
      targetId: claimedTask.id,
      limit: 20,
    })
    expect(claimAudit.events[0]?.metadata).toMatchObject({
      from: 'open',
      to: 'in_progress',
      actorKind: 'agent',
      reason: 'claim',
      override: false,
    })
  })

  it('keeps non-status updates working without an actor or audit record', async () => {
    const task = await createTask({ title: 'Rename me' })
    const renamed = await updateTask(task.id, { title: 'Renamed', notes: 'context' })
    expect(renamed.title).toBe('Renamed')
    expect(renamed.notes).toBe('context')
    expect(renamed.status).toBe('open')

    const audit = await listAuditEvents({
      action: TASK_STATUS_TRANSITION_ACTION,
      targetId: task.id,
      limit: 20,
    })
    expect(audit.total).toBe(0)
  })

  it('rejects status updates without an actor', async () => {
    const task = await createTask({ title: 'No actor' })
    await expectWorkflowError(
      updateTask(task.id, { status: 'in_progress' }),
      'INVALID_STATUS_TRANSITION',
    )
    expect((await getTask(task.id))?.status).toBe('open')
  })
})
