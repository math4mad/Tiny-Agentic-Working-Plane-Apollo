import { gql } from '@apollo/client'

const GOAL_FIELDS = gql`
  fragment GoalFields on Goal {
    id
    title
    description
    status
    priority
    ownerId
    periodStart
    periodEnd
    parentId
    projectIds
    milestoneIds
    initiativeIds
    progress
    createdAt
    updatedAt
    version
    keyResults { id title current target unit percent }
  }
`

export const GOALS_QUERY = gql`
  ${GOAL_FIELDS}
  query Goals($projectId: ID) {
    goals(projectId: $projectId) { ...GoalFields }
  }
`

export const CREATE_GOAL_MUTATION = gql`
  ${GOAL_FIELDS}
  mutation CreateGoal($input: CreateGoalInput!) {
    createGoal(input: $input) { ...GoalFields }
  }
`

export const UPDATE_GOAL_MUTATION = gql`
  ${GOAL_FIELDS}
  mutation UpdateGoal($input: UpdateGoalInput!) {
    updateGoal(input: $input) { ...GoalFields }
  }
`

export const DELETE_GOAL_MUTATION = gql`
  mutation DeleteGoal($id: ID!) { deleteGoal(id: $id) }
`
