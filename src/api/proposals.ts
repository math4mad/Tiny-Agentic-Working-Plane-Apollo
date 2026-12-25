/**
 * Proposals（提案）API（客户端契约层，Apollo Client）。
 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_PROPOSAL_MUTATION,
  DELETE_PROPOSAL_MUTATION,
  PROPOSALS_QUERY,
  UPDATE_PROPOSAL_MUTATION,
} from '@/apollo/proposalGraphql'
import type {
  Proposal,
  ProposalDraft,
  ProposalPatch,
  ProposalStatus,
} from '@/domain/proposal'

interface ProposalsData {
  proposals: Proposal[]
}

interface ProposalMutationData {
  createProposal?: Proposal
  updateProposal?: Proposal
}

/** 读取提案列表：可按项目过滤；不传 projectId 返回工作区全部提案。 */
export async function fetchProposals(projectId?: string | null): Promise<Proposal[]> {
  const result = await apolloClient.query<ProposalsData, { projectId: string | null }>({
    query: PROPOSALS_QUERY,
    variables: { projectId: projectId ?? null },
    fetchPolicy: 'network-only',
  })
  return result.data?.proposals ?? []
}

/** 新建提案。 */
export async function createProposal(input: ProposalDraft): Promise<Proposal> {
  const result = await apolloClient.mutate<
    ProposalMutationData,
    { input: { projectId: string; title: string; goal?: string; status?: ProposalStatus } }
  >({
    mutation: CREATE_PROPOSAL_MUTATION,
    variables: { input },
  })
  const proposal = result.data?.createProposal
  if (!proposal) throw new Error('新建提案失败：服务端未返回结果')
  return proposal
}

/** 更新提案；可携带 expectedVersion 乐观锁。 */
export async function updateProposal(
  id: string,
  patch: ProposalPatch,
  expectedVersion?: number,
): Promise<Proposal> {
  const result = await apolloClient.mutate<
    ProposalMutationData,
    { input: ProposalPatch & { id: string; expectedVersion?: number } }
  >({
    mutation: UPDATE_PROPOSAL_MUTATION,
    variables: { input: { id, ...patch, expectedVersion } },
  })
  const proposal = result.data?.updateProposal
  if (!proposal) throw new Error('更新提案失败：服务端未返回结果')
  return proposal
}

/** 删除提案（服务端会把名下任务的 proposalId 置空）。 */
export async function deleteProposal(id: string): Promise<void> {
  await apolloClient.mutate<{ deleteProposal: boolean }, { id: string }>({
    mutation: DELETE_PROPOSAL_MUTATION,
    variables: { id },
  })
}
