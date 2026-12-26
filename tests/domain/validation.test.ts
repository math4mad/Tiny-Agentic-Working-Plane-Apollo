import { describe, expect, it } from 'vitest'
import * as E from 'fp-ts/Either'
import { parseTags, validateTaskDraft } from '../../src/domain/validation'

describe('validation', () => {
  it('parses and deduplicates tags from comma / whitespace / # separators', () => {
    expect(parseTags('Feature, Test  #Feature\nDesign')).toEqual(['Feature', 'Test', 'Design'])
  })

  it('normalizes a valid task draft and clears dueDate for pending bucket', () => {
    const result = validateTaskDraft({
      title: '  Ship feature  ',
      notes: '  details  ',
      bucket: 'pending',
      dueDate: '2026-12-31',
      priority: 'high',
      tags: ['Feature'],
      projectId: 'project-working-plane',
    })
    expect(E.isRight(result)).toBe(true)
    if (E.isRight(result)) {
      expect(result.right.title).toBe('Ship feature')
      expect(result.right.notes).toBe('details')
      expect(result.right.dueDate).toBeNull()
      expect(result.right.priority).toBe('high')
      expect(result.right.projectId).toBe('project-working-plane')
    }
  })

  it('collects all field errors for invalid drafts', () => {
    const result = validateTaskDraft({
      title: '',
      bucket: 'today',
      dueDate: '2026-02-30',
      priority: 'high',
      tags: Array.from({ length: 9 }, (_, index) => `tag-${index}`),
    })
    expect(E.isLeft(result)).toBe(true)
    if (E.isLeft(result)) {
      const fields = result.left.map((issue) => issue.field)
      expect(fields).toContain('title')
      expect(fields).toContain('dueDate')
      expect(fields).toContain('tags')
    }
  })
})
