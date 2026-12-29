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
  return `${base}/wp-asana-intake-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, readTasks, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { listAttachments } from '../../server/attachments'
import { getIntakeForm } from '../../server/intakeForms'
import {
  handleIntakeRequest,
  parseMultipartSubmission,
  resetIntakeRateLimitState,
} from '../../server/intake'
import {
  normalizeIntakeBranding,
  normalizeIntakeConfirmationMessage,
  normalizeIntakeFormFields,
  validateIntakeSubmission,
} from '../../src/domain/intakeForm'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

function makeUser() {
  return {
    id: 'u1',
    username: 'alice',
    name: 'Alice',
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
    passwordSalt: 'x',
    passwordHash: 'x',
  }
}

function context(): GraphQLContext {
  const user = makeUser()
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

async function runGql(source: string, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: context(), variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

function makeReq(method: string, options: { headers?: Record<string, string>; body?: string | Buffer } = {}): IncomingMessage {
  const buffer = options.body !== undefined ? (Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body)) : null
  return {
    method,
    url: '/',
    headers: options.headers ?? {},
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      if (buffer !== null) yield buffer
    },
  } as unknown as IncomingMessage
}

function makeRes() {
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
  return { res, status: () => statusCode, headers: () => Object.fromEntries(headers), text: () => text }
}

async function callIntake(method: string, token: string, options: { headers?: Record<string, string>; body?: string | Buffer } = {}) {
  const req = makeReq(method, options)
  const res = makeRes()
  await handleIntakeRequest(req, res.res, new URL(`/intake/${encodeURIComponent(token)}`, 'http://localhost'), token)
  return res
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-intake-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Intake Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser()] }))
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
          members: ['u1'],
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

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

const fields = [
  { key: 'category', label: '类别', type: 'select', required: true, options: ['bug', 'feature'] },
  {
    key: 'details',
    label: '复现步骤',
    type: 'textarea',
    required: true,
    showIf: { fieldKey: 'category', operator: 'equals', value: 'bug' },
  },
  { key: 'attachment', label: '附件', type: 'file', required: false },
]

describe('Asana P0-6 intake form enhancements', () => {
  it('validates showIf graph, depth, branding and conditional submission rules', () => {
    const normalized = normalizeIntakeFormFields(fields)
    expect(normalized[1].showIf).toEqual({ fieldKey: 'category', operator: 'equals', value: 'bug' })
    expect(() =>
      normalizeIntakeFormFields([{ key: 'a', label: 'A', showIf: { fieldKey: 'a', operator: 'equals', value: 'x' } }]),
    ).toThrow('不能引用自身')
    expect(() =>
      normalizeIntakeFormFields([{ key: 'a', label: 'A', showIf: { fieldKey: 'missing', operator: 'equals', value: 'x' } }]),
    ).toThrow('不存在')
    expect(() =>
      normalizeIntakeFormFields([
        { key: 'a', label: 'A', showIf: { fieldKey: 'b', operator: 'equals', value: '1' } },
        { key: 'b', label: 'B', showIf: { fieldKey: 'a', operator: 'equals', value: '1' } },
      ]),
    ).toThrow('循环')
    const chain = Array.from({ length: 7 }, (_, index) => ({
      key: `f${index}`,
      label: `F${index}`,
      showIf: index === 0 ? undefined : { fieldKey: `f${index - 1}`, operator: 'equals' as const, value: '1' },
    }))
    expect(() => normalizeIntakeFormFields(chain)).toThrow('层')

    expect(normalizeIntakeConfirmationMessage('  已收到  ')).toBe('已收到')
    expect(normalizeIntakeConfirmationMessage('')).toBe('提交成功')
    expect(normalizeIntakeBranding({ accentColor: '#2563eb', backgroundColor: '#fff', logoText: ' ACME ' })).toEqual({
      accentColor: '#2563eb',
      backgroundColor: '#fff',
      logoText: 'ACME',
    })
    expect(() => normalizeIntakeBranding({ accentColor: 'red' })).toThrow('颜色')

    const form = {
      id: 'f1',
      workspaceId,
      projectId,
      token: 'abcdefghijklmnopqrstuvwxyz012345',
      title: 'Bug Intake',
      description: '',
      fields: normalized,
      confirmationMessage: '提交成功',
      branding: { accentColor: null, backgroundColor: null, logoText: null },
      embedEnabled: false,
      enabled: true,
      turnstileRequired: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      createdBy: 'u1',
      updatedAt: '2026-01-01T00:00:00.000Z',
      version: 1,
      submitCount: 0,
      lastSubmittedAt: null,
    }
    // category=feature 时隐藏 details（即使必填也不校验、不写入答案）。
    const hidden = validateIntakeSubmission(form, {
      title: 'Feature request',
      fields: { category: 'feature' },
    })
    expect(hidden.ok).toBe(true)
    if (hidden.ok) {
      expect(hidden.value.notes).not.toContain('复现步骤')
    }
    const visible = validateIntakeSubmission(form, {
      title: 'Crash',
      fields: { category: 'bug', details: 'steps' },
    })
    expect(visible.ok).toBe(true)
    const missing = validateIntakeSubmission(form, {
      title: 'Crash',
      fields: { category: 'bug' },
    })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.fieldErrors?.details).toBe('此项必填')
  })

  it('round-trips new fields through GraphQL, renders branding/showIf/embed CSP and stores uploaded attachments', async () => {
    const mutation = `mutation($input: CreateIntakeFormInput!) {
      createIntakeForm(input: $input) {
        id token title confirmationMessage branding embedEnabled embedSnippet
        fields { key label type required options maxLength showIf { fieldKey operator value } }
      }
    }`
    const created = await runGql(mutation, {
      input: {
        projectId,
        title: 'Bug Intake',
        description: 'Report a bug',
        fields,
        confirmationMessage: '感谢反馈，我们会尽快处理。',
        branding: { accentColor: '#2563eb', backgroundColor: '#f8fafc', logoText: 'ACME' },
        embedEnabled: true,
      },
    })
    expect(created.errors).toBeUndefined()
    const form = created.data?.createIntakeForm
    expect(form.confirmationMessage).toBe('感谢反馈，我们会尽快处理。')
    expect(form.branding).toEqual({ accentColor: '#2563eb', backgroundColor: '#f8fafc', logoText: 'ACME' })
    expect(form.embedEnabled).toBe(true)
    expect(form.embedSnippet).toContain(`/intake/${form.token}`)
    expect(form.fields[1].showIf).toEqual({ fieldKey: 'category', operator: 'equals', value: 'bug' })

    const html = await callIntake('GET', form.token, { headers: { accept: 'text/html' } })
    expect(html.status()).toBe(200)
    expect(html.headers()['content-security-policy']).toContain('frame-ancestors *')
    expect(html.headers()['content-security-policy']).toContain("script-src 'nonce-")
    expect(html.text()).toContain('ACME')
    expect(html.text()).toContain('data-show-if')
    expect(html.text()).toContain('type="file"')
    expect(html.text()).toContain('enctype="multipart/form-data"')
    expect(html.text()).toContain('--accent: #2563eb')

    const json = await callIntake('GET', form.token, {
      headers: { accept: 'application/json' },
      ...( {} as object),
    })
    const meta = JSON.parse(json.text())
    expect(meta.confirmationMessage).toBe('感谢反馈，我们会尽快处理。')
    expect(meta.branding.logoText).toBe('ACME')
    expect(meta.fields[1].showIf.operator).toBe('equals')

    // JSON base64 附件提交。
    const submitted = await callIntake('POST', form.token, {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Crash on save',
        fields: {
          category: 'bug',
          details: 'Click save',
          attachment: {
            filename: 'screenshot.txt',
            mimeType: 'text/plain',
            dataBase64: Buffer.from('hello attachment').toString('base64'),
          },
        },
      }),
    })
    expect(submitted.status()).toBe(200)
    expect(JSON.parse(submitted.text()).message).toBe('感谢反馈，我们会尽快处理。')
    const tasks = await readTasks()
    const task = tasks.find((item) => item.title === 'Crash on save')
    expect(task?.notes).toContain('screenshot.txt')
    expect(task?.notes).toContain('Click save')
    const attachments = (await listAttachments(projectId)).filter((item) => item.filename === 'screenshot.txt')
    expect(attachments).toHaveLength(1)
    expect(attachments[0].uploadedBy).toContain('public-intake:')

    // multipart 提交（HTML 表单文件上传）。
    const boundary = '----wpBoundary123'
    const multipartBody = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="title"',
      '',
      'Multipart bug',
      `--${boundary}`,
      'Content-Disposition: form-data; name="field_category"',
      '',
      'feature',
      `--${boundary}`,
      'Content-Disposition: form-data; name="field_attachment"; filename="note.md"',
      'Content-Type: text/markdown',
      '',
      '# Note',
      `--${boundary}--`,
      '',
    ].join('\r\n')
    const multipart = await callIntake('POST', form.token, {
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: multipartBody,
    })
    expect(multipart.status()).toBe(200)
    expect(multipart.text()).toContain('感谢反馈，我们会尽快处理。')
    const after = await readTasks()
    expect(after.find((item) => item.title === 'Multipart bug')?.notes).toContain('note.md')
    expect((await listAttachments(projectId)).some((item) => item.filename === 'note.md')).toBe(true)

    const parsed = parseMultipartSubmission(
      Buffer.from(multipartBody),
      `multipart/form-data; boundary=${boundary}`,
    )
    expect(parsed.files.get('attachment')?.filename).toBe('note.md')

    // 关闭嵌入后 embedSnippet 为空且 CSP 恢复 frame-ancestors 'none'。
    const updated = await runGql(
      `mutation($input: UpdateIntakeFormInput!) { updateIntakeForm(input: $input) { embedEnabled embedSnippet } }`,
      { input: { id: form.id, expectedVersion: 1, embedEnabled: false } },
    )
    expect(updated.data?.updateIntakeForm).toEqual({ embedEnabled: false, embedSnippet: '' })
    const htmlAfter = await callIntake('GET', form.token, { headers: { accept: 'text/html' } })
    expect(htmlAfter.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
    expect((await getIntakeForm(form.id))?.confirmationMessage).toBe('感谢反馈，我们会尽快处理。')
  })
})
