import { describe, expect, it } from 'vitest'
import {
  CLAIM_TTL_MS,
  activeClaim,
  applyTaskPatch,
  blockerCount,
  clearExpiredClaim,
  makeTask,
  sortTasks,
} from '../../src/domain/task'

const now = new Date('2026-12-26T10:00:00.000Z')

describe('task domain', () => {
  it('creates a task with normalized defaults', () => {
    const task = makeTask('task-1', { title: '  Example  ', blockedBy: ['task-1', 'dep-1', 'dep-1'] }, now)
    expect(task.title).toBe('Example')
    expect(task.status).toBe('open')
    expect(task.priority).toBe('medium')
    expect(task.version).toBe(1)
    expect(task.blockedBy).toEqual(['dep-1'])
    expect(task.completedAt).toBeNull()
  })

  it('maintains completedAt when status transitions', () => {
    const task = makeTask('task-1', { title: 'Example' }, now)
    const done = applyTaskPatch(task, { status: 'completed' }, new Date('2026-12-26T11:00:00.000Z'))
    expect(done.status).toBe('completed')
    expect(done.completedAt).toBe('2026-12-26T11:00:00.000Z')
    expect(done.version).toBe(2)
    const reopened = applyTaskPatch(done, { status: 'open' }, new Date('2026-12-26T12:00:00.000Z'))
    expect(reopened.completedAt).toBeNull()
  })

  it('clears dueDate when moved to pending', () => {
    const task = makeTask('task-1', { title: 'Example', dueDate: '2026-12-30' }, now)
    const pending = applyTaskPatch(task, { bucket: 'pending' }, now)
    expect(pending.dueDate).toBeNull()
  })

  it('expires claims after TTL and clears them lazily', () => {
    const task = makeTask('task-1', { title: 'Example' }, now)
    const claimedAt = new Date(now.getTime()).toISOString()
    const claimed = { ...task, claimedBy: 'agent-1', claimedAt }
    expect(activeClaim(claimed, new Date(now.getTime() + 1000))).not.toBeNull()
    expect(activeClaim(claimed, new Date(now.getTime() + CLAIM_TTL_MS + 1))).toBeNull()
    expect(clearExpiredClaim(claimed, new Date(now.getTime() + CLAIM_TTL_MS + 1)).claimedBy).toBeNull()
  })

  it('counts unfinished blockers and sorts in-progress first', () => {
    const blocker = makeTask('dep', { title: 'Dependency' }, now)
    const blocked = makeTask('task', { title: 'Task', blockedBy: ['dep'] }, now)
    expect(blockerCount(blocked, [blocker, blocked])).toBe(1)
    const done = applyTaskPatch(blocker, { status: 'completed' }, now)
    expect(blockerCount(blocked, [done, blocked])).toBe(0)
    const active = applyTaskPatch(blocked, { status: 'in_progress' }, now)
    expect(sortTasks([blocked, active])[0].status).toBe('in_progress')
  })
})
