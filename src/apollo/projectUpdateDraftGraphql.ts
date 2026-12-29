import { gql } from '@apollo/client'

export const PROJECT_UPDATE_DRAFT_QUERY = gql`
  query GetProjectUpdateDraft($projectId: ID!) {
    projectUpdateDraft(projectId: $projectId) {
      projectId
      health
      body
      highlights
      generatedAt
      source
      stats
    }
  }
`

export const PROJECT_UPDATE_REMINDER_QUERY = gql`
  query GetProjectUpdateReminder($projectId: ID!) {
    projectUpdateReminder(projectId: $projectId) {
      projectId
      enabled
      cron
      timezone
      lastReminderKey
      lastRemindedAt
      updatedAt
    }
  }
`

export const UPDATE_PROJECT_UPDATE_REMINDER_MUTATION = gql`
  mutation UpdateProjectUpdateReminder($input: UpdateProjectUpdateReminderInput!) {
    updateProjectUpdateReminder(input: $input) {
      projectId
      enabled
      cron
      timezone
      lastReminderKey
      lastRemindedAt
      updatedAt
    }
  }
`
