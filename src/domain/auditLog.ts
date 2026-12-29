/**
 * Plane 吸纳 P1-6b：审计日志筛选、敏感字段脱敏与 CSV / JSON 导出领域纯函数。
 *
 * - 过滤条件：projectId / action（支持末尾 * 前缀）/ actor（id 或名称包含，忽略大小写）/
 *   targetType / targetId / from / to（YYYY-MM-DD 按 UTC 日界或 ISO 时间）；
 * - 导出仅输出安全字段（不含 metadata），并脱敏 Token / secret / password / Bearer / Cookie 等；
 * - CSV 防电子表格公式注入。
 */
export const AUDIT_EXPORT_FORMATS = ['csv', 'json'] as const
export type AuditExportFormat = (typeof AUDIT_EXPORT_FORMATS)[number]

export function isAuditExportFormat(value: unknown): value is AuditExportFormat {
  return value === 'csv' || value === 'json'
}

export interface AuditEventLike {
  id: string
  at: string
  actorId: string | null
  actorName: string
  actorKind: 'human' | 'agent' | 'system'
  action: string
  targetType: string
  targetId: string
  projectId: string | null
  workspaceId: string | null
  detail: string | null
}

export interface AuditFilter {
  projectId?: string | null
  action?: string | null
  actor?: string | null
  targetId?: string | null
  targetType?: string | null
  from?: string | null
  to?: string | null
}

export interface ResolvedAuditFilter {
  projectId: string | null
  action: string | null
  actor: string | null
  targetId: string | null
  targetType: string | null
  fromMs: number | null
  toMs: number | null
}

function trimmedOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length > 0 ? text : null
}

function parseAuditDate(raw: unknown, field: string, endOfDay: boolean): number | null {
  const text = trimmedOrNull(raw)
  if (text === null) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const ms = Date.parse(`${text}T00:00:00.000Z`)
    if (!Number.isFinite(ms)) throw new Error(`${field} 格式不合法`)
    return endOfDay ? ms + 86_400_000 - 1 : ms
  }
  const ms = Date.parse(text)
  if (!Number.isFinite(ms)) throw new Error(`${field} 格式不合法`)
  return ms
}

export function resolveAuditFilter(raw: AuditFilter | null | undefined): ResolvedAuditFilter {
  const input = raw ?? {}
  const fromMs = parseAuditDate(input.from, 'from', false)
  const toMs = parseAuditDate(input.to, 'to', true)
  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    throw new Error('时间范围不合法：from 不能晚于 to')
  }
  return {
    projectId: trimmedOrNull(input.projectId),
    action: trimmedOrNull(input.action),
    actor: trimmedOrNull(input.actor),
    targetId: trimmedOrNull(input.targetId),
    targetType: trimmedOrNull(input.targetType),
    fromMs,
    toMs,
  }
}

export function matchesAuditFilter(
  event: AuditEventLike,
  filter: ResolvedAuditFilter,
): boolean {
  if (filter.projectId !== null && event.projectId !== filter.projectId) return false
  if (filter.targetId !== null && event.targetId !== filter.targetId) return false
  if (filter.targetType !== null && event.targetType !== filter.targetType) return false
  if (filter.action !== null) {
    if (filter.action.endsWith('*')) {
      const prefix = filter.action.slice(0, -1)
      if (!event.action.startsWith(prefix)) return false
    } else if (event.action !== filter.action) {
      return false
    }
  }
  if (filter.actor !== null) {
    const needle = filter.actor.toLowerCase()
    const matched =
      (event.actorId !== null && event.actorId.toLowerCase() === needle) ||
      event.actorName.toLowerCase().includes(needle)
    if (!matched) return false
  }
  if (filter.fromMs !== null || filter.toMs !== null) {
    const atMs = Date.parse(event.at)
    if (!Number.isFinite(atMs)) return false
    if (filter.fromMs !== null && atMs < filter.fromMs) return false
    if (filter.toMs !== null && atMs > filter.toMs) return false
  }
  return true
}

const REDACT_RULES: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bwp_agent_[A-Za-z0-9_-]+/g, replacement: 'wp_agent_[REDACTED]' },
  { pattern: /\bwhsec_[A-Za-z0-9_-]+/g, replacement: 'whsec_[REDACTED]' },
  { pattern: /\bwp_session=[^;\s]+/gi, replacement: 'wp_session=[REDACTED]' },
  { pattern: /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, replacement: '$1[REDACTED]' },
  {
    pattern:
      /((?:password|passwd|secret|token|api[_-]?key|authorization|cookie|session|sessionid)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    replacement: '$1[REDACTED]',
  },
]

/** 脱敏可能出现在审计文本中的 Token / secret / password / Bearer / Cookie 等敏感字段。 */
export function redactAuditText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  let text = value
  for (const rule of REDACT_RULES) {
    text = text.replace(rule.pattern, rule.replacement)
  }
  return text
}

/** 生成可安全导出的审计事件视图（不含 metadata；敏感文本已脱敏）。 */
export function redactAuditEvent(event: AuditEventLike): AuditEventLike {
  return {
    id: event.id,
    at: event.at,
    actorId: event.actorId,
    actorName: redactAuditText(event.actorName) ?? '',
    actorKind: event.actorKind,
    action: event.action,
    targetType: event.targetType,
    targetId: redactAuditText(event.targetId) ?? event.targetId,
    projectId: event.projectId,
    workspaceId: event.workspaceId,
    detail: redactAuditText(event.detail),
  }
}

export const AUDIT_CSV_HEADERS = [
  'id',
  'at',
  'actorId',
  'actorName',
  'actorKind',
  'action',
  'targetType',
  'targetId',
  'projectId',
  'workspaceId',
  'detail',
] as const

function csvCell(value: string | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value)
  // 防电子表格公式注入：= + - @ 以及制表符/回车开头的文本加单引号前缀。
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

export function formatAuditCsv(events: readonly AuditEventLike[]): string {
  const lines: string[] = [AUDIT_CSV_HEADERS.join(',')]
  for (const raw of events) {
    const event = redactAuditEvent(raw)
    const row: Array<string | null> = [
      event.id,
      event.at,
      event.actorId,
      event.actorName,
      event.actorKind,
      event.action,
      event.targetType,
      event.targetId,
      event.projectId,
      event.workspaceId,
      event.detail,
    ]
    lines.push(row.map(csvCell).join(','))
  }
  return `${lines.join('\n')}\n`
}

export function formatAuditJson(events: readonly AuditEventLike[]): string {
  const safe = events.map((event) => redactAuditEvent(event))
  return `${JSON.stringify({ exportedAt: new Date().toISOString(), count: safe.length, events: safe }, null, 2)}\n`
}
