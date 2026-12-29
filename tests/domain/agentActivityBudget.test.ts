import { describe, expect, it } from 'vitest'
import {
  defaultActivityTypeForEvent,
  isValidAgentActivityType,
  normalizeAgentActivityType,
  sanitizeActivityMessage,
} from '../../src/domain/agentActivity'
import {
  evaluateBudget,
  hasAnyBudgetLimit,
  utcMonthWindow,
  validateMonthlyCostBudget,
  validateMonthlyTokenBudget,
} from '../../src/domain/agentBudget'
import {
  connectorCredentialDenial,
  normalizeConnectorCredentialPolicy,
  normalizeConnectorEnvVar,
} from '../../src/domain/mcpConnector'

describe('agent activity semantics', () => {
  it('derives activityType from event types and honors explicit values', () => {
    expect(defaultActivityTypeForEvent('step_started')).toBe('thought')
    expect(defaultActivityTypeForEvent('tool_started')).toBe('action')
    expect(defaultActivityTypeForEvent('delta')).toBe('response')
    expect(defaultActivityTypeForEvent('waiting_input')).toBe('elicitation')
    expect(defaultActivityTypeForEvent('failed')).toBe('error')
    expect(isValidAgentActivityType('elicitation')).toBe(true)
    expect(isValidAgentActivityType('unknown')).toBe(false)
    expect(normalizeAgentActivityType('response', 'tool_started')).toBe('response')
    expect(normalizeAgentActivityType('bad', 'waiting_input')).toBe('elicitation')
    expect(sanitizeActivityMessage('  hello  ')).toBe('hello')
    expect(sanitizeActivityMessage('   ')).toBeNull()
    expect(sanitizeActivityMessage('x'.repeat(2100))?.length).toBe(2000)
  })
})

describe('agent monthly budget helpers', () => {
  it('validates budgets and computes UTC month windows', () => {
    expect(validateMonthlyTokenBudget(null)).toBeNull()
    expect(validateMonthlyTokenBudget(100.9)).toBe(100)
    expect(() => validateMonthlyTokenBudget(-1)).toThrow('非负')
    expect(() => validateMonthlyTokenBudget(Number.NaN)).toThrow('非负')
    expect(validateMonthlyCostBudget(null)).toBeNull()
    expect(validateMonthlyCostBudget(1.5)).toBe(1.5)
    expect(() => validateMonthlyCostBudget(-0.1)).toThrow('非负')
    const window = utcMonthWindow(new Date('2026-12-29T10:00:00.000Z'))
    expect(window).toEqual({
      monthKey: '2026-12',
      startIso: '2026-12-01T00:00:00.000Z',
      endIso: '2027-01-01T00:00:00.000Z',
    })
  })

  it('evaluates ok / warning / exceeded from token and cost limits', () => {
    const limits = { monthlyTokenBudget: 1000, monthlyCostBudgetUsd: 10 }
    expect(hasAnyBudgetLimit(limits)).toBe(true)
    expect(hasAnyBudgetLimit({ monthlyTokenBudget: null, monthlyCostBudgetUsd: null })).toBe(false)
    expect(evaluateBudget(limits, { tokens: 100, costUsd: 1 })).toMatchObject({
      level: 'ok',
      exceeded: false,
      warning: false,
    })
    expect(evaluateBudget(limits, { tokens: 800, costUsd: 1 })).toMatchObject({
      level: 'warning',
      exceeded: false,
      warning: true,
    })
    expect(evaluateBudget(limits, { tokens: 1001, costUsd: 1 })).toMatchObject({
      level: 'exceeded',
      exceeded: true,
      reason: expect.stringContaining('token'),
    })
    expect(evaluateBudget(limits, { tokens: 10, costUsd: 10.5 })).toMatchObject({
      level: 'exceeded',
      exceeded: true,
      reason: expect.stringContaining('费用'),
    })
    expect(
      evaluateBudget(
        { monthlyTokenBudget: null, monthlyCostBudgetUsd: null },
        { tokens: 99999, costUsd: 999 },
      ).level,
    ).toBe('ok')
  })
})

describe('MCP connector credential policy helpers', () => {
  it('normalizes policies/env var names and enforces minimal policy context', () => {
    expect(normalizeConnectorCredentialPolicy('expert')).toBe('expert')
    expect(normalizeConnectorCredentialPolicy('trigger_user')).toBe('trigger_user')
    expect(normalizeConnectorCredentialPolicy('bad')).toBe('none')
    expect(normalizeConnectorEnvVar(' MCP_TOKEN ')).toBe('MCP_TOKEN')
    expect(normalizeConnectorEnvVar('')).toBeNull()
    expect(() => normalizeConnectorEnvVar('1BAD')).toThrow('环境变量名')
    expect(() => normalizeConnectorEnvVar('TOKEN=VALUE')).toThrow('环境变量名')

    expect(connectorCredentialDenial({ credentialPolicy: 'none' }, {})).toBeNull()
    expect(connectorCredentialDenial({ credentialPolicy: 'expert' }, {})).toBe(
      'credential_requires_expert',
    )
    expect(
      connectorCredentialDenial({ credentialPolicy: 'expert' }, { expertId: 'e1' }),
    ).toBeNull()
    expect(connectorCredentialDenial({ credentialPolicy: 'trigger_user' }, {})).toBe(
      'credential_requires_trigger_user',
    )
    expect(
      connectorCredentialDenial(
        { credentialPolicy: 'trigger_user' },
        { triggerUserId: 'u1' },
      ),
    ).toBeNull()
  })
})
