import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-webhooks-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { listAuditEvents } from '../../server/audit'
import {
  computeWebhookSignature,
  emitWebhookEvent,
  getWebhookEndpoint,
  listWebhookEndpoints,
  testWebhookEndpoint,
  verifyWebhookSignature,
} from '../../server/webhooks'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

interface CapturedRequest {
  url: string
  headers: Record<string, string | string[] | undefined>
  rawBody: string
  json: Record<string, any>
}

function makeUser(id: string, username: string, name: string) {
  return {
    id,
    username,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
  }
}

function fakeUserContext(userId: string): GraphQLContext {
  const users: Record<string, ReturnType<typeof makeUser>> = {
    u1: makeUser('u1', 'alice', 'Alice'),
    u2: makeUser('u2', 'bob', 'Bob'),
  }
  const user = users[userId] ?? null
  return {
    account: user,
    user,
    agent: null,
    actor: user
      ? { kind: 'human', name: user.name, modelId: null }
      : { kind: 'human', name: 'Anonymous', modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

function fakeAgentContext(): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-1',
    name: 'Triage Bot',
    modelId: null,
    description: '',
    scopes: ['TASKS_READ', 'TASKS_WRITE', 'ACTIVITY_READ', 'ACTIVITY_WRITE', 'WORKSPACE_READ', 'WORKSPACE_WRITE', 'REPO_READ'],
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
  }
  return {
    account: null,
    user: null,
    agent,
    actor: { kind: 'agent', name: agent.name, modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

async function runGql(
  source: string,
  context: GraphQLContext,
  variables: Record<string, unknown> = {},
) {
  const result = await graphql({ schema, source, contextValue: context, variableValues: variables })
  return result as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

function waitFor<T>(
  probe: () => Promise<T | null | undefined> | T | null | undefined,
  timeoutMs = 2000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs
    const tick = async (): Promise<void> => {
      try {
        const value = await probe()
        if (value !== null && value !== undefined) return resolve(value)
      } catch {
        // retry until timeout
      }
      if (Date.now() >= deadline) return reject(new Error('waitFor timed out'))
      setTimeout(() => void tick(), 20)
    }
    void tick()
  })
}

interface TestSink {
  server: Server
  url: string
  requests: CapturedRequest[]
  status: number
  delayMs: number
  slowResponses: ServerResponse[]
  close: () => Promise<void>
}

async function startSink(options: { status?: number; delayMs?: number } = {}): Promise<TestSink> {
  const requests: CapturedRequest[] = []
  const slowResponses: ServerResponse[] = []
  const sockets = new Set<import('node:net').Socket>()
  const sink = {
    requests,
    status: options.status ?? 200,
    delayMs: options.delayMs ?? 0,
    slowResponses,
  } as TestSink
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8')
      let json: Record<string, any> = {}
      try {
        json = JSON.parse(rawBody) as Record<string, any>
      } catch {
        json = {}
      }
      requests.push({ url: req.url ?? '', headers: req.headers, rawBody, json })
      const respond = (): void => {
        if (res.writableEnded) return
        res.statusCode = sink.status
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: sink.status < 400 }))
      }
      if (sink.delayMs > 0) setTimeout(respond, sink.delayMs)
      else respond()
    })
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  sink.server = server
  sink.url = `http://127.0.0.1:${address.port}/hook`
  sink.close = async () => {
    for (const res of slowResponses) res.destroy()
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  return sink
}

const createEndpointMutation = `
  mutation($input: CreateWebhookEndpointInput!) {
    createWebhookEndpoint(input: $input) {
      secret
      endpoint { id workspaceId name url events projectIds enabled createdAt updatedAt createdBy version }
    }
  }
`
const listEndpointsQuery = `
  query {
    webhookEndpoints { id workspaceId name url events projectIds enabled createdAt updatedAt createdBy version }
  }
`
const updateEndpointMutation = `
  mutation($input: UpdateWebhookEndpointInput!) {
    updateWebhookEndpoint(input: $input) { id name url events projectIds enabled version }
  }
`
const rotateSecretMutation = `
  mutation($id: ID!) {
    rotateWebhookSecret(id: $id) { secret endpoint { id version } }
  }
`
const testEndpointMutation = `
  mutation($id: ID!) {
    testWebhookEndpoint(id: $id) { ok statusCode error deliveryId eventId event durationMs testedAt }
  }
`
const deleteEndpointMutation = `
  mutation($id: ID!) { deleteWebhookEndpoint(id: $id) }
`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-webhooks-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Webhook Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const user = (id: string, username: string, name: string) => ({
    ...makeUser(id, username, name),
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({
      users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Webhook Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectId = (await createProject({ name: 'Webhook Project' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Webhook endpoint management', () => {
  it('creates/updates/deletes endpoints with one-time secret, admin permission and audit without secret', async () => {
    const owner = fakeUserContext('u1')
    const member = fakeUserContext('u2')

    const deniedList = await runGql(listEndpointsQuery, member)
    expect(deniedList.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const deniedCreate = await runGql(createEndpointMutation, member, {
      input: { name: 'Nope', url: 'https://example.com/hook', events: ['task.created'] },
    })
    expect(deniedCreate.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const agentDenied = await runGql(createEndpointMutation, fakeAgentContext(), {
      input: { name: 'Nope', url: 'https://example.com/hook', events: ['task.created'] },
    })
    expect(agentDenied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    const created = await runGql(createEndpointMutation, owner, {
      input: {
        name: '  Task Notifier ',
        url: 'https://example.com/hook',
        events: ['task.created', 'task.*'],
        projectIds: [projectId],
      },
    })
    expect(created.errors).toBeUndefined()
    const payload = created.data?.createWebhookEndpoint
    expect(payload.secret).toMatch(/^whsec_[0-9a-f]{48}$/)
    expect(payload.endpoint).toMatchObject({
      workspaceId,
      name: 'Task Notifier',
      url: 'https://example.com/hook',
      events: ['task.created', 'task.*'],
      projectIds: [projectId],
      enabled: true,
      createdBy: 'u1',
      version: 1,
    })
    expect(payload.endpoint).not.toHaveProperty('secret')
    const endpointId = payload.endpoint.id as string

    // 列表 / 查询脱敏；存储内仍保留 secret 供签名。
    const listed = await runGql(listEndpointsQuery, owner)
    expect(listed.errors).toBeUndefined()
    expect(listed.data?.webhookEndpoints).toHaveLength(1)
    expect(listed.data?.webhookEndpoints[0]).not.toHaveProperty('secret')
    expect(JSON.stringify(listed.data)).not.toContain(payload.secret)
    expect((await getWebhookEndpoint(endpointId))?.secret).toBe(payload.secret)

    // 审计不含 secret。
    const audit = await listAuditEvents({ workspaceId, action: 'webhook.created', limit: 10 })
    expect(audit.events).toHaveLength(1)
    expect(audit.events[0]).toMatchObject({
      targetType: 'webhook_endpoint',
      targetId: endpointId,
    })
    expect(JSON.stringify(audit.events)).not.toContain(payload.secret)
    expect(audit.events[0]?.detail).toContain('Task Notifier')

    // 更新（version 乐观锁）+ 启用开关。
    const updated = await runGql(updateEndpointMutation, owner, {
      input: { id: endpointId, expectedVersion: 1, name: 'Renamed Hook', enabled: false },
    })
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateWebhookEndpoint).toMatchObject({
      name: 'Renamed Hook',
      enabled: false,
      version: 2,
    })
    const conflict = await runGql(updateEndpointMutation, owner, {
      input: { id: endpointId, expectedVersion: 1, name: 'Conflict' },
    })
    expect(conflict.errors?.[0]?.message).toContain('版本冲突')
    const invalidEvent = await runGql(updateEndpointMutation, owner, {
      input: { id: endpointId, events: ['task.bogus'] },
    })
    expect(invalidEvent.errors?.[0]?.message).toContain('不支持的 Webhook 事件')

    // 轮换 secret：新 secret 返回一次，旧 secret 失效。
    const rotated = await runGql(rotateSecretMutation, owner, { id: endpointId })
    expect(rotated.errors).toBeUndefined()
    const newSecret = rotated.data?.rotateWebhookSecret.secret as string
    expect(newSecret).not.toBe(payload.secret)
    expect(rotated.data?.rotateWebhookSecret.endpoint.version).toBe(3)
    expect((await getWebhookEndpoint(endpointId))?.secret).toBe(newSecret)

    const deleted = await runGql(deleteEndpointMutation, owner, { id: endpointId })
    expect(deleted.errors).toBeUndefined()
    expect(deleted.data?.deleteWebhookEndpoint).toBe(true)
    expect(await getWebhookEndpoint(endpointId)).toBeNull()
    expect(await listWebhookEndpoints()).toHaveLength(0)

    const actions = (await listAuditEvents({ workspaceId, limit: 50 })).events.map(
      (event) => event.action,
    )
    expect(actions).toContain('webhook.created')
    expect(actions).toContain('webhook.updated')
    expect(actions).toContain('webhook.secret_rotated')
    expect(actions).toContain('webhook.deleted')
  })
})

describe('Webhook delivery, signature and filtering', () => {
  it('delivers signed payload with required headers/envelope and filters events/projects/enabled', async () => {
    const sink = await startSink()
    try {
      const created = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: {
          name: 'Sink',
          url: sink.url,
          events: ['task.created'],
          projectIds: [projectId],
        },
      })
      const endpointId = created.data?.createWebhookEndpoint.endpoint.id as string
      const secret = created.data?.createWebhookEndpoint.secret as string

      const attempts = await emitWebhookEvent({
        event: 'task.created',
        projectId,
        previousAttributes: { status: 'open' },
        data: { task: { id: 't1', title: 'Hello' }, actor: { kind: 'human', name: 'Alice' } },
      })
      expect(attempts).toHaveLength(1)
      expect(attempts[0]).toMatchObject({ ok: true, statusCode: 200, event: 'task.created' })
      expect(sink.requests).toHaveLength(1)

      const request = sink.requests[0]
      const deliveryHeader = request.headers['x-wp-delivery']
      const eventHeader = request.headers['x-wp-event']
      const signatureHeader = request.headers['x-wp-signature']
      expect(eventHeader).toBe('task.created')
      expect(typeof deliveryHeader).toBe('string')
      expect(typeof signatureHeader).toBe('string')
      expect(signatureHeader).toBe(computeWebhookSignature(secret, request.rawBody))
      expect(verifyWebhookSignature(secret, request.rawBody, signatureHeader as string)).toBe(true)
      expect(verifyWebhookSignature('whsec_wrong', request.rawBody, signatureHeader as string)).toBe(
        false,
      )

      expect(request.json).toMatchObject({
        event: 'task.created',
        workspace_id: workspaceId,
        previous_attributes: { status: 'open' },
        data: { task: { id: 't1', title: 'Hello' } },
      })
      expect(request.json.delivery_id).toBe(deliveryHeader)
      expect(typeof request.json.event_id).toBe('string')
      expect(typeof request.json.occurred_at).toBe('string')
      expect(request.json.event_id).not.toBe(request.json.delivery_id)

      // 未订阅事件不投递。
      sink.requests.length = 0
      expect(
        await emitWebhookEvent({ event: 'task.updated', projectId, data: { task: { id: 't1' } } }),
      ).toHaveLength(0)
      expect(sink.requests).toHaveLength(0)

      // 非订阅项目不投递。
      expect(
        await emitWebhookEvent({
          event: 'task.created',
          projectId: 'other-project',
          data: { task: { id: 't2' } },
        }),
      ).toHaveLength(0)
      expect(sink.requests).toHaveLength(0)

      // 禁用端点不投递。
      await runGql(updateEndpointMutation, fakeUserContext('u1'), {
        input: { id: endpointId, enabled: false },
      })
      expect(
        await emitWebhookEvent({ event: 'task.created', projectId, data: { task: { id: 't3' } } }),
      ).toHaveLength(0)
      expect(sink.requests).toHaveLength(0)

      // 通配符订阅 + 无项目限制可接收。
      const wildcard = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'Wildcard', url: sink.url, events: ['task.*'] },
      })
      const wildcardId = wildcard.data?.createWebhookEndpoint.endpoint.id as string
      expect(
        await emitWebhookEvent({ event: 'task.updated', projectId, data: { task: { id: 't4' } } }),
      ).toHaveLength(1)
      expect(sink.requests).toHaveLength(1)
      expect(sink.requests[0]?.headers['x-wp-event']).toBe('task.updated')
      await runGql(deleteEndpointMutation, fakeUserContext('u1'), { id: wildcardId })
    } finally {
      await sink.close()
    }
  })

  it('testWebhookEndpoint sends webhook.test and returns result without needing subscription', async () => {
    const sink = await startSink()
    try {
      const created = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'Test Sink', url: sink.url, events: ['task.created'] },
      })
      const endpointId = created.data?.createWebhookEndpoint.endpoint.id as string
      const secret = created.data?.createWebhookEndpoint.secret as string

      const result = await runGql(testEndpointMutation, fakeUserContext('u1'), { id: endpointId })
      expect(result.errors).toBeUndefined()
      expect(result.data?.testWebhookEndpoint).toMatchObject({
        ok: true,
        statusCode: 200,
        event: 'webhook.test',
      })
      expect(sink.requests).toHaveLength(1)
      const request = sink.requests[0]
      expect(request.headers['x-wp-event']).toBe('webhook.test')
      expect(request.headers['x-wp-signature']).toBe(
        computeWebhookSignature(secret, request.rawBody),
      )
      expect(request.json.data.message).toBe('Working Plane webhook test')
      const audit = await listAuditEvents({ workspaceId, action: 'webhook.tested', limit: 10 })
      expect(audit.events).toHaveLength(1)
      expect(JSON.stringify(audit.events)).not.toContain(secret)
    } finally {
      await sink.close()
    }
  })

  it('treats delivery failures as non-throwing results and enforces timeout', async () => {
    const failing = await startSink({ status: 500 })
    const hanging = await startSink({ delayMs: 10_000 })
    const originalTimeout = process.env.WORKING_PLANE_WEBHOOK_TIMEOUT_MS
    try {
      await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'Failing', url: failing.url, events: ['task.created'] },
      })
      const attempts = await emitWebhookEvent({
        event: 'task.created',
        projectId,
        data: { task: { id: 't-fail' } },
      })
      expect(attempts).toHaveLength(1)
      expect(attempts[0]).toMatchObject({ ok: false, statusCode: 500, error: 'HTTP 500' })

      process.env.WORKING_PLANE_WEBHOOK_TIMEOUT_MS = '120'
      const hungCreated = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'Hanging', url: hanging.url, events: ['task.created'] },
      })
      const hungId = hungCreated.data?.createWebhookEndpoint.endpoint.id as string
      const started = Date.now()
      const hungAttempts = await emitWebhookEvent({
        event: 'task.created',
        projectId,
        data: { task: { id: 't-hang' } },
      })
      expect(Date.now() - started).toBeLessThan(1500)
      const hungAttempt = hungAttempts.find((attempt) => attempt.endpointId === hungId)
      expect(hungAttempt?.ok).toBe(false)
      expect(hungAttempt?.statusCode).toBeNull()
      expect(hungAttempt?.error).toBeTruthy()

      // testWebhookEndpoint 失败也返回结构化结果而不抛出。
      const testResult = await testWebhookEndpoint(hungId)
      expect(testResult.ok).toBe(false)
      expect(testResult.error).toBeTruthy()
    } finally {
      if (originalTimeout === undefined) delete process.env.WORKING_PLANE_WEBHOOK_TIMEOUT_MS
      else process.env.WORKING_PLANE_WEBHOOK_TIMEOUT_MS = originalTimeout
      await failing.close()
      await hanging.close()
    }
  })

  it('limits concurrent webhook deliveries', async () => {
    const sink = await startSink({ delayMs: 80 })
    const originalMax = process.env.WORKING_PLANE_WEBHOOK_MAX_CONCURRENT
    process.env.WORKING_PLANE_WEBHOOK_MAX_CONCURRENT = '1'
    try {
      for (const name of ['One', 'Two', 'Three']) {
        await runGql(createEndpointMutation, fakeUserContext('u1'), {
          input: { name, url: `${sink.url}?name=${name}`, events: ['task.created'] },
        })
      }
      let inFlight = 0
      let maxInFlight = 0
      const originalPush = sink.requests.push.bind(sink.requests)
      sink.requests.push = ((...items: CapturedRequest[]) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        setTimeout(() => {
          inFlight = Math.max(0, inFlight - 1)
        }, 60)
        return originalPush(...items)
      }) as typeof sink.requests.push
      const started = Date.now()
      const attempts = await emitWebhookEvent({
        event: 'task.created',
        projectId,
        data: { task: { id: 't-concurrency' } },
      })
      expect(attempts).toHaveLength(3)
      expect(attempts.every((attempt) => attempt.ok)).toBe(true)
      expect(maxInFlight).toBe(1)
      expect(Date.now() - started).toBeGreaterThanOrEqual(150)
    } finally {
      if (originalMax === undefined) delete process.env.WORKING_PLANE_WEBHOOK_MAX_CONCURRENT
      else process.env.WORKING_PLANE_WEBHOOK_MAX_CONCURRENT = originalMax
      await sink.close()
    }
  })

  it('wires task/activity events from GraphQL mutations with previous_attributes', async () => {
    const sink = await startSink()
    try {
      await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'All', url: sink.url, events: ['*'] },
      })
      const owner = fakeUserContext('u1')
      const created = await runGql(
        `mutation($input: CreateTaskInput!) { createTask(input: $input) { id title status } }`,
        owner,
        { input: { title: 'Webhook Task', projectId } },
      )
      expect(created.errors).toBeUndefined()
      const taskId = created.data?.createTask.id as string
      const createdRequest = await waitFor(() =>
        sink.requests.find((request) => request.json.event === 'task.created'),
      )
      expect(createdRequest.json.data.task.id).toBe(taskId)
      expect(createdRequest.json.data.actor).toMatchObject({ kind: 'human', name: 'Alice' })

      await runGql(
        `mutation($input: UpdateTaskInput!) { updateTask(input: $input) { id title status } }`,
        owner,
        { input: { id: taskId, title: 'Renamed', status: 'in_progress' } },
      )
      const updatedRequest = await waitFor(() =>
        sink.requests.find((request) => request.json.event === 'task.updated'),
      )
      expect(updatedRequest.json.previous_attributes).toMatchObject({
        title: 'Webhook Task',
        status: 'open',
      })
      const statusRequest = await waitFor(() =>
        sink.requests.find((request) => request.json.event === 'task.status_changed'),
      )
      expect(statusRequest.json.previous_attributes).toEqual({ status: 'open' })
      expect(statusRequest.json.data).toMatchObject({
        from: 'open',
        to: 'in_progress',
        reason: 'update',
      })

      await runGql(
        `mutation($input: MemoCreateInput!) { createMemo(input: $input) { id title } }`,
        owner,
        { input: { taskId, title: 'Plan', body: 'Memo body' } },
      )
      const activityRequest = await waitFor(() =>
        sink.requests.find((request) => request.json.event === 'activity.created'),
      )
      expect(activityRequest.json.data).toMatchObject({
        activityKind: 'memo',
        activity: { title: 'Plan' },
      })
    } finally {
      await sink.close()
    }
  })
})
