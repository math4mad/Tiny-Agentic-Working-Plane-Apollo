import { gql } from '@apollo/client'

const WORKSPACE_SUMMARY_FIELDS = gql`
  fragment WorkspaceSummaryFields on WorkspaceSummary {
    id
    name
    isDefault
    ownerId
    createdAt
    admins
    archivedAt
  }
`

/** 当前用户可访问的工作区列表。 */
export const MY_WORKSPACES_QUERY = gql`
  ${WORKSPACE_SUMMARY_FIELDS}
  query MyWorkspaces {
    myWorkspaces {
      ...WorkspaceSummaryFields
    }
  }
`

/** 新建工作区（创建者成为所有者）。 */
export const CREATE_WORKSPACE_MUTATION = gql`
  ${WORKSPACE_SUMMARY_FIELDS}
  mutation CreateWorkspace($input: CreateWorkspaceInput!) {
    createWorkspace(input: $input) {
      ...WorkspaceSummaryFields
    }
  }
`

/** 向工作区添加成员（仅所有者，按用户名）。 */
export const ADD_WORKSPACE_MEMBER_MUTATION = gql`
  ${WORKSPACE_SUMMARY_FIELDS}
  mutation AddWorkspaceMember($workspaceId: ID!, $username: String!) {
    addWorkspaceMember(workspaceId: $workspaceId, username: $username) {
      ...WorkspaceSummaryFields
    }
  }
`
