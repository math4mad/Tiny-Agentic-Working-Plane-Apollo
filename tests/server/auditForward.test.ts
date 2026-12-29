import { createHmac } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-audit-forward-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { appendAuditEvent, listAuditEvents } from '../../server/audit'
import { tickAuditForwarders, listAuditForwarders, listAuditForwardDeliveries } from '../../server/auditForward'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string

function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user =
    userId === 'u1'
      ? { id: 'u1', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
      : { id: 'u2', username: 'bob', name: 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}

async function runGql(source: string, ctx: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: ctx, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

const createMutation = `
  mutation($input: CreateAuditForwarderInput!) {
    createAuditForwarder(input: $input) {
      secret
      forwarder { id name url enabled eventPrefixes consecutiveFailures nextAttemptAt deadLetter lastEventId }
    }
  }
`
const updateMutation = `
  mutation($input: UpdateAuditForwarderInput!) {
    updateAuditForwarder(input: $input) { id name enabled eventPrefixes consecutiveFailures nextAttemptAt deadLetter }
  }
`
const deleteMutation = `mutation($id: ID!) { deleteAuditForwarder(id: $id) }`
const listQuery = `query { auditForwarders { id name url enabled eventPrefixes consecutiveFailures deadLetter lastEventId } }`
const deliveriesQuery = `query($forwarderId: ID) { auditForwardDeliveries(forwarderId: $forwarderId) { id forwarderId status eventCount statusCode error lastEventId } }`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-forward-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Forward Test' })
  setDefaultWorkspaceRuntime(runtime)
  const users = ['u1', 'u2'].map((id) => ({
    id, username: id, name: id === 'u1' ? 'Alice' : 'Bob', passwordSalt: 'x', passwordHash: 'x', role: 'member', disabledAt: null, createdAt: '2026-01-01T00:00:00.000Z',
  }))
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Forward Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Audit log external forwarding (Plane P2-6b)', () => {
  it('creates forwarder with one-time secret, enforces manager permission, signs and delivers redacted events with cursor', async () => {
    expect((await runGql(listQuery, context('u2'))).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    expect((await runGql(createMutation, context('u2'), { input: { name: 'SIEM', url: 'https://siem.example/hook' } })).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    expect((await runGql(createMutation, context('u1'), { input: { name: 'Bad', url: 'ftp://x' } })).errors?.[0]?.message).toContain('仅支持 http / https')
    const created = await runGql(createMutation, context('u1'), {
      input: { name: 'SIEM', url: 'https://siem.example/hook', eventPrefixes: ['task.*'] },
    })
    expect(created.errors).toBeUndefined()
    const forwarderId = created.data?.createAuditForwarder.forwarder.id as string
    const secret = created.data?.createAuditForwarder.secret as string
    expect(secret).toMatch(/^whf_/)
    expect(JSON.stringify(created.data?.createAuditForwarder.forwarder)).not.toContain(secret)
    const listed = await runGql(listQuery, context('u1'))
    expect(listed.data?.auditForwarders[0]).toMatchObject({ id: forwarderId, enabled: true, deadLetter: false })
    expect(JSON.stringify(listed.data?.auditForwarders)).not.toContain(secret)

    const firstEvent = await appendAuditEvent({
      actor: { id: 'u2', name: 'Bob', kind: 'human' },
      action: 'task.created',
      targetType: 'task',
      targetId: 'task-1',
      workspaceId,
      detail: 'token=wp_agent_supersecret password=hunter2',
    })
    await appendAuditEvent({
      actor: { id: 'u1', name: 'Alice', kind: 'human' },
      action: 'document.updated',
      targetType: 'document',
      targetId: 'doc-1',
      workspaceId,
      detail: 'not matched',
    })

    const fetchMock = vi.fn(async (..._args: unknown[]) => ({ ok: true, status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const firstTick = await tickAuditForwarders(Date.now())
    expect(firstTick).toEqual({ attempted: 1, succeeded: 1, failed: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://siem.example/hook')
    const headers = init.headers as Record<string, string>
    const body = String(init.body)
    const expectedSig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
    expect(headers['x-wp-audit-signature']).toBe(expectedSig)
    const payload = JSON.parse(body) as { workspaceId: string; events: Array<{ id: string; action: string; detail: string }> }
    expect(payload.workspaceId).toBe(workspaceId)
    expect(payload.events.map((e) => e.action)).toEqual(['task.created'])
    expect(payload.events[0]?.detail).toContain('[REDACTED]')
    expect(body).not.toContain('wp_agent_supersecret')
    expect(body).not.toContain('hunter2')
    expect((await listAuditForwarders())[0]?.lastEventId).toBe(firstEvent.id)

    // 新事件：仅发送游标之后的事件，且不重复发送旧事件。
    await appendAuditEvent({
      actor: { id: 'u1', name: 'Alice', kind: 'human' },
      action: 'task.updated',
      targetType: 'task',
      targetId: 'task-1',
      workspaceId,
      detail: 'updated',
    })
    fetchMock.mockClear()
    const secondTick = await tickAuditForwarders(Date.now())
    expect(secondTick).toEqual({ attempted: 1, succeeded: 1, failed: 0 })
    const secondPayload = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as {
      events: Array<{ action: string }>
    }
    expect(secondPayload.events.map((e) => e.action)).toEqual(['task.updated'])
    const deliveries = await runGql(deliveriesQuery, context('u1'), { forwarderId })
    expect(deliveries.data?.auditForwardDeliveries.map((d: any) => d.status)).toEqual(['success', 'success'])
    expect(deliveries.data?.auditForwardDeliveries[0].eventCount).toBe(1)
  })

  it('handles failures with backoff, dead-letter, update reset and delete with audit', async () => {
    const created = await runGql(createMutation, context('u1'), {
      input: { name: 'SIEM', url: 'https://siem.example/hook', eventPrefixes: ['*'] },
    })
    const forwarderId = created.data?.createAuditForwarder.forwarder.id as string
    await appendAuditEvent({ actor: { id: 'u1', name: 'Alice', kind: 'human' }, action: 'task.created', targetType: 'task', targetId: 't1', workspaceId, detail: 'new' })
    const fetchMock = vi.fn(async (..._args: unknown[]): Promise<{ ok: boolean; status: number }> => {
      throw new Error('network down')
    })
    vi.stubGlobal('fetch', fetchMock)
    let now = Date.now()
    for (let i = 1; i <= 5; i += 1) {
      await tickAuditForwarders(now)
      now += 4_000_000
    }
    let forwarder = (await listAuditForwarders())[0]!
    expect(forwarder.consecutiveFailures).toBe(5)
    expect(forwarder.nextAttemptAt).toBeNull()
    const failedDeliveries = await listAuditForwardDeliveries(forwarderId, 10)
    expect(failedDeliveries[0]?.status).toBe('dead_letter')
    const list = await runGql(listQuery, context('u1'))
    expect(list.data?.auditForwarders[0].deadLetter).toBe(true)

    // 更新配置重置失败状态并能重新投递。
    const updated = await runGql(updateMutation, context('u1'), { input: { id: forwarderId, enabled: true, name: 'SIEM v2' } })
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateAuditForwarder).toMatchObject({ name: 'SIEM v2', consecutiveFailures: 0, deadLetter: false })
    fetchMock.mockImplementation(async (..._args: unknown[]) => ({ ok: true, status: 204 }))
    const tickAfterReset = await tickAuditForwarders(Date.now())
    expect(tickAfterReset).toEqual({ attempted: 1, succeeded: 1, failed: 0 })
    forwarder = (await listAuditForwarders())[0]!
    expect(forwarder.consecutiveFailures).toBe(0)

    const deleted = await runGql(deleteMutation, context('u1'), { id: forwarderId })
    expect(deleted.data?.deleteAuditForwarder).toBe(true)
    expect(await listAuditForwarders()).toHaveLength(0)
    const audit = await listAuditEvents({ workspaceId, limit: 100 })
    expect(audit.events.map((e) => e.action)).toEqual(
      expect.arrayContaining(['audit_forwarder.created', 'audit_forwarder.updated', 'audit_forwarder.deleted']),
    )
  })
})
