import { describe, expect, it } from 'vitest'
import {
  decodeHtmlEntities,
  extractHtmlTitle,
  htmlToMarkdown,
  normalizeClipMarkdown,
} from '../../src/domain/markdownClip'
import {
  contentAbsoluteUrl,
  contentPath,
  isContentKind,
  normalizeHttpOrigin,
  originFromHeaders,
  rewriteWorkingPlaneLinks,
} from '../../src/domain/content'

describe('markdown clip helpers', () => {
  it('decodes named and numeric HTML entities', () => {
    expect(decodeHtmlEntities('A &amp; B &lt; C &#x4e2d; &#25991; &nbsp; &unknown;')).toBe(
      'A & B < C 中 文   &unknown;',
    )
  })

  it('extracts titles from title tag and og:title', () => {
    expect(extractHtmlTitle('<html><head><title> 页面 &amp; 标题 </title></head></html>')).toBe(
      '页面 & 标题',
    )
    expect(
      extractHtmlTitle('<meta property="og:title" content="OG 标题"><title>普通</title>'),
    ).toBe('普通')
    expect(extractHtmlTitle('<meta property="og:title" content="OG 标题">')).toBe('OG 标题')
    expect(extractHtmlTitle('<html></html>')).toBeNull()
  })

  it('converts article HTML to Markdown with absolute links, code fences and lists', () => {
    const html = `<!doctype html><html><head><title>示例文章</title><style>.x{color:red}</style></head>
      <body><nav>导航噪声</nav><main><article>
        <h1>RAG 调研</h1>
        <p>参考 <a href="/docs/a?x=1">设计文档</a> 与 <strong>LightRAG</strong>。</p>
        <pre><code class="language-ts">const x = 1 &lt; 2</code></pre>
        <ul><li>条目 A</li><li>条目 B</li></ul>
        <p><img src="../img.png" alt="架构图"></p>
        <blockquote>引用段落</blockquote>
        <script>alert('xss')</script>
      </article></main><footer>页脚</footer></body></html>`
    const markdown = htmlToMarkdown(html, 'https://example.com/blog/rag/')
    expect(markdown).toContain('# RAG 调研')
    expect(markdown).toContain('[设计文档](https://example.com/docs/a?x=1)')
    expect(markdown).toContain('**LightRAG**')
    expect(markdown).toContain('```ts\nconst x = 1 < 2\n```')
    expect(markdown).toContain('- 条目 A')
    expect(markdown).toContain('![架构图](https://example.com/blog/img.png)')
    expect(markdown).toContain('> 引用段落')
    expect(markdown).not.toContain('导航噪声')
    expect(markdown).not.toContain('页脚')
    expect(markdown).not.toContain('alert')
    expect(markdown).not.toContain('color:red')
  })

  it('falls back to plain text when no structured body exists and truncates long content', () => {
    expect(htmlToMarkdown('纯文本 <b>加粗</b> 内容', 'https://example.com')).toContain('加粗')
    const long = normalizeClipMarkdown('x'.repeat(120), 50)
    expect(long).toContain('…（内容过长已截断')
    expect(long.length).toBeLessThan(120)
  })
})

describe('content link helpers', () => {
  it('builds relative paths and dynamic absolute URLs from origin', () => {
    expect(contentPath('task', 'id/1')).toBe('/content/task/id%2F1')
    expect(contentAbsoluteUrl('http://127.0.0.1:4000/', 'task', 't1')).toBe(
      'http://127.0.0.1:4000/content/task/t1',
    )
    expect(contentAbsoluteUrl('https://example.tail.ts.net:8443', 'reference', 'r1')).toBe(
      'https://example.tail.ts.net:8443/content/reference/r1',
    )
    expect(contentAbsoluteUrl(null, 'task', 't1')).toBe('/content/task/t1')
    expect(normalizeHttpOrigin('ftp://x')).toBeNull()
    expect(isContentKind('task')).toBe(true)
    expect(isContentKind('memo')).toBe(false)
  })

  it('derives request origin dynamically from host and forwarded headers', () => {
    expect(originFromHeaders({ host: '127.0.0.1:4000' })).toBe('http://127.0.0.1:4000')
    expect(originFromHeaders({ host: '127.0.0.1:8000' })).toBe('http://127.0.0.1:8000')
    expect(
      originFromHeaders({
        host: '127.0.0.1:4000',
        forwardedHost: 'm1pro.tail.ts.net:8443',
        forwardedProto: 'https',
      }),
    ).toBe('https://m1pro.tail.ts.net:8443')
    expect(originFromHeaders({ host: 'evil\r\nHost: x' })).toBe('http://127.0.0.1:4000')
  })

  it('rewrites workingplane URIs to origin-based fixed site content links', () => {
    const md =
      '参见 [文档](workingplane://workspace/ws1/document/d1) 与 [任务](workingplane://workspace/ws1/task/t1/memo/m1)'
    expect(rewriteWorkingPlaneLinks(md, 'http://127.0.0.1:8000')).toBe(
      '参见 [文档](http://127.0.0.1:8000/content/document/d1) 与 [任务](http://127.0.0.1:8000/content/task/t1)',
    )
    expect(rewriteWorkingPlaneLinks(md, 'not a url')).toBe(md)
  })
})
