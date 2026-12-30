import { gql } from '@apollo/client'
const F = gql`fragment TaskRecurrenceFields on TaskRecurrence { id name cron timezone frequency action enabled nextRunAt lastRunAt lastCreatedTaskId lastRunError createdBy createdAt updatedAt version template { title notes projectId priority tags assigneeId } }`
export const TASK_RECURRENCES_QUERY = gql`${F} query TaskRecurrences($projectId: ID) { taskRecurrences(projectId: $projectId) { ...TaskRecurrenceFields } }`
export const CREATE_TASK_RECURRENCE_MUTATION = gql`${F} mutation CreateTaskRecurrence($input: CreateTaskRecurrenceInput!) { createTaskRecurrence(input: $input) { ...TaskRecurrenceFields } }`
export const UPDATE_TASK_RECURRENCE_MUTATION = gql`${F} mutation UpdateTaskRecurrence($input: UpdateTaskRecurrenceInput!) { updateTaskRecurrence(input: $input) { ...TaskRecurrenceFields } }`
export const DELETE_TASK_RECURRENCE_MUTATION = gql`mutation DeleteTaskRecurrence($id: ID!) { deleteTaskRecurrence(id: $id) }`
export const RUN_TASK_RECURRENCE_MUTATION = gql`mutation RunTaskRecurrence($id: ID!) { runTaskRecurrence(id: $id) { taskId error usage { monthlyRemainingPercent monthlyUsedPercent monthlyStatus monthlyResetsAt updatedAt } recurrence { id nextRunAt lastCreatedTaskId lastRunError version } } }`
