import { describe, expect, it } from 'vitest'
import {
  isValidWebhookEventPattern,
  isWebhookEventMatch,
  normalizeWebhookEndpoint,
  normalizeWebhookEndpointName,
  normalizeWebhookEndpointUrl,
  normalizeWebhookEvents,
  normalizeWebhookProjectIds,
  toWebhookEndpointView,
} from '../../src/domain/webhook'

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
