import { gql } from '@apollo/client'
const TABLE_FIELDS = gql`fragment RecordTableFields on RecordTable { id name description fields { id name type options required } createdAt updatedAt version }`
export const RECORD_TABLES_QUERY = gql`${TABLE_FIELDS} query RecordTables { recordTables { ...RecordTableFields } }`
export const RECORDS_QUERY = gql`query Records($tableId: ID!) { records(tableId: $tableId) { id tableId values createdAt updatedAt version } }`
export const CREATE_RECORD_TABLE_MUTATION = gql`${TABLE_FIELDS} mutation CreateRecordTable($input: CreateRecordTableInput!) { createRecordTable(input: $input) { ...RecordTableFields } }`
export const DELETE_RECORD_TABLE_MUTATION = gql`mutation DeleteRecordTable($id: ID!) { deleteRecordTable(id: $id) }`
export const CREATE_RECORD_MUTATION = gql`mutation CreateRecord($input: CreateRecordInput!) { createRecord(input: $input) { id tableId values createdAt updatedAt version } }`
export const UPDATE_RECORD_MUTATION = gql`mutation UpdateRecord($input: UpdateRecordInput!) { updateRecord(input: $input) { id tableId values createdAt updatedAt version } }`
export const DELETE_RECORD_MUTATION = gql`mutation DeleteRecord($id: ID!) { deleteRecord(id: $id) }`
export const IMPORT_RECORDS_CSV_MUTATION = gql`mutation ImportRecordsCsv($tableId: ID!, $csv: String!) { importRecordsCsv(tableId: $tableId, csv: $csv) { imported errors } }`
