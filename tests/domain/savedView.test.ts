import { describe, expect, it } from 'vitest'
import { makeTask, type Task } from '../../src/domain/task'
import {
  DEFAULT_TASK_VIEW_STATE,
  filterTasks,
  groupTasksForView,
  normalizeTaskViewFilters,
  parseTaskViewSearch,
  serializeTaskViewSearch,
  sortTasksForView,
} from '../../src/domain/savedView'

const tasks: Task[] = [
  { ...makeTask('t1', { title: 'Alpha bug', priority: 'high', tags: ['Bug'], dueDate: '2026-01-01', milestoneId: 'm1', cycleId: 'c1', moduleIds: ['mod1', 'mod2'] }), status: 'open', assigneeId: 'u1' },
  { ...makeTask('t2', { title: 'Beta feature', priority: 'low', tags: ['Feature'], dueDate: '2026-01-10', cycleId: 'c2', moduleIds: ['mod1'] }), status: 'in_progress', assigneeId: null, proposalId: 'p1' },
  { ...makeTask('t3', { title: 'Gamma docs', priority: 'medium', tags: ['Docs'] }), status: 'completed', assigneeId: 'u2' },
]

describe('savedView domain helpers', () => {
  it('normalizes filters and drops invalid values', () => {
    expect(normalizeTaskViewFilters({
      statuses: ['open', 'bad'],
      priorities: ['high', 'nope'],
      assigneeId: '  u1  ',
      due: 'nope',
      query: '  bug ',
      blocked: false,
    })).toEqual({
      statuses: ['open'],
      priorities: ['high'],
      assigneeId: 'u1',
      query: 'bug',
    })
  })

  it('filters by status, priority, assignee, tag, proposal, milestone, cycle, module, due and query', () => {
    const opts = { today: '2026-01-05' }
    expect(filterTasks(tasks, { statuses: ['open'] }, opts).map((t) => t.id)).toEqual(['t1'])
    expect(filterTasks(tasks, { priorities: ['low'] }, opts).map((t) => t.id)).toEqual(['t2'])
    expect(filterTasks(tasks, { assigneeId: 'unassigned' }, opts).map((t) => t.id)).toEqual(['t2'])
    expect(filterTasks(tasks, { tag: 'bug' }, opts).map((t) => t.id)).toEqual(['t1'])
    expect(filterTasks(tasks, { proposalId: 'p1' }, opts).map((t) => t.id)).toEqual(['t2'])
    expect(filterTasks(tasks, { milestoneId: 'm1' }, opts).map((t) => t.id)).toEqual(['t1'])
    expect(filterTasks(tasks, { milestoneId: 'none' }, opts).map((t) => t.id)).toEqual(['t2', 't3'])
    expect(filterTasks(tasks, { cycleId: 'c1' }, opts).map((t) => t.id)).toEqual(['t1'])
    expect(filterTasks(tasks, { cycleId: 'none' }, opts).map((t) => t.id)).toEqual(['t3'])
    expect(filterTasks(tasks, { moduleId: 'mod1' }, opts).map((t) => t.id)).toEqual(['t1', 't2'])
    expect(filterTasks(tasks, { moduleId: 'mod2' }, opts).map((t) => t.id)).toEqual(['t1'])
    expect(filterTasks(tasks, { moduleId: 'none' }, opts).map((t) => t.id)).toEqual(['t3'])
    expect(filterTasks(tasks, { due: 'overdue' }, opts).map((t) => t.id)).toEqual(['t1'])
    expect(filterTasks(tasks, { due: 'week' }, opts).map((t) => t.id)).toEqual(['t2'])
    expect(filterTasks(tasks, { due: 'none' }, opts).map((t) => t.id)).toEqual(['t3'])
    expect(filterTasks(tasks, { query: 'beta' }, opts).map((t) => t.id)).toEqual(['t2'])
  })

  it('filters blocked tasks against the full task list', () => {
    const withDep: Task[] = [
      ...tasks,
      { ...makeTask('t4', { title: 'Blocked', blockedBy: ['t1'] }), status: 'open' },
    ]
    expect(filterTasks(withDep, { blocked: true }, { today: '2026-01-05' }).map((t) => t.id)).toEqual(['t4'])
  })

  it('sorts and groups without mutating input', () => {
    const original = tasks.map((t) => t.id)
    expect(sortTasksForView(tasks, 'priority', 'asc').map((t) => t.id)).toEqual(['t1', 't3', 't2'])
    expect(sortTasksForView(tasks, 'dueDate', 'desc').map((t) => t.id)).toEqual(['t2', 't1', 't3'])
    expect(tasks.map((t) => t.id)).toEqual(original)
    const grouped = groupTasksForView(tasks, 'priority')
    expect(grouped.map((g) => g.key)).toEqual(['high', 'medium', 'low'])
    expect(grouped[0].tasks.map((t) => t.id)).toEqual(['t1'])
    expect(groupTasksForView(tasks, 'none')).toEqual([{ key: 'all', tasks }])
    expect(groupTasksForView(tasks, 'assignee').map((g) => g.key)).toContain('unassigned')
    const byCycle = groupTasksForView(tasks, 'cycle')
    expect(byCycle.map((g) => g.key)).toContain('c1')
    expect(byCycle.find((g) => g.key === 'none')?.tasks.map((t) => t.id)).toEqual(['t3'])
    const byModule = groupTasksForView(tasks, 'module')
    expect(byModule.find((g) => g.key === 'mod1')?.tasks.map((t) => t.id)).toEqual(['t1', 't2'])
    expect(byModule.find((g) => g.key === 'mod2')?.tasks.map((t) => t.id)).toEqual(['t1'])
    expect(byModule.find((g) => g.key === 'none')?.tasks.map((t) => t.id)).toEqual(['t3'])
  })

  it('round-trips view state through URL search params', () => {
    const state = {
      ...DEFAULT_TASK_VIEW_STATE,
      filters: { statuses: ['open' as const], tag: 'Bug', query: 'a b' },
      groupBy: 'priority' as const,
      sortBy: 'dueDate' as const,
      sortDirection: 'asc' as const,
      layout: 'board' as const,
    }
    const search = serializeTaskViewSearch(state)
    const parsed = parseTaskViewSearch(Object.fromEntries(new URLSearchParams(search)))
    expect(parsed).toEqual(state)
    expect(parseTaskViewSearch({ f: 'not-json', s: 'bogus:nope' }).groupBy).toBe('status')
  })
})
