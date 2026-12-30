import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MARKDOWN_STYLE,
  MARKDOWN_STYLE_PRESETS,
  MARKDOWN_STYLE_PRESET_OPTIONS,
  normalizeMarkdownStyle,
} from '../../src/domain/markdownStyle'

describe('markdownStyle', () => {
  it('defaults to compact and accepts every declared preset', () => {
    expect(DEFAULT_MARKDOWN_STYLE).toBe('compact')
    for (const preset of MARKDOWN_STYLE_PRESETS) {
      expect(normalizeMarkdownStyle(preset)).toBe(preset)
    }
  })

  it('falls back to the default for unknown or non-string values', () => {
    expect(normalizeMarkdownStyle(null)).toBe('compact')
    expect(normalizeMarkdownStyle(undefined)).toBe('compact')
    expect(normalizeMarkdownStyle('')).toBe('compact')
    expect(normalizeMarkdownStyle('t3-code')).toBe('compact')
    expect(normalizeMarkdownStyle(3)).toBe('compact')
  })

  it('exposes one option per preset with unique labels', () => {
    expect(MARKDOWN_STYLE_PRESET_OPTIONS.map((option) => option.id)).toEqual([
      ...MARKDOWN_STYLE_PRESETS,
    ])
    expect(new Set(MARKDOWN_STYLE_PRESET_OPTIONS.map((option) => option.label)).size).toBe(
      MARKDOWN_STYLE_PRESETS.length,
    )
    for (const option of MARKDOWN_STYLE_PRESET_OPTIONS) {
      expect(option.hint.length).toBeGreaterThan(0)
    }
  })
})
