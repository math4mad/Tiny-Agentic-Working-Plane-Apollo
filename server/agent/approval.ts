/**
 * 高风险工具审批（Step B 简化版 piGate）。
 *
 * 需要审批的工具（写文件 / 执行命令 / 转发本地 CLI）默认拒绝；
 * 本地开发或自动化测试可在服务端环境变量显式放行（实例级上限）：
 *   WORKING_PLANE_AGENT_APPROVED_TOOLS=write_file,run_command,dispatch_cli_agent
 * 或 `*` 放行全部（仅用于受信任的本地环境）。
 * 工作区策略可通过 `agent-policy.json` 的 approval 配置进一步收窄（与实例上限取交集）。
 * 后续可替换为交互式审批（pending → approve/deny）。
 */
import type { WorkspaceAgentPolicy } from './policy'

/** 默认需要审批的工具集合。 */
export const APPROVAL_REQUIRED_TOOLS = new Set([
  'write_file',
  'run_command',
  'dispatch_cli_agent',
])

/** 审批判定上下文：工作区策略与当前角色。 */
export interface ApprovalContext {
  role?: string | null
  policy?: WorkspaceAgentPolicy | null
}

/** 从环境变量解析已批准工具列表；未设置时返回空集合。 */
export function instanceEnvApprovedTools(): Set<string> {
  const raw = process.env.WORKING_PLANE_AGENT_APPROVED_TOOLS?.trim()
  if (!raw) return new Set()
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  )
}

/** 实例环境变量是否使用通配符 `*` 放行全部高风险工具。 */
export function hasWildcardInstanceApproval(): boolean {
  return instanceEnvApprovedTools().has('*')
}

/**
 * 判断工具是否被允许执行。
 *
 * - 不传 context：仅按实例环境变量判定（兼容旧调用）；
 * - 传入 context.policy = null：工作区无策略文件，仅按实例环境变量判定；
 * - 传入工作区策略：实例上限与工作区放行（全局 / 按角色）必须同时满足。
 */
export function isToolApproved(tool: string, context?: ApprovalContext): boolean {
  if (!APPROVAL_REQUIRED_TOOLS.has(tool)) return true
  const instance = instanceEnvApprovedTools()
  const instanceOk = instance.has('*') || instance.has(tool)
  if (!instanceOk) return false
  if (context === undefined) return true
  const policy = context.policy
  if (policy === undefined || policy === null) return true
  if (policy.approval.approvedTools.includes('*') || policy.approval.approvedTools.includes(tool)) {
    return true
  }
  const role = context.role?.trim().toLowerCase()
  if (role !== undefined && role.length > 0) {
    const roleTools =
      (policy.approval.perRole as Record<string, string[] | undefined>)[role] ?? []
    if (roleTools.includes('*') || roleTools.includes(tool)) return true
  }
  return false
}

/** 未获批准时抛出带操作指引的错误。 */
export function assertToolApproved(tool: string, context?: ApprovalContext): void {
  if (isToolApproved(tool, context)) return
  if (context?.policy !== undefined && context.policy !== null) {
    throw new Error(
      `工具 ${tool} 需要人工审批（piGate）：未同时被实例上限与工作区 Agent 策略放行。请由实例管理员设置 WORKING_PLANE_AGENT_APPROVED_TOOLS，并在工作区「Agent 策略」中放行该工具后重试。`,
    )
  }
  throw new Error(
    `工具 ${tool} 需要人工审批（piGate）：默认拒绝。请在服务端设置 WORKING_PLANE_AGENT_APPROVED_TOOLS=${tool}（或 *）后重试。`,
  )
}
