/**
 * Plane P2-6b：审计日志外部转发存储与投递（工作区级配置）。
 *
 * - `<dataDir>/audit-forwarders.json` 保存转发配置（含 secret；仅服务端使用，GraphQL 不回显）；
 * - `<dataDir>/audit-forward-deliveries.json` 保存最近投递日志（上限 500）；
 * - `tickAuditForwarders` 由后台定时器按工作区调用（测试可直接传入 now / mock fetch）；
 * - 事件经 P1-6b 脱敏后批量 POST，HMAC-SHA256 签名；失败指数退避，5 次后 dead-letter。
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { exportAuditEvents } from './audit'
import { redactAuditEvent } from '../src/domain/auditLog'
import {
  AUDIT_FORWARD_BATCH_SIZE,
  AUDIT_FORWARD_DELIVERY_MAX_RECORDS,
  AUDIT_FORWARD_MAX_ATTEMPTS,
  forwarderDeadLetter,
  matchesAuditForwardPrefixes,
  nextAuditForwardRetryAt,
  normalizeAuditForwarderName,
  normalizeAuditForwarderStored,
  normalizeAuditForwarderUrl,
  normalizeAuditEventPrefixes,
  normalizeAuditForwardDelivery,
  type AuditForwardDelivery,
  type AuditForwarder,
} from '../src/domain/auditForward'
import { enqueue, getDataDir, readJsonOrNull, workspaceInfo, writeTextAtomic } from './storage'

const FORWARDERS_FILE = 'audit-forwarders.json'
const DELIVERIES_FILE = 'audit-forward-deliveries.json'

interface ForwardersIndex {
  forwarders: AuditForwarder[]
}

interface DeliveriesIndex {
  deliveries: AuditForwardDelivery[]
}

function forwardersPath(): string {
  return join(getDataDir(), FORWARDERS_FILE)
}

function deliveriesPath(): string {
  return join(getDataDir(), DELIVERIES_FILE)
}

async function readForwarders(): Promise<ForwardersIndex> {
  const parsed = (await readJsonOrNull(forwardersPath())) as Partial<ForwardersIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.forwarders)) {
    return { forwarders: [] }
  }
  return {
    forwarders: parsed.forwarders
      .map(normalizeAuditForwarderStored)
      .filter((item): item is AuditForwarder => item !== null),
  }
}

async function writeForwarders(index: ForwardersIndex): Promise<void> {
  await writeTextAtomic(forwardersPath(), `${JSON.stringify(index, null, 2)}\n`)
}

async function readDeliveries(): Promise<DeliveriesIndex> {
  const parsed = (await readJsonOrNull(deliveriesPath())) as Partial<DeliveriesIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.deliveries)) {
    return { deliveries: [] }
  }
  return {
    deliveries: parsed.deliveries
      .map(normalizeAuditForwardDelivery)
      .filter((item): item is AuditForwardDelivery => item !== null),
  }
}

async function writeDeliveries(index: DeliveriesIndex): Promise<void> {
  await writeTextAtomic(deliveriesPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function generateSecret(): string {
  return `whf_${randomBytes(24).toString('base64url')}`
}

export async function listAuditForwarders(): Promise<AuditForwarder[]> {
  const index = await readForwarders()
  return [...index.forwarders].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function getAuditForwarder(id: string): Promise<AuditForwarder | null> {
  const index = await readForwarders()
  return index.forwarders.find((item) => item.id === id) ?? null
}

export async function createAuditForwarder(
  input: { name: string; url: string; eventPrefixes?: string[] | null; enabled?: boolean | null },
  createdBy: string,
): Promise<{ forwarder: AuditForwarder; secret: string }> {
  const name = normalizeAuditForwarderName(input.name)
  const url = normalizeAuditForwarderUrl(input.url)
  const eventPrefixes = normalizeAuditEventPrefixes(input.eventPrefixes ?? ['*'])
  const now = new Date().toISOString()
  const secret = generateSecret()
  const forwarder: AuditForwarder = {
    id: randomUUID(),
    name,
    url,
    enabled: input.enabled !== false,
    eventPrefixes,
    secret,
    createdAt: now,
    createdBy,
    updatedAt: now,
    lastEventId: null,
    lastEventAt: null,
    consecutiveFailures: 0,
    nextAttemptAt: null,
  }
  return enqueue(async () => {
    const index = await readForwarders()
    index.forwarders.push(forwarder)
    await writeForwarders(index)
    return { forwarder, secret }
  })
}

export async function updateAuditForwarder(
  id: string,
  patch: {
    name?: string | null
    url?: string | null
    enabled?: boolean | null
    eventPrefixes?: string[] | null
  },
): Promise<AuditForwarder> {
  return enqueue(async () => {
    const index = await readForwarders()
    const position = index.forwarders.findIndex((item) => item.id === id)
    if (position < 0) throw new Error('审计转发配置不存在')
    const current = index.forwarders[position]
    const next: AuditForwarder = {
      ...current,
      name: patch.name !== undefined && patch.name !== null ? normalizeAuditForwarderName(patch.name) : current.name,
      url: patch.url !== undefined && patch.url !== null ? normalizeAuditForwarderUrl(patch.url) : current.url,
      enabled: patch.enabled !== undefined && patch.enabled !== null ? patch.enabled === true : current.enabled,
      eventPrefixes:
        patch.eventPrefixes !== undefined
          ? normalizeAuditEventPrefixes(patch.eventPrefixes)
          : current.eventPrefixes,
      updatedAt: new Date().toISOString(),
    }
    // 配置更新后重置退避 / dead-letter 状态，允许重新尝试。
    if (patch.enabled === true || patch.url !== undefined || patch.eventPrefixes !== undefined) {
      next.consecutiveFailures = 0
      next.nextAttemptAt = null
    }
    index.forwarders[position] = next
    await writeForwarders(index)
    return next
  })
}

export async function deleteAuditForwarder(id: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readForwarders()
    const next = index.forwarders.filter((item) => item.id !== id)
    if (next.length === index.forwarders.length) throw new Error('审计转发配置不存在')
    await writeForwarders({ forwarders: next })
    return true
  })
}

export async function listAuditForwardDeliveries(
  forwarderId?: string | null,
  limit = 50,
): Promise<AuditForwardDelivery[]> {
  const index = await readDeliveries()
  const filtered = index.deliveries
    .filter((item) => (forwarderId ? item.forwarderId === forwarderId : true))
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))
  return filtered.slice(0, Math.min(200, Math.max(1, limit)))
}

async function recordDelivery(delivery: AuditForwardDelivery): Promise<void> {
  await enqueue(async () => {
    const index = await readDeliveries()
    index.deliveries.push(delivery)
    if (index.deliveries.length > AUDIT_FORWARD_DELIVERY_MAX_RECORDS) {
      index.deliveries = index.deliveries
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, AUDIT_FORWARD_DELIVERY_MAX_RECORDS)
    }
    await writeDeliveries(index)
  })
}

async function persistForwarder(updated: AuditForwarder): Promise<void> {
  await enqueue(async () => {
    const index = await readForwarders()
    const position = index.forwarders.findIndex((item) => item.id === updated.id)
    if (position >= 0) {
      index.forwarders[position] = updated
      await writeForwarders(index)
    }
  })
}

/** 在当前工作区上下文中执行一次转发投递扫描（测试可注入 now）。 */
export async function tickAuditForwarders(nowMs: number = Date.now()): Promise<{
  attempted: number
  succeeded: number
  failed: number
}> {
  const { workspaceId } = await workspaceInfo()
  const forwarders = await listAuditForwarders()
  let attempted = 0
  let succeeded = 0
  let failed = 0
  for (const forwarder of forwarders) {
    if (!forwarder.enabled || forwarderDeadLetter(forwarder)) continue
    if (forwarder.nextAttemptAt !== null) {
      const nextMs = Date.parse(forwarder.nextAttemptAt)
      if (Number.isFinite(nextMs) && nextMs > nowMs) continue
    }
    const events = (await exportAuditEvents({ workspaceId })).slice().reverse()
    let start = 0
    if (forwarder.lastEventId !== null) {
      const idx = events.findIndex((event) => event.id === forwarder.lastEventId)
      if (idx >= 0) {
        start = idx + 1
      } else if (forwarder.lastEventAt !== null) {
        const after = events.findIndex((event) => event.at > (forwarder.lastEventAt as string))
        start = after >= 0 ? after : events.length
      }
    }
    const pending = events
      .slice(start)
      .filter((event) => matchesAuditForwardPrefixes(event.action, forwarder.eventPrefixes))
      .slice(0, AUDIT_FORWARD_BATCH_SIZE)
    if (pending.length === 0) continue
    attempted += 1
    const safeEvents = pending.map((event) => redactAuditEvent(event))
    const body = JSON.stringify({
      workspaceId,
      forwarderId: forwarder.id,
      events: safeEvents,
    })
    const signature = `sha256=${createHmac('sha256', forwarder.secret).update(body).digest('hex')}`
    const deliveryId = randomUUID()
    const lastEvent = pending[pending.length - 1]
    try {
      const response = await fetch(forwarder.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-wp-audit-delivery': deliveryId,
          'x-wp-audit-signature': signature,
          'x-wp-audit-event-count': String(pending.length),
        },
        body,
        signal: AbortSignal.timeout(5_000),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      succeeded += 1
      const updated: AuditForwarder = {
        ...forwarder,
        lastEventId: lastEvent.id,
        lastEventAt: lastEvent.at,
        consecutiveFailures: 0,
        nextAttemptAt: null,
        updatedAt: new Date(nowMs).toISOString(),
      }
      await persistForwarder(updated)
      await recordDelivery({
        id: deliveryId,
        forwarderId: forwarder.id,
        at: new Date(nowMs).toISOString(),
        status: 'success',
        eventCount: pending.length,
        statusCode: response.status,
        error: null,
        lastEventId: lastEvent.id,
      })
    } catch (cause) {
      failed += 1
      const failures = forwarder.consecutiveFailures + 1
      const dead = failures >= AUDIT_FORWARD_MAX_ATTEMPTS
      const updated: AuditForwarder = {
        ...forwarder,
        consecutiveFailures: failures,
        nextAttemptAt: dead ? null : nextAuditForwardRetryAt(failures, nowMs),
        updatedAt: new Date(nowMs).toISOString(),
      }
      await persistForwarder(updated)
      await recordDelivery({
        id: deliveryId,
        forwarderId: forwarder.id,
        at: new Date(nowMs).toISOString(),
        status: dead ? 'dead_letter' : 'failed',
        eventCount: pending.length,
        statusCode: null,
        error: (cause instanceof Error ? cause.message : String(cause)).slice(0, 300),
        lastEventId: null,
      })
    }
  }
  return { attempted, succeeded, failed }
}
