/**
 * Asana 吸纳 P1-12：项目 / 组合时间线服务（可见性过滤 + 跨项目依赖）。
 */
import { buildTimeline, validateDependencyReschedule, type TimelineReport } from '../src/domain/timeline'
import type { GraphQLContext } from './context'
import { ensureProjectAccess, hasProjectCapabilityNow } from './projectMembers'
import { listMilestones } from './milestones'
import { readTasks } from './storage'
import { agentCanAccessProject, canViewTask } from './taskAccess'
import { getWorkspaceOrg } from './workspaceOrg'

export async function getProjectTimeline(context: GraphQLContext, projectId: string): Promise<TimelineReport> {
  await ensureProjectAccess(context)
  const [tasks, milestones, org] = await Promise.all([readTasks(), listMilestones(projectId), getWorkspaceOrg()])
  const project = org.projects.find((item) => item.id === projectId)
  if (project === undefined) throw new Error('项目不存在或无权访问')
  if (context.agent !== null && !agentCanAccessProject(context.agent, projectId)) {
    throw new Error('项目不存在或无权访问')
  }
  const visibleTasks = tasks.filter((task) => canViewTask(task, context))
  const visibleIds = new Set(visibleTasks.map((task) => task.id))
  const projectTasks = visibleTasks.filter((task) => task.projectId === projectId)
  return buildTimeline({
    tasks: projectTasks,
    allTasks: visibleTasks,
    milestones,
    visibleTaskIds: visibleIds,
  })
}

export async function getPortfolioTimeline(
  context: GraphQLContext,
  projectIds?: string[] | null,
): Promise<TimelineReport> {
  await ensureProjectAccess(context)
  const [tasks, org] = await Promise.all([readTasks(), getWorkspaceOrg()])
  const requested = Array.isArray(projectIds) && projectIds.length > 0 ? new Set(projectIds) : null
  const visibleProjects = org.projects.filter((project) => {
    if (requested !== null && !requested.has(project.id)) return false
    if (context.agent !== null && !agentCanAccessProject(context.agent, project.id)) return false
    return hasProjectCapabilityNow(context, project.id, 'view_project')
  })
  const projectSet = new Set(visibleProjects.map((project) => project.id))
  const visibleTasks = tasks.filter((task) => canViewTask(task, context))
  const visibleIds = new Set(visibleTasks.map((task) => task.id))
  const tasksInPortfolio = visibleTasks.filter((task) => task.projectId !== null && projectSet.has(task.projectId))
  const milestones = (
    await Promise.all(visibleProjects.map((project) => listMilestones(project.id)))
  ).flat()
  return buildTimeline({
    tasks: tasksInPortfolio,
    allTasks: visibleTasks,
    milestones,
    visibleTaskIds: visibleIds,
  })
}

/** 校验并将改期任务返回给 resolver（实际更新由 resolver 调用 updateTask）。 */
export async function checkTaskReschedule(
  context: GraphQLContext,
  taskId: string,
  newDueDate: string | null,
  task: { blockedBy: string[] },
): Promise<void> {
  await ensureProjectAccess(context)
  const tasks = await readTasks()
  const visible = new Set(tasks.filter((item) => canViewTask(item, context)).map((item) => item.id))
  validateDependencyReschedule(
    { ...(tasks.find((item) => item.id === taskId) ?? {}) , blockedBy: task.blockedBy } as never,
    newDueDate,
    tasks,
    visible,
  )
}
