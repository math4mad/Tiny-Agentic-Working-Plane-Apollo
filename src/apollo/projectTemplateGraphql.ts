import { gql } from '@apollo/client'

const TEMPLATE_FIELDS = gql`
  fragment ProjectTemplateFields on ProjectTemplateSummary {
    id
    name
    category
    icon
    description
    highlights
    estimateSystem
    starterTaskCount
    savedViewCount
    skillCount
    workflowSummary
  }
`

export const PROJECT_TEMPLATES_QUERY = gql`
  ${TEMPLATE_FIELDS}
  query ListProjectTemplates {
    projectTemplates {
      ...ProjectTemplateFields
    }
  }
`

export const PROJECT_TEMPLATE_QUERY = gql`
  ${TEMPLATE_FIELDS}
  query GetProjectTemplate($id: String!) {
    projectTemplate(id: $id) {
      template {
        ...ProjectTemplateFields
      }
      package
      yaml
      json
    }
  }
`

export const CREATE_PROJECT_FROM_TEMPLATE_MUTATION = gql`
  mutation CreateProjectFromTemplate($input: CreateProjectFromTemplateInput!) {
    createProjectFromTemplate(input: $input) {
      project {
        id
        name
        areaId
        description
        overview
        estimateSystem
        kind
        createdAt
      }
      importResult
    }
  }
`
