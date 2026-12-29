import { gql } from '@apollo/client'

const WORKSPACE_FIELDS = gql`
  fragment WorkspaceFields on WorkspaceInfo {
    workspaceId
    name
    publicUrl
  }
`

const RESEARCH_FIELDS = gql`
  fragment ResearchFields on ResearchReport {
    id
    title
    summary
    file
    createdAt
    uri
    bodyUrl
  }
`

/** 当前工作区信息。 */
export const WORKSPACE_QUERY = gql`
  ${WORKSPACE_FIELDS}
  query Workspace {
    workspace {
      ...WorkspaceFields
    }
  }
`

/** 重建并读取上下文地图。 */
export const CONTEXT_MAP_QUERY = gql`
  query ContextMap {
    contextMap {
      version
      generatedAt
      entries {
        id
        kind
        taskId
        title
        summary
        uri
        path
        updatedAt
      }
    }
  }
`

/** 研究报告列表。 */
export const RESEARCH_REPORTS_QUERY = gql`
  ${RESEARCH_FIELDS}
  query ResearchReports {
    researchReports {
      ...ResearchFields
    }
  }
`

/** 新建研究报告。 */
export const CREATE_RESEARCH_MUTATION = gql`
  ${RESEARCH_FIELDS}
  mutation CreateResearch($input: ResearchCreateInput!) {
    createResearch(input: $input) {
      ...ResearchFields
    }
  }
`

/** 读取研究报告正文。 */
export const RESEARCH_BODY_QUERY = gql`
  query ResearchBody($id: ID!) {
    researchBody(id: $id)
  }
`
