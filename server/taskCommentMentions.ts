/**
 * 任务评论 @提及解析（Plane 吸纳 P0-1b）。
 *
 * - 合并正文 `@token` 与结构化 mentions[]；
 * - 解析 Human（仅当前工作区成员：id / username / name）与 Agent（当前工作区：id / name）；
 * - 只保留对当前任务可见的提及对象（private 任务 / Agent 项目范围）；不可见或不存在则静默忽略，
 *   避免通过提及探测不可见用户或任务；
 * - 返回规范化后的 mentions（Human / Agent 的稳定 id，供持久化与前端高亮）与通知接收者。
 */
import { extractTaskCommentMentionTokens } from '../src/domain/taskComment'
import type { Task } from '../src/domain/task'
import type { PublicAgent } from './agents'
import { listAgents } from './agents'
import { listUsers } from './auth'
import type { GraphQLContext } from './context'
import { canViewTask } from './taskAccess'
import { getWorkspaceMemberIds } from './workspaces'

export interface MentionRecipient {
  kind: 'human' | 'agent'
  id: string
  name: string
  /** Human 的用户名（用于前端显示 @username）；Agent 为 null。 */
  username: string | null
}

export interface ResolvedTaskCommentMentions {
  /** 规范化、去重后的被提及对象 id 列表（Human userId / Agent id）。 */
  mentions: string[]
  recipients: MentionRecipient[]
}

function rawMentionTokens(body: string, structured?: readonly string[] | null): string[] {
  const tokens: string[] = []
  const push = (value: unknown): void => {
    if (typeof value !== 'string') return
    const token = value.trim().replace(/^@+/, '').trim()
    if (token.length > 0) tokens.push(token)
  }
  if (Array.isArray(structured)) {
    for (const item of structured) push(item)
  }
  for (const token of extractTaskCommentMentionTokens(body)) push(token)
  return tokens
}

/**
 * 解析评论中可通知的提及对象。
 * `context` 仅用于工作区与身份类型，不依赖当前调用者是否可见（调用方已校验任务）。
 */
export async function resolveTaskCommentMentions(input: {
  task: Task
  body: string
  mentions?: readonly string[] | null
  workspaceId?: string
}): Promise<ResolvedTaskCommentMentions> {
  const tokens = rawMentionTokens(input.body, input.mentions)
  if (tokens.length === 0) return { mentions: [], recipients: [] }

  const workspaceId = input.workspaceId
  const memberIds = new Set(
    workspaceId !== undefined ? await getWorkspaceMemberIds(workspaceId) : (await listUsers()).map((u) => u.id),
  )
  const [users, agents] = await Promise.all([listUsers(), listAgents()])
  const memberUsers = users.filter((user) => memberIds.has(user.id))

  const userByKey = new Map<string, (typeof memberUsers)[number]>()
  for (const user of memberUsers) {
    for (const key of [user.id, user.username, user.name]) {
      const normalized = key.trim().toLowerCase()
      if (normalized.length > 0 && !userByKey.has(normalized)) userByKey.set(normalized, user)
    }
  }
  const agentByKey = new Map<string, PublicAgent>()
  for (const agent of agents) {
    for (const key of [agent.id, agent.name]) {
      const normalized = key.trim().toLowerCase()
      if (normalized.length > 0 && !agentByKey.has(normalized)) agentByKey.set(normalized, agent)
    }
  }

  const mentions: string[] = []
  const recipients: MentionRecipient[] = []
  const seen = new Set<string>()
  for (const token of tokens) {
    const key = token.toLowerCase()
    const user = userByKey.get(key)
    if (user !== undefined) {
      if (!canViewTask(input.task, { user, agent: null })) continue
      const dedupeKey = `human:${user.id}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      mentions.push(user.id)
      recipients.push({
        kind: 'human',
        id: user.id,
        name: user.name || user.username,
        username: user.username,
      })
      continue
    }
    const agent = agentByKey.get(key)
    if (agent !== undefined) {
      if (!canViewTask(input.task, { user: null, agent })) continue
      const dedupeKey = `agent:${agent.id}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      mentions.push(agent.id)
      recipients.push({ kind: 'agent', id: agent.id, name: agent.name, username: null })
    }
  }
  return { mentions, recipients }
}

export type MentionContext = Pick<GraphQLContext, 'workspaceId'>
