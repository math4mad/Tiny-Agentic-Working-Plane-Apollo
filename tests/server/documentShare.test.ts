import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-doc-share-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createDocument, getDocument } from '../../server/documents'
import { handleDocumentShareRequest, resetDocumentShareRateLimitState } from '../../server/documentShare'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string
let docId: string
let privateDocId: string

function userContext(userId: 'u1' | 'u2'): GraphQLContext {
  const user =
    userId === 'u1'
      ? { id: 'u1', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
      : { id: 'u2', username: 'bob', name: 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
  return {
    account: user,
    user,
    agent: null,
    actor: { kind: 'human', name: user.name, modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

async function runGql(source: string, context: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: context, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

function makeReq(method: string, headers: Record<string, string> = {}): IncomingMessage {
  return { method, url: '/', headers, socket: { remoteAddress: '127.0.0.1' } } as unknown as IncomingMessage
}

interface FakeResponse {
  status: () => number
  headers: () => Record<string, string>
  text: () => string
  res: ServerResponse
}

function makeRes(): FakeResponse {
  let statusCode = 200
  let text = ''
  const headers = new Map<string, string>()
  const res = {
    get statusCode() { return statusCode },
    set statusCode(value: number) { statusCode = value },
    setHeader(key: string, value: unknown) {
      headers.set(key.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value))
    },
    end(chunk?: string | Buffer) {
      text = chunk === undefined ? '' : typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    },
  } as unknown as ServerResponse
  return { res, status: () => statusCode, headers: () => Object.fromEntries(headers), text: () => text }
}

async function fetchDoc(token: string, options: { query?: string; method?: string; ip?: string } = {}) {
  const req = makeReq(options.method ?? 'GET', options.ip ? { 'x-forwarded-for': options.ip } : {})
  const res = makeRes()
  await handleDocumentShareRequest(req, res.res, new URL(`/doc/${token}${options.query ?? ''}`, 'http://localhost'), token)
  return res
}

const linkFields = `
  id title body version
  publicShareToken publicShareCreatedAt publicShareCreatedBy publicShareViewCount publicShareLastViewedAt
`
const createLinkMutation = `mutation($documentId: ID!) { createDocumentPublicLink(documentId: $documentId) { ${linkFields} } }`
const rotateLinkMutation = `mutation($documentId: ID!) { rotateDocumentPublicLink(documentId: $documentId) { ${linkFields} } }`
const revokeLinkMutation = `mutation($documentId: ID!) { revokeDocumentPublicLink(documentId: $documentId) { ${linkFields} } }`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-doc-share-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Doc Share Test' })
  setDefaultWorkspaceRuntime(runtime)
  const users = ['u1', 'u2'].map((id) => ({
    id,
    username: id,
    name: id === 'u1' ? 'Alice' : 'Bob',
    passwordSalt: 'x',
    passwordHash: 'x',
    role: 'member',
    disabledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  }))
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Doc Share Test',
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
  projectId = (await createProject({ name: 'Doc Share Project' })).id
  docId = (
    await createDocument(
      { scope: 'project', projectId, title: 'Public <Doc>', body: '# Heading\n\nHello **world** <script>alert(1)</script>\n\nINTERNAL_SECRET_TOKEN' },
      'u1',
    )
  ).id
  privateDocId = (
    await createDocument(
      { scope: 'project', projectId, title: 'Private Doc', body: 'private body', visibility: 'private', visibleUserIds: ['u1'] },
      'u1',
    )
  ).id
  resetDocumentShareRateLimitState()
})

afterEach(() => {
  delete process.env.WORKING_PLANE_DOC_SHARE_RATE_LIMIT_MAX
  delete process.env.WORKING_PLANE_DOC_SHARE_RATE_LIMIT_WINDOW_MS
  resetDocumentShareRateLimitState()
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Document public read-only share (Plane P2-1b)', () => {
  it('creates / rotates / revokes a document public link with manager-only permission and audit', async () => {
    const owner = userContext('u1')
    const member = userContext('u2')

    expect((await runGql(createLinkMutation, member, { documentId: docId })).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const created = await runGql(createLinkMutation, owner, { documentId: docId })
    expect(created.errors).toBeUndefined()
    const token = created.data?.createDocumentPublicLink.publicShareToken as string
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(created.data?.createDocumentPublicLink).toMatchObject({
      id: docId,
      publicShareCreatedBy: 'u1',
      publicShareViewCount: 0,
      publicShareLastViewedAt: null,
    })
    // 幂等：再次调用返回同一 token。
    const again = await runGql(createLinkMutation, owner, { documentId: docId })
    expect(again.data?.createDocumentPublicLink.publicShareToken).toBe(token)

    const rotated = await runGql(rotateLinkMutation, owner, { documentId: docId })
    expect(rotated.errors).toBeUndefined()
    const rotatedToken = rotated.data?.rotateDocumentPublicLink.publicShareToken as string
    expect(rotatedToken).not.toBe(token)
    expect(rotated.data?.rotateDocumentPublicLink.publicShareViewCount).toBe(0)
    expect((await fetchDoc(token)).status()).toBe(404)
    expect((await fetchDoc(rotatedToken)).status()).toBe(200)

    const revoked = await runGql(revokeLinkMutation, owner, { documentId: docId })
    expect(revoked.errors).toBeUndefined()
    expect(revoked.data?.revokeDocumentPublicLink.publicShareToken).toBeNull()
    expect((await fetchDoc(rotatedToken)).status()).toBe(404)
    expect((await getDocument(docId))?.publicShareToken).toBeNull()

    // private 文档禁止创建公开链接。
    const privateAttempt = await runGql(createLinkMutation, owner, { documentId: privateDocId })
    expect(privateAttempt.errors?.[0]?.message).toContain('private 文档不能创建公开只读链接')
    expect(
      (await runGql(createLinkMutation, owner, { documentId: 'missing-doc' })).errors?.[0]?.extensions?.code,
    ).toBe('FORBIDDEN')

    const audit = await listAuditEvents({ workspaceId, limit: 50 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toEqual(
      expect.arrayContaining([
        'document.public_link_created',
        'document.public_link_rotated',
        'document.public_link_revoked',
      ]),
    )
    const serialized = JSON.stringify(audit.events)
    expect(serialized).not.toContain(token)
    expect(serialized).not.toContain(rotatedToken)
  })

  it('serves sanitized HTML/JSON/Markdown, records views, handles 404 / rate limit and audit', async () => {
    const owner = userContext('u1')
    const created = await runGql(createLinkMutation, owner, { documentId: docId })
    const token = created.data?.createDocumentPublicLink.publicShareToken as string

    const html = await fetchDoc(token)
    expect(html.status()).toBe(200)
    expect(html.headers()['content-type']).toContain('text/html')
    expect(html.headers()['cache-control']).toContain('no-store')
    expect(html.headers()['x-robots-tag']).toContain('noindex')
    expect(html.headers()['content-security-policy']).toContain("default-src 'none'")
    expect(html.text()).toContain('Public &lt;Doc&gt;')
    expect(html.text()).toContain('<h1>Heading</h1>')
    expect(html.text()).not.toContain('<script>alert(1)</script>')
    expect(html.text()).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html.text()).not.toContain(docId)
    expect(html.text()).not.toContain(projectId)
    expect(html.text()).not.toContain(workspaceId)
    expect(html.text()).not.toContain('shareToken')
    expect(html.text()).not.toContain('Alice')

    const json = await fetchDoc(token, { query: '?format=json' })
    expect(json.status()).toBe(200)
    const payload = JSON.parse(json.text()) as Record<string, any>
    expect(payload).toMatchObject({
      title: 'Public <Doc>',
      version: 1,
    })
    expect(payload.body).toContain('# Heading')
    expect(JSON.stringify(payload)).not.toContain(docId)
    expect(JSON.stringify(payload)).not.toContain(projectId)
    expect(JSON.stringify(payload)).not.toContain(workspaceId)
    expect(JSON.stringify(payload)).not.toContain(token)

    const md = await fetchDoc(token, { query: '?format=markdown' })
    expect(md.status()).toBe(200)
    expect(md.headers()['content-type']).toContain('text/markdown')
    expect(md.text()).toContain('# Public <Doc>')
    expect(md.text()).toContain('Hello **world**')

    // HEAD 不计数；GET 计数并写访问审计。
    const before = (await getDocument(docId))?.publicShareViewCount ?? 0
    const head = await fetchDoc(token, { method: 'HEAD' })
    expect(head.status()).toBe(200)
    expect(head.text()).toBe('')
    expect((await getDocument(docId))?.publicShareViewCount).toBe(before)
    await fetchDoc(token, { ip: '10.0.0.2' })
    const after = await getDocument(docId)
    expect(after?.publicShareViewCount).toBe(before + 1)
    expect(after?.publicShareLastViewedAt).not.toBeNull()
    const audit = await listAuditEvents({ workspaceId, action: 'document.public_link_viewed', limit: 20 })
    expect(audit.total).toBeGreaterThanOrEqual(4)
    expect(audit.events[0]?.detail).toContain('format=html')
    expect(JSON.stringify(audit.events)).not.toContain(token)

    // 无效 / 撤销后统一 404（响应一致）；不存在的格式 400。
    const invalid = await fetchDoc('invalid-token-xxxxxxxxxxxxxxxxxxxx')
    expect(invalid.status()).toBe(404)
    await runGql(revokeLinkMutation, owner, { documentId: docId })
    const revoked = await fetchDoc(token)
    expect(revoked.status()).toBe(404)
    expect(revoked.text()).toBe(invalid.text())
    await runGql(createLinkMutation, owner, { documentId: docId })
    const newToken = (await getDocument(docId))?.publicShareToken as string
    expect((await fetchDoc(newToken, { query: '?format=xml' })).status()).toBe(400)

    // 限流：每 token+IP 固定窗口。
    process.env.WORKING_PLANE_DOC_SHARE_RATE_LIMIT_MAX = '1'
    process.env.WORKING_PLANE_DOC_SHARE_RATE_LIMIT_WINDOW_MS = '60000'
    resetDocumentShareRateLimitState()
    expect((await fetchDoc(newToken, { ip: '10.0.0.9' })).status()).toBe(200)
    const limited = await fetchDoc(newToken, { ip: '10.0.0.9' })
    expect(limited.status()).toBe(429)
    expect(limited.headers()['retry-after']).toBeDefined()
  })
})
