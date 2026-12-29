/**
 * Asana 吸纳 P1-8：Portfolio / Program 只读组合视图服务。
 *
 * 所有项目与任务先按当前主体权限过滤，再交给领域纯函数聚合。
 */
import { buildPortfolioReport, type PortfolioReport } from '../src/domain/portfolio'
import type { GraphQLContext } from './context'
import { getInitiative } from './initiatives'
import { listMilestones, listProjectUpdates } from './milestones'
import { ensureProjectAccess, hasProjectCapabilityNow } from './projectMembers'
import { readTasks } from './storage'
import { agentCanAccessProject, canViewTask } from './taskAccess'
import { getWorkspaceOrg } from './workspaceOrg'
import { trackedMinutesMap } from './worklogs'

export interface PortfolioQueryOptions {
  initiativeId?: string | null
  projectIds?: string[] | null
  now?: Date
}

/** 读取当前主体可见的 Portfolio 报告。 */
export async function getPortfolioReport(
  context: GraphQLContext,
  options: PortfolioQueryOptions = {},
): Promise<PortfolioReport> {
  await ensureProjectAccess(context)
  const [org, allTasks, trackedByTask] = await Promise.all([
    getWorkspaceOrg(),
    readTasks(),
    trackedMinutesMap(),
  ])
  const initiativeId = options.initiativeId?.trim() || null
  let initiativeProjectIds: Set<string> | null = null
  if (initiativeId !== null) {
    const initiative = await getInitiative(initiativeId)
    if (initiative === null) throw new Error('Initiative 不存在或无权访问')
    // 与 initiatives 查询一致：无项目关联的 Initiative 对 guest 不可见。
    if (
      initiative.projectIds.length === 0 &&
      context.projectAccess?.hasGuestMembership === true
    ) {
      throw new Error('Initiative 不存在或无权访问')
    }
    for (const projectId of initiative.projectIds) {
      if (
        context.agent !== null &&
        !agentCanAccessProject(context.agent, projectId)
      ) {
        continue
      }
      if (!hasProjectCapabilityNow(context, projectId, 'view_project')) {
        throw new Error('Initiative 不存在或无权访问')
      }
    }
    initiativeProjectIds = new Set(initiative.projectIds)
  }
  const requestedIds = Array.isArray(options.projectIds)
    ? new Set(options.projectIds.filter((id) => typeof id === 'string' && id.length > 0))
    : null
  const visibleProjects = org.projects.filter((project) => {
    if (context.agent !== null && !agentCanAccessProject(context.agent, project.id)) return false
    if (!hasProjectCapabilityNow(context, project.id, 'view_project')) return false
    if (initiativeProjectIds !== null && !initiativeProjectIds.has(project.id)) return false
    if (requestedIds !== null && !requestedIds.has(project.id)) return false
    return true
  })
  const visibleTasks = allTasks.filter((task) => canViewTask(task, context))
  const [updatesByProject, milestonesByProject] = await Promise.all([
    Promise.all(visibleProjects.map((project) => listProjectUpdates(project.id))),
    Promise.all(visibleProjects.map((project) => listMilestones(project.id))),
  ])
  return buildPortfolioReport({
    projects: visibleProjects,
    areas: org.areas,
    tasks: visibleTasks,
    updates: updatesByProject.flat(),
    milestones: milestonesByProject.flat(),
    trackedMinutesByTask: trackedByTask,
    now: options.now,
    initiativeId,
  })
}
