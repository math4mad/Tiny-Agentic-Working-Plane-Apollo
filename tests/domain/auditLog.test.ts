import { describe, expect, it } from 'vitest'
import {
  AUDIT_CSV_HEADERS,
  formatAuditCsv,
  formatAuditJson,
  isAuditExportFormat,
  matchesAuditFilter,
  redactAuditEvent,
  redactAuditText,
  resolveAuditFilter,
  type AuditEventLike,
} from '../../src/domain/auditLog'

function makeEvent(overrides: Partial<AuditEventLike> = {}): AuditEventLike {
  return {
    id: 'e1',
    at: '2026-03-01T10:00:00.000Z',
    actorId: 'u1',
    actorName: 'Alice Owner',
    actorKind: 'human',
    action: 'task.created',
    targetType: 'task',
    targetId: 'task-1',
    projectId: 'p1',
    workspaceId: 'ws1',
    detail: 'created task',
    ...overrides,
  }
}

describe('Audit log domain', () => {
  it('resolves filters and matches project / action wildcard / actor / target / time range', () => {
    expect(isAuditExportFormat('csv')).toBe(true)
    expect(isAuditExportFormat('json')).toBe(true)
    expect(isAuditExportFormat('xml')).toBe(false)
    const filter = resolveAuditFilter({
      projectId: 'p1',
      action: 'task.*',
      actor: 'ali',
      targetType: 'task',
      targetId: 'task-1',
      from: '2026-03-01',
      to: '2026-03-01',
    })
    expect(filter).toMatchObject({ projectId: 'p1', action: 'task.*', actor: 'ali' })
    expect(matchesAuditFilter(makeEvent(), filter)).toBe(true)
    expect(matchesAuditFilter(makeEvent({ projectId: 'p2' }), filter)).toBe(false)
    expect(matchesAuditFilter(makeEvent({ action: 'document.created' }), filter)).toBe(false)
    expect(matchesAuditFilter(makeEvent({ actorName: 'Bob', actorId: 'u2' }), filter)).toBe(false)
    expect(matchesAuditFilter(makeEvent({ actorId: 'u2', actorName: 'Bob' }), resolveAuditFilter({ actor: 'u2' }))).toBe(true)
    expect(matchesAuditFilter(makeEvent({ at: '2026-03-02T00:00:00.001Z' }), filter)).toBe(false)
    expect(matchesAuditFilter(makeEvent({ at: '2026-02-28T23:59:59.999Z' }), filter)).toBe(false)
    expect(() => resolveAuditFilter({ from: '2026-03-02', to: '2026-03-01' })).toThrow('不能晚于')
    expect(() => resolveAuditFilter({ from: 'bad' })).toThrow('格式不合法')
  })

  it('redacts tokens, secrets, passwords, bearer and cookies in text and event views', () => {
    expect(redactAuditText('ok detail')).toBe('ok detail')
    expect(redactAuditText('token=wp_agent_abc123 and whsec_xyz789')).toBe(
      'token=[REDACTED] and whsec_[REDACTED]',
    )
    const redacted = redactAuditText(
      'Authorization: Bearer eyJhbGciOi.abc; password="hunter 2"; api_key=sk-123; wp_session=abc123; secret: "top secret"',
    )
    expect(redacted).not.toContain('eyJhbGciOi')
    expect(redacted).not.toContain('hunter 2')
    expect(redacted).not.toContain('sk-123')
    expect(redacted).not.toContain('abc123')
    expect(redacted).not.toContain('top secret')
    expect(redacted).toContain('[REDACTED]')

    const view = redactAuditEvent(
      makeEvent({
        actorName: 'Bot wp_agent_actorSecret',
        targetId: 'target-password=abc',
        detail: 'Bearer topsecret',
      }),
    )
    expect(view.actorName).toContain('[REDACTED]')
    expect(view.targetId).toContain('[REDACTED]')
    expect(view.detail).toBe('Bearer [REDACTED]')
    expect(view).not.toHaveProperty('metadata')
  })

  it('formats redacted CSV with formula injection protection and JSON without metadata', () => {
    const events = [
      makeEvent({
        id: 'e1',
        action: 'task.created',
        detail: '=SUM(1,2) token=wp_agent_secret',
      }),
      makeEvent({
        id: 'e2',
        action: 'task.updated',
        actorName: 'Bob, "The Builder"',
        detail: 'line1\nline2',
      }),
    ]
    const csv = formatAuditCsv(events)
    expect(csv.split('\n')[0]).toBe(AUDIT_CSV_HEADERS.join(','))
    expect(csv).toContain("'=SUM(1,2) token=[REDACTED]")
    expect(csv).toContain('"Bob, ""The Builder"""')
    expect(csv).toContain('"line1\nline2"')
    expect(csv).not.toContain('wp_agent_secret')

    const json = formatAuditJson([
      { ...makeEvent({ detail: 'password=hunter2' }), metadata: { secret: 'raw' } } as AuditEventLike & {
        metadata: Record<string, unknown>
      },
    ])
    const parsed = JSON.parse(json) as { count: number; events: Array<Record<string, unknown>> }
    expect(parsed.count).toBe(1)
    expect(parsed.events[0]).toMatchObject({ id: 'e1', projectId: 'p1' })
    expect(parsed.events[0]?.detail).toBe('password=[REDACTED]')
    expect(parsed.events[0]).not.toHaveProperty('metadata')
    expect(json).not.toContain('hunter2')
    expect(json).not.toContain('raw')
  })
})
