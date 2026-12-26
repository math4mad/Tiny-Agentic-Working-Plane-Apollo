/**
 * GraphQL resolver 共用辅助：鉴权、可见性校验、变更事件发布与列表查询映射。
 */
import { GraphQLError } from 'graphql'
import type { TaskActivity } from '../../src/domain/activity'
import type { Task, TaskPatch } from '../../src/domain/task'
import type { WorkspaceOrganization } from '../../src/domain/workspace'
import type { TaskListQuery } from '../../src/shared/taskApi'
import type { AgentScope } from '../agents'
import type { PublicUser } from '../auth'
import type { GraphQLContext } from '../context'
import { listActivity } from '../activity'
import { publish } from '../pubsub'
import { getWorkspaceOrg } from '../workspaceOrg'
import { workspaceInfo } from '../storage'
import { blockersForTask, getTask } from '../tasks'
import { canViewTask } from '../taskAccess'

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

export const TASK_CHANGED = 'TASK_CHANGED'
export const ACTIVITY_CHANGED = 'ACTIVITY_CHANGED'
export const WORKSPACE_ORG_CHANGED = 'WORKSPACE_ORG_CHANGED'

/** 受保护字段必须已登录（Human）；否则返回 GraphQL UNAUTHENTICATED 错误。 */
export function requireUser(context: GraphQLContext): PublicUser {
  if (context.user === null) {
    throw new GraphQLError('请先登录', { extensions: { code: 'UNAUTHENTICATED' } })
  }
  return context.user
}

/** 数据访问允许 Human 会话或 Agent Bearer Token；Agent 必须拥有所需 scope。 */
export function requirePrincipal(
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
  const task = await getTask(id)
  if (!task || !canViewTask(task, context)) {
    throw new GraphQLError('任务不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
  }
  return task
}

/** 校验项目存在（项目对话没有任务卡时使用）。 */
export async function requireVisibleProject(projectId: string): Promise<void> {
  const org = await getWorkspaceOrg()
  if (!org.projects.some((project) => project.id === projectId)) {
    throw new GraphQLError('项目不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
  }
}

/** 运行目标 id：真实任务 id，或项目直接对话的合成 id `project:<projectId>`。 */
export async function requireVisibleTarget(targetId: string, context: GraphQLContext): Promise<void> {
  if (targetId.startsWith('project:')) {
    await requireVisibleProject(targetId.slice('project:'.length))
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

/** 把 GraphQL 入参转成领域查询条件。 */
export function toListQuery(args: TasksArgs): TaskListQuery {
  return {
    status: args.status,
    bucket: args.bucket,
    view: args.view as TaskListQuery['view'],
    today: args.today,
  }
}

