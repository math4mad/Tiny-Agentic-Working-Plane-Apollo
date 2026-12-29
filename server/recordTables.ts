/**
 * Asana 吸纳 P1-13：Record Tables / Records 服务（record-tables.json + records.json）。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  csvToRecords,
  normalizeRecordRowStored,
  normalizeRecordTableFields,
  normalizeRecordTableStored,
  validateRecordTableName,
  validateRecordValues,
  type RecordRow,
  type RecordTable,
} from '../src/domain/recordTable'
import { enqueue, getDataDir, readJsonOrNull, readTasks, writeTextAtomic } from './storage'

const TABLES_FILE = 'record-tables.json'
const RECORDS_FILE = 'records.json'

interface TablesIndex { tables: RecordTable[] }
interface RecordsIndex { records: RecordRow[] }
function tablesPath(): string { return join(getDataDir(), TABLES_FILE) }
function recordsPath(): string { return join(getDataDir(), RECORDS_FILE) }

async function readTables(): Promise<TablesIndex> {
  const parsed = (await readJsonOrNull(tablesPath())) as Partial<TablesIndex> | null
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tables)) return { tables: [] }
  return { tables: parsed.tables.map(normalizeRecordTableStored).filter((t): t is RecordTable => t !== null) }
}
async function writeTables(index: TablesIndex): Promise<void> {
  await writeTextAtomic(tablesPath(), `${JSON.stringify(index, null, 2)}\n`)
}
async function readRecords(): Promise<RecordsIndex> {
  const parsed = (await readJsonOrNull(recordsPath())) as Partial<RecordsIndex> | null
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.records)) return { records: [] }
  return { records: parsed.records.map(normalizeRecordRowStored).filter((r): r is RecordRow => r !== null) }
}
async function writeRecords(index: RecordsIndex): Promise<void> {
  await writeTextAtomic(recordsPath(), `${JSON.stringify(index, null, 2)}\n`)
}

export async function listRecordTables(): Promise<RecordTable[]> {
  return [...(await readTables()).tables].sort((a, b) => a.name.localeCompare(b.name))
}
export async function getRecordTable(id: string): Promise<RecordTable | null> {
  return (await readTables()).tables.find((item) => item.id === id.trim()) ?? null
}
export async function createRecordTable(input: { name: string; description?: string | null; fields: unknown }): Promise<RecordTable> {
  const name = validateRecordTableName(input.name)
  const fields = normalizeRecordTableFields(input.fields)
  const description = typeof input.description === 'string' ? input.description.trim().slice(0, 2000) : ''
  return enqueue(async () => {
    const index = await readTables()
    if (index.tables.some((item) => item.name.toLowerCase() === name.toLowerCase())) throw new Error('表名称已存在')
    const now = new Date().toISOString()
    const table: RecordTable = { id: randomUUID(), name, description, fields, createdAt: now, updatedAt: now, version: 1 }
    index.tables.push(table)
    await writeTables(index)
    return table
  })
}
export async function updateRecordTable(
  id: string,
  patch: { name?: string | null; description?: string | null; fields?: unknown },
  options: { expectedVersion?: number } = {},
): Promise<RecordTable> {
  const tableId = id.trim()
  const name = patch.name !== undefined && patch.name !== null ? validateRecordTableName(patch.name) : undefined
  const description = patch.description !== undefined ? String(patch.description ?? '').trim().slice(0, 2000) : undefined
  const fields = patch.fields !== undefined ? normalizeRecordTableFields(patch.fields) : undefined
  return enqueue(async () => {
    const index = await readTables()
    const current = index.tables.find((item) => item.id === tableId)
    if (!current) throw new Error('表不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`表版本冲突：当前版本为 ${current.version}`)
    }
    if (name !== undefined && index.tables.some((item) => item.id !== tableId && item.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('表名称已存在')
    }
    const updated: RecordTable = {
      ...current,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(fields !== undefined ? { fields } : {}),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.tables = index.tables.map((item) => (item.id === tableId ? updated : item))
    await writeTables(index)
    return updated
  })
}
export async function deleteRecordTable(id: string): Promise<boolean> {
  const tableId = id.trim()
  return enqueue(async () => {
    const tableIndex = await readTables()
    if (!tableIndex.tables.some((item) => item.id === tableId)) throw new Error('表不存在或已被删除')
    tableIndex.tables = tableIndex.tables.filter((item) => item.id !== tableId)
    await writeTables(tableIndex)
    const recordIndex = await readRecords()
    const next = recordIndex.records.filter((item) => item.tableId !== tableId)
    if (next.length !== recordIndex.records.length) {
      recordIndex.records = next
      await writeRecords(recordIndex)
    }
    return true
  })
}

async function assertTaskReferences(table: RecordTable, values: Record<string, unknown>): Promise<void> {
  const taskFields = table.fields.filter((field) => field.type === 'task_reference')
  if (taskFields.length === 0) return
  const tasks = await readTasks()
  const ids = new Set(tasks.map((task) => task.id))
  for (const field of taskFields) {
    const value = values[field.id]
    if (typeof value === 'string' && !ids.has(value)) throw new Error(`字段「${field.name}」引用的任务不存在`)
  }
}

export async function listRecords(tableId: string): Promise<RecordRow[]> {
  return (await readRecords()).records
    .filter((item) => item.tableId === tableId.trim())
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
export async function createRecord(tableId: string, rawValues: unknown): Promise<RecordRow> {
  const table = await getRecordTable(tableId)
  if (!table) throw new Error('表不存在或已被删除')
  const values = validateRecordValues(table, rawValues)
  await assertTaskReferences(table, values)
  return enqueue(async () => {
    const index = await readRecords()
    const now = new Date().toISOString()
    const row: RecordRow = { id: randomUUID(), tableId: table.id, values, createdAt: now, updatedAt: now, version: 1 }
    index.records.push(row)
    await writeRecords(index)
    return row
  })
}
export async function updateRecord(
  id: string,
  rawValues: unknown,
  options: { expectedVersion?: number } = {},
): Promise<RecordRow> {
  const recordId = id.trim()
  return enqueue(async () => {
    const index = await readRecords()
    const current = index.records.find((item) => item.id === recordId)
    if (!current) throw new Error('记录不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`记录版本冲突：当前版本为 ${current.version}`)
    }
    const table = await getRecordTable(current.tableId)
    if (!table) throw new Error('表不存在或已被删除')
    const merged = { ...current.values, ...(typeof rawValues === 'object' && rawValues !== null ? (rawValues as Record<string, unknown>) : {}) }
    const values = validateRecordValues(table, merged)
    await assertTaskReferences(table, values)
    const updated: RecordRow = { ...current, values, updatedAt: new Date().toISOString(), version: current.version + 1 }
    index.records = index.records.map((item) => (item.id === recordId ? updated : item))
    await writeRecords(index)
    return updated
  })
}
export async function deleteRecord(id: string): Promise<boolean> {
  const recordId = id.trim()
  return enqueue(async () => {
    const index = await readRecords()
    if (!index.records.some((item) => item.id === recordId)) throw new Error('记录不存在或已被删除')
    index.records = index.records.filter((item) => item.id !== recordId)
    await writeRecords(index)
    return true
  })
}
export async function importRecordsCsv(
  tableId: string,
  csv: string,
): Promise<{ imported: number; errors: string[] }> {
  const table = await getRecordTable(tableId)
  if (!table) throw new Error('表不存在或已被删除')
  const { rows, errors } = csvToRecords(table, csv)
  for (const values of rows) await assertTaskReferences(table, values)
  let imported = 0
  await enqueue(async () => {
    const index = await readRecords()
    const now = new Date().toISOString()
    for (const values of rows) {
      index.records.push({ id: randomUUID(), tableId: table.id, values, createdAt: now, updatedAt: now, version: 1 })
      imported += 1
    }
    await writeRecords(index)
  })
  return { imported, errors }
}
