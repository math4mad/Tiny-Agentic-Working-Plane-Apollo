/**
 * KDEC（关键决策证据卡）客户端 API：任务 / 运行查询与 Human 裁定。
 */
import { apolloClient } from '@/apollo/client'
import {
  RUN_DECISION_EVIDENCE_QUERY,
  TASK_DECISION_EVIDENCE_QUERY,
  UPDATE_DECISION_EVIDENCE_MUTATION,
} from '@/apollo/keyDecisionGraphql'
import type {
  HumanVerdict,
  KeyDecisionEvidence,
  SemanticLinkConfirmation,
  SurfacedReason,
  UncertaintyAction,
  UncertaintyLevel,
  UncertaintySource,
  VerificationChecker,
  VerificationStatus,
} from '@/domain/keyDecision'

interface TaskDecisionEvidenceData {
  taskDecisionEvidence: KeyDecisionEvidence[]
}

interface RunDecisionEvidenceData {
  runDecisionEvidence: KeyDecisionEvidence[]
}

export interface UpdateDecisionEvidenceInput {
  id: string
  expectedVersion?: number | null
  humanVerdict?: HumanVerdict | null
  humanNote?: string | null
  surfaced?: boolean | null
  surfacedReason?: SurfacedReason | null
  semanticLinkConfirmedBy?: SemanticLinkConfirmation | null
  uncertainty?: {
    source?: UncertaintySource | null
    level?: UncertaintyLevel | null
    remediable?: boolean | null
    action?: UncertaintyAction | null
    note?: string | null
  } | null
  verification?: {
    question?: string | null
    method?: string | null
    status?: VerificationStatus | null
    checkedBy?: VerificationChecker | null
    checkedAt?: string | null
  } | null
}

interface UpdateDecisionEvidenceData {
  updateDecisionEvidence: KeyDecisionEvidence
}

/** 读取某个任务的全部关键决策证据（按创建时间升序；UI 可再按风险排序）。 */
export async function fetchTaskDecisionEvidence(
  taskId: string,
): Promise<KeyDecisionEvidence[]> {
  const result = await apolloClient.query<TaskDecisionEvidenceData, { taskId: string }>({
    query: TASK_DECISION_EVIDENCE_QUERY,
    variables: { taskId },
    fetchPolicy: 'network-only',
  })
  return result.data?.taskDecisionEvidence ?? []
}

/** 读取某次运行的关键决策证据。 */
export async function fetchRunDecisionEvidence(runId: string): Promise<KeyDecisionEvidence[]> {
  const result = await apolloClient.query<RunDecisionEvidenceData, { runId: string }>({
    query: RUN_DECISION_EVIDENCE_QUERY,
    variables: { runId },
    fetchPolicy: 'network-only',
  })
  return result.data?.runDecisionEvidence ?? []
}

/** 更新 KDEC 的 Human 裁定 / 核验 / 语义关联确认等字段。 */
export async function updateDecisionEvidence(
  input: UpdateDecisionEvidenceInput,
): Promise<KeyDecisionEvidence> {
  const result = await apolloClient.mutate<
    UpdateDecisionEvidenceData,
    { input: UpdateDecisionEvidenceInput }
  >({
    mutation: UPDATE_DECISION_EVIDENCE_MUTATION,
    variables: { input },
  })
  const updated = result.data?.updateDecisionEvidence
  if (!updated) throw new Error('更新关键决策证据失败：服务端未返回记录')
  return updated
}
