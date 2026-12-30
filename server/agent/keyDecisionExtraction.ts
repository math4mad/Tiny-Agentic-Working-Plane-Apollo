/**
 * KDEC-2：Agent 运行结束后的关键决策证据后处理提取（默认方式，不阻断 run）。
 *
 * 流程：
 *   AgentRunRecord + 持久事件 → run 锚点（existence / support）
 *   + Memo / Review / Submission 摘要 → 结构化「决策账本」抽取提示词
 *   → 生成 JSON 数组 → 服务端解析 / 锚点校验 / surfaced 门槛 → decision-evidence.json
 *
 * 不保存原始 CoT；不要求模型输出思考过程。提取失败只返回 issues，不抛到 run 主流程。
 * 可通过 `WORKING_PLANE_KDEC_EXTRACTION=off` 关闭自动提取；测试环境默认不自动触发。
 */
import { Agent } from '@mastra/core/agent'
import {
  KEY_DECISION_PER_RUN_MAX,
  type KeyDecisionEvidence,
  type RunAnchor,
} from '../../src/domain/keyDecision'
import { listActivity, readMemoBody, readReviewBody } from '../activity'
import { collectRunAnchors } from '../decisionAnchors'
import {
  createDecisionEvidence,
  listDecisionEvidenceForRun,
  type CreateDecisionEvidenceInput,
} from '../decisionEvidence'
import { getTask } from '../tasks'
import { DEFAULT_AGENT_MODEL } from './config'
import { resolveModelRuntimeConfig } from './modelConfig'
import { getAgentRunRecord, type AgentRunRecord } from './runs'

export interface DecisionLedgerGeneratorInput {
  runId: string
  taskId: string
  taskTitle: string
  model: string
  prompt: string
}

export type DecisionLedgerGenerator = (input: DecisionLedgerGeneratorInput) => Promise<string>

export interface ExtractKeyDecisionsOptions {
  /** 测试 / 特殊调用可注入生成器（默认使用 Mastra 模型路由做一次最小生成）。 */
  generator?: DecisionLedgerGenerator
  /** 测试可注入锚点；默认 collectRunAnchors(runId)。 */
  anchors?: readonly RunAnchor[]
  /** 强制运行（跳过环境开关 / 测试环境限制）。 */
  force?: boolean
}

export type ExtractKeyDecisionsStatus = 'extracted' | 'skipped' | 'failed'

export interface ExtractKeyDecisionsResult {
  runId: string
  taskId: string | null
  status: ExtractKeyDecisionsStatus
  created: KeyDecisionEvidence[]
  issues: string[]
  reason?: string
}

/** 是否启用自动后处理提取（默认 post；off / 0 / false 关闭；测试环境默认不自动触发）。 */
export function shouldAutoExtractKeyDecisions(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const mode = (env.WORKING_PLANE_KDEC_EXTRACTION ?? 'post').trim().toLowerCase()
  if (mode === 'off' || mode === '0' || mode === 'false') return false
  if (env.NODE_ENV === 'test' || typeof env.VITEST === 'string') return false
  return mode === 'post' || mode === 'on' || mode === 'true' || mode === '1'
}

const LEDGER_INSTRUCTIONS = [
  '你是 Working Plane 的关键决策证据提取器。',
  '只输出严格的 JSON 数组，不要输出 Markdown 代码围栏、解释或任何数组外文字。',
  '不要输出完整思考过程；只输出会影响结论 / Human 验收判断的少量决策点。',
].join('\n')

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n…（已截断，原文 ${text.length} 字符）`
}

function anchorLines(anchors: readonly RunAnchor[]): string {
  // 优先列出工具 / 审批 / 文件 / 记录锚点；最多 120 条，避免提示词过长。
  const relevant = anchors.filter((anchor) => anchor.exists !== false)
  const clipped = relevant.length > 120 ? relevant.slice(relevant.length - 120) : relevant
  return clipped
    .map(
      (anchor) =>
        `- ${anchor.ref} | ${anchor.kind} | ${anchor.strength} | ${anchor.verifiedBy} | ${anchor.label}`,
    )
    .join('\n')
}

/** 构建「决策账本」提取提示词（不要求 CoT；证据引用必须来自 anchors）。 */
export function buildDecisionLedgerPrompt(input: {
  task: { id: string; title: string; notes: string }
  record: AgentRunRecord
  anchors: readonly RunAnchor[]
  memoBody: string | null
  reviewBody: string | null
  submissionNote: string | null
}): string {
  const { task, record, anchors, memoBody, reviewBody, submissionNote } = input
  const sections: string[] = []
  sections.push(
    '你是 Working Plane 的关键决策证据提取器。请阅读下面这次 Agent 运行的事实材料，输出一个 JSON 数组（0–7 项）。',
    '只输出 JSON 数组，不要代码围栏或数组外文字；不要输出完整思考过程（不要 CoT）。',
    '每条字段：kind(decision|assumption|uncertainty|verification|blocker|constraint)、title(≤120字)、claim(≤400字，说明决定 / 结论是什么)、alternatives([{option,rejectedReason}])、evidence([{kind,ref,label?,excerpt?}])、uncertainty{source,level,remediable,action,note?}、impact{reversibility,blastRadius,touches[]}、verification{question,method?,status}。',
    '规则：',
    '- decision 类必须至少有 1 条被否决的 alternatives（option + rejectedReason），否则请标为 assumption。',
    '- evidence.ref 只能原样引用下面 ANCHORS 中的 ref；不要编造文件 / 事件 / 引用。',
    '- 事实 / 验证类声明（如“测试通过”）必须引用 strength=support 的锚点；没有支持性锚点时请标为 uncertainty / assumption。',
    '- 拿不准语义关联时请如实填写 uncertainty（如 source=ambiguity / evidence_missing，level=medium/high，action=escalate）。',
    '- 只列真正影响结论或 Human 验收的决策点；没有关键决策时输出 []。',
    '- 不要输出 provenance / surfaced / humanVerdict（由服务端生成）。',
  )
  sections.push(
    '',
    '## 任务',
    `id: ${task.id}`,
    `标题: ${task.title}`,
    'notes（节选）:',
    truncate(task.notes, 4000),
    '',
    `## 本次运行`,
    `runId: ${record.runId}`,
    `role: ${record.role}`,
    `actor: ${record.actorName}`,
    `model: ${record.model}`,
    `status: ${record.lifecycleState}`,
    `changedFiles: ${record.changedFiles.length > 0 ? record.changedFiles.join(', ') : '（无）'}`,
    '',
    '## ANCHORS（只能引用这些 ref）',
    anchorLines(anchors),
  )
  if (memoBody !== null && memoBody.trim().length > 0) {
    sections.push('', '## Memo（本次运行产出）', truncate(memoBody, 6000))
  }
  if (reviewBody !== null && reviewBody.trim().length > 0) {
    sections.push('', '## Review（本次运行产出）', truncate(reviewBody, 4000))
  }
  if (submissionNote !== null && submissionNote.trim().length > 0) {
    sections.push('', '## Submission 摘要', truncate(submissionNote, 1200))
  }
  sections.push(
    '',
    '## 输出',
    'JSON 数组（最多 7 项）：',
    '[{"kind":"decision","title":"...","claim":"...","alternatives":[{"option":"...","rejectedReason":"..."}],"evidence":[{"kind":"file_change","ref":"file:...","label":"..."}],"uncertainty":{"source":"ambiguity","level":"medium","remediable":true,"action":"escalate"},"impact":{"reversibility":"hard","blastRadius":"medium","touches":["..."]},"verification":{"question":"...","method":"...","status":"pending"}}]',
  )
  return sections.join('\n')
}

/** 解析模型输出：容忍 ```json 围栏与前后少量说明，必须是数组或 { decisions: [] }。 */
export function parseDecisionLedgerOutput(raw: string): unknown[] {
  const trimmed = raw.trim()
  if (trimmed.length === 0) throw new Error('决策账本输出为空')
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim()
  const firstArray = withoutFence.indexOf('[')
  const lastArray = withoutFence.lastIndexOf(']')
  let candidate = withoutFence
  if (firstArray >= 0 && lastArray > firstArray) {
    candidate = withoutFence.slice(firstArray, lastArray + 1)
  } else if (withoutFence.startsWith('{')) {
    candidate = withoutFence
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(candidate)
  } catch (cause) {
    throw new Error(
      `决策账本不是合法 JSON：${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
  if (Array.isArray(parsed)) return parsed
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    Array.isArray((parsed as { decisions?: unknown }).decisions)
  ) {
    return (parsed as { decisions: unknown[] }).decisions
  }
  if (typeof parsed === 'object' && parsed !== null && 'title' in parsed) return [parsed]
  throw new Error('决策账本必须是 JSON 数组')
}

/** 默认生成器：一次最小 Mastra Agent 生成（不接工具、不写 Memo、不创建 run）。 */
export async function defaultDecisionLedgerGenerator(
  input: DecisionLedgerGeneratorInput,
): Promise<string> {
  const agent = new Agent({
    id: 'kdec-extractor',
    name: 'KDEC Extractor',
    instructions: LEDGER_INSTRUCTIONS,
    model: resolveModelRuntimeConfig(input.model),
  })
  const result = await agent.generate(input.prompt, { maxSteps: 1 })
  return typeof result.text === 'string' ? result.text : ''
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

async function loadRunArtifacts(record: AgentRunRecord): Promise<{
  memoBody: string | null
  reviewBody: string | null
  submissionNote: string | null
}> {
  const activity = await listActivity(record.taskId)
  const memoId =
    record.memoId ?? activity.memos.at(-1)?.id ?? null
  const reviewId =
    record.reviewId ?? activity.reviews.at(-1)?.id ?? null
  const submission =
    record.submissionId !== null
      ? activity.submissions.find((item) => item.id === record.submissionId) ?? null
      : activity.submissions.at(-1) ?? null
  const memoBody = memoId !== null ? (await readMemoBody(memoId).catch(() => null)) : null
  const reviewBody = reviewId !== null ? (await readReviewBody(reviewId).catch(() => null)) : null
  return { memoBody, reviewBody, submissionNote: submission?.note ?? null }
}

/**
 * 对一次已完成的运行做关键决策证据后处理提取并写入存储。
 * 任何失败都返回 status='failed' 与 issues（不抛出到 run 主流程）；重复调用幂等跳过。
 */
export async function extractKeyDecisionsForRun(
  runId: string,
  options: ExtractKeyDecisionsOptions = {},
): Promise<ExtractKeyDecisionsResult> {
  const id = runId.trim()
  const empty: ExtractKeyDecisionsResult = {
    runId: id,
    taskId: null,
    status: 'skipped',
    created: [],
    issues: [],
  }
  if (id.length === 0) return { ...empty, reason: 'missing_run_id' }
  if (!options.force && options.generator === undefined && !shouldAutoExtractKeyDecisions()) {
    return { ...empty, reason: 'disabled' }
  }
  const record = await getAgentRunRecord(id)
  if (record === null) return { ...empty, reason: 'run_not_found' }
  if (record.taskId.startsWith('project:')) {
    return { ...empty, reason: 'project_chat_run' }
  }
  if (record.lifecycleState !== 'completed') {
    return { ...empty, taskId: record.taskId, reason: 'run_not_completed' }
  }
  const existing = await listDecisionEvidenceForRun(id)
  if (existing.length > 0) {
    return {
      ...empty,
      taskId: record.taskId,
      reason: 'already_extracted',
      created: existing,
    }
  }
  const task = await getTask(record.taskId)
  if (task === null) return { ...empty, taskId: record.taskId, reason: 'task_not_found' }

  try {
    const anchors = options.anchors ?? (await collectRunAnchors(id))
    const artifacts = await loadRunArtifacts(record)
    const prompt = buildDecisionLedgerPrompt({
      task: { id: task.id, title: task.title, notes: task.notes },
      record,
      anchors,
      ...artifacts,
    })
    const model = record.model || DEFAULT_AGENT_MODEL
    const generator = options.generator ?? defaultDecisionLedgerGenerator
    const raw = await generator({
      runId: id,
      taskId: task.id,
      taskTitle: task.title,
      model,
      prompt,
    })
    let items = parseDecisionLedgerOutput(raw)
    const issues: string[] = []
    if (items.length > KEY_DECISION_PER_RUN_MAX) {
      issues.push(`ledger_truncated:${items.length}->${KEY_DECISION_PER_RUN_MAX}`)
      items = items.slice(0, KEY_DECISION_PER_RUN_MAX)
    }
    const created: KeyDecisionEvidence[] = []
    for (let index = 0; index < items.length; index += 1) {
      const rawItem = items[index]
      if (typeof rawItem !== 'object' || rawItem === null) {
        issues.push(`item_${index}:not_object`)
        continue
      }
      const item = asRecord(rawItem)
      const input: CreateDecisionEvidenceInput = {
        taskId: task.id,
        runId: id,
        role: record.role,
        actorName: record.actorName,
        modelId: record.model || null,
        kind: item.kind,
        title: item.title,
        claim: item.claim,
        alternatives: item.alternatives,
        evidence: item.evidence,
        uncertainty: item.uncertainty,
        impact: item.impact,
        verification: item.verification,
        provenance: {
          assertedBy: 'model',
          generator: 'decision-ledger-v1',
          modelId: record.model || null,
          promptVersion: 'kdec-v1',
        },
      }
      try {
        const decision = await createDecisionEvidence(input, {
          anchors,
          provenanceDefaults: {
            assertedBy: 'model',
            generator: 'decision-ledger-v1',
            modelId: record.model || null,
            promptVersion: 'kdec-v1',
          },
        })
        created.push(decision)
      } catch (cause) {
        issues.push(
          `item_${index}:${cause instanceof Error ? cause.message : String(cause)}`,
        )
      }
    }
    return {
      runId: id,
      taskId: task.id,
      status: created.length > 0 ? 'extracted' : 'failed',
      created,
      issues,
      ...(created.length === 0 ? { reason: 'no_valid_decisions' } : {}),
    }
  } catch (cause) {
    return {
      ...empty,
      taskId: record.taskId,
      status: 'failed',
      issues: [cause instanceof Error ? cause.message : String(cause)],
      reason: 'extraction_error',
    }
  }
}
