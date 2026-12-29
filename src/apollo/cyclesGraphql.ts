import { gql } from '@apollo/client'

const CYCLE_PROGRESS_FIELDS = gql`
  fragment CycleProgressFields on CycleProgress {
    total
    todo
    inProgress
    review
    done
    percent
  }
`

export const CYCLE_FIELDS = gql`
  ${CYCLE_PROGRESS_FIELDS}
  fragment CycleFields on Cycle {
    id
    projectId
    title
    description
    startDate
    endDate
    status
    leadId
    version
    createdAt
    updatedAt
    progress {
      ...CycleProgressFields
    }
  }
`

export const PROJECT_CYCLES_QUERY = gql`
  ${CYCLE_FIELDS}
  query ProjectCycles($projectId: ID!) {
    projectCycles(projectId: $projectId) {
      ...CycleFields
    }
  }
`
