import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Actor } from '../src/domain/activity'
import { resolveAgentToken, type PublicAgent } from './agents'
import { resolveDaemonToken, type ResolvedDaemonToken } from './localDaemonTokens'
import { resolveUserFromRequest, type PublicUser } from './auth'
import { workspaceInfo } from './storage'
import { isWorkspaceMember } from './workspaces'
import { loadProjectAccessSnapshot } from './projectMembers'
import type { ProjectAccessSnapshot } from '../src/domain/projectAccess'

/**
 * GraphQL context：HTTP 与 WebSocket（Subscriptions）共用。
 *
 * 认证主体：
 * - Human 账号（`account`）：HTTP-only Cookie 会话解析出的有效账号（已禁用账号会被拒绝）；
 *   不要求是当前工作区成员，供实例管理 / 工作区管理接口使用；
 * - Human 工作区成员（`user`）：`account` 同时是当前工作区成员时才设置；
 * - Agent：`Authorization: Bearer wp_agent_...`（`agent` + actor kind agent），按 Token 所属工作区隔离。
 * 请求目标工作区由 server/index 或 graphql-ws context 通过 `runWithWorkspace` 绑定。
 */
export interface GraphQLContext {
  /** 已认证的有效账号（不论是否为当前工作区成员）。 */
  account: PublicUser | null
  /** 当前工作区的 Human 成员（数据访问权限用）。 */
  user: PublicUser | null
  agent: PublicAgent | null
  /** 本地 CLI daemon 专用 Token 主体（`wp_daemon_...`）；仅可调用本地运行协议接口。 */
  daemon?: ResolvedDaemonToken | null
  actor: Actor
  workspaceId: string
  req: IncomingMessage | null
  res: ServerResponse | null
  /** 项目级角色快照（由 context 构建时加载；测试 / 旧上下文缺省时按 legacy 兼容回退）。 */
  projectAccess?: ProjectAccessSnapshot
}

/** 根据请求解析会话或 Agent Token 并派生 actor。 */
export async function resolveContextParts(req: IncomingMessage): Promise<{
  account: PublicUser | null
  user: PublicUser | null
  agent: PublicAgent | null
  daemon: ResolvedDaemonToken | null
  actor: Actor
  workspaceId: string
  projectAccess?: ProjectAccessSnapshot
}> {
  const { workspaceId } = await workspaceInfo()

  const authorization = req.headers.authorization
  if (typeof authorization === 'string' && authorization.trim().length > 0) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim())
    if (match) {
      const rawToken = match[1].trim()
      const daemon = await resolveDaemonToken(rawToken)
      if (daemon !== null && daemon.workspaceId === workspaceId) {
        return {
          account: null,
          user: null,
          agent: null,
          daemon,
          actor: { kind: 'agent', name: `daemon:${daemon.name}`, modelId: null },
          workspaceId,
          projectAccess: await loadProjectAccessSnapshot(workspaceId, {
            userId: null,
            isAgent: true,
          }),
        }
      }
    }
    const agent = match ? await resolveAgentToken(match[1].trim()) : null
    if (agent !== null) {
      return {
        account: null,
        user: null,
        agent,
        daemon: null,
        actor: { kind: 'agent', name: agent.name, modelId: agent.modelId },
        workspaceId,
        projectAccess: await loadProjectAccessSnapshot(workspaceId, {
          userId: null,
          isAgent: true,
        }),
      }
    }
    return {
      account: null,
      user: null,
      agent: null,
      daemon: null,
      actor: { kind: 'agent', name: 'Anonymous Agent', modelId: null },
      workspaceId,
    }
  }

  const candidate = await resolveUserFromRequest(req)
  const account = candidate
  const user = candidate !== null && (await isWorkspaceMember(workspaceId, candidate.id)) ? candidate : null
  const actor: Actor = user
    ? { kind: 'human', name: user.name || user.username, modelId: null }
    : { kind: 'human', name: 'Anonymous', modelId: null }
  const projectAccess =
    user !== null
      ? await loadProjectAccessSnapshot(workspaceId, { userId: user.id, isAgent: false })
      : undefined
  return { account, user, agent: null, daemon: null, actor, workspaceId, projectAccess }
}

/** 构造 Apollo Server HTTP context。 */
export async function buildContext({
  req,
  res,
}: {
  req: IncomingMessage
  res: ServerResponse
}): Promise<GraphQLContext> {
  const parts = await resolveContextParts(req)
  return { ...parts, req, res }
}

/** 构造 graphql-ws 订阅 context（WebSocket 升级请求携带同一 Cookie / Authorization）。 */
export async function buildWsContext(req: IncomingMessage): Promise<GraphQLContext> {
  const parts = await resolveContextParts(req)
  return { ...parts, req: null, res: null }
}
