import { describe, expect, it } from 'vitest'
import {
  extractTaskCommentMentionTokens,
  MAX_TASK_COMMENT_BODY_LENGTH,
  MAX_TASK_COMMENT_MENTIONS,
  normalizeTaskComment,
  normalizeTaskCommentAuthor,
  normalizeTaskCommentBody,
  normalizeTaskCommentDraft,
  normalizeTaskCommentMentions,
} from '../../src/domain/taskComment'

describe('taskComment domain', () => {
  it('filters Inbox mentionsOnly/kind and maps new notification kinds', async () => {
    const inbox = await import('../../src/domain/inbox')
    const base = {
      userId: 'u1',
      priority: 'normal' as const,
      title: 't',
      summary: 's',
      taskId: 't1',
      activityId: null,
      runId: null,
      projectId: null,
      actorKind: 'human' as const,
      actorName: 'A',
      createdAt: '2026-01-01T00:00:00.000Z',
      readAt: null,
      snoozedUntil: null,
      archivedAt: null,
      bookmarkedAt: null,
      dedupeKey: null,
    }
    const notifications = [
      { ...base, id: '1', kind: 'comment_mention' as const },
      { ...base, id: '2', kind: 'comment_created' as const },
      { ...base, id: '3', kind: 'task_assigned' as const },
    ]
    expect(inbox.defaultPriorityForKind('comment_mention')).toBe('high')
    expect(inbox.defaultPriorityForKind('comment_created')).toBe('normal')
    expect(
      inbox
        .filterInboxNotifications(notifications, 'u1', { mentionsOnly: true })
        .map((n) => n.id),
    ).toEqual(['1'])
    expect(
      inbox
        .filterInboxNotifications(notifications, 'u1', { kind: 'comment_created' })
        .map((n) => n.id),
    ).toEqual(['2'])
  })

  it('normalizes body and rejects empty / oversized content', () => {
    expect(normalizeTaskCommentBody('  hello **world**  ')).toBe('hello **world**')
    expect(() => normalizeTaskCommentBody('   ')).toThrow('评论正文不能为空')
    expect(() => normalizeTaskCommentBody(null)).toThrow('评论正文不能为空')
    expect(() => normalizeTaskCommentBody('x'.repeat(MAX_TASK_COMMENT_BODY_LENGTH + 1))).toThrow(
      '评论正文不能超过',
    )
  })

  it('normalizes mentions: strips @, dedupes, limits count', () => {
    expect(normalizeTaskCommentMentions(['@bob', 'bob', '  @alice  ', '', 42])).toEqual([
      'bob',
      'alice',
    ])
    expect(() => normalizeTaskCommentMentions('bob')).toThrow('提及列表格式不合法')
    const many = Array.from({ length: MAX_TASK_COMMENT_MENTIONS + 10 }, (_, i) => `u${i}`)
    expect(normalizeTaskCommentMentions(many)).toHaveLength(MAX_TASK_COMMENT_MENTIONS)
  })

  it('extracts @mention tokens from body without matching emails', () => {
    expect(
      extractTaskCommentMentionTokens(
        '@alice hi, email foo@bar.com and @bob. cc @alice @张三 @alice-2',
      ),
    ).toEqual(['alice', 'bob', '张三', 'alice-2'])
    expect(extractTaskCommentMentionTokens('no mentions here')).toEqual([])
    expect(extractTaskCommentMentionTokens('')).toEqual([])
  })

  it('normalizes drafts and authors', () => {
    expect(
      normalizeTaskCommentDraft({
        taskId: '  t1 ',
        parentCommentId: '  ',
        body: ' reply ',
        mentions: ['@bob'],
      }),
    ).toEqual({ taskId: 't1', parentCommentId: null, body: 'reply', mentions: ['bob'] })
    expect(() => normalizeTaskCommentDraft({ taskId: '', body: 'x' })).toThrow('评论缺少任务 id')
    expect(() => normalizeTaskCommentDraft({ taskId: 't1', body: ' ' })).toThrow('评论正文不能为空')

    expect(normalizeTaskCommentAuthor({ id: 'u1', kind: 'human', name: 'Alice' })).toEqual({
      id: 'u1',
      kind: 'human',
      name: 'Alice',
    })
    expect(normalizeTaskCommentAuthor({ id: 'a1', kind: 'agent', name: '  ' })).toEqual({
      id: 'a1',
      kind: 'agent',
      name: 'a1',
    })
    expect(normalizeTaskCommentAuthor({ id: 'u1', kind: 'bot', name: 'x' })).toBeNull()
  })

  it('normalizes stored comments and clears deleted bodies', () => {
    const normalized = normalizeTaskComment({
      id: 'c1',
      taskId: 't1',
      parentCommentId: '',
      authorId: 'u1',
      authorKind: 'human',
      authorName: 'Alice',
      body: ' hi ',
      mentions: ['bob'],
      version: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      deletedAt: null,
    })
    expect(normalized).toMatchObject({
      id: 'c1',
      taskId: 't1',
      parentCommentId: null,
      body: ' hi ',
      mentions: ['bob'],
      version: 2,
    })
    expect(normalizeTaskComment({ ...normalized, body: '   ' })).toBeNull()
    const deleted = normalizeTaskComment({
      ...normalized,
      body: 'secret',
      mentions: ['bob'],
      deletedAt: '2026-01-03T00:00:00.000Z',
    })
    expect(deleted?.body).toBe('')
    expect(deleted?.mentions).toEqual([])
    expect(deleted?.deletedAt).toBe('2026-01-03T00:00:00.000Z')
    expect(normalizeTaskComment({ ...normalized, authorKind: 'bot' })).toBeNull()
  })
})
