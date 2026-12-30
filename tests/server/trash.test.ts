import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-trash-test-${process.pid}-${Math.random().toString(36).slice(2)}`
})
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

import {
  initWorkspaceData,
  setDefaultWorkspaceRuntime,
  type WorkspaceRuntime,
} from '../../server/storage'
import { createProject } from '../../server/workspaceOrg'
import { createTask, getTask } from '../../server/tasks'
import { createMemo, listActivity } from '../../server/activity'
import { listTrashEntries, purgeExpiredTrash, trashTask } from '../../server/trash'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'
import { computeTrashExpiresAt } from '../../src/domain/trash'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectId: string

function makeUser(id: string, username: string, name: string) {
  return {
    id,
    username,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'member' as const,
    disabledAt: null,
  }
}

function fakeUserContext(userId: string): GraphQLContext {
  const users: Record<string, ReturnType<typeof makeUser>> = {
    u1: makeUser('u1', 'alice', 'Alice'),
    u2: makeUser('u2', 'bob', 'Bob'),
  }
  const user = users[userId] ?? null
  return {
    account: user,
    user,
    agent: null,
    actor: user
      ? { kind: 'human', name: user.name, modelId: null }
      : { kind: 'human', name: 'Anonymous', modelId: null },
    workspaceId,
    req: null,
    res: null,
  }
}

function fakeAgentContext(overrides: Partial<PublicAgent> = {}): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-1',
    name: 'Trash Bot',
    modelId: null,
    description: '',
    scopes: ['TASKS_READ', 'TASKS_WRITE', 'ACTIVITY_READ', 'ACTIVITY_WRITE', 'WORKSPACE_READ'],
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
    ...overrides,
  }
  return {
    account: null,
    user: null,
    agent,
    actor: { kind: 'agent', name: agent.name, modelId: agent.modelId },
    workspaceId,
    req: null,
    res: null,
  }
}

async function runGql(
  source: string,
  context: GraphQLContext,
  variables: Record<string, unknown> = {},
) {
  const result = await graphql({
    schema,
    source,
    contextValue: context,
    variableValues: variables,
  })
  return result as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-trash-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Trash Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const user = (id: string, username: string, name: string) => ({
    ...makeUser(id, username, name),
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({ users: [user('u1', 'alice', 'Alice'), user('u2', 'bob', 'Bob')] }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Trash Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectId = (await createProject({ name: 'Trash Project' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

const TRASH_QUERY = `
  query Trash {
    trashTasks {
      id
      title
      notes
      status
      priority
      bucket
      projectId
      tags
      deletedAt
      expiresAt
      retentionDays
      deletedBy { kind name modelId }
    }
    trashSettings { retentionDays updatedAt }
  }
`

describe('Task trash', () => {
  it('soft deletes via deleteTask, lists trash with computed expiry, and restores with related data', async () => {
    const task = await createTask(
      { title: 'Trash me', projectId, priority: 'high', tags: ['Feature'] },
      'u1',
    )
    const child = await createTask({ title: 'Child', projectId, parentId: task.id }, 'u1')
    await createMemo({
      taskId: task.id,
      title: 'Memo before trash',
      body: 'still here after restore',
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })

    const before = await runGql(TRASH_QUERY, fakeUserContext('u1'))
    expect(before.errors).toBeUndefined()
    expect(before.data?.trashTasks).toEqual([])
    expect(before.data?.trashSettings).toMatchObject({ retentionDays: 30 })

    const deleted = await runGql(
      `mutation($id: ID!){ deleteTask(id: $id) }`,
      fakeUserContext('u1'),
      { id: task.id },
    )
    expect(deleted.errors).toBeUndefined()
    expect(deleted.data?.deleteTask).toBe(true)
    expect(await getTask(task.id)).toBeNull()
    expect((await getTask(child.id))?.parentId).toBeNull()
    // 软删除期间协作记录保留
    expect((await listActivity(task.id)).memos).toHaveLength(1)
    // 重复删除幂等，不会重复入垃圾箱
    const again = await runGql(
      `mutation($id: ID!){ deleteTask(id: $id) }`,
      fakeUserContext('u1'),
      { id: task.id },
    )
    expect(again.errors).toBeUndefined()

    const trashed = await runGql(TRASH_QUERY, fakeUserContext('u1'))
    expect(trashed.errors).toBeUndefined()
    expect(trashed.data?.trashTasks).toHaveLength(1)
    const entry = trashed.data?.trashTasks[0]
    expect(entry).toMatchObject({
      id: task.id,
      title: 'Trash me',
      priority: 'high',
      projectId,
      tags: ['Feature'],
      retentionDays: 30,
      deletedBy: { kind: 'human', name: 'Alice', modelId: null },
    })
    expect(entry.expiresAt).toBe(computeTrashExpiresAt(entry.deletedAt, 30))

    const restored = await runGql(
      `mutation($id: ID!){ restoreTask(id: $id) { id title status version parentId claimedBy } }`,
      fakeUserContext('u1'),
      { id: task.id },
    )
    expect(restored.errors).toBeUndefined()
    expect(restored.data?.restoreTask).toMatchObject({
      id: task.id,
      title: 'Trash me',
      version: task.version + 1,
      parentId: null,
      claimedBy: null,
    })
    const active = await getTask(task.id)
    expect(active).not.toBeNull()
    expect((await listActivity(task.id)).memos).toHaveLength(1)
    const afterRestore = await runGql(TRASH_QUERY, fakeUserContext('u1'))
    expect(afterRestore.data?.trashTasks).toEqual([])

    const audits = (await listAuditEvents()).events
    expect(audits.some((event) => event.action === 'task.trashed')).toBe(true)
    expect(audits.some((event) => event.action === 'task.restored')).toBe(true)
  })

  it('purgeTrashTask permanently deletes and cleans related activity', async () => {
    const task = await createTask({ title: 'Purge me', projectId }, 'u1')
    await createMemo({
      taskId: task.id,
      title: 'Will be cleaned',
      body: 'cleanup on purge',
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })
    const deleted = await runGql(
      `mutation($id: ID!){ deleteTask(id: $id) }`,
      fakeUserContext('u1'),
      { id: task.id },
    )
    expect(deleted.errors).toBeUndefined()
    expect((await listActivity(task.id)).memos).toHaveLength(1)

    const purge = await runGql(
      `mutation($id: ID!){ purgeTrashTask(id: $id) }`,
      fakeUserContext('u1'),
      { id: task.id },
    )
    expect(purge.errors).toBeUndefined()
    expect(purge.data?.purgeTrashTask).toBe(true)
    expect(await listTrashEntries()).toEqual([])
    expect((await listActivity(task.id)).memos).toEqual([])
    const missing = await runGql(
      `mutation($id: ID!){ purgeTrashTask(id: $id) }`,
      fakeUserContext('u1'),
      { id: task.id },
    )
    expect(missing.data?.purgeTrashTask).toBe(false)
  })

  it('enforces private task visibility in trash list / restore / purge', async () => {
    const task = await createTask(
      { title: 'Private trash', projectId, visibility: 'private' },
      'u1',
    )
    await trashTask(task.id, { kind: 'human', name: 'Alice', modelId: null })

    const otherList = await runGql(TRASH_QUERY, fakeUserContext('u2'))
    expect(otherList.errors).toBeUndefined()
    expect(otherList.data?.trashTasks).toEqual([])
    const ownerList = await runGql(TRASH_QUERY, fakeUserContext('u1'))
    expect(ownerList.data?.trashTasks.map((item: { id: string }) => item.id)).toEqual([task.id])

    const otherRestore = await runGql(
      `mutation($id: ID!){ restoreTask(id: $id) { id } }`,
      fakeUserContext('u2'),
      { id: task.id },
    )
    expect(otherRestore.errors?.[0].extensions?.code).toBe('FORBIDDEN')
    const otherPurge = await runGql(
      `mutation($id: ID!){ purgeTrashTask(id: $id) }`,
      fakeUserContext('u2'),
      { id: task.id },
    )
    expect(otherPurge.errors?.[0].extensions?.code).toBe('FORBIDDEN')
  })

  it('updates retention settings and purges expired entries by configured days', async () => {
    const agentUpdate = await runGql(
      `mutation($days: Int!){ updateTrashSettings(retentionDays: $days) { retentionDays } }`,
      fakeAgentContext(),
      { days: 7 },
    )
    expect(agentUpdate.errors?.[0].extensions?.code).toBe('FORBIDDEN')

    const invalid = await runGql(
      `mutation($days: Int!){ updateTrashSettings(retentionDays: $days) { retentionDays } }`,
      fakeUserContext('u1'),
      { days: 0 },
    )
    expect(invalid.errors?.[0].extensions?.code).toBe('BAD_USER_INPUT')

    const updated = await runGql(
      `mutation($days: Int!){ updateTrashSettings(retentionDays: $days) { retentionDays updatedAt } }`,
      fakeUserContext('u1'),
      { days: 7 },
    )
    expect(updated.errors).toBeUndefined()
    expect(updated.data?.updateTrashSettings.retentionDays).toBe(7)
    const settings = await runGql(TRASH_QUERY, fakeUserContext('u1'))
    expect(settings.data?.trashSettings.retentionDays).toBe(7)
    const audits = (await listAuditEvents()).events
    expect(audits.some((event) => event.action === 'trash_settings.updated')).toBe(true)

    const task = await createTask({ title: 'Expired', projectId }, 'u1')
    await createMemo({
      taskId: task.id,
      title: 'Old memo',
      body: 'will purge',
      actor: { kind: 'human', name: 'Alice', modelId: null },
    })
    await trashTask(task.id, { kind: 'human', name: 'Alice', modelId: null })
    // 把 deletedAt 改为 10 天前，当前保留 7 天 -> 到期
    const trashPath = join(runtime.dataDir, 'task-trash.json')
    const raw = JSON.parse(readFileSync(trashPath, 'utf8')) as {
      version: number
      entries: Array<{ deletedAt: string }>
    }
    raw.entries[0].deletedAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
    writeFileSync(trashPath, JSON.stringify(raw, null, 2))

    const listed = await runGql(TRASH_QUERY, fakeUserContext('u1'))
    expect(listed.errors).toBeUndefined()
    expect(listed.data?.trashTasks).toEqual([])
    expect((await listActivity(task.id)).memos).toEqual([])

    const second = await createTask({ title: 'Expire direct', projectId }, 'u1')
    await trashTask(second.id, { kind: 'human', name: 'Alice', modelId: null })
    const raw2 = JSON.parse(readFileSync(trashPath, 'utf8')) as {
      version: number
      entries: Array<{ deletedAt: string }>
    }
    raw2.entries[0].deletedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
    writeFileSync(trashPath, JSON.stringify(raw2, null, 2))
    const purged = await purgeExpiredTrash()
    expect(purged.purged).toEqual([second.id])
    expect((await listTrashEntries()).length).toBe(0)
  })
})
