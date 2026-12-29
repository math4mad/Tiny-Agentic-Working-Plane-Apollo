/**
 * Plane P2-6b：审计日志外部转发（SIEM/Webhook）领域模型与纯函数。
 */
export const AUDIT_FORWARD_MAX_ATTEMPTS = 5
export const AUDIT_FORWARD_BATCH_SIZE = 100
export const AUDIT_FORWARD_DELIVERY_MAX_RECORDS = 500

export interface AuditForwarder {
  id: string
  name: string
  url: string
  enabled: boolean
  eventPrefixes: string[]
  secret: string
  createdAt: string
  createdBy: string
  updatedAt: string
  lastEventId: string | null
  lastEventAt: string | null
  consecutiveFailures: number
  nextAttemptAt: string | null
}

export interface AuditForwarderView extends Omit<AuditForwarder, 'secret'> {
  deadLetter: boolean
}

export interface AuditForwardDelivery {
  id: string
  forwarderId: string
  at: string
  status: 'success' | 'failed' | 'dead_letter'
  eventCount: number
  statusCode: number | null
  error: string | null
  lastEventId: string | null
}

export function normalizeAuditForwarderUrl(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('转发 URL 不能为空')
  const text = raw.trim()
  if (text.length === 0) throw new Error('转发 URL 不能为空')
  if (text.length > 1000) throw new Error('转发 URL 过长')
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    throw new Error('转发 URL 格式不合法')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('转发 URL 仅支持 http / https')
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error('转发 URL 不能包含内嵌账号密码')
  }
  return parsed.toString()
}

export function normalizeAuditForwarderName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('转发名称不能为空')
  const name = raw.trim()
  if (name.length === 0) throw new Error('转发名称不能为空')
  if (name.length > 80) throw new Error('转发名称不能超过 80 个字符')
  return name
}

export function normalizeAuditEventPrefixes(raw: unknown): string[] {
  if (raw === undefined || raw === null) return ['*']
  if (!Array.isArray(raw)) throw new Error('事件过滤必须为数组')
  const prefixes = [
    ...new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .map((item) => item.slice(0, 120)),
    ),
  ].slice(0, 50)
  if (prefixes.length === 0) throw new Error('至少配置一个事件过滤（如 * 或 task.*）')
  return prefixes
}

export function matchesAuditForwardPrefixes(action: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => {
    if (prefix === '*') return true
    if (prefix.endsWith('*')) return action.startsWith(prefix.slice(0, -1))
    return action === prefix
  })
}

export function normalizeAuditForwarderStored(raw: unknown): AuditForwarder | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<AuditForwarder>
  if (typeof item.id !== 'string' || item.id.length === 0) return null
  if (typeof item.name !== 'string' || item.name.length === 0) return null
  if (typeof item.url !== 'string' || item.url.length === 0) return null
  if (typeof item.secret !== 'string' || item.secret.length < 16) return null
  if (typeof item.createdAt !== 'string' || item.createdAt.length === 0) return null
  const eventPrefixes = Array.isArray(item.eventPrefixes)
    ? item.eventPrefixes.filter((p): p is string => typeof p === 'string' && p.length > 0)
    : ['*']
  return {
    id: item.id,
    name: item.name,
    url: item.url,
    enabled: item.enabled !== false,
    eventPrefixes: eventPrefixes.length > 0 ? eventPrefixes : ['*'],
    secret: item.secret,
    createdAt: item.createdAt,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : item.createdAt,
    lastEventId: typeof item.lastEventId === 'string' && item.lastEventId.length > 0 ? item.lastEventId : null,
    lastEventAt: typeof item.lastEventAt === 'string' && item.lastEventAt.length > 0 ? item.lastEventAt : null,
    consecutiveFailures:
      typeof item.consecutiveFailures === 'number' && Number.isFinite(item.consecutiveFailures) && item.consecutiveFailures >= 0
        ? Math.trunc(item.consecutiveFailures)
        : 0,
    nextAttemptAt:
      typeof item.nextAttemptAt === 'string' && item.nextAttemptAt.length > 0 ? item.nextAttemptAt : null,
  }
}

export function normalizeAuditForwardDelivery(raw: unknown): AuditForwardDelivery | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<AuditForwardDelivery>
  if (typeof item.id !== 'string' || typeof item.forwarderId !== 'string' || typeof item.at !== 'string') return null
  const status = item.status === 'success' || item.status === 'failed' || item.status === 'dead_letter' ? item.status : 'failed'
  return {
    id: item.id,
    forwarderId: item.forwarderId,
    at: item.at,
    status,
    eventCount: typeof item.eventCount === 'number' ? Math.trunc(item.eventCount) : 0,
    statusCode: typeof item.statusCode === 'number' ? item.statusCode : null,
    error: typeof item.error === 'string' ? item.error : null,
    lastEventId: typeof item.lastEventId === 'string' ? item.lastEventId : null,
  }
}

export function forwarderDeadLetter(forwarder: Pick<AuditForwarder, 'consecutiveFailures'>): boolean {
  return forwarder.consecutiveFailures >= AUDIT_FORWARD_MAX_ATTEMPTS
}

export function nextAuditForwardRetryAt(failures: number, nowMs: number): string {
  const delayMs = Math.min(3_600_000, 5_000 * 2 ** Math.max(0, failures - 1))
  return new Date(nowMs + delayMs).toISOString()
}

export function toAuditForwarderView(forwarder: AuditForwarder): AuditForwarderView {
  const { secret: _secret, ...rest } = forwarder
  return { ...rest, deadLetter: forwarderDeadLetter(forwarder) }
}
