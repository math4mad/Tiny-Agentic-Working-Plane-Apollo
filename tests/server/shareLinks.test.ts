import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-share-links-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createMilestone } from '../../server/milestones'
import { createSavedView } from '../../server/savedViews'
import { listAuditEvents } from '../../server/audit'
import {
  getShareLink,
  getShareLinkByToken,
  listShareLinks,
} from '../../server/shareLinks'
import {
  handleShareRequest,
  resetShareRateLimitState,
} from '../../server/share'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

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
    u1: makeUser('u1', 'alice_secret', 'Alice Display'),
    u2: makeUser('u2', 'bob_secret', 'Bob Display'),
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

function makeReq(
  method: string,
  headers: Record<string, string> = {},
  remoteAddress = '127.0.0.1',
): IncomingMessage {
  return {
    method,
    url: '/',
    headers,
    socket: { remoteAddress },
  } as unknown as IncomingMessage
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
    get statusCode() {
      return statusCode
    },
    set statusCode(value: number) {
      statusCode = value
    },
    setHeader(key: string, value: unknown) {
      headers.set(key.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value))
    },
    end(chunk?: string | Buffer) {
      text = chunk === undefined ? '' : typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    },
  } as unknown as ServerResponse
  return {
    res,
    status: () => statusCode,
    headers: () => Object.fromEntries(headers),
    text: () => text,
  }
}

async function getShare(
  token: string,
  query = '',
  options: { method?: string; ip?: string; headers?: Record<string, string> } = {},
) {
  const method = options.method ?? 'GET'
  const req = makeReq(
    method,
    {
      ...(options.ip !== undefined ? { 'x-forwarded-for': options.ip } : {}),
      ...(options.headers ?? {}),
    },
    '127.0.0.1',
  )
  const res = makeRes()
  await handleShareRequest(req, res.res, new URL(`/share/${token}${query}`, 'http://localhost'), token)
  return res
}

const createLinkMutation = `
  mutation($input: CreateShareLinkInput!) {
    createShareLink(input: $input) {
      id workspaceId resourceKind resourceId token expiresAt revokedAt createdAt createdBy lastViewedAt viewCount active
    }
  }
`
const listLinksQuery = `
  query($resourceKind: ShareLinkResourceKind, $resourceId: ID) {
    shareLinks(resourceKind: $resourceKind, resourceId: $resourceId) {
      id workspaceId resourceKind resourceId token expiresAt revokedAt createdAt createdBy lastViewedAt viewCount active
    }
  }
`
const revokeLinkMutation = `
  mutation($id: ID!) {
    revokeShareLink(id: $id) { id revokedAt active token }
  }
`
const rotateLinkMutation = `
  mutation($id: ID!) {
    rotateShareLinkToken(id: $id) { id token revokedAt active viewCount }
  }
`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-share-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Share Test',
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
      users: [
        user('u1', 'alice_secret', 'Alice Display'),
        user('u2', 'bob_secret', 'Bob Display'),
      ],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Share Test',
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
  projectId = (await createProject({ name: 'Public Project' })).id
  resetShareRateLimitState()
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('ShareLink management GraphQL', () => {
  it('creates, lists, validates, rotates and revokes links with admin-only permission and audit', async () => {
    const owner = fakeUserContext('u1')
    const member = fakeUserContext('u2')

    expect((await runGql(listLinksQuery, member)).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    expect(
      (
        await runGql(createLinkMutation, member, {
          input: { resourceKind: 'project', resourceId: projectId },
        })
      ).errors?.[0]?.extensions?.code,
    ).toBe('FORBIDDEN')
    expect(
      (
        await runGql(createLinkMutation, fakeAgentContext(), {
          input: { resourceKind: 'project', resourceId: projectId },
        })
      ).errors?.[0]?.extensions?.code,
    ).toBe('FORBIDDEN')

    const created = await runGql(createLinkMutation, owner, {
      input: { resourceKind: 'project', resourceId: projectId },
    })
    expect(created.errors).toBeUndefined()
    const link = created.data?.createShareLink
    expect(link).toMatchObject({
      workspaceId,
      resourceKind: 'project',
      resourceId: projectId,
      revokedAt: null,
      viewCount: 0,
      lastViewedAt: null,
      active: true,
      createdBy: 'u1',
    })
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(link.expiresAt).toBeNull()
    const linkId = link.id as string

    const listed = await runGql(listLinksQuery, owner, { resourceKind: 'project' })
    expect(listed.data?.shareLinks).toHaveLength(1)
    expect(listed.data?.shareLinks[0].id).toBe(linkId)
    const none = await runGql(listLinksQuery, owner, { resourceKind: 'saved_view' })
    expect(none.data?.shareLinks).toHaveLength(0)

    // 非法资源 / 过期时间 / 不存在的 id。
    expect(
      (
        await runGql(createLinkMutation, owner, {
          input: { resourceKind: 'project', resourceId: 'missing' },
        })
      ).errors?.[0]?.message,
    ).toContain('项目不存在')
    expect(
      (
        await runGql(createLinkMutation, owner, {
          input: { resourceKind: 'saved_view', resourceId: 'missing' },
        })
      ).errors?.[0]?.message,
    ).toContain('保存视图不存在')
    expect(
      (
        await runGql(createLinkMutation, owner, {
          input: { resourceKind: 'project', resourceId: projectId, expiresAt: 'not-a-date' },
        })
      ).errors?.[0]?.message,
    ).toContain('过期时间格式不合法')
    expect(
      (
        await runGql(createLinkMutation, owner, {
          input: { resourceKind: 'bogus', resourceId: projectId },
        })
      ).errors?.[0]?.message,
    ).toContain('ShareLinkResourceKind')

    // 轮换 token：旧 token 立即失效。
    const rotated = await runGql(rotateLinkMutation, owner, { id: linkId })
    expect(rotated.errors).toBeUndefined()
    expect(rotated.data?.rotateShareLinkToken.token).not.toBe(link.token)
    expect(rotated.data?.rotateShareLinkToken.active).toBe(true)
    expect(await getShareLinkByToken(link.token as string)).toBeNull()
    const rotatedToken = rotated.data?.rotateShareLinkToken.token as string
    expect((await getShareLinkByToken(rotatedToken))?.id).toBe(linkId)

    // 撤销：立即失效；撤销后不能再轮换。
    const revoked = await runGql(revokeLinkMutation, owner, { id: linkId })
    expect(revoked.errors).toBeUndefined()
    expect(revoked.data?.revokeShareLink.revokedAt).not.toBeNull()
    expect(revoked.data?.revokeShareLink.active).toBe(false)
    expect((await getShareLink(linkId))?.revokedAt).not.toBeNull()
    const rotateRevoked = await runGql(rotateLinkMutation, owner, { id: linkId })
    expect(rotateRevoked.errors?.[0]?.message).toContain('已撤销')

    // 审计：created / rotated / revoked，且不包含 token 明文。
    const audit = await listAuditEvents({ workspaceId, limit: 50 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toContain('share_link.created')
    expect(actions).toContain('share_link.rotated')
    expect(actions).toContain('share_link.revoked')
    expect(JSON.stringify(audit.events)).not.toContain(link.token as string)
    expect(JSON.stringify(audit.events)).not.toContain(rotatedToken)

    // 已撤销 / 无效链接统一 404。
    const revokedGet = await getShare(rotatedToken)
    expect(revokedGet.status()).toBe(404)
    expect(revokedGet.text()).toContain('not_found')
    expect(revokedGet.headers()['cache-control']).toContain('no-store')
    const invalidGet = await getShare('invalid-token-xxxxxxxxxxxxxxxx')
    expect(invalidGet.status()).toBe(404)
    expect(invalidGet.text()).toBe(revokedGet.text())
  })

  it('rejects saved_view links for missing views and supports filters by resource', async () => {
    const owner = fakeUserContext('u1')
    const view = await createSavedView(
      { scope: 'workspace', name: 'High Bugs', filters: { priorities: ['high'], tag: 'bug' } },
      'u1',
    )
    const created = await runGql(createLinkMutation, owner, {
      input: { resourceKind: 'saved_view', resourceId: view.id, expiresAt: '2030-01-01T00:00:00.000Z' },
    })
    expect(created.errors).toBeUndefined()
    expect(created.data?.createShareLink).toMatchObject({
      resourceKind: 'saved_view',
      resourceId: view.id,
      expiresAt: '2030-01-01T00:00:00.000Z',
    })
    const listed = await runGql(listLinksQuery, owner, { resourceKind: 'saved_view', resourceId: view.id })
    expect(listed.data?.shareLinks).toHaveLength(1)
    expect(await listShareLinks({ resourceKind: 'project' })).toHaveLength(0)
  })
})

describe('Public /share/<token> endpoint', () => {
  async function seedProjectData() {
    const milestone = await createMilestone({ projectId, title: 'M1 Launch' })
    const visible = await createTask(
      {
        title: 'Visible Task',
        notes: 'TOP SECRET NOTES',
        projectId,
        priority: 'high',
        dueDate: '2026-12-31',
        tags: ['bug', 'feature'],
        milestoneId: milestone.id,
        assigneeId: 'u2',
      },
      'u1',
    )
    const formula = await createTask(
      { title: '=SUM(1,2)', projectId, tags: [] },
      'u1',
    )
    const privateTask = await createTask(
      {
        title: 'Private Secret Task',
        notes: 'PRIVATE NOTES',
        projectId,
        visibility: 'private',
        visibleUserIds: ['u1'],
        priority: 'high',
        tags: ['bug'],
        assigneeId: 'u1',
      },
      'u1',
    )
    // 隐藏正文：Memo / TaskComment 不应出现在公开输出。
    await runGql(
      `mutation($input: MemoCreateInput!) { createMemo(input: $input) { id } }`,
      fakeUserContext('u1'),
      { input: { taskId: visible.id, title: 'Hidden Memo', body: 'MEMO SECRET BODY' } },
    )
    await runGql(
      `mutation($input: CreateTaskCommentInput!) { createTaskComment(input: $input) { id } }`,
      fakeUserContext('u1'),
      { input: { taskId: visible.id, body: 'COMMENT SECRET BODY' } },
    )
    return { milestone, visible, formula, privateTask }
  }

  it('serves sanitized read-only HTML/JSON with board/list layouts and exports without sensitive fields', async () => {
    const { visible, privateTask } = await seedProjectData()
    const created = await runGql(createLinkMutation, fakeUserContext('u1'), {
      input: { resourceKind: 'project', resourceId: projectId },
    })
    const link = created.data?.createShareLink
    const token = link.token as string

    // 默认只读 HTML（Board）。
    const htmlRes = await getShare(token)
    expect(htmlRes.status()).toBe(200)
    const headers = htmlRes.headers()
    expect(headers['content-type']).toContain('text/html')
    expect(headers['cache-control']).toContain('no-store')
    expect(headers['x-robots-tag']).toContain('noindex')
    expect(headers['referrer-policy']).toBe('no-referrer')
    expect(headers['content-security-policy']).toContain("default-src 'none'")
    const html = htmlRes.text()
    expect(html).toContain('Public Project')
    expect(html).toContain('Visible Task')
    expect(html).toContain('Bob Display')
    expect(html).toContain('M1 Launch')
    expect(html).toContain('bug')
    expect(html).toContain('2026-12-31')
    expect(html).toContain('只读分享')
    expect(html).not.toContain('Private Secret Task')
    expect(html).not.toContain('TOP SECRET NOTES')
    expect(html).not.toContain('PRIVATE NOTES')
    expect(html).not.toContain('MEMO SECRET BODY')
    expect(html).not.toContain('COMMENT SECRET BODY')
    expect(html).not.toContain('bob_secret')
    expect(html).not.toContain('alice_secret')
    expect(html).not.toContain(workspaceId)
    expect(html).not.toContain(visible.id)
    expect(html).not.toContain(privateTask.id)
    expect(html).not.toContain(token)

    // List 布局。
    const listHtml = (await getShare(token, '?layout=list')).text()
    expect(listHtml).toContain('<table>')
    expect(listHtml).toContain('Visible Task')

    // JSON：仅允许字段，private 任务不出现。
    const jsonRes = await getShare(token, '?format=json')
    expect(jsonRes.status()).toBe(200)
    expect(jsonRes.headers()['content-type']).toContain('application/json')
    const data = JSON.parse(jsonRes.text()) as {
      resourceKind: string
      resourceName: string
      layout: string
      taskCount: number
      tasks: Array<Record<string, unknown>>
    }
    expect(data.resourceKind).toBe('project')
    expect(data.resourceName).toBe('Public Project')
    expect(data.layout).toBe('board')
    const visibleTask = data.tasks.find((task) => task.title === 'Visible Task')
    expect(visibleTask).toEqual({
      title: 'Visible Task',
      status: 'open',
      priority: 'high',
      dueDate: '2026-12-31',
      tags: ['bug', 'feature'],
      milestone: 'M1 Launch',
      assignee: 'Bob Display',
    })
    expect(Object.keys(visibleTask ?? {}).sort()).toEqual([
      'assignee',
      'dueDate',
      'milestone',
      'priority',
      'status',
      'tags',
      'title',
    ])
    expect(data.tasks.some((task) => task.title === 'Private Secret Task')).toBe(false)
    expect(data.taskCount).toBe(2)
    const jsonText = jsonRes.text()
    expect(jsonText).not.toContain('TOP SECRET NOTES')
    expect(jsonText).not.toContain('MEMO SECRET BODY')
    expect(jsonText).not.toContain('COMMENT SECRET BODY')
    expect(jsonText).not.toContain('bob_secret')
    expect(jsonText).not.toContain('alice_secret')
    expect(jsonText).not.toContain(workspaceId)
    expect(jsonText).not.toContain(visible.id)
    expect(jsonText).not.toContain(token)

    // CSV 导出：附件头、字段、防公式注入；不含敏感信息。
    const csvRes = await getShare(token, '?format=csv')
    expect(csvRes.status()).toBe(200)
    expect(csvRes.headers()['content-type']).toContain('text/csv')
    expect(csvRes.headers()['content-disposition']).toContain('attachment')
    expect(csvRes.headers()['content-disposition']).toContain('.csv')
    const csv = csvRes.text()
    expect(csv).toContain('Title,Status,Priority,Due date,Tags,Milestone,Assignee')
    expect(csv).toContain('Visible Task')
    expect(csv).toContain("'=SUM(1,2)")
    expect(csv).not.toContain('Private Secret Task')
    expect(csv).not.toContain('TOP SECRET NOTES')

    // Markdown 导出。
    const mdRes = await getShare(token, '?format=markdown')
    expect(mdRes.status()).toBe(200)
    expect(mdRes.headers()['content-type']).toContain('text/markdown')
    expect(mdRes.headers()['content-disposition']).toContain('.md')
    const md = mdRes.text()
    expect(md).toContain('# Public Project')
    expect(md).toContain('| Visible Task |')
    expect(md).toContain('Bob Display')
    expect(md).not.toContain('Private Secret Task')
    expect(md).not.toContain('TOP SECRET NOTES')

    // 访问计数 / 最近访问时间 / 审计（不记录 token）。
    const stored = await getShareLink(link.id as string)
    expect(stored?.viewCount).toBeGreaterThanOrEqual(5)
    expect(stored?.lastViewedAt).not.toBeNull()
    const audit = await listAuditEvents({ workspaceId, action: 'share_link.viewed', limit: 50 })
    expect(audit.events.length).toBeGreaterThanOrEqual(5)
    expect(JSON.stringify(audit.events)).not.toContain(token)

    // HEAD 不返回 body；不支持的 format / 方法被拒绝。
    const headRes = await getShare(token, '', { method: 'HEAD' })
    expect(headRes.status()).toBe(200)
    expect(headRes.text()).toBe('')
    expect((await getShare(token, '?format=xml')).status()).toBe(400)
    const postRes = await getShare(token, '', { method: 'POST' })
    expect(postRes.status()).toBe(405)
    expect(postRes.headers().allow).toBe('GET, HEAD')
  })

  it('applies saved view filters but still excludes private tasks', async () => {
    await createTask(
      { title: 'High Bug Visible', projectId, priority: 'high', tags: ['bug'] },
      'u1',
    )
    await createTask(
      { title: 'Low Feature Visible', projectId, priority: 'low', tags: ['feature'] },
      'u1',
    )
    await createTask(
      {
        title: 'High Bug Private',
        projectId,
        priority: 'high',
        tags: ['bug'],
        visibility: 'private',
        visibleUserIds: ['u1'],
      },
      'u1',
    )
    const view = await createSavedView(
      {
        scope: 'workspace',
        name: 'High Bugs View',
        filters: { priorities: ['high'], tag: 'bug' },
        layout: 'list',
        sortBy: 'title',
        sortDirection: 'asc',
      },
      'u1',
    )
    const created = await runGql(createLinkMutation, fakeUserContext('u1'), {
      input: { resourceKind: 'saved_view', resourceId: view.id },
    })
    const token = created.data?.createShareLink.token as string
    const json = JSON.parse((await getShare(token, '?format=json')).text()) as {
      resourceKind: string
      resourceName: string
      layout: string
      tasks: Array<{ title: string }>
    }
    expect(json.resourceKind).toBe('saved_view')
    expect(json.resourceName).toBe('High Bugs View')
    expect(json.layout).toBe('list')
    expect(json.tasks.map((task) => task.title)).toEqual(['High Bug Visible'])
  })

  it('returns 404 for expired links and supports token rotation', async () => {
    const owner = fakeUserContext('u1')
    const expired = await runGql(createLinkMutation, owner, {
      input: {
        resourceKind: 'project',
        resourceId: projectId,
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      },
    })
    expect(expired.errors).toBeUndefined()
    expect(expired.data?.createShareLink.active).toBe(false)
    const expiredRes = await getShare(expired.data?.createShareLink.token as string)
    expect(expiredRes.status()).toBe(404)
    expect(expiredRes.text()).toContain('not_found')

    const active = await runGql(createLinkMutation, owner, {
      input: { resourceKind: 'project', resourceId: projectId },
    })
    const oldToken = active.data?.createShareLink.token as string
    const linkId = active.data?.createShareLink.id as string
    expect((await getShare(oldToken)).status()).toBe(200)
    const rotated = await runGql(rotateLinkMutation, owner, { id: linkId })
    const newToken = rotated.data?.rotateShareLinkToken.token as string
    expect((await getShare(oldToken)).status()).toBe(404)
    expect((await getShare(newToken)).status()).toBe(200)
  })

  it('rate limits public share requests per client and returns Retry-After', async () => {
    const created = await runGql(createLinkMutation, fakeUserContext('u1'), {
      input: { resourceKind: 'project', resourceId: projectId },
    })
    const token = created.data?.createShareLink.token as string
    const originalMax = process.env.WORKING_PLANE_SHARE_RATE_LIMIT_MAX
    const originalWindow = process.env.WORKING_PLANE_SHARE_RATE_LIMIT_WINDOW_MS
    process.env.WORKING_PLANE_SHARE_RATE_LIMIT_MAX = '2'
    process.env.WORKING_PLANE_SHARE_RATE_LIMIT_WINDOW_MS = '60000'
    resetShareRateLimitState()
    try {
      expect((await getShare(token, '', { ip: '203.0.113.10' })).status()).toBe(200)
      expect((await getShare(token, '', { ip: '203.0.113.10' })).status()).toBe(200)
      const limited = await getShare(token, '', { ip: '203.0.113.10' })
      expect(limited.status()).toBe(429)
      expect(limited.headers()['retry-after']).toBeDefined()
      expect(Number(limited.headers()['retry-after'])).toBeGreaterThanOrEqual(1)
      expect(limited.text()).toContain('rate_limited')
      // 其他客户端 IP 不受影响。
      expect((await getShare(token, '', { ip: '203.0.113.11' })).status()).toBe(200)
    } finally {
      if (originalMax === undefined) delete process.env.WORKING_PLANE_SHARE_RATE_LIMIT_MAX
      else process.env.WORKING_PLANE_SHARE_RATE_LIMIT_MAX = originalMax
      if (originalWindow === undefined) delete process.env.WORKING_PLANE_SHARE_RATE_LIMIT_WINDOW_MS
      else process.env.WORKING_PLANE_SHARE_RATE_LIMIT_WINDOW_MS = originalWindow
      resetShareRateLimitState()
    }
  })
})
