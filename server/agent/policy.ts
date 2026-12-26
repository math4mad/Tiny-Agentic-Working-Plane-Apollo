/**
 * 工作区级 Agent 策略：模型 allowlist、默认 / 角色模型、角色步数上限、禁用角色与工具审批。
 *
 * 存储布局：`<workspace dataDir>/agent-policy.json`。
 * 策略优先级：实例配置（model-config / 环境变量，作为 provider 与审批上限）∩ 工作区策略
 * → Task.team 模型覆盖（仅限工作区 allowlist）→ 生效配置与快照写入运行记录。
 *
 * 审批语义：
 * - 实例 `WORKING_PLANE_AGENT_APPROVED_TOOLS` 始终是放行上限（含 `*`）；
 * - 工作区没有策略文件时保持历史行为：仅由实例环境变量决定；
 * - 工作区策略文件存在时：高风险工具必须同时被实例上限与工作区策略（全局或按角色）放行。
 */
import { join } from 'node:path'
import { appendAuditEvent, auditActorFromUser } from '../audit'
import type { PublicUser } from '../auth'
import { enqueue, getDataDir, readJsonOrNull, readTextOrNull, workspaceInfo, writeTextAtomic } from '../storage'
import { canManageWorkspace, getWorkspaceRecord } from '../workspaces'
import {
  APPROVAL_REQUIRED_TOOLS,
  instanceEnvApprovedTools,
  isToolApproved,
} from './approval'
import {
  AGENT_ROLES,
  ROLE_TEMPLATE_VERSION,
  isAgentRole,
  type AgentRole,
} from './config'
import { validateTeamModelId, type ResolvedTeamAgent } from './team'

/** 工作区 Agent 策略。 */
export interface WorkspaceAgentPolicy {
  /** 模型 allowlist（`provider/model`）；空数组表示不额外限制（继承实例可用模型）。 */
  allowedModels: string[]
  /** 工作区默认模型；null 表示继承实例默认模型。 */
  defaultModel: string | null
  /** 按角色覆盖模型。 */
  roleModels: Partial<Record<AgentRole, string>>
  /** 按角色步数上限（不得超过代码模板上限）。 */
  roleMaxSteps: Partial<Record<AgentRole, number>>
  /** 被禁用的角色。 */
  disabledRoles: AgentRole[]
  /** 工具审批：全局放行列表 + 按角色放行列表（仅对高风险工具生效）。 */
  approval: {
    approvedTools: string[]
    perRole: Partial<Record<AgentRole, string[]>>
  }
}

/** 更新工作区 Agent 策略的入参（省略字段保持不变；null 表示清空）。 */
export interface WorkspaceAgentPolicyInput {
  allowedModels?: readonly string[] | null
  defaultModel?: string | null
  roleModels?: ReadonlyArray<{ role: string; model: string }> | null
  roleMaxSteps?: ReadonlyArray<{ role: string; maxSteps: number }> | null
  disabledRoles?: readonly string[] | null
  approvedTools?: readonly string[] | null
  perRoleApprovedTools?: ReadonlyArray<{ role: string; tools: readonly string[] }> | null
}

/** 生效策略快照（写入 AgentRunRecord.policySnapshot）。 */
export interface EffectivePolicySnapshot {
  roleTemplateVersion: string
  modelSource: 'task_team' | 'expert' | 'workspace_policy' | 'instance_default'
  model: string
  maxSteps: number
  allowedModels: string[]
  approvedTools: string[]
  instanceApprovedTools: string[]
  workspacePolicyActive: boolean
}

export interface EffectiveAgentConfig {
  definition: ResolvedTeamAgent
  policy: WorkspaceAgentPolicy | null
  roleTemplateVersion: string
  modelSource: EffectivePolicySnapshot['modelSource']
  policySnapshot: EffectivePolicySnapshot
}

function policyPath(): string {
  return join(getDataDir(), 'agent-policy.json')
}

export function emptyWorkspaceAgentPolicy(): WorkspaceAgentPolicy {
  return {
    allowedModels: [],
    defaultModel: null,
    roleModels: {},
    roleMaxSteps: {},
    disabledRoles: [],
    approval: { approvedTools: [], perRole: {} },
  }
}

function normalizeToolList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const valid = new Set<string>(APPROVAL_REQUIRED_TOOLS)
  return [
    ...new Set(
      value.filter((item): item is string => typeof item === 'string' && valid.has(item.trim())),
    ),
  ]
}

function normalizeRoleModels(value: unknown): Partial<Record<AgentRole, string>> {
  const result: Partial<Record<AgentRole, string>> = {}
  if (typeof value !== 'object' || value === null) return result
  for (const [role, model] of Object.entries(value as Record<string, unknown>)) {
    if (!isAgentRole(role)) continue
    if (typeof model !== 'string' || model.trim().length === 0) continue
    result[role] = model.trim()
  }
  return result
}

function normalizeRoleSteps(value: unknown): Partial<Record<AgentRole, number>> {
  const result: Partial<Record<AgentRole, number>> = {}
  if (typeof value !== 'object' || value === null) return result
  for (const [role, steps] of Object.entries(value as Record<string, unknown>)) {
    if (!isAgentRole(role)) continue
    if (typeof steps !== 'number' || !Number.isFinite(steps)) continue
    const max = AGENT_ROLES[role].maxSteps
    result[role] = Math.min(Math.max(Math.trunc(steps), 1), max)
  }
  return result
}

function normalizePolicy(value: unknown): WorkspaceAgentPolicy {
  const raw = value as Partial<WorkspaceAgentPolicy> | null
  if (raw === null || typeof raw !== 'object') return emptyWorkspaceAgentPolicy()
  const allowedModels = Array.isArray(raw.allowedModels)
    ? [...new Set(raw.allowedModels.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).map((m) => m.trim()))]
    : []
  const disabledRoles = Array.isArray(raw.disabledRoles)
    ? [...new Set(raw.disabledRoles.filter((r): r is AgentRole => typeof r === 'string' && isAgentRole(r)))]
    : []
  const perRole: Partial<Record<AgentRole, string[]>> = {}
  const rawPerRole = raw.approval?.perRole
  if (typeof rawPerRole === 'object' && rawPerRole !== null) {
    for (const [role, tools] of Object.entries(rawPerRole as Record<string, unknown>)) {
      if (!isAgentRole(role)) continue
      const list = normalizeToolList(tools)
      if (list.length > 0) perRole[role] = list
    }
  }
  return {
    allowedModels,
    defaultModel:
      typeof raw.defaultModel === 'string' && raw.defaultModel.trim().length > 0
        ? raw.defaultModel.trim()
        : null,
    roleModels: normalizeRoleModels(raw.roleModels),
    roleMaxSteps: normalizeRoleSteps(raw.roleMaxSteps),
    disabledRoles,
    approval: {
      approvedTools: normalizeToolList(raw.approval?.approvedTools),
      perRole,
    },
  }
}

/** 读取工作区 Agent 策略状态；文件不存在时 `exists=false`。损坏文件按空策略（fail-closed）处理。 */
export async function getWorkspaceAgentPolicyState(): Promise<{
  exists: boolean
  policy: WorkspaceAgentPolicy
}> {
  const text = await readTextOrNull(policyPath())
  if (text === null) return { exists: false, policy: emptyWorkspaceAgentPolicy() }
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    parsed = null
  }
  return { exists: true, policy: normalizePolicy(parsed) }
}

/** 读取工作区 Agent 策略；没有策略文件返回 null（表示保持历史行为）。 */
export async function getWorkspaceAgentPolicy(): Promise<WorkspaceAgentPolicy | null> {
  const state = await getWorkspaceAgentPolicyState()
  return state.exists ? state.policy : null
}

function validateModelInAllowlist(
  model: string,
  allowedModels: readonly string[],
  label: string,
): string {
  const normalized = validateTeamModelId(model)
  if (normalized === null) throw new Error(`${label} 模型不能为空`)
  if (allowedModels.length > 0 && !allowedModels.includes(normalized)) {
    throw new Error(`${label} 模型「${normalized}」不在工作区模型 allowlist 中`)
  }
  return normalized
}

function validateToolName(tool: string): string {
  const trimmed = tool.trim()
  if (!APPROVAL_REQUIRED_TOOLS.has(trimmed)) {
    throw new Error(`未知的高风险工具：${trimmed}（可用：${[...APPROVAL_REQUIRED_TOOLS].join(' / ')}）`)
  }
  return trimmed
}

function validateRole(raw: string): AgentRole {
  const role = raw.trim().toLowerCase()
  if (!isAgentRole(role)) {
    throw new Error(`未知 Agent 角色：${raw}（可用：${Object.keys(AGENT_ROLES).join(' / ')}）`)
  }
  return role
}

/** 更新当前工作区 Agent 策略（仅工作区所有者 / 管理员）；写审计日志。 */
export async function updateWorkspaceAgentPolicy(
  actor: PublicUser,
  input: WorkspaceAgentPolicyInput,
): Promise<WorkspaceAgentPolicy> {
  const { workspaceId } = await workspaceInfo()
  const record = await getWorkspaceRecord(workspaceId)
  if (!record) throw new Error('工作区不存在')
  if (!canManageWorkspace(record, actor.id)) {
    throw new Error('只有工作区所有者或管理员可以修改 Agent 策略')
  }

  const next = await enqueue(async () => {
    const current = (await getWorkspaceAgentPolicyState()).policy

    let allowedModels = current.allowedModels
    if (input.allowedModels !== undefined) {
      const rawList = input.allowedModels ?? []
      const validated: string[] = []
      for (const raw of rawList) {
        const normalized = validateTeamModelId(raw)
        if (normalized !== null && !validated.includes(normalized)) validated.push(normalized)
      }
      allowedModels = validated
    }

    let defaultModel = current.defaultModel
    if (input.defaultModel !== undefined) {
      defaultModel =
        input.defaultModel === null || input.defaultModel.trim().length === 0
          ? null
          : validateModelInAllowlist(input.defaultModel, allowedModels, '默认')
    } else if (defaultModel !== null) {
      defaultModel = validateModelInAllowlist(defaultModel, allowedModels, '默认')
    }

    let roleModels = current.roleModels
    if (input.roleModels !== undefined) {
      const map: Partial<Record<AgentRole, string>> = {}
      for (const entry of input.roleModels ?? []) {
        const role = validateRole(entry.role)
        map[role] = validateModelInAllowlist(entry.model, allowedModels, `${role} 角色`)
      }
      roleModels = map
    } else {
      const revalidated: Partial<Record<AgentRole, string>> = {}
      for (const [role, model] of Object.entries(roleModels) as Array<[AgentRole, string]>) {
        revalidated[role] = validateModelInAllowlist(model, allowedModels, `${role} 角色`)
      }
      roleModels = revalidated
    }

    let roleMaxSteps = current.roleMaxSteps
    if (input.roleMaxSteps !== undefined) {
      const map: Partial<Record<AgentRole, number>> = {}
      for (const entry of input.roleMaxSteps ?? []) {
        const role = validateRole(entry.role)
        const max = AGENT_ROLES[role].maxSteps
        if (!Number.isInteger(entry.maxSteps) || entry.maxSteps < 1 || entry.maxSteps > max) {
          throw new Error(`${role} 角色步数上限必须在 1–${max} 之间`)
        }
        map[role] = entry.maxSteps
      }
      roleMaxSteps = map
    }

    let disabledRoles = current.disabledRoles
    if (input.disabledRoles !== undefined) {
      const list: AgentRole[] = []
      for (const raw of input.disabledRoles ?? []) {
        const role = validateRole(raw)
        if (!list.includes(role)) list.push(role)
      }
      disabledRoles = list
    }

    let approvedTools = current.approval.approvedTools
    if (input.approvedTools !== undefined) {
      const list: string[] = []
      for (const raw of input.approvedTools ?? []) {
        const tool = validateToolName(raw)
        if (!list.includes(tool)) list.push(tool)
      }
      approvedTools = list
    }

    let perRole = current.approval.perRole
    if (input.perRoleApprovedTools !== undefined) {
      const map: Partial<Record<AgentRole, string[]>> = {}
      for (const entry of input.perRoleApprovedTools ?? []) {
        const role = validateRole(entry.role)
        const tools: string[] = []
        for (const raw of entry.tools) {
          const tool = validateToolName(raw)
          if (!tools.includes(tool)) tools.push(tool)
        }
        if (tools.length > 0) map[role] = tools
      }
      perRole = map
    }

    const merged: WorkspaceAgentPolicy = {
      allowedModels,
      defaultModel,
      roleModels,
      roleMaxSteps,
      disabledRoles,
      approval: { approvedTools, perRole },
    }
    await writeTextAtomic(policyPath(), `${JSON.stringify(merged, null, 2)}\n`)
    return merged
  })

  await appendAuditEvent({
    actor: auditActorFromUser(actor),
    action: 'workspace.agent_policy_updated',
    targetType: 'workspace_policy',
    targetId: workspaceId,
    workspaceId,
    detail: [
      `allowedModels=${next.allowedModels.join(',') || '(inherit)'}`,
      `defaultModel=${next.defaultModel ?? '(inherit)'}`,
      `disabledRoles=${next.disabledRoles.join(',') || '(none)'}`,
      `approvedTools=${next.approval.approvedTools.join(',') || '(none)'}`,
    ].join('; '),
  })
  return next
}

/** 计算某角色在当前工作区策略下实际生效的高风险工具放行列表。 */
export function effectiveApprovedToolsForRole(
  policy: WorkspaceAgentPolicy | null | undefined,
  role: string | null | undefined,
): string[] {
  const result: string[] = []
  for (const tool of APPROVAL_REQUIRED_TOOLS) {
    if (isToolApproved(tool, { role, policy: policy ?? null })) result.push(tool)
  }
  return result.sort()
}

/**
 * 将工作区策略与实例默认配置合并到 Task.team / 模板解析结果上，得到本次运行的生效配置。
 * 抛出错误表示策略禁止本次运行（禁用角色、模型不在 allowlist 等）。
 */
export function resolveEffectiveAgentConfig(
  base: ResolvedTeamAgent,
  policy: WorkspaceAgentPolicy | null,
): EffectiveAgentConfig {
  const role = base.role
  if (policy !== null) {
    if (policy.disabledRoles.includes(role)) {
      throw new Error(`工作区已禁用 ${role} 角色 Agent`)
    }
    if (policy.roleMaxSteps[role] !== undefined && !Number.isInteger(policy.roleMaxSteps[role])) {
      // 防御性忽略损坏值（normalizePolicy 已截断为整数）
    }
  }

  const allowed = policy?.allowedModels ?? []
  let model = base.model
  let modelSource: EffectivePolicySnapshot['modelSource'] = 'instance_default'

  if (base.expertModelOverride === true) {
    const normalized = validateTeamModelId(base.model)
    if (normalized === null) throw new Error('专家模型标识不能为空')
    if (allowed.length > 0 && !allowed.includes(normalized)) {
      throw new Error(`模型「${normalized}」不在工作区模型 allowlist 中`)
    }
    model = normalized
    modelSource = 'expert'
  } else if (base.hasTaskModelOverride === true) {
    const normalized = validateTeamModelId(base.model)
    if (normalized === null) throw new Error('模型标识不能为空')
    if (allowed.length > 0 && !allowed.includes(normalized)) {
      throw new Error(`模型「${normalized}」不在工作区模型 allowlist 中`)
    }
    model = normalized
    modelSource = 'task_team'
  } else {
    const workspaceModel = policy?.roleModels[role] ?? policy?.defaultModel ?? null
    if (workspaceModel !== null) {
      const normalized = validateTeamModelId(workspaceModel)
      if (normalized === null) throw new Error('工作区 Agent 策略中的模型标识不能为空')
      if (allowed.length > 0 && !allowed.includes(normalized)) {
        throw new Error(`模型「${normalized}」不在工作区模型 allowlist 中`)
      }
      model = normalized
      modelSource = 'workspace_policy'
    } else if (allowed.length > 0 && !allowed.includes(model)) {
      throw new Error(
        `默认模型「${model}」不在工作区模型 allowlist 中，请在工作区 Agent 策略中设置 defaultModel 或 roleModels`,
      )
    }
  }

  const maxSteps =
    policy?.roleMaxSteps[role] !== undefined
      ? Math.min(base.maxSteps, Math.max(1, Math.trunc(policy.roleMaxSteps[role])))
      : base.maxSteps

  const instanceTools = [...instanceEnvApprovedTools()].sort()
  const effectiveTools = effectiveApprovedToolsForRole(policy, role)
  const snapshot: EffectivePolicySnapshot = {
    roleTemplateVersion: ROLE_TEMPLATE_VERSION,
    modelSource,
    model,
    maxSteps,
    allowedModels: [...allowed],
    approvedTools: effectiveTools,
    instanceApprovedTools: instanceTools,
    workspacePolicyActive: policy !== null,
  }
  return {
    definition: { ...base, model, maxSteps },
    policy,
    roleTemplateVersion: ROLE_TEMPLATE_VERSION,
    modelSource,
    policySnapshot: snapshot,
  }
}

/** 读取工作区策略文件原始 JSON（供调试 / 测试）。 */
export async function readRawWorkspaceAgentPolicy(): Promise<unknown> {
  return readJsonOrNull(policyPath())
}
