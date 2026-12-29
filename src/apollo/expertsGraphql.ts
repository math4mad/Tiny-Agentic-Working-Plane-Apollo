/**
 * 工作区专家（Assistant）与静态助手市场模板的 GraphQL 文档。
 */
import { gql } from '@apollo/client'

const EXPERT_PERMISSIONS_FIELDS = gql`
  fragment ExpertPermissionsFields on ExpertPermissions {
    editRoles
    useRoles
  }
`

export const EXPERT_FIELDS = gql`
  ${EXPERT_PERMISSIONS_FIELDS}
  fragment ExpertFields on Expert {
    id
    name
    avatar
    description
    job
    baseRole
    model
    effort
    tools
    approvalPolicy
    skills
    skillIds
    monthlyTokenBudget
    monthlyCostBudgetUsd
    defaultProjectId
    defaultWorkdir
    permissions {
      ...ExpertPermissionsFields
    }
    canCallExpertIds
    enabled
    templateId
    createdBy
    createdAt
    updatedAt
    version
    canEdit
    canUse
  }
`

export const EXPERT_TEMPLATE_FIELDS = gql`
  ${EXPERT_PERMISSIONS_FIELDS}
  fragment ExpertTemplateFields on ExpertTemplate {
    id
    name
    description
    category
    icon
    baseRole
    job
    tools
    model
    approvalPolicy
    skills
    permissions {
      ...ExpertPermissionsFields
    }
    tags
  }
`

/** 当前工作区可见的专家列表。 */
export const EXPERTS_QUERY = gql`
  ${EXPERT_FIELDS}
  query Experts {
    experts {
      ...ExpertFields
    }
  }
`

/** 单个专家详情。 */
export const EXPERT_QUERY = gql`
  ${EXPERT_FIELDS}
  query Expert($id: ID!) {
    expert(id: $id) {
      ...ExpertFields
    }
  }
`

/** 静态助手市场模板。 */
export const EXPERT_TEMPLATES_QUERY = gql`
  ${EXPERT_TEMPLATE_FIELDS}
  query ExpertTemplates {
    expertTemplates {
      ...ExpertTemplateFields
    }
  }
`

/** 检查模型标识可用性（静态规则 + 工作区 allowlist）。 */
export const CHECK_EXPERT_MODEL_QUERY = gql`
  query CheckExpertModel($model: String!) {
    checkExpertModel(model: $model) {
      model
      available
      reason
    }
  }
`

/** 创建专家。 */
export const CREATE_EXPERT_MUTATION = gql`
  ${EXPERT_FIELDS}
  mutation CreateExpert($input: CreateExpertInput!) {
    createExpert(input: $input) {
      ...ExpertFields
    }
  }
`

/** 更新专家（支持 expectedVersion 乐观锁）。 */
export const UPDATE_EXPERT_MUTATION = gql`
  ${EXPERT_FIELDS}
  mutation UpdateExpert($input: UpdateExpertInput!) {
    updateExpert(input: $input) {
      ...ExpertFields
    }
  }
`

/** 启用 / 停用专家。 */
export const SET_EXPERT_ENABLED_MUTATION = gql`
  ${EXPERT_FIELDS}
  mutation SetExpertEnabled($id: ID!, $enabled: Boolean!, $expectedVersion: Int) {
    setExpertEnabled(id: $id, enabled: $enabled, expectedVersion: $expectedVersion) {
      ...ExpertFields
    }
  }
`

/** 删除专家。 */
export const DELETE_EXPERT_MUTATION = gql`
  mutation DeleteExpert($id: ID!) {
    deleteExpert(id: $id)
  }
`

/** 从静态助手市场模板一键添加专家。 */
export const ADD_EXPERT_FROM_TEMPLATE_MUTATION = gql`
  ${EXPERT_FIELDS}
  mutation AddExpertFromTemplate($input: AddExpertFromTemplateInput!) {
    addExpertFromTemplate(input: $input) {
      ...ExpertFields
    }
  }
`
