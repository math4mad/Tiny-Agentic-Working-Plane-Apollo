/**
 * 外部 MCP connectors 管理（Linear P1-5）：
 * 配置存储 `<workspace dataDir>/mcp-connectors.json` `{ connectors: McpConnector[] }`；
 * 为服务端 Agent 构造受限工具（白名单 / 只读优先 / 审批策略 / 审计），先接只读源。
 */
import { join } from 'node:path'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import {
  connectorCredentialDenial,
  connectorToolDenial,
  connectorToolId,
  normalizeConnectorApprovalPolicy,
  normalizeConnectorCredentialPolicy,
  normalizeConnectorDescription,
  normalizeConnectorEnvVar,
  normalizeConnectorName,
  normalizeConnectorStringList,
  normalizeConnectorUrl,
  normalizeMcpConnector,
  type McpConnector,
  type McpConnectorDraft,
  type McpConnectorPatch,
} from '../src/domain/mcpConnector'
import { appendAuditEvent, systemAuditActor } from './audit'
import { McpHttpClient, formatMcpToolResult, type McpRemoteTool } from './mcpHttpClient'
import { enqueue, getDataDir, readJsonOrNull, workspaceInfo, writeTextAtomic } from './storage'

const CONNECTORS_FILE = 'mcp-connectors.json'
const MAX_TOOLS_PER_CONNECTOR = 20
const MAX_TOTAL_CONNECTOR_TOOLS = 30

interface ConnectorsIndex {
  connectors: McpConnector[]
}

function indexPath(): string {
  return join(getDataDir(), CONNECTORS_FILE)
}

async function readIndex(): Promise<ConnectorsIndex> {
  const parsed = (await readJsonOrNull(indexPath())) as Partial<ConnectorsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.connectors)) {
    return { connectors: [] }
  }
  return {
    connectors: parsed.connectors
      .map(normalizeMcpConnector)
      .filter((connector): connector is McpConnector => connector !== null),
  }
}

async function writeIndex(index: ConnectorsIndex): Promise<void> {
  await writeTextAtomic(indexPath(), `${JSON.stringify(index, null, 2)}\n`)
}

/** 列出全部 connectors。 */
export async function listMcpConnectors(): Promise<McpConnector[]> {
  const index = await readIndex()
  return [...index.connectors].sort((a, b) => a.name.localeCompare(b.name))
}

/** 读取单个 connector。 */
export async function getMcpConnector(id: string): Promise<McpConnector | null> {
  const index = await readIndex()
  return index.connectors.find((connector) => connector.id === id) ?? null
}

/** 创建 connector（仅管理员通过 resolver 调用）。 */
export async function createMcpConnector(
  draft: McpConnectorDraft,
  createdBy: string,
): Promise<McpConnector> {
  const now = new Date().toISOString()
  const connector: McpConnector = {
    id: crypto.randomUUID(),
    name: normalizeConnectorName(draft.name),
    url: normalizeConnectorUrl(draft.url),
    description: normalizeConnectorDescription(draft.description),
    enabled: draft.enabled === true,
    allowedTools: normalizeConnectorStringList(draft.allowedTools, 50, 120),
    readOnly: draft.readOnly !== false,
    approvalPolicy: normalizeConnectorApprovalPolicy(draft.approvalPolicy),
    allowedRoles: normalizeConnectorStringList(draft.allowedRoles, 10, 32),
    credentialPolicy: normalizeConnectorCredentialPolicy(draft.credentialPolicy),
    credentialEnvVar: normalizeConnectorEnvVar(draft.credentialEnvVar),
    createdAt: now,
    updatedAt: now,
    version: 1,
    createdBy,
  }
  return enqueue(async () => {
    const index = await readIndex()
    index.connectors.push(connector)
    await writeIndex(index)
    return connector
  })
}

/** 更新 connector（支持 expectedVersion 乐观锁）。 */
export async function updateMcpConnector(
  id: string,
  patch: McpConnectorPatch,
): Promise<McpConnector> {
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.connectors.find((connector) => connector.id === id)
    if (!current) throw new Error('MCP connector 不存在')
    if (
      patch.expectedVersion !== undefined &&
      patch.expectedVersion !== null &&
      patch.expectedVersion !== current.version
    ) {
      throw new Error(`MCP connector 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const next: McpConnector = {
      ...current,
      name: patch.name !== undefined && patch.name !== null ? normalizeConnectorName(patch.name) : current.name,
      url: patch.url !== undefined && patch.url !== null ? normalizeConnectorUrl(patch.url) : current.url,
      description:
        patch.description !== undefined
          ? normalizeConnectorDescription(patch.description)
          : current.description,
      enabled: patch.enabled !== undefined ? patch.enabled === true : current.enabled,
      allowedTools:
        patch.allowedTools !== undefined && patch.allowedTools !== null
          ? normalizeConnectorStringList(patch.allowedTools, 50, 120)
          : current.allowedTools,
      readOnly: patch.readOnly !== undefined ? patch.readOnly !== false : current.readOnly,
      approvalPolicy:
        patch.approvalPolicy !== undefined
          ? normalizeConnectorApprovalPolicy(patch.approvalPolicy)
          : current.approvalPolicy,
      allowedRoles:
        patch.allowedRoles !== undefined && patch.allowedRoles !== null
          ? normalizeConnectorStringList(patch.allowedRoles, 10, 32)
          : current.allowedRoles,
      credentialPolicy:
        patch.credentialPolicy !== undefined && patch.credentialPolicy !== null
          ? normalizeConnectorCredentialPolicy(patch.credentialPolicy)
          : current.credentialPolicy,
      credentialEnvVar:
        patch.credentialEnvVar !== undefined
          ? normalizeConnectorEnvVar(patch.credentialEnvVar)
          : current.credentialEnvVar,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.connectors = index.connectors.map((connector) => (connector.id === id ? next : connector))
    await writeIndex(index)
    return next
  })
}

/** 删除 connector。 */
export async function deleteMcpConnector(id: string): Promise<boolean> {
  return enqueue(async () => {
    const index = await readIndex()
    const next = index.connectors.filter((connector) => connector.id !== id)
    if (next.length === index.connectors.length) throw new Error('MCP connector 不存在')
    await writeIndex({ connectors: next })
    return true
  })
}

/** 探测远端 MCP server 的工具列表（管理员配置 / 测试连接用）。 */
export async function probeMcpConnector(
  connector: McpConnector,
): Promise<{ tools: McpRemoteTool[]; allowed: string[]; denied: Array<{ name: string; reason: string }> }> {
  const client = new McpHttpClient(connector.url, { timeoutMs: 15_000 })
  const tools = await client.listTools()
  const allowed: string[] = []
  const denied: Array<{ name: string; reason: string }> = []
  for (const tool of tools) {
    const reason = connectorToolDenial(connector, connector.allowedRoles[0] ?? 'plan', tool.name, tool.annotations)
    if (reason === null) allowed.push(tool.name)
    else denied.push({ name: tool.name, reason })
  }
  return { tools, allowed, denied }
}

export interface McpConnectorToolRuntime {
  tools: Record<string, unknown>
  connectorIds: string[]
  errors: Array<{ connectorId: string; error: string }>
}

/**
 * 为一次 Agent 运行构造允许的外部 MCP 工具。
 * - 只读取 enabled connectors 且通过 allowedRoles / allowedTools / readOnly / approvalPolicy 过滤的工具；
 * - 每次工具调用写入审计（不记录参数正文与密钥）；
 * - 连接 / 列工具失败只记录 errors，不阻断主运行。
 */
export async function createMcpConnectorTools(options: {
  role: string
  actorName?: string
  expertId?: string | null
  triggerUserId?: string | null
}): Promise<McpConnectorToolRuntime> {
  const connectors = (await listMcpConnectors()).filter((connector) => connector.enabled)
  const tools: Record<string, unknown> = {}
  const connectorIds: string[] = []
  const errors: Array<{ connectorId: string; error: string }> = []
  let total = 0
  const { workspaceId } = await workspaceInfo()

  for (const connector of connectors) {
    if (total >= MAX_TOTAL_CONNECTOR_TOOLS) break
    if (connector.allowedRoles.length > 0 && !connector.allowedRoles.includes(options.role)) continue
    if (connector.allowedTools.length === 0) continue
    const credentialDenial = connectorCredentialDenial(connector, {
      expertId: options.expertId ?? null,
      triggerUserId: options.triggerUserId ?? null,
    })
    if (credentialDenial !== null) {
      errors.push({ connectorId: connector.id, error: `credential_policy:${credentialDenial}` })
      continue
    }
    let credentialHeaders: Record<string, string> | undefined
    if (connector.credentialEnvVar !== null) {
      const token = process.env[connector.credentialEnvVar]?.trim()
      if (!token) {
        errors.push({
          connectorId: connector.id,
          error: `credential_missing:${connector.credentialEnvVar}`,
        })
        continue
      }
      credentialHeaders = { authorization: `Bearer ${token}` }
    }
    try {
      const client = new McpHttpClient(connector.url, {
        timeoutMs: 15_000,
        headers: credentialHeaders,
      })
      const remoteTools = await client.listTools()
      let usedForConnector = 0
      for (const remote of remoteTools) {
        if (total >= MAX_TOTAL_CONNECTOR_TOOLS) break
        if (usedForConnector >= MAX_TOOLS_PER_CONNECTOR) break
        const denial = connectorToolDenial(connector, options.role, remote.name, remote.annotations)
        if (denial !== null) continue
        const toolId = connectorToolId(connector.id, remote.name)
        const description = `[MCP ${connector.name}${connector.readOnly ? ' · 只读' : ''}] ${remote.description || remote.name}`
        tools[toolId] = createTool({
          id: toolId,
          description,
          inputSchema: z.record(z.string(), z.unknown()),
          execute: async (input: Record<string, unknown>) => {
            try {
              const result = await client.callTool(remote.name, input ?? {})
              try {
                await appendAuditEvent({
                  actor: systemAuditActor(`mcp-connector:${connector.name}`),
                  action: 'mcp_connector.tool_call',
                  targetType: 'mcp_tool',
                  targetId: `${connector.id}:${remote.name}`,
                  workspaceId,
                  detail: `role=${options.role} actor=${options.actorName ?? 'agent'} credentialPolicy=${connector.credentialPolicy} expert=${options.expertId ?? '-'} triggerUser=${options.triggerUserId ?? '-'} isError=${result.isError === true}`,
                })
              } catch {
                // 审计失败不影响工具结果
              }
              const text = formatMcpToolResult(result)
              if (result.isError === true) throw new Error(text || 'MCP 工具返回错误')
              return text
            } catch (cause) {
              try {
                await appendAuditEvent({
                  actor: systemAuditActor(`mcp-connector:${connector.name}`),
                  action: 'mcp_connector.tool_call',
                  targetType: 'mcp_tool',
                  targetId: `${connector.id}:${remote.name}`,
                  workspaceId,
                  detail: `role=${options.role} actor=${options.actorName ?? 'agent'} credentialPolicy=${connector.credentialPolicy} expert=${options.expertId ?? '-'} triggerUser=${options.triggerUserId ?? '-'} error=${cause instanceof Error ? cause.message.slice(0, 200) : 'unknown'}`,
                })
              } catch {
                // ignore
              }
              throw cause
            }
          },
        })
        usedForConnector += 1
        total += 1
      }
      if (usedForConnector > 0) connectorIds.push(connector.id)
    } catch (cause) {
      errors.push({
        connectorId: connector.id,
        error: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }
  return { tools, connectorIds, errors }
}
