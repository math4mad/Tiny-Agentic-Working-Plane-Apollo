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
  return `${base}/wp-intake-forms-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  readTasks,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { updateProjectWorkflowSettings } from '../../server/workflowSettings'
import { createTriageRule } from '../../server/triage'
import {
  getIntakeForm,
  listIntakeForms,
  createIntakeForm,
} from '../../server/intakeForms'
import {
  handleIntakeRequest,
  resetIntakeRateLimitState,
} from '../../server/intake'
import { listAuditEvents } from '../../server/audit'
import { listInboxNotifications } from '../../server/inbox'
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
    name: 'Intake Agent',
    modelId: null,
    description: '',
    scopes: ['TASKS_READ', 'TASKS_WRITE', 'WORKSPACE_READ', 'WORKSPACE_WRITE'],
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
  options: {
    headers?: Record<string, string>
    body?: string
    remoteAddress?: string
  } = {},
): IncomingMessage {
  const buffer = options.body !== undefined ? Buffer.from(options.body) : null
  const req = {
    method,
    url: '/',
    headers: options.headers ?? {},
    socket: { remoteAddress: options.remoteAddress ?? '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      if (buffer !== null) yield buffer
    },
  } as unknown as IncomingMessage
  return req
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

async function callIntake(
  method: string,
  token: string,
  options: {
    query?: string
    headers?: Record<string, string>
    body?: string
    ip?: string
  } = {},
) {
  const req = makeReq(method, {
    headers: {
      ...(options.ip !== undefined ? { 'x-forwarded-for': options.ip } : {}),
      ...(options.headers ?? {}),
    },
    body: options.body,
  })
  const res = makeRes()
  await handleIntakeRequest(
    req,
    res.res,
    new URL(`/intake/${encodeURIComponent(token)}${options.query ?? ''}`, 'http://localhost'),
    token,
  )
  return res
}

async function postJson(token: string, body: unknown, ip = '127.0.0.1') {
  return callIntake('POST', token, {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ip,
  })
}

const formFieldsFragment = `
  id workspaceId projectId token title description enabled turnstileRequired
  createdAt createdBy updatedAt version submitCount lastSubmittedAt
  fields { key label type required placeholder options maxLength }
`
const createFormMutation = `
  mutation($input: CreateIntakeFormInput!) {
    createIntakeForm(input: $input) { ${formFieldsFragment} }
  }
`
const updateFormMutation = `
  mutation($input: UpdateIntakeFormInput!) {
    updateIntakeForm(input: $input) { ${formFieldsFragment} }
  }
`
const listFormsQuery = `
  query($projectId: ID) {
    intakeForms(projectId: $projectId) { ${formFieldsFragment} }
  }
`
const getFormQuery = `
  query($id: ID!) {
    intakeForm(id: $id) { ${formFieldsFragment} }
  }
`
const deleteFormMutation = `mutation($id: ID!) { deleteIntakeForm(id: $id) }`
const rotateTokenMutation = `
  mutation($id: ID!) {
    rotateIntakeFormToken(id: $id) { ${formFieldsFragment} }
  }
`

const defaultFields = [
  { key: 'email', label: '邮箱', type: 'email', required: true, placeholder: 'you@example.com' },
  { key: 'severity', label: '严重度', type: 'select', required: true, options: ['low', 'high'] },
  { key: 'details', label: '详细描述', type: 'textarea', required: false },
  { key: 'consent', label: '同意联系', type: 'checkbox', required: true },
]

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-intake-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Intake Test',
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
      users: [user('u1', 'alice_secret', 'Alice Display'), user('u2', 'bob_secret', 'Bob Display')],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Intake Test',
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
  projectId = (await createProject({ name: 'Intake Project' })).id
  resetIntakeRateLimitState()
})

afterEach(() => {
  for (const key of [
    'WORKING_PLANE_INTAKE_RATE_LIMIT_MAX',
    'WORKING_PLANE_INTAKE_RATE_LIMIT_WINDOW_MS',
    'WORKING_PLANE_INTAKE_MAX_BODY_BYTES',
    'WORKING_PLANE_TURNSTILE_SECRET_KEY',
    'WORKING_PLANE_TURNSTILE_SITE_KEY',
  ]) {
    delete process.env[key]
  }
  vi.unstubAllGlobals()
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('IntakeForm management GraphQL', () => {
  it('creates, lists, updates, rotates and deletes forms with admin-only permission and audit', async () => {
    const owner = fakeUserContext('u1')
    const member = fakeUserContext('u2')
    const agent = fakeAgentContext()

    for (const context of [member, agent]) {
      expect((await runGql(listFormsQuery, context)).errors?.[0]?.extensions?.code).toBe(
        'FORBIDDEN',
      )
      expect(
        (
          await runGql(createFormMutation, context, {
            input: { projectId, title: 'Bug Intake', fields: defaultFields },
          })
        ).errors?.[0]?.extensions?.code,
      ).toBe('FORBIDDEN')
    }

    const created = await runGql(createFormMutation, owner, {
      input: {
        projectId,
        title: '  Bug   Intake  ',
        description: 'Submit a bug',
        fields: defaultFields,
      },
    })
    expect(created.errors).toBeUndefined()
    const form = created.data?.createIntakeForm
    expect(form).toMatchObject({
      workspaceId,
      projectId,
      title: 'Bug Intake',
      description: 'Submit a bug',
      enabled: true,
      turnstileRequired: false,
      createdBy: 'u1',
      version: 1,
      submitCount: 0,
      lastSubmittedAt: null,
    })
    expect(form.token).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(form.fields).toHaveLength(4)
    expect(form.fields[1]).toMatchObject({ key: 'severity', type: 'select', options: ['low', 'high'] })
    const formId = form.id as string

    const listed = await runGql(listFormsQuery, owner, { projectId })
    expect(listed.data?.intakeForms).toHaveLength(1)
    expect(listed.data?.intakeForms[0].id).toBe(formId)
    expect((await runGql(listFormsQuery, owner, { projectId: 'other' })).data?.intakeForms).toHaveLength(0)
    const got = await runGql(getFormQuery, owner, { id: formId })
    expect(got.data?.intakeForm.token).toBe(form.token)

    // 校验失败。
    expect(
      (
        await runGql(createFormMutation, owner, {
          input: { projectId: 'missing', title: 'X' },
        })
      ).errors?.[0]?.message,
    ).toContain('项目不存在')
    expect(
      (
        await runGql(createFormMutation, owner, {
          input: { projectId, title: 'X', fields: [{ key: 'title', label: 'Title' }] },
        })
      ).errors?.[0]?.message,
    ).toContain('保留字')
    expect(
      (
        await runGql(createFormMutation, owner, {
          input: {
            projectId,
            title: 'X',
            fields: [{ key: 'level', label: 'Level', type: 'select', options: [] }],
          },
        })
      ).errors?.[0]?.message,
    ).toContain('至少需要一个选项')

    // 更新 + 乐观锁。
    const updated = await runGql(updateFormMutation, owner, {
      input: {
        id: formId,
        expectedVersion: 1,
        title: 'Bug Intake v2',
        enabled: false,
        turnstileRequired: true,
        fields: defaultFields.slice(0, 2),
      },
    })
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateIntakeForm).toMatchObject({
      title: 'Bug Intake v2',
      enabled: false,
      turnstileRequired: true,
      version: 2,
    })
    expect(updated.data?.updateIntakeForm.fields).toHaveLength(2)
    expect(
      (
        await runGql(updateFormMutation, owner, {
          input: { id: formId, expectedVersion: 1, title: 'Stale' },
        })
      ).errors?.[0]?.message,
    ).toContain('版本冲突')

    // 轮换 token：旧 token 立即失效。
    const rotated = await runGql(rotateTokenMutation, owner, { id: formId })
    expect(rotated.errors).toBeUndefined()
    expect(rotated.data?.rotateIntakeFormToken.token).not.toBe(form.token)
    expect(rotated.data?.rotateIntakeFormToken.version).toBe(3)
    expect(await listIntakeForms()).toHaveLength(1)
    expect((await getIntakeForm(formId))?.token).toBe(rotated.data?.rotateIntakeFormToken.token)

    const deleted = await runGql(deleteFormMutation, owner, { id: formId })
    expect(deleted.errors).toBeUndefined()
    expect(deleted.data?.deleteIntakeForm).toBe(true)
    expect(await getIntakeForm(formId)).toBeNull()
    expect((await runGql(deleteFormMutation, owner, { id: formId })).errors?.[0]?.message).toContain(
      'Intake Form 不存在',
    )

    const audit = await listAuditEvents({ workspaceId, limit: 50 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toContain('intake_form.created')
    expect(actions).toContain('intake_form.updated')
    expect(actions).toContain('intake_form.token_rotated')
    expect(actions).toContain('intake_form.deleted')
    const serializedAudit = JSON.stringify(audit.events)
    expect(serializedAudit).not.toContain(form.token as string)
    expect(serializedAudit).not.toContain(rotated.data?.rotateIntakeFormToken.token as string)
  })
})

describe('Public /intake/<token> endpoint', () => {
  async function createPublicForm(overrides: Record<string, unknown> = {}) {
    const created = await runGql(createFormMutation, fakeUserContext('u1'), {
      input: {
        projectId,
        title: 'Bug Intake',
        description: 'Report a bug to the team',
        fields: defaultFields,
        ...overrides,
      },
    })
    expect(created.errors).toBeUndefined()
    return created.data?.createIntakeForm as { id: string; token: string }
  }

  function validSubmission(overrides: Record<string, unknown> = {}) {
    return {
      title: 'Login bug: bug report',
      notes: 'Steps attached',
      fields: {
        email: 'reporter@example.com',
        severity: 'high',
        details: 'Line 1\nLine 2',
        consent: true,
      },
      ...overrides,
    }
  }

  it('serves sanitized public metadata/HTML and creates triage-linked origin=form tasks with inbox notifications', async () => {
    await updateProjectWorkflowSettings(projectId, { triageEnabled: true })
    const rule = await createTriageRule({
      name: 'Form bug triage',
      enabled: true,
      order: 1,
      conditions: { origins: ['form'], keywords: ['bug'], projectId },
      actions: { assigneeId: 'u2', addTags: ['intake-bug'], priority: 'high' },
    })
    const form = await createPublicForm()
    process.env.WORKING_PLANE_TURNSTILE_SITE_KEY = 'site-key-public'

    const json = await callIntake('GET', form.token, { query: '?format=json' })
    expect(json.status()).toBe(200)
    expect(json.headers()['cache-control']).toContain('no-store')
    expect(json.headers()['x-robots-tag']).toContain('noindex')
    const payload = JSON.parse(json.text()) as Record<string, any>
    expect(payload).toMatchObject({
      title: 'Bug Intake',
      description: 'Report a bug to the team',
      turnstileRequired: false,
      turnstile: { required: false },
    })
    expect(payload.fields).toHaveLength(4)
    const serialized = JSON.stringify(payload)
    expect(serialized).not.toContain(projectId)
    expect(serialized).not.toContain(workspaceId)
    expect(serialized).not.toContain('u1')
    expect(serialized).not.toContain(form.id)
    expect(serialized).not.toContain(form.token)

    const html = await callIntake('GET', form.token)
    expect(html.status()).toBe(200)
    expect(html.headers()['content-type']).toContain('text/html')
    expect(html.headers()['content-security-policy']).toContain("default-src 'none'")
    expect(html.text()).toContain('Bug Intake')
    expect(html.text()).toContain('name="field_email"')
    expect(html.text()).toContain('name="website"')
    expect(html.text()).not.toContain(projectId)
    expect(html.text()).not.toContain(workspaceId)

    // 合法 JSON 提交：创建 origin=form 任务，进入分诊并命中规则。
    const submitted = await postJson(form.token, validSubmission())
    expect(submitted.status()).toBe(200)
    expect(JSON.parse(submitted.text())).toEqual({ ok: true, message: '提交成功' })
    expect(submitted.text()).not.toContain(projectId)
    expect(submitted.text()).not.toContain(form.id)
    const tasks = await readTasks()
    expect(tasks).toHaveLength(1)
    const task = tasks[0]!
    expect(task).toMatchObject({
      title: 'Login bug: bug report',
      origin: 'form',
      triageState: 'pending',
      projectId,
      priority: 'high',
      assigneeId: 'u2',
      reporterId: null,
      visibility: 'workspace',
    })
    expect(task.tags).toEqual(['intake-bug'])
    expect(task.notes).toContain('## Intake Form 提交')
    expect(task.notes).toContain('- 表单：Bug Intake')
    expect(task.notes).toContain('Steps attached')
    expect(task.notes).toContain('- **邮箱**：reporter@example.com')
    expect(task.notes).toContain('- **严重度**：high')
    expect(task.notes).toContain('- **详细描述**：Line 1\n  Line 2')
    expect(task.notes).not.toContain(projectId)
    expect(task.notes).not.toContain(workspaceId)

    const updatedForm = await getIntakeForm(form.id)
    expect(updatedForm).toMatchObject({ submitCount: 1 })
    expect(updatedForm?.lastSubmittedAt).not.toBeNull()

    const audit = await listAuditEvents({ workspaceId, limit: 100 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toContain('intake_form.submitted')
    expect(actions).toContain('triage.rules_applied')
    const submittedAudit = audit.events.find((event) => event.action === 'intake_form.submitted')
    expect(submittedAudit?.detail).toContain(`taskId=${task.id}`)
    expect(submittedAudit?.detail).toContain(`matchedRules=${rule.id}`)
    expect(JSON.stringify(audit.events)).not.toContain(form.token)

    // Inbox：owner 与 triage 规则指派的负责人收到通知。
    const ownerInbox = await listInboxNotifications('u1')
    expect(ownerInbox.some((n) => n.kind === 'intake_form_submitted' && n.taskId === task.id)).toBe(true)
    const assigneeInbox = await listInboxNotifications('u2')
    expect(assigneeInbox.some((n) => n.kind === 'intake_form_submitted' && n.taskId === task.id)).toBe(true)

    // HTML 表单（application/x-www-form-urlencoded）提交也可用。
    const urlencodedBody = new URLSearchParams({
      title: 'Second bug report',
      notes: 'From HTML form',
      field_email: 'html@example.com',
      field_severity: 'low',
      field_consent: 'true',
    }).toString()
    const htmlSubmitted = await callIntake('POST', form.token, {
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: urlencodedBody,
      ip: '127.0.0.2',
    })
    expect(htmlSubmitted.status()).toBe(200)
    expect(htmlSubmitted.headers()['content-type']).toContain('text/html')
    expect(htmlSubmitted.text()).toContain('提交成功')
    expect(htmlSubmitted.text()).not.toContain(projectId)
    expect((await readTasks()).filter((t) => t.title === 'Second bug report')).toHaveLength(1)

    // 缺失必填 / 非法选项 / 未定义字段 / 蜜罐都不会创建任务。
    const before = (await readTasks()).length
    const badEmail = await postJson(
      form.token,
      validSubmission({ fields: { ...validSubmission().fields, email: 'bad' } }),
    )
    expect(badEmail.status()).toBe(400)
    expect(badEmail.text()).toContain('validation_failed')
    expect(badEmail.text()).toContain('邮箱')
    const unknown = await postJson(
      form.token,
      validSubmission({ fields: { ...validSubmission().fields, unknownKey: 'x' } }),
    )
    expect(unknown.status()).toBe(400)
    expect(unknown.text()).toContain('未定义')
    const honeypot = await postJson(form.token, validSubmission({ website: 'https://spam.example' }))
    expect(honeypot.status()).toBe(400)
    expect(honeypot.text()).toContain('spam_detected')
    expect((await readTasks()).length).toBe(before)
  })

  it('creates direct tasks when triage is disabled; enforces enabled/rotation/deletion 404', async () => {
    const form = await createPublicForm()
    await updateProjectWorkflowSettings(projectId, { triageEnabled: false })
    const submitted = await postJson(form.token, validSubmission({ title: 'Direct task' }))
    expect(submitted.status()).toBe(200)
    const direct = (await readTasks()).find((task) => task.title === 'Direct task')
    expect(direct).toMatchObject({ origin: 'form', triageState: 'none', projectId })

    // 禁用后统一 404（不泄露状态）。
    const owner = fakeUserContext('u1')
    await runGql(updateFormMutation, owner, { input: { id: form.id, enabled: false } })
    const disabledGet = await callIntake('GET', form.token, { query: '?format=json' })
    const disabledPost = await postJson(form.token, validSubmission({ title: 'Should fail' }))
    const invalidGet = await callIntake('GET', 'invalid-token-xxxxxxxxxxxxxxxx', { query: '?format=json' })
    expect(disabledGet.status()).toBe(404)
    expect(disabledPost.status()).toBe(404)
    expect(invalidGet.status()).toBe(404)
    expect(disabledGet.text()).toBe(invalidGet.text())

    // 重新启用并轮换 token：旧 token 失效，新 token 可用。
    await runGql(updateFormMutation, owner, { input: { id: form.id, enabled: true } })
    const rotated = await runGql(rotateTokenMutation, owner, { id: form.id })
    const newToken = rotated.data?.rotateIntakeFormToken.token as string
    expect(newToken).not.toBe(form.token)
    expect((await callIntake('GET', form.token, { query: '?format=json' })).status()).toBe(404)
    expect((await callIntake('GET', newToken, { query: '?format=json' })).status()).toBe(200)

    // 删除后 404。
    await runGql(deleteFormMutation, owner, { id: form.id })
    expect((await callIntake('GET', newToken, { query: '?format=json' })).status()).toBe(404)
  })

  it('enforces rate limit, body size limit and optional Turnstile', async () => {
    const form = await createPublicForm()

    // 请求体大小限制。
    process.env.WORKING_PLANE_INTAKE_MAX_BODY_BYTES = '80'
    const tooLarge = await postJson(form.token, validSubmission())
    expect(tooLarge.status()).toBe(413)
    expect(tooLarge.text()).toContain('payload_too_large')
    delete process.env.WORKING_PLANE_INTAKE_MAX_BODY_BYTES

    // 固定窗口限流。
    process.env.WORKING_PLANE_INTAKE_RATE_LIMIT_MAX = '1'
    process.env.WORKING_PLANE_INTAKE_RATE_LIMIT_WINDOW_MS = '60000'
    resetIntakeRateLimitState()
    const first = await postJson(form.token, validSubmission({ title: 'Rate limited task' }), '10.0.0.1')
    expect(first.status()).toBe(200)
    const second = await postJson(form.token, validSubmission({ title: 'Rate limited task 2' }), '10.0.0.1')
    expect(second.status()).toBe(429)
    expect(second.headers()['retry-after']).toBeDefined()
    delete process.env.WORKING_PLANE_INTAKE_RATE_LIMIT_MAX
    delete process.env.WORKING_PLANE_INTAKE_RATE_LIMIT_WINDOW_MS
    resetIntakeRateLimitState()

    // Turnstile：要求但未配置 → 503；配置后校验 token。
    const turnstileForm = await createPublicForm({ title: 'Turnstile Intake', turnstileRequired: true })
    const missingConfig = await postJson(turnstileForm.token, validSubmission({ title: 'Turnstile task' }))
    expect(missingConfig.status()).toBe(503)
    expect(missingConfig.text()).toContain('turnstile_unavailable')

    process.env.WORKING_PLANE_TURNSTILE_SECRET_KEY = 'test-secret'
    process.env.WORKING_PLANE_TURNSTILE_SITE_KEY = 'test-site-key'
    const turnstileJson = await callIntake('GET', turnstileForm.token, { query: '?format=json' })
    expect(JSON.parse(turnstileJson.text())).toMatchObject({
      turnstileRequired: true,
      turnstile: { required: true, siteKey: 'test-site-key' },
    })
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const failed = await postJson(turnstileForm.token, validSubmission({ title: 'Turnstile task' }))
    expect(failed.status()).toBe(400)
    expect(failed.text()).toContain('turnstile_failed')
    const ok = await postJson(
      turnstileForm.token,
      validSubmission({ title: 'Turnstile task', turnstileToken: 'valid-token' }),
    )
    expect(ok.status()).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const publicHtml = await callIntake('GET', turnstileForm.token)
    expect(publicHtml.text()).toContain('cf-turnstile')
    expect(publicHtml.text()).toContain('test-site-key')
    expect(publicHtml.headers()['content-security-policy']).toContain(
      'https://challenges.cloudflare.com',
    )
  })

  it('rejects direct management calls without owner/admin and validates project existence', async () => {
    await expect(createIntakeForm({ projectId: 'missing', title: 'X' }, 'u1')).rejects.toThrow(
      '项目不存在',
    )
    const form = await createPublicForm()
    const listAsMember = await runGql(listFormsQuery, fakeUserContext('u2'))
    expect(listAsMember.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    expect((await getIntakeForm(form.id))?.id).toBe(form.id)
  })
})
