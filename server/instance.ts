/**
 * 实例级盘点（实例所有者 / 实例管理员专用）。
 *
 * 只聚合约元数据：账号、工作区注册记录、Agent Token 元数据、审计日志与运行计数；
 * 默认不读取工作区私有内容（任务 / 备忘录 / 文件 / 附件正文）。
 * 不返回任何密码哈希、Token 哈希或 API Key。
 */
import { join } from 'node:path'
import { appendAuditEvent, auditActorFromUser, listAuditEvents, type AuditQuery } from './audit'
import {
  getSessionStats,
  listUsers,
  type PublicUser,
  type UserRole,
} from './auth'
import { listAllAgentRecords, revokeAgentById, type AgentScope } from './agents'
import { getModelConfigSummary, type ModelConfigSummary } from './agent/modelConfig'
import { getInstanceSettings, type RegistrationMode } from './instanceSettings'
import { readJsonOrNull } from './storage'
import { listAllWorkspaces, type WorkspaceRecord } from './workspaces'

/** 模型配置摘要（只读；仅暴露环境变量名与是否已配置，不暴露密钥）。 */
export interface InstanceModelConfigInfo extends ModelConfigSummary {
  apiKeyConfigured: boolean
}

/** 实例概览指标。 */
export interface InstanceOverview {
  totalUsers: number
  activeUsers: number
  disabledUsers: number
  instanceOwnerCount: number
  totalWorkspaces: number
  archivedWorkspaces: number
  totalAgentTokens: number
  ownerlessAgentTokens: number
  totalAgentRuns: number
  agentRunsLast24h: number
  registration: RegistrationMode
  autoJoinDefaultWorkspace: boolean
  modelConfig: InstanceModelConfigInfo
}

/** 实例用户列表项。 */
export interface InstanceUser {
  id: string
  username: string
  name: string
  role: UserRole
  createdAt: string
  disabledAt: string | null
  sessionCount: number
  lastActiveAt: string | null
  workspaceCount: number
  agentTokenCount: number
}

/** 实例工作区列表项（仅元数据）。 */
export interface InstanceWorkspace {
  id: string
  name: string
  isDefault: boolean
  ownerId: string
  ownerName: string | null
  memberCount: number
  adminCount: number
  agentTokenCount: number
  archivedAt: string | null
  createdAt: string
}

/** 实例 Agent Fleet 列表项（跨工作区；不含 Token 哈希）。 */
export interface InstanceAgentToken {
  id: string
  workspaceId: string
  workspaceName: string
  name: string
  modelId: string | null
  description: string
  scopes: AgentScope[]
  createdAt: string
  createdBy: string
  createdByName: string
  lastUsedAt: string | null
  /** 创建人已不存在 / 被禁用 / 已不在该工作区（需要 owner 复核吊销）。 */
  ownerless: boolean
}

function getModelConfigInfo(): InstanceModelConfigInfo {
  const summary = getModelConfigSummary()
  const apiKeyConfigured =
    summary.apiKeyEnv !== null && (process.env[summary.apiKeyEnv]?.trim() ?? '').length > 0
  return { ...summary, apiKeyConfigured }
}

interface WorkspaceRunCounts {
  total: number
  last24h: number
}

async function countWorkspaceRuns(record: WorkspaceRecord): Promise<WorkspaceRunCounts> {
  const parsed = (await readJsonOrNull(join(record.dataDir, 'agent-runs.json'))) as {
    runs?: unknown
  } | null
  const runs = parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.runs)
    ? parsed.runs
    : []
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  let total = 0
  let last24h = 0
  for (const run of runs) {
    if (typeof run !== 'object' || run === null) continue
    total += 1
    const startedAt = (run as { startedAt?: unknown }).startedAt
    if (typeof startedAt === 'string') {
      const ms = Date.parse(startedAt)
      if (Number.isFinite(ms) && ms >= cutoff) last24h += 1
    }
  }
  return { total, last24h }
}

function computeOwnerless(
  createdBy: string,
  workspace: WorkspaceRecord | undefined,
  usersById: Map<string, PublicUser>,
): boolean {
  if (!workspace) return true
  if (!workspace.members.includes(createdBy)) return true
  const creator = usersById.get(createdBy)
  if (!creator) return true
  if (creator.disabledAt !== null) return true
  return false
}

/** 盘点全部 Agent Token（跨工作区），并标记归属失效（ownerless）的 Token。 */
export async function getInstanceAgentTokens(): Promise<InstanceAgentToken[]> {
  const [agents, workspaces, users] = await Promise.all([
    listAllAgentRecords(),
    listAllWorkspaces(),
    listUsers(),
  ])
  const workspaceById = new Map(workspaces.map((item) => [item.id, item]))
  const usersById = new Map(users.map((item) => [item.id, item]))
  return agents.map((agent) => {
    const workspace = workspaceById.get(agent.workspaceId)
    const creator = usersById.get(agent.createdBy)
    return {
      id: agent.id,
      workspaceId: agent.workspaceId,
      workspaceName: workspace?.name ?? '（未知工作区）',
      name: agent.name,
      modelId: agent.modelId,
      description: agent.description,
      scopes: agent.scopes,
      createdAt: agent.createdAt,
      createdBy: agent.createdBy,
      createdByName: creator ? creator.name || creator.username : '（账号已删除）',
      lastUsedAt: agent.lastUsedAt,
      ownerless: computeOwnerless(agent.createdBy, workspace, usersById),
    }
  })
}

/** 实例概览指标。 */
export async function getInstanceOverview(): Promise<InstanceOverview> {
  const [users, workspaces, settings, tokens] = await Promise.all([
    listUsers(),
    listAllWorkspaces(),
    getInstanceSettings(),
    getInstanceAgentTokens(),
  ])
  const runCounts = await Promise.all(workspaces.map((record) => countWorkspaceRuns(record)))
  const totalAgentRuns = runCounts.reduce((sum, item) => sum + item.total, 0)
  const agentRunsLast24h = runCounts.reduce((sum, item) => sum + item.last24h, 0)
  const disabledUsers = users.filter((user) => user.disabledAt !== null).length
  return {
    totalUsers: users.length,
    activeUsers: users.length - disabledUsers,
    disabledUsers,
    instanceOwnerCount: users.filter(
      (user) => user.role === 'instance_owner' && user.disabledAt === null,
    ).length,
    totalWorkspaces: workspaces.length,
    archivedWorkspaces: workspaces.filter((item) => item.archivedAt !== null).length,
    totalAgentTokens: tokens.length,
    ownerlessAgentTokens: tokens.filter((item) => item.ownerless).length,
    totalAgentRuns,
    agentRunsLast24h,
    registration: settings.registration,
    autoJoinDefaultWorkspace: settings.autoJoinDefaultWorkspace,
    modelConfig: getModelConfigInfo(),
  }
}

/** 实例用户列表（含活动统计与资源计数）。 */
export async function getInstanceUsers(): Promise<InstanceUser[]> {
  const [users, sessions, workspaces, agents] = await Promise.all([
    listUsers(),
    getSessionStats(),
    listAllWorkspaces(),
    listAllAgentRecords(),
  ])
  return users.map((user) => {
    const stat = sessions.get(user.id)
    return {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      createdAt: user.createdAt,
      disabledAt: user.disabledAt,
      sessionCount: stat?.sessionCount ?? 0,
      lastActiveAt: stat?.lastActiveAt ?? null,
      workspaceCount: workspaces.filter((record) => record.members.includes(user.id)).length,
      agentTokenCount: agents.filter((agent) => agent.createdBy === user.id).length,
    }
  })
}

/** 实例工作区列表（仅注册表元数据，不读取工作区内容）。 */
export async function getInstanceWorkspaces(): Promise<InstanceWorkspace[]> {
  const [workspaces, users, agents] = await Promise.all([
    listAllWorkspaces(),
    listUsers(),
    listAllAgentRecords(),
  ])
  const usersById = new Map(users.map((user) => [user.id, user]))
  return workspaces.map((record) => {
    const owner = usersById.get(record.ownerId)
    return {
      id: record.id,
      name: record.name,
      isDefault: record.isDefault,
      ownerId: record.ownerId,
      ownerName: owner ? owner.name || owner.username : null,
      memberCount: record.members.length,
      adminCount: record.admins.length,
      agentTokenCount: agents.filter((agent) => agent.workspaceId === record.id).length,
      archivedAt: record.archivedAt,
      createdAt: record.createdAt,
    }
  })
}

/** 审计日志查询（实例管理台）。 */
export async function getInstanceAuditLog(query: AuditQuery) {
  return listAuditEvents(query)
}

/** 实例管理员 / 所有者跨工作区应急吊销 Agent Token；写审计。 */
export async function revokeInstanceAgentToken(actor: PublicUser, id: string): Promise<boolean> {
  if (actor.role !== 'instance_owner' && actor.role !== 'instance_admin') {
    throw new Error('需要实例管理员权限')
  }
  const revoked = await revokeAgentById(id)
  if (revoked === null) return false
  await appendAuditEvent({
    actor: auditActorFromUser(actor),
    action: 'agent_token.revoked_admin',
    targetType: 'agent_token',
    targetId: revoked.id,
    workspaceId: revoked.workspaceId,
    detail: `实例管理台应急吊销 Agent Token：${revoked.name}`,
  })
  return true
}
