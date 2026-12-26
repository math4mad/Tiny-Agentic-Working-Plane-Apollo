import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Actor } from '../src/domain/activity'
import { resolveAgentToken, type PublicAgent } from './agents'
import { resolveUserFromRequest, type PublicUser } from './auth'
import { workspaceInfo } from './storage'
import { isWorkspaceMember } from './workspaces'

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
  actor: Actor
  workspaceId: string
  req: IncomingMessage | null
  res: ServerResponse | null
}

/** 根据请求解析会话或 Agent Token 并派生 actor。 */
export async function resolveContextParts(req: IncomingMessage): Promise<{
  account: PublicUser | null
  user: PublicUser | null
  agent: PublicAgent | null
  actor: Actor
  workspaceId: string
}> {
  const { workspaceId } = await workspaceInfo()

  const authorization = req.headers.authorization
  if (typeof authorization === 'string' && authorization.trim().length > 0) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim())
    const agent = match ? await resolveAgentToken(match[1].trim()) : null
    if (agent !== null) {
      return {
        account: null,
        user: null,
        agent,
        actor: { kind: 'agent', name: agent.name, modelId: agent.modelId },
        workspaceId,
      }
    }
    return {
      account: null,
      user: null,
      agent: null,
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
  return { account, user, agent: null, actor, workspaceId }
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
