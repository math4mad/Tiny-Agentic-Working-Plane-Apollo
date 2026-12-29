import { describe, expect, it } from 'vitest'
import {
  diffDocumentBodies,
  formatUnifiedDiff,
  renderDocumentExportHtml,
  renderDocumentExportMarkdown,
} from '../../src/domain/documentDiff'

describe('Document diff and export', () => {
  it('computes line-level diff with additions / deletions', () => {
    const diff = diffDocumentBodies('# Title\n\nold line\nshared\n', '# Title\n\nnew line\nshared\nextra\n')
    expect(diff.additions).toBe(2)
    expect(diff.deletions).toBe(1)
    expect(diff.lines).toEqual(
      expect.arrayContaining([
        { type: 'equal', oldLine: 1, newLine: 1, text: '# Title' },
        { type: 'removed', oldLine: 3, newLine: null, text: 'old line' },
        { type: 'added', oldLine: null, newLine: 3, text: 'new line' },
        { type: 'added', oldLine: null, newLine: 5, text: 'extra' },
      ]),
    )
    const unified = formatUnifiedDiff(diff, 'v1', 'v2')
    expect(unified).toContain('--- v1')
    expect(unified).toContain('-old line')
    expect(unified).toContain('+new line')
    expect(diffDocumentBodies('', '').lines).toEqual([{ type: 'equal', oldLine: 1, newLine: 1, text: '' }])
  })

  it('rejects oversized documents for diff / export', () => {
    expect(() => diffDocumentBodies('a'.repeat(500_001), 'b')).toThrow('文档过大')
    expect(() => diffDocumentBodies(Array.from({ length: 3002 }, (_, i) => `l${i}`).join('\n'), 'x')).toThrow(
      '文档过大',
    )
    expect(() => renderDocumentExportHtml({ title: 'T', body: 'x'.repeat(500_001), version: 1, updatedAt: 'now' })).toThrow(
      '文档过大',
    )
  })

  it('exports safe HTML (escapes raw HTML/scripts) and Markdown', () => {
    const html = renderDocumentExportHtml({
      title: 'Doc <Title>',
      body: '# Heading\n\nHello <script>alert(1)</script> **bold** `code` [link](https://example.com/a?b=1)\n\n- item one\n- item two\n\n```\nconst x = 1 < 2\n```',
      version: 3,
      updatedAt: '2026-01-01T00:00:00.000Z',
      exportedAt: '2026-01-02T00:00:00.000Z',
    })
    expect(html).toContain('<title>Doc &lt;Title&gt;</title>')
    expect(html).toContain('<h1>Heading</h1>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('<a href="https://example.com/a?b=1" rel="noopener noreferrer nofollow">link</a>')
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>item one</li>')
    expect(html).toContain('<pre><code>const x = 1 &lt; 2</code></pre>')

    const md = renderDocumentExportMarkdown({
      title: 'My Doc',
      body: '# Body\n\ntext',
      tags: ['spec', 'v1'],
      version: 2,
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(md).toContain('# My Doc')
    expect(md).toContain('> 标签：spec、v1')
    expect(md).toContain('> 版本：v2')
    expect(md).toContain('# Body\n\ntext')
  })
})
