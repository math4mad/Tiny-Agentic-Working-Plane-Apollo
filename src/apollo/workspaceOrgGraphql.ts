import { gql } from '@apollo/client'

const AREA_FIELDS = gql`
  fragment AreaFields on Area {
    id
    name
    createdAt
  }
`

const PROJECT_FIELDS = gql`
  fragment ProjectFields on Project {
    id
    name
    areaId
    description
    overview
    estimateSystem
    kind
    parentProjectId
    branch {
      name
      slug
      baseRevisionId
      baseRevisionHash
      status
      purpose
      createdBy
      createdAt
      updatedAt
      mergedRevisionId
      lastMergeId
      revertedAt
      reopenedCount
      previousMergeId
      lastRollbackId
    }
    opencodeUsage {
      monthlyRemainingPercent
      monthlyUsedPercent
      monthlyStatus
      monthlyResetsAt
      updatedAt
    }
    createdAt
  }
`

const ORG_FIELDS = gql`
  fragment WorkspaceOrgFields on WorkspaceOrganization {
    workspaceId
    name
    areas {
      ...AreaFields
    }
    projects {
      ...ProjectFields
    }
  }
`

/** 当前工作区的 Area / Project 列表与真实 workspaceId。 */
export const WORKSPACE_ORG_QUERY = gql`
  ${AREA_FIELDS}
  ${PROJECT_FIELDS}
  ${ORG_FIELDS}
  query WorkspaceOrg {
    workspaceOrg {
      ...WorkspaceOrgFields
    }
  }
`

/** 新建 Area。 */
export const CREATE_AREA_MUTATION = gql`
  ${AREA_FIELDS}
  mutation CreateArea($name: String!) {
    createArea(name: $name) {
      ...AreaFields
    }
  }
`

/** 新建 Project。 */
export const CREATE_PROJECT_MUTATION = gql`
  ${PROJECT_FIELDS}
  mutation CreateProject($input: CreateProjectInput!) {
    createProject(input: $input) {
      ...ProjectFields
    }
  }
`

/** 更新项目 Overview 概览文字。 */
export const UPDATE_PROJECT_OVERVIEW_MUTATION = gql`
  ${PROJECT_FIELDS}
  mutation UpdateProjectOverview($projectId: ID!, $overview: String!) {
    updateProjectOverview(projectId: $projectId, overview: $overview) {
      ...ProjectFields
    }
  }
`

/** 更新项目级 Estimate 估算系统。 */
export const UPDATE_PROJECT_ESTIMATE_SYSTEM_MUTATION = gql`
  ${PROJECT_FIELDS}
  mutation UpdateProjectEstimateSystem($projectId: ID!, $estimateSystem: EstimateSystem!) {
    updateProjectEstimateSystem(projectId: $projectId, estimateSystem: $estimateSystem) {
      ...ProjectFields
    }
  }
`

/** 从 main 项目创建项目分支。 */
export const CREATE_PROJECT_BRANCH_MUTATION = gql`
  ${PROJECT_FIELDS}
  mutation CreateProjectBranch($input: CreateProjectBranchInput!) {
    createProjectBranch(input: $input) {
      ...ProjectFields
    }
  }
`

/** 放弃项目分支。 */
export const ABANDON_PROJECT_BRANCH_MUTATION = gql`
  ${PROJECT_FIELDS}
  mutation AbandonProjectBranch($id: ID!) {
    abandonProjectBranch(id: $id) {
      ...ProjectFields
    }
  }
`

/** 工作区组织信息实时变更订阅。 */
export const WORKSPACE_ORG_CHANGED_SUBSCRIPTION = gql`
  ${AREA_FIELDS}
  ${PROJECT_FIELDS}
  ${ORG_FIELDS}
  subscription WorkspaceOrgChanged {
    workspaceOrgChanged {
      ...WorkspaceOrgFields
    }
  }
`
