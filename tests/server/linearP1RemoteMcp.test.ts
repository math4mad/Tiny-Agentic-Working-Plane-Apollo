import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-linear-p1-remote-mcp-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createAgentToken } from '../../server/agents'
import { handleRemoteMcpRequest } from '../../server/remoteMcp'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectA: string
let projectB: string
let taskA: string
let taskB: string

function makeReq(headers: Record<string, string>, body: unknown): IncomingMessage {
  const payload = Buffer.from(JSON.stringify(body))
  return {
    headers,
    method: 'POST',
    async *[Symbol.asyncIterator]() {
      yield payload
    },
  } as unknown as IncomingMessage
}

function makeRes(): { res: ServerResponse; status: () => number; json: () => unknown } {
  let statusCode = 200
  let text = ''
  const headers = new Map<string, unknown>()
  const res = {
    get statusCode() {
      return statusCode
    },
    set statusCode(value: number) {
      statusCode = value
    },
    setHeader(key: string, value: unknown) {
      headers.set(key.toLowerCase(), value)
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    },
  } as unknown as ServerResponse
  return {
    res,
    status: () => statusCode,
    json: () => (text.length > 0 ? JSON.parse(text) : null),
  }
}

async function callMcp(
  path: string,
  token: string | null,
  body: unknown,
): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { host: 'localhost' }
  if (token !== null) headers.authorization = `Bearer ${token}`
  const res = makeRes()
  await handleRemoteMcpRequest(
    makeReq(headers, body),
    res.res,
    new URL(`http://localhost${path}`),
    schema,
  )
  return { status: res.status(), json: res.json() }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(join(testHome, '.agentworking-plane'), { recursive: true })
  workspaceId = `ws-p1-mcp-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Remote MCP Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(
    join(testHome, '.agentworking-plane', 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Remote MCP Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectA = (await createProject({ name: 'Project A' })).id
  projectB = (await createProject({ name: 'Project B' })).id
  taskA = (await createTask({ title: 'Task A', projectId: projectA }, 'u1')).id
  taskB = (await createTask({ title: 'Task B', projectId: projectB }, 'u1')).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('P1-8 remote MCP endpoint / scoped tokens', () => {
  it('handles initialize and filters tools by scope / readOnly / readonly path', async () => {
    const full = await createAgentToken({ name: 'full' }, 'u1')
    const readOnly = await createAgentToken({ name: 'readonly', readOnly: true }, 'u1')
    const scoped = await createAgentToken(
      { name: 'scoped', scopes: ['TASKS_READ'], allowedProjectIds: [projectA] },
      'u1',
    )

    const init = await callMcp('/mcp', full.token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    })
    expect(init.status).toBe(200)
    const initResult = init.json as { result: { serverInfo: { name: string } } }
    expect(initResult.result.serverInfo.name).toBe('working-plane-remote-mcp')

    const fullTools = (await callMcp('/mcp', full.token, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    })).json as { result: { tools: Array<{ name: string }> } }
    const fullNames = fullTools.result.tools.map((tool) => tool.name)
    expect(fullNames).toContain('GetTask')
    expect(fullNames).toContain('CreateTask')
    expect(fullNames).toContain('SearchWorkspace')
    expect(fullNames).toContain('CreateDocument')
    expect(fullNames).not.toContain('Inbox')

    const readOnlyTools = (await callMcp('/mcp', readOnly.token, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/list',
    })).json as { result: { tools: Array<{ name: string }> } }
    const readOnlyNames = readOnlyTools.result.tools.map((tool) => tool.name)
    expect(readOnlyNames).toContain('GetTask')
    expect(readOnlyNames).toContain('GetInsights')
    expect(readOnlyNames).not.toContain('CreateTask')
    expect(readOnlyNames).not.toContain('CreateDocument')

    const readonlyPathTools = (await callMcp('/readonly/mcp', full.token, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/list',
    })).json as { result: { tools: Array<{ name: string }> } }
    expect(readonlyPathTools.result.tools.map((tool) => tool.name)).not.toContain('CreateTask')
    expect(readonlyPathTools.result.tools.map((tool) => tool.name)).toContain('ListTasks')

    const scopedTools = (await callMcp('/mcp', scoped.token, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/list',
    })).json as { result: { tools: Array<{ name: string }> } }
    const scopedNames = scopedTools.result.tools.map((tool) => tool.name)
    expect(scopedNames).toContain('GetTask')
    expect(scopedNames).not.toContain('CreateTask')
    expect(scopedNames).not.toContain('ListDocuments')
  })

  it('executes tools, enforces scopes, readOnly and project restriction', async () => {
    const readOnly = await createAgentToken({ name: 'readonly', readOnly: true }, 'u1')
    const restricted = await createAgentToken(
      { name: 'restricted', allowedProjectIds: [projectA] },
      'u1',
    )

    const deniedWrite = await callMcp('/mcp', readOnly.token, {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'CreateTask', arguments: { input: { title: 'Nope', projectId: projectA } } },
    })
    const deniedResult = deniedWrite.json as {
      result: { isError: boolean; content: Array<{ text: string }> }
    }
    expect(deniedResult.result.isError).toBe(true)
    expect(deniedResult.result.content[0].text).toContain('FORBIDDEN')

    const visible = await callMcp('/mcp', restricted.token, {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'GetTask', arguments: { id: taskA } },
    })
    const visibleJson = visible.json as {
      result: { isError: boolean; content: Array<{ text: string }> }
    }
    expect(visibleJson.result.isError).toBe(false)
    expect(visibleJson.result.content[0].text).toContain(taskA)

    const hidden = await callMcp('/mcp', restricted.token, {
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'GetTask', arguments: { id: taskB } },
    })
    const hiddenJson = hidden.json as { result: { content: Array<{ text: string }> } }
    expect(JSON.parse(hiddenJson.result.content[0].text).data.task).toBeNull()

    const createInB = await callMcp('/mcp', restricted.token, {
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'CreateTask', arguments: { input: { title: 'In B', projectId: projectB } } },
    })
    const createInBJson = createInB.json as {
      result: { isError: boolean; content: Array<{ text: string }> }
    }
    expect(createInBJson.result.isError).toBe(true)
    expect(createInBJson.result.content[0].text).toContain('FORBIDDEN')

    const createInA = await callMcp('/mcp', restricted.token, {
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'CreateTask', arguments: { input: { title: 'In A', projectId: projectA } } },
    })
    const createInAJson = createInA.json as {
      result: { isError: boolean; content: Array<{ text: string }> }
    }
    expect(createInAJson.result.isError).toBe(false)
    expect(createInAJson.result.content[0].text).toContain('In A')

    const search = await callMcp('/mcp', restricted.token, {
      jsonrpc: '2.0',
      id: 15,
      method: 'tools/call',
      params: { name: 'SearchWorkspace', arguments: { query: 'Task' } },
    })
    const searchJson = search.json as {
      result: { isError: boolean; content: Array<{ text: string }> }
    }
    expect(searchJson.result.isError).toBe(false)
    expect(searchJson.result.content[0].text).toContain('Task A')
    expect(searchJson.result.content[0].text).not.toContain('Task B')

    const unauthorized = await callMcp('/mcp', null, {
      jsonrpc: '2.0',
      id: 16,
      method: 'tools/list',
    })
    expect(unauthorized.status).toBe(401)
  })
})
