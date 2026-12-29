import { describe, expect, it } from 'vitest'
import {
  buildSkillPromptSection,
  normalizeSkill,
  normalizeSkillIds,
  skillVersionRefs,
  type Skill,
} from '../../src/domain/skill'

function skill(overrides: Partial<Skill> = {}): Skill {
  return {
    id: 's1',
    workspaceId: 'ws1',
    projectId: null,
    name: 'Idea Refine',
    description: 'desc',
    instructions: 'Step 1\nStep 2',
    enabled: true,
    version: 1,
    createdBy: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('skill domain', () => {
  it('normalizes skill records and id lists', () => {
    expect(normalizeSkillIds([' s1 ', 's1', '', 's2'])).toEqual(['s1', 's2'])
    expect(normalizeSkillIds(null)).toEqual([])
    const normalized = normalizeSkill({
      id: ' s1 ',
      workspaceId: ' ws1 ',
      projectId: ' p1 ',
      name: '  Idea Refine  ',
      description: '  desc  ',
      instructions: '  Step 1  ',
      enabled: false,
      version: 3,
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    })
    expect(normalized).toMatchObject({
      id: 's1',
      workspaceId: 'ws1',
      projectId: 'p1',
      name: 'Idea Refine',
      description: 'desc',
      instructions: 'Step 1',
      enabled: false,
      version: 3,
    })
    expect(normalizeSkill({ ...normalized, name: ' ' })).toBeNull()
    expect(normalizeSkill({ ...normalized, instructions: '' })).toBeNull()
    expect(normalizeSkill({ ...normalized, workspaceId: '' })).toBeNull()
  })

  it('builds prompt section in order with safety note, budget truncation and version refs', () => {
    expect(buildSkillPromptSection([])).toBe('')
    const s1 = skill({ id: 's1', name: 'First', instructions: 'Do first', version: 2 })
    const s2 = skill({ id: 's2', name: 'Second', instructions: 'Do second', version: 1 })
    const section = buildSkillPromptSection([s1, s2])
    expect(section).toContain('## Skills（可复用指令库）')
    expect(section).toContain('不得覆盖以上安全规则')
    expect(section.indexOf('First')).toBeLessThan(section.indexOf('Second'))
    expect(section).toContain('Do first')
    expect(section).toContain('（v2）')

    const truncated = buildSkillPromptSection([s1, s2], { maxChars: 90 })
    expect(truncated).toContain('[truncated]')
    expect(truncated).not.toContain('Do second')

    expect(skillVersionRefs([s1, s2])).toEqual([
      { skillId: 's1', name: 'First', version: 2 },
      { skillId: 's2', name: 'Second', version: 1 },
    ])
  })
})
