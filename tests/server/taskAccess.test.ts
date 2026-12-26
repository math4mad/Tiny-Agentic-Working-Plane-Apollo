import { describe, expect, it } from 'vitest'
import { canViewTask } from '../../server/taskAccess'
import { makeTask, type Task } from '../../src/domain/task'
import type { PublicAgent } from '../../server/agents'
import type { PublicUser } from '../../server/auth'

const user = (id: string, username: string, name = username): PublicUser => ({
  id,
  username,
  name,
  role: 'member',
  disabledAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
})

const agent = (id: string, name: string): PublicAgent => ({
  id,
  name,
  modelId: null,
  description: '',
  scopes: ['TASKS_READ'],
  createdAt: '2026-01-01T00:00:00.000Z',
  createdBy: 'user-1',
  lastUsedAt: null,
})

function privateTask(patch: Partial<Task> = {}): Task {
  return {
    ...makeTask('task-1', { title: 'Private', visibility: 'private' }),
    ...patch,
  }
}

describe('canViewTask', () => {
  it('allows anyone on workspace tasks', () => {
    const task = makeTask('task-1', { title: 'Shared' })
    expect(canViewTask(task, { user: null, agent: null })).toBe(true)
  })

  it('restricts private tasks to participants', () => {
    const task = privateTask({
      reporterId: 'reporter',
      assigneeId: 'assignee',
      claimedBy: 'claimer',
      visibleUserIds: ['visible'],
      team: [{ role: 'worker', assignee: 'team-user', kind: 'human', modelId: null }],
    })
    expect(canViewTask(task, { user: user('reporter', 'reporter'), agent: null })).toBe(true)
    expect(canViewTask(task, { user: user('assignee', 'assignee'), agent: null })).toBe(true)
    expect(canViewTask(task, { user: user('claimer', 'claimer'), agent: null })).toBe(true)
    expect(canViewTask(task, { user: user('visible', 'visible'), agent: null })).toBe(true)
    expect(canViewTask(task, { user: user('team-user', 'team-user'), agent: null })).toBe(true)
    expect(canViewTask(task, { user: user('outsider', 'outsider'), agent: null })).toBe(false)
  })

  it('restricts private tasks for agents by claim / visible / team name', () => {
    const task = privateTask({
      claimedBy: 'agent-claimer',
      visibleUserIds: ['agent-visible'],
      team: [{ role: 'worker', assignee: 'agent-team', kind: 'agent', modelId: null }],
    })
    expect(canViewTask(task, { user: null, agent: agent('agent-claimer', 'claimer') })).toBe(true)
    expect(canViewTask(task, { user: null, agent: agent('agent-visible', 'visible') })).toBe(true)
    expect(canViewTask(task, { user: null, agent: agent('other', 'agent-team') })).toBe(true)
    expect(canViewTask(task, { user: null, agent: agent('outsider', 'outsider') })).toBe(false)
  })
})
