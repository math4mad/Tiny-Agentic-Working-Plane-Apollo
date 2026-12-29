/**
 * 任务访问控制：按用户的任务可见性（workspace / private）。
 *
 * - workspace：工作区成员与 Agent 均可见；
 * - private：Human 仅创建人 / 负责人 / 认领人 / visibleUserIds / Team assignee 匹配者可访问；
 *   Agent 仅在 claimedBy 或 visibleUserIds 命中时可访问。
 */
import type { Task } from '../src/domain/task'
import type { GraphQLContext } from './context'
import { hasProjectCapability, resolveEffectiveProjectRole } from '../src/domain/projectAccess'

/** 权限判断所需的最小主体上下文（当前人类用户或 Agent）。 */
export type AccessContext = Pick<GraphQLContext, 'user' | 'agent' | 'projectAccess'>

/** Agent Token 的项目范围限制是否允许访问某项目；无限制返回 true。 */
export function agentCanAccessProject(
  agent: { allowedProjectIds?: readonly string[] | null } | null,
  projectId: string | null,
): boolean {
  if (agent === null) return true
  const allowed = agent.allowedProjectIds
  if (!Array.isArray(allowed) || allowed.length === 0) return true
  if (projectId === null) return false
  return allowed.includes(projectId)
}

/** 当前请求主体是否可以查看该任务。 */
export function canViewTask(task: Task, context: AccessContext): boolean {
  if (context.agent !== null && !agentCanAccessProject(context.agent, task.projectId)) return false
  if (context.projectAccess !== undefined) {
    const role = resolveEffectiveProjectRole(context.projectAccess, task.projectId)
    if (!hasProjectCapability(role, 'view_task')) return false
  }
  if (task.visibility !== 'private') return true
  if (context.user !== null) {
    const user = context.user
    if (task.reporterId === user.id) return true
    if (task.assigneeId === user.id) return true
    if (task.claimedBy === user.id) return true
    if (task.visibleUserIds.includes(user.id)) return true
    const names = [user.username, user.name]
      .filter((value) => typeof value === 'string' && value.length > 0)
      .map((value) => value.toLowerCase())
    return task.team.some((member) => names.includes(member.assignee.trim().toLowerCase()))
  }
  if (context.agent !== null) {
    const agentId = context.agent.id
    if (task.claimedBy === agentId) return true
    if (task.visibleUserIds.includes(agentId)) return true
    return task.team.some(
      (member) =>
        member.kind === 'agent' &&
        member.assignee.trim().toLowerCase() === context.agent?.name.trim().toLowerCase(),
    )
  }
  return false
}
