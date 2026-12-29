import { gql } from '@apollo/client'

const DASHBOARD_FIELDS = gql`
  fragment DashboardFields on Dashboard {
    id name description projectId createdBy createdAt updatedAt version
    widgets { id title type metric groupBy projectId }
  }
`
export const DASHBOARDS_QUERY = gql`
  ${DASHBOARD_FIELDS}
  query Dashboards($projectId: ID) { dashboards(projectId: $projectId) { ...DashboardFields } }
`
export const DASHBOARD_DATA_QUERY = gql`
  query DashboardData($id: ID!) {
    dashboardData(id: $id) {
      generatedAt dashboardId name
      widgets { widgetId title type metric groupBy total series { label value } }
    }
  }
`
export const CREATE_DASHBOARD_MUTATION = gql`
  ${DASHBOARD_FIELDS}
  mutation CreateDashboard($input: CreateDashboardInput!) { createDashboard(input: $input) { ...DashboardFields } }
`
export const UPDATE_DASHBOARD_MUTATION = gql`
  ${DASHBOARD_FIELDS}
  mutation UpdateDashboard($input: UpdateDashboardInput!) { updateDashboard(input: $input) { ...DashboardFields } }
`
export const DELETE_DASHBOARD_MUTATION = gql`
  mutation DeleteDashboard($id: ID!) { deleteDashboard(id: $id) }
`
