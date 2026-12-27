import { gql } from '@apollo/client'

const MILESTONE_PROGRESS_FIELDS = gql`
  fragment MilestoneProgressFields on MilestoneProgress {
    total
    todo
    inProgress
    review
    done
    percent
  }
`

export const MILESTONE_FIELDS = gql`
  ${MILESTONE_PROGRESS_FIELDS}
  fragment MilestoneFields on Milestone {
    id
    projectId
    title
    description
    targetDate
    order
    createdAt
    updatedAt
    version
    progress {
      ...MilestoneProgressFields
    }
  }
`

export const PROJECT_UPDATE_FIELDS = gql`
  fragment ProjectUpdateFields on ProjectUpdate {
    id
    projectId
    health
    body
    authorId
    authorName
    createdAt
    updatedAt
    version
  }
`

export const PROJECT_MILESTONES_QUERY = gql`
  ${MILESTONE_FIELDS}
  query ProjectMilestones($projectId: ID!) {
    projectMilestones(projectId: $projectId) {
      ...MilestoneFields
    }
  }
`

export const CREATE_MILESTONE_MUTATION = gql`
  ${MILESTONE_FIELDS}
  mutation CreateMilestone($input: CreateMilestoneInput!) {
    createMilestone(input: $input) {
      ...MilestoneFields
    }
  }
`

export const UPDATE_MILESTONE_MUTATION = gql`
  ${MILESTONE_FIELDS}
  mutation UpdateMilestone($input: UpdateMilestoneInput!) {
    updateMilestone(input: $input) {
      ...MilestoneFields
    }
  }
`

export const DELETE_MILESTONE_MUTATION = gql`
  mutation DeleteMilestone($id: ID!) {
    deleteMilestone(id: $id)
  }
`

export const PROJECT_UPDATES_QUERY = gql`
  ${PROJECT_UPDATE_FIELDS}
  query ProjectUpdates($projectId: ID!) {
    projectUpdates(projectId: $projectId) {
      ...ProjectUpdateFields
    }
  }
`

export const CREATE_PROJECT_UPDATE_MUTATION = gql`
  ${PROJECT_UPDATE_FIELDS}
  mutation CreateProjectUpdate($input: CreateProjectUpdateInput!) {
    createProjectUpdate(input: $input) {
      ...ProjectUpdateFields
    }
  }
`

export const DELETE_PROJECT_UPDATE_MUTATION = gql`
  mutation DeleteProjectUpdate($id: ID!) {
    deleteProjectUpdate(id: $id)
  }
`
