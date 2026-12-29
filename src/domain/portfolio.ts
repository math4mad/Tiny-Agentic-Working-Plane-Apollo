/**
 * Asana 吸纳 P1-8：Portfolio / Program 只读组合视图领域纯函数。
 *
 * 输入必须已由服务层按项目可见性 / canViewTask / 项目角色 / Agent 范围过滤；
 * 本文件只负责聚合统计，不产生写入或权限旁路。
 */
import { compareIso, todayIso } from './date'
import type { Milestone, ProjectHealth, ProjectUpdate } from './milestone'
import type { Task } from './task'
import type { Area, Project } from './workspace'
import { parseEstimateMinutes } from './workload'

export interface PortfolioProjectSummary {
  projectId: string
  name: string
  areaId: string | null
  areaName: string | null
  kind: string
  parentProjectId: string | null
  health: ProjectHealth | null
  progressPercent: number
  totalTasks: number
  doneTasks: number
  activeTasks: number
  overdueTasks: number
  highPriorityTasks: number
  milestoneCount: number
  milestonesDone: number
  trackedMinutes: number
  estimateMinutes: number
  loadMinutes: number
  latestUpdateAt: string | null
  latestUpdateBody: string | null
}

export interface PortfolioReport {
  generatedAt: string
  initiativeId: string | null
  projectCount: number
  totalTasks: number
  doneTasks: number
  overdueTasks: number
  totalTrackedMinutes: number
  totalEstimateMinutes: number
  projects: PortfolioProjectSummary[]
}

export interface BuildPortfolioReportInput {
  projects: readonly Project[]
  areas?: readonly Area[]
  tasks: readonly Task[]
  updates: readonly ProjectUpdate[]
  milestones: readonly Milestone[]
  trackedMinutesByTask?: ReadonlyMap<string, number>
  now?: Date
  initiativeId?: string | null
  allowedProjectIds?: ReadonlySet<string> | null
}

/** 聚合跨项目组合指标（纯函数）。 */
export function buildPortfolioReport(input: BuildPortfolioReportInput): PortfolioReport {
  const now = input.now ?? new Date()
  const today = todayIso(now)
  const areaById = new Map((input.areas ?? []).map((area) => [area.id, area.name]))
  const projectIds = new Set(input.projects.map((project) => project.id))
  const tasksByProject = new Map<string, Task[]>()
  for (const task of input.tasks) {
    if (task.projectId === null || !projectIds.has(task.projectId)) continue
    const list = tasksByProject.get(task.projectId)
    if (list) list.push(task)
    else tasksByProject.set(task.projectId, [task])
  }
  const milestonesByProject = new Map<string, Milestone[]>()
  for (const milestone of input.milestones) {
    const list = milestonesByProject.get(milestone.projectId)
    if (list) list.push(milestone)
    else milestonesByProject.set(milestone.projectId, [milestone])
  }
  const latestUpdateByProject = new Map<string, ProjectUpdate>()
  for (const update of input.updates) {
    const current = latestUpdateByProject.get(update.projectId)
    if (current === undefined || update.createdAt > current.createdAt) {
      latestUpdateByProject.set(update.projectId, update)
    }
  }

  const summaries: PortfolioProjectSummary[] = input.projects
    .filter((project) => input.allowedProjectIds == null || input.allowedProjectIds.has(project.id))
    .map((project) => {
      const tasks = tasksByProject.get(project.id) ?? []
      const doneTasks = tasks.filter((task) => task.status === 'completed').length
      const active = tasks.filter((task) => task.status !== 'completed')
      const overdueTasks = active.filter(
        (task) => task.dueDate !== null && compareIso(task.dueDate, today) < 0,
      ).length
      const highPriorityTasks = active.filter((task) => task.priority === 'high').length
      let trackedMinutes = 0
      let estimateMinutes = 0
      for (const task of tasks) {
        trackedMinutes += input.trackedMinutesByTask?.get(task.id) ?? 0
        estimateMinutes += parseEstimateMinutes(task.estimate) ?? 0
      }
      const projectMilestones = milestonesByProject.get(project.id) ?? []
      const milestoneDone = projectMilestones.filter((milestone) => {
        const linked = tasks.filter((task) => task.milestoneId === milestone.id)
        return linked.length > 0 && linked.every((task) => task.status === 'completed')
      }).length
      const latest = latestUpdateByProject.get(project.id) ?? null
      return {
        projectId: project.id,
        name: project.name,
        areaId: project.areaId,
        areaName: project.areaId !== null ? areaById.get(project.areaId) ?? null : null,
        kind: project.kind ?? 'main',
        parentProjectId: project.parentProjectId ?? null,
        health: latest?.health ?? null,
        progressPercent: tasks.length === 0 ? 0 : Math.round((doneTasks / tasks.length) * 100),
        totalTasks: tasks.length,
        doneTasks,
        activeTasks: active.length,
        overdueTasks,
        highPriorityTasks,
        milestoneCount: projectMilestones.length,
        milestonesDone: milestoneDone,
        trackedMinutes,
        estimateMinutes,
        loadMinutes: trackedMinutes + estimateMinutes,
        latestUpdateAt: latest?.createdAt ?? null,
        latestUpdateBody: latest?.body.trim().slice(0, 200) || null,
      }
    })

  summaries.sort((a, b) => {
    const healthRank = (health: ProjectHealth | null): number =>
      health === 'off_track' ? 0 : health === 'at_risk' ? 1 : health === 'on_track' ? 2 : 3
    return (
      healthRank(a.health) - healthRank(b.health) ||
      b.overdueTasks - a.overdueTasks ||
      a.name.localeCompare(b.name)
    )
  })

  return {
    generatedAt: now.toISOString(),
    initiativeId: input.initiativeId ?? null,
    projectCount: summaries.length,
    totalTasks: summaries.reduce((sum, item) => sum + item.totalTasks, 0),
    doneTasks: summaries.reduce((sum, item) => sum + item.doneTasks, 0),
    overdueTasks: summaries.reduce((sum, item) => sum + item.overdueTasks, 0),
    totalTrackedMinutes: summaries.reduce((sum, item) => sum + item.trackedMinutes, 0),
    totalEstimateMinutes: summaries.reduce((sum, item) => sum + item.estimateMinutes, 0),
    projects: summaries,
  }
}
