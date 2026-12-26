import { describe, expect, it } from 'vitest'
import { parseQuickAdd } from '../../src/domain/quickAdd'
import { toIsoDate } from '../../src/domain/date'

describe('parseQuickAdd', () => {
  const now = new Date(2026, 11, 26, 10, 0, 0)

  it('splits a trailing relative date from the title', () => {
    expect(parseQuickAdd('整理周会纪要 明天', now)).toEqual({
      title: '整理周会纪要',
      dueDate: toIsoDate(new Date(2026, 11, 27, 12, 0, 0)),
    })
  })

  it('keeps non-date text as part of the title', () => {
    expect(parseQuickAdd('写下下周计划草稿', now)).toEqual({
      title: '写下下周计划草稿',
      dueDate: null,
    })
  })

  it('treats a date-only input as an empty title with due date', () => {
    expect(parseQuickAdd('今天', now)).toEqual({ title: '', dueDate: '2026-12-26' })
  })
})
