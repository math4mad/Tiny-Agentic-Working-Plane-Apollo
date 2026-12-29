import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { graphql } from 'graphql'
import { makeExecutableSchema } from '@graphql-tools/schema'

const testHome = vi.hoisted(() => {
  const base =
    process.env.TMPDIR?.replace(/\/$/, '') ||
    '/private/var/folders/f4/z0n_1n4x4pjc_v9hddtvx14r0000gp/T/opencode'
  return `${base}/wp-project-roles-test-${process.pid}-${Math.random().toString(36).slice(2)}`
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
import { createTask } from '../../server/tasks'
import { createDocument } from '../../server/documents'
import { createReference } from '../../server/references'
import { createSavedView } from '../../server/savedViews'
import { loadProjectAccessSnapshot } from '../../server/projectMembers'
import { listAuditEvents } from '../../server/audit'
import { typeDefs } from '../../server/graphql/schema'
import { resolvers } from '../../server/graphql/resolvers'
import type { GraphQLContext } from '../../server/context'
import type { PublicAgent } from '../../server/agents'

const schema = makeExecutableSchema({ typeDefs, resolvers })

let runtime: WorkspaceRuntime
let workspaceId: string
let projectA: string
let projectB: string
let taskA: string
let taskB: string
let privateTaskA: string
let docA: string
let docB: string
let docWorkspace: string
let refA: string
let refB: string
let viewA: string
let viewB: string
let viewWorkspace: string

const USERS: Record<string, { username: string; name: string }> = {
  u1: { username: 'alice', name: 'Alice Owner' },
  u2: { username: 'bob', name: 'Bob Contributor' },
  u3: { username: 'carol', name: 'Carol Commenter' },
  u4: { username: 'dave', name: 'Dave Guest' },
  u5: { username: 'eve', name: 'Eve ProjectAdmin' },
  u6: { username: 'frank', name: 'Frank Legacy' },
}

function fakeUserContext(userId: string): GraphQLContext {
  const info = USERS[userId]
  const user = info
    ? {
        id: userId,
        username: info.username,
        name: info.name,
        createdAt: '2026-01-01T00:00:00.000Z',
        role: 'member' as const,
        disabledAt: null,
      }
    : null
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

async function userContext(userId: string): Promise<GraphQLContext> {
  const context = fakeUserContext(userId)
  context.projectAccess = await loadProjectAccessSnapshot(workspaceId, {
    userId,
    isAgent: false,
  })
  return context
}

function agentContext(allowedProjectIds: string[]): GraphQLContext {
  const agent: PublicAgent = {
    id: 'agent-roles-1',
    name: 'Roles Agent',
    modelId: null,
    description: '',
    scopes: ['TASKS_READ', 'TASKS_WRITE', 'ACTIVITY_READ', 'ACTIVITY_WRITE', 'WORKSPACE_READ', 'WORKSPACE_WRITE'],
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'u1',
    lastUsedAt: null,
    allowedProjectIds,
  }
  return {
    account: null,
    user: null,
    agent,
    actor: { kind: 'agent', name: agent.name, modelId: null },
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

async function gqlAs(userId: string, source: string, variables: Record<string, unknown> = {}) {
  return runGql(source, await userContext(userId), variables)
}

const projectMembersQuery = `
  query($projectId: ID!) {
    projectMembers(projectId: $projectId) { projectId userId role createdAt createdBy updatedAt }
  }
`
const setProjectMemberMutation = `
  mutation($input: SetProjectMemberInput!) {
    setProjectMember(input: $input) { projectId userId role createdAt createdBy updatedAt }
  }
`
const removeProjectMemberMutation = `
  mutation($projectId: ID!, $userId: ID!) { removeProjectMember(projectId: $projectId, userId: $userId) }
`
const workspaceOrgQuery = `
  query { workspaceOrg { projects { id name } } }
`
const tasksQuery = `query { tasks { id title projectId } }`
const taskQuery = `query($id: ID!) { task(id: $id) { id title projectId } }`
const createTaskMutation = `
  mutation($input: CreateTaskInput!) { createTask(input: $input) { id title projectId } }
`
const updateTaskMutation = `
  mutation($input: UpdateTaskInput!) { updateTask(input: $input) { id title version } }
`
const createTaskCommentMutation = `
  mutation($input: CreateTaskCommentInput!) { createTaskComment(input: $input) { id taskId body } }
`
const createMemoMutation = `
  mutation($input: MemoCreateInput!) { createMemo(input: $input) { id taskId title } }
`
const createSubmissionMutation = `
  mutation($input: SubmissionCreateInput!) { createSubmission(input: $input) { id taskId } }
`
const createReviewMutation = `
  mutation($input: ReviewCreateInput!) { createReview(input: $input) { id taskId } }
`
const createSavedViewMutation = `
  mutation($input: CreateSavedViewInput!) { createSavedView(input: $input) { id name projectId } }
`
const savedViewsQuery = `query { savedViews { id name projectId } }`
const createDocumentMutation = `
  mutation($input: CreateDocumentInput!) { createDocument(input: $input) { id title projectId scope } }
`
const documentsQuery = `query { documents { id title projectId scope } }`
const referenceEntriesQuery = `query { referenceEntries { id projectId content } }`
const stagesQuery = `query { stages { name } }`
const projectMilestonesQuery = `query($projectId: ID!) { projectMilestones(projectId: $projectId) { id title } }`

beforeEach(async () => {
  rmSync(testHome, { recursive: true, force: true })
  mkdirSync(testHome, { recursive: true })
  const home = join(testHome, '.agentworking-plane')
  mkdirSync(home, { recursive: true })
  workspaceId = `ws-roles-${Math.random().toString(36).slice(2)}`
  runtime = await initWorkspaceData(join(testHome, 'default-ws'), {
    workspaceId,
    name: 'Roles Test',
  })
  setDefaultWorkspaceRuntime(runtime)
  const users = Object.entries(USERS).map(([id, info]) => ({
    id,
    username: info.username,
    name: info.name,
    passwordSalt: 'x',
    passwordHash: 'x',
    role: 'member',
    disabledAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  }))
  writeFileSync(join(home, 'accounts.json'), JSON.stringify({ users }))
  writeFileSync(
    join(home, 'workspaces.json'),
    JSON.stringify({
      workspaces: [
        {
          id: workspaceId,
          name: 'Roles Test',
          rootDir: runtime.rootDir,
          dataDir: runtime.dataDir,
          ownerId: 'u1',
          members: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'],
          admins: [],
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  )
  projectA = (await createProject({ name: 'Project A' })).id
  projectB = (await createProject({ name: 'Project B' })).id
  taskA = (await createTask({ title: 'Task A', projectId: projectA }, 'u1')).id
  taskB = (await createTask({ title: 'Task B', projectId: projectB }, 'u1')).id
  privateTaskA = (
    await createTask(
      { title: 'Private A', projectId: projectA, visibility: 'private', visibleUserIds: ['u1'] },
      'u1',
    )
  ).id
  docA = (await createDocument({ scope: 'project', projectId: projectA, title: 'Doc A' }, 'u1')).id
  docB = (await createDocument({ scope: 'project', projectId: projectB, title: 'Doc B' }, 'u1')).id
  docWorkspace = (await createDocument({ scope: 'workspace', title: 'Workspace Doc' }, 'u1')).id
  refA = (
    await createReference({ projectId: projectA, content: 'Ref A', url: 'https://example.com/a' }, 'u1')
  ).id
  refB = (
    await createReference({ projectId: projectB, content: 'Ref B', url: 'https://example.com/b' }, 'u1')
  ).id
  viewA = (
    await createSavedView(
      { scope: 'project', projectId: projectA, name: 'View A', isShared: true },
      'u1',
    )
  ).id
  viewB = (
    await createSavedView(
      { scope: 'project', projectId: projectB, name: 'View B', isShared: true },
      'u1',
    )
  ).id
  viewWorkspace = (
    await createSavedView({ scope: 'workspace', name: 'Workspace View', isShared: true }, 'u1')
  ).id

  // 项目 A：u2 contributor / u3 commenter / u4 guest / u5 admin；u6 不登记（legacy 回退）。
  for (const [userId, role] of [
    ['u2', 'contributor'],
    ['u3', 'commenter'],
    ['u4', 'guest'],
    ['u5', 'admin'],
  ] as const) {
    const assigned = await gqlAs('u1', setProjectMemberMutation, {
      input: { projectId: projectA, userId, role },
    })
    expect(assigned.errors).toBeUndefined()
  }
})

afterAll(() => {
  rmSync(testHome, { recursive: true, force: true })
})

describe('Project roles management and permission matrix', () => {
  it('manages project members with workspace owner or project admin only and writes audit', async () => {
    const ownerList = await gqlAs('u1', projectMembersQuery, { projectId: projectA })
    expect(ownerList.errors).toBeUndefined()
    expect(ownerList.data?.projectMembers).toHaveLength(4)
    expect(ownerList.data?.projectMembers.map((m: any) => m.userId).sort()).toEqual([
      'u2',
      'u3',
      'u4',
      'u5',
    ])

    // 项目 admin 可管理项目成员（列表 + 更新）。
    const adminList = await gqlAs('u5', projectMembersQuery, { projectId: projectA })
    expect(adminList.errors).toBeUndefined()
    const adminUpdate = await gqlAs('u5', setProjectMemberMutation, {
      input: { projectId: projectA, userId: 'u2', role: 'contributor' },
    })
    expect(adminUpdate.errors).toBeUndefined()
    expect(adminUpdate.data?.setProjectMember.role).toBe('contributor')

    // 非管理者（contributor / commenter / guest / legacy member）不可管理。
    for (const userId of ['u2', 'u3', 'u4', 'u6']) {
      const deniedList = await gqlAs(userId, projectMembersQuery, { projectId: projectA })
      expect(deniedList.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
      const deniedSet = await gqlAs(userId, setProjectMemberMutation, {
        input: { projectId: projectA, userId: 'u6', role: 'contributor' },
      })
      expect(deniedSet.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    }

    // 校验：非工作区成员 / 目标为工作区 owner（继承） / 非法角色。
    expect(
      (
        await gqlAs('u1', setProjectMemberMutation, {
          input: { projectId: projectA, userId: 'missing-user', role: 'contributor' },
        })
      ).errors?.[0]?.message,
    ).toContain('不是工作区成员')
    expect(
      (
        await gqlAs('u1', setProjectMemberMutation, {
          input: { projectId: projectA, userId: 'u1', role: 'admin' },
        })
      ).errors?.[0]?.message,
    ).toContain('自动继承')
    expect(
      (
        await gqlAs('u1', setProjectMemberMutation, {
          input: { projectId: projectA, userId: 'u6', role: 'owner' },
        })
      ).errors?.length,
    ).toBeGreaterThan(0)
    expect(
      (
        await gqlAs('u1', setProjectMemberMutation, {
          input: { projectId: 'missing-project', userId: 'u6', role: 'contributor' },
        })
      ).errors?.[0]?.message,
    ).toContain('项目不存在')

    const audit = await listAuditEvents({ workspaceId, limit: 100 })
    const actions = audit.events.map((event) => event.action)
    expect(actions.filter((action) => action === 'project_member.added').length).toBeGreaterThanOrEqual(4)
    expect(actions).toContain('project_member.updated')
    expect(JSON.stringify(audit.events)).toContain('projectId=' + projectA)
    expect(JSON.stringify(audit.events)).toContain('role=guest')

    // 移除（项目 admin 或 owner）；不存在的返回 false。
    const adminRemove = await gqlAs('u5', removeProjectMemberMutation, {
      projectId: projectA,
      userId: 'u4',
    })
    expect(adminRemove.errors).toBeUndefined()
    expect(adminRemove.data?.removeProjectMember).toBe(true)
    expect(
      (
        await gqlAs('u1', removeProjectMemberMutation, {
          projectId: projectA,
          userId: 'u4',
        })
      ).data?.removeProjectMember,
    ).toBe(false)
    const afterRemove = await gqlAs('u1', projectMembersQuery, { projectId: projectA })
    expect(afterRemove.data?.projectMembers.map((m: any) => m.userId)).toEqual(
      expect.not.arrayContaining(['u4']),
    )
    const removedAudit = (await listAuditEvents({ workspaceId, limit: 100 })).events.find(
      (event) => event.action === 'project_member.removed',
    )
    expect(removedAudit?.detail).toContain('previousRole=guest')
  })

  it('enforces contributor / commenter / guest / legacy-member capabilities across tasks, comments, reviews and project content', async () => {
    // 重新确保 u4 为 guest（上一个测试已移除；本测试独立 beforeEach 后仍存在？beforeEach 重置并重新分配了角色）
    // contributor：可写任务 / 评论 / 评审 / 工作区项目内容，不可管理成员。
    const contributorCreate = await gqlAs('u2', createTaskMutation, {
      input: { title: 'Contributor Task', projectId: projectA },
    })
    expect(contributorCreate.errors).toBeUndefined()
    expect(contributorCreate.data?.createTask.projectId).toBe(projectA)
    expect(
      (
        await gqlAs('u2', createTaskCommentMutation, {
          input: { taskId: taskA, body: 'contributor comment' },
        })
      ).errors,
    ).toBeUndefined()
    expect(
      (
        await gqlAs('u2', createMemoMutation, {
          input: { taskId: taskA, title: 'Memo', body: 'body' },
        })
      ).errors,
    ).toBeUndefined()
    expect(
      (
        await gqlAs('u2', createReviewMutation, {
          input: { taskId: taskA, body: 'review', kind: 'short', rating: 4 },
        })
      ).errors,
    ).toBeUndefined()
    expect(
      (
        await gqlAs('u2', createDocumentMutation, {
          input: { scope: 'project', projectId: projectA, title: 'Contributor Doc' },
        })
      ).errors,
    ).toBeUndefined()
    expect(
      (
        await gqlAs('u2', createSavedViewMutation, {
          input: { scope: 'project', projectId: projectA, name: 'Contributor View' },
        })
      ).errors,
    ).toBeUndefined()

    // commenter：仅查看 + 评论；不能写任务 / memo / submission / review / 文档 / 视图。
    expect((await gqlAs('u3', taskQuery, { id: taskA })).errors).toBeUndefined()
    const commenterComment = await gqlAs('u3', createTaskCommentMutation, {
      input: { taskId: taskA, body: 'commenter comment' },
    })
    expect(commenterComment.errors).toBeUndefined()
    for (const result of [
      await gqlAs('u3', createTaskMutation, {
        input: { title: 'Commenter Task', projectId: projectA },
      }),
      await gqlAs('u3', updateTaskMutation, {
        input: { id: taskA, title: 'Nope' },
      }),
      await gqlAs('u3', createMemoMutation, {
        input: { taskId: taskA, title: 'Nope', body: 'nope' },
      }),
      await gqlAs('u3', createSubmissionMutation, {
        input: { taskId: taskA, hash: 'commit:x', machine: 'm', note: 'n' },
      }),
      await gqlAs('u3', createReviewMutation, {
        input: { taskId: taskA, body: 'nope', kind: 'short', rating: 3 },
      }),
      await gqlAs('u3', createDocumentMutation, {
        input: { scope: 'project', projectId: projectA, title: 'Nope' },
      }),
      await gqlAs('u3', createSavedViewMutation, {
        input: { scope: 'project', projectId: projectA, name: 'Nope' },
      }),
    ]) {
      expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    }

    // guest：仅可查看被邀请项目（A），B 的任务 / 项目 / 文档 / 引用 / 视图全部不可见；不能写入或评论。
    const guestOrg = await gqlAs('u4', workspaceOrgQuery)
    const guestProjectIds = (guestOrg.data?.workspaceOrg.projects ?? []).map((p: any) => p.id)
    expect(guestProjectIds).toContain(projectA)
    expect(guestProjectIds).not.toContain(projectB)
    const guestTasks = await gqlAs('u4', tasksQuery)
    const guestTaskTitles = (guestTasks.data?.tasks ?? []).map((t: any) => t.title)
    expect(guestTaskTitles).toContain('Task A')
    expect(guestTaskTitles).not.toContain('Task B')
    expect(guestTaskTitles).not.toContain('Private A')
    expect((await gqlAs('u4', taskQuery, { id: taskA })).data?.task.id).toBe(taskA)
    expect((await gqlAs('u4', taskQuery, { id: taskB })).data?.task).toBeNull()
    expect((await gqlAs('u4', taskQuery, { id: privateTaskA })).data?.task).toBeNull()
    expect((await gqlAs('u4', projectMilestonesQuery, { projectId: projectB })).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    expect((await gqlAs('u4', projectMilestonesQuery, { projectId: projectA })).errors).toBeUndefined()

    // guest 视图 / 文档 / 引用过滤：只看到 Project A 的共享项；工作区级内容不可见。
    const guestViews = await gqlAs('u4', savedViewsQuery)
    expect(guestViews.data?.savedViews.map((v: any) => v.id)).toEqual([viewA])
    const guestDocs = await gqlAs('u4', documentsQuery)
    const guestDocIds = (guestDocs.data?.documents ?? []).map((d: any) => d.id)
    expect(guestDocIds).toContain(docA)
    expect(guestDocIds).not.toContain(docB)
    expect(guestDocIds).not.toContain(docWorkspace)
    const guestRefs = await gqlAs('u4', referenceEntriesQuery)
    const guestRefIds = (guestRefs.data?.referenceEntries ?? []).map((r: any) => r.id)
    expect(guestRefIds).toContain(refA)
    expect(guestRefIds).not.toContain(refB)
    expect((await gqlAs('u4', stagesQuery)).errors?.[0]?.extensions?.code).toBe('FORBIDDEN')

    for (const result of [
      await gqlAs('u4', createTaskMutation, {
        input: { title: 'Guest Task', projectId: projectA },
      }),
      await gqlAs('u4', updateTaskMutation, { input: { id: taskA, title: 'Nope' } }),
      await gqlAs('u4', createTaskCommentMutation, {
        input: { taskId: taskA, body: 'guest comment' },
      }),
      await gqlAs('u4', createDocumentMutation, {
        input: { scope: 'project', projectId: projectA, title: 'Nope' },
      }),
    ]) {
      expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN')
    }

    // legacy member（未登记项目成员）：保留旧行为——可写 A/B、视图/文档可见，但不能管理项目成员。
    const legacyCreate = await gqlAs('u6', createTaskMutation, {
      input: { title: 'Legacy Task', projectId: projectA },
    })
    expect(legacyCreate.errors).toBeUndefined()
    const legacyOrg = await gqlAs('u6', workspaceOrgQuery)
    const legacyProjectIds = (legacyOrg.data?.workspaceOrg.projects ?? []).map((p: any) => p.id)
    expect(legacyProjectIds).toEqual(expect.arrayContaining([projectA, projectB]))
    const legacyViews = await gqlAs('u6', savedViewsQuery)
    expect(legacyViews.data?.savedViews.map((v: any) => v.id)).toEqual(
      expect.arrayContaining([viewA, viewB, viewWorkspace]),
    )

    // 项目 admin：可管理成员，同时可写任务 / 文档。
    expect(
      (
        await gqlAs('u5', createTaskMutation, {
          input: { title: 'Admin Task', projectId: projectA },
        })
      ).errors,
    ).toBeUndefined()
    expect(
      (
        await gqlAs('u5', createDocumentMutation, {
          input: { scope: 'project', projectId: projectA, title: 'Admin Doc' },
        })
      ).errors,
    ).toBeUndefined()

    // Agent Token 项目范围与 capability 叠加。
    const agent = agentContext([projectA])
    const agentOrg = await runGql(workspaceOrgQuery, agent)
    expect(agentOrg.data?.workspaceOrg.projects.map((p: any) => p.id)).toEqual([projectA])
    expect(
      (
        await runGql(createTaskMutation, agent, {
          input: { title: 'Agent Task A', projectId: projectA },
        })
      ).errors,
    ).toBeUndefined()
    expect(
      (
        await runGql(createTaskMutation, agent, {
          input: { title: 'Agent Task B', projectId: projectB },
        })
      ).errors?.[0]?.extensions?.code,
    ).toBe('FORBIDDEN')

    // 工作区 owner 继承 workspace-admin：即使没有项目成员行也能管理并查看所有项目。
    const ownerList = await gqlAs('u1', projectMembersQuery, { projectId: projectB })
    expect(ownerList.errors).toBeUndefined()
    expect(ownerList.data?.projectMembers).toEqual([])
  })
})
