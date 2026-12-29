/** Records / Tables 客户端 API（Asana P1-13）。 */
import { apolloClient } from '@/apollo/client'
import {
  CREATE_RECORD_MUTATION, CREATE_RECORD_TABLE_MUTATION, DELETE_RECORD_MUTATION, DELETE_RECORD_TABLE_MUTATION,
  IMPORT_RECORDS_CSV_MUTATION, RECORDS_QUERY, RECORD_TABLES_QUERY, UPDATE_RECORD_MUTATION,
} from '@/apollo/recordsGraphql'

export interface RecordFieldDef { id: string; name: string; type: string; options: string[]; required: boolean }
export interface RecordTable { id: string; name: string; description: string; fields: RecordFieldDef[]; createdAt: string; updatedAt: string; version: number }
export interface RecordRow { id: string; tableId: string; values: Record<string, unknown>; createdAt: string; updatedAt: string; version: number }

export async function fetchRecordTables(): Promise<RecordTable[]> {
  const result = await apolloClient.query<{ recordTables: RecordTable[] }>({ query: RECORD_TABLES_QUERY, fetchPolicy: 'network-only' })
  return result.data?.recordTables ?? []
}
export async function fetchRecords(tableId: string): Promise<RecordRow[]> {
  const result = await apolloClient.query<{ records: RecordRow[] }, { tableId: string }>({ query: RECORDS_QUERY, variables: { tableId }, fetchPolicy: 'network-only' })
  return result.data?.records ?? []
}
export async function createRecordTableApi(input: { name: string; description?: string | null; fields: Array<{ name: string; type?: string; options?: string[]; required?: boolean }> }): Promise<RecordTable> {
  const result = await apolloClient.mutate<{ createRecordTable: RecordTable }, { input: typeof input }>({ mutation: CREATE_RECORD_TABLE_MUTATION, variables: { input } })
  if (!result.data?.createRecordTable) throw new Error('创建表失败')
  return result.data.createRecordTable
}
export async function deleteRecordTableApi(id: string): Promise<void> {
  await apolloClient.mutate({ mutation: DELETE_RECORD_TABLE_MUTATION, variables: { id } })
}
export async function createRecordApi(tableId: string, values: Record<string, unknown>): Promise<RecordRow> {
  const result = await apolloClient.mutate<{ createRecord: RecordRow }, { input: { tableId: string; values: Record<string, unknown> } }>({ mutation: CREATE_RECORD_MUTATION, variables: { input: { tableId, values } } })
  if (!result.data?.createRecord) throw new Error('创建记录失败')
  return result.data.createRecord
}
export async function updateRecordApi(id: string, values: Record<string, unknown>, expectedVersion?: number): Promise<RecordRow> {
  const result = await apolloClient.mutate<{ updateRecord: RecordRow }, { input: { id: string; values: Record<string, unknown>; expectedVersion?: number } }>({ mutation: UPDATE_RECORD_MUTATION, variables: { input: { id, values, expectedVersion } } })
  if (!result.data?.updateRecord) throw new Error('更新记录失败')
  return result.data.updateRecord
}
export async function deleteRecordApi(id: string): Promise<void> {
  await apolloClient.mutate({ mutation: DELETE_RECORD_MUTATION, variables: { id } })
}
export async function importRecordsCsvApi(tableId: string, csv: string): Promise<{ imported: number; errors: string[] }> {
  const result = await apolloClient.mutate<{ importRecordsCsv: { imported: number; errors: string[] } }>({ mutation: IMPORT_RECORDS_CSV_MUTATION, variables: { tableId, csv } })
  return result.data?.importRecordsCsv ?? { imported: 0, errors: [] }
}
