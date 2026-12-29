import { describe, expect, it } from 'vitest'
import { buildTaskAgentPrompt, type TaskAgentPromptInput } from '../../src/domain/taskPrompt'

function baseInput(overrides: Partial<TaskAgentPromptInput> = {}): TaskAgentPromptInput {
  return {
    task: {
      id: 'task-1',
      title: 'Build feature',
      status: 'in_progress',
      priority: 'high',
      bucket: 'today',
      notes: 'Implement the feature with tests.',
      tags: ['backend', 'p2'],
      dueDate: '2026-12-31',
      projectId: 'proj-1',
      proposalId: 'prop-1',
      estimate: '3',
      delegate: { kind: 'expert', id: 'exp-1', name: 'Coder' },
    },
    workspaceId: 'ws-1',
    projectName: 'Project One',
    taskUrl: 'http://localhost:4000/tasks/task-1',
    contentUrl: 'http://localhost:4000/content/task/task-1',
    memos: [{ title: 'Plan', summary: 'Do step A then B', createdAt: '2026-01-01T00:00:00.000Z' }],
    submissions: [
      {
        actorName: 'Alice',
        createdAt: '2026-01-02T00:00:00.000Z',
        hash: 'commit:abc1234',
        machine: 'ci',
        note: 'implemented',
        prUrl: 'https://example.com/pr/1',
        branch: 'feat/x',
      },
    ],
    acceptances: [
      {
        conclusion: 'changes_requested',
        reviewerName: 'Bob',
        createdAt: '2026-01-03T00:00:00.000Z',
        commit: 'abc1234',
        comment: 'add test',
      },
    ],
    documents: [{ id: 'doc-1', title: 'Design Doc', kind: 'document', url: 'http://localhost:4000/content/document/doc-1' }],
    recentRuns: [
      {
        runId: 'run-1',
        role: 'coding',
        status: 'failed',
        lifecycleState: 'failed',
        model: 'm1',
        startedAt: '2026-01-04T00:00:00.000Z',
      },
    ],
    ...overrides,
  }
}

describe('Task Agent prompt builder', () => {
  it('builds structured Markdown with task / notes / docs / activity / runs / rules', () => {
    const prompt = buildTaskAgentPrompt(baseInput())
    expect(prompt).toContain('# Agent Task Prompt')
    expect(prompt).toContain('- Title: Build feature')
    expect(prompt).toContain('- Status: in_progress · Priority: high · Bucket: today')
    expect(prompt).toContain('Project One (proj-1)')
    expect(prompt).toContain('- Tags: backend, p2')
    expect(prompt).toContain('- Delegated to: expert:Coder')
    expect(prompt).toContain('## Notes / Requirements')
    expect(prompt).toContain('Implement the feature with tests.')
    expect(prompt).toContain('## Related Documents')
    expect(prompt).toContain('Design Doc — http://localhost:4000/content/document/doc-1')
    expect(prompt).toContain('## Recent Memos')
    expect(prompt).toContain('Plan (2026-01-01T00:00:00.000Z): Do step A then B')
    expect(prompt).toContain('## Recent Submissions')
    expect(prompt).toContain('PR: https://example.com/pr/1')
    expect(prompt).toContain('branch: feat/x')
    expect(prompt).toContain('## Recent Acceptance / Review')
    expect(prompt).toContain('changes_requested · commit abc1234: add test')
    expect(prompt).toContain('## Recent Agent Runs')
    expect(prompt).toContain('run-1 · role=coding · status=failed · model=m1')
    expect(prompt).toContain('## Working Rules')
    expect(prompt).toContain('Human completes the task')
  })

  it('respects maxChars budget with [truncated] marker', () => {
    const prompt = buildTaskAgentPrompt(
      baseInput({
        task: {
          ...baseInput().task,
          notes: 'x'.repeat(5000),
        },
        maxChars: 1000,
      }),
    )
    expect(prompt.length).toBeLessThanOrEqual(1000)
    expect(prompt).toContain('[truncated]')
  })

  it('handles empty optional sections gracefully', () => {
    const prompt = buildTaskAgentPrompt({
      task: {
        id: 't2',
        title: 'Minimal',
        status: 'open',
        priority: 'low',
        notes: '',
        tags: [],
        dueDate: null,
        projectId: null,
      },
      workspaceId: 'ws-1',
    })
    expect(prompt).toContain('# Agent Task Prompt')
    expect(prompt).toContain('Project: (none)')
    expect(prompt).not.toContain('## Related Documents')
    expect(prompt).not.toContain('## Notes / Requirements')
    expect(prompt).toContain('## Working Rules')
  })
})
