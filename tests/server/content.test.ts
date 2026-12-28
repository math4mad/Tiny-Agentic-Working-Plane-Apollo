/**
 * 站内固定内容 /content 与 References 网页上下文抓取测试：
 * - 动态 origin 链接、workingplane:// 链接改写、Markdown 索引与实体内容；
 * - private 任务 / 文档可见性、Agent Token 项目范围过滤；
 * - 参考资料网页抓取（HTML → Markdown 快照、标题、失败状态、更新 URL 失效、删除清理）。
 */
import { createServer, type Server } from 'node:http'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-content-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { createMemo } from '../../server/activity'
import { createDocument } from '../../server/documents'
import { buildContentIndexMarkdown, buildContentMarkdown, requestOrigin } from '../../server/content'
import { clipReference } from '../../server/referenceClip'
import {
  createReference,
  deleteReference,
  readReferenceSnapshot,
  updateReference,
} from '../../server/references'
import { createResearch } from '../../server/research'
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createTask } from '../../server/tasks'
import { createProject } from '../../server/workspaceOrg'
import type { ContentAccessContext } from '../../server/content'
import type { PublicAgent } from '../../server/agents'
import type { PublicUser } from '../../server/auth'
import type { IncomingMessage } from 'node:http'
import { documentEntityUri, taskEntityUri } from '../../src/domain/workingPlaneUri'

let mockPageServer: Server
let mockPageBase: string
let mockPageClosed = false

beforeAll(async () => {
  mockPageServer = createServer((req, res) => {
    if (req.url === '/article') {
      res.statusCode = 200
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(`<!doctype html><html><head><title>Mock 文章 &amp; 标题</title><style>.x{}</style></head>
        <body><nav>不应出现</nav><article>
          <h1>Mock 网页上下文</h1>
          <p>这是用于测试的正文，包含 <a href="/ref">相对链接</a> 与 <strong>粗体</strong>。</p>
          <ul><li>要点一</li><li>要点二</li></ul>
        </article><script>console.log('x')</script></body></html>`)
      return
    }
    if (req.url === '/redirect') {
      res.statusCode = 302
      res.setHeader('location', '/article')
      res.end()
      return
    }
    if (req.url === '/plain') {
      res.statusCode = 200
      res.setHeader('content-type', 'text/markdown; charset=utf-8')
      res.end('# 纯 Markdown\n\n这是 text/markdown 正文内容。')
      return
    }
    if (req.url === '/binary') {
      res.statusCode = 200
      res.setHeader('content-type', 'application/pdf')
      res.end('%PDF-1.4')
      return
    }
    res.statusCode = 404
    res.setHeader('content-type', 'text/html')
    res.end('<html><body>not found</body></html>')
  })
  await new Promise<void>((resolve) => mockPageServer.listen(0, '127.0.0.1', resolve))
  const address = mockPageServer.address()
  if (address === null || typeof address === 'string') throw new Error('mock page server failed')
  mockPageBase = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => mockPageServer.close(() => resolve()))
  rmSync(testHome, { recursive: true, force: true })
})

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let access: ContentAccessContext

function fakeUser(id: string): PublicUser {
  return {
    id,
    username: id,
    name: id,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member',
    disabledAt: null,
  }
}

function fakeAgent(overrides: Partial<PublicAgent> = {}): PublicAgent {
  return {
    id: 'agent-1',
    name: 'Test Agent',
    modelId: null,
    description: '',
    scopes: ['TASKS_READ', 'WORKSPACE_READ', 'TASKS_WRITE', 'WORKSPACE_WRITE', 'ACTIVITY_READ', 'ACTIVITY_WRITE', 'REPO_READ'],
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
    ...overrides,
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  runtime = await initWorkspaceData(join(testHome, 'ws'), {
    workspaceId: 'ws-content-test',
    name: 'Content Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  workspaceId = runtime.workspaceId
  const project = await createProject({ name: '内容项目' })
  projectId = project.id
  access = { user: fakeUser('u1'), agent: null, workspaceId }
})

afterEach(() => {
  mockPageClosed = false
  void mockPageClosed
})

describe('site content rendering', () => {
  it('renders dynamic origin links, task notes, activity and rewrites workingplane links', async () => {
    const doc = await createDocument(
      { scope: 'project', projectId, title: '设计文档', body: '文档正文内容' },
      'u1',
    )
    const task = await createTask(
      {
        title: '实现 RAG',
        notes: `参考 [设计](${documentEntityUri(workspaceId, doc.id)}) 与任务 ${taskEntityUri(workspaceId, 'placeholder')}`,
        projectId,
        tags: ['Feature'],
      },
      'u1',
    )
    await createMemo({
      taskId: task.id,
      title: '调研备忘',
      body: '备忘录正文：关注固定站内内容。',
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })

    const rendered = await buildContentMarkdown('task', task.id, 'http://127.0.0.1:8000', access)
    expect(rendered.title).toBe('实现 RAG')
    expect(rendered.uri).toBe(taskEntityUri(workspaceId, task.id))
    expect(rendered.markdown).toContain('# 实现 RAG')
    expect(rendered.markdown).toContain(`http://127.0.0.1:8000/content/task/${task.id}`)
    expect(rendered.markdown).toContain(`http://127.0.0.1:8000/content/document/${doc.id}`)
    expect(rendered.markdown).toContain('## 任务备注')
    expect(rendered.markdown).toContain('## 备忘录（Memo）')
    expect(rendered.markdown).toContain('备忘录正文：关注固定站内内容。')
    // 用不同服务器地址渲染，链接动态变化
    const renderedOther = await buildContentMarkdown('task', task.id, 'http://127.0.0.1:4000', access)
    expect(renderedOther.markdown).toContain(`http://127.0.0.1:4000/content/task/${task.id}`)
    expect(renderedOther.markdown).not.toContain('http://127.0.0.1:8000')

    const docRendered = await buildContentMarkdown('document', doc.id, 'http://127.0.0.1:4000', access)
    expect(docRendered.markdown).toContain('文档正文内容')
    expect(docRendered.markdown).toContain(`http://127.0.0.1:4000/content/document/${doc.id}`)
  })

  it('renders index with dynamic links and filters private tasks/documents and agent project scope', async () => {
    const publicTask = await createTask({ title: '公开任务', notes: '公开备注', projectId }, 'u1')
    const privateTask = await createTask(
      { title: '私有任务', notes: 'SECRET_PRIVATE', visibility: 'private' },
      'u1',
    )
    const privateDoc = await createDocument(
      { scope: 'workspace', title: '私有文档', body: 'SECRET_DOC', visibility: 'private' },
      'u1',
    )
    const otherProject = await createProject({ name: '其他项目' })
    const otherTask = await createTask(
      { title: '其他项目任务', notes: '其他项目内容', projectId: otherProject.id },
      'u1',
    )
    await createResearch({ title: '调研报告', body: '# 调研报告\n\n报告正文' })
    writeFileSync(
      join(runtime.dataDir, 'Stage', 'step-content.md'),
      '# Step Content 阶段\n\n阶段正文',
      'utf8',
    )
    const ref = await createReference(
      { projectId, content: 'Mock 参考', url: `${mockPageBase}/article` },
      'u1',
    )

    const index = await buildContentIndexMarkdown('http://127.0.0.1:8000', access)
    expect(index).toContain('# Working Plane 内容索引')
    expect(index).toContain('http://127.0.0.1:8000')
    expect(index).toContain(`http://127.0.0.1:8000/content/task/${publicTask.id}`)
    expect(index).toContain(`http://127.0.0.1:8000/content/document/${privateDoc.id}`) // owner 可见
    expect(index).toContain('http://127.0.0.1:8000/content/reference/' + ref.id)
    expect(index).toContain('调研报告')
    expect(index).toContain('step-content.md')
    expect(index).toContain('其他项目任务')

    // 另一普通成员看不到 private 任务 / 文档。
    const otherAccess: ContentAccessContext = {
      user: fakeUser('u2'),
      agent: null,
      workspaceId,
    }
    const otherIndex = await buildContentIndexMarkdown('http://127.0.0.1:8000', otherAccess)
    expect(otherIndex).not.toContain('私有任务')
    expect(otherIndex).not.toContain('私有文档')
    expect(otherIndex).not.toContain('SECRET_')

    // 项目受限 Agent Token 只看到指定项目内容（workspace 级文档/研究/阶段仍可见；other project 被过滤）。
    const scopedAgent = fakeAgent({ allowedProjectIds: [projectId] })
    const agentAccess: ContentAccessContext = { user: null, agent: scopedAgent, workspaceId }
    const agentIndex = await buildContentIndexMarkdown('http://127.0.0.1:4000', agentAccess)
    expect(agentIndex).toContain('公开任务')
    expect(agentIndex).not.toContain('其他项目任务')
    expect(agentIndex).not.toContain('私有任务')
    await expect(
      buildContentMarkdown('task', otherTask.id, 'http://127.0.0.1:4000', agentAccess),
    ).rejects.toThrow('无权访问')
    await expect(
      buildContentMarkdown('task', privateTask.id, 'http://127.0.0.1:4000', otherAccess),
    ).rejects.toThrow('无权访问')
  })
})

describe('reference web context clipping', () => {
  it('clips HTML to fixed in-site Markdown snapshot with dynamic content link', async () => {
    const created = await createReference(
      { projectId, content: 'Mock 参考', url: `${mockPageBase}/redirect`, note: '备注内容' },
      'u1',
    )
    expect(created.snapshot).toBeNull()
    const clipped = await clipReference(created.id)
    expect(clipped.snapshot?.status).toBe('ready')
    expect(clipped.snapshot?.title).toBe('Mock 文章 & 标题')
    expect(clipped.snapshot?.finalUrl).toBe(`${mockPageBase}/article`)
    expect(clipped.snapshot?.bytes).toBeGreaterThan(0)
    const snapshotBody = await readReferenceSnapshot(created.id)
    expect(snapshotBody).toContain('# Mock 网页上下文')
    expect(snapshotBody).toContain(`[相对链接](${mockPageBase}/ref)`)
    expect(snapshotBody).toContain('- 要点一')
    expect(snapshotBody).toContain('**粗体**')
    expect(snapshotBody).not.toContain('不应出现')
    expect(snapshotBody).not.toContain('console.log')

    const rendered = await buildContentMarkdown(
      'reference',
      created.id,
      'http://127.0.0.1:8000',
      access,
    )
    expect(rendered.markdown).toContain(`http://127.0.0.1:8000/content/reference/${created.id}`)
    expect(rendered.markdown).toContain(`原始链接：${mockPageBase}/redirect`)
    expect(rendered.markdown).toContain('## 网页上下文（固定站内内容）')
    expect(rendered.markdown).toContain('# Mock 网页上下文')

    // 更新 URL 后快照失效并清理旧文件。
    await updateReference({ id: created.id, url: `${mockPageBase}/plain` })
    expect(await readReferenceSnapshot(created.id)).toBeNull()
    const reclipped = await clipReference(created.id)
    expect(reclipped.snapshot?.status).toBe('ready')
    expect(await readReferenceSnapshot(created.id)).toContain('# 纯 Markdown')
    expect(reclipped.snapshot?.title).toBe('Mock 参考')

    await deleteReference(created.id)
    expect(await readReferenceSnapshot(created.id)).toBeNull()
  })

  it('records failed snapshot state for HTTP errors / unsupported content types', async () => {
    const missing = await createReference(
      { projectId, content: '404 页面', url: `${mockPageBase}/missing` },
      'u1',
    )
    const failed = await clipReference(missing.id)
    expect(failed.snapshot?.status).toBe('failed')
    expect(failed.snapshot?.error).toContain('HTTP 404')
    expect(await readReferenceSnapshot(missing.id)).toBeNull()
    const rendered = await buildContentMarkdown('reference', missing.id, 'http://127.0.0.1:4000', access)
    expect(rendered.markdown).toContain('抓取失败')

    const binary = await createReference(
      { projectId, content: 'PDF 文件', url: `${mockPageBase}/binary` },
      'u1',
    )
    const failedBinary = await clipReference(binary.id)
    expect(failedBinary.snapshot?.status).toBe('failed')
    expect(failedBinary.snapshot?.error).toContain('暂不支持抓取该内容类型')
  })

  it('derives request origin from request host dynamically', () => {
    const fakeReq = (host: string) =>
      ({ headers: { host }, socket: {} }) as unknown as IncomingMessage
    expect(requestOrigin(fakeReq('127.0.0.1:4000'))).toBe('http://127.0.0.1:4000')
    expect(requestOrigin(fakeReq('127.0.0.1:8000'))).toBe('http://127.0.0.1:8000')
    expect(requestOrigin(fakeReq('example.tail.ts.net:8443'))).toBe(
      'http://example.tail.ts.net:8443',
    )
  })
})
