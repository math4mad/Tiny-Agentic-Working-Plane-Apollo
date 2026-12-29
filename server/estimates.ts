/**
 * 项目级可选 Estimate 估算校验（Plane 吸纳 P1-2b）。
 *
 * - createTask / updateTask / batchUpdateTasks 统一调用；
 * - 项目未启用（estimateSystem=none）时接受空值（清空），但拒绝非空估算；
 * - 更换项目且未显式传 estimate 时自动清空旧估算。
 */
import { validateEstimateValue } from '../src/domain/estimate'
import type { Task, TaskPatch } from '../src/domain/task'
import { getWorkspaceOrg } from './workspaceOrg'

/** 校验并归一化单个任务估算值（projectId 为空时仅允许空值）。 */
export async function resolveTaskEstimate(
  projectId: string | null,
  raw: unknown,
): Promise<string | null> {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error('估算值应为字符串')
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  if (projectId === null || projectId.trim().length === 0) {
    throw new Error('设置 Estimate 前必须先为任务指定项目')
  }
  const org = await getWorkspaceOrg()
  const project = org.projects.find((item) => item.id === projectId)
  if (project === undefined) throw new Error('项目不存在或无权访问')
  const result = validateEstimateValue(project.estimateSystem, trimmed)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

/** updateTask / batchUpdateTasks 的 estimate 预处理。 */
export async function resolveUpdatedTaskEstimate(params: {
  previous: Pick<Task, 'projectId' | 'estimate'>
  nextProjectId: string | null
  patch: Pick<TaskPatch, 'projectId' | 'estimate'>
}): Promise<Pick<TaskPatch, 'estimate'>> {
  const { previous, nextProjectId, patch } = params
  if (patch.estimate !== undefined) {
    return { estimate: await resolveTaskEstimate(nextProjectId, patch.estimate) }
  }
  const projectChanged =
    patch.projectId !== undefined && nextProjectId !== (previous.projectId ?? null)
  if (projectChanged && previous.estimate !== null) {
    return { estimate: null }
  }
  return {}
}
