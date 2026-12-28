import { describe, expect, it } from 'vitest'
import {
  buildRagDocumentText,
  citationMatchesProject,
  clipRagSnippet,
  keywordSearchRagSources,
  normalizeRagMode,
  normalizeRagQuery,
  parseLightRagReferences,
  ragFileSource,
  type RagSourceDoc,
} from '../../src/domain/rag'

describe('rag domain helpers', () => {
  it('normalizes query and mode', () => {
    expect(normalizeRagQuery('  RAG   选型\n结论  ')).toBe('RAG 选型 结论')
    expect(normalizeRagQuery(null)).toBe('')
    expect(normalizeRagQuery('x'.repeat(600)).length).toBe(500)
    expect(normalizeRagMode('hybrid')).toBe('hybrid')
    expect(normalizeRagMode('unknown')).toBe('mix')
    expect(normalizeRagMode(null)).toBe('mix')
  })

  it('builds flat unique file_source names (LightRAG normalizes to basename)', () => {
    expect(ragFileSource('document', 'doc-1')).toBe('wp-document-doc-1.md')
    expect(ragFileSource('stage', 'step49-rag.md')).toBe('wp-stage-step49-rag.md')
    expect(ragFileSource('research', 'research-dify-app')).not.toContain('/')
    expect(ragFileSource('document', 'a/b')).not.toContain('/')
  })

  it('builds indexable markdown with title, source URI and body', () => {
    const doc: RagSourceDoc = {
      kind: 'document',
      id: 'd1',
      projectId: 'p1',
      title: '设计文档',
      body: '正文内容\n## 小节\n细节',
      uri: 'workingplane://workspace/ws/document/d1',
      updatedAt: '2026-12-28T00:00:00.000Z',
    }
    const text = buildRagDocumentText(doc)
    expect(text).toContain('# 设计文档')
    expect(text).toContain('来源 URI：workingplane://workspace/ws/document/d1')
    expect(text).toContain('来源类型：文档（document）')
    expect(text).toContain('## 小节')
  })

  it('parses LightRAG references safely', () => {
    expect(parseLightRagReferences(null)).toEqual([])
    expect(parseLightRagReferences([{ file_path: '' }, { content: ['x'] }])).toEqual([])
    expect(
      parseLightRagReferences([
        { reference_id: '1', file_path: 'wp-document-a.md', content: ['chunk1', 'chunk2'] },
        { file_path: 'wp-task-b.md', content: 'single' },
        { reference_id: 3, file_path: 'wp-stage-c.md' },
      ]),
    ).toEqual([
      { referenceId: '1', filePath: 'wp-document-a.md', content: ['chunk1', 'chunk2'] },
      { referenceId: '2', filePath: 'wp-task-b.md', content: ['single'] },
      { referenceId: '3', filePath: 'wp-stage-c.md', content: [] },
    ])
  })

  it('keyword search ranks title matches and returns citations with snippets', () => {
    const sources: RagSourceDoc[] = [
      {
        kind: 'research',
        id: 'r1',
        projectId: null,
        title: 'Dify 调研报告',
        body: '调研结论：RAG 可先行实施，选型 LightRAG；嵌入使用 ollama nomic-embed-text。',
        uri: 'workingplane://workspace/ws/research/r1',
        updatedAt: '2026-12-28T00:00:00Z',
      },
      {
        kind: 'document',
        id: 'd1',
        projectId: 'p1',
        title: '部署文档',
        body: '部署 LightRAG 需要配置 LLM 与 embedding。',
        uri: 'workingplane://workspace/ws/document/d1',
        updatedAt: '2026-12-28T00:00:00Z',
      },
      {
        kind: 'task',
        id: 't1',
        projectId: 'p1',
        title: '无关任务',
        body: '与检索无关的内容。',
        uri: 'workingplane://workspace/ws/task/t1',
        updatedAt: '2026-12-28T00:00:00Z',
      },
    ]
    const hits = keywordSearchRagSources('LightRAG 选型', sources, 5)
    expect(hits.length).toBe(2)
    expect(hits[0]?.uri).toBe('workingplane://workspace/ws/research/r1')
    expect(hits[0]?.referenceId).toBe('kw-1')
    expect(hits[0]?.snippet).toContain('LightRAG')
    expect(hits[1]?.kind).toBe('document')
    expect(keywordSearchRagSources('不存在的词汇', sources)).toEqual([])
    expect(keywordSearchRagSources('', sources)).toEqual([])
    expect(keywordSearchRagSources('LightRAG', sources, 1).length).toBe(1)
  })

  it('clips snippets around query tokens and filters citations by project', () => {
    const text = `${'前'.repeat(200)}LightRAG 引用溯源${'后'.repeat(200)}`
    const snippet = clipRagSnippet(text, 'LightRAG', 60)
    expect(snippet.length).toBeLessThanOrEqual(62)
    expect(snippet).toContain('LightRAG')
    expect(snippet.startsWith('…')).toBe(true)
    expect(citationMatchesProject({ projectId: 'p1' }, 'p1')).toBe(true)
    expect(citationMatchesProject({ projectId: 'p1' }, 'p2')).toBe(false)
    expect(citationMatchesProject({ projectId: null }, null)).toBe(true)
    expect(citationMatchesProject({ projectId: null }, 'p2')).toBe(false)
  })
})
