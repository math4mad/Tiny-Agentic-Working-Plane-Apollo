import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-task-comments-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createTask, deleteTask } from '../../server/tasks'
import { listAuditEvents } from '../../server/audit'
import {
  countTaskComments,
  createTaskComment,
  deleteTaskComment,
  getTaskComment,
  listTaskComments,
  updateTaskComment,
} from '../../server/taskComments'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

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
    u3: makeUser('u3', 'carol', 'Carol'),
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

function fakeAgentContext(
  overrides: Partial<PublicAgent> = {},
): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-1',
    name: 'Triage Bot',
    modelId: null,
    description: '',
    scopes: ['ACTIVITY_READ', 'ACTIVITY_WRITE'],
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
  const result = await graphql({ schema, source, contextValue: context, variableValues: variables })
  return result as { data?: Record<string, any> | null; errors?: Array<{ message: string; extensions?: Record<string, unknown> }> }
}

async function createVisibleTask(title = 'Comment target') {
  return createTask({ title, projectId }, 'u1')
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-comments-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Task Comments Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const user = (id: string, username: string, name: string) => ({
    ...makeUser(id, username, name),
    passwordSalt: 'x',
    passwordHash: 'x',
  })
  writeFileSync(
    join(home, 'accounts.json'),
    JSON.stringify({
      users: [
        user('u1', 'alice', 'Alice'),
        user('u2', 'bob', 'Bob'),
        user('u3', 'carol', 'Carol'),
      ],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Task Comments Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2', 'u3'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectId = (await createProject({ name: 'Comments Project' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('TaskComment storage', () => {
  it('creates root/reply comments, enforces one-level threading and same-task parent', async () => {
    const taskA = await createVisibleTask('A')
    const taskB = await createVisibleTask('B')

    const root = await createTaskComment(
      { taskId: taskA.id, body: '  root comment  ', mentions: ['@bob', 'bob', 'u1'] },
      { id: 'u1', kind: 'human', name: 'Alice' },
    )
    expect(root.body).toBe('root comment')
    expect(root.mentions).toEqual(['bob', 'u1'])
    expect(root.version).toBe(1)
    expect(root.authorKind).toBe('human')

    const reply = await createTaskComment(
      { taskId: taskA.id, parentCommentId: root.id, body: 'reply' },
      { id: 'u2', kind: 'human', name: 'Bob' },
    )
    expect(reply.parentCommentId).toBe(root.id)

    await expect(
      createTaskComment(
        { taskId: taskA.id, parentCommentId: reply.id, body: 'nested reply' },
        { id: 'u1', kind: 'human', name: 'Alice' },
      ),
    ).rejects.toThrow('只支持一层回复')

    await expect(
      createTaskComment(
        { taskId: taskB.id, parentCommentId: root.id, body: 'cross-task reply' },
        { id: 'u2', kind: 'human', name: 'Bob' },
      ),
    ).rejects.toThrow('父评论必须属于同一任务')

    await expect(
      createTaskComment(
        { taskId: taskA.id, parentCommentId: 'missing', body: 'reply' },
        { id: 'u2', kind: 'human', name: 'Bob' },
      ),
    ).rejects.toThrow('父评论不存在或已被删除')

    expect(await countTaskComments(taskA.id)).toBe(2)
    expect(await countTaskComments(taskB.id)).toBe(0)
  })

  it('paginates chronological active comments with cursor and totalCount', async () => {
    const task = await createVisibleTask()
    const ids: string[] = []
    for (let i = 0; i < 5; i += 1) {
      const comment = await createTaskComment(
        { taskId: task.id, body: `comment ${i}` },
        { id: 'u1', kind: 'human', name: 'Alice' },
      )
      ids.push(comment.id)
    }
    const first = await listTaskComments(task.id, { limit: 2 })
    expect(first.totalCount).toBe(5)
    expect(first.comments.map((c) => c.body)).toEqual(['comment 0', 'comment 1'])
    expect(first.nextCursor).not.toBeNull()

    const second = await listTaskComments(task.id, { limit: 2, cursor: first.nextCursor })
    expect(second.comments.map((c) => c.body)).toEqual(['comment 2', 'comment 3'])
    const third = await listTaskComments(task.id, { limit: 2, cursor: second.nextCursor })
    expect(third.comments.map((c) => c.body)).toEqual(['comment 4'])
    expect(third.nextCursor).toBeNull()

    await expect(listTaskComments(task.id, { cursor: 'not-a-cursor' })).rejects.toThrow(
      '评论分页游标不合法',
    )
  })

  it('updates with optimistic version, soft-deletes and clears body', async () => {
    const task = await createVisibleTask()
    const root = await createTaskComment(
      { taskId: task.id, body: 'original' },
      { id: 'u1', kind: 'human', name: 'Alice' },
    )
    const reply = await createTaskComment(
      { taskId: task.id, parentCommentId: root.id, body: 'reply' },
      { id: 'u2', kind: 'human', name: 'Bob' },
    )

    const updated = await updateTaskComment(root.id, {
      body: ' edited ',
      mentions: ['@u3'],
      expectedVersion: 1,
    })
    expect(updated.body).toBe('edited')
    expect(updated.mentions).toEqual(['u3'])
    expect(updated.version).toBe(2)

    await expect(
      updateTaskComment(root.id, { body: 'stale', expectedVersion: 1 }),
    ).rejects.toThrow('评论版本冲突')
    await expect(updateTaskComment(root.id, { body: '   ' })).rejects.toThrow('评论正文不能为空')

    expect(await deleteTaskComment(root.id, { expectedVersion: 2 })).toBe(true)
    const deleted = await getTaskComment(root.id)
    expect(deleted?.deletedAt).not.toBeNull()
    expect(deleted?.body).toBe('')
    expect(deleted?.mentions).toEqual([])
    expect(deleted?.version).toBe(3)
    expect(await listTaskComments(task.id)).toMatchObject({ totalCount: 1 })
    expect(await countTaskComments(task.id)).toBe(1)
    await expect(updateTaskComment(root.id, { body: 'again' })).rejects.toThrow(
      '评论不存在或已被删除',
    )
    await expect(
      createTaskComment(
        { taskId: task.id, parentCommentId: root.id, body: 'reply to deleted' },
        { id: 'u1', kind: 'human', name: 'Alice' },
      ),
    ).rejects.toThrow('父评论不存在或已被删除')

    // Deleting an already deleted comment is idempotent; reply remains active.
    expect(await deleteTaskComment(root.id)).toBe(true)
    expect((await getTaskComment(reply.id))?.deletedAt).toBeNull()
  })

  it('cleans up all task comments when a task is deleted', async () => {
    const task = await createVisibleTask()
    const root = await createTaskComment(
      { taskId: task.id, body: 'root' },
      { id: 'u1', kind: 'human', name: 'Alice' },
    )
    await deleteTask(task.id)
    expect(await getTaskComment(root.id)).toBeNull()
    expect(await listTaskComments(task.id)).toMatchObject({ comments: [], totalCount: 0 })
  })
})

describe('TaskComment GraphQL permissions, scopes and audit', () => {
  const commentsQuery = `
    query($taskId: ID!) {
      taskComments(taskId: $taskId) {
        totalCount
        nextCursor
        comments { id taskId parentCommentId authorId authorKind authorName body mentions version deletedAt }
      }
    }
  `
  const createMutation = `
    mutation($input: CreateTaskCommentInput!) {
      createTaskComment(input: $input) { id taskId body mentions version authorKind authorName }
    }
  `
  const updateMutation = `
    mutation($input: UpdateTaskCommentInput!) {
      updateTaskComment(input: $input) { id body version mentions }
    }
  `
  const deleteMutation = `
    mutation($id: ID!, $expectedVersion: Int) {
      deleteTaskComment(id: $id, expectedVersion: $expectedVersion)
    }
  `
  const taskQuery = `
    query($id: ID!) { task(id: $id) { id commentCount } }
  `

  it('allows author edit/delete, blocks other members, lets workspace owner manage', async () => {
    const task = await createVisibleTask()
    const bob = fakeUserContext('u2')
    const carol = fakeUserContext('u3')
    const alice = fakeUserContext('u1')

    const created = await runGql(createMutation, bob, {
      input: { taskId: task.id, body: 'bob comment', mentions: ['@alice'] },
    })
    expect(created.errors).toBeUndefined()
    const commentId = created.data?.createTaskComment.id as string
    expect(created.data?.createTaskComment.authorKind).toBe('human')
    expect(created.data?.createTaskComment.authorName).toBe('Bob')

    // Carol is a regular member, not author/manager -> forbidden.
    const carolEdit = await runGql(updateMutation, carol, {
      input: { id: commentId, body: 'hijack', expectedVersion: 1 },
    })
    expect(carolEdit.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const carolDelete = await runGql(deleteMutation, carol, { id: commentId })
    expect(carolDelete.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    // Author can edit with optimistic lock.
    const edited = await runGql(updateMutation, bob, {
      input: { id: commentId, body: 'bob edited', mentions: ['alice'], expectedVersion: 1 },
    })
    expect(edited.errors).toBeUndefined()
    expect(edited.data?.updateTaskComment).toMatchObject({ body: 'bob edited', version: 2 })
    const staleEdit = await runGql(updateMutation, bob, {
      input: { id: commentId, body: 'stale', expectedVersion: 1 },
    })
    expect(staleEdit.errors?.[0]?.message).toContain('评论版本冲突')

    // Workspace owner (Alice) can edit/delete someone else's comment.
    const ownerEdit = await runGql(updateMutation, alice, {
      input: { id: commentId, body: 'owner edit @alice', expectedVersion: 2 },
    })
    expect(ownerEdit.errors).toBeUndefined()
    expect(ownerEdit.data?.updateTaskComment.version).toBe(3)

    const listed = await runGql(commentsQuery, carol, { taskId: task.id })
    expect(listed.errors).toBeUndefined()
    expect(listed.data?.taskComments.totalCount).toBe(1)
    expect(listed.data?.taskComments.comments[0]).toMatchObject({
      id: commentId,
      body: 'owner edit @alice',
      mentions: ['u1'],
      version: 3,
    })

    const taskResult = await runGql(taskQuery, carol, { id: task.id })
    expect(taskResult.data?.task.commentCount).toBe(1)

    const deleted = await runGql(deleteMutation, bob, { id: commentId, expectedVersion: 3 })
    expect(deleted.errors).toBeUndefined()
    expect(deleted.data?.deleteTaskComment).toBe(true)
    const afterDelete = await runGql(commentsQuery, bob, { taskId: task.id })
    expect(afterDelete.data?.taskComments.totalCount).toBe(0)
    const taskAfterDelete = await runGql(taskQuery, bob, { id: task.id })
    expect(taskAfterDelete.data?.task.commentCount).toBe(0)

    const audit = await listAuditEvents({ workspaceId, limit: 50 })
    const actions = audit.events.map((event) => event.action)
    expect(actions).toContain('task_comment.created')
    expect(actions).toContain('task_comment.updated')
    expect(actions).toContain('task_comment.deleted')
  })

  it('enforces task visibility for private tasks and actor kind attribution', async () => {
    const privateTask = await createTask(
      {
        title: 'Private comment target',
        projectId,
        visibility: 'private',
        visibleUserIds: ['u1'],
      },
      'u1',
    )
    const bob = fakeUserContext('u2')
    const alice = fakeUserContext('u1')

    const deniedRead = await runGql(commentsQuery, bob, { taskId: privateTask.id })
    expect(deniedRead.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const deniedWrite = await runGql(createMutation, bob, {
      input: { taskId: privateTask.id, body: 'nope' },
    })
    expect(deniedWrite.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    const allowed = await runGql(createMutation, alice, {
      input: { taskId: privateTask.id, body: 'private note' },
    })
    expect(allowed.errors).toBeUndefined()
    expect((await listTaskComments(privateTask.id)).totalCount).toBe(1)
    expect((await runGql(commentsQuery, bob, { taskId: privateTask.id })).errors).toBeDefined()
  })

  it('enforces write scope and project scope on comment update/delete', async () => {
    const task = await createVisibleTask('Scope matrix target')
    const author = await runGql(createMutation, fakeUserContext('u2'), {
      input: { taskId: task.id, body: 'original' },
    })
    const commentId = author.data?.createTaskComment.id as string

    const readOnlyAgent = fakeAgentContext({ scopes: ['ACTIVITY_READ'] })
    for (const result of [
      await runGql(updateMutation, readOnlyAgent, {
        input: { id: commentId, body: 'nope', expectedVersion: 1 },
      }),
      await runGql(deleteMutation, readOnlyAgent, { id: commentId }),
    ]) {
      expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
      expect(result.errors?.[0]?.extensions?.requiredScope).toBe('ACTIVITY_WRITE')
    }

    const restrictedAgent = fakeAgentContext({
      id: 'agent-restricted',
      name: 'Restricted Agent',
      scopes: ['ACTIVITY_READ', 'ACTIVITY_WRITE'],
      allowedProjectIds: ['other-project'],
    })
    const deniedUpdate = await runGql(updateMutation, restrictedAgent, {
      input: { id: commentId, body: 'nope', expectedVersion: 1 },
    })
    expect(deniedUpdate.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const deniedDelete = await runGql(deleteMutation, restrictedAgent, { id: commentId })
    expect(deniedDelete.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    // 原评论未被修改 / 删除。
    const listed = await runGql(commentsQuery, fakeUserContext('u2'), { taskId: task.id })
    expect(listed.data?.taskComments.comments[0]).toMatchObject({
      id: commentId,
      body: 'original',
      version: 1,
    })
  })

  it('enforces Agent Token scopes, project scope and agent authorship', async () => {
    const task = await createVisibleTask('Agent comment target')
    const readOnlyAgent = fakeAgentContext({ scopes: ['ACTIVITY_READ'] })
    const writeAgent = fakeAgentContext({ scopes: ['ACTIVITY_READ', 'ACTIVITY_WRITE'] })
    const restrictedAgent = fakeAgentContext({
      id: 'agent-2',
      name: 'Other Bot',
      scopes: ['ACTIVITY_READ', 'ACTIVITY_WRITE'],
      allowedProjectIds: ['other-project'],
    })

    const deniedCreate = await runGql(createMutation, readOnlyAgent, {
      input: { taskId: task.id, body: 'should fail' },
    })
    expect(deniedCreate.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    expect(deniedCreate.errors?.[0]?.extensions?.requiredScope).toBe('ACTIVITY_WRITE')

    const created = await runGql(createMutation, writeAgent, {
      input: { taskId: task.id, body: 'agent comment' },
    })
    expect(created.errors).toBeUndefined()
    expect(created.data?.createTaskComment.authorKind).toBe('agent')
    expect(created.data?.createTaskComment.authorName).toBe('Triage Bot')
    const commentId = created.data?.createTaskComment.id as string

    // Same agent is author -> can edit its own comment.
    const edited = await runGql(updateMutation, writeAgent, {
      input: { id: commentId, body: 'agent edited', expectedVersion: 1 },
    })
    expect(edited.errors).toBeUndefined()
    expect(edited.data?.updateTaskComment.version).toBe(2)

    // Agent with mismatched project scope cannot read or write the task.
    const deniedProject = await runGql(commentsQuery, restrictedAgent, { taskId: task.id })
    expect(deniedProject.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    // Agent read scope can list comments.
    const listed = await runGql(commentsQuery, readOnlyAgent, { taskId: task.id })
    expect(listed.errors).toBeUndefined()
    expect(listed.data?.taskComments.totalCount).toBe(1)

    // A human member cannot hijack an agent-authored comment; owner can.
    const humanMemberEdit = await runGql(updateMutation, fakeUserContext('u2'), {
      input: { id: commentId, body: 'hijack agent', expectedVersion: 2 },
    })
    expect(humanMemberEdit.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const ownerDelete = await runGql(deleteMutation, fakeUserContext('u1'), { id: commentId })
    expect(ownerDelete.errors).toBeUndefined()
    expect(ownerDelete.data?.deleteTaskComment).toBe(true)
  })
})
