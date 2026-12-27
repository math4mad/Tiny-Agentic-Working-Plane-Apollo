import { describe, expect, it } from 'vitest'
import { makeTask } from '../../src/domain/task'
import {
  isValidProjectHealth,
  latestProjectHealth,
  milestoneProgress,
  type ProjectUpdate,
} from '../../src/domain/milestone'

const update = (id: string, projectId: string, health: ProjectUpdate['health'], createdAt: string): ProjectUpdate => ({
  id,
  projectId,
  health,
  body: 'b',
  authorId: 'u1',
  authorName: 'Alice',
  createdAt,
  updatedAt: createdAt,
  version: 1,
})

describe('milestone domain', () => {
  it('derives progress from task statuses', () => {
    const tasks = [
      { ...makeTask('t1', { title: 'a' }), status: 'open' as const },
      { ...makeTask('t2', { title: 'b' }), status: 'in_progress' as const },
      { ...makeTask('t3', { title: 'c' }), status: 'review' as const },
      { ...makeTask('t4', { title: 'd' }), status: 'completed' as const },
      { ...makeTask('t5', { title: 'e' }), status: 'completed' as const },
    ]
    expect(milestoneProgress(tasks)).toEqual({
      total: 5,
      todo: 1,
      inProgress: 1,
      review: 1,
      done: 2,
      percent: 40,
    })
    expect(milestoneProgress([])).toEqual({ total: 0, todo: 0, inProgress: 0, review: 0, done: 0, percent: 0 })
  })

  it('validates health and chooses latest update per project', () => {
    expect(isValidProjectHealth('on_track')).toBe(true)
    expect(isValidProjectHealth('nope')).toBe(false)
    const updates = [
      update('u1', 'p1', 'at_risk', '2026-01-01T00:00:00.000Z'),
      update('u2', 'p1', 'on_track', '2026-01-02T00:00:00.000Z'),
      update('u3', 'p2', 'off_track', '2026-01-03T00:00:00.000Z'),
    ]
    expect(latestProjectHealth(updates, 'p1')).toBe('on_track')
    expect(latestProjectHealth(updates)).toBe('off_track')
    expect(latestProjectHealth([], 'p1')).toBeNull()
  })
})
