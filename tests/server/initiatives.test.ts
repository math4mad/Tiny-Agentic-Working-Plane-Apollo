import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base = process.env.TMPDIR?.replace(/\/$/, '') || '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-initiatives-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})
import { initWorkspaceData, setDefaultWorkspaceRuntime, type WorkspaceRuntime } from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'

const schema = makeExecutableSchema({ typeDefs, resolvers })
let runtime: WorkspaceRuntime
let workspaceId: string
let projectA: string
let projectB: string

function ctx(userId: 'u1' | 'u2'): GraphQLContext {
  const user = userId === 'u1'
    ? { id: 'u1', username: 'alice', name: 'Alice', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
    : { id: 'u2', username: 'bob', name: 'Bob', createdAt: '2026-01-01T00:00:00.000Z', role: 'member' as const, disabledAt: null }
  return { account: user, user, agent: null, actor: { kind: 'human', name: user.name, modelId: null }, workspaceId, req: null, res: null }
}
async function gqlOf(source: string, context: GraphQLContext, variables: Record<string, unknown> = {}) {
  return (await graphql({ schema, source, contextValue: context, variableValues: variables })) as { data?: Record<string, any> | null; errors?: Array<{ message: string; extensions?: Record<string, unknown> }> }
}
const create = `mutation($input: CreateInitiativeInput!) { createInitiative(input: $input) { id title description status priority ownerId targetDate projectIds parentId version createdBy projects { id name } } }`
const update = `mutation($input: UpdateInitiativeInput!) { updateInitiative(input: $input) { id title status priority projectIds parentId version projects { id name } } }`
const remove = `mutation($id: ID!) { deleteInitiative(id: $id) }`
const list = `query { initiatives { id title status projectIds projects { id name } } }`
const get = `query($id: ID!) { initiative(id: $id) { id title projectIds } }`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true }); mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane'); mkdirSync(home, { recursive: true })
  workspaceId = `ws-init-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), { workspaceId, name: 'Initiative Test' })
  setDefaultWorkspaceRuntime(runtime)
  const users = ['u1', 'u2'].map((id) => ({ id, username: id, name: id === 'u1' ? 'Alice' : 'Bob', passwordSalt: 'x', passwordHash: 'x', role: 'member', disabledAt: null, createdAt: '2026-01-01T00:00:00.000Z' }))
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ workspaces: [{ id: workspaceId, name: 'Initiative Test', rootDir: runtime.rootDir, dataDir: runtime.dataDir, ownerId: 'u1', members: ['u1', 'u2'], admins: [], isDefault: true, archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }] }))
  projectA = (await createProject({ name: 'Project A' })).id
  projectB = (await createProject({ name: 'Project B' })).id
})
afterAll(() => rmSync(testHome, { recursive: true, force: true }))

describe('Lightweight Initiatives (Plane P2-3a)', () => {
  it('creates / updates / deletes with manager permission, validation and audit', async () => {
    expect((await gqlOf(create, ctx('u2'), { input: { title: 'Nope', projectIds: [projectA] } })).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const created = await gqlOf(create, ctx('u1'), {
      input: { title: '  Strategic Goal  ', description: 'Cross-project goal', status: 'active', priority: 'high', ownerId: 'u1', targetDate: '2026-12-31', projectIds: [projectA, projectB] },
    })
    expect(created.errors).toBeUndefined()
    const initiative = created.data?.createInitiative
    expect(initiative).toMatchObject({ title: 'Strategic Goal', status: 'active', priority: 'high', ownerId: 'u1', targetDate: '2026-12-31', version: 1, createdBy: 'u1' })
    expect(initiative.projectIds.sort()).toEqual([projectA, projectB].sort())
    const id = initiative.id as string

    const updated = await gqlOf(update, ctx('u1'), { input: { id, expectedVersion: 1, title: 'Strategic Goal v2', status: 'paused', projectIds: [projectA] } })
    expect(updated.data?.updateInitiative).toMatchObject({ title: 'Strategic Goal v2', status: 'paused', version: 2, projectIds: [projectA] })
    expect(updated.data?.updateInitiative.projects).toEqual([expect.objectContaining({ id: projectA })])
    expect((await gqlOf(update, ctx('u1'), { input: { id, expectedVersion: 1, title: 'Stale' } })).errors?.[0]?.message).toContain('版本冲突')

    expect((await gqlOf(create, ctx('u1'), { input: { title: 'Bad', projectIds: ['missing'] } })).errors?.[0]?.message).toContain('关联项目不存在')
    expect((await gqlOf(create, ctx('u1'), { input: { title: 'Bad', ownerId: 'missing' } })).errors?.[0]?.message).toContain('负责人必须是当前工作区成员')
    expect((await gqlOf(create, ctx('u1'), { input: { title: 'Bad', targetDate: '2026/01/01' } })).errors?.[0]?.message).toContain('yyyy-mm-dd')
    const child = await gqlOf(create, ctx('u1'), { input: { title: 'Child', projectIds: [projectA], parentId: id } })
    expect(child.errors).toBeUndefined()
    expect((await gqlOf(create, ctx('u1'), { input: { title: 'Grandchild', parentId: child.data?.createInitiative.id } })).errors?.[0]?.message).toContain('单层父级')

    const listed = await gqlOf(list, ctx('u2'))
    expect(listed.errors).toBeUndefined()
    expect(listed.data?.initiatives.length).toBe(2)
    expect((await gqlOf(get, ctx('u2'), { id })).data?.initiative.title).toBe('Strategic Goal v2')

    const deleted = await gqlOf(remove, ctx('u1'), { id })
    expect(deleted.data?.deleteInitiative).toBe(true)
    expect((await gqlOf(get, ctx('u1'), { id })).data?.initiative).toBeNull()
    const audit = await listAuditEvents({ workspaceId, limit: 30 })
    expect(audit.events.map((e) => e.action)).toEqual(expect.arrayContaining(['initiative.created', 'initiative.updated', 'initiative.deleted']))
  })
})
