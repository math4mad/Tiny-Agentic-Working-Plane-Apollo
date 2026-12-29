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
  getWebhookDelivery,
  getWebhookEndpoint,
  listWebhookDeliveries,
  listWebhookEndpoints,
  redeliverWebhookDelivery,
  testWebhookEndpoint,
  tickWebhookRetries,
  verifyWebhookSignature,
} from '../../server/webhooks'
import { emitTaskStatusChange } from '../../server/taskHooks'
import { makeTask } from '../../src/domain/task'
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

const ENDPOINT_SELECTION = `
  id workspaceId name url events projectIds
  filters { statuses priorities buckets assigneeId projectId proposalId milestoneId tag visibility due blocked query }
  enabled createdAt updatedAt createdBy version
`
const createEndpointMutation = `
  mutation($input: CreateWebhookEndpointInput!) {
    createWebhookEndpoint(input: $input) {
      secret
      endpoint { ${ENDPOINT_SELECTION} }
    }
  }
`
const listEndpointsQuery = `
  query {
    webhookEndpoints { ${ENDPOINT_SELECTION} }
  }
`
const updateEndpointMutation = `
  mutation($input: UpdateWebhookEndpointInput!) {
    updateWebhookEndpoint(input: $input) {
      id name url events projectIds
      filters { statuses priorities buckets assigneeId projectId proposalId milestoneId tag visibility due blocked query }
      enabled version
    }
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
const deliveriesQuery = `
  query($endpointId: ID, $limit: Int, $cursor: String) {
    webhookDeliveries(endpointId: $endpointId, limit: $limit, cursor: $cursor) {
      deliveries { id endpointId eventId event status attempts lastStatusCode lastError nextAttemptAt createdAt completedAt }
      totalCount
      nextCursor
    }
  }
`
const redeliverMutation = `
  mutation($id: ID!) {
    redeliverWebhookDelivery(id: $id) {
      id endpointId eventId event status attempts lastStatusCode lastError nextAttemptAt createdAt completedAt
    }
  }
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

describe('Webhook delivery log, retry, redelivery, filters and legacy hooks', () => {
  it('persists delivery log, paginates newest-first and strips internal payload in GraphQL', async () => {
    const sink = await startSink()
    try {
      const created = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'Logged', url: sink.url, events: ['task.created'] },
      })
      const endpointId = created.data?.createWebhookEndpoint.endpoint.id as string
      for (let i = 0; i < 3; i += 1) {
        await emitWebhookEvent({
          event: 'task.created',
          projectId,
          data: { task: { id: `t${i}`, title: `Task ${i}` } },
        })
      }
      const all = await listWebhookDeliveries({ endpointId })
      expect(all.totalCount).toBe(3)
      expect(all.deliveries.every((item) => item.status === 'success')).toBe(true)
      expect(all.deliveries[0]?.attempts).toBe(1)
      expect(all.deliveries[0]?.lastStatusCode).toBe(200)
      expect(all.deliveries[0]?.completedAt).not.toBeNull()
      expect(all.deliveries[0]?.payload?.data).toMatchObject({ task: { id: 't2' } })

      const page1 = await listWebhookDeliveries({ endpointId, limit: 2 })
      expect(page1.deliveries).toHaveLength(2)
      expect(page1.nextCursor).not.toBeNull()
      const page2 = await listWebhookDeliveries({
        endpointId,
        limit: 2,
        cursor: page1.nextCursor,
      })
      expect(page2.deliveries).toHaveLength(1)
      expect(page2.nextCursor).toBeNull()
      await expect(listWebhookDeliveries({ cursor: 'bad' })).rejects.toThrow('分页游标不合法')

      // GraphQL 需要 owner/admin；返回脱敏视图（无 payload）。
      const memberDenied = await runGql(deliveriesQuery, fakeUserContext('u2'))
      expect(memberDenied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
      const gql = await runGql(deliveriesQuery, fakeUserContext('u1'), { endpointId })
      expect(gql.errors).toBeUndefined()
      expect(gql.data?.webhookDeliveries.totalCount).toBe(3)
      expect(gql.data?.webhookDeliveries.deliveries[0]).not.toHaveProperty('payload')
      expect(gql.data?.webhookDeliveries.deliveries[0]).toMatchObject({
        endpointId,
        event: 'task.created',
        status: 'success',
        attempts: 1,
        lastStatusCode: 200,
      })

      // 保留上限：仅保留最新 N 条。
      const originalMax = process.env.WORKING_PLANE_WEBHOOK_DELIVERY_MAX_RECORDS
      process.env.WORKING_PLANE_WEBHOOK_DELIVERY_MAX_RECORDS = '2'
      try {
        await emitWebhookEvent({
          event: 'task.created',
          projectId,
          data: { task: { id: 't-new' } },
        })
        const pruned = await listWebhookDeliveries({ endpointId })
        expect(pruned.totalCount).toBe(2)
        expect(pruned.deliveries[0]?.payload?.data).toMatchObject({ task: { id: 't-new' } })
      } finally {
        if (originalMax === undefined) delete process.env.WORKING_PLANE_WEBHOOK_DELIVERY_MAX_RECORDS
        else process.env.WORKING_PLANE_WEBHOOK_DELIVERY_MAX_RECORDS = originalMax
      }
    } finally {
      await sink.close()
    }
  })

  it('retries with exponential backoff, keeps event_id for dedupe and succeeds later', async () => {
    const sink = await startSink({ status: 500 })
    const originalDelays = process.env.WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS
    const originalAttempts = process.env.WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS
    process.env.WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS = '1000,5000'
    process.env.WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS = '3'
    try {
      const created = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'Retry', url: sink.url, events: ['task.created'] },
      })
      const endpointId = created.data?.createWebhookEndpoint.endpoint.id as string
      const attempts = await emitWebhookEvent({
        event: 'task.created',
        projectId,
        data: { task: { id: 'retry-task' } },
      })
      expect(attempts).toHaveLength(1)
      expect(attempts[0]).toMatchObject({ ok: false, statusCode: 500 })
      const firstRequest = sink.requests[0]!
      const firstDeliveryId = firstRequest.headers['x-wp-delivery'] as string
      const firstEventId = firstRequest.json.event_id as string

      let [delivery] = (await listWebhookDeliveries({ endpointId })).deliveries
      expect(delivery).toMatchObject({
        status: 'pending',
        attempts: 1,
        lastStatusCode: 500,
        lastError: 'HTTP 500',
        completedAt: null,
      })
      expect(delivery?.nextAttemptAt).not.toBeNull()
      const nextAttemptMs = Date.parse(delivery!.nextAttemptAt!)
      expect(nextAttemptMs - Date.parse(delivery!.createdAt)).toBeGreaterThanOrEqual(900)

      // 未到时间不重试。
      expect(await tickWebhookRetries(new Date(Date.now() + 500))).toMatchObject({
        attempted: 0,
        succeeded: 0,
        failed: 0,
      })
      expect(sink.requests).toHaveLength(1)

      // 到时间后重试成功；event_id / delivery_id 保持一致，接收端可按 event_id 去重。
      sink.status = 200
      const tick = await tickWebhookRetries(new Date(Date.now() + 2000))
      expect(tick).toMatchObject({ attempted: 1, succeeded: 1, failed: 0 })
      expect(sink.requests).toHaveLength(2)
      const secondRequest = sink.requests[1]!
      expect(secondRequest.json.event_id).toBe(firstEventId)
      expect(secondRequest.headers['x-wp-delivery']).toBe(firstDeliveryId)
      expect(secondRequest.headers['x-wp-signature']).toBe(
        computeWebhookSignature(created.data?.createWebhookEndpoint.secret as string, secondRequest.rawBody),
      )

      ;[delivery] = (await listWebhookDeliveries({ endpointId })).deliveries
      expect(delivery).toMatchObject({
        id: firstDeliveryId,
        status: 'success',
        attempts: 2,
        lastStatusCode: 200,
        lastError: null,
        nextAttemptAt: null,
      })
      expect(delivery?.completedAt).not.toBeNull()
      // 已完成记录不会再被 tick。
      expect(await tickWebhookRetries(new Date(Date.now() + 60_000))).toMatchObject({
        attempted: 0,
      })
    } finally {
      if (originalDelays === undefined) delete process.env.WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS
      else process.env.WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS = originalDelays
      if (originalAttempts === undefined) delete process.env.WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS
      else process.env.WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS = originalAttempts
      await sink.close()
    }
  })

  it('marks delivery failed after exhausting retries or when endpoint is disabled', async () => {
    const sink = await startSink({ status: 500 })
    const originalDelays = process.env.WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS
    const originalAttempts = process.env.WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS
    process.env.WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS = '1000'
    process.env.WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS = '2'
    try {
      const created = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'Exhaust', url: sink.url, events: ['task.created'] },
      })
      const endpointId = created.data?.createWebhookEndpoint.endpoint.id as string
      await emitWebhookEvent({
        event: 'task.created',
        projectId,
        data: { task: { id: 'exhaust' } },
      })
      const tick = await tickWebhookRetries(new Date(Date.now() + 2000))
      expect(tick).toMatchObject({ attempted: 1, succeeded: 0, failed: 1 })
      const [delivery] = (await listWebhookDeliveries({ endpointId })).deliveries
      expect(delivery).toMatchObject({
        status: 'failed',
        attempts: 2,
        lastStatusCode: 500,
        nextAttemptAt: null,
      })
      expect(delivery?.completedAt).not.toBeNull()
      expect(await tickWebhookRetries(new Date(Date.now() + 60_000))).toMatchObject({
        attempted: 0,
      })

      // 端点禁用后不再排队重试：第一次失败后禁用，tick 直接标记 failed 且不发请求。
      const second = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'Disabled', url: sink.url, events: ['task.updated'] },
      })
      const secondId = second.data?.createWebhookEndpoint.endpoint.id as string
      process.env.WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS = '3'
      await emitWebhookEvent({
        event: 'task.updated',
        projectId,
        data: { task: { id: 'disable-after-fail' } },
      })
      const beforeDisableRequests = sink.requests.length
      await runGql(updateEndpointMutation, fakeUserContext('u1'), {
        input: { id: secondId, enabled: false },
      })
      const disabledTick = await tickWebhookRetries(new Date(Date.now() + 20_000))
      expect(disabledTick.attempted).toBeGreaterThanOrEqual(1)
      expect(sink.requests.length).toBe(beforeDisableRequests)
      const disabledDelivery = (await listWebhookDeliveries({ endpointId: secondId })).deliveries[0]
      expect(disabledDelivery).toMatchObject({
        status: 'failed',
        attempts: 1,
        lastError: 'Webhook endpoint 已禁用',
        nextAttemptAt: null,
      })
      expect(disabledDelivery?.completedAt).not.toBeNull()
      expect(disabledTick.failed).toBeGreaterThanOrEqual(1)
    } finally {
      if (originalDelays === undefined) delete process.env.WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS
      else process.env.WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS = originalDelays
      if (originalAttempts === undefined) delete process.env.WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS
      else process.env.WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS = originalAttempts
      await sink.close()
    }
  })

  it('redelivers a delivery with a new delivery id and same event_id (GraphQL + audit + disabled rejection)', async () => {
    const sink = await startSink()
    try {
      const created = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'Redeliver', url: sink.url, events: ['task.created'] },
      })
      const endpointId = created.data?.createWebhookEndpoint.endpoint.id as string
      await emitWebhookEvent({
        event: 'task.created',
        projectId,
        data: { task: { id: 'redeliver' } },
      })
      const original = (await listWebhookDeliveries({ endpointId })).deliveries[0]!
      const redelivered = await runGql(redeliverMutation, fakeUserContext('u1'), {
        id: original.id,
      })
      expect(redelivered.errors).toBeUndefined()
      const next = redelivered.data?.redeliverWebhookDelivery
      expect(next.id).not.toBe(original.id)
      expect(next.eventId).toBe(original.eventId)
      expect(next.event).toBe('task.created')
      expect(next).toMatchObject({ status: 'success', attempts: 1, lastStatusCode: 200 })
      expect(sink.requests).toHaveLength(2)
      expect(sink.requests[1]?.json.event_id).toBe(original.eventId)
      expect(sink.requests[1]?.headers['x-wp-delivery']).toBe(next.id)
      expect((await getWebhookDelivery(next.id))?.payload?.data).toMatchObject({
        task: { id: 'redeliver' },
      })
      const audit = await listAuditEvents({
        workspaceId,
        action: 'webhook.delivery_redelivered',
        limit: 10,
      })
      expect(audit.events).toHaveLength(1)
      expect(audit.events[0]?.detail).toContain(original.id)

      // 禁用端点后手工重放被拒绝（不排队、不发请求）。
      await runGql(updateEndpointMutation, fakeUserContext('u1'), {
        input: { id: endpointId, enabled: false },
      })
      const denied = await runGql(redeliverMutation, fakeUserContext('u1'), {
        id: original.id,
      })
      expect(denied.errors?.[0]?.message).toContain('不存在或已禁用')
      await expect(redeliverWebhookDelivery('missing')).rejects.toThrow('投递记录不存在')
      expect(sink.requests).toHaveLength(2)
    } finally {
      await sink.close()
    }
  })

  it('filters events by TaskViewFilters and skips when task is missing / fails evaluation', async () => {
    const sink = await startSink()
    try {
      const created = await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: {
          name: 'Filtered',
          url: sink.url,
          events: ['*'],
          filters: { statuses: ['open'], priorities: ['high'], tag: 'Bug' },
        },
      })
      expect(created.errors).toBeUndefined()
      const endpoint = created.data?.createWebhookEndpoint.endpoint
      const endpointId = endpoint.id as string
      expect(endpoint.filters).toMatchObject({
        statuses: ['open'],
        priorities: ['high'],
        tag: 'Bug',
      })
      const listed = await runGql(listEndpointsQuery, fakeUserContext('u1'))
      expect(listed.data?.webhookEndpoints[0].filters).toMatchObject({
        statuses: ['open'],
        priorities: ['high'],
        tag: 'Bug',
      })

      const matchingTask = makeTask('t-match', {
        title: 'Bug high',
        priority: 'high',
        tags: ['bug'],
      })
      expect(
        await emitWebhookEvent({
          event: 'task.created',
          projectId,
          data: { task: matchingTask },
        }),
      ).toHaveLength(1)
      expect(sink.requests).toHaveLength(1)

      const lowTask = makeTask('t-low', {
        title: 'Low',
        priority: 'low',
        tags: ['bug'],
      })
      expect(
        await emitWebhookEvent({ event: 'task.created', projectId, data: { task: lowTask } }),
      ).toHaveLength(0)
      const inProgressTask = {
        ...makeTask('t-progress', { title: 'Progress', priority: 'high', tags: ['bug'] }),
        status: 'in_progress' as const,
      }
      expect(
        await emitWebhookEvent({
          event: 'task.updated',
          projectId,
          data: { task: inProgressTask },
        }),
      ).toHaveLength(0)
      // 配置了筛选但事件缺少 task（如 document.created）：跳过而非全投。
      expect(
        await emitWebhookEvent({
          event: 'document.created',
          projectId,
          data: { document: { id: 'doc-1' } },
        }),
      ).toHaveLength(0)
      expect(sink.requests).toHaveLength(1)

      // 清除 filters 后可接收无 task 的事件。
      const cleared = await runGql(updateEndpointMutation, fakeUserContext('u1'), {
        input: { id: endpointId, filters: null },
      })
      expect(cleared.data?.updateWebhookEndpoint).toMatchObject({ filters: null })
      expect(
        await emitWebhookEvent({
          event: 'document.created',
          projectId,
          data: { document: { id: 'doc-2' } },
        }),
      ).toHaveLength(1)
      expect(sink.requests).toHaveLength(2)
    } finally {
      await sink.close()
    }
  })

  it('keeps legacy WORKING_PLANE_TASK_HOOK_URLS delivery working', async () => {
    const sink = await startSink()
    const original = process.env.WORKING_PLANE_TASK_HOOK_URLS
    process.env.WORKING_PLANE_TASK_HOOK_URLS = sink.url
    try {
      const task = makeTask('legacy-task', { title: 'Legacy Hook', projectId })
      await emitTaskStatusChange({
        task,
        from: 'open',
        to: 'in_progress',
        reason: 'claim',
        actor: { id: 'u1', kind: 'human', name: 'Alice' },
      })
      const request = await waitFor(() => sink.requests[0])
      expect(request.headers['x-working-plane-event']).toBe('task:status-changed')
      expect(request.json).toMatchObject({
        event: 'task:status-changed',
        taskId: 'legacy-task',
        from: 'open',
        to: 'in_progress',
        transition: 'todo->doing',
        reason: 'claim',
      })
      expect(request.json.task.title).toBe('Legacy Hook')
    } finally {
      if (original === undefined) delete process.env.WORKING_PLANE_TASK_HOOK_URLS
      else process.env.WORKING_PLANE_TASK_HOOK_URLS = original
      await sink.close()
    }
  })

  it('keeps task comment / proposal / document / agent_run events available to wildcard endpoints', async () => {
    const sink = await startSink()
    try {
      await runGql(createEndpointMutation, fakeUserContext('u1'), {
        input: { name: 'All 2', url: sink.url, events: ['*'] },
      })
      const owner = fakeUserContext('u1')
      const created = await runGql(
        `mutation($input: CreateTaskInput!) { createTask(input: $input) { id } }`,
        owner,
        { input: { title: 'Events Task', projectId } },
      )
      const taskId = created.data?.createTask.id as string
      await waitFor(() => sink.requests.find((request) => request.json.event === 'task.created'))
      await runGql(
        `mutation($input: CreateTaskCommentInput!) { createTaskComment(input: $input) { id } }`,
        owner,
        { input: { taskId, body: 'hello @bob' } },
      )
      const commentRequest = await waitFor(() =>
        sink.requests.find((request) => request.json.event === 'task_comment.created'),
      )
      expect(commentRequest.json.data.comment.body).toBe('hello @bob')
      await runGql(
        `mutation($input: CreateProposalInput!) { createProposal(input: $input) { id } }`,
        owner,
        { input: { projectId, title: 'Webhook Proposal' } },
      )
      const proposalRequest = await waitFor(() =>
        sink.requests.find((request) => request.json.event === 'proposal.created'),
      )
      expect(proposalRequest.json.data.proposal.title).toBe('Webhook Proposal')
    } finally {
      await sink.close()
    }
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
