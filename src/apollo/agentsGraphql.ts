import { gql } from '@apollo/client'

const AGENT_FIELDS = gql`
  fragment AgentFields on Agent {
    id
    name
    modelId
    description
    scopes
    createdAt
    createdBy
    lastUsedAt
    ownerless
  }
`

/** 当前工作区的 Agent 列表（仅 Human 登录用户可读）。 */
export const AGENTS_QUERY = gql`
  ${AGENT_FIELDS}
  query Agents {
    agents {
      ...AgentFields
    }
  }
`

/** 创建 Agent Token；明文 token 仅在本次返回中出现一次。 */
export const CREATE_AGENT_TOKEN_MUTATION = gql`
  ${AGENT_FIELDS}
  mutation CreateAgentToken($input: CreateAgentTokenInput!) {
    createAgentToken(input: $input) {
      token
      agent {
        ...AgentFields
      }
    }
  }
`

/** 吊销 Agent Token。 */
export const REVOKE_AGENT_TOKEN_MUTATION = gql`
  mutation RevokeAgentToken($id: ID!) {
    revokeAgentToken(id: $id)
  }
`
