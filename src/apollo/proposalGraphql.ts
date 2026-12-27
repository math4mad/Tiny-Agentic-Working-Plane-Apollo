import { gql } from '@apollo/client'

const PROPOSAL_FIELDS = gql`
  fragment ProposalFields on Proposal {
    id
    projectId
    title
    goal
    status
    parentId
    createdAt
    updatedAt
    version
  }
`

/** 读取提案列表；projectId 为空时返回当前工作区全部提案。 */
export const PROPOSALS_QUERY = gql`
  ${PROPOSAL_FIELDS}
  query Proposals($projectId: ID) {
    proposals(projectId: $projectId) {
      ...ProposalFields
    }
  }
`

/** 新建提案。 */
export const CREATE_PROPOSAL_MUTATION = gql`
  ${PROPOSAL_FIELDS}
  mutation CreateProposal($input: CreateProposalInput!) {
    createProposal(input: $input) {
      ...ProposalFields
    }
  }
`

/** 更新提案（标题 / 目标 / 状态）。 */
export const UPDATE_PROPOSAL_MUTATION = gql`
  ${PROPOSAL_FIELDS}
  mutation UpdateProposal($input: UpdateProposalInput!) {
    updateProposal(input: $input) {
      ...ProposalFields
    }
  }
`

/** 删除提案（名下任务保留并解除归属）。 */
export const DELETE_PROPOSAL_MUTATION = gql`
  mutation DeleteProposal($id: ID!) {
    deleteProposal(id: $id)
  }
`
