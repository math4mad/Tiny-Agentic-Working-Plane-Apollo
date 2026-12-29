/**
 * Plane 吸纳 P0-2a：Webhook v2 出站端点存储与签名投递。
 *
 * 存储：`<workspace dataDir>/webhook-endpoints.json` `{ endpoints: WebhookEndpoint[] }`。
 *
 * - 端点创建 / 更新 / 删除 / 轮换 secret 经 resolver 校验 Human 工作区 owner/admin；
 * - 投递使用 Node fetch POST，超时 + 全局并发信号量；失败只记录日志，绝不阻断主流程；
 * - 请求头：X-WP-Delivery / X-WP-Event / X-WP-Signature（原始 body 的 HMAC-SHA256 hex）；
 * - 读取 / 列表返回脱敏视图，secret 仅创建与轮换时返回一次，不写入审计详情。
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import {
  isWebhookEventMatch,
  normalizeWebhookEndpoint,
  normalizeWebhookEndpointName,
  normalizeWebhookEndpointUrl,
  normalizeWebhookEvents,
  normalizeWebhookProjectIds,
  WEBHOOK_TEST_EVENT,
  type WebhookDeliveryAttempt,
  type WebhookDeliveryPayload,
  type WebhookEndpoint,
  type WebhookEndpointDraft,
  type WebhookEndpointPatch,
  type WebhookTestResult,
} from '../src/domain/webhook'
import { enqueue, getDataDir, readJsonOrNull, workspaceInfo, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const WEBHOOK_ENDPOINTS_FILE = 'webhook-endpoints.json'
const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_MAX_CONCURRENT = 8

interface WebhookEndpointsIndex {
  endpoints: WebhookEndpoint[]
}

function indexPath(): string {
  return join(getDataDir(), WEBHOOK_ENDPOINTS_FILE)
}

function parseIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback
}

function webhookTimeoutMs(): number {
  return parseIntEnv('WORKING_PLANE_WEBHOOK_TIMEOUT_MS', DEFAULT_TIMEOUT_MS)
}

function webhookMaxConcurrent(): number {
  return parseIntEnv('WORKING_PLANE_WEBHOOK_MAX_CONCURRENT', DEFAULT_MAX_CONCURRENT)
}

async function readIndex(): Promise<WebhookEndpointsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<WebhookEndpointsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.endpoints)) {
    return { endpoints: [] }
  }
  return {
    endpoints: parsed.endpoints
      .map(normalizeWebhookEndpoint)
      .filter((endpoint): endpoint is WebhookEndpoint => endpoint !== null),
  }
}

async function writeIndex(index: WebhookEndpointsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function generateSecret(): string {
  return `whsec_${randomBytes(24).toString('hex')}`
}

async function assertValidProjectIds(projectIds: readonly string[]): Promise<void> {
  if (projectIds.length === 0) return
  const org = await getWorkspaceOrg()
  const existing = new Set(org.projects.map((project) => project.id))
  for (const id of projectIds) {
    if (!existing.has(id)) throw new Error('Webhook 项目范围包含不存在的项目')
  }
}

/** 列出全部端点（含 secret 的内部记录；resolver 必须使用脱敏视图返回 GraphQL）。 */
export async function listWebhookEndpoints(): Promise<WebhookEndpoint[]> {
  const index = await readIndex()
  return [...index.endpoints].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  )
}

/** 按 id 读取端点（含 secret 的内部记录）。 */
export async function getWebhookEndpoint(id: string): Promise<WebhookEndpoint | null> {
  const endpointId = id.trim()
  if (endpointId.length === 0) return null
  const index = await readIndex()
  return index.endpoints.find((endpoint) => endpoint.id === endpointId) ?? null
}

/** 创建端点；返回内部记录与一次性明文 secret。 */
export async function createWebhookEndpoint(
  draft: WebhookEndpointDraft,
  createdBy: string,
): Promise<{ endpoint: WebhookEndpoint; secret: string }> {
  const name = normalizeWebhookEndpointName(draft.name)
  const url = normalizeWebhookEndpointUrl(draft.url)
  const events = normalizeWebhookEvents(draft.events)
  const projectIds = normalizeWebhookProjectIds(draft.projectIds)
  await assertValidProjectIds(projectIds)
  const { workspaceId } = await workspaceInfo()
  const now = new Date().toISOString()
  const secret = generateSecret()
  const endpoint: WebhookEndpoint = {
    id: randomUUID(),
    workspaceId,
    name,
    url,
    secret,
    events,
    projectIds,
    enabled: draft.enabled !== false,
    createdAt: now,
    updatedAt: now,
    createdBy,
    version: 1,
  }
  return enqueue(async () => {
    const index = await readIndex()
    index.endpoints.push(endpoint)
    await writeIndex(index)
    return { endpoint, secret }
  })
}

/** 更新端点（部分字段；支持 expectedVersion 乐观锁；不修改 secret）。 */
export async function updateWebhookEndpoint(
  id: string,
  patch: WebhookEndpointPatch,
): Promise<WebhookEndpoint> {
  const endpointId = id.trim()
  const name = patch.name !== undefined ? normalizeWebhookEndpointName(patch.name) : undefined
  const url = patch.url !== undefined ? normalizeWebhookEndpointUrl(patch.url) : undefined
  const events = patch.events !== undefined ? normalizeWebhookEvents(patch.events) : undefined
  const projectIds =
    patch.projectIds !== undefined ? normalizeWebhookProjectIds(patch.projectIds) : undefined
  if (projectIds !== undefined) await assertValidProjectIds(projectIds)
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.endpoints.findIndex((endpoint) => endpoint.id === endpointId)
    if (position < 0) throw new Error('Webhook endpoint 不存在')
    const current = index.endpoints[position]
    if (
      patch.expectedVersion !== undefined &&
      patch.expectedVersion !== null &&
      patch.expectedVersion !== current.version
    ) {
      throw new Error(`Webhook endpoint 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const updated: WebhookEndpoint = {
      ...current,
      name: name ?? current.name,
      url: url ?? current.url,
      events: events ?? current.events,
      projectIds: projectIds ?? current.projectIds,
      enabled: patch.enabled !== undefined ? patch.enabled === true : current.enabled,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.endpoints[position] = updated
    await writeIndex(index)
    return updated
  })
}

/** 删除端点。 */
export async function deleteWebhookEndpoint(id: string): Promise<boolean> {
  const endpointId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    const exists = index.endpoints.some((endpoint) => endpoint.id === endpointId)
    if (!exists) throw new Error('Webhook endpoint 不存在')
    index.endpoints = index.endpoints.filter((endpoint) => endpoint.id !== endpointId)
    await writeIndex(index)
    return true
  })
}

/** 轮换签名 secret；旧 secret 立即失效，新 secret 仅本次返回。 */
export async function rotateWebhookSecret(
  id: string,
): Promise<{ endpoint: WebhookEndpoint; secret: string }> {
  const endpointId = id.trim()
  const secret = generateSecret()
  return enqueue(async () => {
    const index = await readIndex()
    const position = index.endpoints.findIndex((endpoint) => endpoint.id === endpointId)
    if (position < 0) throw new Error('Webhook endpoint 不存在')
    const current = index.endpoints[position]
    const endpoint: WebhookEndpoint = {
      ...current,
      secret,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.endpoints[position] = endpoint
    await writeIndex(index)
    return { endpoint, secret }
  })
}

/** 计算 HMAC-SHA256 签名（对原始请求体 UTF-8 字节，hex 小写）。 */
export function computeWebhookSignature(secret: string, rawBody: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
}

/** 常量时间比较签名（供接收端 / 测试使用）。 */
export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  signature: string,
): boolean {
  const expected = Buffer.from(computeWebhookSignature(secret, rawBody), 'utf8')
  const actual = Buffer.from(signature.trim().toLowerCase(), 'utf8')
  if (expected.length !== actual.length) return false
  return timingSafeEqual(expected, actual)
}

// —— 全局并发信号量（限制同时进行的 webhook HTTP 投递数量） ——
let activeDeliveries = 0
const deliveryWaiters: Array<() => void> = []

function acquireDeliverySlot(): Promise<void> {
  const max = webhookMaxConcurrent()
  if (activeDeliveries < max) {
    activeDeliveries += 1
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    deliveryWaiters.push(() => {
      activeDeliveries += 1
      resolve()
    })
  })
}

function releaseDeliverySlot(): void {
  activeDeliveries = Math.max(0, activeDeliveries - 1)
  const next = deliveryWaiters.shift()
  if (next !== undefined) next()
}

async function deliverToEndpoint(
  endpoint: WebhookEndpoint,
  input: {
    event: string
    data: unknown
    previousAttributes?: Record<string, unknown> | null
    eventId?: string
    occurredAt?: string
  },
): Promise<WebhookDeliveryAttempt> {
  const eventId = input.eventId ?? randomUUID()
  const deliveryId = randomUUID()
  const occurredAt = input.occurredAt ?? new Date().toISOString()
  const payload: WebhookDeliveryPayload = {
    event: input.event,
    event_id: eventId,
    delivery_id: deliveryId,
    occurred_at: occurredAt,
    workspace_id: endpoint.workspaceId,
    previous_attributes: input.previousAttributes ?? {},
    data: input.data,
  }
  const rawBody = JSON.stringify(payload)
  const signature = computeWebhookSignature(endpoint.secret, rawBody)
  const startedAt = Date.now()
  await acquireDeliverySlot()
  try {
    const response = await fetch(endpoint.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Working-Plane-Webhook/2',
        'x-wp-delivery': deliveryId,
        'x-wp-event': input.event,
        'x-wp-signature': signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(webhookTimeoutMs()),
    })
    // 读取并丢弃响应体，释放底层连接资源。
    void response.arrayBuffer().catch(() => undefined)
    return {
      endpointId: endpoint.id,
      endpointName: endpoint.name,
      url: endpoint.url,
      event: input.event,
      eventId,
      deliveryId,
      occurredAt,
      ok: response.ok,
      statusCode: response.status,
      error: response.ok ? null : `HTTP ${response.status}`,
      durationMs: Date.now() - startedAt,
    }
  } catch (cause) {
    return {
      endpointId: endpoint.id,
      endpointName: endpoint.name,
      url: endpoint.url,
      event: input.event,
      eventId,
      deliveryId,
      occurredAt,
      ok: false,
      statusCode: null,
      error: cause instanceof Error ? cause.message : String(cause),
      durationMs: Date.now() - startedAt,
    }
  } finally {
    releaseDeliverySlot()
  }
}

/** 匹配事件的启用端点（事件模式 + 项目范围）。 */
function matchingEndpoints(
  endpoints: readonly WebhookEndpoint[],
  event: string,
  projectId: string | null,
): WebhookEndpoint[] {
  return endpoints.filter((endpoint) => {
    if (!endpoint.enabled) return false
    if (!isWebhookEventMatch(endpoint.events, event)) return false
    if (endpoint.projectIds.length === 0) return true
    return projectId !== null && endpoint.projectIds.includes(projectId)
  })
}

/**
 * 发出一次 Webhook 事件并投递到所有匹配端点。
 * 事件级 event_id 共享，每个端点的 delivery_id 独立；投递失败返回结果而不抛错。
 */
export async function emitWebhookEvent(input: {
  event: string
  data: unknown
  previousAttributes?: Record<string, unknown> | null
  projectId?: string | null
}): Promise<WebhookDeliveryAttempt[]> {
  const { workspaceId } = await workspaceInfo()
  const endpoints = await listWebhookEndpoints()
  const matched = matchingEndpoints(endpoints, input.event, input.projectId ?? null).filter(
    (endpoint) => endpoint.workspaceId === workspaceId,
  )
  if (matched.length === 0) return []
  const eventId = randomUUID()
  const occurredAt = new Date().toISOString()
  const attempts = await Promise.all(
    matched.map((endpoint) =>
      deliverToEndpoint(endpoint, {
        event: input.event,
        data: input.data,
        previousAttributes: input.previousAttributes ?? null,
        eventId,
        occurredAt,
      }),
    ),
  )
  for (const attempt of attempts) {
    if (!attempt.ok) {
      console.warn(
        `[webhook] 投递失败 endpoint=${attempt.endpointId} event=${attempt.event} delivery=${attempt.deliveryId}: ${attempt.error ?? 'unknown'}`,
      )
    }
  }
  return attempts
}

/** 后台安全触发 Webhook 事件：读取配置 / 网络失败只告警，不阻断调用方主流程。 */
export function emitWebhookEventSafe(input: {
  event: string
  data: unknown
  previousAttributes?: Record<string, unknown> | null
  projectId?: string | null
}): void {
  void emitWebhookEvent(input).catch((cause) => {
    console.warn(
      '[webhook] 事件投递调度失败（不影响主流程）:',
      cause instanceof Error ? cause.message : String(cause),
    )
  })
}

/** 向指定端点发送测试事件（忽略事件订阅与项目过滤；仍需有效端点）。 */
export async function testWebhookEndpoint(id: string): Promise<WebhookTestResult> {
  const endpoint = await getWebhookEndpoint(id)
  if (endpoint === null) throw new Error('Webhook endpoint 不存在')
  const testedAt = new Date().toISOString()
  const attempt = await deliverToEndpoint(endpoint, {
    event: WEBHOOK_TEST_EVENT,
    occurredAt: testedAt,
    data: {
      message: 'Working Plane webhook test',
      endpoint: {
        id: endpoint.id,
        name: endpoint.name,
        url: endpoint.url,
        events: endpoint.events,
      },
    },
  })
  return {
    ok: attempt.ok,
    statusCode: attempt.statusCode,
    error: attempt.error,
    deliveryId: attempt.deliveryId,
    eventId: attempt.eventId,
    event: attempt.event,
    durationMs: attempt.durationMs,
    testedAt,
  }
}

/** 计算 previous_attributes：只包含发生变化的字段及其变更前值。 */
export function diffWebhookAttributes(
  previous: unknown,
  next: unknown,
): Record<string, unknown> {
  if (
    typeof previous !== 'object' ||
    previous === null ||
    typeof next !== 'object' ||
    next === null
  ) {
    return {}
  }
  const before = previous as Record<string, unknown>
  const after = next as Record<string, unknown>
  const changed: Record<string, unknown> = {}
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of keys) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changed[key] = before[key] ?? null
    }
  }
  return changed
}
