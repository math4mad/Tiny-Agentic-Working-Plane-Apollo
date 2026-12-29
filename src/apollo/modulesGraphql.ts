import { gql } from '@apollo/client'

const MODULE_PROGRESS_FIELDS = gql`
  fragment ModuleProgressFields on ModuleProgress {
    total
    todo
    inProgress
    review
    done
    percent
  }
`

export const MODULE_FIELDS = gql`
  ${MODULE_PROGRESS_FIELDS}
  fragment ModuleFields on Module {
    id
    projectId
    title
    description
    leadId
    memberIds
    status
    startDate
    targetDate
    version
    createdAt
    updatedAt
    progress {
      ...ModuleProgressFields
    }
  }
`

export const PROJECT_MODULES_QUERY = gql`
  ${MODULE_FIELDS}
  query ProjectModules($projectId: ID!) {
    projectModules(projectId: $projectId) {
      ...ModuleFields
    }
  }
`

export const CREATE_MODULE_MUTATION = gql`
  ${MODULE_FIELDS}
  mutation CreateModule($input: CreateModuleInput!) {
    createModule(input: $input) {
      ...ModuleFields
    }
  }
`

export const UPDATE_MODULE_MUTATION = gql`
  ${MODULE_FIELDS}
  mutation UpdateModule($input: UpdateModuleInput!) {
    updateModule(input: $input) {
      ...ModuleFields
    }
  }
`

export const DELETE_MODULE_MUTATION = gql`
  mutation DeleteModule($id: ID!) {
    deleteModule(id: $id)
  }
`
