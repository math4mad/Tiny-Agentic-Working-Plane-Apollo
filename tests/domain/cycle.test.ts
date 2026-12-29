import { describe, expect, it } from 'vitest'
import { cycleProgress, normalizeCycle, normalizeCycleStatus, isValidCycleStatus } from '../../src/domain/cycle'
import { makeTask } from '../../src/domain/task'

describe('cycle domain', () => {
  it('computes realtime progress from task statuses', () => {
    const tasks = [
      makeTask('t1', { title: 'todo' }),
      { ...makeTask('t2', { title: 'doing' }), status: 'in_progress' as const },
      { ...makeTask('t3', { title: 'review' }), status: 'review' as const },
      { ...makeTask('t4', { title: 'done' }), status: 'completed' as const },
      { ...makeTask('t5', { title: 'done2' }), status: 'completed' as const },
    ]
    expect(cycleProgress(tasks)).toEqual({
      total: 5,
      todo: 1,
      inProgress: 1,
      review: 1,
      done: 2,
      percent: 40,
    })
    expect(cycleProgress([])).toEqual({
      total: 0,
      todo: 0,
      inProgress: 0,
      review: 0,
      done: 0,
      percent: 0,
    })
  })

  it('normalizes stored cycles and status values', () => {
    expect(isValidCycleStatus('active')).toBe(true)
    expect(isValidCycleStatus('paused')).toBe(false)
    expect(normalizeCycleStatus(undefined)).toBe('draft')
    expect(normalizeCycleStatus('completed')).toBe('completed')
    expect(normalizeCycleStatus('bad')).toBe('draft')

    const raw = {
      id: 'c1',
      projectId: 'p1',
      title: '  Sprint 1 ',
      description: ' desc ',
      startDate: '2026-01-01',
      endDate: '2026-01-14',
      status: 'active',
      leadId: 'u1',
      version: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    }
    expect(normalizeCycle(raw)).toMatchObject({
      id: 'c1',
      projectId: 'p1',
      title: 'Sprint 1',
      status: 'active',
      version: 2,
    })
    expect(normalizeCycle({ ...raw, title: '  ' })).toBeNull()
    expect(normalizeCycle({ ...raw, id: '' })).toBeNull()
    expect(normalizeCycle({ ...raw, startDate: null, endDate: null })).toMatchObject({
      startDate: null,
      endDate: null,
    })
  })
})
