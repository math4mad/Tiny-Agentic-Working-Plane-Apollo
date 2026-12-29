import { describe, expect, it } from 'vitest'
import {
  isValidEstimateSystem as isEstimateSystem,
  normalizeEstimateSystem,
  projectEstimateEnabled,
  taskEstimateText,
  validateEstimateValue,
} from '../../src/domain/estimate'

describe('estimate domain', () => {
  it('normalizes estimate systems', () => {
    expect(isEstimateSystem('points')).toBe(true)
    expect(isEstimateSystem('none')).toBe(true)
    expect(isEstimateSystem('story')).toBe(false)
    expect(normalizeEstimateSystem('categories')).toBe('categories')
    expect(normalizeEstimateSystem(undefined)).toBe('none')
    expect(normalizeEstimateSystem('bad')).toBe('none')
  })

  it('validates estimate values per project system', () => {
    expect(validateEstimateValue('none', '')).toEqual({ ok: true, value: null })
    expect(validateEstimateValue('none', '3')).toMatchObject({ ok: false })
    expect(validateEstimateValue('points', '')).toEqual({ ok: true, value: null })
    expect(validateEstimateValue('points', '3')).toEqual({ ok: true, value: '3' })
    expect(validateEstimateValue('points', ' 1.5 ')).toEqual({ ok: true, value: '1.5' })
    expect(validateEstimateValue('points', '0')).toMatchObject({ ok: false })
    expect(validateEstimateValue('points', 'abc')).toMatchObject({ ok: false })
    expect(validateEstimateValue('categories', 'L')).toEqual({ ok: true, value: 'L' })
    expect(validateEstimateValue('categories', 'x'.repeat(41))).toMatchObject({ ok: false })
    expect(validateEstimateValue('time', '2h')).toEqual({ ok: true, value: '2h' })
    expect(validateEstimateValue('time', 3)).toMatchObject({ ok: false })
  })

  it('exposes project enable and task display helpers', () => {
    expect(projectEstimateEnabled(null)).toBe(false)
    expect(
      projectEstimateEnabled({
        estimateSystem: 'none',
      } as Parameters<typeof projectEstimateEnabled>[0]),
    ).toBe(false)
    expect(
      projectEstimateEnabled({
        estimateSystem: 'points',
      } as Parameters<typeof projectEstimateEnabled>[0]),
    ).toBe(true)
    expect(taskEstimateText({ estimate: ' 3 ' } as Parameters<typeof taskEstimateText>[0])).toBe('3')
    expect(taskEstimateText({ estimate: null } as Parameters<typeof taskEstimateText>[0])).toBeNull()
  })
})
