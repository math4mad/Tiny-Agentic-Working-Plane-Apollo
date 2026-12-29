import { gql } from '@apollo/client'

const TIMELINE_FIELDS = gql`
  fragment TimelineFields on TimelineReport {
    generatedAt startDate endDate today
    bars { taskId title status priority projectId assigneeId startDate endDate dueDate milestoneId isOverdue dependencies blockedByOpen }
    edges { fromTaskId toTaskId crossProject }
    milestones { id title targetDate projectId progressPercent }
  }
`
export const PROJECT_TIMELINE_QUERY = gql`
  ${TIMELINE_FIELDS}
  query ProjectTimeline($projectId: ID!) { projectTimeline(projectId: $projectId) { ...TimelineFields } }
`
export const RESCHEDULE_TIMELINE_TASK_MUTATION = gql`
  mutation RescheduleTimelineTask($taskId: ID!, $dueDate: String, $expectedVersion: Int) {
    rescheduleTimelineTask(taskId: $taskId, dueDate: $dueDate, expectedVersion: $expectedVersion) { id title dueDate status version updatedAt }
  }
`
