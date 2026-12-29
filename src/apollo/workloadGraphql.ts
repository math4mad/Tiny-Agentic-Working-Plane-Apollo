import { gql } from '@apollo/client'

export const WORKLOAD_QUERY = gql`
  query Workload($from: String, $to: String, $projectId: ID) {
    workload(from: $from, to: $to, projectId: $projectId) {
      generatedAt
      from
      to
      totalTrackedMinutes
      rows {
        assigneeId
        assigneeName
        taskCount
        openTaskCount
        overdueCount
        dueThisWeek
        trackedMinutes
        estimateMinutes
        loadMinutes
        capacityMinutes
        utilizationPercent
        tone
        tasks {
          taskId
          title
          status
          priority
          dueDate
          projectId
          estimate
          trackedMinutes
        }
      }
    }
  }
`

export const WORKLOAD_CAPACITY_QUERY = gql`
  query WorkloadCapacity {
    workloadCapacity {
      defaultWeeklyHours
      memberWeeklyHours
      updatedAt
    }
  }
`

export const UPDATE_WORKLOAD_CAPACITY_MUTATION = gql`
  mutation UpdateWorkloadCapacity($input: UpdateWorkloadCapacityInput!) {
    updateWorkloadCapacity(input: $input) {
      defaultWeeklyHours
      memberWeeklyHours
      updatedAt
    }
  }
`
