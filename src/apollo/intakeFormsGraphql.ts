import { gql } from '@apollo/client'

const INTAKE_FORM_FIELDS = gql`
  fragment IntakeFormFields on IntakeForm {
    id
    workspaceId
    projectId
    token
    title
    description
    fields {
      key
      label
      type
      required
      placeholder
      options
      maxLength
      showIf {
        fieldKey
        operator
        value
      }
    }
    confirmationMessage
    branding
    embedEnabled
    embedSnippet
    enabled
    turnstileRequired
    createdAt
    createdBy
    updatedAt
    version
    submitCount
    lastSubmittedAt
  }
`

export const INTAKE_FORMS_QUERY = gql`
  ${INTAKE_FORM_FIELDS}
  query IntakeForms($projectId: ID) {
    intakeForms(projectId: $projectId) {
      ...IntakeFormFields
    }
  }
`

export const CREATE_INTAKE_FORM_MUTATION = gql`
  ${INTAKE_FORM_FIELDS}
  mutation CreateIntakeForm($input: CreateIntakeFormInput!) {
    createIntakeForm(input: $input) {
      ...IntakeFormFields
    }
  }
`

export const UPDATE_INTAKE_FORM_MUTATION = gql`
  ${INTAKE_FORM_FIELDS}
  mutation UpdateIntakeForm($input: UpdateIntakeFormInput!) {
    updateIntakeForm(input: $input) {
      ...IntakeFormFields
    }
  }
`

export const DELETE_INTAKE_FORM_MUTATION = gql`
  mutation DeleteIntakeForm($id: ID!) {
    deleteIntakeForm(id: $id)
  }
`

export const ROTATE_INTAKE_FORM_TOKEN_MUTATION = gql`
  ${INTAKE_FORM_FIELDS}
  mutation RotateIntakeFormToken($id: ID!) {
    rotateIntakeFormToken(id: $id) {
      ...IntakeFormFields
    }
  }
`
