/**
 * Plane P2-4a：通知偏好与 Email outbox 领域模型（默认关闭 email）。
 */
export interface NotificationPreference {
  emailEnabled: boolean
  emailAddress: string | null
  /** 0 = 即时发送；>0 = 聚合摘要间隔（分钟，默认 5，最大 60）。 */
  digestMinutes: number
  mutedKinds: string[]
  /** 静默时段开始（HH:mm，本地时间）；与结束时间同时为空表示未启用。 */
  quietHoursStart: string | null
  /** 静默时段结束（HH:mm，本地时间）。 */
  quietHoursEnd: string | null
  updatedAt: string
}

export const DEFAULT_NOTIFICATION_PREFERENCE: NotificationPreference = {
  emailEnabled: false,
  emailAddress: null,
  digestMinutes: 5,
  mutedKinds: [],
  quietHoursStart: null,
  quietHoursEnd: null,
  updatedAt: new Date(0).toISOString(),
}

function normalizeQuietHoursTime(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('静默时段格式应为 HH:mm')
  const text = raw.trim()
  if (text.length === 0) return null
  const match = /^(\d{1,2}):(\d{2})$/.exec(text)
  if (!match) throw new Error('静默时段格式应为 HH:mm')
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error('静默时段格式应为 HH:mm')
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

export function normalizeQuietHoursRange(
  startRaw: unknown,
  endRaw: unknown,
): { start: string | null; end: string | null } {
  const start = normalizeQuietHoursTime(startRaw)
  const end = normalizeQuietHoursTime(endRaw)
  if ((start === null) !== (end === null)) {
    throw new Error('静默时段需要同时设置开始和结束时间')
  }
  return { start, end }
}

function minutesOfDay(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

/** 当前时刻是否处于用户静默时段（支持跨午夜，如 22:00–08:00）。 */
export function isWithinQuietHours(preference: NotificationPreference, now: Date = new Date()): boolean {
  const start = preference.quietHoursStart
  const end = preference.quietHoursEnd
  if (start === null || end === null || start === end) return false
  const s = minutesOfDay(start)
  const e = minutesOfDay(end)
  const m = now.getHours() * 60 + now.getMinutes()
  return s < e ? m >= s && m < e : m >= s || m < e
}

/** 若当前处于静默时段，返回静默结束的 ISO 时间；否则返回 null。 */
export function quietHoursEndIso(
  preference: NotificationPreference,
  now: Date = new Date(),
): string | null {
  if (!isWithinQuietHours(preference, now)) return null
  const end = preference.quietHoursEnd
  if (end === null) return null
  const [h, m] = end.split(':').map(Number)
  const candidate = new Date(now)
  candidate.setHours(h, m, 0, 0)
  if (candidate.getTime() <= now.getTime()) candidate.setDate(candidate.getDate() + 1)
  return candidate.toISOString()
}

export function normalizeEmailAddress(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('邮箱地址不合法')
  const text = raw.trim().toLowerCase()
  if (text.length === 0) return null
  if (text.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
    throw new Error('邮箱地址格式不合法')
  }
  return text
}

export function normalizeNotificationPreference(
  raw: unknown,
  now: string = new Date().toISOString(),
): NotificationPreference {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_NOTIFICATION_PREFERENCE, updatedAt: now }
  }
  const item = raw as Partial<NotificationPreference>
  const digestRaw = typeof item.digestMinutes === 'number' && Number.isFinite(item.digestMinutes)
    ? Math.trunc(item.digestMinutes)
    : 5
  return {
    emailEnabled: item.emailEnabled === true,
    emailAddress:
      typeof item.emailAddress === 'string' && item.emailAddress.trim().length > 0
        ? item.emailAddress.trim().toLowerCase()
        : null,
    digestMinutes: Math.min(60, Math.max(0, digestRaw)),
    mutedKinds: Array.isArray(item.mutedKinds)
      ? [...new Set(item.mutedKinds.filter((kind): kind is string => typeof kind === 'string' && kind.length > 0))].slice(0, 50)
      : [],
    quietHoursStart:
      typeof item.quietHoursStart === 'string' && /^\d{1,2}:\d{2}$/.test(item.quietHoursStart)
        ? normalizeQuietHoursTime(item.quietHoursStart)
        : null,
    quietHoursEnd:
      typeof item.quietHoursEnd === 'string' && /^\d{1,2}:\d{2}$/.test(item.quietHoursEnd)
        ? normalizeQuietHoursTime(item.quietHoursEnd)
        : null,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : now,
  }
}

export interface EmailOutboxMessage {
  id: string
  userId: string
  to: string
  kind: string
  title: string
  summary: string
  taskId: string | null
  createdAt: string
  scheduledAt: string
  status: 'pending' | 'sent' | 'failed' | 'skipped'
  attempts: number
  nextAttemptAt: string | null
  sentAt: string | null
  lastError: string | null
}

export function normalizeEmailOutboxMessage(raw: unknown): EmailOutboxMessage | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<EmailOutboxMessage>
  if (typeof item.id !== 'string' || typeof item.userId !== 'string' || typeof item.to !== 'string') return null
  if (typeof item.createdAt !== 'string') return null
  const status = item.status === 'sent' || item.status === 'failed' || item.status === 'skipped' || item.status === 'pending' ? item.status : 'pending'
  return {
    id: item.id,
    userId: item.userId,
    to: item.to,
    kind: typeof item.kind === 'string' ? item.kind : 'notification',
    title: typeof item.title === 'string' ? item.title : '',
    summary: typeof item.summary === 'string' ? item.summary : '',
    taskId: typeof item.taskId === 'string' ? item.taskId : null,
    createdAt: item.createdAt,
    scheduledAt: typeof item.scheduledAt === 'string' && item.scheduledAt.length > 0 ? item.scheduledAt : item.createdAt,
    status,
    attempts: typeof item.attempts === 'number' && item.attempts >= 0 ? Math.trunc(item.attempts) : 0,
    nextAttemptAt: typeof item.nextAttemptAt === 'string' && item.nextAttemptAt.length > 0 ? item.nextAttemptAt : null,
    sentAt: typeof item.sentAt === 'string' && item.sentAt.length > 0 ? item.sentAt : null,
    lastError: typeof item.lastError === 'string' ? item.lastError : null,
  }
}

export interface SmtpDeliveryConfig {
  host: string
  port: number
  secure: boolean
  user: string | null
  password: string | null
  from: string
}

export function readSmtpConfigFromEnv(
  env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {},
): SmtpDeliveryConfig | null {
  const host = env.WORKING_PLANE_SMTP_HOST?.trim()
  if (!host) return null
  const portRaw = env.WORKING_PLANE_SMTP_PORT?.trim()
  const portParsed = portRaw ? Number.parseInt(portRaw, 10) : 587
  const secureRaw = env.WORKING_PLANE_SMTP_SECURE?.trim().toLowerCase()
  const secure = secureRaw === '1' || secureRaw === 'true' || secureRaw === 'yes' || portParsed === 465
  const from = env.WORKING_PLANE_SMTP_FROM?.trim() || env.WORKING_PLANE_SMTP_USER?.trim() || 'working-plane@localhost'
  return {
    host,
    port: Number.isFinite(portParsed) && portParsed > 0 ? portParsed : 587,
    secure,
    user: env.WORKING_PLANE_SMTP_USER?.trim() || null,
    password: env.WORKING_PLANE_SMTP_PASSWORD ?? null,
    from,
  }
}

export function buildNotificationEmailBody(input: {
  title: string
  summaries: readonly string[]
  notificationsUrl: string
}): string {
  const lines = [
    'Working Plane 通知',
    '',
    input.title,
    '',
    ...input.summaries.map((summary) => `- ${summary}`),
    '',
    `查看通知中心：${input.notificationsUrl}`,
    '可在通知偏好中关闭邮件通知。',
    '',
    '（此邮件仅包含摘要与链接，不含完整任务正文或敏感信息。）',
  ]
  return lines.join('\n')
}
