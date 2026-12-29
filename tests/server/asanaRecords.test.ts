import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-asana-records-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import { listAuditEvents } from '../../server/audit'
import { csvToRecords, validateRecordValues, type RecordTable } from '../../src/domain/recordTable'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let taskId: string

function makeUser(id: 'u1' | 'u2') {
  return { id, username: id === 'u1' ? 'alice' : 'bob', name: id === 'u1' ? 'Alice' : 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null, passwordSalt: 'x', passwordHash: 'x' }
}
function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user = makeUser(userId)
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}
async function runGql(source: string, ctx: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: ctx, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-asana-records-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Records Test' })
  setDefaultWorkspaceRuntime(runtime)
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users: [makeUser('u1'), makeUser('u2')] }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Records Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  const projectId = (await createProject({ name: 'R' })).id
  taskId = (await createTask({ title: 'Linked task', projectId }, 'u1')).id
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Asana P1-13 Records tables', () => {
  it('validates field types and parses CSV', () => {
    const table: RecordTable = {
      id: 't1', name: 'Vendors', description: '', createdAt: '', updatedAt: '', version: 1,
      fields: [
        { id: 'f_name', name: '名称', type: 'text', options: [], required: true },
        { id: 'f_count', name: '数量', type: 'number', options: [], required: false },
        { id: 'f_state', name: '状态', type: 'select', options: ['active', 'inactive'], required: false },
        { id: 'f_tags', name: '标签', type: 'multi_select', options: ['a', 'b'], required: false },
        { id: 'f_task', name: '任务', type: 'task_reference', options: [], required: false },
      ],
    }
    expect(validateRecordValues(table, { f_name: ' Acme ', f_count: '3', f_state: 'active', f_tags: ['a'], f_task: 'x' })).toMatchObject({ f_name: 'Acme', f_count: 3, f_state: 'active', f_tags: ['a'], f_task: 'x' })
    expect(() => validateRecordValues(table, { f_name: '' })).toThrow('必填')
    expect(() => validateRecordValues(table, { f_name: 'A', f_state: 'bad' })).toThrow('选项')
    expect(() => validateRecordValues(table, { f_name: 'A', unknown: 1 })).toThrow('未知字段')
    const parsed = csvToRecords(table, '名称,数量,状态,标签\n"Acme, Inc",3,active,a;b\nBad,x,active,\n')
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0]).toMatchObject({ f_name: 'Acme, Inc', f_count: 3, f_tags: ['a', 'b'] })
    expect(parsed.errors[0]).toContain('第 3 行')
  })

  it('supports GraphQL table/record CRUD, task reference check, CSV import and audit', async () => {
    const owner = context('u1')
    const createdTable = await runGql(
      `mutation($input: CreateRecordTableInput!) { createRecordTable(input: $input) { id name version fields { id name type required options } } }`,
      owner,
      { input: { name: '客户', fields: [
        { name: '名称', type: 'text', required: true },
        { name: '状态', type: 'select', options: ['active', 'inactive'] },
        { name: '任务', type: 'task_reference' },
      ] } },
    )
    expect(createdTable.errors).toBeUndefined()
    const table = createdTable.data?.createRecordTable
    expect(table.fields).toHaveLength(3)
    const [nameField, statusField, taskField] = table.fields

    const created = await runGql(
      `mutation($input: CreateRecordInput!) { createRecord(input: $input) { id tableId values version } }`,
      owner,
      { input: { tableId: table.id, values: { [nameField.id]: 'Acme', [statusField.id]: 'active', [taskField.id]: taskId } } },
    )
    expect(created.errors).toBeUndefined()
    const row = created.data?.createRecord
    expect(row.values[nameField.id]).toBe('Acme')
    const badRef = await runGql(
      `mutation($input: CreateRecordInput!) { createRecord(input: $input) { id } }`,
      owner,
      { input: { tableId: table.id, values: { [nameField.id]: 'X', [taskField.id]: 'missing-task' } } },
    )
    expect(badRef.errors?.[0]?.message).toContain('引用的任务不存在')

    const updated = await runGql(
      `mutation($input: UpdateRecordInput!) { updateRecord(input: $input) { id values version } }`,
      owner,
      { input: { id: row.id, expectedVersion: 1, values: { [statusField.id]: 'inactive' } } },
    )
    expect(updated.data?.updateRecord.version).toBe(2)
    const stale = await runGql(
      `mutation($input: UpdateRecordInput!) { updateRecord(input: $input) { id } }`,
      owner,
      { input: { id: row.id, expectedVersion: 1, values: { [nameField.id]: 'Stale' } } },
    )
    expect(stale.errors?.[0]?.message).toContain('版本冲突')

    const imported = await runGql(
      `mutation($tableId: ID!, $csv: String!) { importRecordsCsv(tableId: $tableId, csv: $csv) { imported errors } }`,
      owner,
      { tableId: table.id, csv: '名称,状态\n"Beta, LLC",active\nGamma,inactive\nBad,weird\n' },
    )
    expect(imported.data?.importRecordsCsv.imported).toBe(2)
    expect(imported.data?.importRecordsCsv.errors).toHaveLength(1)
    const records = await runGql(`query($tableId: ID!) { records(tableId: $tableId) { id values } }`, context('u2'), { tableId: table.id })
    expect(records.data?.records).toHaveLength(3)
    const deleted = await runGql(`mutation($id: ID!) { deleteRecord(id: $id) }`, owner, { id: row.id })
    expect(deleted.data?.deleteRecord).toBe(true)
    const deletedTable = await runGql(`mutation($id: ID!) { deleteRecordTable(id: $id) }`, owner, { id: table.id })
    expect(deletedTable.data?.deleteRecordTable).toBe(true)
    const after = await runGql(`query($tableId: ID!) { records(tableId: $tableId) { id } }`, owner, { tableId: table.id })
    expect(after.data?.records).toHaveLength(0)
    const audit = await listAuditEvents({ workspaceId, limit: 30 })
    expect(audit.events.map((e) => e.action)).toEqual(expect.arrayContaining(['record_table.created', 'record.created', 'record.updated', 'record.imported', 'record_table.deleted']))
  })
})
