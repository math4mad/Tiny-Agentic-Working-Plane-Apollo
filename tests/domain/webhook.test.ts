import { describe, expect, it } from 'vitest'
import {
  isValidWebhookEventPattern,
  isWebhookEventMatch,
  matchesWebhookTaskFilters,
  normalizeWebhookDelivery,
  normalizeWebhookEndpoint,
  normalizeWebhookEndpointName,
  normalizeWebhookEndpointUrl,
  normalizeWebhookEvents,
  normalizeWebhookProjectIds,
  normalizeWebhookTaskFilters,
  toWebhookDeliveryView,
  toWebhookEndpointView,
} from '../../src/domain/webhook'
import { makeTask } from '../../src/domain/task'

describe('webhook domain', () => {
  it('validates and normalizes event subscriptions and wildcards', () => {
    expect(normalizeWebhookEvents([' task.created ', 'task.created', 'task.*', '*'])).toEqual([
      'task.created',
      'task.*',
      '*',
    ])
    expect(isValidWebhookEventPattern('task.created')).toBe(true)
    expect(isValidWebhookEventPattern('task.*')).toBe(true)
    expect(isValidWebhookEventPattern('*')).toBe(true)
    expect(isValidWebhookEventPattern('task.nope')).toBe(false)
    expect(isValidWebhookEventPattern('agent_run.*')).toBe(true)
    expect(isValidWebhookEventPattern('webhook.test')).toBe(false)
    expect(() => normalizeWebhookEvents([])).toThrow('至少订阅一个 Webhook 事件')
    expect(() => normalizeWebhookEvents(['task.created', 'bad.event'])).toThrow(
      '不支持的 Webhook 事件',
    )
    expect(() => normalizeWebhookEvents('task.created')).toThrow('事件列表格式不合法')
  })

  it('matches exact, prefix wildcard and global wildcard events only', () => {
    expect(isWebhookEventMatch(['task.created'], 'task.created')).toBe(true)
    expect(isWebhookEventMatch(['task.created'], 'task.updated')).toBe(false)
    expect(isWebhookEventMatch(['task.*'], 'task.status_changed')).toBe(true)
    expect(isWebhookEventMatch(['task.*'], 'task_comment.created')).toBe(false)
    expect(isWebhookEventMatch(['*'], 'document.deleted')).toBe(true)
    expect(isWebhookEventMatch(['proposal.*'], 'proposal.created')).toBe(true)
    // webhook.test 直接投递，不受订阅列表限制。
    expect(isWebhookEventMatch([], 'webhook.test')).toBe(true)
  })

  it('validates names, URLs and project ids', () => {
    expect(normalizeWebhookEndpointName('  My Hook  ')).toBe('My Hook')
    expect(() => normalizeWebhookEndpointName(' ')).toThrow('名称不能为空')
    expect(() => normalizeWebhookEndpointName('x'.repeat(121))).toThrow('不能超过')

    expect(normalizeWebhookEndpointUrl('https://example.com/hook')).toBe('https://example.com/hook')
    expect(normalizeWebhookEndpointUrl('http://127.0.0.1:4567/hook')).toBe(
      'http://127.0.0.1:4567/hook',
    )
    expect(() => normalizeWebhookEndpointUrl('ftp://example.com/hook')).toThrow('仅支持 http / https')
    expect(() => normalizeWebhookEndpointUrl('https://user:pass@example.com/hook')).toThrow(
      '不能包含账号或密码',
    )
    expect(() => normalizeWebhookEndpointUrl('not-a-url')).toThrow('格式不合法')
    expect(() => normalizeWebhookEndpointUrl('')).toThrow('不能为空')

    expect(normalizeWebhookProjectIds(undefined)).toEqual([])
    expect(normalizeWebhookProjectIds([' p1 ', 'p1', '', 'p2'])).toEqual(['p1', 'p2'])
    expect(() => normalizeWebhookProjectIds('p1')).toThrow('项目范围格式不合法')
  })

  it('normalizes task filters and skips events when filters fail to evaluate', () => {
    expect(normalizeWebhookTaskFilters(undefined)).toBeNull()
    expect(normalizeWebhookTaskFilters({})).toBeNull()
    expect(normalizeWebhookTaskFilters({ statuses: ['open'], priorities: ['high'], tag: ' Bug ' })).toEqual({
      statuses: ['open'],
      priorities: ['high'],
      tag: 'Bug',
    })
    expect(() => normalizeWebhookTaskFilters([])).toThrow('任务筛选格式不合法')

    const task = makeTask('t1', { title: 'Bug', priority: 'high', tags: ['Bug'] })
    expect(matchesWebhookTaskFilters(null, { task })).toBe(true)
    expect(matchesWebhookTaskFilters({}, { task })).toBe(true)
    expect(
      matchesWebhookTaskFilters({ statuses: ['open'], priorities: ['high'], tag: 'bug' }, { task }),
    ).toBe(true)
    expect(matchesWebhookTaskFilters({ statuses: ['in_progress'] }, { task })).toBe(false)
    expect(matchesWebhookTaskFilters({ priorities: ['low'] }, { task })).toBe(false)
    expect(matchesWebhookTaskFilters({ tag: 'feature' }, { task })).toBe(false)
    // 配置了任务筛选但事件缺少 task / 评估异常：跳过，不默认全投。
    expect(matchesWebhookTaskFilters({ statuses: ['open'] }, { document: { id: 'd1' } })).toBe(false)
    expect(matchesWebhookTaskFilters({ statuses: ['open'] }, { task: 'not-an-object' })).toBe(false)
    expect(matchesWebhookTaskFilters({ statuses: ['open'] }, null)).toBe(false)
  })

  it('normalizes delivery records and strips internal payload in view', () => {
    const raw = {
      id: 'd1',
      endpointId: 'e1',
      eventId: 'ev1',
      event: 'task.created',
      status: 'pending',
      attempts: 2,
      lastStatusCode: 500,
      lastError: 'HTTP 500',
      nextAttemptAt: '2026-01-01T00:05:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      completedAt: null,
      payload: {
        data: { task: { id: 't1' } },
        previousAttributes: { status: 'open' },
        occurredAt: '2026-01-01T00:00:00.000Z',
      },
    }
    const delivery = normalizeWebhookDelivery(raw)
    expect(delivery).toMatchObject({
      id: 'd1',
      status: 'pending',
      attempts: 2,
      lastStatusCode: 500,
    })
    expect(delivery?.payload?.data).toEqual({ task: { id: 't1' } })
    const view = toWebhookDeliveryView(delivery!)
    expect(view).not.toHaveProperty('payload')
    expect(JSON.stringify(view)).not.toContain('previousAttributes')
    expect(normalizeWebhookDelivery({ ...raw, status: 'weird' })?.status).toBe('failed')
    expect(normalizeWebhookDelivery({ ...raw, id: '' })).toBeNull()
  })

  it('normalizes stored endpoints and strips secret in public view', () => {
    const raw = {
      id: 'e1',
      workspaceId: 'ws1',
      name: 'Hook',
      url: 'https://example.com/hook',
      secret: 'whsec_topsecret',
      events: ['task.created'],
      projectIds: ['p1'],
      enabled: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      createdBy: 'u1',
      version: 2,
    }
    const endpoint = normalizeWebhookEndpoint(raw)
    expect(endpoint).toMatchObject({ id: 'e1', projectIds: ['p1'], version: 2 })
    expect(normalizeWebhookEndpoint({ ...raw, secret: '' })).toBeNull()
    expect(normalizeWebhookEndpoint({ ...raw, events: ['bad.event'] })).toBeNull()
    const view = toWebhookEndpointView(endpoint!)
    expect(view).not.toHaveProperty('secret')
    expect(JSON.stringify(view)).not.toContain('whsec_topsecret')
  })
})
