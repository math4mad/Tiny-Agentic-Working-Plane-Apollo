/**
 * 高风险工具审批（Step B 简化版 piGate）。
 *
 * 需要审批的工具（写文件 / 执行命令 / 转发本地 CLI）默认拒绝；
 * 本地开发或自动化测试可在服务端环境变量显式放行：
 *   WORKING_PLANE_AGENT_APPROVED_TOOLS=write_file,run_command,dispatch_cli_agent
 * 或 `*` 放行全部（仅用于受信任的本地环境）。后续可替换为交互式审批（pending → approve/deny）。
 */

/** 默认需要审批的工具集合。 */
export const APPROVAL_REQUIRED_TOOLS = new Set([
  'write_file',
  'run_command',
  'dispatch_cli_agent',
])

/** 从环境变量解析已批准工具列表；未设置时返回空集合。 */
function approvedTools(): Set<string> {
  const raw = process.env.WORKING_PLANE_AGENT_APPROVED_TOOLS?.trim()
  if (!raw) return new Set()
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  )
}

/** 判断工具是否被允许执行。 */
export function isToolApproved(tool: string): boolean {
  if (!APPROVAL_REQUIRED_TOOLS.has(tool)) return true
  const approved = approvedTools()
  return approved.has('*') || approved.has(tool)
}

/** 未获批准时抛出带操作指引的错误。 */
export function assertToolApproved(tool: string): void {
  if (isToolApproved(tool)) return
  throw new Error(
    `工具 ${tool} 需要人工审批（piGate）：默认拒绝。请在服务端设置 WORKING_PLANE_AGENT_APPROVED_TOOLS=${tool}（或 *）后重试。`,
  )
}
