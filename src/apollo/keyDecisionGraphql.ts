/**
 * KDEC（关键决策证据卡）GraphQL 文档：任务 / 运行查询与 Human 裁定更新。
 */
import { gql } from '@apollo/client'

export const KEY_DECISION_FIELDS = gql`
  fragment KeyDecisionEvidenceFields on KeyDecisionEvidence {
    id
    workspaceId
    taskId
    runId
    role
    actorName
    modelId
    seqStart
    seqEnd
    kind
    title
    claim
    alternatives {
      option
      rejectedReason
    }
    evidence {
      kind
      ref
      label
      excerpt
      contentHash
      semanticLinkConfirmedBy
      strength
      verifiedBy
      observedAt
    }
    uncertainty {
      source
      level
      remediable
      action
      note
    }
    impact {
      reversibility
      blastRadius
      touches
    }
    verification {
      question
      method
      status
      checkedBy
      checkedAt
    }
    provenance {
      assertedBy
      generator
      modelId
      promptVersion
    }
    crossRoleConfirmations {
      role
      runId
      verdict
      note
    }
    surfaced
    surfacedReason
    humanVerdict
    humanNote
    version
    createdAt
    updatedAt
  }
`

export const TASK_DECISION_EVIDENCE_QUERY = gql`
  ${KEY_DECISION_FIELDS}
  query TaskDecisionEvidence($taskId: ID!) {
    taskDecisionEvidence(taskId: $taskId) {
      ...KeyDecisionEvidenceFields
    }
  }
`

export const RUN_DECISION_EVIDENCE_QUERY = gql`
  ${KEY_DECISION_FIELDS}
  query RunDecisionEvidence($runId: ID!) {
    runDecisionEvidence(runId: $runId) {
      ...KeyDecisionEvidenceFields
    }
  }
`

export const UPDATE_DECISION_EVIDENCE_MUTATION = gql`
  ${KEY_DECISION_FIELDS}
  mutation UpdateDecisionEvidence($input: UpdateDecisionEvidenceInput!) {
    updateDecisionEvidence(input: $input) {
      ...KeyDecisionEvidenceFields
    }
  }
`
