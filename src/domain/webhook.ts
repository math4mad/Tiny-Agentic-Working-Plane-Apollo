/**
 * Plane 吸纳 P0-2a：Webhook v2 出站端点领域模型。
 *
 * - 端点按工作区隔离，secret 仅创建 / 轮换响应中返回一次，读取与列表均脱敏；
 * - 事件名使用 dot-notation（如 `task.created`），支持精确事件、`prefix.*` 与 `*`；
 * - payload 固定 envelope：event / event_id / delivery_id / occurred_at / workspace_id /
 *   previous_attributes / data；
 * - 仅保存配置与校验规则，实际投递（HMAC-SHA256 签名、并发控制、超时）在 server/webhooks.ts。
 */
export const WEBHOOK_EVENT_TYPES = [
  'task.created',
  'task.updated',
  'task.status_changed',
  'task.deleted',
  'activity.created',
  'task_comment.created',
  'proposal.created',
  'proposal.updated',
  'proposal.deleted',
  'document.created',
  'document.updated',
  'document.deleted',
  'agent_run.completed',
  'agent_run.failed',
  'agent_run.cancelled',
  'agent_run.waiting_approval',
  'agent_run.waiting_input',
] as const

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number]

/** 可订阅的事件前缀（用于 `task.*` 等通配）。 */
export const WEBHOOK_EVENT_PREFIXES = [
  'task',
  'activity',
  'task_comment',
  'proposal',
  'document',
  'agent_run',
] as const

export const WEBHOOK_TEST_EVENT = 'webhook.test'
const MAX_EVENT_PATTERNS = 50
const MAX_PROJECT_IDS = 100
const MAX_URL_LENGTH = 2000
const MAX_NAME_LENGTH = 120

export interface WebhookEndpoint {
  id: string
  workspaceId: string
  name: string
  url: string
  /** 签名密钥；只在创建 / 轮换响应中返回一次，绝不写入日志或审计详情。 */
  secret: string
  events: string[]
  /** 空数组表示所有项目；非空时仅投递这些项目的事件。 */
  projectIds: string[]
  enabled: boolean
  createdAt: string
  updatedAt: string
  createdBy: string
  version: number
}

/** 对外暴露的端点视图（脱敏，不含 secret）。 */
export type WebhookEndpointView = Omit<WebhookEndpoint, 'secret'>

export interface WebhookEndpointDraft {
  name: string
  url: string
  events: string[]
  projectIds?: string[]
  enabled?: boolean
}

export interface WebhookEndpointPatch {
  name?: string
  url?: string
  events?: string[]
  projectIds?: string[]
  enabled?: boolean
  expectedVersion?: number | null
}

export interface WebhookDeliveryPayload<T = unknown> {
  event: string
  event_id: string
  delivery_id: string
  occurred_at: string
  workspace_id: string
  previous_attributes: Record<string, unknown>
  data: T
}

export interface WebhookDeliveryAttempt {
  endpointId: string
  endpointName: string
  url: string
  event: string
  eventId: string
  deliveryId: string
  occurredAt: string
  ok: boolean
  statusCode: number | null
  error: string | null
  durationMs: number
}

export interface WebhookTestResult {
  ok: boolean
  statusCode: number | null
  error: string | null
  deliveryId: string
  eventId: string
  event: string
  durationMs: number
  testedAt: string
}

/** 校验单个事件订阅模式：精确事件、`prefix.*` 或 `*`。 */
export function isValidWebhookEventPattern(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const event = value.trim()
  if (event === '*') return true
  if ((WEBHOOK_EVENT_TYPES as readonly string[]).includes(event)) return true
  if (event.endsWith('.*')) {
    const prefix = event.slice(0, -2).trim()
    return (WEBHOOK_EVENT_PREFIXES as readonly string[]).includes(prefix)
  }
  return false
}

/** 归一化事件订阅列表：去重、去空、校验合法性，至少一个且最多 50 个。 */
export function normalizeWebhookEvents(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('Webhook 事件列表格式不合法')
  const seen = new Set<string>()
  const events: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const event = item.trim()
    if (event.length === 0 || seen.has(event)) continue
    if (!isValidWebhookEventPattern(event)) {
      throw new Error(`不支持的 Webhook 事件：${event}`)
    }
    seen.add(event)
    events.push(event)
    if (events.length > MAX_EVENT_PATTERNS) {
      throw new Error(`Webhook 事件最多订阅 ${MAX_EVENT_PATTERNS} 个`)
    }
  }
  if (events.length === 0) throw new Error('至少订阅一个 Webhook 事件')
  return events
}

/** 归一化项目范围（空数组表示全部项目）。 */
export function normalizeWebhookProjectIds(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('Webhook 项目范围格式不合法')
  const seen = new Set<string>()
  const ids: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (id.length === 0 || seen.has(id)) continue
    if (id.length > 80) throw new Error('Webhook 项目 id 不合法')
    seen.add(id)
    ids.push(id)
    if (ids.length > MAX_PROJECT_IDS) throw new Error('Webhook 项目范围过大')
  }
  return ids
}

/** 归一化端点名称。 */
export function normalizeWebhookEndpointName(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Webhook 名称不能为空')
  const name = value.trim()
  if (name.length === 0) throw new Error('Webhook 名称不能为空')
  if (name.length > MAX_NAME_LENGTH) {
    throw new Error(`Webhook 名称不能超过 ${MAX_NAME_LENGTH} 个字符`)
  }
  return name
}

/** 归一化回调 URL：仅 http/https，禁止内嵌凭据，限长。 */
export function normalizeWebhookEndpointUrl(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Webhook URL 不能为空')
  const raw = value.trim()
  if (raw.length === 0) throw new Error('Webhook URL 不能为空')
  if (raw.length > MAX_URL_LENGTH) throw new Error('Webhook URL 过长')
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error('Webhook URL 格式不合法')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Webhook URL 仅支持 http / https')
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error('Webhook URL 不能包含账号或密码')
  }
  return parsed.toString()
}

/** 判断事件是否命中端点订阅（精确 / `prefix.*` / `*`）。 */
export function isWebhookEventMatch(subscribedEvents: readonly string[], event: string): boolean {
  if (event === WEBHOOK_TEST_EVENT) return true
  for (const pattern of subscribedEvents) {
    if (pattern === '*') return true
    if (pattern === event) return true
    if (pattern.endsWith('.*')) {
      const prefix = pattern.slice(0, -1)
      if (event.startsWith(prefix)) return true
    }
  }
  return false
}

/** 归一化持久化端点（兼容旧数据 / 损坏字段）。 */
export function normalizeWebhookEndpoint(raw: unknown): WebhookEndpoint | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<WebhookEndpoint>
  if (typeof item.id !== 'string' || item.id.length === 0) return null
  if (typeof item.workspaceId !== 'string' || item.workspaceId.length === 0) return null
  if (typeof item.secret !== 'string' || item.secret.length === 0) return null
  if (typeof item.createdAt !== 'string' || item.createdAt.length === 0) return null
  let name: string
  let url: string
  let events: string[]
  try {
    name = normalizeWebhookEndpointName(item.name)
    url = normalizeWebhookEndpointUrl(item.url)
    events = normalizeWebhookEvents(item.events)
  } catch {
    return null
  }
  let projectIds: string[]
  try {
    projectIds = normalizeWebhookProjectIds(item.projectIds)
  } catch {
    return null
  }
  const updatedAt =
    typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : item.createdAt
  const version =
    typeof item.version === 'number' && Number.isFinite(item.version) && item.version >= 1
      ? Math.trunc(item.version)
      : 1
  return {
    id: item.id,
    workspaceId: item.workspaceId,
    name,
    url,
    secret: item.secret,
    events,
    projectIds,
    enabled: item.enabled !== false,
    createdAt: item.createdAt,
    updatedAt,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    version,
  }
}

/** 脱敏视图：移除 secret。 */
export function toWebhookEndpointView(endpoint: WebhookEndpoint): WebhookEndpointView {
  const { secret: _secret, ...view } = endpoint
  void _secret
  return view
}
