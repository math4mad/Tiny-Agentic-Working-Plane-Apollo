/**
 * Chat 会话本地缓存：空状态、localStorage 恢复与防抖持久化。
 */
import {
  sortChatMessages,
  type AgentChatState,
  type ChatLogLine,
  type ChatMessage,
  type ChatRoleChoice,
} from '@/domain/agentChat'

/** 会话仓库中持久化所需的字段子集。 */
export interface PersistableChatSession {
  key: string
  state: AgentChatState
  knownRunIds: Set<string>
  persistTimer: number | null
}

const STORAGE_PREFIX = 'working-plane.agent-chat.v1.'
export const MAX_LOGS = 240
const PERSIST_MESSAGES = 80
const PERSIST_LOGS = 120
export const HISTORY_LIMIT = 12
export const RUN_START_DELAY_MS = 180

export const ROLE_CHOICES: readonly ChatRoleChoice[] = [
  'plan',
  'coding',
  'test',
  'reviewer',
  'research',
  'team',
]

export function emptyState(): AgentChatState {
  return {
    attachedTaskIds: [],
    roleChoice: 'plan',
    expertId: null,
    messages: [],
    logs: [],
    running: false,
    activeRunId: null,
    activeTaskId: null,
    activeRole: null,
    statusText: null,
    error: null,
    historyLoadingTaskIds: [],
  }
}

function storageKey(key: string): string {
  return `${STORAGE_PREFIX}${key}`
}

/** 从 localStorage 恢复会话（损坏或不可用时回退空状态）。 */
export function hydrateState(session: PersistableChatSession): void {
  if (typeof window === 'undefined') return
  try {
    const raw = window.localStorage.getItem(storageKey(session.key))
    if (raw === null) return
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return
    const record = parsed as Record<string, unknown>

    if (Array.isArray(record.attachedTaskIds)) {
      session.state.attachedTaskIds = record.attachedTaskIds.filter(
        (id): id is string => typeof id === 'string' && id.length > 0,
      )
    }
    if (typeof record.roleChoice === 'string' && ROLE_CHOICES.includes(record.roleChoice as ChatRoleChoice)) {
      session.state.roleChoice = record.roleChoice as ChatRoleChoice
    }
    session.state.expertId =
      typeof record.expertId === 'string' && record.expertId.length > 0
        ? record.expertId
        : null
    if (Array.isArray(record.messages)) {
      const messages: ChatMessage[] = []
      for (const item of record.messages) {
        if (typeof item !== 'object' || item === null) continue
        const rawMessage = item as Record<string, unknown>
        if (rawMessage.kind !== 'user' && rawMessage.kind !== 'agent') continue
        if (typeof rawMessage.id !== 'string' || typeof rawMessage.text !== 'string') continue
        if (typeof rawMessage.createdAt !== 'string') continue
        const message = rawMessage as unknown as ChatMessage
        if (message.kind === 'agent' && message.status === 'streaming') {
          // 页面刷新后流式连接已断开：保留已生成内容并标记为已中断。
          message.status = 'cancelled'
          message.error = null
        }
        if (message.kind === 'agent' && typeof message.runId === 'string') {
          session.knownRunIds.add(message.runId)
        }
        messages.push(message)
      }
      session.state.messages = sortChatMessages(messages)
    }
    if (Array.isArray(record.logs)) {
      const logs: ChatLogLine[] = []
      for (const item of record.logs) {
        if (typeof item !== 'object' || item === null) continue
        const rawLine = item as Record<string, unknown>
        if (
          typeof rawLine.id !== 'string' ||
          typeof rawLine.text !== 'string' ||
          typeof rawLine.at !== 'string'
        ) {
          continue
        }
        if (
          rawLine.kind !== 'cmd' &&
          rawLine.kind !== 'info' &&
          rawLine.kind !== 'ok' &&
          rawLine.kind !== 'warn' &&
          rawLine.kind !== 'error'
        ) {
          continue
        }
        logs.push(rawLine as unknown as ChatLogLine)
      }
      session.state.logs = logs.slice(-MAX_LOGS)
    }
  } catch {
    // 存储不可用或内容损坏：从空状态开始。
  }
}

function persistSession(session: PersistableChatSession): void {
  session.persistTimer = null
  if (typeof window === 'undefined') return
  try {
    const payload = {
      attachedTaskIds: session.state.attachedTaskIds,
      roleChoice: session.state.roleChoice,
      expertId: session.state.expertId,
      messages: session.state.messages.slice(-PERSIST_MESSAGES),
      logs: session.state.logs.slice(-PERSIST_LOGS),
    }
    window.localStorage.setItem(storageKey(session.key), JSON.stringify(payload))
  } catch {
    // 超出配额或隐私模式：忽略持久化失败，不影响会话使用。
  }
}

export function schedulePersist(session: PersistableChatSession): void {
  if (typeof window === 'undefined') return
  if (session.persistTimer !== null) window.clearTimeout(session.persistTimer)
  session.persistTimer = window.setTimeout(() => persistSession(session), 350)
}

