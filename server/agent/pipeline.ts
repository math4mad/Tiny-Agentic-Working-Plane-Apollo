/**
 * 多角色 Team 流程串联：在同一个任务上依次运行 plan → coding → test → reviewer。
 *
 * 每一步都通过 `runAgent` 重新装配上下文，因此后一角色能读取前一角色写入的
 * Memo / Submission / Review；Task.team 用来决定 actor 名称与模型覆盖。
 */
import { getTask } from '../tasks'
import type { AgentRole } from './config'
import { runAgent, type AgentRunResult } from './runtime'
import { resolveTeamPipelineRoles } from './team'

export interface RunTeamPipelineInput {
  taskId: string
  /** 可选：显式指定角色顺序；省略时按 Task.team（仅含可识别角色）或默认 plan→coding→test→reviewer。 */
  roles?: AgentRole[] | null
  extraInstructions?: string | null
}

export interface TeamPipelineResult {
  taskId: string
  roles: AgentRole[]
  runs: AgentRunResult[]
}

/** 依次执行多个角色；任一角色失败即以带角色名的错误终止。 */
export async function runTeamPipeline(input: RunTeamPipelineInput): Promise<TeamPipelineResult> {
  const task = await getTask(input.taskId)
  if (task === null) throw new Error('任务不存在或无权访问')

  const roles = input.roles !== undefined && input.roles !== null && input.roles.length > 0
    ? [...new Set(input.roles)]
    : resolveTeamPipelineRoles(task)
  if (roles.length === 0) throw new Error('没有可执行的 Agent 角色')

  const runs: AgentRunResult[] = []
  for (const role of roles) {
    try {
      const result = await runAgent({
        taskId: task.id,
        role,
        extraInstructions: input.extraInstructions ?? null,
      })
      runs.push(result)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      throw new Error(`角色 ${role} 运行失败：${message}`)
    }
  }
  return { taskId: task.id, roles, runs }
}
