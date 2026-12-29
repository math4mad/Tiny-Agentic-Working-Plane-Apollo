import { describe, expect, it } from 'vitest'
import {
  listSensitiveRules,
  luhnValid,
  maskSensitivePreview,
  normalizeSensitiveAllowlist,
  scanSourcesForSensitive,
  scanTextForSensitive,
  type SensitiveScanSource,
} from '../../src/domain/sensitiveScan'

describe('Sensitive scan domain', () => {
  it('detects secrets / keys / pii / luhn-valid cards with redacted preview only', () => {
    const source: SensitiveScanSource = {
      sourceKind: 'task',
      sourceId: 't1',
      field: 'notes',
      text: [
        'token=wp_agent_abcdefghijklmnop1234',
        'api sk-abcdefghijklmnopqrstuvwxyz123456',
        'aws AKIAIOSFODNN7EXAMPLE',
        'mail alice@example.com phone 13800138000',
        'card 4111 1111 1111 1111',
        'pem -----BEGIN PRIVATE KEY-----\nMIIEabc\n-----END PRIVATE KEY-----',
      ].join('\n'),
    }
    const findings = scanTextForSensitive(source)
    const rules = findings.map((f) => f.ruleId)
    expect(rules).toEqual(
      expect.arrayContaining([
        'wp_agent_token',
        'openai_style_key',
        'aws_access_key',
        'email',
        'phone',
        'credit_card',
        'private_key',
        'credential_assignment',
      ]),
    )
    for (const finding of findings) {
      expect(finding.redactedPreview).not.toContain('abcdefghijklmnop')
      expect(finding.valueHash).toMatch(/^fnv1a-[0-9a-f]{8}$/)
      expect(finding.line).toBeGreaterThan(0)
    }
    expect(findings.find((f) => f.ruleId === 'wp_agent_token')?.redactedPreview).toBe('wp_…234')
    expect(listSensitiveRules().length).toBeGreaterThan(5)
    expect(luhnValid('4111111111111111')).toBe(true)
    expect(luhnValid('4111111111111112')).toBe(false)
    expect(maskSensitivePreview('abc')).toBe('[REDACTED]')
  })

  it('filters allowlisted ruleIds and value hashes and caps findings', () => {
    const sources: SensitiveScanSource[] = [
      { sourceKind: 'task', sourceId: 't1', field: 'notes', text: 'a@example.com b@example.com' },
      { sourceKind: 'task', sourceId: 't2', field: 'notes', text: 'c@example.com' },
    ]
    const first = scanSourcesForSensitive(sources, { ruleIds: [], valueHashes: [] })
    expect(first.filter((f) => f.ruleId === 'email')).toHaveLength(3)
    const hash = first.find((f) => f.redactedPreview.includes('a@'))?.valueHash as string
    const filtered = scanSourcesForSensitive(sources, { ruleIds: [], valueHashes: [hash] })
    expect(filtered.filter((f) => f.ruleId === 'email')).toHaveLength(2)
    expect(scanSourcesForSensitive(sources, { ruleIds: ['email'], valueHashes: [] })).toHaveLength(0)
    expect(scanSourcesForSensitive(sources, { ruleIds: [], valueHashes: [] }, { maxFindings: 1 })).toHaveLength(1)
    expect(normalizeSensitiveAllowlist({ ruleIds: [' a ', 'a', 1], valueHashes: ['x'] })).toEqual({
      ruleIds: ['a'],
      valueHashes: ['x'],
    })
  })
})
