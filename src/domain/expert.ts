/**
 * 工作区级「专家 / 助手」（Assistant）领域模型。
 *
 * - 专家是持久化的 Agent 配置：名称、职责 Job、基础角色、模型/工具/审批策略、技能提示片段、
 *   默认项目/工作区、权限与可调用专家列表；
 * - 运行时以 baseRole 对应内置角色模板为安全基线，专家配置只能收窄工具/审批/模型边界；
 * - 不保存任何 API Key / Token / 密钥字段；长期记忆、自动派活与付费额度不在本模型范围内。
 */
import type { AgentRoleName } from './agentChat'

export type ExpertBaseRole = AgentRoleName

export const EXPERT_BASE_ROLES: readonly ExpertBaseRole[] = [
  'plan',
  'coding',
  'test',
  'reviewer',
  'research',
]

/** 工作区成员角色（用于专家可见性 / 可使用 / 可编辑配置）。 */
export type ExpertWorkspaceRole = 'owner' | 'admin' | 'member'

export const EXPERT_WORKSPACE_ROLES: readonly ExpertWorkspaceRole[] = [
  'owner',
  'admin',
  'member',
]

/** 专家运行时的高风险工具审批策略（只能沿用或收窄，不能放宽）。 */
export type ExpertApprovalPolicy = 'inherit' | 'deny_high_risk'

export const EXPERT_APPROVAL_POLICIES: readonly ExpertApprovalPolicy[] = [
  'inherit',
  'deny_high_risk',
]

/** 专家权限：哪些工作区角色可编辑 / 可使用。 */
export interface ExpertPermissions {
  editRoles: ExpertWorkspaceRole[]
  useRoles: ExpertWorkspaceRole[]
}

export interface Expert {
  id: string
  name: string
  /** emoji 或短标识（≤16 字符）。 */
  avatar: string
  description: string
  /** 职责 Job（提示词 / 职责说明），叠加在基础角色 instructions 之后。 */
  job: string
  baseRole: ExpertBaseRole
  /** 模型覆盖（provider/model）；null 表示跟随现有默认 / 工作区策略。 */
  model: string | null
  /** 推理强度覆盖（预留元数据，≤32 字符）；null 表示跟随默认。 */
  effort: string | null
  /** 允许的工具白名单，必须是 baseRole 内置工具的子集；空数组表示不使用工具。 */
  tools: string[]
  approvalPolicy: ExpertApprovalPolicy
  /** 技能名称 / 提示片段（仅作为提示附加说明，不执行代码）。 */
  skills: string[]
  /** 绑定的可复用 Skills 库 id 列表（同工作区已启用 Skill；运行时按顺序注入）。 */
  skillIds: string[]
  /** 月度 token 软上限（null 表示不限）；达到上限后暂停新运行并通知 owner/admin。 */
  monthlyTokenBudget: number | null
  /** 月度费用软上限（USD，null 表示不限）。 */
  monthlyCostBudgetUsd: number | null
  defaultProjectId: string | null
  /** 默认工作区根目录（必须是已注册工作区之一）；仅存储与展示，不越界扩展文件权限。 */
  defaultWorkdir: string | null
  permissions: ExpertPermissions
  /** 允许把部分工作交给哪些其他专家（仅保存关系与环校验，不自动编排）。 */
  canCallExpertIds: string[]
  enabled: boolean
  /** 若由内置模板创建，记录模板 id。 */
  templateId: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}

export interface ExpertDraft {
  name: string
  avatar?: string
  description?: string
  job: string
  baseRole: ExpertBaseRole
  model?: string | null
  effort?: string | null
  tools?: string[]
  approvalPolicy?: ExpertApprovalPolicy
  skills?: string[]
  skillIds?: string[]
  monthlyTokenBudget?: number | null
  monthlyCostBudgetUsd?: number | null
  defaultProjectId?: string | null
  defaultWorkdir?: string | null
  permissions?: Partial<ExpertPermissions>
  canCallExpertIds?: string[]
  enabled?: boolean
  templateId?: string | null
}

export interface ExpertPatch {
  name?: string
  avatar?: string
  description?: string
  job?: string
  baseRole?: ExpertBaseRole
  model?: string | null
  effort?: string | null
  tools?: string[]
  approvalPolicy?: ExpertApprovalPolicy
  skills?: string[]
  skillIds?: string[]
  monthlyTokenBudget?: number | null
  monthlyCostBudgetUsd?: number | null
  defaultProjectId?: string | null
  defaultWorkdir?: string | null
  permissions?: Partial<ExpertPermissions>
  canCallExpertIds?: string[]
  enabled?: boolean
  templateId?: string | null
}

export const DEFAULT_EXPERT_AVATAR = '🤖'

export const DEFAULT_EXPERT_PERMISSIONS: ExpertPermissions = {
  editRoles: ['owner', 'admin'],
  useRoles: ['owner', 'admin', 'member'],
}

export const EXPERT_NAME_MAX = 80
export const EXPERT_DESCRIPTION_MAX = 500
export const EXPERT_JOB_MAX = 8000
export const EXPERT_SKILLS_MAX = 20
export const EXPERT_SKILL_MAX = 200
export const EXPERT_CAN_CALL_MAX = 20
export const EXPERT_TOOLS_MAX = 10

/** 所有可用工具名（与 server/agent/config.ts 角色模板保持一致）。 */
export const EXPERT_TOOL_NAMES = [
  'list_files',
  'read_file',
  'search_files',
  'write_file',
  'run_command',
  'dispatch_cli_agent',
  'read_memory',
  'search_memory',
] as const

export function isExpertBaseRole(value: unknown): value is ExpertBaseRole {
  return typeof value === 'string' && (EXPERT_BASE_ROLES as readonly string[]).includes(value)
}

export function isExpertWorkspaceRole(value: unknown): value is ExpertWorkspaceRole {
  return (
    typeof value === 'string' && (EXPERT_WORKSPACE_ROLES as readonly string[]).includes(value)
  )
}

export function isExpertApprovalPolicy(value: unknown): value is ExpertApprovalPolicy {
  return (
    typeof value === 'string' && (EXPERT_APPROVAL_POLICIES as readonly string[]).includes(value)
  )
}

/** 一项静态助手市场模板（只读、不落盘、不依赖外网）。 */
export interface ExpertTemplate {
  id: string
  name: string
  description: string
  category: string
  icon: string
  baseRole: ExpertBaseRole
  job: string
  tools: string[]
  model: string | null
  approvalPolicy: ExpertApprovalPolicy
  skills: string[]
  permissions: ExpertPermissions
  tags: string[]
}
