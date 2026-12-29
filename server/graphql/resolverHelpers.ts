/**
 * GraphQL resolver 共用辅助：鉴权、可见性校验、变更事件发布与列表查询映射。
 */
import { GraphQLError } from 'graphql'
import type { TaskActivity } from '../../src/domain/activity'
import type { Task, TaskPatch } from '../../src/domain/task'
import type { TaskComment } from '../../src/domain/taskComment'
import type { WorkspaceOrganization } from '../../src/domain/workspace'
import type { TaskListQuery } from '../../src/shared/taskApi'
import type { AgentScope } from '../agents'
import type { PublicUser, UserRole } from '../auth'
import type { GraphQLContext } from '../context'
import { canManageWorkspace, getWorkspaceRecord } from '../workspaces'
import { listActivity } from '../activity'
import { publish } from '../pubsub'
import { getWorkspaceOrg } from '../workspaceOrg'
import { workspaceInfo } from '../storage'
import { blockersForTask, getTask } from '../tasks'
import { canViewTask } from '../taskAccess'
import {
  ensureProjectAccess,
  requireProjectCapability,
} from '../projectMembers'
import type { ProjectCapability } from '../../src/domain/projectAccess'

/** GraphQL resolver 的最小参数类型。 */
export interface TasksArgs {
  status?: TaskListQuery['status']
  bucket?: TaskListQuery['bucket']
  view?: string
  today?: string
}

export interface UpdateTaskInput extends TaskPatch {
  id: string
  expectedVersion?: number | null
}

export type TaskChangeType = 'CREATED' | 'UPDATED' | 'DELETED' | 'CLAIMED' | 'RELEASED'
export type ActivityChangeType =
  | 'MEMO_CREATED'
  | 'MEMO_UPDATED'
  | 'SUBMISSION_CREATED'
  | 'REVIEW_CREATED'
  | 'ACCEPTANCE_CREATED'
  | 'ACTIVITY_DELETED'

export interface TaskChangePayload {
  workspaceId: string
  type: TaskChangeType
  task: Task
}

export interface ActivityChangePayload {
  workspaceId: string
  type: ActivityChangeType
  taskId: string
  /** 内部过滤用：任务快照（不暴露到 GraphQL schema）。 */
  task: Task | null
  activity: TaskActivity
}

export interface WorkspaceOrgChangePayload {
  workspaceId: string
  org: WorkspaceOrganization
}

export type TaskCommentChangeType = 'CREATED' | 'UPDATED' | 'DELETED'

export interface TaskCommentChangePayload {
  workspaceId: string
  type: TaskCommentChangeType
  taskId: string
  comment: TaskComment
  /** 内部过滤用：任务快照（不暴露到 GraphQL schema）。 */
  task: Task | null
  at: string
}

export const TASK_CHANGED = 'TASK_CHANGED'
export const ACTIVITY_CHANGED = 'ACTIVITY_CHANGED'
export const TASK_COMMENT_CHANGED = 'TASK_COMMENT_CHANGED'
export const WORKSPACE_ORG_CHANGED = 'WORKSPACE_ORG_CHANGED'

/** 受保护字段必须已登录（Human）；否则返回 GraphQL UNAUTHENTICATED 错误。 */
export function requireUser(context: GraphQLContext): PublicUser {
  if (context.user === null) {
    throw new GraphQLError('请先登录', { extensions: { code: 'UNAUTHENTICATED' } })
  }
  return context.user
}

/** 是否拥有实例管理权限（实例所有者或实例管理员）。 */
export function isInstanceAdminRole(role: UserRole | null | undefined): boolean {
  return role === 'instance_owner' || role === 'instance_admin'
}

/** 是否拥有实例管理权限（对象形式）。 */
export function isInstanceAdminUser(user: { role?: UserRole | null } | null | undefined): boolean {
  return isInstanceAdminRole(user?.role)
}

/**
 * 要求已认证的有效 Human 账号（不要求是当前工作区成员）。
 * Agent Token 永远不具备管理能力。
 */
export function requireAccount(context: GraphQLContext): PublicUser {
  if (context.account === null) {
    if (context.agent !== null) {
      throw new GraphQLError('Agent Token 不具备管理权限', { extensions: { code: 'FORBIDDEN' } })
    }
    throw new GraphQLError('请先登录', { extensions: { code: 'UNAUTHENTICATED' } })
  }
  return context.account
}

/** 要求实例管理员（instance_owner 或 instance_admin）。 */
export function requireInstanceAdmin(context: GraphQLContext): PublicUser {
  const account = requireAccount(context)
  if (!isInstanceAdminRole(account.role)) {
    throw new GraphQLError('需要实例管理员权限', { extensions: { code: 'FORBIDDEN' } })
  }
  return account
}

/** 要求实例所有者（instance_owner）。 */
export function requireInstanceOwner(context: GraphQLContext): PublicUser {
  const account = requireAccount(context)
  if (account.role !== 'instance_owner') {
    throw new GraphQLError('需要实例所有者权限', { extensions: { code: 'FORBIDDEN' } })
  }
  return account
}

/** 要求当前工作区的所有者 / 管理员（Human 账号）。 */
export async function requireWorkspaceManager(context: GraphQLContext): Promise<PublicUser> {
  const account = requireAccount(context)
  const record = await getWorkspaceRecord(context.workspaceId)
  if (!record || !canManageWorkspace(record, account.id)) {
    throw new GraphQLError('只有工作区所有者或管理员可以执行该操作', {
      extensions: { code: 'FORBIDDEN' },
    })
  }
  return account
}

/** 允许当前工作区所有者 / 管理员，或实例所有者 / 管理员查看。 */
export async function requireWorkspaceAdminView(context: GraphQLContext): Promise<PublicUser> {
  const account = requireAccount(context)
  if (isInstanceAdminRole(account.role)) return account
  const record = await getWorkspaceRecord(context.workspaceId)
  if (!record || !canManageWorkspace(record, account.id)) {
    throw new GraphQLError('只有工作区所有者、管理员或实例管理员可以查看', {
      extensions: { code: 'FORBIDDEN' },
    })
  }
  return account
}

/** 数据访问允许 Human 会话或 Agent Bearer Token；Agent 必须拥有所需 scope。 */
export function requirePrincipal(
  context: GraphQLContext,
  scope?: AgentScope,
): { id: string; kind: 'human' | 'agent' } {
  if (context.user !== null) return { id: context.user.id, kind: 'human' }
  if (context.agent !== null) {
    if (context.agent.readOnly === true && scope !== undefined && scope.endsWith('_WRITE')) {
      throw new GraphQLError('只读 Agent Token 不能执行写操作', {
        extensions: { code: 'FORBIDDEN', requiredScope: scope },
      })
    }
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
export function requireHttp(context: GraphQLContext): {
  req: NonNullable<GraphQLContext['req']>
  res: NonNullable<GraphQLContext['res']>
} {
  if (context.req === null || context.res === null) {
    throw new GraphQLError('认证操作仅支持 HTTP 请求')
  }
  return { req: context.req, res: context.res }
}

/** 读取当前工作区组织信息并发布变更事件。 */
export async function publishWorkspaceOrgChange(): Promise<void> {
  const org = await getWorkspaceOrg()
  publish(WORKSPACE_ORG_CHANGED, {
    workspaceId: org.workspaceId,
    org,
  } satisfies WorkspaceOrgChangePayload)
}

/** 读取并校验任务可见性；不可见时按 FORBIDDEN 处理。 */
export async function requireVisibleTask(id: string, context: GraphQLContext): Promise<Task> {
  await ensureProjectAccess(context)
  const task = await getTask(id)
  if (!task || !canViewTask(task, context)) {
    throw new GraphQLError('任务不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
  }
  return task
}

/** 校验任务可见且当前主体具备指定项目能力（写任务 / 评论 / 评审 / 验收等）。 */
export async function requireTaskCapability(
  id: string,
  context: GraphQLContext,
  capability: ProjectCapability,
): Promise<Task> {
  const task = await requireVisibleTask(id, context)
  await requireProjectCapability(context, task.projectId, capability)
  return task
}

/** 校验项目存在（项目对话没有任务卡时使用）；Agent Token 受限项目范围。 */
export async function requireVisibleProject(
  projectId: string,
  context?: GraphQLContext,
): Promise<void> {
  if (context !== undefined && context.agent !== null) {
    const allowed = context.agent.allowedProjectIds
    if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(projectId)) {
      throw new GraphQLError('项目不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
    }
  }
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new GraphQLError('项目不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
  }
  if (context !== undefined) {
    await requireProjectCapability(context, projectId, 'view_project')
  }
}

/** 运行目标 id：真实任务 id，或项目直接对话的合成 id `project:<projectId>`。 */
export async function requireVisibleTarget(targetId: string, context: GraphQLContext): Promise<void> {
  if (targetId.startsWith('project:')) {
    await requireVisibleProject(targetId.slice('project:'.length), context)
    return
  }
  await requireVisibleTask(targetId, context)
}

/** 发布任务变更事件（附带工作区与动态阻塞数，供订阅端过滤与字段解析）。 */
export async function publishTaskChange(type: TaskChangeType, task: Task): Promise<void> {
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
export async function publishActivityChange(type: ActivityChangeType, taskId: string): Promise<void> {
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

/** 发布任务评论变更事件（附任务快照，供订阅端做工作区与可见性过滤）。 */
export async function publishTaskCommentChange(
  type: TaskCommentChangeType,
  taskId: string,
  comment: TaskComment,
): Promise<void> {
  const { workspaceId } = await workspaceInfo()
  const task = await getTask(taskId)
  publish(TASK_COMMENT_CHANGED, {
    workspaceId,
    type,
    taskId,
    comment,
    task,
    at: new Date().toISOString(),
  } satisfies TaskCommentChangePayload)
}

/** 把 GraphQL 入参转成领域查询条件。 */
export function toListQuery(args: TasksArgs): TaskListQuery {
  return {
    status: args.status,
    bucket: args.bucket,
    view: args.view as TaskListQuery['view'],
    today: args.today,
  }
}

