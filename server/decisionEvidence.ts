/**
 * 关键决策证据卡（KDEC）服务端存储：`<workspace dataDir>/decision-evidence.json`
 *
 * - 独立于 `agent-runs.json`（不随 run 90 天裁剪），随任务生命周期保留；
 * - 所有写入经 storage.enqueue 串行化并原子写；
 * - 创建时自动收集 run 锚点并执行领域校验（双类锚点、decision 必填 alternatives、
 *   surfaced 门槛）；模型 / 客户端不能自封 strength / verifiedBy；
 * - 读取按任务可见性由 resolver 控制（本层只按 taskId / runId 查询）。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  applyAnchorsAndSurfacing,
  isFactualDecisionKind,
  isValidExternalGenerator,
  KEY_DECISION_PER_RUN_MAX,
  parseKeyDecisionDraft,
  normalizeStoredKeyDecisionEvidence,
  SEMANTIC_LINK_CONFIRMATIONS,
  UNCERTAINTY_ACTIONS,
  UNCERTAINTY_LEVELS,
  UNCERTAINTY_SOURCES,
  VERIFICATION_CHECKERS,
  VERIFICATION_STATUSES,
  HUMAN_VERDICTS,
  SURFACED_REASONS,
  type DecisionProvenance,
  type HumanVerdict,
  type KeyDecisionEvidence,
  type RunAnchor,
  type SemanticLinkConfirmation,
  type SurfacedReason,
  type UncertaintyAction,
  type UncertaintyLevel,
  type UncertaintySource,
  type VerificationChecker,
  type VerificationStatus,
} from '../src/domain/keyDecision'
import { getAgentRunRecord } from './agent/runs'
import { collectRunAnchors } from './decisionAnchors'
import { enqueue, getDataDir, readJsonOrNull, workspaceInfo, writeTextAtomic } from './storage'

const DECISION_EVIDENCE_FILE = 'decision-evidence.json'

interface DecisionEvidenceIndex {
  version: 1
  decisions: KeyDecisionEvidence[]
}

function indexPath(): string {
  return join(getDataDir(), DECISION_EVIDENCE_FILE)
}

async function readIndex(): Promise<DecisionEvidenceIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as unknown
  const list = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { decisions?: unknown }).decisions)
      ? ((parsed as { decisions: unknown[] }).decisions)
      : []
  return {
    version: 1,
    decisions: list
      .map(normalizeStoredKeyDecisionEvidence)
      .filter((item): item is KeyDecisionEvidence => item !== null),
  }
}

async function writeIndex(index: DecisionEvidenceIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 列出任务的全部 KDEC（按创建时间升序；UI / 调用方自行按风险排序）。 */
export async function listDecisionEvidenceForTask(taskId: string): Promise<KeyDecisionEvidence[]> {
  const id = taskId.trim()
  if (id.length === 0) return []
  const index = await readIndex()
  return index.decisions
    .filter((item) => item.taskId === id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** 列出某次运行的全部 KDEC（按创建时间升序）。 */
export async function listDecisionEvidenceForRun(runId: string): Promise<KeyDecisionEvidence[]> {
  const id = runId.trim()
  if (id.length === 0) return []
  const index = await readIndex()
  return index.decisions
    .filter((item) => item.runId === id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function getDecisionEvidence(id: string): Promise<KeyDecisionEvidence | null> {
  const trimmed = id.trim()
  if (trimmed.length === 0) return null
  const index = await readIndex()
  return index.decisions.find((item) => item.id === trimmed) ?? null
}

export interface CreateDecisionEvidenceInput {
  taskId: string
  runId: string
  role?: string | null
  actorName?: string | null
  modelId?: string | null
  seqStart?: number | null
  seqEnd?: number | null
  kind?: unknown
  title?: unknown
  claim?: unknown
  alternatives?: unknown
  evidence?: unknown
  uncertainty?: unknown
  impact?: unknown
  verification?: unknown
  provenance?: unknown
  humanVerdict?: unknown
  humanNote?: unknown
  crossRoleConfirmations?: unknown
}

export interface CreateDecisionEvidenceOptions {
  /** 覆盖 provenance（例如 MCP 外部 Agent 强制 `mcp:<agentName>`）。 */
  provenanceDefaults?: Partial<DecisionProvenance>
  /** 若为 true，最终 generator 必须满足 `mcp:<agentName>`。 */
  requireMcpGenerator?: boolean
  /** 测试 / 特殊调用可显式注入锚点；默认从 run 记录与事件收集。 */
  anchors?: readonly RunAnchor[]
}

function validSeq(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : undefined
}

/**
 * 新建 KDEC：解析草稿 → 收集 run 锚点 → 双类锚点 / surfaced 门槛校验 → 写入。
 * 超过每 run 上限（默认 7）或 run 不属于任务时拒绝。
 */
export async function createDecisionEvidence(
  input: CreateDecisionEvidenceInput,
  options: CreateDecisionEvidenceOptions = {},
): Promise<KeyDecisionEvidence> {
  const taskId = input.taskId.trim()
  const runId = input.runId.trim()
  if (taskId.length === 0) throw new Error('缺少任务 id')
  if (runId.length === 0) throw new Error('缺少运行 id')
  const record = await getAgentRunRecord(runId)
  if (record === null) throw new Error('运行记录不存在')
  if (record.taskId.startsWith('project:')) throw new Error('项目对话运行不生成关键决策证据')
  if (record.taskId !== taskId) throw new Error('运行记录不属于该任务')

  const parsed = parseKeyDecisionDraft({
    kind: input.kind,
    title: input.title,
    claim: input.claim,
    alternatives: input.alternatives,
    evidence: input.evidence,
    uncertainty: input.uncertainty,
    impact: input.impact,
    verification: input.verification,
    provenance: input.provenance,
    humanVerdict: input.humanVerdict,
    humanNote: input.humanNote,
    crossRoleConfirmations: input.crossRoleConfirmations,
  })
  if (parsed.draft === null) {
    throw new Error(`关键决策证据不合法：${parsed.errors.join('；')}`)
  }
  const provenance: DecisionProvenance = {
    ...parsed.draft.provenance,
    ...(options.provenanceDefaults ?? {}),
  }
  if (options.requireMcpGenerator && !isValidExternalGenerator(provenance.generator)) {
    throw new Error('外部 MCP Agent 写入的 provenance.generator 必须为 mcp:<agentName>')
  }
  const anchors = options.anchors ?? (await collectRunAnchors(runId))
  const evaluated = applyAnchorsAndSurfacing({ ...parsed.draft, provenance }, anchors)
  const decisionDraft = evaluated.decision
  const { workspaceId } = await workspaceInfo()
  const now = new Date().toISOString()
  const seqStart = validSeq(input.seqStart)
  const seqEnd = validSeq(input.seqEnd)
  const role = (input.role ?? record.role).trim() || record.role
  const actorName = (input.actorName ?? record.actorName).trim() || record.actorName
  const modelId =
    input.modelId !== undefined && input.modelId !== null
      ? input.modelId.trim() || null
      : record.model

  return enqueue(async () => {
    const index = await readIndex()
    const runCount = index.decisions.filter((item) => item.runId === runId).length
    if (runCount >= KEY_DECISION_PER_RUN_MAX) {
      throw new Error(`每次运行最多 ${KEY_DECISION_PER_RUN_MAX} 条关键决策证据`)
    }
    const decision: KeyDecisionEvidence = {
      ...decisionDraft,
      id: randomUUID(),
      workspaceId,
      taskId,
      runId,
      role,
      actorName,
      modelId,
      ...(seqStart !== undefined ? { seqStart } : {}),
      ...(seqEnd !== undefined ? { seqEnd } : {}),
      version: 1,
      createdAt: now,
      updatedAt: now,
    }
    index.decisions.push(decision)
    await writeIndex(index)
    return decision
  })
}

export interface UpdateDecisionVerificationInput {
  question?: string | null
  method?: string | null
  status?: VerificationStatus | null
  checkedBy?: VerificationChecker | null
  checkedAt?: string | null
}

export interface UpdateDecisionEvidenceInput {
  id: string
  expectedVersion?: number | null
  humanVerdict?: HumanVerdict | null
  humanNote?: string | null
  surfaced?: boolean | null
  surfacedReason?: SurfacedReason | null
  verification?: UpdateDecisionVerificationInput | null
  uncertainty?: {
    source?: UncertaintySource | null
    level?: UncertaintyLevel | null
    remediable?: boolean | null
    action?: UncertaintyAction | null
    note?: string | null
  } | null
  /** 语义关联确认状态（Human / reviewer 确认时更新）。 */
  semanticLinkConfirmedBy?: SemanticLinkConfirmation | null
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
}

/**
 * 更新 KDEC（Human 裁定 / 验收字段 / verification / surfaced / 语义关联确认）。
 * 采用乐观锁 expectedVersion；不修改 id / taskId / runId / evidence 的锚点事实。
 */
export async function updateDecisionEvidence(
  input: UpdateDecisionEvidenceInput,
): Promise<KeyDecisionEvidence> {
  const id = input.id.trim()
  if (id.length === 0) throw new Error('缺少关键决策证据 id')
  if (input.humanVerdict !== undefined && input.humanVerdict !== null) {
    if (!isOneOf(input.humanVerdict, HUMAN_VERDICTS)) throw new Error('humanVerdict 不合法')
  }
  if (input.surfacedReason !== undefined && input.surfacedReason !== null) {
    if (!isOneOf(input.surfacedReason, SURFACED_REASONS)) throw new Error('surfacedReason 不合法')
  }
  if (input.verification !== undefined && input.verification !== null) {
    if (
      input.verification.status !== undefined &&
      input.verification.status !== null &&
      !isOneOf(input.verification.status, VERIFICATION_STATUSES)
    ) {
      throw new Error('verification.status 不合法')
    }
    if (
      input.verification.checkedBy !== undefined &&
      input.verification.checkedBy !== null &&
      !isOneOf(input.verification.checkedBy, VERIFICATION_CHECKERS)
    ) {
      throw new Error('verification.checkedBy 不合法')
    }
  }
  if (input.uncertainty !== undefined && input.uncertainty !== null) {
    if (
      input.uncertainty.source !== undefined &&
      input.uncertainty.source !== null &&
      !isOneOf(input.uncertainty.source, UNCERTAINTY_SOURCES)
    ) {
      throw new Error('uncertainty.source 不合法')
    }
    if (
      input.uncertainty.level !== undefined &&
      input.uncertainty.level !== null &&
      !isOneOf(input.uncertainty.level, UNCERTAINTY_LEVELS)
    ) {
      throw new Error('uncertainty.level 不合法')
    }
    if (
      input.uncertainty.action !== undefined &&
      input.uncertainty.action !== null &&
      !isOneOf(input.uncertainty.action, UNCERTAINTY_ACTIONS)
    ) {
      throw new Error('uncertainty.action 不合法')
    }
  }
  if (
    input.semanticLinkConfirmedBy !== undefined &&
    input.semanticLinkConfirmedBy !== null &&
    !isOneOf(input.semanticLinkConfirmedBy, SEMANTIC_LINK_CONFIRMATIONS)
  ) {
    throw new Error('semanticLinkConfirmedBy 不合法')
  }

  return enqueue(async () => {
    const index = await readIndex()
    const position = index.decisions.findIndex((item) => item.id === id)
    if (position < 0) throw new Error('关键决策证据不存在或已被删除')
    const current = index.decisions[position]
    if (
      input.expectedVersion !== undefined &&
      input.expectedVersion !== null &&
      input.expectedVersion !== current.version
    ) {
      throw new Error('决策证据版本冲突：请重新读取后再更新')
    }
    const now = new Date().toISOString()
    const next: KeyDecisionEvidence = {
      ...current,
      version: current.version + 1,
      updatedAt: now,
    }
    if (input.humanVerdict !== undefined && input.humanVerdict !== null) {
      next.humanVerdict = input.humanVerdict
    }
    if (input.humanNote !== undefined) {
      if (typeof input.humanNote === 'string' && input.humanNote.trim().length > 0) {
        next.humanNote = input.humanNote.trim().slice(0, 2000)
      } else if (input.humanNote === null) {
        delete next.humanNote
      }
    }
    if (typeof input.surfaced === 'boolean') next.surfaced = input.surfaced
    if (input.surfacedReason !== undefined) {
      if (input.surfacedReason === null) delete next.surfacedReason
      else next.surfacedReason = input.surfacedReason
    }
    if (input.verification !== undefined && input.verification !== null) {
      const verification = { ...current.verification }
      if (input.verification.question !== undefined && input.verification.question !== null) {
        verification.question = input.verification.question.trim().slice(0, 400)
      }
      if (input.verification.method !== undefined) {
        if (input.verification.method === null || input.verification.method.trim().length === 0) {
          delete verification.method
        } else {
          verification.method = input.verification.method.trim().slice(0, 400)
        }
      }
      if (input.verification.status !== undefined && input.verification.status !== null) {
        verification.status = input.verification.status
      }
      if (input.verification.checkedBy !== undefined) {
        if (input.verification.checkedBy === null) delete verification.checkedBy
        else verification.checkedBy = input.verification.checkedBy
      }
      if (input.verification.checkedAt !== undefined) {
        if (input.verification.checkedAt === null || input.verification.checkedAt.trim().length === 0) {
          delete verification.checkedAt
        } else {
          verification.checkedAt = input.verification.checkedAt.trim().slice(0, 80)
        }
      }
      next.verification = verification
    }
    if (input.uncertainty !== undefined && input.uncertainty !== null) {
      const uncertainty = { ...current.uncertainty }
      if (input.uncertainty.source !== undefined && input.uncertainty.source !== null) {
        uncertainty.source = input.uncertainty.source
      }
      if (input.uncertainty.level !== undefined && input.uncertainty.level !== null) {
        uncertainty.level = input.uncertainty.level
      }
      if (typeof input.uncertainty.remediable === 'boolean') {
        uncertainty.remediable = input.uncertainty.remediable
      }
      if (input.uncertainty.action !== undefined && input.uncertainty.action !== null) {
        uncertainty.action = input.uncertainty.action
      }
      if (input.uncertainty.note !== undefined) {
        if (input.uncertainty.note === null || input.uncertainty.note.trim().length === 0) {
          delete uncertainty.note
        } else {
          uncertainty.note = input.uncertainty.note.trim().slice(0, 400)
        }
      }
      next.uncertainty = uncertainty
    }
    if (input.semanticLinkConfirmedBy !== undefined && input.semanticLinkConfirmedBy !== null) {
      const confirmation = input.semanticLinkConfirmedBy
      const unconfirmedIndex = current.evidence.findIndex(
        (ref) => ref.semanticLinkConfirmedBy === 'unconfirmed',
      )
      const targetIndex = unconfirmedIndex >= 0 ? unconfirmedIndex : 0
      if (current.evidence.length > 0) {
        next.evidence = current.evidence.map((ref, refIndex) =>
          refIndex === targetIndex ? { ...ref, semanticLinkConfirmedBy: confirmation } : ref,
        )
      }
    }
    // 若 Human 显式置 surfaced=true 且无 surfacedReason，补一个 human_flag。
    if (next.surfaced && next.surfacedReason === undefined) {
      next.surfacedReason = 'human_flag'
    }
    // 若 Human 把 surfacedReason 改成 human_flag 但 surfaced 未传，自动置 surfaced=true。
    if (input.surfaced === undefined && input.surfacedReason === 'human_flag') {
      next.surfaced = true
    }
    index.decisions[position] = next
    await writeIndex(index)
    return next
  })
}

/** 任务删除时级联清理其全部 KDEC。 */
export async function deleteDecisionEvidenceForTask(taskId: string): Promise<void> {
  const id = taskId.trim()
  if (id.length === 0) return
  await enqueue(async () => {
    const index = await readIndex()
    const next = index.decisions.filter((item) => item.taskId !== id)
    if (next.length === index.decisions.length) return
    index.decisions = next
    await writeIndex(index)
  })
}

/** 仅测试 / 校验用：判断某条事实类声明的证据强度是否满足 surfaced 要求。 */
export function decisionNeedsSupportAnchor(decision: KeyDecisionEvidence): boolean {
  return isFactualDecisionKind(decision.kind)
}
