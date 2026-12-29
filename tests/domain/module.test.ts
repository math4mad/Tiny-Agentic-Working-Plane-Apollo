import { describe, expect, it } from 'vitest'
import {
  isValidModuleStatus,
  moduleProgress,
  normalizeModule,
  normalizeModuleMemberIds,
  normalizeModuleStatus,
} from '../../src/domain/module'
import { makeTask } from '../../src/domain/task'

describe('module domain', () => {
  it('computes realtime progress from task statuses', () => {
    const tasks = [
      makeTask('t1', { title: 'todo' }),
      { ...makeTask('t2', { title: 'doing' }), status: 'in_progress' as const },
      { ...makeTask('t3', { title: 'review' }), status: 'review' as const },
      { ...makeTask('t4', { title: 'done' }), status: 'completed' as const },
    ]
    expect(moduleProgress(tasks)).toEqual({
      total: 4,
      todo: 1,
      inProgress: 1,
      review: 1,
      done: 1,
      percent: 25,
    })
    expect(moduleProgress([])).toEqual({
      total: 0,
      todo: 0,
      inProgress: 0,
      review: 0,
      done: 0,
      percent: 0,
    })
  })

  it('validates status and normalizes stored modules', () => {
    expect(isValidModuleStatus('in_progress')).toBe(true)
    expect(isValidModuleStatus('active')).toBe(false)
    expect(normalizeModuleStatus(undefined)).toBe('planned')
    expect(normalizeModuleStatus('completed')).toBe('completed')
    expect(normalizeModuleStatus('bad')).toBe('planned')
    expect(normalizeModuleMemberIds([' u1 ', 'u1', '', 'u2', 3])).toEqual(['u1', 'u2'])

    const raw = {
      id: 'm1',
      projectId: 'p1',
      title: '  Checkout Revamp ',
      description: ' delivery scope ',
      leadId: 'u1',
      memberIds: ['u2', 'u2', ' '],
      status: 'in_progress',
      startDate: '2026-02-01',
      targetDate: '2026-02-28',
      version: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    }
    expect(normalizeModule(raw)).toMatchObject({
      id: 'm1',
      projectId: 'p1',
      title: 'Checkout Revamp',
      description: ' delivery scope ',
      leadId: 'u1',
      memberIds: ['u2'],
      status: 'in_progress',
      startDate: '2026-02-01',
      targetDate: '2026-02-28',
      version: 2,
    })
    expect(normalizeModule({ ...raw, title: '  ' })).toBeNull()
    expect(normalizeModule({ ...raw, id: '' })).toBeNull()
    expect(normalizeModule({ ...raw, leadId: null, memberIds: null })).toMatchObject({
      leadId: null,
      memberIds: [],
    })
  })
})
