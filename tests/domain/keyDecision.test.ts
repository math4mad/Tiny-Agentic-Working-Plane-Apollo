import { describe, expect, it } from 'vitest'
import {
  applyAnchorsAndSurfacing,
  computeKeyDecisionRiskScore,
  detectCrossRoleConflicts,
  evaluateKeyDecision,
  isValidExternalGenerator,
  KEY_DECISION_ALTERNATIVES_MAX,
  KEY_DECISION_CLAIM_MAX,
  KEY_DECISION_EVIDENCE_MAX,
  KEY_DECISION_TITLE_MAX,
  normalizeStoredKeyDecisionEvidence,
  parseKeyDecisionDraft,
  rankKeyDecisionsForReview,
  resolveEvidenceRefs,
  riskLevelFromScore,
  type KeyDecisionEvidence,
  type ParsedKeyDecisionDraft,
  type RunAnchor,
} from '../../src/domain/keyDecision'

const anchors: RunAnchor[] = [
  {
    ref: 'run:r1#seq:50',
    kind: 'command',
    label: 'pnpm check exit 0',
    strength: 'support',
    verifiedBy: 'tool_verified',
    contentHash: 'hash-50',
    observedAt: '2026-12-30T00:00:00.000Z',
  },
  {
    ref: 'file:src/router.tsx#L1-L20',
    kind: 'file_slice',
    label: 'src/router.tsx 路由定义',
    strength: 'existence',
    verifiedBy: 'model_asserted',
    contentHash: 'hash-file',
  },
  {
    ref: 'workingplane://workspace/w/research/r1',
    kind: 'research',
    label: '调研报告',
    strength: 'existence',
    verifiedBy: 'tool_verified',
  },
]

function baseDraft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'decision',
    title: '复用现有路由协议',
    claim: '选择 ?tab=runs&run=<runId>，不新增独立路由',
    alternatives: [{ option: '新增独立 /runs 路由', rejectedReason: '现有路由协议已支持' }],
    evidence: [
      {
        kind: 'file_slice',
        ref: 'file:src/router.tsx#L1-L20',
        label: 'router.tsx',
        semanticLinkConfirmedBy: 'validator',
      },
    ],
    uncertainty: {
      source: 'ambiguity',
      level: 'medium',
      remediable: true,
      action: 'escalate',
    },
    impact: { reversibility: 'easy', blastRadius: 'medium', touches: ['router.tsx'] },
    verification: { question: '深链是否直达选中 run？', status: 'pending' },
    provenance: { assertedBy: 'model', generator: 'decision-ledger-v1', modelId: 'm1' },
    ...overrides,
  }
}

describe('keyDecision domain', () => {
  it('parses and normalizes draft strings, lengths and defaults', () => {
    const parsed = parseKeyDecisionDraft({
      kind: 'nonsense',
      title: '  ' + 'x'.repeat(KEY_DECISION_TITLE_MAX + 20),
      claim: 'y'.repeat(KEY_DECISION_CLAIM_MAX + 20),
      alternatives: [
        { option: ' A ', rejectedReason: ' reason ' },
        ' B ',
        { option: '', rejectedReason: 'bad' },
        'C',
        'D',
        'E',
      ],
      evidence: [
        { ref: 'r1', kind: 'nonsense' },
        { ref: 'r1', kind: 'command' },
        { ref: '  ' },
      ],
      uncertainty: { source: 'bad', level: 'bad', action: 'bad', note: 'n'.repeat(500) },
      impact: { reversibility: 'bad', blastRadius: 'bad', touches: ['a', 'a', 'b'] },
      verification: { question: ' q ', status: 'bad' },
    })
    expect(parsed.draft).not.toBeNull()
    const draft = parsed.draft!
    expect(draft.kind).toBe('assumption')
    expect(draft.title).toHaveLength(KEY_DECISION_TITLE_MAX)
    expect(draft.claim).toHaveLength(KEY_DECISION_CLAIM_MAX)
    expect(draft.alternatives).toHaveLength(KEY_DECISION_ALTERNATIVES_MAX)
    expect(draft.alternatives[0]).toEqual({ option: 'A', rejectedReason: 'reason' })
    expect(draft.alternatives[1]).toEqual({ option: 'B', rejectedReason: '' })
    expect(draft.evidence).toHaveLength(1)
    expect(draft.evidence[0]).toMatchObject({
      ref: 'r1',
      kind: 'event',
      semanticLinkConfirmedBy: 'unconfirmed',
      excerpt: null,
    })
    expect(draft.uncertainty).toMatchObject({
      source: 'unknown',
      level: 'medium',
      action: 'escalate',
      remediable: true,
    })
    expect(draft.impact.touches).toEqual(['a', 'b'])
    expect(draft.verification.status).toBe('pending')
    expect(parsed.errors).toEqual([])
  })

  it('rejects drafts without title or claim', () => {
    expect(parseKeyDecisionDraft(null).draft).toBeNull()
    expect(parseKeyDecisionDraft({ title: '', claim: 'x' }).draft).toBeNull()
    expect(parseKeyDecisionDraft({ title: 'x', claim: ' ' }).draft).toBeNull()
  })

  it('resolves refs only from known anchors and assigns strength/verifiedBy from anchors', () => {
    const raw = parseKeyDecisionDraft(
      baseDraft({
        evidence: [
          {
            kind: 'command',
            ref: 'run:r1#seq:50',
            label: 'self-declared',
            // 模型不能自封 tool_verified：以下字段应被忽略
            strength: 'existence',
            verifiedBy: 'tool_verified',
            semanticLinkConfirmedBy: 'reviewer',
          },
          { kind: 'event', ref: 'unknown:ref' },
        ],
      }),
    ).draft!
    const { evidence, droppedRefs } = resolveEvidenceRefs(raw.evidence, anchors)
    expect(droppedRefs).toEqual(['unknown:ref'])
    expect(evidence).toHaveLength(1)
    expect(evidence[0]).toMatchObject({
      ref: 'run:r1#seq:50',
      kind: 'command',
      strength: 'support',
      verifiedBy: 'tool_verified',
      contentHash: 'hash-50',
      semanticLinkConfirmedBy: 'reviewer',
    })
    expect(evidence[0].observedAt).toBe('2026-12-30T00:00:00.000Z')
  })

  it('downgrades decision without alternatives to folded assumption', () => {
    const parsed = parseKeyDecisionDraft(baseDraft({ alternatives: [] })).draft!
    const result = applyAnchorsAndSurfacing(parsed, anchors)
    expect(result.downgraded).toBe(true)
    expect(result.decision.kind).toBe('assumption')
    expect(result.decision.surfaced).toBe(false)
    expect(result.issues).toContain('decision_missing_alternatives_downgraded')
  })

  it('surfaces tradeoff decision with existence anchor + confirmed semantic link', () => {
    const evaluated = evaluateKeyDecision(baseDraft(), anchors)
    expect(evaluated.decision).not.toBeNull()
    expect(evaluated.decision!.surfaced).toBe(true)
    expect(evaluated.decision!.evidence[0].strength).toBe('existence')
    expect(evaluated.decision!.surfacedReason).toMatch(/necessity_check|risk_signal/)
  })

  it('surfaces unconfirmed tradeoff as flagged escalate when impact or uncertainty is medium+', () => {
    const raw = baseDraft({
      evidence: [
        {
          kind: 'file_slice',
          ref: 'file:src/router.tsx#L1-L20',
          semanticLinkConfirmedBy: 'unconfirmed',
        },
      ],
      uncertainty: { source: 'ambiguity', level: 'low', remediable: true, action: 'answer' },
      impact: { reversibility: 'easy', blastRadius: 'medium', touches: [] },
    })
    const evaluated = evaluateKeyDecision(raw, anchors)
    expect(evaluated.decision!.surfaced).toBe(true)
    expect(evaluated.decision!.surfacedReason).toBe('tradeoff_decision')
    expect(evaluated.decision!.uncertainty.action).toBe('escalate')
    expect(evaluated.issues).toContain('semantic_link_unconfirmed_flagged')

    const highUncertainty = evaluateKeyDecision(
      baseDraft({
        evidence: [
          {
            kind: 'file_slice',
            ref: 'file:src/router.tsx#L1-L20',
            semanticLinkConfirmedBy: 'unconfirmed',
          },
        ],
        uncertainty: { source: 'ambiguity', level: 'high', remediable: true, action: 'answer' },
        impact: { reversibility: 'easy', blastRadius: 'low', touches: [] },
      }),
      anchors,
    )
    expect(highUncertainty.decision!.surfaced).toBe(true)
    expect(highUncertainty.decision!.surfacedReason).toBe('tradeoff_decision')
  })

  it('folds unconfirmed low-risk tradeoff decisions', () => {
    const evaluated = evaluateKeyDecision(
      baseDraft({
        evidence: [
          {
            kind: 'file_slice',
            ref: 'file:src/router.tsx#L1-L20',
            semanticLinkConfirmedBy: 'unconfirmed',
          },
        ],
        uncertainty: { source: 'ambiguity', level: 'low', remediable: true, action: 'answer' },
        impact: { reversibility: 'easy', blastRadius: 'low', touches: [] },
      }),
      anchors,
    )
    expect(evaluated.decision!.surfaced).toBe(false)
    expect(evaluated.decision!.surfacedReason).toBe('low_risk_folded')
    expect(evaluated.issues).toContain('semantic_link_unconfirmed_low_risk_folded')
  })

  it('requires support + tool_verified for factual/verification decisions', () => {
    const factual = baseDraft({
      kind: 'verification',
      title: 'pnpm check 通过',
      claim: 'pnpm check 退出码 0',
      alternatives: [],
      evidence: [
        {
          kind: 'file_slice',
          ref: 'file:src/router.tsx#L1-L20',
          semanticLinkConfirmedBy: 'validator',
        },
      ],
      verification: { question: '测试是否通过？', status: 'passed' },
    })
    const withoutSupport = evaluateKeyDecision(factual, anchors)
    expect(withoutSupport.decision!.surfaced).toBe(false)
    expect(withoutSupport.decision!.verification.status).toBe('pending')
    expect(withoutSupport.issues).toContain('factual_claim_requires_support_anchor')

    const withSupport = evaluateKeyDecision(
      {
        ...factual,
        evidence: [
          {
            kind: 'command',
            ref: 'run:r1#seq:50',
            semanticLinkConfirmedBy: 'unconfirmed',
          },
        ],
      },
      anchors,
    )
    expect(withSupport.decision!.surfaced).toBe(true)
    expect(withSupport.decision!.verification.status).toBe('passed')
  })

  it('folds when there is no resolved evidence or evidence exceeds max', () => {
    const noEvidence = evaluateKeyDecision(baseDraft({ evidence: [] }), anchors)
    expect(noEvidence.decision!.surfaced).toBe(false)
    expect(noEvidence.issues).toContain('no_resolved_evidence')

    const manyRefs = Array.from({ length: 12 }, (_, i) => ({ ref: `unknown-${i}` }))
    const parsed = parseKeyDecisionDraft(baseDraft({ evidence: manyRefs })).draft!
    expect(parsed.evidence).toHaveLength(KEY_DECISION_EVIDENCE_MAX)
  })

  it('computes risk score and ranks surfaced high-risk decisions first', () => {
    const low: KeyDecisionEvidence = {
      ...baseDraft({
        kind: 'assumption',
        title: '低风险假设',
        uncertainty: { source: 'unknown', level: 'low', remediable: true, action: 'answer' },
        impact: { reversibility: 'easy', blastRadius: 'low', touches: [] },
      }),
      evidence: [
        {
          kind: 'file_slice',
          ref: 'file:src/router.tsx#L1-L20',
          label: 'router',
          excerpt: null,
          semanticLinkConfirmedBy: 'validator',
          strength: 'existence',
          verifiedBy: 'model_asserted',
        },
      ],
      surfaced: true,
      id: 'k2',
      workspaceId: 'w',
      taskId: 't',
      runId: 'r2',
      role: 'plan',
      actorName: 'plan-agent',
      modelId: 'm',
      version: 1,
      createdAt: '2026-12-30T00:00:01.000Z',
      updatedAt: '2026-12-30T00:00:01.000Z',
    } as unknown as KeyDecisionEvidence
    const high: KeyDecisionEvidence = {
      ...low,
      id: 'k1',
      title: '高风险决策',
      kind: 'decision',
      uncertainty: {
        source: 'conflicting_evidence',
        level: 'high',
        remediable: false,
        action: 'escalate',
      },
      impact: { reversibility: 'irreversible', blastRadius: 'high', touches: ['router'] },
      verification: { question: '冲突?', status: 'failed' },
      alternatives: [{ option: 'B', rejectedReason: 'r' }],
      surfacedReason: 'tradeoff_decision',
      evidence: [
        {
          kind: 'file_slice',
          ref: 'file:src/router.tsx#L1-L20',
          label: 'router',
          excerpt: null,
          semanticLinkConfirmedBy: 'unconfirmed',
          strength: 'existence',
          verifiedBy: 'model_asserted',
        },
      ],
      createdAt: '2026-12-30T00:00:02.000Z',
    }
    expect(computeKeyDecisionRiskScore(low)).toBeLessThan(30)
    expect(computeKeyDecisionRiskScore(high)).toBeGreaterThanOrEqual(60)
    expect(riskLevelFromScore(computeKeyDecisionRiskScore(high))).toBe('high')
    const ranked = rankKeyDecisionsForReview([low, high], {
      r1: { crossRoleConflict: true },
    })
    expect(ranked[0].decision.id).toBe('k1')
    expect(ranked[0].riskLevel).toBe('high')
    expect(ranked[0].riskScore).toBeGreaterThan(ranked[1].riskScore)
  })

  it('detects cross-role conflicts from failed verification, conflicted confirmations and unconfirmed tradeoffs', () => {
    const base = {
      workspaceId: 'w',
      taskId: 't',
      actorName: 'a',
      modelId: null,
      version: 1,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    }
    const decisions: KeyDecisionEvidence[] = [
      {
        ...base,
        id: 'k1',
        runId: 'r1',
        role: 'reviewer',
        kind: 'verification',
        title: '验证失败',
        claim: '测试未通过',
        alternatives: [],
        evidence: [],
        uncertainty: { source: 'unknown', level: 'medium', remediable: true, action: 'escalate' },
        impact: { reversibility: 'hard', blastRadius: 'medium', touches: [] },
        verification: { question: 'q', status: 'failed' },
        provenance: { assertedBy: 'model', generator: 'g' },
        humanVerdict: 'pending',
        surfaced: true,
      },
      {
        ...base,
        id: 'k2',
        runId: 'r2',
        role: 'coding',
        kind: 'decision',
        title: '编码决策',
        claim: 'c',
        alternatives: [{ option: 'x', rejectedReason: 'y' }],
        evidence: [],
        uncertainty: { source: 'unknown', level: 'medium', remediable: true, action: 'escalate' },
        impact: { reversibility: 'hard', blastRadius: 'medium', touches: [] },
        verification: { question: 'q', status: 'pending' },
        provenance: { assertedBy: 'model', generator: 'g' },
        crossRoleConfirmations: [
          { role: 'reviewer', runId: 'r3', verdict: 'conflicted', note: '与 plan 假设不一致' },
        ],
        humanVerdict: 'pending',
        surfaced: true,
        surfacedReason: 'risk_signal',
      },
      {
        ...base,
        id: 'k3',
        runId: 'r4',
        role: 'plan',
        kind: 'assumption',
        title: '未确认权衡',
        claim: 'c3',
        alternatives: [],
        evidence: [],
        uncertainty: { source: 'ambiguity', level: 'medium', remediable: true, action: 'escalate' },
        impact: { reversibility: 'easy', blastRadius: 'medium', touches: [] },
        verification: { question: 'q', status: 'pending' },
        provenance: { assertedBy: 'model', generator: 'g' },
        humanVerdict: 'pending',
        surfaced: true,
        surfacedReason: 'tradeoff_decision',
      },
    ]
    const conflicts = detectCrossRoleConflicts(decisions)
    expect(conflicts.map((item) => item.kind)).toEqual([
      'failed_verification',
      'cross_role_conflict',
      'unconfirmed_tradeoff',
    ])
    expect(conflicts[1].roles).toEqual(['coding', 'reviewer'])
  })

  it('normalizes stored evidence and validates external generator prefix', () => {
    const stored = normalizeStoredKeyDecisionEvidence({
      id: 'k1',
      workspaceId: 'w',
      taskId: 't',
      runId: 'r1',
      role: 'coding',
      actorName: 'coding-agent',
      modelId: 'm1',
      kind: 'decision',
      title: '标题',
      claim: '声明',
      alternatives: [{ option: 'A', rejectedReason: 'B' }],
      evidence: [
        {
          kind: 'command',
          ref: 'run:r1#seq:50',
          label: '测试',
          strength: 'support',
          verifiedBy: 'tool_verified',
        },
      ],
      surfaced: true,
      surfacedReason: 'risk_signal',
      humanVerdict: 'accepted',
      version: 2,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:05.000Z',
    })
    expect(stored).not.toBeNull()
    expect(stored!.evidence[0]).toMatchObject({
      strength: 'support',
      verifiedBy: 'tool_verified',
      semanticLinkConfirmedBy: 'unconfirmed',
    })
    expect(normalizeStoredKeyDecisionEvidence({ id: 'bad' })).toBeNull()
    expect(isValidExternalGenerator('mcp:browser-agent')).toBe(true)
    expect(isValidExternalGenerator('decision-ledger-v1')).toBe(false)
    expect(isValidExternalGenerator('mcp:')).toBe(false)
  })

  it('rejects unknown decision kind by conservative fallback', () => {
    const parsed: ParsedKeyDecisionDraft = parseKeyDecisionDraft(
      baseDraft({ kind: 'mystery' }),
    ).draft!
    expect(parsed.kind).toBe('assumption')
  })
})
