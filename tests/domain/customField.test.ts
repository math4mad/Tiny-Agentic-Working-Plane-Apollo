import { describe, expect, it } from 'vitest'
import {
  customFieldAppliesToType,
  isCustomFieldValueEmpty,
  isValidCustomFieldType,
  normalizeCustomFieldIdList,
  normalizeCustomFieldOptions,
  normalizeProjectCustomField,
  normalizeTaskCustomFields,
  normalizeTaskType,
  formatCustomFieldValue,
  validateCustomFieldValue,
  validateCustomFieldValues,
  type ProjectCustomField,
} from '../../src/domain/customField'

function field(overrides: Partial<ProjectCustomField> = {}): ProjectCustomField {
  return {
    id: 'f1',
    projectId: 'p1',
    name: 'Field',
    type: 'text',
    options: [],
    required: false,
    defaultValue: null,
    appliesToTypeIds: [],
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('custom field domain', () => {
  it('normalizes options, ids, task values and stored definitions', () => {
    expect(isValidCustomFieldType('multi_select')).toBe(true)
    expect(isValidCustomFieldType('json')).toBe(false)
    expect(normalizeCustomFieldOptions([' a ', 'a', '', 'b'])).toEqual(['a', 'b'])
    expect(normalizeCustomFieldIdList([' t1 ', 't1', '', 't2'])).toEqual(['t1', 't2'])
    expect(normalizeTaskCustomFields({ ' f1 ': 'x', bad: { nested: 1 }, arr: ['a', 2, 'b'] })).toEqual({
      f1: 'x',
      arr: ['a', 'b'],
    })
    expect(normalizeTaskCustomFields(null)).toEqual({})

    const type = normalizeTaskType({
      id: 't1',
      projectId: 'p1',
      name: ' Bug ',
      icon: 'bug',
      color: 'red',
      isDefault: true,
      version: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    expect(type).toMatchObject({ id: 't1', name: 'Bug', isDefault: true, version: 2 })
    expect(normalizeTaskType({ id: '', projectId: 'p1', name: 'Bug' })).toBeNull()

    const stored = normalizeProjectCustomField({
      id: 'f1',
      projectId: 'p1',
      name: ' Severity ',
      type: 'select',
      options: ['High', 'High', 'Low'],
      required: true,
      defaultValue: 'High',
      appliesToTypeIds: ['t1'],
      version: 1,
    })
    expect(stored).toMatchObject({
      name: 'Severity',
      type: 'select',
      options: ['High', 'Low'],
      required: true,
      defaultValue: 'High',
      appliesToTypeIds: ['t1'],
    })
    expect(normalizeProjectCustomField({ id: 'f1', projectId: 'p1', name: ' ' })).toBeNull()
    expect(formatCustomFieldValue(field({ type: 'boolean' }), true)).toBe('是')
    expect(formatCustomFieldValue(field({ type: 'multi_select' }), ['A', 'B'])).toBe('A、B')
    expect(formatCustomFieldValue(field({ type: 'member' }), 'u1', () => 'Alice')).toBe('Alice')
    expect(formatCustomFieldValue(field({ type: 'number' }), 3)).toBe('3')
    expect(formatCustomFieldValue(field({ type: 'text' }), null)).toBe('')
  })

  it('validates values by type', () => {
    expect(validateCustomFieldValue('text', [], '  hi  ')).toEqual({ ok: true, value: 'hi' })
    expect(validateCustomFieldValue('text', [], 1)).toMatchObject({ ok: false })
    expect(validateCustomFieldValue('number', [], 2.5)).toEqual({ ok: true, value: 2.5 })
    expect(validateCustomFieldValue('number', [], Number.NaN)).toMatchObject({ ok: false })
    expect(validateCustomFieldValue('date', [], '2026-02-01')).toEqual({
      ok: true,
      value: '2026-02-01',
    })
    expect(validateCustomFieldValue('date', [], '2026-02-30')).toMatchObject({ ok: false })
    expect(validateCustomFieldValue('boolean', [], false)).toEqual({ ok: true, value: false })
    expect(validateCustomFieldValue('select', ['High', 'Low'], 'Low')).toEqual({
      ok: true,
      value: 'Low',
    })
    expect(validateCustomFieldValue('select', ['High', 'Low'], 'Mid')).toMatchObject({ ok: false })
    expect(validateCustomFieldValue('multi_select', ['A', 'B'], ['A', 'A', 'B'])).toEqual({
      ok: true,
      value: ['A', 'B'],
    })
    expect(validateCustomFieldValue('multi_select', ['A'], ['C'])).toMatchObject({ ok: false })
    expect(validateCustomFieldValue('member', [], 'u1')).toEqual({ ok: true, value: 'u1' })
    expect(validateCustomFieldValue('member', [], '')).toMatchObject({ ok: false })
    expect(validateCustomFieldValue('url', [], 'https://example.com')).toEqual({
      ok: true,
      value: 'https://example.com',
    })
    expect(validateCustomFieldValue('url', [], 'ftp://example.com')).toMatchObject({ ok: false })
    expect(validateCustomFieldValue('text', [], '   ')).toEqual({ ok: true, value: null })
  })

  it('applies defaults, required and appliesToTypeIds rules', () => {
    const fields = [
      field({ id: 'severity', name: 'Severity', type: 'select', options: ['High', 'Low'], required: true }),
      field({ id: 'points', name: 'Points', type: 'number', defaultValue: 3 }),
      field({ id: 'bug', name: 'BugRoot', type: 'text', required: true, appliesToTypeIds: ['bug'] }),
      field({ id: 'owner', name: 'Owner', type: 'member' }),
    ]
    expect(customFieldAppliesToType(fields[0], null)).toBe(true)
    expect(customFieldAppliesToType(fields[2], 'task')).toBe(false)
    expect(customFieldAppliesToType(fields[2], 'bug')).toBe(true)

    expect(isCustomFieldValueEmpty('')).toBe(true)
    expect(isCustomFieldValueEmpty([])).toBe(true)
    expect(isCustomFieldValueEmpty(0)).toBe(false)
    expect(isCustomFieldValueEmpty(false)).toBe(false)

    const missing = validateCustomFieldValues({
      fields,
      values: {},
      typeId: 'task',
      memberIds: ['u1'],
    })
    expect(missing.errors).toContain('Severity：必填自定义字段缺失')
    expect(missing.values).toEqual({ points: 3 })

    const ok = validateCustomFieldValues({
      fields,
      values: { severity: 'High', owner: 'u1', unknown: 'x' },
      typeId: 'task',
      memberIds: ['u1'],
    })
    expect(ok.errors).toEqual(['自定义字段不存在：unknown'])
    expect(ok.values).toEqual({ severity: 'High', points: 3, owner: 'u1' })

    expect(
      validateCustomFieldValues({
        fields,
        values: { severity: 'High', owner: 'not-member' },
        typeId: 'task',
        memberIds: ['u1'],
      }).errors,
    ).toContain('Owner：成员不存在或不是工作区成员')

    const bugOk = validateCustomFieldValues({
      fields,
      values: { severity: 'High', bug: 'crash' },
      typeId: 'bug',
      memberIds: ['u1'],
    })
    expect(bugOk.errors).toEqual([])
    expect(bugOk.values).toEqual({ severity: 'High', points: 3, bug: 'crash' })

    const typeChangedMissing = validateCustomFieldValues({
      fields,
      values: { severity: 'High' },
      typeId: 'bug',
      memberIds: ['u1'],
    })
    expect(typeChangedMissing.errors).toContain('BugRoot：必填自定义字段缺失')
  })
})
