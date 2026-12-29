/**
 * 实例级 append-only 审计日志。
 *
 * 存储布局：`~/.agentworking-plane/audit-log.jsonl`（每行一条 JSON），
 * 使用独立于存储模块的写入队列按顺序追加，避免与 `storage.enqueue` 互相等待。
 * 审计记录只保存动作元数据，绝不写入密码、临时密码、Token 明文或 API Key。
 */
import { randomUUID } from 'node:crypto'
import { appendFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { readTextOrNull } from './storage'
import type { PublicUser } from './auth'

const AUDIT_FILE = join(homedir(), '.agentworking-plane', 'audit-log.jsonl')

/** 审计事件主体类型。 */
export type AuditActorKind = 'human' | 'agent' | 'system'

/** 触发审计动作的主体。 */
export interface AuditActor {
  id: string | null
  name: string
  kind: AuditActorKind
}

/** 一条审计事件。 */
export interface AuditEvent {
  id: string
  at: string
  actorId: string | null
  actorName: string
  actorKind: AuditActorKind
  action: string
  targetType: string
  targetId: string
  workspaceId: string | null
  detail: string | null
  /** 可选结构化元数据（仅落库供内部判定使用，不直接暴露到 GraphQL）。 */
  metadata?: Record<string, unknown> | null
}

/** 追加审计事件的入参。 */
export interface AppendAuditInput {
  actor: AuditActor
  action: string
  targetType: string
  targetId: string
  workspaceId?: string | null
  detail?: string | null
  metadata?: Record<string, unknown> | null
}

/** 审计日志查询条件。 */
export interface AuditQuery {
  action?: string | null
  workspaceId?: string | null
  targetId?: string | null
  limit?: number | null
  offset?: number | null
}

/** 由登录用户派生审计主体。 */
export function auditActorFromUser(user: PublicUser): AuditActor {
  return {
    id: user.id,
    name: user.name || user.username,
    kind: 'human',
  }
}

/** 系统 / 启动迁移动作主体。 */
export function systemAuditActor(name = 'system'): AuditActor {
  return { id: null, name, kind: 'system' }
}

let auditQueue: Promise<unknown> = Promise.resolve()

function enqueueAudit<T>(work: () => Promise<T>): Promise<T> {
  const next = auditQueue.then(work, work)
  auditQueue = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

function clip(value: string | null | undefined, limit: number): string | null {
  if (value === undefined || value === null) return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit)}…`
}

function isAuditEvent(value: unknown): value is AuditEvent {
  const item = value as Partial<AuditEvent> | null
  return (
    item !== null &&
    typeof item === 'object' &&
    typeof item.id === 'string' &&
    typeof item.at === 'string' &&
    typeof item.action === 'string' &&
    typeof item.targetType === 'string' &&
    typeof item.targetId === 'string'
  )
}

/** 追加一条审计事件（串行写入 JSONL 文件）。 */
export async function appendAuditEvent(input: AppendAuditInput): Promise<AuditEvent> {
  const event: AuditEvent = {
    id: randomUUID(),
    at: new Date().toISOString(),
    actorId: input.actor.id,
    actorName: clip(input.actor.name, 120) ?? 'unknown',
    actorKind: input.actor.kind,
    action: clip(input.action, 120) ?? 'unknown',
    targetType: clip(input.targetType, 80) ?? 'unknown',
    targetId: clip(input.targetId, 160) ?? 'unknown',
    workspaceId: input.workspaceId ?? null,
    detail: clip(input.detail ?? null, 2000),
    metadata: input.metadata ?? null,
  }
  return enqueueAudit(async () => {
    await mkdir(dirname(AUDIT_FILE), { recursive: true })
    await appendFile(AUDIT_FILE, `${JSON.stringify(event)}\n`, 'utf8')
    return event
  })
}

/** 读取全部审计事件（旧 → 新）。损坏行自动跳过。 */
async function readAllAuditEvents(): Promise<AuditEvent[]> {
  const text = await readTextOrNull(AUDIT_FILE)
  if (text === null) return []
  const events: AuditEvent[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (isAuditEvent(parsed)) events.push(parsed)
    } catch {
      // 跳过损坏行
    }
  }
  return events
}

/** 分页查询审计事件（按时间倒序，最新在前）。 */
export async function listAuditEvents(
  query: AuditQuery = {},
): Promise<{ events: AuditEvent[]; total: number }> {
  const events = await readAllAuditEvents()
  const filtered = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => {
      if (query.action !== undefined && query.action !== null && query.action.length > 0) {
        if (event.action !== query.action) return false
      }
      if (
        query.workspaceId !== undefined &&
        query.workspaceId !== null &&
        query.workspaceId.length > 0
      ) {
        if (event.workspaceId !== query.workspaceId) return false
      }
      if (query.targetId !== undefined && query.targetId !== null && query.targetId.length > 0) {
        if (event.targetId !== query.targetId) return false
      }
      return true
    })
  // 时间倒序；同一毫秒内写入的事件按追加顺序倒序（后写入者在前）。
  const sorted = [...filtered].sort(
    (a, b) => b.event.at.localeCompare(a.event.at) || b.index - a.index,
  )
  const total = sorted.length
  const rawLimit = query.limit ?? 50
  const limit = Math.min(Math.max(Math.trunc(rawLimit), 1), 200)
  const offset = Math.max(Math.trunc(query.offset ?? 0), 0)
  return {
    events: sorted.slice(offset, offset + limit).map((entry) => entry.event),
    total,
  }
}
