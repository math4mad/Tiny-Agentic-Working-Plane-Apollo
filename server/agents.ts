/**
 * Agent API Token / Service Account。
 *
 * Token 只在创建时明文返回一次；服务端仅保存 SHA-256 哈希，文件位于
 * `~/.agentworking-plane/agents.json`（按 workspaceId 隔离）。
 */
import { createHash, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { enqueue, readJsonOrNull, writeTextAtomic, workspaceInfo } from './storage'
import {
  validateMonthlyCostBudget,
  validateMonthlyTokenBudget,
} from '../src/domain/agentBudget'

const AGENTS_FILE = join(homedir(), '.agentworking-plane', 'agents.json')
const TOKEN_PREFIX = 'wp_agent_'
/** lastUsedAt 落盘节流间隔（毫秒）。 */
const LAST_USED_THROTTLE_MS = 60 * 1000

/** Agent Token 可授予的权限范围。 */
export const AGENT_SCOPES = [
  'TASKS_READ',
  'TASKS_WRITE',
  'ACTIVITY_READ',
  'ACTIVITY_WRITE',
  'WORKSPACE_READ',
  'WORKSPACE_WRITE',
  'REPO_READ',
] as const

/** 单个权限范围。 */
export type AgentScope = (typeof AGENT_SCOPES)[number]

/** 对外暴露的 Agent 信息（不含 token 哈希）。 */
export interface PublicAgent {
  id: string
  name: string
  modelId: string | null
  description: string
  scopes: AgentScope[]
  createdAt: string
  createdBy: string
  /** 最近一次使用时间（节流更新）；从未使用为 null。 */
  lastUsedAt: string | null
  /** 项目范围限制：空数组表示不限制；非空仅允许访问这些项目及其任务。 */
  allowedProjectIds?: string[]
  /** 只读 Token：拒绝写权限范围与远端 MCP mutation 工具。 */
  readOnly?: boolean
  /** 月度 token 软上限（null 表示不限；按 Agent Token 触发方归集用量）。 */
  monthlyTokenBudget?: number | null
  /** 月度费用软上限（USD，null 表示不限）。 */
  monthlyCostBudgetUsd?: number | null
}

interface AgentRecord extends PublicAgent {
  workspaceId: string
  tokenHash: string
  tokenPrefix: string
}

/** 跨工作区盘点用记录（不含 token 哈希）。 */
export interface WorkspaceAgentRecord extends PublicAgent {
  workspaceId: string
}

interface AgentsFile {
  agents: AgentRecord[]
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

async function readAgents(): Promise<AgentRecord[]> {
  const parsed = (await readJsonOrNull(AGENTS_FILE)) as Partial<AgentsFile> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.agents)) return []
  return parsed.agents
    .filter(
      (item): item is AgentRecord =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.id === 'string' &&
        typeof item.workspaceId === 'string' &&
        typeof item.name === 'string' &&
        typeof item.tokenHash === 'string' &&
        typeof item.createdAt === 'string',
    )
    .map((item) => ({
      ...item,
      lastUsedAt: typeof item.lastUsedAt === 'string' ? item.lastUsedAt : null,
      allowedProjectIds: Array.isArray(item.allowedProjectIds)
        ? [...new Set(item.allowedProjectIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
        : [],
      readOnly: item.readOnly === true,
      monthlyTokenBudget:
        typeof item.monthlyTokenBudget === 'number' &&
        Number.isFinite(item.monthlyTokenBudget) &&
        item.monthlyTokenBudget >= 0
          ? Math.trunc(item.monthlyTokenBudget)
          : null,
      monthlyCostBudgetUsd:
        typeof item.monthlyCostBudgetUsd === 'number' &&
        Number.isFinite(item.monthlyCostBudgetUsd) &&
        item.monthlyCostBudgetUsd >= 0
          ? item.monthlyCostBudgetUsd
          : null,
    }))
}

async function writeAgents(agents: AgentRecord[]): Promise<void> {
  await writeTextAtomic(AGENTS_FILE, `${JSON.stringify({ agents }, null, 2)}\n`)
}

/** 去重并过滤非法权限范围。 */
function normalizeScopes(value: unknown): AgentScope[] {
  if (!Array.isArray(value)) return []
  const valid = new Set<string>(AGENT_SCOPES)
  return [
    ...new Set(
      value.filter((item): item is AgentScope => typeof item === 'string' && valid.has(item)),
    ),
  ]
}

function toPublicAgent(record: AgentRecord): PublicAgent {
  // 旧版本创建的 Agent 记录没有 scopes 字段：保持当时的完整数据权限。
  const scopes = Array.isArray(record.scopes) ? normalizeScopes(record.scopes) : [...AGENT_SCOPES]
  return {
    id: record.id,
    name: record.name,
    modelId: record.modelId,
    description: record.description,
    scopes,
    createdAt: record.createdAt,
    createdBy: record.createdBy,
    lastUsedAt: record.lastUsedAt ?? null,
    allowedProjectIds: Array.isArray(record.allowedProjectIds) ? record.allowedProjectIds : [],
    readOnly: record.readOnly === true,
    monthlyTokenBudget:
      typeof record.monthlyTokenBudget === 'number' ? record.monthlyTokenBudget : null,
    monthlyCostBudgetUsd:
      typeof record.monthlyCostBudgetUsd === 'number' ? record.monthlyCostBudgetUsd : null,
  }
}

function toWorkspaceAgentRecord(record: AgentRecord): WorkspaceAgentRecord {
  return { ...toPublicAgent(record), workspaceId: record.workspaceId }
}

/** 当前工作区的 Agent 列表。 */
export async function listAgents(): Promise<PublicAgent[]> {
  const { workspaceId } = await workspaceInfo()
  const agents = await readAgents()
  return agents
    .filter((item) => item.workspaceId === workspaceId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(toPublicAgent)
}

/** 全部工作区的 Agent 记录（实例管理台跨工作区盘点用，不含 token 哈希）。 */
export async function listAllAgentRecords(): Promise<WorkspaceAgentRecord[]> {
  const agents = await readAgents()
  return agents
    .map(toWorkspaceAgentRecord)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** 创建 Agent Token（明文 token 仅返回这一次）。 */
export async function createAgentToken(
  input: {
    name: string
    modelId?: string | null
    description?: string | null
    scopes?: readonly string[] | null
    allowedProjectIds?: readonly string[] | null
    readOnly?: boolean | null
    monthlyTokenBudget?: number | null
    monthlyCostBudgetUsd?: number | null
  },
  createdBy: string,
): Promise<{ token: string; agent: PublicAgent }> {
  const name = input.name.trim()
  const modelId = (input.modelId ?? '').trim() || null
  const description = (input.description ?? '').trim()
  if (name.length === 0) throw new Error('Agent 名称不能为空')
  if (name.length > 64) throw new Error('Agent 名称不能超过 64 个字符')
  if (modelId !== null && modelId.length > 80) throw new Error('模型标识不能超过 80 个字符')
  if (description.length > 200) throw new Error('说明不能超过 200 个字符')

  const readOnly = input.readOnly === true
  let scopes =
    input.scopes === undefined || input.scopes === null
      ? [...AGENT_SCOPES]
      : normalizeScopes(input.scopes)
  if (scopes.length === 0) throw new Error('至少选择一个权限范围')
  if (readOnly) {
    scopes = scopes.filter((scope) => scope.endsWith('_READ'))
    if (scopes.length === 0) throw new Error('只读 Token 至少需要一个只读权限范围')
  }
  const allowedProjectIds = Array.isArray(input.allowedProjectIds)
    ? [
        ...new Set(
          input.allowedProjectIds
            .filter((id): id is string => typeof id === 'string')
            .map((id) => id.trim())
            .filter((id) => id.length > 0),
        ),
      ]
    : []

  const monthlyTokenBudget = validateMonthlyTokenBudget(input.monthlyTokenBudget)
  const monthlyCostBudgetUsd = validateMonthlyCostBudget(input.monthlyCostBudgetUsd)
  const { workspaceId } = await workspaceInfo()
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  const record: AgentRecord = {
    id: crypto.randomUUID(),
    workspaceId,
    name,
    modelId,
    description,
    scopes,
    createdAt: new Date().toISOString(),
    createdBy,
    lastUsedAt: null,
    allowedProjectIds,
    readOnly,
    monthlyTokenBudget,
    monthlyCostBudgetUsd,
    tokenHash: sha256(token),
    tokenPrefix: token.slice(0, TOKEN_PREFIX.length + 8),
  }

  return enqueue(async () => {
    const agents = await readAgents()
    await writeAgents([...agents, record])
    return { token, agent: toPublicAgent(record) }
  })
}

/** 按 id 读取当前工作区的 Agent（运行时预算保护使用）。 */
export async function getAgentById(id: string): Promise<PublicAgent | null> {
  const { workspaceId } = await workspaceInfo()
  const agents = await readAgents()
  const record = agents.find((item) => item.id === id && item.workspaceId === workspaceId)
  return record === undefined ? null : toPublicAgent(record)
}

/** 更新 Agent Token 月度预算（仅工作区管理者通过 resolver 调用）。 */
export async function updateAgentTokenBudget(
  id: string,
  input: { monthlyTokenBudget?: number | null; monthlyCostBudgetUsd?: number | null },
): Promise<PublicAgent | null> {
  const monthlyTokenBudget =
    input.monthlyTokenBudget !== undefined
      ? validateMonthlyTokenBudget(input.monthlyTokenBudget)
      : undefined
  const monthlyCostBudgetUsd =
    input.monthlyCostBudgetUsd !== undefined
      ? validateMonthlyCostBudget(input.monthlyCostBudgetUsd)
      : undefined
  const { workspaceId } = await workspaceInfo()
  return enqueue(async () => {
    const agents = await readAgents()
    const index = agents.findIndex(
      (item) => item.id === id && item.workspaceId === workspaceId,
    )
    if (index < 0) return null
    const current = agents[index] as AgentRecord
    const next: AgentRecord = {
      ...current,
      ...(monthlyTokenBudget !== undefined ? { monthlyTokenBudget } : {}),
      ...(monthlyCostBudgetUsd !== undefined ? { monthlyCostBudgetUsd } : {}),
    }
    agents[index] = next
    await writeAgents(agents)
    return toPublicAgent(next)
  })
}

/** 吊销（删除）当前工作区的一个 Agent Token。 */
export async function revokeAgentToken(id: string): Promise<boolean> {
  const { workspaceId } = await workspaceInfo()
  return enqueue(async () => {
    const agents = await readAgents()
    const next = agents.filter((item) => !(item.id === id && item.workspaceId === workspaceId))
    if (next.length === agents.length) return false
    await writeAgents(next)
    return true
  })
}

/** 跨工作区吊销（实例管理员应急操作）；返回被吊销记录的摘要。 */
export async function revokeAgentById(
  id: string,
): Promise<{ id: string; workspaceId: string; name: string } | null> {
  return enqueue(async () => {
    const agents = await readAgents()
    const target = agents.find((item) => item.id === id)
    if (!target) return null
    await writeAgents(agents.filter((item) => item.id !== id))
    return { id: target.id, workspaceId: target.workspaceId, name: target.name }
  })
}

/** 根据 Bearer Token 解析 Agent；无效或已吊销返回 null。 */
export async function resolveAgentToken(token: string): Promise<PublicAgent | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null
  const { workspaceId } = await workspaceInfo()
  const tokenHash = sha256(token)
  const agents = await readAgents()
  const record = agents.find(
    (item) => item.workspaceId === workspaceId && item.tokenHash === tokenHash,
  )
  if (!record) return null
  const nowMs = Date.now()
  const lastMs = record.lastUsedAt !== null ? Date.parse(record.lastUsedAt) : 0
  if (!Number.isFinite(lastMs) || nowMs - lastMs > LAST_USED_THROTTLE_MS) {
    const nowIso = new Date(nowMs).toISOString()
    await enqueue(async () => {
      const current = await readAgents()
      const target = current.find((item) => item.id === record.id)
      if (!target) return
      target.lastUsedAt = nowIso
      await writeAgents(current)
    })
    record.lastUsedAt = nowIso
  }
  return toPublicAgent(record)
}

/**
 * 仅根据 Token 查找其所属 workspaceId（用于在认证前选择请求工作区上下文）。
 * 不返回 Agent 信息，最终鉴权仍会再次严格校验。
 */
export async function resolveAgentWorkspaceId(token: string): Promise<string | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null
  const tokenHash = sha256(token)
  const agents = await readAgents()
  return agents.find((item) => item.tokenHash === tokenHash)?.workspaceId ?? null
}
