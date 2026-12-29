import { gql } from '@apollo/client'

/** 保存视图筛选条件字段。 */
const TASK_VIEW_FILTER_FIELDS = gql`
  fragment TaskViewFilterFields on TaskViewFilters {
    statuses
    priorities
    buckets
    assigneeId
    projectId
    proposalId
    milestoneId
    cycleId
    moduleId
    tag
    visibility
    due
    blocked
    query
  }
`

/** 保存视图字段。 */
export const SAVED_VIEW_FIELDS = gql`
  ${TASK_VIEW_FILTER_FIELDS}
  fragment SavedViewFields on SavedView {
    id
    scope
    projectId
    name
    description
    filters {
      ...TaskViewFilterFields
    }
    groupBy
    sortBy
    sortDirection
    layout
    visibleFields
    isShared
    pinned
    ownerId
    createdAt
    updatedAt
    version
  }
`

/** 当前主体可见的保存视图列表。 */
export const SAVED_VIEWS_QUERY = gql`
  ${SAVED_VIEW_FIELDS}
  query SavedViews($projectId: ID) {
    savedViews(projectId: $projectId) {
      ...SavedViewFields
    }
  }
`

/** 新建保存视图。 */
export const CREATE_SAVED_VIEW_MUTATION = gql`
  ${SAVED_VIEW_FIELDS}
  mutation CreateSavedView($input: CreateSavedViewInput!) {
    createSavedView(input: $input) {
      ...SavedViewFields
    }
  }
`

/** 更新保存视图。 */
export const UPDATE_SAVED_VIEW_MUTATION = gql`
  ${SAVED_VIEW_FIELDS}
  mutation UpdateSavedView($input: UpdateSavedViewInput!) {
    updateSavedView(input: $input) {
      ...SavedViewFields
    }
  }
`

/** 删除保存视图。 */
export const DELETE_SAVED_VIEW_MUTATION = gql`
  mutation DeleteSavedView($id: ID!) {
    deleteSavedView(id: $id)
  }
`
