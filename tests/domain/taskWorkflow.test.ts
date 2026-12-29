import { describe, expect, it } from 'vitest'
import {
  AGENT_ALLOWED_TRANSITIONS,
  allowedTargetsForActor,
  decideTaskStatusTransition,
  standardTargetsFrom,
} from '../../src/domain/taskWorkflow'

describe('task workflow transition rules', () => {
  it('allows standard forward path for agent except completion', () => {
    expect(decideTaskStatusTransition('open', 'in_progress', 'agent')).toMatchObject({
      allowed: true,
      override: false,
    })
    expect(decideTaskStatusTransition('in_progress', 'review', 'agent')).toMatchObject({
      allowed: true,
      override: false,
    })
    expect(decideTaskStatusTransition('review', 'completed', 'agent')).toMatchObject({
      allowed: false,
      code: 'FORBIDDEN_STATUS_TRANSITION',
    })
    expect(decideTaskStatusTransition('review', 'completed', 'human')).toMatchObject({
      allowed: true,
      override: false,
    })
  })

  it('blocks agent skipping states and reports allowed targets', () => {
    const skipToDone = decideTaskStatusTransition('open', 'completed', 'agent')
    expect(skipToDone).toMatchObject({
      allowed: false,
      code: 'FORBIDDEN_STATUS_TRANSITION',
      allowedTargets: ['in_progress'],
    })
    expect(skipToDone.message).toContain('completed')

    const skipToReview = decideTaskStatusTransition('open', 'review', 'agent')
    expect(skipToReview).toMatchObject({
      allowed: false,
      code: 'INVALID_STATUS_TRANSITION',
      allowedTargets: ['in_progress'],
    })

    expect(decideTaskStatusTransition('in_progress', 'completed', 'agent').code).toBe(
      'FORBIDDEN_STATUS_TRANSITION',
    )
    expect(decideTaskStatusTransition('completed', 'open', 'agent')).toMatchObject({
      allowed: false,
      code: 'INVALID_STATUS_TRANSITION',
      allowedTargets: [],
    })
    expect(decideTaskStatusTransition('review', 'open', 'agent').allowed).toBe(false)
  })

  it('allows agent rework transitions without allowing completion', () => {
    expect(decideTaskStatusTransition('review', 'in_progress', 'agent')).toMatchObject({
      allowed: true,
      override: false,
    })
    expect(decideTaskStatusTransition('in_progress', 'open', 'agent')).toMatchObject({
      allowed: true,
      override: false,
    })
  })

  it('allows human overrides but marks non-standard transitions', () => {
    expect(decideTaskStatusTransition('review', 'in_progress', 'human')).toMatchObject({
      allowed: true,
      override: false,
    })
    expect(decideTaskStatusTransition('in_progress', 'open', 'human')).toMatchObject({
      allowed: true,
      override: false,
    })
    expect(decideTaskStatusTransition('completed', 'open', 'human')).toMatchObject({
      allowed: true,
      override: false,
    })
    expect(decideTaskStatusTransition('open', 'completed', 'human')).toMatchObject({
      allowed: true,
      override: true,
    })
    expect(decideTaskStatusTransition('completed', 'in_progress', 'human')).toMatchObject({
      allowed: true,
      override: true,
    })
  })

  it('treats same-status transitions as no-op', () => {
    expect(decideTaskStatusTransition('review', 'review', 'agent')).toMatchObject({
      allowed: true,
      override: false,
    })
  })

  it('exposes actor-specific allowed targets and standard targets', () => {
    expect(allowedTargetsForActor('open', 'agent')).toEqual(['in_progress'])
    expect(allowedTargetsForActor('review', 'agent')).toEqual(['in_progress'])
    expect(allowedTargetsForActor('completed', 'agent')).toEqual([])
    expect(allowedTargetsForActor('open', 'human')).toEqual(['in_progress', 'review', 'completed'])
    expect(standardTargetsFrom('completed')).toEqual(['open'])
    expect(AGENT_ALLOWED_TRANSITIONS.completed).toEqual([])
  })
})
