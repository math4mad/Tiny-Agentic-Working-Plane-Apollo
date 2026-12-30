/**
 * 关键决策证据卡（Key Decision Evidence Card，KDEC）领域模型与纯函数。
 *
 * 设计见 `.agentworkingplane/Research/research-agent-key-reasoning-evidence.md`（v2）：
 * - 不保存原始 CoT；只保存「决策 / 声明 + 证据锚点 + 不确定性 + 验证问题」；
 * - 证据分两类：存在性锚点（existence，证明对象存在且可解析）与支持性锚点
 *   （support，工具输出直接支持声明的事实部分）；模型不能自封 verifiedBy；
 * - `decision` 类必须有至少 1 条被否决的 alternatives，否则自动降级为 assumption；
 * - surfaced 门槛区分权衡型决策与事实 / 验证类声明；
 * - 未确认语义关联的权衡型决策在影响面 / 不确定性为中 / 高时仍可 surfaced，
 *   但必须显式标 `tradeoff_decision` 并强制 `uncertainty.action=escalate`。
 */
export const KEY_DECISION_KINDS = [
  'decision',
  'assumption',
  'uncertainty',
  'verification',
  'blocker',
  'constraint',
] as const
export type DecisionKind = (typeof KEY_DECISION_KINDS)[number]

export const DECISION_KIND_LABELS: Record<DecisionKind, string> = {
  decision: '决策',
  assumption: '假设',
  uncertainty: '不确定性',
  verification: '验证',
  blocker: '阻塞',
  constraint: '约束',
}

export const UNCERTAINTY_SOURCES = [
  'evidence_missing',
  'ambiguity',
  'capability_limit',
  'conflicting_evidence',
  'policy_constraint',
  'unknown',
] as const
export type UncertaintySource = (typeof UNCERTAINTY_SOURCES)[number]

export const UNCERTAINTY_SOURCE_LABELS: Record<UncertaintySource, string> = {
  evidence_missing: '证据缺失',
  ambiguity: '歧义',
  capability_limit: '能力限制',
  conflicting_evidence: '证据冲突',
  policy_constraint: '策略约束',
  unknown: '未知',
}

export const UNCERTAINTY_ACTIONS = [
  'answer',
  'clarify',
  'retrieve',
  'tool',
  'deliberate',
  'abstain',
  'escalate',
] as const
export type UncertaintyAction = (typeof UNCERTAINTY_ACTIONS)[number]

export const UNCERTAINTY_ACTION_LABELS: Record<UncertaintyAction, string> = {
  answer: '直接回答',
  clarify: '澄清',
  retrieve: '检索',
  tool: '工具验证',
  deliberate: '复核 / 重试',
  abstain: '弃权 / 不执行',
  escalate: '升级给 Human',
}

export const UNCERTAINTY_LEVELS = ['low', 'medium', 'high'] as const
export type UncertaintyLevel = (typeof UNCERTAINTY_LEVELS)[number]

export const EVIDENCE_STRENGTHS = ['existence', 'support'] as const
export type EvidenceStrength = (typeof EVIDENCE_STRENGTHS)[number]

export const VERIFICATION_LEVELS = ['tool_verified', 'model_asserted', 'human_confirmed'] as const
export type VerificationLevel = (typeof VERIFICATION_LEVELS)[number]

export const SEMANTIC_LINK_CONFIRMATIONS = [
  'validator',
  'reviewer',
  'human',
  'unconfirmed',
] as const
export type SemanticLinkConfirmation = (typeof SEMANTIC_LINK_CONFIRMATIONS)[number]

export const EVIDENCE_REF_KINDS = [
  'event',
  'file_change',
  'file_slice',
  'command',
  'test_result',
  'approval',
  'citation',
  'commit',
  'task_field',
  'research',
  'attachment',
  'human_input',
] as const
export type EvidenceRefKind = (typeof EVIDENCE_REF_KINDS)[number]

export const SURFACED_REASONS = [
  'necessity_check',
  'risk_signal',
  'constraint',
  'tradeoff_decision',
  'human_flag',
  'unresolved',
  'low_risk_folded',
] as const
export type SurfacedReason = (typeof SURFACED_REASONS)[number]

export const HUMAN_VERDICTS = ['pending', 'accepted', 'needs_more', 'rejected'] as const
export type HumanVerdict = (typeof HUMAN_VERDICTS)[number]

export const IMPACT_REVERSIBILITY = ['easy', 'hard', 'irreversible'] as const
export type ImpactReversibility = (typeof IMPACT_REVERSIBILITY)[number]

export const IMPACT_BLAST_RADIUS = ['low', 'medium', 'high'] as const
export type ImpactBlastRadius = (typeof IMPACT_BLAST_RADIUS)[number]

export const VERIFICATION_STATUSES = ['pending', 'passed', 'failed', 'not_applicable'] as const
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number]

export const VERIFICATION_CHECKERS = ['tool', 'human', 'reviewer'] as const
export type VerificationChecker = (typeof VERIFICATION_CHECKERS)[number]

export const PROVENANCE_ASSERTED_BY = ['model', 'tool', 'human'] as const
export type ProvenanceAssertedBy = (typeof PROVENANCE_ASSERTED_BY)[number]

export const CROSS_ROLE_CONFIRMATION_VERDICTS = ['confirmed', 'conflicted'] as const
export type CrossRoleConfirmationVerdict = (typeof CROSS_ROLE_CONFIRMATION_VERDICTS)[number]

/** 长度与数量上限（对齐 Research v2 §4.3；服务端与前端共用）。 */
export const KEY_DECISION_TITLE_MAX = 120
export const KEY_DECISION_CLAIM_MAX = 400
export const KEY_DECISION_ALTERNATIVES_MAX = 3
export const KEY_DECISION_EVIDENCE_MAX = 8
export const KEY_DECISION_PER_RUN_MAX = 7
export const KEY_DECISION_SURFACED_DEFAULT = 5
export const KEY_DECISION_EXCERPT_MAX = 400
export const KEY_DECISION_NOTE_MAX = 400
export const KEY_DECISION_TOUCHES_MAX = 10

export interface DecisionAlternative {
  option: string
  rejectedReason: string
}

/** 模型 / API 输入的原始证据引用（尚未经过锚点解析）。 */
export interface RawEvidenceRef {
  kind: EvidenceRefKind
  ref: string
  label: string
  excerpt: string | null
  semanticLinkConfirmedBy: SemanticLinkConfirmation
}

/** 经锚点解析后的证据引用：strength / verifiedBy / contentHash 只能由服务端锚点决定。 */
export interface EvidenceRef extends RawEvidenceRef {
  strength: EvidenceStrength
  verifiedBy: VerificationLevel
  contentHash?: string
  observedAt?: string
}

/** 运行时或任务数据中的可解析锚点（服务端生成 / 校验用）。 */
export interface RunAnchor {
  ref: string
  kind: EvidenceRefKind
  label: string
  /** 存在性 / 支持性由服务端按锚点类型 + 输出字段映射赋值。 */
  strength: EvidenceStrength
  verifiedBy: VerificationLevel
  contentHash?: string | null
  observedAt?: string | null
  /** false 表示对象已删除 / 不可见；默认 true。 */
  exists?: boolean
}

export interface DecisionUncertainty {
  source: UncertaintySource
  level: UncertaintyLevel
  remediable: boolean
  action: UncertaintyAction
  note?: string
}

export interface DecisionImpact {
  reversibility: ImpactReversibility
  blastRadius: ImpactBlastRadius
  touches: string[]
}

export interface DecisionVerification {
  question: string
  method?: string
  status: VerificationStatus
  checkedBy?: VerificationChecker
  checkedAt?: string
}

export interface DecisionProvenance {
  assertedBy: ProvenanceAssertedBy
  generator: string
  modelId?: string | null
  promptVersion?: string
}

export interface CrossRoleConfirmation {
  role: string
  runId: string
  verdict: CrossRoleConfirmationVerdict
  note?: string
}

/**
 * 解析后的候选草稿（evidence 仍为原始引用，surfaced 尚未计算）。
 * `parseKeyDecisionDraft` 返回此结构；`applyAnchorsAndSurfacing` 产出最终 `KeyDecisionDraft`。
 */
export interface ParsedKeyDecisionDraft {
  kind: DecisionKind
  title: string
  claim: string
  alternatives: DecisionAlternative[]
  evidence: RawEvidenceRef[]
  uncertainty: DecisionUncertainty
  impact: DecisionImpact
  verification: DecisionVerification
  provenance: DecisionProvenance
  humanVerdict: HumanVerdict
  humanNote?: string
  crossRoleConfirmations?: CrossRoleConfirmation[]
}

/** 完成锚点解析与 surfaced 判定的决策草稿（服务端存储前/后使用）。 */
export interface KeyDecisionDraft extends Omit<ParsedKeyDecisionDraft, 'evidence'> {
  evidence: EvidenceRef[]
  surfaced: boolean
  surfacedReason?: SurfacedReason
}

/** 持久化的关键决策证据记录。 */
export interface KeyDecisionEvidence extends Omit<KeyDecisionDraft, 'evidence'> {
  id: string
  workspaceId: string
  taskId: string
  runId: string
  role: string
  actorName: string
  modelId: string | null
  seqStart?: number
  seqEnd?: number
  evidence: EvidenceRef[]
  /** 人类裁定 / 服务器生成的 surfaced；与草稿一致。 */
  surfaced: boolean
  surfacedReason?: SurfacedReason
  humanVerdict: HumanVerdict
  humanNote?: string
  version: number
  createdAt: string
  updatedAt: string
}

export interface ParseDecisionDraftResult {
  draft: ParsedKeyDecisionDraft | null
  errors: string[]
}

export interface EvaluateDecisionResult {
  decision: KeyDecisionDraft | null
  issues: string[]
  downgraded: boolean
}

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asRecord(value: unknown): UnknownRecord | null {
  return isRecord(value) ? value : null
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function clipText(value: string, max: number): string {
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1))}…`
}

function asEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

function isEnum<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
}

function parseBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function parseAlternatives(value: unknown): DecisionAlternative[] {
  if (!Array.isArray(value)) return []
  const result: DecisionAlternative[] = []
  for (const item of value) {
    if (result.length >= KEY_DECISION_ALTERNATIVES_MAX) break
    if (typeof item === 'string') {
      const option = item.trim()
      if (option.length > 0) result.push({ option, rejectedReason: '' })
      continue
    }
    const record = asRecord(item)
    if (record === null) continue
    const option = asTrimmedString(record.option)
    const rejectedReason = asTrimmedString(record.rejectedReason ?? record.reason)
    if (option.length === 0) continue
    result.push({ option, rejectedReason })
  }
  return result
}

function parseRawEvidenceRefs(value: unknown): RawEvidenceRef[] {
  if (!Array.isArray(value)) return []
  const refs: RawEvidenceRef[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (refs.length >= KEY_DECISION_EVIDENCE_MAX) break
    const record = asRecord(item)
    if (record === null) continue
    const ref = asTrimmedString(record.ref)
    if (ref.length === 0 || seen.has(ref)) continue
    seen.add(ref)
    const kind = asEnum(record.kind, EVIDENCE_REF_KINDS, 'event')
    const label = asTrimmedString(record.label) || ref
    const excerptRaw = asTrimmedString(record.excerpt)
    const semantic = asEnum(
      record.semanticLinkConfirmedBy,
      SEMANTIC_LINK_CONFIRMATIONS,
      'unconfirmed',
    )
    refs.push({
      kind,
      ref,
      label: clipText(label, 160),
      excerpt: excerptRaw.length > 0 ? clipText(excerptRaw, KEY_DECISION_EXCERPT_MAX) : null,
      semanticLinkConfirmedBy: semantic,
    })
  }
  return refs
}

function parseUncertainty(value: unknown): DecisionUncertainty {
  const record = asRecord(value) ?? {}
  const source = asEnum(record.source, UNCERTAINTY_SOURCES, 'unknown')
  const level = asEnum(record.level, UNCERTAINTY_LEVELS, 'medium')
  const remediable = parseBoolean(record.remediable, true)
  const action = asEnum(record.action, UNCERTAINTY_ACTIONS, 'escalate')
  const noteRaw = asTrimmedString(record.note)
  return {
    source,
    level,
    remediable,
    action,
    ...(noteRaw.length > 0 ? { note: clipText(noteRaw, KEY_DECISION_NOTE_MAX) } : {}),
  }
}

function parseImpact(value: unknown): DecisionImpact {
  const record = asRecord(value) ?? {}
  const reversibility = asEnum(record.reversibility, IMPACT_REVERSIBILITY, 'hard')
  const blastRadius = asEnum(record.blastRadius, IMPACT_BLAST_RADIUS, 'medium')
  const touchesRaw = Array.isArray(record.touches) ? record.touches : []
  const touches: string[] = []
  for (const item of touchesRaw) {
    const touch = asTrimmedString(item)
    if (touch.length === 0 || touches.includes(touch)) continue
    touches.push(clipText(touch, 160))
    if (touches.length >= KEY_DECISION_TOUCHES_MAX) break
  }
  return { reversibility, blastRadius, touches }
}

function parseVerification(value: unknown): DecisionVerification {
  const record = asRecord(value) ?? {}
  const question = clipText(asTrimmedString(record.question), KEY_DECISION_CLAIM_MAX)
  const methodRaw = asTrimmedString(record.method)
  const status = asEnum(record.status, VERIFICATION_STATUSES, 'pending')
  const checkedBy = isEnum(record.checkedBy, VERIFICATION_CHECKERS)
    ? record.checkedBy
    : undefined
  const checkedAtRaw = asTrimmedString(record.checkedAt)
  return {
    question,
    ...(methodRaw.length > 0 ? { method: clipText(methodRaw, KEY_DECISION_NOTE_MAX) } : {}),
    status,
    ...(checkedBy !== undefined ? { checkedBy } : {}),
    ...(checkedAtRaw.length > 0 ? { checkedAt: checkedAtRaw } : {}),
  }
}

function parseProvenance(value: unknown): DecisionProvenance {
  const record = asRecord(value) ?? {}
  const assertedBy = asEnum(record.assertedBy, PROVENANCE_ASSERTED_BY, 'model')
  const generatorRaw = asTrimmedString(record.generator)
  const generator = generatorRaw.length > 0 ? clipText(generatorRaw, 120) : 'decision-ledger-v1'
  const modelIdRaw = asTrimmedString(record.modelId)
  const promptVersionRaw = asTrimmedString(record.promptVersion)
  return {
    assertedBy,
    generator,
    modelId: modelIdRaw.length > 0 ? clipText(modelIdRaw, 120) : null,
    ...(promptVersionRaw.length > 0 ? { promptVersion: clipText(promptVersionRaw, 80) } : {}),
  }
}

function parseCrossRoleConfirmations(value: unknown): CrossRoleConfirmation[] | undefined {
  if (!Array.isArray(value)) return undefined
  const result: CrossRoleConfirmation[] = []
  for (const item of value) {
    const record = asRecord(item)
    if (record === null) continue
    const role = asTrimmedString(record.role)
    const runId = asTrimmedString(record.runId)
    const verdict = asEnum(
      record.verdict,
      CROSS_ROLE_CONFIRMATION_VERDICTS,
      'confirmed',
    )
    if (role.length === 0 || runId.length === 0) continue
    const noteRaw = asTrimmedString(record.note)
    result.push({
      role: clipText(role, 80),
      runId: clipText(runId, 120),
      verdict,
      ...(noteRaw.length > 0 ? { note: clipText(noteRaw, KEY_DECISION_NOTE_MAX) } : {}),
    })
    if (result.length >= 10) break
  }
  return result.length > 0 ? result : undefined
}

/**
 * 解析并归一化模型 / API 输入的 KDEC 草稿（纯结构校验，不解析锚点、不计算 surfaced）。
 * 允许部分字段缺失（用保守默认值）；title / claim 为空时返回 draft=null 并记录错误。
 */
export function parseKeyDecisionDraft(raw: unknown): ParseDecisionDraftResult {
  const errors: string[] = []
  const record = asRecord(raw)
  if (record === null) {
    return { draft: null, errors: ['决策证据必须是对象'] }
  }
  const title = clipText(asTrimmedString(record.title), KEY_DECISION_TITLE_MAX)
  const claim = clipText(asTrimmedString(record.claim), KEY_DECISION_CLAIM_MAX)
  if (title.length === 0) errors.push('title 不能为空')
  if (claim.length === 0) errors.push('claim 不能为空')
  if (errors.length > 0) return { draft: null, errors }

  const kind = asEnum(record.kind, KEY_DECISION_KINDS, 'assumption')
  const alternatives = parseAlternatives(record.alternatives)
  if (alternatives.length > KEY_DECISION_ALTERNATIVES_MAX) {
    errors.push('alternatives 超出上限，已截断')
  }
  const evidence = parseRawEvidenceRefs(record.evidence)
  const uncertainty = parseUncertainty(record.uncertainty)
  const impact = parseImpact(record.impact)
  const verification = parseVerification(record.verification)
  const provenance = parseProvenance(record.provenance)
  const humanVerdict = asEnum(record.humanVerdict, HUMAN_VERDICTS, 'pending')
  const humanNoteRaw = asTrimmedString(record.humanNote)
  const crossRoleConfirmations = parseCrossRoleConfirmations(record.crossRoleConfirmations)
  return {
    draft: {
      kind,
      title,
      claim,
      alternatives,
      evidence,
      uncertainty,
      impact,
      verification,
      provenance,
      humanVerdict,
      ...(humanNoteRaw.length > 0 ? { humanNote: clipText(humanNoteRaw, 2000) } : {}),
      ...(crossRoleConfirmations !== undefined ? { crossRoleConfirmations } : {}),
    },
    errors,
  }
}

/** 解析证据引用：只接受 anchors 中存在的引用；strength / verifiedBy 由锚点决定。 */
export function resolveEvidenceRefs(
  rawRefs: readonly RawEvidenceRef[],
  anchors: readonly RunAnchor[],
): { evidence: EvidenceRef[]; droppedRefs: string[] } {
  const byRef = new Map<string, RunAnchor>()
  for (const anchor of anchors) {
    if (anchor.exists === false) continue
    if (anchor.ref.trim().length === 0) continue
    byRef.set(anchor.ref, anchor)
  }
  const evidence: EvidenceRef[] = []
  const droppedRefs: string[] = []
  const seen = new Set<string>()
  for (const raw of rawRefs) {
    if (seen.has(raw.ref)) continue
    // 允许 file:path#L1-L20 这类带行号 / 片段的引用匹配基础锚点 file:path。
    const anchor =
      byRef.get(raw.ref) ??
      (raw.ref.startsWith('file:') && raw.ref.includes('#')
        ? byRef.get(raw.ref.split('#')[0] ?? '')
        : undefined)
    if (anchor === undefined) {
      droppedRefs.push(raw.ref)
      continue
    }
    seen.add(anchor.ref)
    evidence.push({
      kind: anchor.kind,
      ref: anchor.ref,
      label: raw.label || anchor.label,
      excerpt: raw.excerpt,
      semanticLinkConfirmedBy: raw.semanticLinkConfirmedBy,
      strength: anchor.strength,
      verifiedBy: anchor.verifiedBy,
      ...(anchor.contentHash != null && anchor.contentHash.length > 0
        ? { contentHash: anchor.contentHash }
        : {}),
      ...(anchor.observedAt != null && anchor.observedAt.length > 0
        ? { observedAt: anchor.observedAt }
        : {}),
    })
    if (evidence.length >= KEY_DECISION_EVIDENCE_MAX) break
  }
  return { evidence, droppedRefs }
}

/** 事实 / 验证类声明：必须有支持性锚点（工具已核验 / Human 已确认）。 */
export function isFactualDecisionKind(kind: DecisionKind): boolean {
  return kind === 'verification' || kind === 'blocker'
}

export function hasSupportingVerifiedAnchor(evidence: readonly EvidenceRef[]): boolean {
  return evidence.some(
    (item) =>
      item.strength === 'support' &&
      (item.verifiedBy === 'tool_verified' || item.verifiedBy === 'human_confirmed'),
  )
}

export function hasConfirmedSemanticLink(evidence: readonly EvidenceRef[]): boolean {
  return evidence.some(
    (item) =>
      item.semanticLinkConfirmedBy !== undefined && item.semanticLinkConfirmedBy !== 'unconfirmed',
  )
}

/**
 * 解析锚点、执行决策 / surfaced 门槛并产出最终草稿。
 *
 * 规则（Research v2 §4.3）：
 * 1. decision 缺 alternatives → 降级 assumption 且不默认 surfaced；
 * 2. 无有效锚点 → surfaced=false；
 * 3. verification / blocker 必须至少 1 条 support + tool_verified（或 human_confirmed），
 *    否则 surfaced=false 且 verification.status 置 pending（除非原本 failed）；
 * 4. 其他权衡型决策：语义关联已确认（validator / reviewer / human）→ surfaced；
 *    未确认时若 impact.blastRadius 或 uncertainty.level 为中 / 高（或 action=escalate）→
 *    surfaced 且 surfacedReason=tradeoff_decision、强制 action=escalate；
 *    否则折叠。
 */
export function applyAnchorsAndSurfacing(
  parsed: ParsedKeyDecisionDraft,
  anchors: readonly RunAnchor[],
): { decision: KeyDecisionDraft; issues: string[]; downgraded: boolean } {
  const issues: string[] = []
  const { evidence, droppedRefs } = resolveEvidenceRefs(parsed.evidence, anchors)
  for (const ref of droppedRefs) issues.push(`unresolved_evidence_ref:${ref}`)

  let kind = parsed.kind
  let downgraded = false
  if (kind === 'decision' && parsed.alternatives.length === 0) {
    kind = 'assumption'
    downgraded = true
    issues.push('decision_missing_alternatives_downgraded')
  }

  const base: KeyDecisionDraft = {
    ...parsed,
    kind,
    evidence,
    surfaced: false,
  }
  if (downgraded) {
    return { decision: { ...base, surfaced: false }, issues, downgraded }
  }
  if (evidence.length === 0) {
    issues.push('no_resolved_evidence')
    if (isFactualDecisionKind(kind) && base.verification.status !== 'failed') {
      return {
        decision: {
          ...base,
          verification: { ...base.verification, status: 'pending' },
          surfaced: false,
        },
        issues,
        downgraded,
      }
    }
    return { decision: { ...base, surfaced: false }, issues, downgraded }
  }

  if (isFactualDecisionKind(kind)) {
    if (!hasSupportingVerifiedAnchor(evidence)) {
      issues.push('factual_claim_requires_support_anchor')
      const status =
        base.verification.status === 'failed' ? 'failed' : 'pending'
      return {
        decision: {
          ...base,
          verification: { ...base.verification, status },
          surfaced: false,
        },
        issues,
        downgraded,
      }
    }
    return {
      decision: {
        ...base,
        surfaced: true,
        surfacedReason: 'risk_signal',
      },
      issues,
      downgraded,
    }
  }

  if (hasConfirmedSemanticLink(evidence)) {
    const provisional: KeyDecisionDraft = { ...base, surfaced: true }
    const score = computeKeyDecisionRiskScore(provisional)
    return {
      decision: {
        ...provisional,
        surfacedReason: score >= 60 ? 'risk_signal' : 'necessity_check',
      },
      issues,
      downgraded,
    }
  }

  // 权衡型决策且语义关联尚未确认：仅中 / 高影响（或显式 escalate）时仍 surfaced。
  const highRelevance =
    base.impact.blastRadius === 'medium' ||
    base.impact.blastRadius === 'high' ||
    base.uncertainty.level === 'medium' ||
    base.uncertainty.level === 'high' ||
    base.uncertainty.action === 'escalate'
  if (highRelevance) {
    issues.push('semantic_link_unconfirmed_flagged')
    return {
      decision: {
        ...base,
        surfaced: true,
        surfacedReason: 'tradeoff_decision',
        uncertainty: { ...base.uncertainty, action: 'escalate' },
      },
      issues,
      downgraded,
    }
  }
  issues.push('semantic_link_unconfirmed_low_risk_folded')
  return {
    decision: { ...base, surfaced: false, surfacedReason: 'low_risk_folded' },
    issues,
    downgraded,
  }
}

/** 便利入口：解析 raw 草稿 + 锚点解析 + surfaced 门槛。 */
export function evaluateKeyDecision(
  raw: unknown,
  anchors: readonly RunAnchor[],
): EvaluateDecisionResult {
  const parsed = parseKeyDecisionDraft(raw)
  if (parsed.draft === null) {
    return { decision: null, issues: parsed.errors, downgraded: false }
  }
  const evaluated = applyAnchorsAndSurfacing(parsed.draft, anchors)
  return {
    decision: evaluated.decision,
    issues: [...parsed.errors, ...evaluated.issues],
    downgraded: evaluated.downgraded,
  }
}

/** 过程级风险信号（来自 run 状态 / 工具 / 审批 / 角色冲突；全部可选）。 */
export interface ProcessRiskSignals {
  toolError?: boolean
  approvalDenied?: boolean
  retry?: boolean
  budgetAlert?: boolean
  crossRoleConflict?: boolean
  humanFlag?: boolean
}

/** 确定性地计算 0–100 的风险分（先规则后校准；不依赖模型自报 confidence）。 */
export function computeKeyDecisionRiskScore(
  decision: KeyDecisionDraft,
  signals: ProcessRiskSignals = {},
): number {
  let score = 0
  score += { low: 8, medium: 22, high: 38 }[decision.uncertainty.level]
  score += {
    evidence_missing: 12,
    ambiguity: 8,
    capability_limit: 10,
    conflicting_evidence: 18,
    policy_constraint: 15,
    unknown: 6,
  }[decision.uncertainty.source]
  if (
    !decision.uncertainty.remediable &&
    (decision.uncertainty.action === 'escalate' || decision.uncertainty.action === 'abstain')
  ) {
    score += 12
  }
  score += { pending: 8, passed: 0, failed: 25, not_applicable: 0 }[decision.verification.status]
  if (decision.impact.reversibility === 'irreversible') score += 18
  else if (decision.impact.reversibility === 'hard') score += 8
  if (decision.impact.blastRadius === 'high') score += 16
  else if (decision.impact.blastRadius === 'medium') score += 8
  score += { decision: 3, assumption: 2, uncertainty: 6, verification: 2, blocker: 10, constraint: 4 }[
    decision.kind
  ]
  if (decision.evidence.length === 0) score += 20
  if (!hasSupportingVerifiedAnchor(decision.evidence)) score += 5
  if (!hasConfirmedSemanticLink(decision.evidence) && !isFactualDecisionKind(decision.kind)) {
    score += 8
  }
  if (signals.toolError) score += 6
  if (signals.approvalDenied) score += 12
  if (signals.retry) score += 4
  if (signals.budgetAlert) score += 8
  if (signals.crossRoleConflict) score += 15
  if (signals.humanFlag) score += 25
  return Math.max(0, Math.min(100, Math.round(score)))
}

export type RiskLevel = 'low' | 'medium' | 'high'

export function riskLevelFromScore(score: number): RiskLevel {
  if (score >= 60) return 'high'
  if (score >= 30) return 'medium'
  return 'low'
}

export interface RankedKeyDecision {
  decision: KeyDecisionEvidence
  riskScore: number
  riskLevel: RiskLevel
}

/**
 * 按风险分（高→低）排序，供 Review Packet / RunsPanel 展示。
 * surfaced 优先；同分保留 createdAt 升序以保持稳定。
 */
export function rankKeyDecisionsForReview(
  decisions: readonly KeyDecisionEvidence[],
  signalsByRunId: Record<string, ProcessRiskSignals> = {},
): RankedKeyDecision[] {
  return [...decisions]
    .map((decision) => {
      const riskScore = computeKeyDecisionRiskScore(
        decision,
        signalsByRunId[decision.runId] ?? {},
      )
      return { decision, riskScore, riskLevel: riskLevelFromScore(riskScore) }
    })
    .sort((a, b) => {
      if (a.decision.surfaced !== b.decision.surfaced) return a.decision.surfaced ? -1 : 1
      if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore
      return a.decision.createdAt.localeCompare(b.decision.createdAt)
    })
}

export interface CrossRoleConflict {
  kind: 'failed_verification' | 'cross_role_conflict' | 'unconfirmed_tradeoff'
  decisionId: string
  relatedDecisionIds: string[]
  roles: string[]
  summary: string
}

/**
 * Phase 2a 只读冲突检测：
 * - reviewer / test 的 verification.status=failed；
 * - 下游角色显式 `crossRoleConfirmations` 中的 conflicted；
 * - 未确认语义关联且已 surfaced 的权衡型决策（明确标为待 Human 裁定）。
 */
export function detectCrossRoleConflicts(
  decisions: readonly KeyDecisionEvidence[],
): CrossRoleConflict[] {
  const conflicts: CrossRoleConflict[] = []
  const seen = new Set<string>()
  const push = (conflict: CrossRoleConflict): void => {
    const key = `${conflict.kind}:${conflict.decisionId}:${conflict.roles.join(',')}`
    if (seen.has(key)) return
    seen.add(key)
    conflicts.push(conflict)
  }
  for (const decision of decisions) {
    if (decision.verification.status === 'failed') {
      push({
        kind: 'failed_verification',
        decisionId: decision.id,
        relatedDecisionIds: [],
        roles: [decision.role],
        summary: `验证未通过：${decision.title}`,
      })
    }
    for (const confirmation of decision.crossRoleConfirmations ?? []) {
      if (confirmation.verdict !== 'conflicted') continue
      push({
        kind: 'cross_role_conflict',
        decisionId: decision.id,
        relatedDecisionIds: [],
        roles: [decision.role, confirmation.role],
        summary: `角色 ${confirmation.role} 与 ${decision.role} 存在冲突：${decision.title}`,
      })
    }
    if (
      decision.surfaced &&
      decision.surfacedReason === 'tradeoff_decision' &&
      decision.kind !== 'verification' &&
      decision.kind !== 'blocker' &&
      !hasConfirmedSemanticLink(decision.evidence)
    ) {
      push({
        kind: 'unconfirmed_tradeoff',
        decisionId: decision.id,
        relatedDecisionIds: [],
        roles: [decision.role],
        summary: `语义关联待确认：${decision.title}`,
      })
    }
  }
  return conflicts
}

/** 校验 / 归一化持久化记录（读盘兼容脏数据）。 */
export function normalizeStoredKeyDecisionEvidence(raw: unknown): KeyDecisionEvidence | null {
  const record = asRecord(raw)
  if (record === null) return null
  const id = asTrimmedString(record.id)
  const workspaceId = asTrimmedString(record.workspaceId)
  const taskId = asTrimmedString(record.taskId)
  const runId = asTrimmedString(record.runId)
  const role = asTrimmedString(record.role)
  const actorName = asTrimmedString(record.actorName) || role
  const createdAt = asTrimmedString(record.createdAt)
  const updatedAt = asTrimmedString(record.updatedAt) || createdAt
  if (
    id.length === 0 ||
    workspaceId.length === 0 ||
    taskId.length === 0 ||
    runId.length === 0 ||
    role.length === 0 ||
    createdAt.length === 0
  ) {
    return null
  }
  const parsed = parseKeyDecisionDraft(record)
  if (parsed.draft === null) return null
  const evidence: EvidenceRef[] = []
  if (Array.isArray(record.evidence)) {
    for (const item of record.evidence) {
      const refRecord = asRecord(item)
      if (refRecord === null) continue
      const rawRef = asTrimmedString(refRecord.ref)
      if (rawRef.length === 0) continue
      const kind = asEnum(refRecord.kind, EVIDENCE_REF_KINDS, 'event')
      const label = asTrimmedString(refRecord.label) || rawRef
      const excerptRaw = asTrimmedString(refRecord.excerpt)
      const semantic = asEnum(
        refRecord.semanticLinkConfirmedBy,
        SEMANTIC_LINK_CONFIRMATIONS,
        'unconfirmed',
      )
      const strength = asEnum(refRecord.strength, EVIDENCE_STRENGTHS, 'existence')
      const verifiedBy = asEnum(refRecord.verifiedBy, VERIFICATION_LEVELS, 'model_asserted')
      const contentHash = asTrimmedString(refRecord.contentHash)
      const observedAt = asTrimmedString(refRecord.observedAt)
      evidence.push({
        kind,
        ref: rawRef,
        label: clipText(label, 160),
        excerpt: excerptRaw.length > 0 ? clipText(excerptRaw, KEY_DECISION_EXCERPT_MAX) : null,
        semanticLinkConfirmedBy: semantic,
        strength,
        verifiedBy,
        ...(contentHash.length > 0 ? { contentHash } : {}),
        ...(observedAt.length > 0 ? { observedAt } : {}),
      })
      if (evidence.length >= KEY_DECISION_EVIDENCE_MAX) break
    }
  }
  const surfaced = parseBoolean(record.surfaced, false)
  const surfacedReason = isEnum(record.surfacedReason, SURFACED_REASONS)
    ? record.surfacedReason
    : undefined
  const modelIdRaw = asTrimmedString(record.modelId)
  const seqStart =
    typeof record.seqStart === 'number' && Number.isFinite(record.seqStart)
      ? Math.max(1, Math.trunc(record.seqStart))
      : undefined
  const seqEnd =
    typeof record.seqEnd === 'number' && Number.isFinite(record.seqEnd)
      ? Math.max(1, Math.trunc(record.seqEnd))
      : undefined
  const version =
    typeof record.version === 'number' && Number.isFinite(record.version)
      ? Math.max(1, Math.trunc(record.version))
      : 1
  return {
    ...parsed.draft,
    evidence,
    id,
    workspaceId,
    taskId,
    runId,
    role,
    actorName,
    modelId: modelIdRaw.length > 0 ? clipText(modelIdRaw, 120) : null,
    ...(seqStart !== undefined ? { seqStart } : {}),
    ...(seqEnd !== undefined ? { seqEnd } : {}),
    surfaced,
    ...(surfacedReason !== undefined ? { surfacedReason } : {}),
    version,
    createdAt,
    updatedAt,
  }
}

/** 外部 MCP 来源的 provenance.generator 必须带 `mcp:<agentName>` 前缀。 */
export function isValidExternalGenerator(generator: string): boolean {
  return /^mcp:.+$/.test(generator.trim())
}
