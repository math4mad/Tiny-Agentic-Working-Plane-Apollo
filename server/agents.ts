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

const AGENTS_FILE = join(homedir(), '.agentworking-plane', 'agents.json')
const TOKEN_PREFIX = 'wp_agent_'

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
}

interface AgentRecord extends PublicAgent {
  workspaceId: string
  tokenHash: string
  tokenPrefix: string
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
  return parsed.agents.filter(
    (item): item is AgentRecord =>
      typeof item === 'object' &&
      item !== null &&
      typeof item.id === 'string' &&
      typeof item.workspaceId === 'string' &&
      typeof item.name === 'string' &&
      typeof item.tokenHash === 'string' &&
      typeof item.createdAt === 'string',
  )
}

async function writeAgents(agents: AgentRecord[]): Promise<void> {
  await writeTextAtomic(AGENTS_FILE, `${JSON.stringify({ agents }, null, 2)}\n`)
}

/** 去重并过滤非法权限范围。 */
function normalizeScopes(value: unknown): AgentScope[] {
  if (!Array.isArray(value)) return []
  const valid = new Set<string>(AGENT_SCOPES)
  return [...new Set(value.filter((item): item is AgentScope => typeof item === 'string' && valid.has(item)))]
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
  }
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

/** 创建 Agent Token（明文 token 仅返回这一次）。 */
export async function createAgentToken(
  input: {
    name: string
    modelId?: string | null
    description?: string | null
    scopes?: readonly string[] | null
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

  const scopes =
    input.scopes === undefined || input.scopes === null
      ? [...AGENT_SCOPES]
      : normalizeScopes(input.scopes)
  if (scopes.length === 0) throw new Error('至少选择一个权限范围')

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
    tokenHash: sha256(token),
    tokenPrefix: token.slice(0, TOKEN_PREFIX.length + 8),
  }

  return enqueue(async () => {
    const agents = await readAgents()
    await writeAgents([...agents, record])
    return { token, agent: toPublicAgent(record) }
  })
}

/** 吊销（删除）一个 Agent Token。 */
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

/** 根据 Bearer Token 解析 Agent；无效或已吊销返回 null。 */
export async function resolveAgentToken(token: string): Promise<PublicAgent | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null
  const { workspaceId } = await workspaceInfo()
  const tokenHash = sha256(token)
  const agents = await readAgents()
  const record = agents.find(
    (item) => item.workspaceId === workspaceId && item.tokenHash === tokenHash,
  )
  return record ? toPublicAgent(record) : null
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
