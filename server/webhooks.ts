/**
 * Plane 吸纳 P0-2a / P0-2b：Webhook v2 出站端点存储、签名投递、投递日志、重试与重放。
 *
 * 存储（均位于 `<workspace dataDir>/`）：
 * - `webhook-endpoints.json` `{ endpoints: WebhookEndpoint[] }`；
 * - `webhook-deliveries.json` `{ deliveries: WebhookDelivery[] }`（保留上限可配置）。
 *
 * 投递语义：
 * - 创建 / 更新 / 删除 / 轮换 secret / 重放 经 resolver 校验 Human 工作区 owner/admin；
 * - Node fetch POST，超时 + 全局并发信号量；失败不阻断主流程；
 * - 请求头 X-WP-Delivery / X-WP-Event / X-WP-Signature（原始 body 的 HMAC-SHA256 hex）；
 * - 首次失败按指数退避（默认 5s / 30s / 5m / 30m，可配置）写入 pending 并在调度 tick 重试；
 *   重试耗尽标记 failed 并写 completedAt；端点被禁用 / 删除后不再排队，直接标记 failed；
 * - 事件按事件订阅（精确 / prefix.* / *）、projectIds 与可选 TaskViewFilters 过滤；
 *   任务筛选评估失败或事件缺少 task 时跳过该端点（不默认全投）；
 * - 手动重放创建新的投递记录（新 delivery id，保留原 event_id 与载荷），便于接收端按 event_id 去重；
 * - secret 仅创建 / 轮换时返回一次，不写入日志 / 审计。
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import {
  isWebhookEventMatch,
  matchesWebhookTaskFilters,
  normalizeWebhookDelivery,
  normalizeWebhookEndpoint,
  normalizeWebhookEndpointName,
  normalizeWebhookEndpointUrl,
  normalizeWebhookEvents,
  normalizeWebhookProjectIds,
  normalizeWebhookTaskFilters,
  WEBHOOK_TEST_EVENT,
  type WebhookDelivery,
  type WebhookDeliveryAttempt,
  type WebhookDeliveryPayload,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
  type WebhookEndpointDraft,
  type WebhookEndpointPatch,
  type WebhookTestResult,
} from '../src/domain/webhook'
import { enqueue, getDataDir, readJsonOrNull, workspaceInfo, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const WEBHOOK_ENDPOINTS_FILE = 'webhook-endpoints.json'
const WEBHOOK_DELIVERIES_FILE = 'webhook-deliveries.json'
const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_MAX_CONCURRENT = 8
const DEFAULT_DELIVERY_MAX_RECORDS = 2000
const DEFAULT_RETRY_DELAYS_MS = [5000, 30000, 300_000, 1_800_000]
const DEFAULT_DELIVERY_PAGE_LIMIT = 50
const MAX_DELIVERY_PAGE_LIMIT = 200
const MAX_RETRY_BATCH = 50

interface WebhookEndpointsIndex {
  endpoints: WebhookEndpoint[]
}

interface WebhookDeliveriesIndex {
  deliveries: WebhookDelivery[]
}

function endpointsPath(): string {
  return join(getDataDir(), WEBHOOK_ENDPOINTS_FILE)
}

function deliveriesPath(): string {
  return join(getDataDir(), WEBHOOK_DELIVERIES_FILE)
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

function webhookMaxDeliveryRecords(): number {
  return parseIntEnv(
    'WORKING_PLANE_WEBHOOK_DELIVERY_MAX_RECORDS',
    DEFAULT_DELIVERY_MAX_RECORDS,
  )
}

export function webhookRetryDelaysMs(): number[] {
  const raw = process.env.WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS?.trim()
  if (raw) {
    const parsed = raw
      .split(',')
      .map((item) => Number.parseInt(item.trim(), 10))
      .filter((value) => Number.isFinite(value) && value > 0)
    if (parsed.length > 0) return parsed
  }
  return [...DEFAULT_RETRY_DELAYS_MS]
}

function webhookMaxAttempts(): number {
  const fallback = webhookRetryDelaysMs().length + 1
  return parseIntEnv('WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS', fallback)
}

function retryDelayForAttempt(attemptsCompleted: number): number {
  const delays = webhookRetryDelaysMs()
  const index = Math.min(Math.max(attemptsCompleted - 1, 0), delays.length - 1)
  return delays[Math.max(0, index)] ?? DEFAULT_RETRY_DELAYS_MS[0]
}

async function readEndpointsIndex(): Promise<WebhookEndpointsIndex> {
  const parsed = (await readJsonOrNull(endpointsPath())) as Partial<WebhookEndpointsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.endpoints)) {
    return { endpoints: [] }
  }
  return {
    endpoints: parsed.endpoints
      .map(normalizeWebhookEndpoint)
      .filter((endpoint): endpoint is WebhookEndpoint => endpoint !== null),
  }
}

async function writeEndpointsIndex(index: WebhookEndpointsIndex): Promise<void> {
  await writeTextAtomic(endpointsPath(), `${JSON.stringify(index, null, 2)}\n`)
}

async function readDeliveriesIndex(): Promise<WebhookDeliveriesIndex> {
  const parsed = (await readJsonOrNull(deliveriesPath())) as Partial<WebhookDeliveriesIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.deliveries)) {
    return { deliveries: [] }
  }
  return {
    deliveries: parsed.deliveries
      .map(normalizeWebhookDelivery)
      .filter((delivery): delivery is WebhookDelivery => delivery !== null),
  }
}

async function writeDeliveriesIndex(index: WebhookDeliveriesIndex): Promise<void> {
  await writeTextAtomic(deliveriesPath(), `${JSON.stringify(index, null, 2)}\n`)
}

function pruneDeliveries(deliveries: WebhookDelivery[]): WebhookDelivery[] {
  const max = webhookMaxDeliveryRecords()
  if (deliveries.length <= max) return deliveries
  // 保留最新记录（createdAt 新优先；同时间保留后写入者）。
  const keep = new Set(
    deliveries
      .map((delivery, index) => ({ delivery, index }))
      .sort(
        (a, b) =>
          b.delivery.createdAt.localeCompare(a.delivery.createdAt) || b.index - a.index,
      )
      .slice(0, max)
      .map((entry) => entry.delivery.id),
  )
  return deliveries.filter((delivery) => keep.has(delivery.id))
}

async function appendDeliveryRecords(records: WebhookDelivery[]): Promise<void> {
  if (records.length === 0) return
  await enqueue(async () => {
    const index = await readDeliveriesIndex()
    index.deliveries = pruneDeliveries([...index.deliveries, ...records])
    await writeDeliveriesIndex(index)
  })
}

async function saveDeliveryRecord(record: WebhookDelivery): Promise<void> {
  await enqueue(async () => {
    const index = await readDeliveriesIndex()
    const position = index.deliveries.findIndex((item) => item.id === record.id)
    if (position < 0) return
    index.deliveries[position] = record
    await writeDeliveriesIndex(index)
  })
}

function encodeDeliveryCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ v: 1, offset }), 'utf8').toString('base64url')
}

function decodeDeliveryCursor(cursor: string | null | undefined): number {
  if (cursor === undefined || cursor === null || cursor.trim().length === 0) return 0
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      v?: unknown
      offset?: unknown
    }
    if (parsed.v !== 1 || typeof parsed.offset !== 'number' || !Number.isFinite(parsed.offset)) {
      throw new Error('bad cursor')
    }
    const offset = Math.trunc(parsed.offset)
    if (offset < 0) throw new Error('bad cursor')
    return offset
  } catch {
    throw new Error('投递记录分页游标不合法')
  }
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
  const index = await readEndpointsIndex()
  return [...index.endpoints].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  )
}

/** 按 id 读取端点（含 secret 的内部记录）。 */
export async function getWebhookEndpoint(id: string): Promise<WebhookEndpoint | null> {
  const endpointId = id.trim()
  if (endpointId.length === 0) return null
  const index = await readEndpointsIndex()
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
  const filters = normalizeWebhookTaskFilters(draft.filters)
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
    filters,
    enabled: draft.enabled !== false,
    createdAt: now,
    updatedAt: now,
    createdBy,
    version: 1,
  }
  return enqueue(async () => {
    const index = await readEndpointsIndex()
    index.endpoints.push(endpoint)
    await writeEndpointsIndex(index)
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
  const filters =
    patch.filters !== undefined ? normalizeWebhookTaskFilters(patch.filters) : undefined
  if (projectIds !== undefined) await assertValidProjectIds(projectIds)
  return enqueue(async () => {
    const index = await readEndpointsIndex()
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
      filters: filters !== undefined ? filters : current.filters,
      enabled: patch.enabled !== undefined ? patch.enabled === true : current.enabled,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.endpoints[position] = updated
    await writeEndpointsIndex(index)
    return updated
  })
}

/** 删除端点。 */
export async function deleteWebhookEndpoint(id: string): Promise<boolean> {
  const endpointId = id.trim()
  return enqueue(async () => {
    const index = await readEndpointsIndex()
    const exists = index.endpoints.some((endpoint) => endpoint.id === endpointId)
    if (!exists) throw new Error('Webhook endpoint 不存在')
    index.endpoints = index.endpoints.filter((endpoint) => endpoint.id !== endpointId)
    await writeEndpointsIndex(index)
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
    const index = await readEndpointsIndex()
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
    await writeEndpointsIndex(index)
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

interface SignedDeliveryInput {
  event: string
  eventId: string
  deliveryId: string
  occurredAt: string
  data: unknown
  previousAttributes?: Record<string, unknown> | null
}

interface SignedDeliveryResult {
  ok: boolean
  statusCode: number | null
  error: string | null
  durationMs: number
}

/** 构造标准 envelope 并进行一次带签名的 HTTP POST（不写投递日志）。 */
async function sendSignedWebhook(
  endpoint: WebhookEndpoint,
  input: SignedDeliveryInput,
): Promise<SignedDeliveryResult> {
  const payload: WebhookDeliveryPayload = {
    event: input.event,
    event_id: input.eventId,
    delivery_id: input.deliveryId,
    occurred_at: input.occurredAt,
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
        'x-wp-delivery': input.deliveryId,
        'x-wp-event': input.event,
        'x-wp-signature': signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(webhookTimeoutMs()),
    })
    void response.arrayBuffer().catch(() => undefined)
    return {
      ok: response.ok,
      statusCode: response.status,
      error: response.ok ? null : `HTTP ${response.status}`,
      durationMs: Date.now() - startedAt,
    }
  } catch (cause) {
    return {
      ok: false,
      statusCode: null,
      error: cause instanceof Error ? cause.message : String(cause),
      durationMs: Date.now() - startedAt,
    }
  } finally {
    releaseDeliverySlot()
  }
}

function buildDeliveryRecord(
  endpointId: string,
  input: {
    event: string
    eventId: string
    createdAt: string
    data: unknown
    previousAttributes: Record<string, unknown>
    occurredAt: string
  },
): WebhookDelivery {
  return {
    id: randomUUID(),
    endpointId,
    eventId: input.eventId,
    event: input.event,
    status: 'pending',
    attempts: 0,
    lastStatusCode: null,
    lastError: null,
    nextAttemptAt: null,
    createdAt: input.createdAt,
    completedAt: null,
    payload: {
      data: input.data,
      previousAttributes: input.previousAttributes,
      occurredAt: input.occurredAt,
    },
  }
}

function failedAttempt(
  record: WebhookDelivery,
  endpoint: WebhookEndpoint | null,
  error: string,
): WebhookDeliveryAttempt {
  return {
    endpointId: record.endpointId,
    endpointName: endpoint?.name ?? record.endpointId,
    url: endpoint?.url ?? '',
    event: record.event,
    eventId: record.eventId,
    deliveryId: record.id,
    occurredAt: record.payload?.occurredAt ?? record.createdAt,
    ok: false,
    statusCode: null,
    error,
    durationMs: 0,
  }
}

/**
 * 对一条投递记录执行一次尝试并更新日志：
 * 成功 → success；失败且仍有重试次数 → pending + nextAttemptAt（指数退避）；否则 → failed。
 * 端点缺失 / 禁用 / 载荷缺失时不发请求，直接标记 failed（不排队）。
 */
async function attemptDeliveryRecord(
  record: WebhookDelivery,
  endpoint: WebhookEndpoint | null,
): Promise<{ record: WebhookDelivery; attempt: WebhookDeliveryAttempt }> {
  const failWithoutSend = async (
    error: string,
  ): Promise<{ record: WebhookDelivery; attempt: WebhookDeliveryAttempt }> => {
    const now = new Date().toISOString()
    const updated: WebhookDelivery = {
      ...record,
      status: 'failed',
      lastStatusCode: null,
      lastError: error,
      nextAttemptAt: null,
      completedAt: now,
    }
    await saveDeliveryRecord(updated)
    return { record: updated, attempt: failedAttempt(record, endpoint, error) }
  }

  if (endpoint === null) return failWithoutSend('Webhook endpoint 不存在或已删除')
  if (!endpoint.enabled) return failWithoutSend('Webhook endpoint 已禁用')
  const payload = record.payload
  if (payload === undefined || payload === null) return failWithoutSend('投递载荷缺失')

  const result = await sendSignedWebhook(endpoint, {
    event: record.event,
    eventId: record.eventId,
    deliveryId: record.id,
    occurredAt: payload.occurredAt,
    data: payload.data,
    previousAttributes: payload.previousAttributes,
  })
  const attempts = record.attempts + 1
  const maxAttempts = webhookMaxAttempts()
  const finishedAt = new Date()
  let status: WebhookDeliveryStatus
  let nextAttemptAt: string | null = null
  let completedAt: string | null = null
  if (result.ok) {
    status = 'success'
    completedAt = finishedAt.toISOString()
  } else if (attempts >= maxAttempts) {
    status = 'failed'
    completedAt = finishedAt.toISOString()
  } else {
    status = 'pending'
    nextAttemptAt = new Date(
      finishedAt.getTime() + retryDelayForAttempt(attempts),
    ).toISOString()
  }
  const updated: WebhookDelivery = {
    ...record,
    status,
    attempts,
    lastStatusCode: result.statusCode,
    lastError: result.error,
    nextAttemptAt,
    completedAt,
  }
  await saveDeliveryRecord(updated)
  return {
    record: updated,
    attempt: {
      endpointId: endpoint.id,
      endpointName: endpoint.name,
      url: endpoint.url,
      event: record.event,
      eventId: record.eventId,
      deliveryId: record.id,
      occurredAt: payload.occurredAt,
      ok: result.ok,
      statusCode: result.statusCode,
      error: result.error,
      durationMs: result.durationMs,
    },
  }
}

/** 匹配事件的启用端点（事件模式 + 项目范围 + 可选任务筛选）；过滤失败跳过。 */
function matchingEndpoints(
  endpoints: readonly WebhookEndpoint[],
  event: string,
  projectId: string | null,
  data: unknown,
): WebhookEndpoint[] {
  return endpoints.filter((endpoint) => {
    try {
      if (!endpoint.enabled) return false
      if (!isWebhookEventMatch(endpoint.events, event)) return false
      if (endpoint.projectIds.length > 0) {
        if (projectId === null || !endpoint.projectIds.includes(projectId)) return false
      }
      if (!matchesWebhookTaskFilters(endpoint.filters, data)) return false
      return true
    } catch {
      // 过滤评估异常时跳过，不默认全投。
      return false
    }
  })
}

/**
 * 发出一次 Webhook 事件并投递到所有匹配端点。
 * 事件级 event_id 共享，每个端点独立 delivery_id / 投递记录；主流程不等待后台调用时使用 emitWebhookEventSafe。
 */
export async function emitWebhookEvent(input: {
  event: string
  data: unknown
  previousAttributes?: Record<string, unknown> | null
  projectId?: string | null
}): Promise<WebhookDeliveryAttempt[]> {
  const { workspaceId } = await workspaceInfo()
  const endpoints = await listWebhookEndpoints()
  const matched = matchingEndpoints(
    endpoints.filter((endpoint) => endpoint.workspaceId === workspaceId),
    input.event,
    input.projectId ?? null,
    input.data,
  )
  if (matched.length === 0) return []
  const eventId = randomUUID()
  const now = new Date().toISOString()
  const previousAttributes = input.previousAttributes ?? {}
  const records = matched.map((endpoint) =>
    buildDeliveryRecord(endpoint.id, {
      event: input.event,
      eventId,
      createdAt: now,
      data: input.data,
      previousAttributes,
      occurredAt: now,
    }),
  )
  await appendDeliveryRecords(records)
  const results = await Promise.all(
    records.map(async (record, index) => {
      const endpoint = matched[index] ?? null
      const { attempt } = await attemptDeliveryRecord(record, endpoint)
      return attempt
    }),
  )
  for (const attempt of results) {
    if (!attempt.ok) {
      console.warn(
        `[webhook] 投递失败 endpoint=${attempt.endpointId} event=${attempt.event} delivery=${attempt.deliveryId}: ${attempt.error ?? 'unknown'}`,
      )
    }
  }
  return results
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

/** 向指定端点发送测试事件（忽略事件订阅 / 项目 / 任务过滤；不写入投递日志）。 */
export async function testWebhookEndpoint(id: string): Promise<WebhookTestResult> {
  const endpoint = await getWebhookEndpoint(id)
  if (endpoint === null) throw new Error('Webhook endpoint 不存在')
  const testedAt = new Date().toISOString()
  const eventId = randomUUID()
  const deliveryId = randomUUID()
  const result = await sendSignedWebhook(endpoint, {
    event: WEBHOOK_TEST_EVENT,
    eventId,
    deliveryId,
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
    ok: result.ok,
    statusCode: result.statusCode,
    error: result.error,
    deliveryId,
    eventId,
    event: WEBHOOK_TEST_EVENT,
    durationMs: result.durationMs,
    testedAt,
  }
}

/**
 * 扫描到期的 pending 投递记录并重试（由 server/index.ts 定时器调用；测试可直接调用）。
 * 同一记录在同一进程内不会并发重试；多实例部署建议单实例调度或后续队列化。
 */
export async function tickWebhookRetries(
  now: Date = new Date(),
): Promise<{ attempted: number; succeeded: number; failed: number }> {
  const nowIso = now.toISOString()
  const index = await readDeliveriesIndex()
  const due = index.deliveries
    .filter(
      (delivery) =>
        delivery.status === 'pending' &&
        delivery.nextAttemptAt !== null &&
        delivery.nextAttemptAt <= nowIso,
    )
    .sort(
      (a, b) =>
        (a.nextAttemptAt ?? '').localeCompare(b.nextAttemptAt ?? '') ||
        a.createdAt.localeCompare(b.createdAt),
    )
    .slice(0, MAX_RETRY_BATCH)
  let attempted = 0
  let succeeded = 0
  let failed = 0
  for (const delivery of due) {
    if (inFlightDeliveryIds.has(delivery.id)) continue
    inFlightDeliveryIds.add(delivery.id)
    try {
      // 重新读取最新记录，避免覆盖并发更新或已处理记录。
      const latest = await getWebhookDelivery(delivery.id)
      if (latest === null || latest.status !== 'pending') continue
      if (latest.nextAttemptAt === null || latest.nextAttemptAt > nowIso) continue
      const endpoint = await getWebhookEndpoint(latest.endpointId)
      const { record, attempt } = await attemptDeliveryRecord(latest, endpoint)
      attempted += 1
      if (attempt.ok) succeeded += 1
      if (record.status === 'failed') failed += 1
    } finally {
      inFlightDeliveryIds.delete(delivery.id)
    }
  }
  return { attempted, succeeded, failed }
}

const inFlightDeliveryIds = new Set<string>()

/** 按 id 读取投递记录（含内部载荷，供重放 / 测试使用）。 */
export async function getWebhookDelivery(id: string): Promise<WebhookDelivery | null> {
  const deliveryId = id.trim()
  if (deliveryId.length === 0) return null
  const index = await readDeliveriesIndex()
  return index.deliveries.find((delivery) => delivery.id === deliveryId) ?? null
}

/** 查询投递日志（新 → 旧，offset 游标分页；可按 endpointId 过滤）。 */
export async function listWebhookDeliveries(
  options: { endpointId?: string | null; limit?: number | null; cursor?: string | null } = {},
): Promise<{ deliveries: WebhookDelivery[]; totalCount: number; nextCursor: string | null }> {
  const offset = decodeDeliveryCursor(options.cursor ?? null)
  const rawLimit = options.limit ?? DEFAULT_DELIVERY_PAGE_LIMIT
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), MAX_DELIVERY_PAGE_LIMIT)
    : DEFAULT_DELIVERY_PAGE_LIMIT
  const endpointId =
    typeof options.endpointId === 'string' && options.endpointId.trim().length > 0
      ? options.endpointId.trim()
      : null
  const index = await readDeliveriesIndex()
  const filtered = index.deliveries
    .map((delivery, position) => ({ delivery, position }))
    .filter(({ delivery }) => endpointId === null || delivery.endpointId === endpointId)
    .sort(
      (a, b) =>
        b.delivery.createdAt.localeCompare(a.delivery.createdAt) || b.position - a.position,
    )
  const page = filtered.slice(offset, offset + limit).map(({ delivery }) => delivery)
  const nextOffset = offset + page.length
  return {
    deliveries: page,
    totalCount: filtered.length,
    nextCursor: nextOffset < filtered.length ? encodeDeliveryCursor(nextOffset) : null,
  }
}

/**
 * 手动重放一条投递记录：创建新的投递记录（新 delivery id，保留 event_id 与原载荷）并立即尝试。
 * 端点不存在或已禁用时拒绝重放（不排队）。
 */
export async function redeliverWebhookDelivery(id: string): Promise<WebhookDelivery> {
  const original = await getWebhookDelivery(id)
  if (original === null) throw new Error('投递记录不存在')
  const endpoint = await getWebhookEndpoint(original.endpointId)
  if (endpoint === null) throw new Error('Webhook endpoint 不存在或已禁用')
  if (!endpoint.enabled) throw new Error('Webhook endpoint 不存在或已禁用')
  const now = new Date().toISOString()
  const record = buildDeliveryRecord(endpoint.id, {
    event: original.event,
    eventId: original.eventId,
    createdAt: now,
    data: original.payload?.data ?? null,
    previousAttributes: original.payload?.previousAttributes ?? {},
    occurredAt: original.payload?.occurredAt ?? original.createdAt,
  })
  if (original.payload === undefined || original.payload === null) record.payload = null
  await appendDeliveryRecords([record])
  const { record: updated } = await attemptDeliveryRecord(record, endpoint)
  return updated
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
