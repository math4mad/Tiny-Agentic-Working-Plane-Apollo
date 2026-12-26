/**
 * Task.team → Agent 角色模板映射（Step C）。
 *
 * - 角色模板来自 `server/agent/config.ts`（plan / coding / test / reviewer / research）；
 * - Task.team 中同名的 `kind = agent` 条目可覆盖：
 *   - `assignee` → 本次运行的 actor.name（协作记录中显示为团队自定义 Agent 名）；
 *   - `modelId` → 模型覆盖（支持 `provider/model`；省略 provider 时自动补默认 provider）。
 * - kind = human 的条目不会覆盖 actor / 模型（仍由角色模板 Agent 执行）。
 */
import type { Task } from '../../src/domain/task'
import {
  AGENT_ROLES,
  DEFAULT_AGENT_PROVIDER,
  getAgentRole,
  getConfiguredDefaultProvider,
  resolveAgentModel,
  type AgentRole,
  type AgentRoleDefinition,
} from './config'

/** 默认流水线顺序（plan → coding → test → reviewer）。 */
export const DEFAULT_TEAM_PIPELINE_ROLES: AgentRole[] = ['plan', 'coding', 'test', 'reviewer']

/** 缺省 provider（用于 Task.team.modelId 只写模型名的场景）。 */
export function defaultModelProvider(): string {
  return (
    process.env.WORKING_PLANE_AGENT_DEFAULT_PROVIDER?.trim() ||
    getConfiguredDefaultProvider() ||
    DEFAULT_AGENT_PROVIDER
  )
}

/** 规范化 Task.team.modelId：已有 `provider/model` 形式原样返回，否则补默认 provider 前缀。 */
export function normalizeTeamModelId(modelId: string | null | undefined): string | null {
  const trimmed = modelId?.trim()
  if (!trimmed) return null
  return trimmed.includes('/') ? trimmed : `${defaultModelProvider()}/${trimmed}`
}

export interface ResolvedTeamAgent extends AgentRoleDefinition {
  /** 模板默认名称（如 plan-agent）。 */
  templateName: string
  /** 运行时实际 actor.name：Task.team 中 agent assignee 优先。 */
  actorName: string
  /** 命中的 Task.team 条目（未配置则为 null）。 */
  teamEntry: Task['team'][number] | null
}

/** 解析某任务上指定角色的运行配置（模板 + Task.team 覆盖）。 */
export function resolveAgentForTask(task: Task, role: AgentRole): ResolvedTeamAgent {
  const template = AGENT_ROLES[role]
  const entry = task.team.find((item) => item.role.trim().toLowerCase() === role) ?? null
  const overrideModel = entry?.kind === 'agent' ? normalizeTeamModelId(entry.modelId) : null
  const model = resolveAgentModel(role, overrideModel)
  const actorName =
    entry !== null && entry.kind === 'agent' && entry.assignee.trim().length > 0
      ? entry.assignee.trim()
      : template.name
  return {
    ...getAgentRole(role, model),
    templateName: template.name,
    actorName,
    teamEntry: entry,
  }
}

/** 解析无任务卡的项目对话角色：使用模板默认 actor 名与模型，不受 Task.team 覆盖。 */
export function resolveDefaultAgent(role: AgentRole): ResolvedTeamAgent {
  const template = AGENT_ROLES[role]
  const model = resolveAgentModel(role, null)
  return {
    ...getAgentRole(role, model),
    templateName: template.name,
    actorName: template.name,
    teamEntry: null,
  }
}

/** 依据 Task.team 推导默认流水线角色顺序；team 为空或没有可识别角色时回退到四级默认流水线。 */
export function resolveTeamPipelineRoles(task: Task): AgentRole[] {
  const teamRoles = new Set<AgentRole>()
  for (const item of task.team) {
    const role = item.role.trim().toLowerCase()
    if (Object.prototype.hasOwnProperty.call(AGENT_ROLES, role)) teamRoles.add(role as AgentRole)
  }
  if (teamRoles.size === 0) return [...DEFAULT_TEAM_PIPELINE_ROLES]
  const ordered = DEFAULT_TEAM_PIPELINE_ROLES.filter((role) => teamRoles.has(role))
  if (ordered.length > 0) return ordered
  // team 里只有 research 等非默认流水线角色时，按 team 声明顺序保留
  return [...teamRoles]
}
