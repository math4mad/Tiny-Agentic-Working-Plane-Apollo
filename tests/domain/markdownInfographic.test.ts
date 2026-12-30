import { describe, expect, it } from 'vitest'
import {
  MAX_INFOGRAPHIC_ITEMS,
  MAX_INFOGRAPHIC_LINES,
  parseInfographicBlock,
} from '../../src/domain/markdownInfographic'

describe('markdownInfographic parser', () => {
  it('parses stats rows, ignoring blank lines and accepting full-width pipes', () => {
    const block = parseInfographicBlock('stats', [
      '',
      '87% | 营收增长',
      '500k｜新增用户',
      '  ',
      '4.9 | 用户评分',
    ])
    expect(block).toEqual({
      type: 'stats',
      items: [
        { value: '87%', label: '营收增长' },
        { value: '500k', label: '新增用户' },
        { value: '4.9', label: '用户评分' },
      ],
    })
  })

  it('rejects malformed stats rows', () => {
    expect(parseInfographicBlock('stats', ['87%'])).toBeNull()
    expect(parseInfographicBlock('stats', ['87% | 增长 | 多余'])).toBeNull()
    expect(parseInfographicBlock('stats', [' | 缺少数值'])).toBeNull()
    expect(parseInfographicBlock('stats', ['87% | '])).toBeNull()
    expect(parseInfographicBlock('stats', [])).toBeNull()
  })

  it('parses cards with 2 or 3 fields', () => {
    const block = parseInfographicBlock('cards', [
      'lightbulb | 创新 | 用更少的技术表达更多信息',
      '纯文本卡片 | 没有图标',
    ])
    expect(block).toEqual({
      type: 'cards',
      items: [
        { icon: 'lightbulb', title: '创新', body: '用更少的技术表达更多信息' },
        { icon: null, title: '纯文本卡片', body: '没有图标' },
      ],
    })
  })

  it('normalizes card icon names and rejects missing titles / extra fields', () => {
    expect(parseInfographicBlock('cards', ['Chart-Line | 图表 | 正文'])).toEqual({
      type: 'cards',
      items: [{ icon: 'chart-line', title: '图表', body: '正文' }],
    })
    expect(parseInfographicBlock('cards', [' | 标题 | 正文'])).toBeNull()
    expect(parseInfographicBlock('cards', ['icon |  | 正文'])).toBeNull()
    expect(parseInfographicBlock('cards', ['icon | 标题 | 正文 | 多余'])).toBeNull()
    expect(parseInfographicBlock('cards', [])).toBeNull()
  })

  it('parses callouts with optional heading title and preserves inner line breaks', () => {
    expect(parseInfographicBlock('callout', ['## 结论', '第一行', '第二行'])).toEqual({
      type: 'callout',
      title: '结论',
      body: '第一行\n第二行',
    })
    expect(parseInfographicBlock('callout', ['', '只有正文', '', '第二段', ''])).toEqual({
      type: 'callout',
      title: null,
      body: '只有正文\n\n第二段',
    })
    expect(parseInfographicBlock('callout', ['### 仅标题'])).toEqual({
      type: 'callout',
      title: '仅标题',
      body: '',
    })
    expect(parseInfographicBlock('callout', ['', '  ', ''])).toBeNull()
  })

  it('parses progress rows with optional percent sign and clamps to 0–100', () => {
    expect(
      parseInfographicBlock('progress', [
        '测试覆盖 | 80%',
        '文档 | 12.34',
        '超额 | 150',
        '负值 | -5',
      ]),
    ).toEqual({
      type: 'progress',
      items: [
        { label: '测试覆盖', percent: 80 },
        { label: '文档', percent: 12.3 },
        { label: '超额', percent: 100 },
        { label: '负值', percent: 0 },
      ],
    })
  })

  it('rejects malformed progress rows', () => {
    expect(parseInfographicBlock('progress', ['缺少百分比'])).toBeNull()
    expect(parseInfographicBlock('progress', ['标签 | abc'])).toBeNull()
    expect(parseInfographicBlock('progress', [' | 50%'])).toBeNull()
    expect(parseInfographicBlock('progress', [])).toBeNull()
  })

  it('returns null for unknown types and empty content so callers fall back to code blocks', () => {
    expect(parseInfographicBlock('ts', ['const a = 1'])).toBeNull()
    expect(parseInfographicBlock('', ['x | y'])).toBeNull()
    expect(parseInfographicBlock('stats', [''])).toBeNull()
  })

  it('caps line count and item count', () => {
    const tooManyLines = Array.from({ length: MAX_INFOGRAPHIC_LINES + 1 }, (_, i) => `v${i} | l${i}`)
    expect(parseInfographicBlock('stats', tooManyLines)).toBeNull()
    const tooManyItems = Array.from({ length: MAX_INFOGRAPHIC_ITEMS + 1 }, (_, i) => `v${i} | l${i}`)
    expect(parseInfographicBlock('stats', tooManyItems)).toBeNull()
    const maxItems = Array.from({ length: MAX_INFOGRAPHIC_ITEMS }, (_, i) => `v${i} | l${i}`)
    expect(parseInfographicBlock('stats', maxItems)).not.toBeNull()
  })
})
