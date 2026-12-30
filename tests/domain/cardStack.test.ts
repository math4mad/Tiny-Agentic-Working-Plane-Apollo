import { describe, expect, it } from 'vitest'
import { groupIntoStacks, stackRootOf, type StackableCard } from '../../src/domain/cardStack'
import { applyTaskPatch, makeTask, normalizeTask, type Task } from '../../src/domain/task'
import { validateTaskDraft } from '../../src/domain/validation'
import * as E from 'fp-ts/Either'

function card(id: string, parentId: string | null = null): StackableCard {
  return { id, parentId }
}

describe('cardStack grouping', () => {
  it('groups roots with descendants in DFS order and keeps root order', () => {
    const stacks = groupIntoStacks([
      card('a'),
      card('b'),
      card('a1', 'a'),
      card('a2', 'a'),
      card('b1', 'b'),
      card('a1x', 'a1'),
    ])
    expect(stacks.map((stack) => stack.root.id)).toEqual(['a', 'b'])
    expect(stacks[0].children.map((item) => item.id)).toEqual(['a1', 'a1x', 'a2'])
    expect(stacks[1].children.map((item) => item.id)).toEqual(['b1'])
  })

  it('treats cards whose parent is absent from the list as roots', () => {
    const stacks = groupIntoStacks([card('child', 'missing'), card('a'), card('a1', 'a')])
    expect(stacks.map((stack) => stack.root.id)).toEqual(['child', 'a'])
    expect(stacks[0].children).toEqual([])
    expect(stacks[1].children.map((item) => item.id)).toEqual(['a1'])
  })

  it('handles self parents and cycle data without infinite recursion', () => {
    const stacks = groupIntoStacks([
      card('self', 'self'),
      card('x', 'y'),
      card('y', 'x'),
    ])
    expect(stacks.flatMap((stack) => [stack.root.id, ...stack.children.map((c) => c.id)]).sort()).toEqual(
      ['self', 'x', 'y'],
    )
  })

  it('finds stack roots through parent chains and returns null for missing cards', () => {
    const items = [card('root'), card('child', 'root'), card('grand', 'child')]
    expect(stackRootOf(items, 'grand')?.id).toBe('root')
    expect(stackRootOf(items, 'root')?.id).toBe('root')
    expect(stackRootOf(items, 'missing')).toBeNull()
    expect(stackRootOf(items, 'grand')?.id).toBe('root')
  })
})

describe('task parentId domain fields', () => {
  const now = new Date('2026-12-27T10:00:00.000Z')

  it('normalizes parentId on create / patch / legacy data', () => {
    const child = makeTask('child', { title: 'Child', parentId: 'parent' }, now)
    expect(child.parentId).toBe('parent')
    const selfParent = makeTask('child', { title: 'Child', parentId: 'child' }, now)
    expect(selfParent.parentId).toBeNull()

    const detached = applyTaskPatch(child, { parentId: null }, now)
    expect(detached.parentId).toBeNull()
    const linked = applyTaskPatch(child, { parentId: 'other' }, now)
    expect(linked.parentId).toBe('other')

    const legacy = { ...makeTask('legacy', { title: 'Legacy' }, now) }
    delete (legacy as Partial<Task>).parentId
    expect(normalizeTask(legacy as Task).parentId).toBeNull()
  })

  it('keeps parentId in normalized task draft and trims whitespace', () => {
    const result = validateTaskDraft({ title: 'Child', parentId: '  parent  ' })
    expect(E.isRight(result)).toBe(true)
    if (E.isRight(result)) expect(result.right.parentId).toBe('parent')
    const blank = validateTaskDraft({ title: 'Child', parentId: '   ' })
    if (E.isRight(blank)) expect(blank.right.parentId).toBeNull()
  })
})

import {
  aggregateCardGroupStatus,
  cardGroupStats,
  groupStatusStacksByStatus,
} from '../../src/domain/cardStack'

describe('board card group aggregate status (方案一)', () => {
  function statusTask(id: string, status: Task['status'], parentId: string | null = null) {
    return { id, parentId, status }
  }

  it('only moves group to completed when all cards completed; otherwise uses priority', () => {
    expect(aggregateCardGroupStatus([statusTask('a', 'open'), statusTask('b', 'open')])).toBe('open')
    expect(aggregateCardGroupStatus([statusTask('a', 'open'), statusTask('b', 'review')])).toBe('review')
    expect(aggregateCardGroupStatus([statusTask('a', 'review'), statusTask('b', 'in_progress')])).toBe('in_progress')
    expect(aggregateCardGroupStatus([statusTask('a', 'completed'), statusTask('b', 'open')])).toBe('open')
    expect(aggregateCardGroupStatus([statusTask('a', 'completed'), statusTask('b', 'in_progress')])).toBe('in_progress')
    expect(aggregateCardGroupStatus([statusTask('a', 'completed'), statusTask('b', 'completed')])).toBe('completed')
  })

  it('keeps mixed-status parent/children in one aggregate column and reports progress', () => {
    const columns = groupStatusStacksByStatus([
      statusTask('parent', 'open'),
      statusTask('child1', 'review', 'parent'),
      statusTask('child2', 'open', 'parent'),
      statusTask('done-parent', 'completed'),
      statusTask('done-child-open', 'open', 'done-parent'),
      statusTask('all-done', 'completed'),
      statusTask('all-done-child', 'completed', 'all-done'),
    ])
    expect(columns.open.map((stack) => stack.root.id)).toEqual(['done-parent'])
    expect(columns.review.map((stack) => stack.root.id)).toEqual(['parent'])
    expect(columns.completed.map((stack) => stack.root.id)).toEqual(['all-done'])
    expect(columns.in_progress).toHaveLength(0)
    const mixed = columns.review[0]
    expect(mixed.stats).toMatchObject({ total: 3, completed: 0, byStatus: { open: 2, review: 1 } })
    expect(mixed.children.map((item) => item.id)).toEqual(['child1', 'child2'])
    expect(cardGroupStats([statusTask('a', 'completed'), statusTask('b', 'completed')]).completed).toBe(2)
  })
})
