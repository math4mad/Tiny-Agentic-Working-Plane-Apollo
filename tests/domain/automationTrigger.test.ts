import { describe, expect, it } from 'vitest'
import {
  isAutomationTaskEventName,
  taskEventMatchesAutomation,
  type Automation,
} from '../../src/domain/automation'
import { makeTask } from '../../src/domain/task'

function automation(
  event: string,
  extra: Partial<Automation> = {},
): Pick<Automation, 'trigger' | 'enabled'> {
  return {
    enabled: true,
    trigger: { type: 'task_event', event: event as never, filters: {} },
    ...extra,
  }
}

describe('automation comment mention & assigned_to_agent triggers', () => {
  it('recognizes new task event names', () => {
    expect(isAutomationTaskEventName('comment_mention')).toBe(true)
    expect(isAutomationTaskEventName('assigned_to_agent')).toBe(true)
    expect(isAutomationTaskEventName('unknown')).toBe(false)
  })

  it('matches comment_mention only with mentioned agents and blocks agent-loop events', () => {
    const task = makeTask('t1', { title: 'Task' })
    const rule = automation('comment_mention')
    expect(
      taskEventMatchesAutomation(rule, {
        type: 'comment_mention',
        task,
        actorKind: 'human',
        comment: {
          id: 'c1',
          body: '@agent please check',
          authorKind: 'human',
          authorName: 'Alice',
          mentionedAgentIds: ['agent-1'],
        },
      }),
    ).toBe(true)
    expect(
      taskEventMatchesAutomation(rule, {
        type: 'comment_mention',
        task,
        actorKind: 'human',
        comment: {
          id: 'c2',
          body: 'no agent',
          authorKind: 'human',
          authorName: 'Alice',
          mentionedAgentIds: [],
        },
      }),
    ).toBe(false)
    // Agent 触发的事件（如 Agent 自己评论）不再触发 Agent（防循环）。
    expect(
      taskEventMatchesAutomation(rule, {
        type: 'comment_mention',
        task,
        actorKind: 'agent',
        comment: {
          id: 'c3',
          body: '@agent loop',
          authorKind: 'agent',
          authorName: 'Bot',
          mentionedAgentIds: ['agent-1'],
        },
      }),
    ).toBe(false)
    expect(
      taskEventMatchesAutomation(rule, {
        type: 'created',
        task,
        actorKind: 'agent',
      }),
    ).toBe(false)
  })

  it('matches assigned_to_agent only when a delegate is present', () => {
    const rule = automation('assigned_to_agent')
    const plain = makeTask('t1', { title: 'Task' })
    expect(taskEventMatchesAutomation(rule, { type: 'assigned_to_agent', task: plain })).toBe(false)
    const delegated = makeTask('t1', {
      title: 'Task',
      delegate: { kind: 'expert', id: 'e1', name: 'Expert', modelId: null },
    })
    expect(
      taskEventMatchesAutomation(rule, {
        type: 'assigned_to_agent',
        task: delegated,
        actorKind: 'human',
      }),
    ).toBe(true)
  })
})
