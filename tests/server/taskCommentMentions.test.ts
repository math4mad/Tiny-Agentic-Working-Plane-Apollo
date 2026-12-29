import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-task-comment-mentions-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createAgentToken } from '../../server/agents'
import {
  listInboxNotifications,
  listTaskSubscriptions,
  subscribeTask,
} from '../../server/inbox'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { Notification } from '../../src/domain/inbox'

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

async function runGql(
  source: string,
  context: GraphQLContext,
  variables: Record<string, unknown> = {},
) {
  const result = await graphql({ schema, source, contextValue: context, variableValues: variables })
  return result as {
    data?: Record<string, any> | null
    errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
  }
}

const createTaskMutation = `
  mutation($input: CreateTaskInput!) {
    createTask(input: $input) { id title reporterId assigneeId }
  }
`
const createCommentMutation = `
  mutation($input: CreateTaskCommentInput!) {
    createTaskComment(input: $input) {
      id taskId parentCommentId body mentions authorId authorKind authorName version
    }
  }
`
const commentsQuery = `
  query($taskId: ID!) {
    taskComments(taskId: $taskId) {
      totalCount
      comments { id body mentions }
    }
  }
`
const inboxQuery = `
  query($filter: InboxFilterInput) {
    inbox(filter: $filter) { id kind title summary taskId readAt }
  }
`

function notificationsForTask(
  notifications: Notification[],
  taskId: string,
  kind?: Notification['kind'],
): Notification[] {
  return notifications.filter(
    (notification) =>
      notification.taskId === taskId && (kind === undefined || notification.kind === kind),
  )
}

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-comment-mentions-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Comment Mentions Test',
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
        // u4 不是当前工作区成员，用于验证非成员提及不会解析 / 通知。
        user('u4', 'dave', 'Dave'),
      ],
    }),
  )
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Comment Mentions Test',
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
  projectId = (await createProject({ name: 'Mentions Project' })).id
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('TaskComment mentions, subscriptions and Inbox', () => {
  it('parses body @mentions, canonicalizes mentions, auto-subscribes and avoids duplicate notifications', async () => {
    const alice = fakeUserContext('u1')
    const bob = fakeUserContext('u2')
    const carol = fakeUserContext('u3')

    const createdTask = await runGql(createTaskMutation, alice, {
      input: { title: 'Mention target', projectId, assigneeId: 'u3' },
    })
    expect(createdTask.errors).toBeUndefined()
    const taskId = createdTask.data?.createTask.id as string

    // 创建者与负责人自动订阅任务。
    expect(await listTaskSubscriptions('u1')).toContain(taskId)
    expect(await listTaskSubscriptions('u3')).toContain(taskId)

    // Bob 评论并 @Alice、@Carol（邮箱不是提及）。
    const mentioned = await runGql(createCommentMutation, bob, {
      input: {
        taskId,
        body: '@alice @carol please review (mail foo@example.com)',
      },
    })
    expect(mentioned.errors).toBeUndefined()
    const commentId = mentioned.data?.createTaskComment.id as string
    expect(mentioned.data?.createTaskComment.mentions).toEqual(['u1', 'u3'])
    // 评论者自动订阅。
    expect(await listTaskSubscriptions('u2')).toContain(taskId)

    // Alice / Carol 同时是被提及者与订阅者：只收到 comment_mention（不重复收到 comment_created）。
    const aliceNotifs = notificationsForTask(
      await listInboxNotifications('u1'),
      taskId,
    )
    expect(aliceNotifs).toHaveLength(1)
    expect(aliceNotifs[0]).toMatchObject({
      kind: 'comment_mention',
      priority: 'high',
      taskId,
      readAt: null,
    })
    const carolNotifs = await listInboxNotifications('u3')
    expect(
      notificationsForTask(carolNotifs, taskId, 'comment_mention'),
    ).toHaveLength(1)
    expect(
      notificationsForTask(carolNotifs, taskId, 'comment_created'),
    ).toHaveLength(0)
    // 评论者不通知自己。
    expect(notificationsForTask(await listInboxNotifications('u2'), taskId)).toHaveLength(0)

    // Inbox 过滤：mentionsOnly 与 kind。
    expect(await listInboxNotifications('u1', { mentionsOnly: true })).toHaveLength(1)
    expect(
      notificationsForTask(
        await listInboxNotifications('u1', { kind: 'comment_mention' }),
        taskId,
      ),
    ).toHaveLength(1)
    expect(
      await listInboxNotifications('u1', { kind: 'comment_created' }),
    ).toHaveLength(0)

    // GraphQL Inbox 过滤同样生效。
    const mentionInbox = await runGql(inboxQuery, alice, {
      filter: { mentionsOnly: true },
    })
    expect(mentionInbox.errors).toBeUndefined()
    expect(mentionInbox.data?.inbox).toHaveLength(1)
    expect(mentionInbox.data?.inbox[0]).toMatchObject({
      kind: 'comment_mention',
      taskId,
    })
    const createdInbox = await runGql(inboxQuery, alice, {
      filter: { kind: 'comment_created' },
    })
    expect(createdInbox.data?.inbox).toHaveLength(0)

    // Bob 再发一条不含 @ 的评论：订阅者 Alice / Carol 收到 comment_created。
    const plain = await runGql(createCommentMutation, bob, {
      input: { taskId, body: 'plain status update' },
    })
    expect(plain.errors).toBeUndefined()
    expect(plain.data?.createTaskComment.mentions).toEqual([])
    const aliceCreated = notificationsForTask(
      await listInboxNotifications('u1'),
      taskId,
      'comment_created',
    )
    expect(aliceCreated).toHaveLength(1)
    expect(aliceCreated[0]?.title).toContain('新评论')
    expect(aliceCreated[0]?.summary).toContain('plain status update')
    expect(aliceCreated[0]?.summary.length).toBeLessThanOrEqual(280)
    expect(
      notificationsForTask(await listInboxNotifications('u3'), taskId, 'comment_created'),
    ).toHaveLength(1)

    // 已保存评论只保留规范化后的 mentions。
    const listed = await runGql(commentsQuery, carol, { taskId })
    expect(listed.data?.taskComments.comments[0]).toMatchObject({
      id: commentId,
      mentions: ['u1', 'u3'],
    })
  })

  it('drops mentions for private tasks, non-members and unknown tokens without leaking', async () => {
    const alice = fakeUserContext('u1')
    const bob = fakeUserContext('u2')
    const carol = fakeUserContext('u3')

    const created = await runGql(createTaskMutation, alice, {
      input: {
        title: 'Private mention target',
        projectId,
        visibility: 'private',
        visibleUserIds: ['u1'],
      },
    })
    const taskId = created.data?.createTask.id as string

    const comment = await runGql(createCommentMutation, alice, {
      input: {
        taskId,
        body: '@bob @carol @dave @ghost no access',
        mentions: ['u4', 'nobody'],
      },
    })
    expect(comment.errors).toBeUndefined()
    expect(comment.data?.createTaskComment.mentions).toEqual([])

    for (const userId of ['u2', 'u3', 'u4']) {
      expect(notificationsForTask(await listInboxNotifications(userId), taskId)).toHaveLength(0)
    }
    // Bob 不能读取私有任务的评论；提及也未泄露。
    const denied = await runGql(commentsQuery, bob, { taskId })
    expect(denied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    const carolDenied = await runGql(commentsQuery, carol, { taskId })
    expect(carolDenied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    // 公开任务中非成员 @dave 同样不解析。
    const publicTask = await runGql(createTaskMutation, alice, {
      input: { title: 'Public mention target', projectId },
    })
    const publicTaskId = publicTask.data?.createTask.id as string
    const publicComment = await runGql(createCommentMutation, alice, {
      input: { taskId: publicTaskId, body: '@dave hello' },
    })
    expect(publicComment.data?.createTaskComment.mentions).toEqual([])
    expect(notificationsForTask(await listInboxNotifications('u4'), publicTaskId)).toHaveLength(0)
  })

  it('resolves Agent mentions to notification only and respects Agent project scope', async () => {
    const alice = fakeUserContext('u1')
    const taskResult = await runGql(createTaskMutation, alice, {
      input: { title: 'Agent mention target', projectId },
    })
    const taskId = taskResult.data?.createTask.id as string

    const triage = await createAgentToken({ name: 'Triage Bot', scopes: ['TASKS_READ'] }, 'u1')
    const scoped = await createAgentToken(
      { name: 'Scoped Bot', scopes: ['TASKS_READ'], allowedProjectIds: ['other-project'] },
      'u1',
    )

    const comment = await runGql(createCommentMutation, alice, {
      input: {
        taskId,
        body: 'Please check @Triage Bot and @Scoped Bot',
        mentions: [triage.agent.id, scoped.agent.id],
      },
    })
    expect(comment.errors).toBeUndefined()
    expect(comment.data?.createTaskComment.mentions).toEqual([triage.agent.id])

    const agentInbox = await listInboxNotifications(triage.agent.id)
    expect(notificationsForTask(agentInbox, taskId)).toHaveLength(1)
    expect(agentInbox.find((n) => n.taskId === taskId)).toMatchObject({
      kind: 'comment_mention',
      userId: triage.agent.id,
      actorName: 'Alice',
    })
    expect(notificationsForTask(await listInboxNotifications(scoped.agent.id), taskId)).toHaveLength(0)

    const listed = await runGql(commentsQuery, alice, { taskId })
    expect(listed.data?.taskComments.comments[0].mentions).toEqual([triage.agent.id])
  })

  it('notifies explicit subscribers about new comments via comment_created', async () => {
    const alice = fakeUserContext('u1')
    const taskResult = await runGql(createTaskMutation, alice, {
      input: { title: 'Subscriber target', projectId },
    })
    const taskId = taskResult.data?.createTask.id as string
    await subscribeTask('u2', taskId)
    await subscribeTask('u3', taskId)

    await runGql(createCommentMutation, alice, {
      input: { taskId, body: 'subscriber update' },
    })
    for (const userId of ['u2', 'u3']) {
      const created = notificationsForTask(
        await listInboxNotifications(userId),
        taskId,
        'comment_created',
      )
      expect(created).toHaveLength(1)
      expect(created[0]?.actorName).toBe('Alice')
    }
    // 未被订阅的 u4 不应收到。
    expect(notificationsForTask(await listInboxNotifications('u4'), taskId)).toHaveLength(0)
  })
})
