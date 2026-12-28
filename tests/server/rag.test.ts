/**
 * RAG 知识检索（LightRAG 适配）测试：
 * - 共享知识源收集（Documents / Research / Stage / Memo / Task / Proposal；排除 private）；
 * - 索引增量同步（新增 / 未变 / 变更 / 删除 / force 重建）与 rag-index.json 映射；
 * - LightRAG 查询引用映射（file_source → workingplane:// URI）与未知引用过滤；
 * - LightRAG 不可用 / 查询失败 / 未启用 / 项目受限 Token 时的本地关键词回退；
 * - ragStatus 健康检查、状态刷新与禁用状态。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-rag-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { createMemo } from '../../server/activity'
import { deleteDocument, createDocument, updateDocument } from '../../server/documents'
import {
  collectSharedRagSources,
  getRagStatus,
  searchRag,
  syncRagIndex,
} from '../../server/rag'
import { createResearch } from '../../server/research'
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createTask } from '../../server/tasks'
import { createProject } from '../../server/workspaceOrg'

interface MockDoc {
  id: string
  file_path: string
  status: string
  error_msg: string | null
  track_id: string | null
  chunks_count: number | null
}

const mockState: {
  docs: Map<string, MockDoc>
  inserts: number
  deletes: number
  queryRequests: Array<Record<string, unknown>>
  queryResponse: Record<string, unknown> | null
  failQuery: boolean
  seenApiKeys: string[]
  nextId: number
} = {
  docs: new Map(),
  inserts: 0,
  deletes: 0,
  queryRequests: [],
  queryResponse: null,
  failQuery: false,
  seenApiKeys: [],
  nextId: 1,
}

function resetMockState(): void {
  mockState.docs = new Map()
  mockState.inserts = 0
  mockState.deletes = 0
  mockState.queryRequests = []
  mockState.queryResponse = null
  mockState.failQuery = false
  mockState.seenApiKeys = []
  mockState.nextId = 1
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.end(body)
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim().length === 0) return {}
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return {}
  }
}

let mockServer: Server
let mockBaseUrl: string
const originalEnv = {
  LIGHTRAG_BASE_URL: process.env.LIGHTRAG_BASE_URL,
  LIGHTRAG_API_KEY: process.env.LIGHTRAG_API_KEY,
  WORKING_PLANE_RAG_ENABLED: process.env.WORKING_PLANE_RAG_ENABLED,
  WORKING_PLANE_RAG_QUERY_TIMEOUT_MS: process.env.WORKING_PLANE_RAG_QUERY_TIMEOUT_MS,
}

beforeAll(async () => {
  mockServer = createServer(async (req, res) => {
    const apiKey = req.headers['x-api-key']
    mockState.seenApiKeys.push(typeof apiKey === 'string' ? apiKey : '')
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        status: 'healthy',
        pipeline_busy: false,
        configuration: { llm_model: 'mock-llm', embedding_model: 'mock-embedding' },
      })
      return
    }
    if (req.method === 'POST' && url.pathname === '/documents/text') {
      const body = await readJsonBody(req)
      const filePath = String(body.file_source ?? '').split('/').pop() ?? ''
      if ([...mockState.docs.values()].some((doc) => doc.file_path === filePath)) {
        sendJson(res, 409, { detail: `Document storage already contains '${filePath}'` })
        return
      }
      const id = `doc-${mockState.nextId}`
      const trackId = `insert_${mockState.nextId}`
      mockState.nextId += 1
      mockState.inserts += 1
      mockState.docs.set(id, {
        id,
        file_path: filePath,
        status: 'processed',
        error_msg: null,
        track_id: trackId,
        chunks_count: 1,
      })
      sendJson(res, 200, { status: 'success', message: 'ok', track_id: trackId })
      return
    }
    if (req.method === 'POST' && url.pathname === '/documents/paginated') {
      const docs = [...mockState.docs.values()]
      sendJson(res, 200, {
        documents: docs,
        pagination: {
          page: 1,
          page_size: 200,
          total_count: docs.length,
          total_pages: 1,
          has_next: false,
          has_prev: false,
        },
        status_counts: { all: docs.length },
      })
      return
    }
    if (req.method === 'DELETE' && url.pathname === '/documents/delete_document') {
      const body = await readJsonBody(req)
      const ids = Array.isArray(body.doc_ids) ? body.doc_ids.map(String) : []
      for (const id of ids) {
        if (mockState.docs.delete(id)) mockState.deletes += 1
      }
      sendJson(res, 200, { status: 'deletion_started', message: 'ok' })
      return
    }
    if (req.method === 'POST' && url.pathname === '/query') {
      const body = await readJsonBody(req)
      mockState.queryRequests.push(body)
      if (mockState.failQuery) {
        sendJson(res, 500, { detail: 'mock query failure' })
        return
      }
      const response =
        mockState.queryResponse ??
        {
          response: '这是 LightRAG 生成的回答。',
          references: [],
          response_time: 0.12,
          llm_generated: true,
        }
      sendJson(res, 200, response)
      return
    }
    sendJson(res, 404, { detail: 'not found' })
  })
  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve))
  const address = mockServer.address()
  if (address === null || typeof address === 'string') throw new Error('mock server listen failed')
  mockBaseUrl = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => mockServer.close(() => resolve()))
  process.env.LIGHTRAG_BASE_URL = originalEnv.LIGHTRAG_BASE_URL
  process.env.LIGHTRAG_API_KEY = originalEnv.LIGHTRAG_API_KEY
  process.env.WORKING_PLANE_RAG_ENABLED = originalEnv.WORKING_PLANE_RAG_ENABLED
  process.env.WORKING_PLANE_RAG_QUERY_TIMEOUT_MS = originalEnv.WORKING_PLANE_RAG_QUERY_TIMEOUT_MS
  rmSync(testHome, { recursive: true, force: true })
})

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let publicDocId: string
let privateDocId: string
let publicTaskId: string

async function seedWorkspace(): Promise<void> {
  const project = await createProject({ name: 'RAG 项目' })
  projectId = project.id
  const publicDoc = await createDocument(
    {
      scope: 'project',
      projectId,
      title: 'RAG 选型文档',
      body: 'Working Plane 的 RAG 结论：选型 LightRAG，嵌入使用 Ollama nomic-embed-text。',
    },
    'u1',
  )
  publicDocId = publicDoc.id
  const privateDoc = await createDocument(
    { scope: 'workspace', title: '私有文档', body: '私密内容不可进入共享索引 SECRET_DOC', visibility: 'private' },
    'u1',
  )
  privateDocId = privateDoc.id
  const publicTask = await createTask(
    { title: 'RAG 实施任务', notes: '实现 LightRAG 检索与引用溯源', projectId },
    'u1',
  )
  publicTaskId = publicTask.id
  const privateTask = await createTask(
    { title: '私有任务', notes: 'SECRET_TASK 不应进入索引', visibility: 'private' },
    'u1',
  )
  await createMemo({
    taskId: publicTask.id,
    title: '公开备忘录',
    body: '备忘录：RAG 引用必须映射回 workingplane:// URI。',
    actor: { kind: 'human', name: 'Alice', modelId: null },
  })
  await createMemo({
    taskId: privateTask.id,
    title: '私有备忘录',
    body: 'SECRET_MEMO 不应进入索引',
    actor: { kind: 'human', name: 'Alice', modelId: null },
  })
  await createResearch({ title: 'Dify 调研报告', body: '# Dify 调研报告\n\nRAG 可先行实施，使用 LightRAG。' })
  writeFileSync(
    join(runtime.dataDir, 'Stage', 'step-rag-test.md'),
    '# Step RAG 测试阶段\n\n阶段总结内容：检索与引用溯源。',
    'utf8',
  )
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'ws'), {
    workspaceId: 'ws-rag-test',
    name: 'RAG Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  workspaceId = runtime.workspaceId
  resetMockState()
  process.env.LIGHTRAG_BASE_URL = mockBaseUrl
  process.env.LIGHTRAG_API_KEY = 'test-key'
  process.env.WORKING_PLANE_RAG_ENABLED = '1'
  process.env.WORKING_PLANE_RAG_QUERY_TIMEOUT_MS = '5000'
  await seedWorkspace()
})

afterEach(() => {
  delete process.env.LIGHTRAG_BASE_URL
  delete process.env.LIGHTRAG_API_KEY
  delete process.env.WORKING_PLANE_RAG_ENABLED
  delete process.env.WORKING_PLANE_RAG_QUERY_TIMEOUT_MS
})

describe('RAG shared sources', () => {
  it('collects only workspace-visible knowledge assets and stable URIs', async () => {
    const sources = await collectSharedRagSources()
    const kinds = new Set(sources.map((source) => source.kind))
    expect(kinds).toEqual(new Set(['document', 'research', 'stage', 'memo', 'task']))
    const titles = sources.map((source) => source.title)
    expect(titles).toContain('RAG 选型文档')
    expect(titles).toContain('Dify 调研报告')
    expect(titles).toContain('Step RAG 测试阶段')
    expect(titles).toContain('公开备忘录')
    expect(titles).toContain('RAG 实施任务')
    // private 文档 / 任务及其 Memo 不进入共享索引。
    expect(titles).not.toContain('私有文档')
    expect(titles).not.toContain('私有任务')
    expect(titles).not.toContain('私有备忘录')
    expect(sources.every((source) => !source.body.includes('SECRET_'))).toBe(true)
    expect(sources.every((source) => source.uri.startsWith(`workingplane://workspace/${workspaceId}/`))).toBe(true)
    const doc = sources.find((source) => source.title === 'RAG 选型文档')
    expect(doc?.uri).toBe(`workingplane://workspace/${workspaceId}/document/${publicDocId}`)
    expect(doc?.projectId).toBe(projectId)
    expect(sources.find((source) => source.kind === 'memo')?.uri).toContain(`/task/${publicTaskId}/memo/`)
  })
})

describe('RAG index sync', () => {
  it('syncs incrementally, resolves statuses, updates changed docs, removes deleted docs and supports force rebuild', async () => {
    const first = await syncRagIndex()
    expect(first.total).toBe(5)
    expect(first.failed).toBe(0)
    expect(first.indexed + first.queued).toBe(5)
    expect(mockState.inserts).toBe(5)
    expect(mockState.seenApiKeys.every((key) => key === 'test-key')).toBe(true)

    const statusAfterFirst = await getRagStatus()
    expect(statusAfterFirst.enabled).toBe(true)
    expect(statusAfterFirst.available).toBe(true)
    expect(statusAfterFirst.total).toBe(5)
    expect(statusAfterFirst.indexed).toBe(5)
    expect(statusAfterFirst.pending).toBe(0)
    expect(statusAfterFirst.failed).toBe(0)
    expect(statusAfterFirst.baseUrl).toBe(mockBaseUrl)
    expect(statusAfterFirst.entries.every((entry) => entry.lightragDocId !== null)).toBe(true)

    // 无变更：不重复调用 /documents/text。
    const second = await syncRagIndex()
    expect(second.unchanged).toBe(5)
    expect(second.indexed).toBe(5)
    expect(mockState.inserts).toBe(5)

    // 内容变更：删除旧文档 + 插入新文档。
    await updateDocument(publicDocId, { body: '更新后的 RAG 内容：引用必须可追溯。' }, 'u1')
    const third = await syncRagIndex()
    expect(third.failed).toBe(0)
    expect(mockState.inserts).toBe(6)
    expect(mockState.deletes).toBe(1)
    expect(mockState.docs.size).toBe(5)

    // 删除来源：从 LightRAG 移除对应文档并递减总数。
    await deleteDocument(privateDocId)
    await deleteDocument(publicDocId)
    const fourth = await syncRagIndex()
    expect(fourth.removed).toBe(1)
    expect(fourth.total).toBe(4)
    expect(mockState.docs.size).toBe(4)

    // force：全部删除重建。
    const deletesBefore = mockState.deletes
    const insertsBefore = mockState.inserts
    const forced = await syncRagIndex({ force: true })
    expect(forced.total).toBe(4)
    expect(forced.failed).toBe(0)
    expect(mockState.deletes - deletesBefore).toBe(4)
    expect(mockState.inserts - insertsBefore).toBe(4)
    expect(mockState.docs.size).toBe(4)
  })

  it('reports disabled/unavailable status and refuses sync when LightRAG is unreachable', async () => {
    process.env.WORKING_PLANE_RAG_ENABLED = '0'
    const disabled = await getRagStatus()
    expect(disabled.enabled).toBe(false)
    expect(disabled.available).toBe(false)
    expect(disabled.reason).toContain('禁用')
    await expect(syncRagIndex()).rejects.toThrow('RAG 未启用')

    process.env.WORKING_PLANE_RAG_ENABLED = '1'
    process.env.LIGHTRAG_BASE_URL = 'http://127.0.0.1:1'
    const unavailable = await getRagStatus()
    expect(unavailable.available).toBe(false)
    expect(unavailable.reason).toContain('LightRAG')
    await expect(syncRagIndex()).rejects.toThrow('LightRAG 服务不可用')
  })
})

describe('RAG search', () => {
  it('queries LightRAG, maps references back to workingplane URIs and filters unknown references', async () => {
    await syncRagIndex()
    const docEntry = (await getRagStatus()).entries.find((entry) => entry.title === 'RAG 选型文档')
    expect(docEntry).toBeDefined()
    mockState.queryResponse = {
      response: 'RAG 结论是选型 LightRAG。',
      references: [
        {
          reference_id: '1',
          file_path: docEntry?.fileSource,
          content: ['选型 LightRAG，嵌入使用 Ollama nomic-embed-text。'],
        },
        { reference_id: '2', file_path: 'unknown-file.md', content: ['未知来源'] },
      ],
      response_time: 0.25,
      llm_generated: true,
    }

    const result = await searchRag('RAG 选型结论是什么？', { limit: 4 })
    expect(result.usedLightRag).toBe(true)
    expect(result.fallbackReason).toBeNull()
    expect(result.answer).toContain('LightRAG')
    expect(result.mode).toBe('mix')
    expect(result.citations).toHaveLength(1)
    expect(result.citations[0]?.uri).toBe(
      `workingplane://workspace/${workspaceId}/document/${publicDocId}`,
    )
    expect(result.citations[0]?.title).toBe('RAG 选型文档')
    expect(result.citations[0]?.snippet).toContain('LightRAG')
    expect(result.responseTimeMs).toBe(250)
    expect(mockState.queryRequests).toHaveLength(1)
    expect(mockState.queryRequests[0]?.mode).toBe('mix')
    expect(mockState.queryRequests[0]?.include_chunk_content).toBe(true)
    expect(mockState.queryRequests[0]?.chunk_top_k).toBe(4)
  })

  it('falls back to local keyword search when LightRAG is unavailable, query fails, or index is empty', async () => {
    // 尚未同步（索引为空）→ 回退关键词检索。
    const noIndex = await searchRag('LightRAG 选型')
    expect(noIndex.usedLightRag).toBe(false)
    expect(noIndex.fallbackReason).toContain('尚未同步')
    expect(noIndex.citations.some((citation) => citation.title === 'RAG 选型文档')).toBe(true)
    expect(noIndex.citations.every((citation) => !citation.title.includes('私有'))).toBe(true)

    // 查询失败 → 回退关键词检索。
    await syncRagIndex()
    mockState.failQuery = true
    const failedQuery = await searchRag('LightRAG 选型')
    expect(failedQuery.usedLightRag).toBe(false)
    expect(failedQuery.fallbackReason).toContain('LightRAG 查询失败')
    expect(failedQuery.citations.length).toBeGreaterThan(0)

    // 服务不可用 → 回退关键词检索。
    process.env.LIGHTRAG_BASE_URL = 'http://127.0.0.1:1'
    const offline = await searchRag('LightRAG 选型')
    expect(offline.usedLightRag).toBe(false)
    expect(offline.fallbackReason).toContain('LightRAG 不可用')
    expect(offline.citations[0]?.uri).toContain('/document/')
  })

  it('uses filtered keyword search for project-restricted Agent tokens and bypasses shared LightRAG', async () => {
    await syncRagIndex()
    mockState.queryRequests = []
    const restricted = await searchRag('LightRAG 选型', { allowedProjectIds: ['other-project'] })
    expect(restricted.usedLightRag).toBe(false)
    expect(restricted.fallbackReason).toContain('项目受限')
    expect(mockState.queryRequests).toHaveLength(0)
    expect(restricted.citations.some((citation) => citation.title === 'RAG 选型文档')).toBe(false)
    // 工作区级（projectId=null）的 Research/Stage 仍可命中。
    expect(restricted.citations.some((citation) => citation.kind === 'research')).toBe(true)
    expect(restricted.citations.every((citation) => citation.projectId === null)).toBe(true)

    const allowed = await searchRag('LightRAG 选型', { allowedProjectIds: [projectId] })
    expect(allowed.usedLightRag).toBe(false)
    expect(allowed.citations.some((citation) => citation.title === 'RAG 选型文档')).toBe(true)
  })

  it('rejects empty queries', async () => {
    await expect(searchRag('   ')).rejects.toThrow('检索问题不能为空')
  })
})
