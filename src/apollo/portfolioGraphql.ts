import { gql } from '@apollo/client'

export const PORTFOLIO_QUERY = gql`
  query Portfolio($initiativeId: ID, $projectIds: [ID!]) {
    portfolio(initiativeId: $initiativeId, projectIds: $projectIds) {
      generatedAt
      initiativeId
      projectCount
      totalTasks
      doneTasks
      overdueTasks
      totalTrackedMinutes
      totalEstimateMinutes
      projects {
        projectId
        name
        areaName
        kind
        health
        progressPercent
        totalTasks
        doneTasks
        activeTasks
        overdueTasks
        highPriorityTasks
        milestoneCount
        milestonesDone
        trackedMinutes
        estimateMinutes
        latestUpdateAt
        latestUpdateBody
      }
    }
  }
`

export const PORTFOLIO_INITIATIVES_QUERY = gql`
  query PortfolioInitiatives {
    initiatives {
      id
      title
      status
    }
  }
`
