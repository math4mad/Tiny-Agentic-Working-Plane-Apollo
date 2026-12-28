import { describe, expect, it } from 'vitest'
import { applyTaskReviewResult, makeTask, normalizeTask } from '../../src/domain/task'
import { timelineFor, type TaskActivity } from '../../src/domain/activity'

describe('task acceptance domain', () => {
  it('defaults review fields and normalizes legacy tasks', () => {
    const task = makeTask('t1', { title: 'Review me' })
    expect(task.reviewStatus).toBe('pending')
    expect(task.reviewedBy).toBeNull()
    expect(task.reviewedAt).toBeNull()
    expect(task.reviewCommit).toBeNull()
    const legacy = normalizeTask({ ...task, reviewStatus: 'bogus' as never, reviewedBy: { bad: true } as never })
    expect(legacy.reviewStatus).toBe('pending')
    expect(legacy.reviewedBy).toBeNull()
  })

  it('applies acceptance result with reviewer, commit and bumped version', () => {
    const task = makeTask('t1', { title: 'Review me' })
    const at = '2026-12-28T02:00:00.000Z'
    const updated = applyTaskReviewResult(task, {
      conclusion: 'approved',
      reviewer: { kind: 'human', name: 'Alice', modelId: null },
      commit: ' 58fe8b5 ',
      at,
    })
    expect(updated.reviewStatus).toBe('approved')
    expect(updated.reviewedBy).toEqual({ kind: 'human', name: 'Alice', modelId: null })
    expect(updated.reviewedAt).toBe(at)
    expect(updated.reviewCommit).toBe('58fe8b5')
    expect(updated.version).toBe(task.version + 1)
    expect(updated.updatedAt).toBe(at)
    const rejected = applyTaskReviewResult(updated, {
      conclusion: 'changes_requested',
      reviewer: { kind: 'agent', name: 'pi-worker', modelId: 'deepseek' },
      commit: '',
      at,
    })
    expect(rejected.reviewStatus).toBe('changes_requested')
    expect(rejected.reviewCommit).toBeNull()
  })

  it('adds acceptance events to the task timeline', () => {
    const task = makeTask('t1', { title: 'Review me' })
    const activity: TaskActivity = {
      memos: [],
      submissions: [],
      reviews: [],
      acceptances: [
        {
          id: 'a1',
          taskId: 't1',
          conclusion: 'approved',
          comment: 'LGTM',
          evidence: 'tests 159 passed',
          commit: '58fe8b5',
          reviewer: { kind: 'agent', name: 'pi-worker', modelId: null },
          createdAt: '2026-12-28T02:00:00.000Z',
        },
        {
          id: 'a2',
          taskId: 't1',
          conclusion: 'changes_requested',
          comment: '',
          evidence: '',
          commit: null,
          reviewer: { kind: 'human', name: 'Alice', modelId: null },
          createdAt: '2026-12-28T03:00:00.000Z',
        },
      ],
    }
    const zh = timelineFor(task, activity, 'ws-1', 'zh')
    const zhAcceptances = zh.filter((event) => event.kind === 'acceptance')
    expect(zhAcceptances).toHaveLength(2)
    expect(zhAcceptances[0].title).toBe('审查通过')
    expect(zhAcceptances[0].detail).toBe('pi-worker · commit 58fe8b5 · LGTM')
    expect(zhAcceptances[1].title).toBe('审查驳回')
    expect(zhAcceptances[1].detail).toBe('Alice')
    const en = timelineFor(task, activity, 'ws-1', 'en').filter((event) => event.kind === 'acceptance')
    expect(en.map((event) => event.title)).toEqual(['Review approved', 'Changes requested'])
  })
})
