import { describe, expect, it } from 'vitest'
import {
  applyTriageRules,
  effectiveTriageState,
  normalizeTriageRule,
  shouldEnterTriage,
  triageRuleMatches,
} from '../../src/domain/triage'
import { makeTask, type Task } from '../../src/domain/task'
import {
  orderedTaskStatuses,
  statusCategoryFor,
  defaultProjectWorkflowSettings,
} from '../../src/domain/workflowSettings'
import { relationsForTask, type TaskRelation } from '../../src/domain/taskRelations'
import { computeInsights, buildReviewTiming } from '../../src/domain/insights'
import {
  cronMatches,
  isValidCronExpression,
  taskEventMatchesAutomation,
  type Automation,
} from '../../src/domain/automation'
import {
  buildDocumentTree,
  canViewDocument,
  normalizeDocument,
  type Document,
} from '../../src/domain/document'
import {
  deriveReviewQueueItem,
  latestCodeLinks,
  normalizeReviewQueueStateFilter,
  reviewQueueFilterStorageKey,
} from '../../src/domain/reviewQueue'
import {
  buildAgentGuidancePromptSection,
  resolveEffectiveAgentGuidance,
  type AgentGuidanceEntry,
} from '../../src/domain/agentGuidance'
import {
  connectorToolDenial,
  isReadOnlyToolName,
  normalizeConnectorUrl,
  type McpConnector,
} from '../../src/domain/mcpConnector'

function makeSampleTask(overrides: Partial<Task> = {}): Task {
  const task = makeTask('t1', {
    title: 'Sample task',
    notes: 'investigate the bug in billing',
    tags: ['Bug'],
    priority: 'medium',
    projectId: 'p1',
  })
  return { ...task, ...overrides }
}

describe('Linear P1 domain models', () => {
  it('evaluates triage rules in order and merges actions', () => {
    const ruleA = normalizeTriageRule({
      id: 'r1',
      name: 'Agent bug routing',
      order: 1,
      conditions: { origins: ['agent'], tags: ['bug'], keywords: ['billing'] },
      actions: { addTags: ['billing', 'triaged'], priority: 'high', assigneeId: 'u1' },
    })
    const ruleB = normalizeTriageRule({
      id: 'r2',
      name: 'Fallback project',
      order: 2,
      conditions: { origins: ['agent'] },
      actions: { projectId: 'p2', priority: 'low', expertId: 'e1' },
    })
    expect(ruleA).not.toBeNull()
    expect(ruleB).not.toBeNull()
    const result = applyTriageRules(
      {
        title: 'Fix billing bug',
        notes: 'billing sync fails',
        tags: ['bug'],
        origin: 'agent',
        priority: 'medium',
        projectId: 'p1',
      },
      [ruleB!, ruleA!],
    )
    expect(result.matchedRuleIds).toEqual(['r1', 'r2'])
    expect(result.patch.tags).toEqual(['bug', 'billing', 'triaged'])
    expect(result.patch.priority).toBe('low')
    expect(result.patch.projectId).toBe('p2')
    expect(result.patch.assigneeId).toBe('u1')
    expect(result.patch.expertId).toBe('e1')
    expect(
      triageRuleMatches(ruleA!, {
        title: 'Other',
        notes: 'nothing',
        tags: ['bug'],
        origin: 'agent',
        priority: 'high',
        projectId: 'p1',
      }),
    ).toBe(false)
    expect(shouldEnterTriage('agent', true)).toBe(true)
    expect(shouldEnterTriage('manual', true)).toBe(false)
    expect(shouldEnterTriage('form', false)).toBe(false)
  })

  it('computes effective triage state after snooze expiry', () => {
    const now = new Date('2026-01-01T12:00:00.000Z')
    expect(
      effectiveTriageState(
        { triageState: 'snoozed', triageSnoozedUntil: '2026-01-01T13:00:00.000Z' },
        now,
      ),
    ).toBe('snoozed')
    expect(
      effectiveTriageState(
        { triageState: 'snoozed', triageSnoozedUntil: '2026-01-01T11:00:00.000Z' },
        now,
      ),
    ).toBe('pending')
  })

  it('maps canonical statuses to categories and orders display config', () => {
    expect(statusCategoryFor('open')).toBe('todo')
    expect(statusCategoryFor('in_progress')).toBe('in_progress')
    expect(statusCategoryFor('review')).toBe('review')
    expect(statusCategoryFor('completed')).toBe('done')
    const settings = defaultProjectWorkflowSettings('p1')
    const ordered = orderedTaskStatuses(settings)
    expect(ordered.map((item) => item.status)).toEqual(['open', 'in_progress', 'review', 'completed'])
  })

  it('derives relation views from both directions', () => {
    const relation: TaskRelation = {
      id: 'rel1',
      taskId: 'a',
      relatedTaskId: 'b',
      type: 'blocked_by',
      createdBy: 'u1',
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    expect(relationsForTask('a', [relation])[0].direction).toBe('outgoing')
    expect(relationsForTask('b', [relation])[0].direction).toBe('incoming')
  })

  it('computes insights lead/cycle/review metrics and delegate aggregates', () => {
    const completed = makeSampleTask({
      id: 'done',
      status: 'completed',
      createdAt: '2026-01-01T00:00:00.000Z',
      claimedAt: '2026-01-01T02:00:00.000Z',
      completedAt: '2026-01-01T10:00:00.000Z',
      delegate: { kind: 'expert', id: 'e1', name: 'Plan expert', modelId: null },
      assigneeId: 'u1',
    })
    const open = makeSampleTask({
      id: 'open',
      dueDate: '2025-12-31',
    })
    const timing = buildReviewTiming([{ taskId: 'done', createdAt: '2026-01-01T06:00:00.000Z' }])
    const metrics = computeInsights([completed, open], {
      reviewTiming: timing,
      now: new Date('2026-01-02T00:00:00.000Z'),
    })
    expect(metrics.total).toBe(2)
    expect(metrics.completed).toBe(1)
    expect(metrics.completionRate).toBe(50)
    expect(metrics.avgLeadTimeHours).toBe(10)
    expect(metrics.avgCycleTimeHours).toBe(8)
    expect(metrics.avgReviewWaitHours).toBe(4)
    expect(metrics.overdue).toBe(1)
    expect(metrics.byDelegate.map((item) => item.label)).toContain('Plan expert')
    expect(metrics.byAssignee.map((item) => item.key)).toContain('u1')
  })

  it('matches cron expressions with timezone and task event filters', () => {
    expect(isValidCronExpression('0 9 * * 1-5')).toBe(true)
    expect(isValidCronExpression('bad')).toBe(false)
    const date = new Date('2026-01-05T01:00:00.000Z') // Monday 09:00 Asia/Shanghai
    expect(cronMatches('0 9 * * 1-5', date, 'Asia/Shanghai')).toBe(true)
    expect(cronMatches('0 9 * * 1-5', date, 'UTC')).toBe(false)
    expect(cronMatches('*/15 * * * *', new Date('2026-01-01T00:30:00.000Z'), 'UTC')).toBe(true)
    const automation = {
      enabled: true,
      trigger: {
        type: 'task_event',
        event: 'status_changed',
        filters: { projectId: 'p1', toStatus: 'review', tag: 'bug' },
      },
    } as unknown as Automation
    const task = makeSampleTask({ status: 'review' })
    expect(
      taskEventMatchesAutomation(automation, {
        type: 'status_changed',
        task,
        fromStatus: 'in_progress',
        toStatus: 'review',
      }),
    ).toBe(true)
    expect(
      taskEventMatchesAutomation(automation, {
        type: 'status_changed',
        task: { ...task, projectId: 'p2' },
        fromStatus: 'in_progress',
        toStatus: 'review',
      }),
    ).toBe(false)
  })

  it('builds document tree and enforces private visibility', () => {
    const root = normalizeDocument({
      id: 'doc1',
      title: 'Root',
      body: 'hello',
      scope: 'project',
      projectId: 'p1',
    })!
    const child = normalizeDocument({
      id: 'doc2',
      title: 'Child',
      parentId: 'doc1',
      visibility: 'private',
      createdBy: 'u1',
      visibleUserIds: ['u2'],
    })!
    const tree = buildDocumentTree([root, child])
    expect(tree).toHaveLength(1)
    expect(tree[0].children[0].document.id).toBe('doc2')
    const privateChild = child as Document
    expect(
      canViewDocument(privateChild, { userId: 'u1', isWorkspaceMember: true }),
    ).toBe(true)
    expect(
      canViewDocument(privateChild, { userId: 'u3', isWorkspaceMember: true }),
    ).toBe(false)
    expect(
      canViewDocument(privateChild, { userId: 'u1', isWorkspaceMember: false }),
    ).toBe(false)
  })

  it('derives review queue states and latest code links', () => {
    const task = makeSampleTask({ status: 'review', reviewStatus: 'pending' })
    const item = deriveReviewQueueItem(task, {
      memos: [],
      reviews: [],
      acceptances: [],
      submissions: [
        {
          id: 's1',
          taskId: task.id,
          actor: { kind: 'agent', name: 'Coder', modelId: null },
          hash: 'abc',
          machine: 'local',
          note: '',
          prUrl: 'https://github.com/acme/repo/pull/1',
          commitUrl: null,
          branch: 'feat/x',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    })
    expect(item?.state).toBe('pending_human')
    expect(item?.codeLinks?.prUrl).toBe('https://github.com/acme/repo/pull/1')
    expect(
      deriveReviewQueueItem(task, { memos: [], submissions: [], reviews: [], acceptances: [] }, {
        activeReviewerRunId: 'run-1',
      })?.state,
    ).toBe('agent_reviewing')
    expect(
      latestCodeLinks([
        {
          id: 'old',
          taskId: 't',
          actor: { kind: 'human', name: 'A', modelId: null },
          hash: '',
          machine: '',
          note: '',
          prUrl: 'https://example.com/old',
          commitUrl: null,
          branch: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'new',
          taskId: 't',
          actor: { kind: 'human', name: 'A', modelId: null },
          hash: '',
          machine: '',
          note: '',
          prUrl: null,
          commitUrl: null,
          branch: null,
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      ])?.submissionId,
    ).toBe('old')
  })

  it('resolves guidance precedence and connector denials', () => {
    const workspace: AgentGuidanceEntry = {
      scope: 'workspace',
      projectId: null,
      body: 'workspace rule',
      version: 1,
      updatedBy: 'admin',
      updatedAt: '2026-01-01T00:00:00.000Z',
      history: [],
    }
    const project: AgentGuidanceEntry = {
      scope: 'project',
      projectId: 'p1',
      body: 'project rule',
      version: 2,
      updatedBy: 'admin',
      updatedAt: '2026-01-02T00:00:00.000Z',
      history: [],
    }
    expect(resolveEffectiveAgentGuidance(workspace, null).source).toBe('workspace')
    const effective = resolveEffectiveAgentGuidance(workspace, project)
    expect(effective.source).toBe('project')
    expect(effective.version).toBe(2)
    expect(buildAgentGuidancePromptSection(effective)).toContain('项目指引')
    expect(isReadOnlyToolName('list_issues')).toBe(true)
    expect(isReadOnlyToolName('delete_issue')).toBe(false)
    expect(() => normalizeConnectorUrl('http://example.com/mcp')).toThrow()
    expect(normalizeConnectorUrl('http://127.0.0.1:9999/mcp')).toContain('127.0.0.1')
    const connector: McpConnector = {
      id: 'c1',
      name: 'Docs',
      url: 'https://example.com/mcp',
      description: '',
      enabled: true,
      allowedTools: ['list_docs', 'delete_doc'],
      readOnly: true,
      approvalPolicy: 'deny_high_risk',
      allowedRoles: ['plan'],
      credentialPolicy: 'none',
      credentialEnvVar: null,
      createdAt: '',
      updatedAt: '',
      version: 1,
      createdBy: 'u1',
    }
    expect(connectorToolDenial(connector, 'plan', 'list_docs')).toBeNull()
    expect(connectorToolDenial(connector, 'plan', 'delete_doc')).toBe('connector_read_only')
    expect(connectorToolDenial(connector, 'coding', 'list_docs')).toBe('role_not_allowed')
    expect(connectorToolDenial(connector, 'plan', 'other')).toBe('tool_not_in_allowlist')
  })
})

describe('review queue filter persistence helpers', () => {
  it('normalizes persisted state filters and rejects invalid values', () => {
    expect(normalizeReviewQueueStateFilter('pending_human')).toBe('pending_human')
    expect(normalizeReviewQueueStateFilter('approved')).toBe('approved')
    expect(normalizeReviewQueueStateFilter('')).toBe('')
    expect(normalizeReviewQueueStateFilter(null)).toBe('')
    expect(normalizeReviewQueueStateFilter('bogus')).toBe('')
  })

  it('builds a per-project localStorage key', () => {
    expect(reviewQueueFilterStorageKey('project-a')).toBe(
      'working-plane.review-queue.state-filter.v1:project-a',
    )
    expect(reviewQueueFilterStorageKey('project-b')).not.toBe(
      reviewQueueFilterStorageKey('project-a'),
    )
  })
})
