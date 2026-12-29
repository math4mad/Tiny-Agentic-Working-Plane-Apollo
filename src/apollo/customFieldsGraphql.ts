import { gql } from '@apollo/client'

export const TASK_TYPE_FIELDS = gql`
  fragment TaskTypeFields on TaskType {
    id
    projectId
    name
    icon
    color
    isDefault
    version
    createdAt
    updatedAt
  }
`

export const CUSTOM_FIELD_FIELDS = gql`
  fragment ProjectCustomFieldFields on ProjectCustomField {
    id
    projectId
    name
    type
    options
    required
    defaultValue
    appliesToTypeIds
    version
    createdAt
    updatedAt
  }
`

export const PROJECT_TASK_TYPES_QUERY = gql`
  ${TASK_TYPE_FIELDS}
  query ProjectTaskTypes($projectId: ID!) {
    projectTaskTypes(projectId: $projectId) {
      ...TaskTypeFields
    }
  }
`

export const PROJECT_CUSTOM_FIELDS_QUERY = gql`
  ${CUSTOM_FIELD_FIELDS}
  query ProjectCustomFields($projectId: ID!) {
    projectCustomFields(projectId: $projectId) {
      ...ProjectCustomFieldFields
    }
  }
`

export const CREATE_TASK_TYPE_MUTATION = gql`
  ${TASK_TYPE_FIELDS}
  mutation CreateTaskType($input: CreateTaskTypeInput!) {
    createTaskType(input: $input) {
      ...TaskTypeFields
    }
  }
`

export const UPDATE_TASK_TYPE_MUTATION = gql`
  ${TASK_TYPE_FIELDS}
  mutation UpdateTaskType($input: UpdateTaskTypeInput!) {
    updateTaskType(input: $input) {
      ...TaskTypeFields
    }
  }
`

export const DELETE_TASK_TYPE_MUTATION = gql`
  mutation DeleteTaskType($id: ID!) {
    deleteTaskType(id: $id)
  }
`

export const CREATE_PROJECT_CUSTOM_FIELD_MUTATION = gql`
  ${CUSTOM_FIELD_FIELDS}
  mutation CreateProjectCustomField($input: CreateProjectCustomFieldInput!) {
    createProjectCustomField(input: $input) {
      ...ProjectCustomFieldFields
    }
  }
`

export const UPDATE_PROJECT_CUSTOM_FIELD_MUTATION = gql`
  ${CUSTOM_FIELD_FIELDS}
  mutation UpdateProjectCustomField($input: UpdateProjectCustomFieldInput!) {
    updateProjectCustomField(input: $input) {
      ...ProjectCustomFieldFields
    }
  }
`

export const DELETE_PROJECT_CUSTOM_FIELD_MUTATION = gql`
  mutation DeleteProjectCustomField($id: ID!) {
    deleteProjectCustomField(id: $id)
  }
`
