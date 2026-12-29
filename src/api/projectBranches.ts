/**
 * 项目分支合并与回滚 API（阶段 2）：MergeRequest / MergeRecord / RollbackRecord。
 */
import { gql } from '@apollo/client'
import { apolloClient } from '@/apollo/client'

export interface MergeTaskFieldDiff {
  field: string
  baseValue: unknown
  mainValue: unknown
  branchValue: unknown
}

export interface MergeTaskChange {
  taskId: string
  originTaskId: string | null
  title: string
  fields: MergeTaskFieldDiff[]
}

export interface MergeConflict {
  taskId: string
  originTaskId: string | null
  title: string
  field: string
  baseValue: unknown
  mainValue: unknown
  branchValue: unknown
  resolved: boolean
  resolution: string | null
  resolutionValue?: unknown
}

export interface MergeDiff {
  addedTasks: MergeTaskChange[]
  modifiedTasks: MergeTaskChange[]
  removedTasks: string[]
  conflicts: MergeConflict[]
}

export interface MergeApproval {
  actorId: string
  at: string
  comment: string
}

export interface MergeRequest {
  id: string
  sourceBranchId: string
  targetProjectId: string
  title: string
  description: string
  baseRevisionId: string
  targetRevisionId: string | null
  status: string
  createdBy: string
  reviewers: string[]
  approvals: MergeApproval[]
  diff: MergeDiff
  mergedBy: string | null
  mergedAt: string | null
  rejectedBy: string | null
  rejectedAt: string | null
  rejectReason: string | null
  version: number
  createdAt: string
  updatedAt: string
}

export interface MergeRecord {
  id: string
  sourceBranchId: string
  targetProjectId: string
  baseRevisionId: string
  targetRevisionId: string | null
  mergedRevisionId: string
  appliedChanges: {
    tasksCreated: Array<{ mainTaskId: string; branchTaskId: string; title: string }>
    tasksUpdated: Array<{ taskId: string; branchTaskId: string; fields: string[] }>
    tasksRemoved: string[]
  }
  approvedBy: string
  mergedBy: string
  mergedAt: string
  previousMergeId: string | null
}

export interface RollbackRecord {
  id: string
  targetProjectId: string
  targetMergeId: string
  targetRevisionId: string | null
  mode: string
  inverseChanges: {
    tasksDeleted: Array<{ taskId: string; branchTaskId: string | null; title: string }>
    fieldsRestored: Array<{ taskId: string; field: string; from: unknown; to: unknown }>
  }
  conflicts: Array<Record<string, unknown>>
  forced: boolean
  reason: string
  requestedBy: string
  approvedBy: string
  appliedBy: string
  appliedAt: string
  resultRevisionId: string
}

const MERGE_FIELDS = gql`
  fragment MergeRequestFields on MergeRequest {
    id
    sourceBranchId
    targetProjectId
    title
    description
    baseRevisionId
    targetRevisionId
    status
    createdBy
    reviewers
    approvals { actorId at comment }
    diff {
      addedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }
      modifiedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }
      removedTasks
      conflicts {
        taskId
        originTaskId
        title
        field
        baseValue
        mainValue
        branchValue
        resolved
        resolution
        resolutionValue
      }
    }
    mergedBy
    mergedAt
    rejectedBy
    rejectedAt
    rejectReason
    version
    createdAt
    updatedAt
  }
`

export const MERGE_REQUESTS_QUERY = gql`
  ${MERGE_FIELDS}
  query MergeRequests($projectId: ID!) {
    mergeRequests(projectId: $projectId) { ...MergeRequestFields }
  }
`

export const MERGE_RECORDS_QUERY = gql`
  query MergeRecords($projectId: ID!) {
    mergeRecords(projectId: $projectId) {
      id
      sourceBranchId
      targetProjectId
      baseRevisionId
      targetRevisionId
      mergedRevisionId
      appliedChanges
      approvedBy
      mergedBy
      mergedAt
      previousMergeId
    }
  }
`

export const ROLLBACK_RECORDS_QUERY = gql`
  query RollbackRecords($projectId: ID!) {
    rollbackRecords(projectId: $projectId) {
      id
      targetProjectId
      targetMergeId
      targetRevisionId
      mode
      inverseChanges
      conflicts
      forced
      reason
      requestedBy
      approvedBy
      appliedBy
      appliedAt
      resultRevisionId
    }
  }
`

export const CREATE_MERGE_REQUEST_MUTATION = gql`
  ${MERGE_FIELDS}
  mutation CreateMergeRequest($input: CreateMergeRequestInput!) {
    createMergeRequest(input: $input) { ...MergeRequestFields }
  }
`

export const REFRESH_MERGE_REQUEST_MUTATION = gql`
  ${MERGE_FIELDS}
  mutation RefreshMergeRequest($id: ID!, $expectedVersion: Int) {
    refreshMergeRequest(id: $id, expectedVersion: $expectedVersion) { ...MergeRequestFields }
  }
`

export const RESOLVE_MERGE_CONFLICT_MUTATION = gql`
  ${MERGE_FIELDS}
  mutation ResolveMergeConflict($input: ResolveMergeConflictInput!, $expectedVersion: Int) {
    resolveMergeConflict(input: $input, expectedVersion: $expectedVersion) { ...MergeRequestFields }
  }
`

export const APPROVE_MERGE_REQUEST_MUTATION = gql`
  ${MERGE_FIELDS}
  mutation ApproveMergeRequest($id: ID!, $comment: String, $expectedVersion: Int) {
    approveMergeRequest(id: $id, comment: $comment, expectedVersion: $expectedVersion) { ...MergeRequestFields }
  }
`

export const REJECT_MERGE_REQUEST_MUTATION = gql`
  ${MERGE_FIELDS}
  mutation RejectMergeRequest($id: ID!, $reason: String, $expectedVersion: Int) {
    rejectMergeRequest(id: $id, reason: $reason, expectedVersion: $expectedVersion) { ...MergeRequestFields }
  }
`

export const MERGE_PROJECT_BRANCH_MUTATION = gql`
  mutation MergeProjectBranch($id: ID!, $expectedVersion: Int) {
    mergeProjectBranch(id: $id, expectedVersion: $expectedVersion) {
      mergeRequest { ...MergeRequestFields }
      mergeRecord {
        id
        sourceBranchId
        targetProjectId
        baseRevisionId
        targetRevisionId
        mergedRevisionId
        appliedChanges
        approvedBy
        mergedBy
        mergedAt
        previousMergeId
      }
      revision { id projectId parentRevisionId source summary hash createdBy createdAt }
    }
  }
  ${MERGE_FIELDS}
`

export const ROLLBACK_PROJECT_MERGE_MUTATION = gql`
  mutation RollbackProjectMerge($id: ID!, $input: RollbackProjectMergeInput!) {
    rollbackProjectMerge(id: $id, input: $input) {
      rollbackRecord {
        id
        targetProjectId
        targetMergeId
        targetRevisionId
        mode
        inverseChanges
        conflicts
        forced
        reason
        requestedBy
        approvedBy
        appliedBy
        appliedAt
        resultRevisionId
      }
      revision { id projectId parentRevisionId source summary hash createdBy createdAt }
      branch { id kind parentProjectId branch { status reopenedCount previousMergeId revertedAt lastRollbackId } }
    }
  }
`

export const REOPEN_PROJECT_BRANCH_MUTATION = gql`
  mutation ReopenProjectBranch($id: ID!) {
    reopenProjectBranch(id: $id) {
      id
      kind
      parentProjectId
      branch {
        name
        slug
        status
        reopenedCount
        previousMergeId
        revertedAt
        updatedAt
      }
    }
  }
`

export async function fetchMergeRequests(projectId: string): Promise<MergeRequest[]> {
  const result = await apolloClient.query<{ mergeRequests: MergeRequest[] }>({
    query: MERGE_REQUESTS_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.mergeRequests ?? []
}

export async function fetchMergeRecords(projectId: string): Promise<MergeRecord[]> {
  const result = await apolloClient.query<{ mergeRecords: MergeRecord[] }>({
    query: MERGE_RECORDS_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.mergeRecords ?? []
}

export async function fetchRollbackRecords(projectId: string): Promise<RollbackRecord[]> {
  const result = await apolloClient.query<{ rollbackRecords: RollbackRecord[] }>({
    query: ROLLBACK_RECORDS_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.rollbackRecords ?? []
}

export async function createMergeRequest(input: {
  sourceBranchId: string
  title?: string | null
  description?: string | null
}): Promise<MergeRequest> {
  const result = await apolloClient.mutate<{ createMergeRequest: MergeRequest }>({
    mutation: CREATE_MERGE_REQUEST_MUTATION,
    variables: { input },
  })
  const mr = result.data?.createMergeRequest
  if (!mr) throw new Error('创建合并请求失败')
  return mr
}

export async function refreshMergeRequest(id: string, expectedVersion?: number): Promise<MergeRequest> {
  const result = await apolloClient.mutate<{ refreshMergeRequest: MergeRequest }>({
    mutation: REFRESH_MERGE_REQUEST_MUTATION,
    variables: { id, expectedVersion },
  })
  const mr = result.data?.refreshMergeRequest
  if (!mr) throw new Error('刷新合并请求失败')
  return mr
}

export async function resolveMergeConflict(input: {
  mergeRequestId: string
  taskId: string
  field: string
  choice: string
  value?: unknown
}, expectedVersion?: number): Promise<MergeRequest> {
  const result = await apolloClient.mutate<{ resolveMergeConflict: MergeRequest }>({
    mutation: RESOLVE_MERGE_CONFLICT_MUTATION,
    variables: { input, expectedVersion },
  })
  const mr = result.data?.resolveMergeConflict
  if (!mr) throw new Error('解决冲突失败')
  return mr
}

export async function approveMergeRequest(id: string, comment?: string | null, expectedVersion?: number): Promise<MergeRequest> {
  const result = await apolloClient.mutate<{ approveMergeRequest: MergeRequest }>({
    mutation: APPROVE_MERGE_REQUEST_MUTATION,
    variables: { id, comment, expectedVersion },
  })
  const mr = result.data?.approveMergeRequest
  if (!mr) throw new Error('批准合并请求失败')
  return mr
}

export async function rejectMergeRequest(id: string, reason?: string | null, expectedVersion?: number): Promise<MergeRequest> {
  const result = await apolloClient.mutate<{ rejectMergeRequest: MergeRequest }>({
    mutation: REJECT_MERGE_REQUEST_MUTATION,
    variables: { id, reason, expectedVersion },
  })
  const mr = result.data?.rejectMergeRequest
  if (!mr) throw new Error('拒绝合并请求失败')
  return mr
}

export async function mergeProjectBranch(id: string, expectedVersion?: number): Promise<MergeRequest> {
  const result = await apolloClient.mutate<{ mergeProjectBranch: { mergeRequest: MergeRequest } }>({
    mutation: MERGE_PROJECT_BRANCH_MUTATION,
    variables: { id, expectedVersion },
  })
  const mr = result.data?.mergeProjectBranch.mergeRequest
  if (!mr) throw new Error('合并失败')
  return mr
}

export async function rollbackProjectMerge(id: string, input: { reason?: string | null; force?: boolean | null }): Promise<RollbackRecord> {
  const result = await apolloClient.mutate<{ rollbackProjectMerge: { rollbackRecord: RollbackRecord } }>({
    mutation: ROLLBACK_PROJECT_MERGE_MUTATION,
    variables: { id, input },
  })
  const record = result.data?.rollbackProjectMerge.rollbackRecord
  if (!record) throw new Error('回滚失败')
  return record
}

export async function reopenProjectBranch(id: string): Promise<{ id: string; status: string }> {
  const result = await apolloClient.mutate<{ reopenProjectBranch: { id: string; branch: { status: string } } }>({
    mutation: REOPEN_PROJECT_BRANCH_MUTATION,
    variables: { id },
  })
  const branch = result.data?.reopenProjectBranch
  if (!branch) throw new Error('重新打开分支失败')
  return { id: branch.id, status: branch.branch.status }
}

/* --------------------------- 阶段 3：精细控制 API --------------------------- */

export interface ProjectRevision {
  id: string
  projectId: string
  parentRevisionId: string | null
  source: string
  summary: string
  hash: string
  createdBy: string | null
  createdAt: string
}

export interface RebaseProjectBranchResult {
  branch: { id: string; parentProjectId: string | null; branch: { baseRevisionId: string; baseRevisionHash: string; updatedAt: string } }
  revision: ProjectRevision
  appliedTasks: number
  appliedFields: number
}

export const PROJECT_REVISIONS_QUERY = gql`
  query ProjectRevisions($projectId: ID!) {
    projectRevisions(projectId: $projectId) {
      id
      projectId
      parentRevisionId
      source
      summary
      hash
      createdBy
      createdAt
    }
  }
`

export const PROJECT_BRANCH_DIFF_QUERY = gql`
  query ProjectBranchDiff($branchId: ID!) {
    projectBranchDiff(branchId: $branchId) {
      addedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }
      modifiedTasks { taskId originTaskId title fields { field baseValue mainValue branchValue } }
      removedTasks
      conflicts {
        taskId
        originTaskId
        title
        field
        baseValue
        mainValue
        branchValue
        resolved
        resolution
        resolutionValue
      }
    }
  }
`

export const UPDATE_MERGE_SELECTION_MUTATION = gql`
  mutation UpdateMergeSelection($id: ID!, $selection: MergeSelectionInput!, $expectedVersion: Int) {
    updateMergeSelection(id: $id, selection: $selection, expectedVersion: $expectedVersion) {
      id
      status
      version
      selection { addedTaskIds modified }
      diff {
        addedTasks { taskId title }
        modifiedTasks { taskId title fields { field } }
        conflicts { taskId field resolved }
      }
    }
  }
`

export const REBASE_PROJECT_BRANCH_MUTATION = gql`
  mutation RebaseProjectBranch($id: ID!) {
    rebaseProjectBranch(id: $id) {
      branch {
        id
        parentProjectId
        branch { baseRevisionId baseRevisionHash updatedAt }
      }
      revision {
        id
        projectId
        parentRevisionId
        source
        summary
        hash
        createdBy
        createdAt
      }
      appliedTasks
      appliedFields
    }
  }
`

export const RESTORE_PROJECT_SNAPSHOT_MUTATION = gql`
  mutation RestoreProjectSnapshot($projectId: ID!, $revisionId: ID!) {
    restoreProjectSnapshot(projectId: $projectId, revisionId: $revisionId) {
      id
      projectId
      parentRevisionId
      source
      summary
      hash
      createdBy
      createdAt
    }
  }
`

export async function fetchProjectRevisions(projectId: string): Promise<ProjectRevision[]> {
  const result = await apolloClient.query<{ projectRevisions: ProjectRevision[] }>({
    query: PROJECT_REVISIONS_QUERY,
    variables: { projectId },
    fetchPolicy: 'network-only',
  })
  return result.data?.projectRevisions ?? []
}

export async function fetchProjectBranchDiff(branchId: string): Promise<MergeDiff> {
  const result = await apolloClient.query<{ projectBranchDiff: MergeDiff }>({
    query: PROJECT_BRANCH_DIFF_QUERY,
    variables: { branchId },
    fetchPolicy: 'network-only',
  })
  return result.data?.projectBranchDiff ?? { addedTasks: [], modifiedTasks: [], removedTasks: [], conflicts: [] }
}

export async function updateMergeSelection(
  id: string,
  selection: { addedTaskIds?: string[] | null; modified?: Record<string, string[]> | null },
  expectedVersion?: number,
): Promise<MergeRequest> {
  const result = await apolloClient.mutate<{
    updateMergeSelection: {
      id: string
      status: string
      version: number
      selection: { addedTaskIds: string[] | null; modified: Record<string, string[]> | null }
      diff: MergeDiff
    }
  }>({
    mutation: UPDATE_MERGE_SELECTION_MUTATION,
    variables: { id, selection, expectedVersion },
  })
  const data = result.data?.updateMergeSelection
  if (!data) throw new Error('更新合并选择失败')
  return data as unknown as MergeRequest
}

export async function rebaseProjectBranchApi(id: string): Promise<RebaseProjectBranchResult> {
  const result = await apolloClient.mutate<{ rebaseProjectBranch: RebaseProjectBranchResult }>({
    mutation: REBASE_PROJECT_BRANCH_MUTATION,
    variables: { id },
  })
  const data = result.data?.rebaseProjectBranch
  if (!data) throw new Error('Rebase 分支失败')
  return data
}

export async function restoreProjectSnapshotApi(
  projectId: string,
  revisionId: string,
): Promise<ProjectRevision> {
  const result = await apolloClient.mutate<{ restoreProjectSnapshot: ProjectRevision }>({
    mutation: RESTORE_PROJECT_SNAPSHOT_MUTATION,
    variables: { projectId, revisionId },
  })
  const data = result.data?.restoreProjectSnapshot
  if (!data) throw new Error('恢复历史快照失败')
  return data
}
