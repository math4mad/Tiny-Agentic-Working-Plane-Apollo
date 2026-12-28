import { createServer, type Server } from 'node:http'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-linear-p1-platform-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import {
  createAutomation,
  deleteAutomation,
  getAutomation,
  tickAutomations,
  triggerTaskEventAutomations,
  triggerWebhookAutomation,
  updateAutomation,
} from '../../server/automations'
import {
  getEffectiveAgentGuidance,
  getWorkspaceGuidance,
  updateAgentGuidance,
} from '../../server/agentGuidance'
import {
  createMcpConnector,
  createMcpConnectorTools,
  deleteMcpConnector,
  listMcpConnectors,
  probeMcpConnector,
  updateMcpConnector,
} from '../../server/mcpConnectors'
import {
  addDocumentComment,
  createDocument,
  deleteDocument,
  getDocumentByShareToken,
  listDocumentVersions,
  listDocuments,
  rotateDocumentShareToken,
  updateDocument,
} from '../../server/documents'
import { listOutgoingLinks, rebuildLinksIndex } from '../../server/contextLinks'
import { documentEntityUri, taskEntityUri } from '../../src/domain/workingPlaneUri'
import type { AgentRunResult } from '../../server/agent/runtime'

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

const fakeRunResult = (overrides: Partial<AgentRunResult> = {}): AgentRunResult => ({
  runId: 'run-1',
  taskId: projectId,
  role: 'research',
  model: 'fake-model',
  text: 'ok',
  durationMs: 1,
  inputTokens: null,
  outputTokens: null,
  memo: null,
  submission: null,
  review: null,
  changedFiles: [],
  previousRunId: null,
  context: {
    taskId: projectId,
    workspaceId,
    memoCount: 0,
    submissionCount: 0,
    reviewCount: 0,
    contextMapEntries: 0,
    researchCount: 0,
    researchIncluded: 0,
    relatedCount: 0,
    relatedIncluded: 0,
    truncated: false,
    promptChars: 0,
  },
  ...overrides,
})

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  workspaceId = `ws-p1-platform-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'P1 Platform Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  projectId = (await createProject({ name: 'Platform Project' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('P1-3 Automations', () => {
  it('validates, schedules, triggers task events and webhooks with injected runner', async () => {
    await expect(
      createAutomation(
        {
          name: 'Bad cron',
          trigger: { type: 'schedule', cron: 'not cron', timezone: 'UTC' },
          instructions: 'do it',
        },
        'u1',
      ),
    ).rejects.toThrow('cron')

    const schedule = await createAutomation(
      {
        name: 'Weekday research',
        projectId,
        enabled: true,
        trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Asia/Shanghai' },
        role: 'research',
        instructions: 'Summarize risks',
        capabilities: { allowedTools: ['read_file'], approvalPolicy: 'deny_high_risk' },
      },
      'u1',
    )
    const calls: Array<Record<string, unknown>> = []
    const runner = async (input: Record<string, unknown>) => {
      calls.push(input)
      return fakeRunResult({ runId: `run-${calls.length}` })
    }
    const now = new Date('2026-01-05T01:00:00.000Z') // Monday 09:00 Shanghai
    const first = await tickAutomations(now, { runner: runner as never })
    expect(first.triggered).toEqual([schedule.id])
    expect(calls[0].automationId).toBe(schedule.id)
    expect(calls[0].projectId).toBe(projectId)
    expect(String(calls[0].extraInstructions)).toContain('[automation:')
    const stored = await getAutomation(schedule.id)
    expect(stored?.lastRunId).toBe('run-1')
    const second = await tickAutomations(now, { runner: runner as never })
    expect(second.triggered).toEqual([])

    const disabled = await updateAutomation(schedule.id, { enabled: false, expectedVersion: 1 })
    expect(disabled.enabled).toBe(false)
    await expect(
      updateAutomation(schedule.id, { enabled: true, expectedVersion: 1 }),
    ).rejects.toThrow('版本冲突')

    const taskEvent = await createAutomation(
      {
        name: 'On review',
        projectId,
        enabled: true,
        trigger: {
          type: 'task_event',
          event: 'status_changed',
          filters: { toStatus: 'review', projectId },
        },
        role: 'research',
        instructions: 'Review incoming change',
      },
      'u1',
    )
    const task = await createTask({ title: 'Needs review', projectId }, 'u1')
    const eventResult = await triggerTaskEventAutomations(
      { type: 'status_changed', task: { ...task, status: 'review' }, fromStatus: 'in_progress', toStatus: 'review' },
      { runner: runner as never },
    )
    expect(eventResult.triggered).toEqual([taskEvent.id])
    expect(calls.at(-1)?.taskId).toBe(task.id)

    const webhook = await createAutomation(
      {
        name: 'Webhook intake',
        projectId,
        enabled: true,
        trigger: { type: 'webhook', secret: 'super-secret-123' },
        role: 'research',
        instructions: 'Process webhook',
      },
      'u1',
    )
    await expect(triggerWebhookAutomation(webhook.id, 'wrong-secret')).rejects.toThrow('secret')
    await triggerWebhookAutomation(webhook.id, 'super-secret-123', { hello: 'world' }, {
      runner: runner as never,
    })
    expect(String(calls.at(-1)?.extraInstructions)).toContain('hello')

    await deleteAutomation(webhook.id)
    expect(await getAutomation(webhook.id)).toBeNull()
  })
})

describe('P1-5 Agent guidance', () => {
  it('keeps version history and lets project guidance override workspace', async () => {
    const ws1 = await updateAgentGuidance({ scope: 'workspace', body: 'Workspace rule v1', updatedBy: 'admin' })
    expect(ws1.version).toBe(1)
    const project = await updateAgentGuidance({
      scope: 'project',
      projectId,
      body: 'Project rule v1',
      updatedBy: 'admin',
    })
    expect(project.projectId).toBe(projectId)
    const effective = await getEffectiveAgentGuidance(projectId)
    expect(effective.source).toBe('project')
    expect(effective.body).toBe('Project rule v1')

    const ws2 = await updateAgentGuidance({
      scope: 'workspace',
      body: 'Workspace rule v2',
      updatedBy: 'admin',
      expectedVersion: 1,
    })
    expect(ws2.version).toBe(2)
    expect((await getWorkspaceGuidance())?.history).toHaveLength(1)
    await expect(
      updateAgentGuidance({ scope: 'workspace', body: 'conflict', updatedBy: 'admin', expectedVersion: 1 }),
    ).rejects.toThrow('版本冲突')
    expect((await getEffectiveAgentGuidance(null)).body).toBe('Workspace rule v2')
  })
})

describe('P1-5 MCP connectors', () => {
  let server: Server
  let port = 0

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as {
        id?: number
        method?: string
        params?: Record<string, unknown>
      }
      if (body.method?.startsWith('notifications/')) {
        res.statusCode = 202
        res.end()
        return
      }
      let result: unknown = {}
      if (body.method === 'initialize') {
        result = { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'mock', version: '1' } }
      } else if (body.method === 'tools/list') {
        result = {
          tools: [
            { name: 'list_docs', description: 'List docs', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
            { name: 'delete_doc', description: 'Delete doc', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } },
            { name: 'echo', description: 'Echo', inputSchema: { type: 'object' } },
          ],
        }
      } else if (body.method === 'tools/call') {
        result = {
          content: [{ type: 'text', text: `called ${String(body.params?.name)} ${JSON.stringify(body.params?.arguments)}` }],
        }
      }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    port = typeof address === 'object' && address !== null ? address.port : 0
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('manages connectors, probes tools, enforces allowlist/readOnly/approval and bridges tools', async () => {
    await expect(
      createMcpConnector({ name: 'Bad', url: 'http://example.com/mcp', allowedTools: [] }, 'u1'),
    ).rejects.toThrow('https')
    const connector = await createMcpConnector(
      {
        name: 'Docs source',
        url: `http://127.0.0.1:${port}/mcp`,
        allowedTools: ['list_docs', 'delete_doc', 'echo'],
        readOnly: true,
        enabled: true,
        allowedRoles: ['plan'],
      },
      'u1',
    )
    expect(await listMcpConnectors()).toHaveLength(1)
    const probe = await probeMcpConnector(connector)
    expect(probe.allowed).toEqual(['list_docs'])
    expect(probe.denied.map((item) => item.name).sort()).toEqual(['delete_doc', 'echo'])

    const runtimeTools = await createMcpConnectorTools({ role: 'plan', actorName: 'Tester' })
    expect(runtimeTools.connectorIds).toEqual([connector.id])
    expect(Object.keys(runtimeTools.tools)).toHaveLength(1)
    const tool = Object.values(runtimeTools.tools)[0] as {
      execute?: (input: Record<string, unknown>) => Promise<unknown>
    }
    const result = await tool.execute?.({ query: 'abc' })
    expect(String(result)).toContain('called list_docs')
    expect(String(result)).toContain('abc')

    const codingTools = await createMcpConnectorTools({ role: 'coding' })
    expect(Object.keys(codingTools.tools)).toHaveLength(0)

    const relaxed = await updateMcpConnector(connector.id, {
      readOnly: false,
      approvalPolicy: 'deny_high_risk',
      expectedVersion: 1,
    })
    expect(relaxed.version).toBe(2)
    const probe2 = await probeMcpConnector(relaxed)
    expect(probe2.allowed).toContain('list_docs')
    expect(probe2.denied.find((item) => item.name === 'delete_doc')?.reason).toBe('approval_denied')

    const withEcho = await updateMcpConnector(connector.id, {
      readOnly: false,
      approvalPolicy: 'inherit',
    })
    const probe3 = await probeMcpConnector(withEcho)
    expect(probe3.allowed).toEqual(['list_docs', 'delete_doc', 'echo'])

    await deleteMcpConnector(connector.id)
    expect(await listMcpConnectors()).toHaveLength(0)
  })
})

describe('P1-7 Documents', () => {
  it('supports nesting, versions, comments, share tokens, permissions and context links', async () => {
    const root = await createDocument(
      {
        scope: 'project',
        projectId,
        title: 'Design Doc',
        body: '# Design\n\n',
        templateId: 'spec',
        tags: ['design'],
      },
      'u1',
    )
    const child = await createDocument(
      { scope: 'project', projectId, parentId: root.id, title: 'Child Doc', body: 'child' },
      'u2',
    )
    await expect(
      createDocument(
        { scope: 'workspace', parentId: root.id, title: 'Cross scope child' },
        'u1',
      ),
    ).rejects.toThrow('同一作用域')
    await expect(
      updateDocument(child.id, { parentId: child.id }, 'u2'),
    ).rejects.toThrow('自己')

    const task = await createTask({ title: 'Doc mention target', projectId }, 'u1')
    const uri = taskEntityUri(workspaceId, task.id)
    const updated = await updateDocument(
      root.id,
      { body: `See ${uri} for details`, expectedVersion: 1 },
      'u1',
    )
    expect(updated.version).toBe(2)
    const versions = await listDocumentVersions(root.id)
    expect(versions.map((version) => version.version)).toEqual([2, 1])
    await expect(
      updateDocument(root.id, { title: 'Conflict', expectedVersion: 1 }, 'u1'),
    ).rejects.toThrow('版本冲突')

    const commented = await addDocumentComment(root.id, {
      authorId: 'u2',
      authorName: 'Bob',
      body: 'Looks good',
    })
    expect(commented.comments[0].body).toBe('Looks good')
    await expect(
      addDocumentComment(root.id, { authorId: 'u2', authorName: 'Bob', body: ' ' }),
    ).rejects.toThrow('评论内容不能为空')

    const byToken = await getDocumentByShareToken(root.shareToken)
    expect(byToken?.id).toBe(root.id)
    const rotated = await rotateDocumentShareToken(root.id, 'u1')
    expect(rotated.shareToken).not.toBe(root.shareToken)
    expect(await getDocumentByShareToken(root.shareToken)).toBeNull()
    expect((await getDocumentByShareToken(rotated.shareToken))?.id).toBe(root.id)

    await rebuildLinksIndex()
    const outgoing = await listOutgoingLinks(documentEntityUri(workspaceId, root.id))
    expect(outgoing.map((link) => link.toUri)).toContain(uri)

    await deleteDocument(root.id)
    expect((await listDocuments()).map((doc) => doc.id)).toEqual([child.id])
    expect((await listDocuments())[0].parentId).toBeNull()
  })
})
