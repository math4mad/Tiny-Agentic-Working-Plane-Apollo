/**
 * Task.team → Agent 角色模板映射（Step C）。
 *
 * - 角色模板来自 `server/agent/config.ts`（plan / coding / test / reviewer / research）；
 * - Task.team 中同名的 `kind = agent` 条目可覆盖：
 *   - `assignee` → 本次运行的 actor.name（协作记录中显示为团队自定义 Agent 名）；
 *   - `modelId` → 模型覆盖（支持 `provider/model`；省略 provider 时自动补默认 provider）。
 * - kind = human 的条目不会覆盖 actor / 模型（仍由角色模板 Agent 执行）。
 *
 * 校验：
 * - `modelId` 的 provider 必须属于已配置 provider 集合（默认 provider、环境变量 / model-config 默认模型 provider）；
 * - `kind = agent` 的 `assignee` 不得与任何人类账号的 username / name 重名（避免冒充人类）。
 */
import type { Task } from '../../src/domain/task'
import {
  AGENT_ROLES,
  DEFAULT_AGENT_MODELS,
  DEFAULT_AGENT_PROVIDER,
  MODEL_ENV_KEYS,
  getAgentRole,
  getConfiguredDefaultModel,
  getConfiguredDefaultProvider,
  getConfiguredModelProviders,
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

/** 从模型标识中提取 provider（`provider/model` 形式）。 */
export function modelProviderOf(model: string): string | null {
  const slash = model.indexOf('/')
  if (slash <= 0) return null
  return model.slice(0, slash).trim().toLowerCase()
}

/** 当前实例允许使用的模型 provider 集合（默认 provider + 环境变量 / model-config 默认模型 provider）。 */
export function getAllowedModelProviders(): Set<string> {
  const providers = new Set<string>()
  const add = (value: string | null | undefined): void => {
    const provider = value?.trim().toLowerCase()
    if (provider && provider.length > 0) providers.add(provider)
  }
  add(defaultModelProvider())
  add(getConfiguredDefaultProvider())
  for (const provider of getConfiguredModelProviders()) add(provider)
  add(process.env.WORKING_PLANE_AGENT_DEFAULT_PROVIDER)
  add(modelProviderOf(getConfiguredDefaultModel() ?? ''))
  add(modelProviderOf(process.env.WORKING_PLANE_AGENT_MODEL ?? ''))
  for (const role of Object.keys(AGENT_ROLES) as AgentRole[]) {
    add(modelProviderOf(DEFAULT_AGENT_MODELS[role]))
    add(modelProviderOf(process.env[MODEL_ENV_KEYS[role]] ?? ''))
    add(modelProviderOf(resolveAgentModel(role, null)))
  }
  add(DEFAULT_AGENT_PROVIDER)
  return providers
}

/** 规范化 Task.team.modelId：已有 `provider/model` 形式原样返回，否则补默认 provider 前缀。 */
export function normalizeTeamModelId(modelId: string | null | undefined): string | null {
  const trimmed = modelId?.trim()
  if (!trimmed) return null
  return trimmed.includes('/') ? trimmed : `${defaultModelProvider()}/${trimmed}`
}

/**
 * 校验并规范化 Task.team.modelId：
 * - 长度不超过 80；
 * - 必须为 `provider/model` 形式（纯模型名会自动补默认 provider）；
 * - provider 必须属于当前实例已配置的 provider 集合。
 */
export function validateTeamModelId(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  if (trimmed.length > 80) throw new Error('模型标识不能超过 80 个字符')
  const normalized = normalizeTeamModelId(trimmed)
  if (normalized === null) return null
  const slash = normalized.indexOf('/')
  const provider = slash > 0 ? normalized.slice(0, slash).trim().toLowerCase() : ''
  const model = slash > 0 ? normalized.slice(slash + 1).trim() : ''
  if (provider.length === 0 || model.length === 0) {
    throw new Error(`模型标识「${trimmed}」格式非法，应为 provider/model`)
  }
  const allowed = getAllowedModelProviders()
  if (!allowed.has(provider)) {
    throw new Error(
      `模型 provider「${provider}」未配置；可用 provider：${[...allowed].sort().join(' / ')}`,
    )
  }
  return `${provider}/${model}`
}

/** 校验 Task.team 中所有 Agent 条目的模型覆盖是否合法。 */
export function validateTeamModels(
  team: ReadonlyArray<Pick<Task['team'][number], 'role' | 'assignee' | 'kind' | 'modelId'>>,
): void {
  for (const entry of team) {
    if (entry.kind !== 'agent') continue
    validateTeamModelId(entry.modelId)
  }
}

/** 校验 Task.team 中 Agent 显示名不得与人类账号的 username / name 重名（大小写不敏感）。 */
export function assertTeamAssigneesNotHuman(
  team: ReadonlyArray<Pick<Task['team'][number], 'role' | 'assignee' | 'kind'>>,
  humans: ReadonlyArray<{ username: string; name: string }>,
): void {
  const names = new Set<string>()
  for (const human of humans) {
    const username = human.username.trim().toLowerCase()
    if (username.length > 0) names.add(username)
    const name = human.name.trim().toLowerCase()
    if (name.length > 0) names.add(name)
  }
  for (const entry of team) {
    if (entry.kind !== 'agent') continue
    const assignee = entry.assignee.trim()
    if (assignee.length === 0) continue
    if (names.has(assignee.toLowerCase())) {
      throw new Error(`Team 中的 Agent 名称「${assignee}」与人类成员重名，请改用其他名称`)
    }
  }
}

/** 校验任务 Team 输入：模型覆盖 + Agent 显示名。 */
export function validateTeamInput(
  team: ReadonlyArray<Pick<Task['team'][number], 'role' | 'assignee' | 'kind' | 'modelId'>>,
  humans: ReadonlyArray<{ username: string; name: string }>,
): void {
  validateTeamModels(team)
  assertTeamAssigneesNotHuman(team, humans)
}

export interface ResolvedTeamAgent extends AgentRoleDefinition {
  /** 模板默认名称（如 plan-agent）。 */
  templateName: string
  /** 运行时实际 actor.name：Task.team 中 agent assignee 优先。 */
  actorName: string
  /** 命中的 Task.team 条目（未配置则为 null）。 */
  teamEntry: Task['team'][number] | null
  /** 是否由 Task.team 显式覆盖了模型。 */
  hasTaskModelOverride?: boolean
  /** 是否由专家配置显式覆盖了模型（优先级高于 Task.team）。 */
  expertModelOverride?: boolean
}

/** 解析某任务上指定角色的运行配置（模板 + Task.team 覆盖）。 */
export function resolveAgentForTask(task: Task, role: AgentRole): ResolvedTeamAgent {
  const template = AGENT_ROLES[role]
  const entry = task.team.find((item) => item.role.trim().toLowerCase() === role) ?? null
  const overrideModel =
    entry?.kind === 'agent' ? validateTeamModelId(entry.modelId) : null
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
    hasTaskModelOverride: overrideModel !== null,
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
    hasTaskModelOverride: false,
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
