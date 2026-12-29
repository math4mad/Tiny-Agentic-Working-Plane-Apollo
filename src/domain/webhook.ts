/**
 * Plane 吸纳 P0-2a：Webhook v2 出站端点领域模型。
 *
 * - 端点按工作区隔离，secret 仅创建 / 轮换响应中返回一次，读取与列表均脱敏；
 * - 事件名使用 dot-notation（如 `task.created`），支持精确事件、`prefix.*` 与 `*`；
 * - payload 固定 envelope：event / event_id / delivery_id / occurred_at / workspace_id /
 *   previous_attributes / data；
 * - 仅保存配置与校验规则，实际投递（HMAC-SHA256 签名、并发控制、超时）在 server/webhooks.ts。
 */
import { todayIso } from './date'
import {
  filterTasks,
  normalizeTaskViewFilters,
  type TaskViewFilters,
} from './savedView'
import type { Task } from './task'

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
  'project_branch.created',
  'project_branch.abandoned',
  'project_branch.merge_requested',
  'project_branch.merged',
  'project_branch.rejected',
  'project_branch.rollback_applied',
  'project_branch.reopened',
  'project_branch.rebased',
  'project_branch.snapshot_restored',
  'project_branch.config_merged',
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
  'project_branch',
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
  /** 可选任务筛选（复用 TaskViewFilters）；有筛选时事件 data 必须带 task 且命中，否则跳过（不默认全投）。 */
  filters: TaskViewFilters | null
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
  filters?: TaskViewFilters | null
  enabled?: boolean
}

export interface WebhookEndpointPatch {
  name?: string
  url?: string
  events?: string[]
  projectIds?: string[]
  filters?: TaskViewFilters | null
  enabled?: boolean
  expectedVersion?: number | null
}

export const WEBHOOK_DELIVERY_STATUSES = ['pending', 'success', 'failed'] as const
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number]

/** 一次事件投递记录（用于投递日志 / 重试 / 重放）。 */
export interface WebhookDelivery {
  id: string
  endpointId: string
  eventId: string
  event: string
  status: WebhookDeliveryStatus
  attempts: number
  lastStatusCode: number | null
  lastError: string | null
  nextAttemptAt: string | null
  createdAt: string
  completedAt: string | null
  /** 内部重放载荷（不暴露到 GraphQL；保留原始事件数据、previous_attributes 与 occurred_at）。 */
  payload?: {
    data: unknown
    previousAttributes: Record<string, unknown>
    occurredAt: string
  } | null
}

export type WebhookDeliveryView = Omit<WebhookDelivery, 'payload'>

export interface WebhookDeliveryPage {
  deliveries: WebhookDeliveryView[]
  totalCount: number
  nextCursor: string | null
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

/** 归一化 Webhook 任务筛选（复用 TaskViewFilters；空筛选归一为 null）。 */
export function normalizeWebhookTaskFilters(value: unknown): TaskViewFilters | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Webhook 任务筛选格式不合法')
  }
  const normalized = normalizeTaskViewFilters(value)
  return Object.keys(normalized).length > 0 ? normalized : null
}

/**
 * 判断事件 data 是否命中端点的任务筛选。
 * - 无筛选：通过；
 * - 有筛选但 data 缺少 task 对象 / 评估抛错：返回 false（跳过，不默认全投）；
 * - 有筛选且 task 命中 filterTasks：通过。
 */
export function matchesWebhookTaskFilters(
  filters: TaskViewFilters | null | undefined,
  data: unknown,
  today: string = todayIso(),
): boolean {
  if (filters === null || filters === undefined) return true
  try {
    const normalized = normalizeTaskViewFilters(filters)
    if (Object.keys(normalized).length === 0) return true
    if (typeof data !== 'object' || data === null) return false
    const candidate = (data as { task?: unknown }).task
    if (typeof candidate !== 'object' || candidate === null) return false
    return filterTasks([candidate as Task], normalized, { today }).length > 0
  } catch {
    // 过滤失败时跳过该事件，避免把未经验证的事件默认投递给所有端点。
    return false
  }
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
  let filters: TaskViewFilters | null
  try {
    projectIds = normalizeWebhookProjectIds(item.projectIds)
    filters = normalizeWebhookTaskFilters(item.filters)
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
    filters,
    enabled: item.enabled !== false,
    createdAt: item.createdAt,
    updatedAt,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    version,
  }
}

/** 脱敏视图：移除 secret。 */
export function toWebhookEndpointView(endpoint: WebhookEndpoint): WebhookEndpointView {
  const view: Record<string, unknown> = { ...endpoint }
  delete view.secret
  return view as unknown as WebhookEndpointView
}

/** 归一化持久化投递记录。 */
export function normalizeWebhookDelivery(raw: unknown): WebhookDelivery | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<WebhookDelivery>
  if (typeof item.id !== 'string' || item.id.length === 0) return null
  if (typeof item.endpointId !== 'string' || item.endpointId.length === 0) return null
  if (typeof item.eventId !== 'string' || item.eventId.length === 0) return null
  if (typeof item.event !== 'string' || item.event.length === 0) return null
  if (typeof item.createdAt !== 'string' || item.createdAt.length === 0) return null
  const status: WebhookDeliveryStatus =
    item.status === 'success' || item.status === 'failed' || item.status === 'pending'
      ? item.status
      : 'failed'
  const attempts =
    typeof item.attempts === 'number' && Number.isFinite(item.attempts) && item.attempts >= 0
      ? Math.trunc(item.attempts)
      : 0
  const payloadRaw = item.payload
  const payload =
    typeof payloadRaw === 'object' &&
    payloadRaw !== null &&
    typeof (payloadRaw as { data?: unknown }).data !== 'undefined'
      ? {
          data: (payloadRaw as { data: unknown }).data,
          previousAttributes:
            typeof (payloadRaw as { previousAttributes?: unknown }).previousAttributes ===
              'object' &&
            (payloadRaw as { previousAttributes?: unknown }).previousAttributes !== null
              ? ((payloadRaw as { previousAttributes: Record<string, unknown> }).previousAttributes)
              : {},
          occurredAt:
            typeof (payloadRaw as { occurredAt?: unknown }).occurredAt === 'string' &&
            (payloadRaw as { occurredAt: string }).occurredAt.length > 0
              ? (payloadRaw as { occurredAt: string }).occurredAt
              : item.createdAt,
        }
      : null
  return {
    id: item.id,
    endpointId: item.endpointId,
    eventId: item.eventId,
    event: item.event,
    status,
    attempts,
    lastStatusCode:
      typeof item.lastStatusCode === 'number' && Number.isFinite(item.lastStatusCode)
        ? Math.trunc(item.lastStatusCode)
        : null,
    lastError: typeof item.lastError === 'string' ? item.lastError : null,
    nextAttemptAt:
      typeof item.nextAttemptAt === 'string' && item.nextAttemptAt.length > 0
        ? item.nextAttemptAt
        : null,
    createdAt: item.createdAt,
    completedAt:
      typeof item.completedAt === 'string' && item.completedAt.length > 0 ? item.completedAt : null,
    payload,
  }
}

/** 脱敏投递记录视图：移除内部 payload。 */
export function toWebhookDeliveryView(delivery: WebhookDelivery): WebhookDeliveryView {
  const view: Record<string, unknown> = { ...delivery }
  delete view.payload
  return view as unknown as WebhookDeliveryView
}
