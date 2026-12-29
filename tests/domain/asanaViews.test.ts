import { describe, expect, it } from 'vitest'
import { makeTask, type Task } from '../../src/domain/task'
import {
  autoPartitionTasks,
  recentlyAssignedTasks,
  tasksInWeek,
  weekRange,
} from '../../src/domain/views'

const now = new Date('2026-01-07T12:00:00.000Z') // Wednesday
const recent = new Date('2026-01-06T12:00:00.000Z').toISOString()
const old = new Date('2025-12-01T12:00:00.000Z').toISOString()

const tasks: Task[] = [
  { ...makeTask('overdue', { title: 'Overdue', dueDate: '2026-01-05' }), updatedAt: old },
  { ...makeTask('today', { title: 'Today', dueDate: '2026-01-07' }), updatedAt: old },
  { ...makeTask('week', { title: 'This week', dueDate: '2026-01-09' }), updatedAt: old },
  { ...makeTask('later', { title: 'Later', dueDate: '2026-01-20' }), updatedAt: old },
  { ...makeTask('nodate', { title: 'No date', priority: 'high' }), updatedAt: old },
  {
    ...makeTask('recent', {
      title: 'Recently assigned',
      dueDate: '2026-01-05',
      priority: 'low',
      assigneeId: 'u1',
    }),
    updatedAt: recent,
  },
  {
    ...makeTask('done', { title: 'Done', dueDate: '2026-01-07', assigneeId: 'u1' }),
    status: 'completed',
    updatedAt: recent,
  },
]

describe('Asana P0-1 personal workspace helpers', () => {
  it('computes Monday-Sunday week range and week tasks', () => {
    expect(weekRange('2026-01-07')).toEqual({ start: '2026-01-05', end: '2026-01-11' })
    expect(weekRange('2026-01-11')).toEqual({ start: '2026-01-05', end: '2026-01-11' })
    expect(weekRange('2026-01-12')).toEqual({ start: '2026-01-12', end: '2026-01-18' })
    const ids = tasksInWeek(tasks, now).map((task) => task.id)
    expect(ids).toContain('overdue')
    expect(ids).toContain('today')
    expect(ids).toContain('week')
    expect(ids).not.toContain('later')
    expect(ids).not.toContain('done')
  })

  it('returns recently assigned active tasks for the current user', () => {
    const result = recentlyAssignedTasks(tasks, 'u1', now, 7)
    expect(result.map((task) => task.id)).toEqual(['recent'])
  })

  it('auto partitions by due date with recently assigned first', () => {
    const sections = autoPartitionTasks(tasks, { today: '2026-01-07', userId: 'u1' })
    expect(sections.map((section) => section.key)).toEqual([
      'recently_assigned',
      'overdue',
      'today',
      'this_week',
      'later',
      'no_date',
    ])
    expect(sections[0].tasks.map((task) => task.id)).toEqual(['recent'])
    expect(sections.find((section) => section.key === 'done')).toBeUndefined()
  })

  it('auto partitions by priority and custom field', () => {
    const byPriority = autoPartitionTasks(tasks, { dimension: 'priority' })
    expect(byPriority.map((section) => section.key)).toEqual(['high', 'medium', 'low'])
    expect(byPriority[0].tasks.map((task) => task.id)).toContain('nodate')

    const withField: Task[] = [
      { ...makeTask('a', { title: 'A', customFields: { f1: 'risk' } }) },
      { ...makeTask('b', { title: 'B', customFields: { f1: 'low' } }) },
      { ...makeTask('c', { title: 'C' }) },
    ]
    const byField = autoPartitionTasks(withField, {
      dimension: 'customField',
      customFieldId: 'f1',
    })
    expect(byField.map((section) => section.key)).toEqual(['low', 'risk', '未设置'])
  })
})
