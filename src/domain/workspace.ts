/**
 * 工作区模型：Area 聚合项目，Project 聚合任务卡。
 *
 * 这里只放纯函数与类型；持久化在 `store/workspaceSlice.ts`。
 */
import { sortTasks, isOverdue, type Task, type TaskStatus } from './task'
import type { EstimateSystem } from './estimate'
import type { ProjectOpenCodeUsage } from './opencodeUsage'
import type { ProjectBranchMeta, ProjectKind } from './projectBranch'

/** Area 标识。 */
export type AreaId = string

/** 项目标识。 */
export type ProjectId = string

/** 项目分组（类似 Things 的 Area）。 */
export interface Area {
  id: AreaId
  name: string
  createdAt: string
}

/** 项目：任务卡的归属容器，拥有独立主页与看板。 */
export interface Project {
  id: ProjectId
  name: string
  areaId: AreaId | null
  description: string
  /** Overview 页签「项目概览文字」的 Markdown 内容（所有工作区成员共享）。 */
  overview: string
  /** 项目级可选 Estimate 估算系统（none 表示关闭，默认）。 */
  estimateSystem: EstimateSystem
  /** 项目类型：main 主线项目（默认）或 branch 项目分支。 */
  kind: ProjectKind
  /** 分支项目所属的 main 项目 id；main 项目为 null。 */
  parentProjectId: ProjectId | null
  /** 分支元信息（base revision / 状态 / 用途等）；main 项目为 null。 */
  branch: ProjectBranchMeta | null
  /** OpenCode Go 月度剩余用量（由 Recurring Task 定时同步；无数据时为 null）。 */
  opencodeUsage?: ProjectOpenCodeUsage | null
  createdAt: string
}

/** 工作区状态：Area 与 Project 的集合。 */
export interface WorkspaceState {
  /** 工作区标识（服务端 WorkspaceInfo.workspaceId），用于把 Task URI 限定到具体数据源。 */
  workspaceId: string
  areas: Area[]
  projects: Project[]
}

/** 服务端返回的工作区组织信息（工作区名称 + Area + Project），按工作区数据目录存储。 */
export interface WorkspaceOrganization extends WorkspaceState {
  workspaceId: string
  name: string
}

/** 标签统计项。 */
export interface TagCount {
  tag: string
  count: number
}

/** 项目主页顶部的摘要指标。 */
export interface ProjectSummary {
  total: number
  todo: number
  inProgress: number
  review: number
  pending: number
  done: number
  overdue: number
  highPriority: number
  tags: TagCount[]
}

/** 某项目下的全部任务。 */
export function tasksForProject(tasks: readonly Task[], projectId: ProjectId): Task[] {
  return tasks.filter((task) => task.projectId === projectId)
}

/** 按状态分组，供看板四列（待办 / 进行中 / 待评审 / 已完成）使用。 */
export function groupTasksByStatus(tasks: readonly Task[]): Record<TaskStatus, Task[]> {
  const groups: Record<TaskStatus, Task[]> = {
    open: [],
    in_progress: [],
    review: [],
    completed: [],
  }
  for (const task of tasks) groups[task.status].push(task)
  return {
    open: sortTasks(groups.open),
    in_progress: sortTasks(groups.in_progress),
    review: sortTasks(groups.review),
    completed: sortTasks(groups.completed),
  }
}

/** 汇总项目指标与标签分布。 */
export function summarizeProject(tasks: readonly Task[], now: Date = new Date()): ProjectSummary {
  const tagCounts = new Map<string, number>()
  let todo = 0
  let inProgress = 0
  let review = 0
  let pending = 0
  let done = 0
  let overdue = 0
  let highPriority = 0

  for (const task of tasks) {
    const isPending = task.status !== 'completed' && task.bucket === 'pending'
    if (isPending) pending += 1
    if (task.status === 'open' && !isPending) todo += 1
    if (task.status === 'in_progress' && !isPending) inProgress += 1
    if (task.status === 'review' && !isPending) review += 1
    if (task.status === 'completed') done += 1
    if (isOverdue(task, now)) overdue += 1
    if (task.priority === 'high' && task.status !== 'completed' && !isPending) highPriority += 1
    for (const tag of task.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  }

  const tags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, 6)

  return { total: tasks.length, todo, inProgress, review, pending, done, overdue, highPriority, tags }
}
