import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-notification-email-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { listAuditEvents } from '../../server/audit'
import { enqueueNotificationEmail, flushEmailOutbox, listEmailOutbox } from '../../server/notificationEmail'
import { buildNotificationEmailBody, readSmtpConfigFromEnv } from '../../src/domain/notificationPreference'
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

const prefsQuery = `query { notificationPreferences { emailEnabled emailAddress digestMinutes mutedKinds updatedAt } }`
const updatePrefsMutation = `
  mutation($input: UpdateNotificationPreferenceInput!) {
    updateNotificationPreferences(input: $input) { emailEnabled emailAddress digestMinutes mutedKinds updatedAt }
  }
`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-email-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Email Test' })
  setDefaultWorkspaceRuntime(runtime)
  const users = ['u1', 'u2'].map((id) => ({
    id, username: id, name: id === 'u1' ? 'Alice' : 'Bob', passwordSalt: 'x', passwordHash: 'x', role: 'member', disabledAt: null, createdAt: '2026-01-01T00:00:00.000Z',
  }))
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Email Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  delete process.env.WORKING_PLANE_SMTP_HOST
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Notification preferences and SMTP email outbox (Plane P2-4a)', () => {
  it('defaults email off, updates per-user preferences, validates and audits', async () => {
    const owner = context('u1')
    const member = context('u2')
    const initial = await runGql(prefsQuery, owner)
    expect(initial.errors).toBeUndefined()
    expect(initial.data?.notificationPreferences).toMatchObject({
      emailEnabled: false,
      emailAddress: null,
      digestMinutes: 5,
      mutedKinds: [],
    })
    const updated = await runGql(updatePrefsMutation, owner, {
      input: { emailEnabled: true, emailAddress: 'Alice@Example.com', digestMinutes: 5, mutedKinds: ['comment_created'] },
    })
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateNotificationPreferences).toMatchObject({
      emailEnabled: true,
      emailAddress: 'alice@example.com',
      digestMinutes: 5,
      mutedKinds: ['comment_created'],
    })
    // 成员偏好独立。
    expect((await runGql(prefsQuery, member)).data?.notificationPreferences.emailEnabled).toBe(false)
    expect(
      (await runGql(updatePrefsMutation, member, { input: { emailAddress: 'not-an-email' } })).errors?.[0]?.message,
    ).toContain('邮箱地址格式不合法')
    expect(
      (await runGql(updatePrefsMutation, member, { input: { digestMinutes: 61 } })).errors?.[0]?.message,
    ).toContain('0–60')
    expect(
      (await runGql(updatePrefsMutation, member, {
        input: { emailEnabled: true, emailAddress: 'bob@example.com', digestMinutes: 0 },
      })).data?.updateNotificationPreferences.emailEnabled,
    ).toBe(true)

    const audit = await listAuditEvents({ workspaceId, limit: 20 })
    expect(audit.events.map((e) => e.action)).toContain('notification_preferences.updated')
    expect(audit.events[0]?.detail).not.toContain('alice@example.com')
  })

  it('queues digest emails, aggregates same-user messages, respects mute, retries and marks failures', async () => {
    const owner = context('u1')
    await runGql(updatePrefsMutation, owner, {
      input: { emailEnabled: true, emailAddress: 'alice@example.com', digestMinutes: 5, mutedKinds: ['comment_created'] },
    })
    const now = Date.now()
    const first = await enqueueNotificationEmail(
      { userId: 'u1', kind: 'task_assigned', title: '任务已分配：A', summary: '摘要 A', taskId: 't1' },
      now,
    )
    const second = await enqueueNotificationEmail(
      { userId: 'u1', kind: 'task_review_requested', title: '待评审：B', summary: '摘要 B', taskId: 't2' },
      now,
    )
    const muted = await enqueueNotificationEmail(
      { userId: 'u1', kind: 'comment_created', title: '评论', summary: '摘要 C' },
      now,
    )
    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    expect(muted).toBeNull()
    // 未到摘要时间不发送。
    const beforeDue = await flushEmailOutbox({ nowMs: now + 1000, sender: vi.fn() })
    expect(beforeDue.emails).toBe(0)
    expect(await listEmailOutbox()).toHaveLength(2)

    const sent: Array<{ to: string; subject: string; text: string }> = []
    const dueMs = now + 6 * 60_000
    const flushed = await flushEmailOutbox({
      nowMs: dueMs,
      sender: async (message) => {
        sent.push(message)
      },
    })
    expect(flushed).toEqual({ sent: 2, failed: 0, skipped: 0, emails: 1 })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.to).toBe('alice@example.com')
    expect(sent[0]?.subject).toContain('通知摘要（2 条）')
    expect(sent[0]?.text).toContain('任务已分配：A — 摘要 A')
    expect(sent[0]?.text).toContain('待评审：B — 摘要 B')
    expect(sent[0]?.text).toContain('/notifications')
    const after = await listEmailOutbox()
    expect(after.every((m) => m.status === 'sent' && m.sentAt !== null)).toBe(true)

    // 失败退避：不丢消息，记录 lastError 并保留 pending（达到 5 次后 failed）。
    await enqueueNotificationEmail(
      { userId: 'u1', kind: 'agent_run_failed', title: '运行失败', summary: '错误摘要' },
      dueMs,
    )
    const failFlush = await flushEmailOutbox({
      nowMs: dueMs + 6 * 60_000,
      sender: async () => {
        throw new Error('smtp down')
      },
    })
    expect(failFlush).toEqual({ sent: 0, failed: 0, skipped: 0, emails: 1 })
    const retryMessage = (await listEmailOutbox()).find((m) => m.kind === 'agent_run_failed')
    expect(retryMessage).toMatchObject({ status: 'pending', attempts: 1, lastError: 'smtp down' })
    expect(retryMessage?.nextAttemptAt).not.toBeNull()

    // 无 SMTP 配置且未注入 sender：标记 failed（smtp_not_configured）。
    await runGql(updatePrefsMutation, context('u2'), {
      input: { emailEnabled: true, emailAddress: 'bob@example.com', digestMinutes: 0 },
    })
    await enqueueNotificationEmail(
      { userId: 'u2', kind: 'task_assigned', title: '任务', summary: '摘要' },
      dueMs + 10 * 60_000,
    )
    const noSmtp = await flushEmailOutbox({ nowMs: dueMs + 10 * 60_000 + 60_000 })
    expect(noSmtp.failed).toBeGreaterThanOrEqual(1)
    expect((await listEmailOutbox()).some((m) => m.status === 'failed' && m.lastError === 'smtp_not_configured')).toBe(true)

    expect(readSmtpConfigFromEnv({ WORKING_PLANE_SMTP_HOST: 'smtp.example.com', WORKING_PLANE_SMTP_PORT: '465' })).toMatchObject({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
    })
    expect(
      buildNotificationEmailBody({ title: 'T', summaries: ['S1'], notificationsUrl: 'http://x/notifications' }),
    ).toContain('查看通知中心：http://x/notifications')
  })
})
