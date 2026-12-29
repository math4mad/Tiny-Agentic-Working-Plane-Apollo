import { describe, expect, it } from 'vitest'
import {
  CONFIG_CONFLICT_POLICIES,
  findSensitiveConfigFields,
  isSensitiveConfigKey,
  isValidConfigConflictPolicy,
  mergeConfigValues,
  normalizeConfigConflictPolicy,
  normalizeStarterTask,
} from '../../src/domain/projectConfig'

describe('project config domain', () => {
  it('normalizes conflict policies', () => {
    expect(CONFIG_CONFLICT_POLICIES).toEqual(['skip', 'merge', 'overwrite'])
    expect(isValidConfigConflictPolicy('overwrite')).toBe(true)
    expect(isValidConfigConflictPolicy('bad')).toBe(false)
    expect(normalizeConfigConflictPolicy('skip')).toBe('skip')
    expect(normalizeConfigConflictPolicy(undefined)).toBe('merge')
  })

  it('detects sensitive fields without flagging legitimate budget keys', () => {
    expect(isSensitiveConfigKey('password')).toBe(true)
    expect(isSensitiveConfigKey('apiKey')).toBe(true)
    expect(isSensitiveConfigKey('client_secret')).toBe(true)
    expect(isSensitiveConfigKey('agentToken')).toBe(true)
    expect(isSensitiveConfigKey('monthlyTokenBudget')).toBe(false)
    expect(isSensitiveConfigKey('credentialPolicy')).toBe(false)
    expect(
      findSensitiveConfigFields({
        ok: true,
        nested: { apiKey: 'x', monthlyTokenBudget: 100 },
        list: [{ password: 'p', token: 't' }],
      }),
    ).toEqual([
      '$.nested.apiKey',
      '$.list[0].password',
      '$.list[0].token',
    ])
  })

  it('merges config values: arrays union, objects recursive, existing non-empty scalars win', () => {
    expect(
      mergeConfigValues(
        { statuses: ['open'], tag: 'Old', groupBy: 'status' },
        { statuses: ['in_progress'], tag: 'New', groupBy: 'priority', pinned: true },
      ),
    ).toEqual({
      statuses: ['open', 'in_progress'],
      tag: 'Old',
      groupBy: 'status',
      pinned: true,
    })
    expect(mergeConfigValues('', 'incoming')).toBe('incoming')
    expect(mergeConfigValues(null, 'incoming')).toBe('incoming')
    expect(mergeConfigValues('existing', 'incoming')).toBe('existing')
    expect(mergeConfigValues(['a'], ['a', 'b'])).toEqual(['a', 'b'])
  })

  it('normalizes starter tasks', () => {
    expect(normalizeStarterTask({ title: '  Starter  ', priority: 'high', tags: ['A', 1] })).toEqual({
      title: 'Starter',
      priority: 'high',
      tags: ['A'],
    })
    expect(normalizeStarterTask({ title: ' ' })).toBeNull()
    expect(normalizeStarterTask({ title: 'Task', bucket: 'today', notes: 'n' })).toEqual({
      title: 'Task',
      bucket: 'today',
      notes: 'n',
    })
  })
})
