import { describe, expect, it } from 'vitest'
import {
  PROPOSAL_SECTION_ORDER,
  groupProposalsBySection,
  proposalProgress,
  proposalSectionId,
  sortProposals,
  type Proposal,
  type ProposalStatus,
} from '../../src/domain/proposal'
import { makeTask, type Task } from '../../src/domain/task'

const now = new Date('2026-12-26T10:00:00.000Z')

function proposal(id: string, status: ProposalStatus, updatedAt = '2026-12-26T10:00:00.000Z'): Proposal {
  return {
    id,
    projectId: 'project-1',
    title: id,
    goal: '',
    status,
    parentId: null,
    createdAt: '2026-12-26T09:00:00.000Z',
    updatedAt,
    version: 1,
  }
}

function task(id: string, status: Task['status'] = 'open'): Task {
  return { ...makeTask(id, { title: id }, now), status }
}

describe('proposal progress', () => {
  it('counts completed tasks in the pending bucket as done (not todo)', () => {
    const completedPending = { ...task('t1', 'completed'), bucket: 'pending' as const }
    const openPending = { ...task('t2', 'open'), bucket: 'pending' as const }
    const progress = proposalProgress([completedPending, openPending])
    expect(progress).toEqual({
      total: 2,
      todo: 1,
      inProgress: 0,
      review: 0,
      done: 1,
      percent: 50,
    })
  })

  it('advances progress for mixed statuses regardless of bucket', () => {
    const tasks = [
      { ...task('pending-done', 'completed'), bucket: 'pending' as const },
      { ...task('pending-done-2', 'completed'), bucket: 'pending' as const },
      { ...task('pending-in-progress', 'in_progress'), bucket: 'pending' as const },
      { ...task('pending-review', 'review'), bucket: 'pending' as const },
      task('open-today', 'open'),
    ]
    expect(proposalProgress(tasks)).toEqual({
      total: 5,
      todo: 1,
      inProgress: 1,
      review: 1,
      done: 2,
      percent: 40,
    })
  })

  it('all completed pending tasks produce 100% and all-done section', () => {
    const done = [1, 2, 3].map((i) => ({
      ...task(`done-${i}`, 'completed'),
      bucket: 'pending' as const,
    }))
    expect(proposalProgress(done).percent).toBe(100)
    expect(proposalSectionId(proposal('p', 'drafting'), done)).toBe('all-done')
  })
})

describe('proposal sections', () => {
  it('classifies proposals into in-progress, long-term and all-done', () => {
    expect(proposalSectionId(proposal('a', 'active'), [task('t1')])).toBe('in-progress')
    expect(proposalSectionId(proposal('b', 'drafting'), [])).toBe('in-progress')
    expect(proposalSectionId(proposal('c', 'backlog'), [task('t1')])).toBe('long-term')
    expect(proposalSectionId(proposal('d', 'active'), [task('t1', 'completed')])).toBe('all-done')
    expect(proposalSectionId(proposal('e', 'done'), [task('t1')])).toBe('all-done')
    expect(proposalSectionId(proposal('f', 'archived'), [])).toBe('all-done')
  })

  it('prefers all tasks completed over backlog status', () => {
    expect(proposalSectionId(proposal('c', 'backlog'), [task('t1', 'completed')])).toBe('all-done')
  })

  it('groups proposals in fixed section order, sorted within each section', () => {
    const proposals = [
      proposal('done-old', 'done', '2026-12-26T08:00:00.000Z'),
      proposal('backlog', 'backlog', '2026-12-26T09:00:00.000Z'),
      proposal('active-old', 'active', '2026-12-26T07:00:00.000Z'),
      proposal('active-new', 'active', '2026-12-26T11:00:00.000Z'),
      proposal('done-by-tasks', 'active', '2026-12-26T12:00:00.000Z'),
    ]
    const tasksByProposal = new Map<string, Task[]>([
      ['done-by-tasks', [task('t1', 'completed'), task('t2', 'completed')]],
    ])

    const sections = groupProposalsBySection(proposals, tasksByProposal)

    expect(sections.map((section) => section.id)).toEqual([...PROPOSAL_SECTION_ORDER])
    expect(sections.map((section) => section.proposals.map((item) => item.id))).toEqual([
      ['active-new', 'active-old'],
      ['backlog'],
      ['done-by-tasks', 'done-old'],
    ])
  })

  it('keeps sortProposals order inside a section', () => {
    const proposals = [
      proposal('old', 'active', '2026-12-26T07:00:00.000Z'),
      proposal('new', 'active', '2026-12-26T11:00:00.000Z'),
    ]
    const sorted = sortProposals(proposals).map((item) => item.id)
    const [section] = groupProposalsBySection(proposals, new Map())
    expect(section.proposals.map((item) => item.id)).toEqual(sorted)
  })
})
