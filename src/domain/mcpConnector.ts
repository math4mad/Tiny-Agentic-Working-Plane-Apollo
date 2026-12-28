/**
 * Linear P1-5：服务端 Agent 的外部 MCP connectors 配置模型。
 *
 * 管理员配置允许的 HTTP MCP Server 白名单：
 * - allowedTools 为显式工具白名单（空数组表示不暴露任何工具）；
 * - readOnly 默认 true，只暴露只读语义工具（按工具名启发式判定）；
 * - approvalPolicy=deny_high_risk 时拒绝任何非只读工具；
 * - allowedRoles 为空表示所有角色可用。
 */
export const MCP_CONNECTOR_APPROVAL_POLICIES = ['inherit', 'deny_high_risk'] as const
export type McpConnectorApprovalPolicy = (typeof MCP_CONNECTOR_APPROVAL_POLICIES)[number]

export interface McpConnector {
  id: string
  name: string
  url: string
  description: string
  enabled: boolean
  allowedTools: string[]
  readOnly: boolean
  approvalPolicy: McpConnectorApprovalPolicy
  allowedRoles: string[]
  createdAt: string
  updatedAt: string
  version: number
  createdBy: string
}

export interface McpConnectorDraft {
  name: string
  url: string
  description?: string | null
  enabled?: boolean | null
  allowedTools?: string[] | null
  readOnly?: boolean | null
  approvalPolicy?: McpConnectorApprovalPolicy | null
  allowedRoles?: string[] | null
}

export interface McpConnectorPatch {
  name?: string | null
  url?: string | null
  description?: string | null
  enabled?: boolean | null
  allowedTools?: string[] | null
  readOnly?: boolean | null
  approvalPolicy?: McpConnectorApprovalPolicy | null
  allowedRoles?: string[] | null
  expectedVersion?: number | null
}

const READ_ONLY_TOOL_PATTERN =
  /(read|get|list|search|find|fetch|query|lookup|describe|show|inspect|browse|status|info|resolve)/i

/** 根据工具名启发式判断是否只读语义（未命中视为可能写入 / 高风险）。 */
export function isReadOnlyToolName(toolName: string): boolean {
  return READ_ONLY_TOOL_PATTERN.test(toolName)
}

/** 校验并规范化 connector URL（仅 https，本地开发允许 http://127.0.0.1 / localhost）。 */
export function normalizeConnectorUrl(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('MCP Server URL 不能为空')
  const value = raw.trim()
  if (value.length === 0) throw new Error('MCP Server URL 不能为空')
  if (value.length > 500) throw new Error('MCP Server URL 不能超过 500 个字符')
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('MCP Server URL 格式不合法')
  }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('MCP Server URL 必须为 https（本地开发允许 http://localhost / 127.0.0.1）')
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error('MCP Server URL 不能内嵌用户名或密码')
  }
  return parsed.toString()
}

/** 校验并规范化 connector 名称。 */
export function normalizeConnectorName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Connector 名称不能为空')
  const name = raw.trim()
  if (name.length === 0) throw new Error('Connector 名称不能为空')
  if (name.length > 80) throw new Error('Connector 名称不能超过 80 个字符')
  return name
}

export function normalizeConnectorDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('Connector 说明格式不合法')
  const description = raw.trim()
  if (description.length > 300) throw new Error('Connector 说明不能超过 300 个字符')
  return description
}

export function normalizeConnectorStringList(
  raw: unknown,
  maxItems: number,
  maxLength: number,
): string[] {
  if (!Array.isArray(raw)) return []
  return [
    ...new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .map((item) => item.slice(0, maxLength)),
    ),
  ].slice(0, maxItems)
}

export function normalizeConnectorApprovalPolicy(raw: unknown): McpConnectorApprovalPolicy {
  return raw === 'deny_high_risk' ? 'deny_high_risk' : 'inherit'
}

/** 归一化持久化 connector。 */
export function normalizeMcpConnector(raw: unknown): McpConnector | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Partial<McpConnector>
  if (
    typeof item.id !== 'string' ||
    item.id.length === 0 ||
    typeof item.name !== 'string' ||
    item.name.trim().length === 0 ||
    typeof item.url !== 'string' ||
    item.url.length === 0
  ) {
    return null
  }
  return {
    id: item.id,
    name: item.name.trim().slice(0, 80),
    url: item.url,
    description: typeof item.description === 'string' ? item.description.slice(0, 300) : '',
    enabled: item.enabled === true,
    allowedTools: normalizeConnectorStringList(item.allowedTools, 50, 120),
    readOnly: item.readOnly !== false,
    approvalPolicy: normalizeConnectorApprovalPolicy(item.approvalPolicy),
    allowedRoles: normalizeConnectorStringList(item.allowedRoles, 10, 32),
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt.length > 0
        ? item.createdAt
        : new Date(0).toISOString(),
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length > 0
        ? item.updatedAt
        : new Date(0).toISOString(),
    version: typeof item.version === 'number' && item.version > 0 ? Math.floor(item.version) : 1,
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
  }
}

/** 判断某工具对某角色是否允许暴露；返回 null 表示允许，否则返回原因。 */
export function connectorToolDenial(
  connector: McpConnector,
  role: string,
  toolName: string,
  annotations?: { readOnlyHint?: boolean | null } | null,
): string | null {
  if (!connector.enabled) return 'connector_disabled'
  if (connector.allowedRoles.length > 0 && !connector.allowedRoles.includes(role)) {
    return 'role_not_allowed'
  }
  if (!connector.allowedTools.includes(toolName)) return 'tool_not_in_allowlist'
  const readOnlySemantic =
    typeof annotations?.readOnlyHint === 'boolean'
      ? annotations.readOnlyHint
      : isReadOnlyToolName(toolName)
  if (connector.readOnly && !readOnlySemantic) return 'connector_read_only'
  if (connector.approvalPolicy === 'deny_high_risk' && !readOnlySemantic) return 'approval_denied'
  return null
}

/** 构造工具命名空间名：mcp__<connector8>__<tool>（上限 64 字符）。 */
export function connectorToolId(connectorId: string, toolName: string): string {
  const shortId = connectorId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'connector'
  const safeTool = toolName.replace(/[^a-zA-Z0-9_-]/g, '_')
  return `mcp__${shortId}__${safeTool}`.slice(0, 64)
}
