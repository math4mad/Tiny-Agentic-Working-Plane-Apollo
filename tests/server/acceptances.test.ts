import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-acceptance-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createTask, getTask, recordTaskAcceptanceResult, updateTask } from '../../server/tasks'
import {
  createTaskAcceptance,
  deleteActivityForTask,
  listActivity,
} from '../../server/activity'

let runtime: WorkspaceRuntime

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId: `ws-accept-${Math.random().toString(36).slice(2)}`,
    name: 'Acceptance Test',
  })
  setDefaultWorkspaceRuntime(runtime)
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Task acceptance storage', () => {
  it('creates acceptance, updates task review fields and returns it in activity', async () => {
    const created = await createTask({ title: 'P0-1a check' }, 'reporter')
    await updateTask(created.id, { status: 'review' })
    const reviewer = { kind: 'agent' as const, name: 'pi-worker', modelId: null }
    const acceptance = await createTaskAcceptance({
      taskId: created.id,
      conclusion: 'approved',
      comment: '  通过，测试齐全  ',
      evidence: 'tsc ok; vitest 159 passed',
      commit: ' 58fe8b5 ',
      reviewer,
    })
    expect(acceptance.comment).toBe('通过，测试齐全')
    expect(acceptance.commit).toBe('58fe8b5')
    expect(acceptance.reviewer).toEqual(reviewer)

    const beforeAcceptance = await getTask(created.id)
    const updated = await recordTaskAcceptanceResult(created.id, {
      conclusion: acceptance.conclusion,
      reviewer: acceptance.reviewer,
      commit: acceptance.commit,
      at: acceptance.createdAt,
    })
    expect(updated.reviewStatus).toBe('approved')
    expect(updated.reviewedBy).toEqual(reviewer)
    expect(updated.reviewedAt).toBe(acceptance.createdAt)
    expect(updated.reviewCommit).toBe('58fe8b5')
    expect(updated.version).toBe((beforeAcceptance?.version ?? 0) + 1)
    const reloaded = await getTask(created.id)
    expect(reloaded?.reviewStatus).toBe('approved')

    const activity = await listActivity(created.id)
    expect(activity.acceptances).toEqual([acceptance])

    await createTaskAcceptance({
      taskId: created.id,
      conclusion: 'changes_requested',
      comment: '补充测试',
      evidence: '',
      commit: null,
      reviewer: { kind: 'human', name: 'Alice', modelId: null },
    })
    const second = await listActivity(created.id)
    expect(second.acceptances).toHaveLength(2)
    expect(second.acceptances[1].conclusion).toBe('changes_requested')
  })

  it('rejects invalid acceptance input and cleans up with task deletion', async () => {
    const created = await createTask({ title: 'Check' }, null)
    await expect(
      createTaskAcceptance({
        taskId: created.id,
        conclusion: 'nope' as never,
        reviewer: { kind: 'human', name: 'A', modelId: null },
      }),
    ).rejects.toThrow('验收结论不合法')
    await expect(
      createTaskAcceptance({
        taskId: created.id,
        conclusion: 'approved',
        comment: 'x'.repeat(2001),
        reviewer: { kind: 'human', name: 'A', modelId: null },
      }),
    ).rejects.toThrow('审查意见不能超过')
    await expect(
      createTaskAcceptance({
        taskId: created.id,
        conclusion: 'approved',
        evidence: 'x'.repeat(5001),
        reviewer: { kind: 'human', name: 'A', modelId: null },
      }),
    ).rejects.toThrow('检查项 / 证据不能超过')
    await expect(
      recordTaskAcceptanceResult('missing', {
        conclusion: 'approved',
        reviewer: { kind: 'human', name: 'A', modelId: null },
      }),
    ).rejects.toThrow('任务不存在')

    await createTaskAcceptance({
      taskId: created.id,
      conclusion: 'approved',
      reviewer: { kind: 'human', name: 'A', modelId: null },
    })
    await deleteActivityForTask(created.id)
    expect((await listActivity(created.id)).acceptances).toEqual([])
  })
})
