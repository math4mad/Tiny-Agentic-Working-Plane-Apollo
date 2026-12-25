import { GraphQLError } from 'graphql'
import GraphQLUpload from 'graphql-upload/GraphQLUpload.mjs'
import type { TaskActivity } from '../../src/domain/activity'
import type { Task } from '../../src/domain/task'
import type { WorkspaceOrganization } from '../../src/domain/workspace'
import type { TaskDraft, TaskPatch } from '../../src/domain/task'
import type { TaskListQuery } from '../../src/shared/taskApi'
import {
  findUserByUsername,
  listUsers,
  login,
  logout,
  register,
  type PublicUser,
} from '../auth'
import {
  createAgentToken,
  listAgents,
  revokeAgentToken,
  type AgentScope,
} from '../agents'
import type { GraphQLContext } from '../context'
import {
  activityTaskId,
  createMemo,
  createReview,
  createSubmission,
  deleteActivity,
  listActivity,
  readMemoBody,
  readReviewBody,
  updateMemo,
} from '../activity'
import {
  deleteAttachment,
  listAttachments,
  saveAttachment,
  type UploadedFile,
} from '../attachments'
import { rebuildContextMap } from '../contextMap'
import { filterAsyncIterable, publish, subscribe } from '../pubsub'
import { gitTree, listStage, readReadme, readStage } from '../repo'
import { createResearch, listResearch, readResearchBody } from '../research'
import {
  createArea,
  createProject,
  getWorkspaceOrg,
  updateProjectOverview,
} from '../workspaceOrg'
import { workspaceInfo } from '../storage'
import {
  addMemberByUsername,
  createWorkspace,
  getWorkspaceMemberIds,
  joinDefaultWorkspace,
  listWorkspacesForUser,
} from '../workspaces'
import {
  blockersForTask,
  claimTask,
  createTask,
  deleteTask,
  getTask,
  listTasks,
  releaseTask,
  updateTask,
} from '../tasks'
import {
  emitTaskStatusChange,
  TASK_STATUS_CHANGED,
  type TaskStatusChangePayload,
} from '../taskHooks'
import { canViewTask } from '../taskAccess'

/** GraphQL resolver 的最小参数类型。 */
interface TasksArgs {
  status?: TaskListQuery['status']
  bucket?: TaskListQuery['bucket']
  view?: string
  today?: string
}

interface UpdateTaskInput extends TaskPatch {
  id: string
  expectedVersion?: number | null
}

type TaskChangeType = 'CREATED' | 'UPDATED' | 'DELETED' | 'CLAIMED' | 'RELEASED'
type ActivityChangeType =
  | 'MEMO_CREATED'
  | 'MEMO_UPDATED'
  | 'SUBMISSION_CREATED'
  | 'REVIEW_CREATED'
  | 'ACTIVITY_DELETED'

interface TaskChangePayload {
  workspaceId: string
  type: TaskChangeType
  task: Task
}

interface ActivityChangePayload {
  workspaceId: string
  type: ActivityChangeType
  taskId: string
  /** 内部过滤用：任务快照（不暴露到 GraphQL schema）。 */
  task: Task | null
  activity: TaskActivity
}

interface WorkspaceOrgChangePayload {
  workspaceId: string
  org: WorkspaceOrganization
}

const TASK_CHANGED = 'TASK_CHANGED'
const ACTIVITY_CHANGED = 'ACTIVITY_CHANGED'
const WORKSPACE_ORG_CHANGED = 'WORKSPACE_ORG_CHANGED'

/** 受保护字段必须已登录（Human）；否则返回 GraphQL UNAUTHENTICATED 错误。 */
function requireUser(context: GraphQLContext): PublicUser {
  if (context.user === null) {
    throw new GraphQLError('请先登录', { extensions: { code: 'UNAUTHENTICATED' } })
  }
  return context.user
}

/** 数据访问允许 Human 会话或 Agent Bearer Token；Agent 必须拥有所需 scope。 */
function requirePrincipal(
  context: GraphQLContext,
  scope?: AgentScope,
): { id: string; kind: 'human' | 'agent' } {
  if (context.user !== null) return { id: context.user.id, kind: 'human' }
  if (context.agent !== null) {
    if (scope !== undefined && !context.agent.scopes.includes(scope)) {
      throw new GraphQLError(`Agent Token 缺少权限：${scope}`, {
        extensions: { code: 'FORBIDDEN', requiredScope: scope },
      })
    }
    return { id: context.agent.id, kind: 'agent' }
  }
  throw new GraphQLError('请先登录或提供有效的 Agent Token', {
    extensions: { code: 'UNAUTHENTICATED' },
  })
}

/** 认证操作只能走 HTTP 请求（需要写 Set-Cookie）。 */
function requireHttp(context: GraphQLContext): {
  req: NonNullable<GraphQLContext['req']>
  res: NonNullable<GraphQLContext['res']>
} {
  if (context.req === null || context.res === null) {
    throw new GraphQLError('认证操作仅支持 HTTP 请求')
  }
  return { req: context.req, res: context.res }
}

/** 读取当前工作区组织信息并发布变更事件。 */
async function publishWorkspaceOrgChange(): Promise<void> {
  const org = await getWorkspaceOrg()
  publish(WORKSPACE_ORG_CHANGED, {
    workspaceId: org.workspaceId,
    org,
  } satisfies WorkspaceOrgChangePayload)
}

/** 读取并校验任务可见性；不可见时按 FORBIDDEN 处理。 */
async function requireVisibleTask(id: string, context: GraphQLContext): Promise<Task> {
  const task = await getTask(id)
  if (!task || !canViewTask(task, context)) {
    throw new GraphQLError('任务不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
  }
  return task
}

/** 发布任务变更事件（附带工作区与动态阻塞数，供订阅端过滤与字段解析）。 */
async function publishTaskChange(type: TaskChangeType, task: Task): Promise<void> {
  const { workspaceId } = await workspaceInfo()
  const blockers =
    typeof task.blockers === 'number' ? task.blockers : await blockersForTask(task)
  publish(TASK_CHANGED, {
    workspaceId,
    type,
    task: { ...task, blockers },
  } satisfies TaskChangePayload)
}

/** 读取最新协作记录并发布活动变更事件。 */
async function publishActivityChange(type: ActivityChangeType, taskId: string): Promise<void> {
  const { workspaceId } = await workspaceInfo()
  const [activity, task] = await Promise.all([listActivity(taskId), getTask(taskId)])
  publish(ACTIVITY_CHANGED, {
    workspaceId,
    type,
    taskId,
    task,
    activity,
  } satisfies ActivityChangePayload)
}

/** 把 GraphQL 入参转成领域查询条件。 */
function toListQuery(args: TasksArgs): TaskListQuery {
  return {
    status: args.status,
    bucket: args.bucket,
    view: args.view as TaskListQuery['view'],
    today: args.today,
  }
}

export const resolvers = {
  Upload: GraphQLUpload,
  ContextEntry: {
    // 领域层的 'task-note' 映射为合法 GraphQL 枚举值 task_note。
    kind: (entry: { kind: string }) =>
      entry.kind === 'task-note' ? 'task_note' : entry.kind,
  },
  Task: {
    blockers: (task: Task) =>
      typeof task.blockers === 'number' ? task.blockers : blockersForTask(task),
  },
  Query: {
    me: (_parent: unknown, _args: unknown, context: GraphQLContext) => context.user,
    users: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const [allUsers, memberIds] = await Promise.all([
        listUsers(),
        getWorkspaceMemberIds(context.workspaceId),
      ])
      return allUsers.filter((user) => memberIds.includes(user.id))
    },
    agents: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requireUser(context)
      return listAgents()
    },
    myWorkspaces: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const user = requireUser(context)
      const records = await listWorkspacesForUser(user.id)
      return records.map((record) => ({
        id: record.id,
        name: record.name,
        isDefault: record.isDefault,
        ownerId: record.ownerId,
        createdAt: record.createdAt,
      }))
    },
    workspaceOrg: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return getWorkspaceOrg()
    },
    tasks: async (_parent: unknown, args: TasksArgs, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      const tasks = await listTasks(toListQuery(args))
      return tasks.filter((task) => canViewTask(task, context))
    },
    task: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      const task = await getTask(args.id)
      return task !== null && canViewTask(task, context) ? task : null
    },
    activity: async (_parent: unknown, args: { taskId: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      await requireVisibleTask(args.taskId, context)
      return listActivity(args.taskId)
    },
    memoBody: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      const taskId = await activityTaskId('memo', args.id)
      if (taskId === null) throw new Error('备忘录不存在或已被删除')
      await requireVisibleTask(taskId, context)
      return readMemoBody(args.id)
    },
    reviewBody: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      const taskId = await activityTaskId('review', args.id)
      if (taskId === null) throw new Error('评论不存在或已被删除')
      await requireVisibleTask(taskId, context)
      return readReviewBody(args.id)
    },
    workspace: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return workspaceInfo()
    },
    contextMap: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return rebuildContextMap()
    },
    researchReports: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listResearch()
    },
    researchBody: (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return readResearchBody(args.id)
    },
    stages: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      return listStage()
    },
    stageBody: (_parent: unknown, args: { name: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      return readStage(args.name)
    },
    gitTree: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      return gitTree()
    },
    readme: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      return readReadme()
    },
    attachments: async (
      _parent: unknown,
      args: { projectId?: string | null; kind?: 'general' | 'stage' | 'research' | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listAttachments(args.projectId ?? null, args.kind ?? null)
    },
  },
  Mutation: {
    register: async (
      _parent: unknown,
      args: { input: { username: string; password: string; name?: string | null } },
      context: GraphQLContext,
    ) => {
      const { res } = requireHttp(context)
      const user = await register(args.input, res)
      await joinDefaultWorkspace(user.id)
      return { user }
    },
    login: async (
      _parent: unknown,
      args: { input: { username: string; password: string } },
      context: GraphQLContext,
    ) => {
      const { res } = requireHttp(context)
      const user = await login(args.input, res)
      await joinDefaultWorkspace(user.id)
      return { user }
    },
    logout: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const { req, res } = requireHttp(context)
      return logout(req, res)
    },
    createAgentToken: async (
      _parent: unknown,
      args: {
        input: {
          name: string
          modelId?: string | null
          description?: string | null
          scopes?: string[] | null
        }
      },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      return createAgentToken(args.input, user.id)
    },
    revokeAgentToken: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requireUser(context)
      return revokeAgentToken(args.id)
    },
    createTask: async (
      _parent: unknown,
      args: { input: TaskDraft },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const task = await createTask(
        {
          ...args.input,
          // Agent 创建的任务默认工作区可见，避免 reporterId 为空导致创建者不可见。
          visibility: args.input.visibility ?? 'workspace',
        },
        context.user?.id ?? null,
      )
      await publishTaskChange('CREATED', task)
      return task
    },
    updateTask: async (
      _parent: unknown,
      args: { input: UpdateTaskInput },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      const previous = await requireVisibleTask(id, context)
      const task = await updateTask(id, patch, { expectedVersion: expectedVersion ?? undefined })
      if (previous.status !== task.status) {
        await emitTaskStatusChange({
          task,
          from: previous.status,
          to: task.status,
          reason: 'update',
          actor: {
            id: principal.id,
            kind: principal.kind,
            name: context.actor.name || principal.id,
          },
        })
      }
      await publishTaskChange('UPDATED', task)
      return task
    },
    claimTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const previous = await requireVisibleTask(args.id, context)
      const task = await claimTask(args.id, principal.id)
      if (previous.status !== task.status) {
        await emitTaskStatusChange({
          task,
          from: previous.status,
          to: task.status,
          reason: 'claim',
          actor: {
            id: principal.id,
            kind: principal.kind,
            name: context.actor.name || principal.id,
          },
        })
      }
      await publishTaskChange('CLAIMED', task)
      return task
    },
    releaseTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      await requireVisibleTask(args.id, context)
      const task = await releaseTask(args.id, principal.id)
      await publishTaskChange('RELEASED', task)
      return task
    },
    deleteTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const snapshot = await getTask(args.id)
      if (snapshot !== null) {
        if (!canViewTask(snapshot, context)) {
          throw new GraphQLError('任务不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
        }
        await deleteTask(args.id)
        await publishTaskChange('DELETED', snapshot)
      } else {
        await deleteTask(args.id)
      }
      return true
    },
    createMemo: async (
      _parent: unknown,
      args: { input: { taskId: string; title: string; body: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      await requireVisibleTask(args.input.taskId, context)
      const memo = await createMemo({ ...args.input, actor: context.actor })
      await publishActivityChange('MEMO_CREATED', memo.taskId)
      return memo
    },
    updateMemo: async (
      _parent: unknown,
      args: { input: { id: string; title: string; body: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const taskId = await activityTaskId('memo', args.input.id)
      if (taskId === null) throw new Error('备忘录不存在或已被删除')
      await requireVisibleTask(taskId, context)
      const memo = await updateMemo(args.input)
      await publishActivityChange('MEMO_UPDATED', memo.taskId)
      return memo
    },
    createSubmission: async (
      _parent: unknown,
      args: { input: { taskId: string; hash: string; machine: string; note: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      await requireVisibleTask(args.input.taskId, context)
      const submission = await createSubmission({ ...args.input, actor: context.actor })
      await publishActivityChange('SUBMISSION_CREATED', submission.taskId)
      return submission
    },
    createReview: async (
      _parent: unknown,
      args: {
        input: { taskId: string; body: string; kind: 'short' | 'detail'; rating: number }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      await requireVisibleTask(args.input.taskId, context)
      const review = await createReview({ ...args.input, actor: context.actor })
      await publishActivityChange('REVIEW_CREATED', review.taskId)
      return review
    },
    deleteActivity: async (
      _parent: unknown,
      args: { kind: 'memo' | 'submission' | 'review'; id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const ownerTaskId = await activityTaskId(args.kind, args.id)
      if (ownerTaskId === null) throw new Error('协作记录不存在或已被删除')
      await requireVisibleTask(ownerTaskId, context)
      const taskId = await deleteActivity(args.kind, args.id)
      await publishActivityChange('ACTIVITY_DELETED', taskId)
      return true
    },
    createWorkspace: async (
      _parent: unknown,
      args: { input: { name: string } },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      const record = await createWorkspace(args.input, user.id)
      return {
        id: record.id,
        name: record.name,
        isDefault: record.isDefault,
        ownerId: record.ownerId,
        createdAt: record.createdAt,
      }
    },
    addWorkspaceMember: async (
      _parent: unknown,
      args: { workspaceId: string; username: string },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      const target = await findUserByUsername(args.username)
      const record = await addMemberByUsername(args.workspaceId, user.id, target?.id ?? null)
      return {
        id: record.id,
        name: record.name,
        isDefault: record.isDefault,
        ownerId: record.ownerId,
        createdAt: record.createdAt,
      }
    },
    createArea: async (
      _parent: unknown,
      args: { name: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const area = await createArea(args.name)
      await publishWorkspaceOrgChange()
      return area
    },
    createProject: async (
      _parent: unknown,
      args: { input: { name: string; areaId?: string | null; description?: string | null } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const project = await createProject(args.input)
      await publishWorkspaceOrgChange()
      return project
    },
    updateProjectOverview: async (
      _parent: unknown,
      args: { projectId: string; overview: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const project = await updateProjectOverview(args.projectId, args.overview)
      await publishWorkspaceOrgChange()
      return project
    },
    createResearch: (
      _parent: unknown,
      args: { input: { title: string; body: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      return createResearch(args.input)
    },
    uploadAttachment: async (
      _parent: unknown,
      args: {
        projectId: string
        file: Promise<UploadedFile>
        kind?: 'general' | 'stage' | 'research' | null
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const file = await args.file
      return saveAttachment(
        args.projectId,
        file,
        context.actor.name || principal.id,
        args.kind ?? 'general',
      )
    },
    deleteAttachment: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      await deleteAttachment(args.id)
      return true
    },
  },
  Subscription: {
    taskChanged: {
      subscribe: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
        requirePrincipal(context, 'TASKS_READ')
        const source = subscribe<TaskChangePayload>(TASK_CHANGED)
        return filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId && canViewTask(payload.task, context),
        )
      },
      resolve: (payload: TaskChangePayload) => payload,
    },
    taskStatusChanged: {
      subscribe: (
        _parent: unknown,
        args: {
          projectId?: string | null
          from?: string | null
          to?: string | null
          reason?: string | null
        },
        context: GraphQLContext,
      ) => {
        requirePrincipal(context, 'TASKS_READ')
        const source = subscribe<TaskStatusChangePayload>(TASK_STATUS_CHANGED)
        return filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId &&
            canViewTask(payload.task, context) &&
            (args.projectId === undefined ||
              args.projectId === null ||
              payload.projectId === args.projectId) &&
            (args.from === undefined || args.from === null || payload.from === args.from) &&
            (args.to === undefined || args.to === null || payload.to === args.to) &&
            (args.reason === undefined ||
              args.reason === null ||
              payload.reason === args.reason),
        )
      },
      resolve: (payload: TaskStatusChangePayload) => ({
        taskId: payload.taskId,
        projectId: payload.projectId,
        from: payload.from,
        to: payload.to,
        transition: payload.transition,
        reason: payload.reason,
        task: payload.task,
        actorKind: payload.actor.kind,
        actorId: payload.actor.id,
        actorName: payload.actor.name,
        at: payload.at,
      }),
    },
    activityChanged: {
      subscribe: (
        _parent: unknown,
        args: { taskId?: string | null },
        context: GraphQLContext,
      ) => {
        requirePrincipal(context, 'ACTIVITY_READ')
        const source = subscribe<ActivityChangePayload>(ACTIVITY_CHANGED)
        const taskId = args.taskId ?? null
        return filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId &&
            payload.task !== null &&
            canViewTask(payload.task, context) &&
            (taskId === null || payload.taskId === taskId),
        )
      },
      resolve: (payload: ActivityChangePayload) => payload,
    },
    workspaceOrgChanged: {
      subscribe: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
        requirePrincipal(context, 'WORKSPACE_READ')
        const source = subscribe<WorkspaceOrgChangePayload>(WORKSPACE_ORG_CHANGED)
        return filterAsyncIterable(
          source,
          (payload) => payload.workspaceId === context.workspaceId,
        )
      },
      resolve: (payload: WorkspaceOrgChangePayload) => payload.org,
    },
  },
}
