/**
 * 多角色 Team 流程串联：在同一个任务上依次运行 plan → coding → test → reviewer。
 *
 * 每一步都通过 `runAgent` 重新装配上下文，因此后一角色能读取前一角色写入的
 * Memo / Submission / Review；Task.team 用来决定 actor 名称与模型覆盖。
 */
import { getExpertById } from '../experts'
import { getTask } from '../tasks'
import { getWorkspaceOrg } from '../workspaceOrg'
import type { AgentRole } from './config'
import { runAgent, type AgentRunResult } from './runtime'
import { DEFAULT_TEAM_PIPELINE_ROLES, resolveTeamPipelineRoles } from './team'

export interface RunTeamPipelineInput {
  taskId?: string | null
  projectId?: string | null
  /** 可选：显式指定角色顺序；省略时按 Task.team（仅含可识别角色）或默认 plan→coding→test→reviewer。 */
  roles?: AgentRole[] | null
  extraInstructions?: string | null
  /** 可选：使用工作区专家配置运行；指定时角色只能是专家 baseRole。 */
  expertId?: string | null
  initiatedByAgentId?: string | null
  triggerUserId?: string | null
}

export interface TeamPipelineResult {
  taskId: string
  roles: AgentRole[]
  runs: AgentRunResult[]
}

/** 依次执行多个角色；任一角色失败即以带角色名的错误终止。 */
export async function runTeamPipeline(input: RunTeamPipelineInput): Promise<TeamPipelineResult> {
  const hasTask = input.taskId !== undefined && input.taskId !== null && input.taskId.length > 0
  let task: Awaited<ReturnType<typeof getTask>> = null
  let targetTaskId: string
  if (hasTask && input.taskId !== undefined && input.taskId !== null) {
    task = await getTask(input.taskId)
    if (task === null) throw new Error('任务不存在或无权访问')
    targetTaskId = task.id
  } else if (
    input.projectId !== undefined &&
    input.projectId !== null &&
    input.projectId.length > 0
  ) {
    const org = await getWorkspaceOrg()
    const project = org.projects.find((item) => item.id === input.projectId) ?? null
    if (project === null) throw new Error('项目不存在或无权访问')
    targetTaskId = `project:${project.id}`
  } else {
    throw new Error('缺少任务或项目')
  }

  const expertId =
    input.expertId !== undefined && input.expertId !== null && input.expertId.length > 0
      ? input.expertId
      : null
  let roles: AgentRole[]
  if (expertId !== null) {
    const expert = await getExpertById(expertId)
    if (expert === null) throw new Error('专家不存在或已被删除')
    if (!expert.enabled) throw new Error('专家已停用，无法用于新的运行')
    if (input.roles !== undefined && input.roles !== null && input.roles.length > 0) {
      const requested = [...new Set(input.roles)]
      if (requested.length !== 1 || requested[0] !== expert.baseRole) {
        throw new Error(
          `指定专家时运行角色只能是专家基础角色 ${expert.baseRole}，不能运行：${requested.join(', ')}`,
        )
      }
    }
    roles = [expert.baseRole]
  } else {
    roles = input.roles !== undefined && input.roles !== null && input.roles.length > 0
      ? [...new Set(input.roles)]
      : task !== null
        ? resolveTeamPipelineRoles(task)
        : [...DEFAULT_TEAM_PIPELINE_ROLES]
  }
  if (roles.length === 0) throw new Error('没有可执行的 Agent 角色')

  const runs: AgentRunResult[] = []
  for (const role of roles) {
    try {
      const result = await runAgent({
        taskId: task?.id ?? null,
        projectId: task === null ? input.projectId : null,
        role,
        extraInstructions: input.extraInstructions ?? null,
        expertId,
        initiatedByAgentId: input.initiatedByAgentId ?? null,
        triggerUserId: input.triggerUserId ?? null,
      })
      runs.push(result)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      throw new Error(`角色 ${role} 运行失败：${message}`)
    }
  }
  return { taskId: targetTaskId, roles, runs }
}
