/**
 * Plane P2-4a：通知偏好中心 + SMTP 邮件 outbox（默认关闭；仅摘要与深链）。
 *
 * - `<dataDir>/notification-preferences.json`：按 userId 保存
 *   `{ emailEnabled, emailAddress, digestMinutes, mutedKinds, updatedAt }`；
 * - `<dataDir>/email-outbox.json`：待发/失败/已发邮件（含重试退避）；
 * - SMTP 仅从环境变量读取（WORKING_PLANE_SMTP_HOST / PORT / SECURE / USER / PASSWORD / FROM），
 *   未配置时不发信（记录 skipped）；
 * - 邮件正文仅包含通知标题/摘要（Inbox 已截断）与通知中心链接，不含任务正文/敏感信息。
 */
import { randomUUID } from 'node:crypto'
import net from 'node:net'
import tls from 'node:tls'
import { join } from 'node:path'
import {
  buildNotificationEmailBody,
  normalizeEmailAddress,
  normalizeEmailOutboxMessage,
  isWithinQuietHours,
  normalizeNotificationPreference,
  normalizeQuietHoursRange,
  quietHoursEndIso,
  readSmtpConfigFromEnv,
  type EmailOutboxMessage,
  type NotificationPreference,
  type SmtpDeliveryConfig,
} from '../src/domain/notificationPreference'
import { enqueue, getDataDir, readJsonOrNull, workspaceInfo, writeTextAtomic } from './storage'

const PREFS_FILE = 'notification-preferences.json'
const OUTBOX_FILE = 'email-outbox.json'
const MAX_OUTBOX_MESSAGES = 500
const MAX_SEND_ATTEMPTS = 5

interface PreferencesIndex {
  preferences: Record<string, NotificationPreference>
}

interface OutboxIndex {
  messages: EmailOutboxMessage[]
}

function prefsPath(): string {
  return join(getDataDir(), PREFS_FILE)
}

function outboxPath(): string {
  return join(getDataDir(), OUTBOX_FILE)
}

async function readPreferences(): Promise<PreferencesIndex> {
  const parsed = (await readJsonOrNull(prefsPath())) as Partial<PreferencesIndex> | null
  if (parsed === null || typeof parsed !== 'object' || typeof parsed.preferences !== 'object' || parsed.preferences === null) {
    return { preferences: {} }
  }
  const preferences: Record<string, NotificationPreference> = {}
  for (const [userId, raw] of Object.entries(parsed.preferences)) {
    preferences[userId] = normalizeNotificationPreference(raw)
  }
  return { preferences }
}

async function writePreferences(index: PreferencesIndex): Promise<void> {
  await writeTextAtomic(prefsPath(), `${JSON.stringify(index, null, 2)}\n`)
}

async function readOutbox(): Promise<OutboxIndex> {
  const parsed = (await readJsonOrNull(outboxPath())) as Partial<OutboxIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.messages)) {
    return { messages: [] }
  }
  return {
    messages: parsed.messages
      .map(normalizeEmailOutboxMessage)
      .filter((item): item is EmailOutboxMessage => item !== null),
  }
}

async function writeOutbox(index: OutboxIndex): Promise<void> {
  let messages = index.messages
  if (messages.length > MAX_OUTBOX_MESSAGES) {
    messages = messages
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, MAX_OUTBOX_MESSAGES)
  }
  await writeTextAtomic(outboxPath(), `${JSON.stringify({ messages }, null, 2)}\n`)
}

export async function getNotificationPreference(userId: string): Promise<NotificationPreference> {
  const index = await readPreferences()
  const stored = index.preferences[userId]
  return stored !== undefined
    ? stored
    : normalizeNotificationPreference(null, new Date(0).toISOString())
}

export async function updateNotificationPreference(
  userId: string,
  patch: {
    emailEnabled?: boolean | null
    emailAddress?: string | null
    digestMinutes?: number | null
    mutedKinds?: string[] | null
    quietHoursStart?: string | null
    quietHoursEnd?: string | null
  },
): Promise<NotificationPreference> {
  const current = await getNotificationPreference(userId)
  const emailAddress =
    patch.emailAddress !== undefined ? normalizeEmailAddress(patch.emailAddress) : current.emailAddress
  const digestRaw = patch.digestMinutes !== undefined && patch.digestMinutes !== null ? patch.digestMinutes : current.digestMinutes
  if (typeof digestRaw !== 'number' || !Number.isFinite(digestRaw) || digestRaw < 0 || digestRaw > 60) {
    throw new Error('摘要间隔必须在 0–60 分钟之间')
  }
  const quiet = normalizeQuietHoursRange(
    patch.quietHoursStart !== undefined ? patch.quietHoursStart : current.quietHoursStart,
    patch.quietHoursEnd !== undefined ? patch.quietHoursEnd : current.quietHoursEnd,
  )
  const next: NotificationPreference = {
    ...current,
    emailEnabled: patch.emailEnabled !== undefined && patch.emailEnabled !== null ? patch.emailEnabled === true : current.emailEnabled,
    emailAddress,
    digestMinutes: Math.trunc(digestRaw),
    mutedKinds:
      patch.mutedKinds !== undefined && patch.mutedKinds !== null
        ? [...new Set(patch.mutedKinds.filter((kind): kind is string => typeof kind === 'string' && kind.length > 0))].slice(0, 50)
        : current.mutedKinds,
    quietHoursStart: quiet.start,
    quietHoursEnd: quiet.end,
    updatedAt: new Date().toISOString(),
  }
  return enqueue(async () => {
    const index = await readPreferences()
    index.preferences[userId] = next
    await writePreferences(index)
    return next
  })
}

/** 当前时刻处于静默时段时返回静默结束 ISO 时间，用于延迟通知展示与抑制邮件。 */
export async function getNotificationQuietUntil(
  userId: string,
  now: Date = new Date(),
): Promise<string | null> {
  const preference = await getNotificationPreference(userId)
  return quietHoursEndIso(preference, now)
}

export async function listEmailOutbox(): Promise<EmailOutboxMessage[]> {
  return (await readOutbox()).messages
}

export interface NotificationEmailInput {
  userId: string
  kind: string
  title: string
  summary: string
  taskId?: string | null
}

/** 若用户开启 email 且未静音该 kind，则写入 outbox（立即或按 digest 延迟聚合）。 */
export async function enqueueNotificationEmail(
  input: NotificationEmailInput,
  nowMs: number = Date.now(),
): Promise<EmailOutboxMessage | null> {
  const preference = await getNotificationPreference(input.userId)
  if (!preference.emailEnabled || preference.emailAddress === null) return null
  if (preference.mutedKinds.includes(input.kind)) return null
  if (isWithinQuietHours(preference, new Date(nowMs))) return null
  const { workspaceId } = await workspaceInfo()
  const createdIso = new Date(nowMs).toISOString()
  const scheduledAt = new Date(nowMs + preference.digestMinutes * 60_000).toISOString()
  const message: EmailOutboxMessage = {
    id: randomUUID(),
    userId: input.userId,
    to: preference.emailAddress,
    kind: input.kind,
    title: input.title,
    summary: input.summary,
    taskId: input.taskId ?? null,
    createdAt: createdIso,
    scheduledAt,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: null,
    sentAt: null,
    lastError: null,
  }
  void workspaceId
  return enqueue(async () => {
    const index = await readOutbox()
    index.messages.push(message)
    await writeOutbox(index)
    return message
  })
}

export async function enqueueNotificationEmailSafe(input: NotificationEmailInput): Promise<void> {
  try {
    await enqueueNotificationEmail(input)
  } catch (cause) {
    console.warn(
      '[notification-email] 入队失败（不影响主流程）:',
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

/** 最小 SMTP 发送器（支持直接 TLS 或明文 + STARTTLS + AUTH LOGIN）。 */
export async function sendSmtpMail(
  config: SmtpDeliveryConfig,
  message: { to: string; subject: string; text: string },
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let socket: net.Socket | tls.TLSSocket = config.secure
      ? tls.connect({ host: config.host, port: config.port, servername: config.host })
      : net.connect({ host: config.host, port: config.port })
    let buffer = ''
    let waiting: { resolve: (text: string) => void; reject: (error: Error) => void } | null = null
    const cleanup = (): void => {
      socket.removeAllListeners()
      socket.destroy()
    }
    const fail = (error: Error): void => {
      cleanup()
      reject(error)
    }
    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString('utf8')
      if (waiting && /\r?\n/.test(buffer)) {
        // 简化响应读取：等待以 "NNN " 开头的完整行（多行响应拼到最后一个 code 行）。
        const lines = buffer.split(/\r?\n/).filter((line) => line.length > 0)
        const last = lines[lines.length - 1] ?? ''
        if (/^\d{3} /.test(last)) {
          const text = buffer
          buffer = ''
          const current = waiting
          waiting = null
          current.resolve(text)
        }
      }
    }
    const attach = (): void => {
      socket.on('data', onData)
      socket.on('error', (error) => {
        if (waiting) {
          const current = waiting
          waiting = null
          current.reject(error)
        } else fail(error)
      })
    }
    attach()
    const readResponse = (): Promise<string> =>
      new Promise<string>((resolveResp, rejectResp) => {
        if (buffer.length > 0) {
          const lines = buffer.split(/\r?\n/).filter((line) => line.length > 0)
          const last = lines[lines.length - 1] ?? ''
          if (/^\d{3} /.test(last)) {
            const text = buffer
            buffer = ''
            resolveResp(text)
            return
          }
        }
        waiting = { resolve: resolveResp, reject: rejectResp }
      })
    const expectCode = async (allowed: number[]): Promise<string> => {
      const text = await readResponse()
      const lastLine = text.split(/\r?\n/).filter((l) => l.length > 0).pop() ?? ''
      const code = Number.parseInt(lastLine.slice(0, 3), 10)
      if (!allowed.includes(code)) throw new Error(`SMTP 响应异常：${lastLine.slice(0, 120)}`)
      return text
    }
    const send = (line: string): void => {
      socket.write(`${line}\r\n`)
    }
    void (async () => {
      try {
        await expectCode([220])
        send(`EHLO ${config.host}`)
        let ehlo = await expectCode([250])
        if (!config.secure && /STARTTLS/i.test(ehlo)) {
          send('STARTTLS')
          await expectCode([220])
          socket.removeListener('data', onData)
          socket = tls.connect({ socket: socket as net.Socket, servername: config.host })
          attach()
          send(`EHLO ${config.host}`)
          ehlo = await expectCode([250])
        }
        if (config.user !== null && config.password !== null) {
          send('AUTH LOGIN')
          await expectCode([334])
          send(Buffer.from(config.user, 'utf8').toString('base64'))
          await expectCode([334])
          send(Buffer.from(config.password, 'utf8').toString('base64'))
          await expectCode([235])
        }
        send(`MAIL FROM:<${config.from}>`)
        await expectCode([250])
        send(`RCPT TO:<${message.to}>`)
        await expectCode([250, 251])
        send('DATA')
        await expectCode([354])
        const headers = [
          `From: ${config.from}`,
          `To: ${message.to}`,
          `Subject: =?UTF-8?B?${Buffer.from(message.subject, 'utf8').toString('base64')}?=`,
          'MIME-Version: 1.0',
          'Content-Type: text/plain; charset=UTF-8',
          'Content-Transfer-Encoding: 8bit',
          'List-Unsubscribe: <mailto:unsubscribe@localhost>',
        ]
        const data = [...headers, '', message.text].join('\r\n').replace(/^\./gm, '..')
        socket.write(`${data}\r\n.\r\n`)
        await expectCode([250])
        send('QUIT')
        cleanup()
        resolve()
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)))
      }
    })()
  })
}

/** 处理 outbox 中到期的 pending 消息；同一用户同批聚合为一封（仅摘要+链接）。 */
export async function flushEmailOutbox(options: {
  sender?: (message: { to: string; subject: string; text: string }) => Promise<void>
  nowMs?: number
} = {}): Promise<{ sent: number; failed: number; skipped: number; emails: number }> {
  const nowMs = options.nowMs ?? Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const { messages } = await readOutbox()
  const prefs = (await readPreferences()).preferences
  const due = messages.filter(
    (message) =>
      message.status === 'pending' &&
      message.scheduledAt <= nowIso &&
      (message.nextAttemptAt === null || message.nextAttemptAt <= nowIso),
  )
  if (due.length === 0) return { sent: 0, failed: 0, skipped: 0, emails: 0 }
  const { workspaceId } = await workspaceInfo()
  const publicUrl = process.env.WORKING_PLANE_PUBLIC_URL?.trim().replace(/\/$/, '') || 'http://127.0.0.1:4000'
  const notificationsUrl = `${publicUrl}/notifications`
  const groups = new Map<string, EmailOutboxMessage[]>()
  for (const message of due) {
    const list = groups.get(message.userId) ?? []
    list.push(message)
    groups.set(message.userId, list)
  }
  const smtpConfig = readSmtpConfigFromEnv()
  let sent = 0
  let failed = 0
  let skipped = 0
  let emails = 0
  const updates = new Map<string, EmailOutboxMessage>()
  for (const [userId, group] of groups) {
    const preference = prefs[userId]
    if (preference === undefined || !preference.emailEnabled || preference.emailAddress === null) {
      for (const message of group) {
        updates.set(message.id, { ...message, status: 'skipped', lastError: 'email_disabled', sentAt: null })
        skipped += 1
      }
      continue
    }
    const filtered = group.filter((message) => !preference.mutedKinds.includes(message.kind))
    for (const message of group) {
      if (!filtered.includes(message)) {
        updates.set(message.id, { ...message, status: 'skipped', lastError: 'kind_muted', sentAt: null })
        skipped += 1
      }
    }
    if (filtered.length === 0) continue
    const title =
      filtered.length === 1
        ? filtered[0].title
        : `Working Plane 通知摘要（${filtered.length} 条）`
    const text = buildNotificationEmailBody({
      title,
      summaries: filtered.map((message) => `${message.title} — ${message.summary}`.slice(0, 300)),
      notificationsUrl,
    })
    const to = preference.emailAddress
    emails += 1
    try {
      if (options.sender !== undefined) {
        await options.sender({ to, subject: title, text })
      } else if (smtpConfig !== null) {
        await sendSmtpMail(smtpConfig, { to, subject: title, text })
      } else {
        throw new Error('smtp_not_configured')
      }
      void workspaceId
      for (const message of filtered) {
        updates.set(message.id, {
          ...message,
          status: 'sent',
          attempts: message.attempts + 1,
          sentAt: nowIso,
          lastError: null,
        })
        sent += 1
      }
    } catch (cause) {
      const errorText = cause instanceof Error ? cause.message : String(cause)
      for (const message of filtered) {
        const attempts = message.attempts + 1
        const terminal = attempts >= MAX_SEND_ATTEMPTS || errorText === 'smtp_not_configured'
        updates.set(message.id, {
          ...message,
          status: terminal ? 'failed' : 'pending',
          attempts,
          nextAttemptAt: terminal ? null : new Date(nowMs + Math.min(3_600_000, 60_000 * 2 ** (attempts - 1))).toISOString(),
          lastError: errorText.slice(0, 200),
        })
        if (terminal) failed += 1
      }
    }
  }
  await enqueue(async () => {
    const index = await readOutbox()
    index.messages = index.messages.map((message) => updates.get(message.id) ?? message)
    await writeOutbox(index)
  })
  return { sent, failed, skipped, emails }
}
