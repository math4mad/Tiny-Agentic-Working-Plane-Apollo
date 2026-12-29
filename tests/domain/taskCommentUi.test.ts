import { describe, expect, it } from 'vitest'
import { splitMentionHighlights } from '../../src/domain/mentionHighlight'
import { detectTaskCommentMentionQuery } from '../../src/domain/taskComment'

describe('TaskComments frontend helpers', () => {
  it('detects an active @mention query at the caret', () => {
    expect(detectTaskCommentMentionQuery('hello @ali', 10)).toEqual({
      query: 'ali',
      start: 6,
    })
    expect(detectTaskCommentMentionQuery('@', 1)).toEqual({ query: '', start: 0 })
    expect(detectTaskCommentMentionQuery('hi (@bo)', 7)).toEqual({
      query: 'bo',
      start: 4,
    })
    expect(detectTaskCommentMentionQuery('email foo@bar.com', 17)).toBeNull()
    expect(detectTaskCommentMentionQuery('hello @alice done', 17)).toBeNull()
    // 越界光标会被夹取到合法范围。
    expect(detectTaskCommentMentionQuery('@bob', 999)).toEqual({ query: 'bob', start: 0 })
    expect(detectTaskCommentMentionQuery('@bob', -5)).toBeNull()
  })

  it('splits mention highlights by longest name and respects word boundaries', () => {
    expect(splitMentionHighlights('hi @alice and @Triage Bot!', ['alice', 'Triage Bot'])).toEqual([
      { text: 'hi ', mention: false },
      { text: '@alice', mention: true },
      { text: ' and ', mention: false },
      { text: '@Triage Bot', mention: true },
      { text: '!', mention: false },
    ])
    // 边界避免把 @alice2 当成 @alice；@alice-bot 同理。
    expect(splitMentionHighlights('@alice2 @alice-bot @alice', ['alice'])).toEqual([
      { text: '@alice2 @alice-bot ', mention: false },
      { text: '@alice', mention: true },
    ])
    // 大小写不敏感 + 最长名称优先，避免 @bob 抢先匹配 @bobby。
    expect(splitMentionHighlights('@Bobby @bob', ['bob', 'bobby'])).toEqual([
      { text: '@Bobby', mention: true },
      { text: ' ', mention: false },
      { text: '@bob', mention: true },
    ])
    expect(splitMentionHighlights('no mentions', ['alice'])).toEqual([
      { text: 'no mentions', mention: false },
    ])
    expect(splitMentionHighlights('', ['alice'])).toEqual([])
    expect(splitMentionHighlights('hi @alice', [])).toEqual([
      { text: 'hi @alice', mention: false },
    ])
  })
})
