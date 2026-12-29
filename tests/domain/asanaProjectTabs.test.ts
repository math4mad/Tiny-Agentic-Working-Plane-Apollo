import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PROJECT_TABS,
  PROJECT_DEFAULT_VIEW_IDS,
  PROJECT_SWITCHER_VIEWS,
  PROJECT_TAB_GROUPS,
  PROJECT_TAB_IDS,
  getProjectTabGroup,
  isProjectSwitcherView,
  normalizeProjectDefaultView,
} from '../../src/domain/projectTabs'

describe('Asana P0-7 project tabs grouping & default view metadata', () => {
  it('groups every project tab exactly once into four navigation groups', () => {
    const grouped = PROJECT_TAB_GROUPS.flatMap((group) => [...group.tabs])
    expect(grouped.sort()).toEqual([...PROJECT_TAB_IDS].sort())
    expect(new Set(grouped).size).toBe(PROJECT_TAB_IDS.length)
    expect(PROJECT_TAB_GROUPS.map((group) => group.label)).toEqual([
      '工作',
      '协作与知识',
      '自动化',
      '治理',
    ])
    expect(getProjectTabGroup('board').label).toBe('工作')
    expect(getProjectTabGroup('documents').label).toBe('协作与知识')
    expect(getProjectTabGroup('automations').label).toBe('自动化')
    expect(getProjectTabGroup('insights').label).toBe('治理')
  })

  it('defines the five main tabs and validates switcher/default view ids', () => {
    expect(DEFAULT_PROJECT_TABS).toEqual(['overview', 'list', 'board', 'calendar', 'timeline'])
    expect(PROJECT_SWITCHER_VIEWS).toEqual(['list', 'board', 'calendar', 'timeline'])
    expect(PROJECT_DEFAULT_VIEW_IDS).toContain('overview')
    expect(isProjectSwitcherView('board')).toBe(true)
    expect(isProjectSwitcherView('documents')).toBe(false)
    expect(normalizeProjectDefaultView('timeline')).toBe('timeline')
    expect(normalizeProjectDefaultView('bogus')).toBeNull()
  })
})
