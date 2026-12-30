import { describe, expect, it } from 'vitest'
import {
  computeTrashExpiresAt,
  DEFAULT_TRASH_RETENTION_DAYS,
  isTrashEntryExpired,
  MAX_TRASH_RETENTION_DAYS,
  MIN_TRASH_RETENTION_DAYS,
  normalizeTrashEntry,
  normalizeTrashRetentionDays,
  normalizeTrashSettings,
  remainingTrashDays,
  sortTrashEntries,
  type TrashEntry,
} from '../../src/domain/trash'
import { makeTask } from '../../src/domain/task'

describe('trash domain', () => {
  it('validates retention days bounds', () => {
    expect(normalizeTrashRetentionDays(7)).toBe(7)
    expect(normalizeTrashRetentionDays(' 30 ')).toBe(30)
    expect(normalizeTrashRetentionDays(MIN_TRASH_RETENTION_DAYS)).toBe(MIN_TRASH_RETENTION_DAYS)
    expect(normalizeTrashRetentionDays(MAX_TRASH_RETENTION_DAYS)).toBe(MAX_TRASH_RETENTION_DAYS)
    expect(() => normalizeTrashRetentionDays(0)).toThrow('垃圾箱保留天数')
    expect(() => normalizeTrashRetentionDays(MAX_TRASH_RETENTION_DAYS + 1)).toThrow('垃圾箱保留天数')
    expect(() => normalizeTrashRetentionDays('abc')).toThrow('垃圾箱保留天数')
    expect(() => normalizeTrashRetentionDays(null)).toThrow('垃圾箱保留天数')
  })

  it('normalizes settings with fallback defaults', () => {
    expect(normalizeTrashSettings(null, '2026-01-01T00:00:00.000Z')).toEqual({
      retentionDays: DEFAULT_TRASH_RETENTION_DAYS,
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(
      normalizeTrashSettings({ retentionDays: 7, updatedAt: '2026-01-02T00:00:00.000Z' }),
    ).toEqual({ retentionDays: 7, updatedAt: '2026-01-02T00:00:00.000Z' })
    expect(
      normalizeTrashSettings({ retentionDays: 999, updatedAt: 'bad' }, '2026-01-01T00:00:00.000Z'),
    ).toEqual({ retentionDays: DEFAULT_TRASH_RETENTION_DAYS, updatedAt: '2026-01-01T00:00:00.000Z' })
  })

  it('computes expiresAt and expiry dynamically', () => {
    const deletedAt = '2026-01-01T00:00:00.000Z'
    expect(computeTrashExpiresAt(deletedAt, 30)).toBe('2026-01-31T00:00:00.000Z')
    expect(computeTrashExpiresAt(deletedAt, 7)).toBe('2026-01-08T00:00:00.000Z')
    const entry = { deletedAt }
    expect(isTrashEntryExpired(entry, 30, '2026-01-30T23:59:59.000Z')).toBe(false)
    expect(isTrashEntryExpired(entry, 30, '2026-01-31T00:00:00.000Z')).toBe(true)
    expect(isTrashEntryExpired(entry, 7, '2026-01-08T00:00:00.000Z')).toBe(true)
    expect(remainingTrashDays('2026-01-08T12:00:00.000Z', new Date('2026-01-01T00:00:00.000Z'))).toBe(8)
    expect(remainingTrashDays('2025-12-31T00:00:00.000Z', new Date('2026-01-01T00:00:00.000Z'))).toBe(0)
  })

  it('normalizes entries and sorts most recent deleted first', () => {
    const taskA = makeTask('t-a', { title: 'A' })
    const taskB = makeTask('t-b', { title: 'B' })
    const a = normalizeTrashEntry({
      task: taskA,
      deletedAt: '2026-01-01T00:00:00.000Z',
      deletedBy: { kind: 'human', name: 'Alice', modelId: null },
    })
    const b = normalizeTrashEntry({
      task: taskB,
      deletedAt: '2026-01-02T00:00:00.000Z',
      deletedBy: { kind: 'agent', name: 'Bot', modelId: 'model/x' },
    })
    expect(a?.task.id).toBe('t-a')
    expect(a?.deletedBy).toEqual({ kind: 'human', name: 'Alice', modelId: null })
    expect(b?.deletedBy).toEqual({ kind: 'agent', name: 'Bot', modelId: 'model/x' })
    expect(normalizeTrashEntry(null)).toBeNull()
    expect(normalizeTrashEntry({ task: { id: 'x' }, deletedAt: 'bad' })).toBeNull()
    const fallbackActor = normalizeTrashEntry({ task: taskA, deletedAt: 'bad', deletedBy: null })
    expect(fallbackActor?.deletedBy).toEqual({ kind: 'human', name: 'Unknown', modelId: null })
    expect(sortTrashEntries([a as TrashEntry, b as TrashEntry]).map((item) => item.task.id)).toEqual([
      't-b',
      't-a',
    ])
  })
})
