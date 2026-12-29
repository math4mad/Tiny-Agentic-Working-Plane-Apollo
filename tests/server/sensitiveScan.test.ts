import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-sensitive-scan-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask } from '../../server/tasks'
import { createTaskComment } from '../../server/taskComments'
import { createDocument } from '../../server/documents'
import { createReference } from '../../server/references'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

function context(userId: 'u1' | 'u2'): GraphQLContext {
  const user =
    userId === 'u1'
      ? { id: 'u1', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
      : { id: 'u2', username: 'bob', name: 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}

async function runGql(source: string, ctx: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: ctx, variableValues: variables })) as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

const scanMutation = `
  mutation($maxFindings: Int) {
    scanSensitiveData(maxFindings: $maxFindings) {
      scannedAt durationMs scannedSources scannedChars findingCount
      findings { id ruleId category severity description sourceKind sourceId field line redactedPreview valueHash }
    }
  }
`
const resultQuery = `
  query { sensitiveScanResult { scannedAt findingCount findings { id ruleId redactedPreview valueHash } } }
`
const allowlistQuery = `query { sensitiveScanAllowlist { ruleIds valueHashes } }`
const updateAllowlistMutation = `
  mutation($input: SensitiveScanAllowlistInput!) { updateSensitiveScanAllowlist(input: $input) { ruleIds valueHashes } }
`
const rulesQuery = `query { sensitiveScanRules { id category severity description } }`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-scan-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Scan Test' })
  setDefaultWorkspaceRuntime(runtime)
  const users = ['u1', 'u2'].map((id) => ({
    id, username: id, name: id === 'u1' ? 'Alice' : 'Bob', passwordSalt: 'x', passwordHash: 'x', role: 'member', disabledAt: null, createdAt: '2026-01-01T00:00:00.000Z',
  }))
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Scan Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  projectId = (await createProject({ name: 'Scan Project' })).id
  const task = await createTask({ title: 'Secret task', notes: 'key sk-abcdefghijklmnopqrstuvwxyz123456 email alice@example.com', projectId }, 'u1')
  await createTaskComment({ taskId: task.id, body: 'token=wp_agent_abcdefghijklmnop1234' }, { id: 'u1', kind: 'human', name: 'Alice' })
  await createDocument({ scope: 'project', projectId, title: 'Doc', body: 'password=hunter2\ncard 4111 1111 1111 1111' }, 'u1')
  await createReference({ projectId, content: 'Ref', url: 'https://example.com', note: 'AKIAIOSFODNN7EXAMPLE' }, 'u1')
})

afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Sensitive data read-only scanner (Plane P2-6a)', () => {
  it('scans workspace text read-only, redacts findings, persists no raw secrets and writes audit', async () => {
    expect((await runGql(scanMutation, context('u2'))).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const res = await runGql(scanMutation, context('u1'), { maxFindings: 50 })
    expect(res.errors).toBeUndefined()
    const result = res.data?.scanSensitiveData
    expect(result.scannedSources).toBeGreaterThanOrEqual(4)
    const rules = (result.findings as any[]).map((f) => f.ruleId)
    expect(rules).toEqual(expect.arrayContaining(['openai_style_key', 'email', 'wp_agent_token', 'credential_assignment', 'credit_card', 'aws_access_key']))
    const text = JSON.stringify(result)
    expect(text).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456')
    expect(text).not.toContain('wp_agent_abcdefghijklmnop1234')
    expect(text).not.toContain('alice@example.com')
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain('AKIAIOSFODNN7EXAMPLE')
    expect(text).toContain('…')
    // 不修改原始内容（只读扫描）。
    const rawFile = readFileSync(join(workspaceId ? runtime.dataDir : runtime.dataDir, 'sensitive-scan.json'), 'utf8')
    expect(rawFile).not.toContain('hunter2')
    expect(rawFile).not.toContain('alice@example.com')

    const stored = await runGql(resultQuery, context('u1'))
    expect(stored.data?.sensitiveScanResult.findingCount).toBe(result.findingCount)
    const rulesList = await runGql(rulesQuery, context('u1'))
    expect(rulesList.data?.sensitiveScanRules.length).toBeGreaterThan(5)
    expect((await runGql(resultQuery, context('u2'))).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
  })

  it('supports allowlist by rule id and value hash plus audit', async () => {
    const owner = context('u1')
    const first = await runGql(scanMutation, owner, { maxFindings: 50 })
    const emailFinding = (first.data?.scanSensitiveData.findings as any[]).find((f) => f.ruleId === 'email')
    expect(emailFinding).toBeTruthy()
    const update = await runGql(updateAllowlistMutation, owner, {
      input: { ruleIds: ['email'], valueHashes: [emailFinding.valueHash] },
    })
    expect(update.errors).toBeUndefined()
    expect(update.data?.updateSensitiveScanAllowlist).toEqual({ ruleIds: ['email'], valueHashes: [emailFinding.valueHash] })
    expect((await runGql(allowlistQuery, owner)).data?.sensitiveScanAllowlist.ruleIds).toEqual(['email'])
    expect((await runGql(updateAllowlistMutation, context('u2'), { input: { ruleIds: ['x'] } })).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    const second = await runGql(scanMutation, owner, { maxFindings: 50 })
    const rules = (second.data?.scanSensitiveData.findings as any[]).map((f) => f.ruleId)
    expect(rules).not.toContain('email')
    expect(rules).toContain('openai_style_key')

    const audit = await listAuditEvents({ workspaceId, limit: 50 })
    const actions = audit.events.map((e) => e.action)
    expect(actions).toEqual(expect.arrayContaining(['sensitive_scan.completed', 'sensitive_scan.allowlist_updated']))
    const serialized = JSON.stringify(audit.events)
    expect(serialized).not.toContain('hunter2')
    expect(serialized).not.toContain('wp_agent_abcdefghijklmnop1234')
  })
})
