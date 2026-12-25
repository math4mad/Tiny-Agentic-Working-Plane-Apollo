import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Actor } from '../src/domain/activity'
import { resolveAgentToken, type PublicAgent } from './agents'
import { resolveUserFromRequest, type PublicUser } from './auth'
import { workspaceInfo } from './storage'
import { isWorkspaceMember } from './workspaces'

/**
 * GraphQL context：HTTP 与 WebSocket（Subscriptions）共用。
 *
 * 两种认证主体：
 * - Human：HTTP-only Cookie 会话（`user` + actor kind human），且必须是当前工作区成员；
 * - Agent：`Authorization: Bearer wp_agent_...`（`agent` + actor kind agent），按 Token 所属工作区隔离。
 * 请求目标工作区由 server/index 或 graphql-ws context 通过 `runWithWorkspace` 绑定。
 */
export interface GraphQLContext {
  user: PublicUser | null
  agent: PublicAgent | null
  actor: Actor
  workspaceId: string
  req: IncomingMessage | null
  res: ServerResponse | null
}

/** 根据请求解析会话或 Agent Token 并派生 actor。 */
export async function resolveContextParts(req: IncomingMessage): Promise<{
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
        user: null,
        agent,
        actor: { kind: 'agent', name: agent.name, modelId: agent.modelId },
        workspaceId,
      }
    }
    return {
      user: null,
      agent: null,
      actor: { kind: 'agent', name: 'Anonymous Agent', modelId: null },
      workspaceId,
    }
  }

  const candidate = await resolveUserFromRequest(req)
  const user = candidate !== null && (await isWorkspaceMember(workspaceId, candidate.id)) ? candidate : null
  const actor: Actor = user
    ? { kind: 'human', name: user.name || user.username, modelId: null }
    : { kind: 'human', name: 'Anonymous', modelId: null }
  return { user, agent: null, actor, workspaceId }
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
