/**
 * Chat 会话状态仓库（按 工作区 + 项目 隔离的轻量外部 store）。
 *
 * 为什么放在模块级而不是组件 state：
 * - 项目页签切换会卸载 Chat 面板，但 Agent 运行与流式订阅需要继续；
 * - 同一项目重新进入 Chat 页签时能直接恢复消息、日志与已关联任务卡；
 * - 组件通过 `useSyncExternalStore` 订阅快照，写操作集中在本模块。
 *
 * 职责：
 * - 发送消息：按已关联任务卡逐个调用 runAgent / runTeamPipeline，先订阅 agentRunEvent 再触发 mutation；
 * - 流式事件合并为 Agent 消息气泡与终端日志；
 * - 历史加载：读取 agentRuns 与 Memo / Review 正文，重建历史 Agent 回复（按 runId 去重）；
 * - 本地缓存：把消息 / 日志 / 关联任务写入 localStorage，刷新页面后仍能保留用户提问。
 */
import { apolloClient } from '@/apollo/client'
import { AGENT_RUN_EVENT_SUBSCRIPTION } from '@/apollo/agentRuntimeGraphql'
import { cancelAgentRun, fetchAgentRuns, runAgent, runTeamPipeline } from '@/api/agentRuntime'
import { fetchMemoBody, fetchReviewBody } from '@/api/activity'
import {
  chatErrorMessage,
  formatDuration,
  formatTokens,
  sortChatMessages,
  type AgentChatState,
  type AgentRunEvent,
  type AgentRunRecord,
  type AgentRunResult,
  type ChatLogLine,
  type ChatMessage,
  type ChatRoleChoice,
} from '@/domain/agentChat'

const STORAGE_PREFIX = 'working-plane.agent-chat.v1.'
const MAX_LOGS = 240
const PERSIST_MESSAGES = 80
const PERSIST_LOGS = 120
const HISTORY_LIMIT = 12
const RUN_START_DELAY_MS = 180

const ROLE_CHOICES: readonly ChatRoleChoice[] = [
  'plan',
  'coding',
  'test',
  'reviewer',
  'research',
  'team',
]

/** 会话仓库的只读订阅接口。 */
export interface AgentChatStore {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => AgentChatState
}

interface ChatSession {
  key: string
  state: AgentChatState
  listeners: Set<() => void>
  /** 已加载过历史（或正在加载）的任务 id。 */
  loadedHistory: Set<string>
  /** 已知的 runId（用于历史与实时去重）。 */
  knownRunIds: Set<string>
  /** 已记录过「开始流式输出」日志的 runId。 */
  streamLogged: Set<string>
  /** 当前持有的订阅：taskId → unsubscribe。 */
  subscriptions: Map<string, () => void>
  /** 任务 id → 标题（用于用户气泡与日志）。 */
  taskTitles: Map<string, string>
  cancelRequested: boolean
  persistTimer: number | null
}

const sessions = new Map<string, ChatSession>()
let logSequence = 0

function newId(prefix: string): string {
  try {
    return `${prefix}:${crypto.randomUUID()}`
  } catch {
    return `${prefix}:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  }
}

function emptyState(): AgentChatState {
  return {
    attachedTaskIds: [],
    roleChoice: 'plan',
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
function hydrateState(session: ChatSession): void {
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

function persistSession(session: ChatSession): void {
  session.persistTimer = null
  if (typeof window === 'undefined') return
  try {
    const payload = {
      attachedTaskIds: session.state.attachedTaskIds,
      roleChoice: session.state.roleChoice,
      messages: session.state.messages.slice(-PERSIST_MESSAGES),
      logs: session.state.logs.slice(-PERSIST_LOGS),
    }
    window.localStorage.setItem(storageKey(session.key), JSON.stringify(payload))
  } catch {
    // 超出配额或隐私模式：忽略持久化失败，不影响会话使用。
  }
}

function schedulePersist(session: ChatSession): void {
  if (typeof window === 'undefined') return
  if (session.persistTimer !== null) window.clearTimeout(session.persistTimer)
  session.persistTimer = window.setTimeout(() => persistSession(session), 350)
}

function notify(session: ChatSession): void {
  for (const listener of session.listeners) listener()
}

function updateState(session: ChatSession, patch: Partial<AgentChatState>): void {
  session.state = { ...session.state, ...patch }
  schedulePersist(session)
  notify(session)
}

function getOrCreateSession(key: string): ChatSession {
  const existing = sessions.get(key)
  if (existing !== undefined) return existing
  const session: ChatSession = {
    key,
    state: emptyState(),
    listeners: new Set(),
    loadedHistory: new Set(),
    knownRunIds: new Set(),
    streamLogged: new Set(),
    subscriptions: new Map(),
    taskTitles: new Map(),
    cancelRequested: false,
    persistTimer: null,
  }
  hydrateState(session)
  sessions.set(key, session)
  return session
}

/** 获取某个项目 Chat 会话的稳定 store（供 useSyncExternalStore 使用）。 */
export function getChatStore(key: string): AgentChatStore {
  const session = getOrCreateSession(key)
  return {
    subscribe: (listener) => {
      session.listeners.add(listener)
      return () => {
        session.listeners.delete(listener)
      }
    },
    getSnapshot: () => session.state,
  }
}

function pushLog(session: ChatSession, kind: ChatLogLine['kind'], text: string): void {
  logSequence += 1
  const line: ChatLogLine = {
    id: `log:${Date.now()}:${logSequence}`,
    at: new Date().toISOString(),
    kind,
    text,
  }
  updateState(session, { logs: [...session.state.logs.slice(-(MAX_LOGS - 1)), line] })
}

/** 按 id（`run:<runId>`）写入或合并一条 Agent 消息。 */
function upsertAgentMessage(session: ChatSession, message: ChatMessage): void {
  const exists = session.state.messages.some((item) => item.id === message.id)
  const messages = exists
    ? session.state.messages.map((item) => (item.id === message.id ? { ...item, ...message } : item))
    : [...session.state.messages, message]
  updateState(session, { messages })
}

function findAgentMessage(session: ChatSession, runId: string): ChatMessage | undefined {
  return session.state.messages.find((item) => item.kind === 'agent' && item.runId === runId)
}

function taskLabel(session: ChatSession, taskId: string): string {
  if (taskId.startsWith('project:')) return '「项目对话」'
  const title = session.taskTitles.get(taskId)
  return title !== undefined && title.length > 0 ? `「${title}」` : taskId.slice(0, 8)
}

function shortRunId(runId: string): string {
  return runId.slice(0, 8)
}

/** 订阅某个任务的 Agent 运行事件（同一任务复用已有订阅）。 */
function ensureTaskSubscription(session: ChatSession, taskId: string): void {
  if (session.subscriptions.has(taskId)) return
  const subscription = apolloClient
    .subscribe<{ agentRunEvent: AgentRunEvent }>({
      query: AGENT_RUN_EVENT_SUBSCRIPTION,
      variables: { taskId },
    })
    .subscribe({
      next: ({ data }) => {
        const event = data?.agentRunEvent
        if (event !== undefined && event !== null) handleRunEvent(session, event)
      },
      // 断线重连由 graphql-ws 处理；避免未处理错误打断会话。
      error: () => undefined,
    })
  session.subscriptions.set(taskId, () => subscription.unsubscribe())
}

function releaseTaskSubscription(session: ChatSession, taskId: string): void {
  const unsubscribe = session.subscriptions.get(taskId)
  if (unsubscribe === undefined) return
  session.subscriptions.delete(taskId)
  try {
    unsubscribe()
  } catch {
    // ignore
  }
}

async function requestCancelRun(session: ChatSession, runId: string): Promise<void> {
  try {
    const ok = await cancelAgentRun(runId)
    pushLog(
      session,
      ok ? 'warn' : 'info',
      ok
        ? `已发送取消请求 · run ${shortRunId(runId)}`
        : `取消请求未命中运行 · run ${shortRunId(runId)}`,
    )
  } catch (cause) {
    pushLog(session, 'error', `取消运行失败：${chatErrorMessage(cause)}`)
  }
}

/** 处理一条 Agent 流式事件。 */
function handleRunEvent(session: ChatSession, event: AgentRunEvent): void {
  const known = session.knownRunIds.has(event.runId)
  if (event.type === 'started') {
    if (!known) {
      session.knownRunIds.add(event.runId)
      upsertAgentMessage(session, {
        id: `run:${event.runId}`,
        kind: 'agent',
        taskId: event.taskId,
        text: '',
        createdAt: event.createdAt,
        role: event.role,
        model: event.model,
        status: 'streaming',
        runId: event.runId,
        history: false,
      })
    }
    pushLog(
      session,
      'info',
      `[${shortRunId(event.runId)}] ${event.role} started · ${event.model} · ${taskLabel(session, event.taskId)}`,
    )
    if (
      session.state.running &&
      session.state.activeTaskId === event.taskId &&
      session.state.activeRunId === null
    ) {
      updateState(session, {
        activeRunId: event.runId,
        activeRole: event.role,
        statusText: `${event.role} · ${event.model} · 等待输出…`,
      })
      if (session.cancelRequested) void requestCancelRun(session, event.runId)
    }
    return
  }

  if (event.type === 'delta') {
    const delta = event.delta ?? ''
    const existing = findAgentMessage(session, event.runId)
    session.knownRunIds.add(event.runId)
    let nextText: string
    if (existing === undefined) {
      nextText = delta
      upsertAgentMessage(session, {
        id: `run:${event.runId}`,
        kind: 'agent',
        taskId: event.taskId,
        text: nextText,
        createdAt: event.createdAt,
        role: event.role,
        model: event.model,
        status: 'streaming',
        runId: event.runId,
        history: false,
      })
    } else {
      nextText = existing.text + delta
      upsertAgentMessage(session, { ...existing, text: nextText, status: 'streaming' })
    }
    if (!session.streamLogged.has(event.runId)) {
      session.streamLogged.add(event.runId)
      pushLog(session, 'info', `[${shortRunId(event.runId)}] ${event.role} streaming…`)
    }
    if (session.state.running && session.state.activeRunId === event.runId) {
      updateState(session, {
        statusText: `${event.role} · ${event.model} · 已生成 ${nextText.length} 字`,
      })
    }
    return
  }

  if (event.type === 'completed') {
    const existing = findAgentMessage(session, event.runId)
    const patch: ChatMessage = {
      id: `run:${event.runId}`,
      kind: 'agent',
      taskId: event.taskId,
      text: existing?.text ?? '',
      createdAt: existing?.createdAt ?? event.createdAt,
      role: event.role,
      model: event.model,
      status: 'completed',
      runId: event.runId,
      durationMs: event.durationMs,
      inputTokens: event.inputTokens,
      outputTokens: event.outputTokens,
      error: null,
      history: existing?.history ?? false,
    }
    session.knownRunIds.add(event.runId)
    upsertAgentMessage(session, patch)
    pushLog(
      session,
      'ok',
      `[${shortRunId(event.runId)}] ${event.role} completed · ${formatDuration(event.durationMs)} · ${formatTokens(event.inputTokens)} in / ${formatTokens(event.outputTokens)} out`,
    )
    if (session.state.activeRunId === event.runId) {
      updateState(session, {
        activeRunId: null,
        activeRole: null,
        statusText: session.state.roleChoice === 'team' ? '等待下一个角色…' : '收尾中…',
      })
    }
    return
  }

  // failed / cancelled
  const existing = findAgentMessage(session, event.runId)
  const cancelled = event.type === 'cancelled'
  session.knownRunIds.add(event.runId)
  upsertAgentMessage(session, {
    id: `run:${event.runId}`,
    kind: 'agent',
    taskId: event.taskId,
    text: existing?.text ?? '',
    createdAt: existing?.createdAt ?? event.createdAt,
    role: event.role,
    model: event.model,
    status: cancelled ? 'cancelled' : 'failed',
    runId: event.runId,
    durationMs: event.durationMs,
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
    error: cancelled ? null : (event.error ?? '运行失败'),
    history: existing?.history ?? false,
  })
  pushLog(
    session,
    cancelled ? 'warn' : 'error',
    `[${shortRunId(event.runId)}] ${event.role} ${cancelled ? 'cancelled' : 'failed'}${cancelled ? '' : ` · ${event.error ?? ''}`}`,
  )
  if (session.state.activeRunId === event.runId) {
    updateState(session, {
      activeRunId: null,
      activeRole: null,
      statusText: cancelled ? '取消中…' : '收尾中…',
    })
  }
}

/** 把一次运行结果写入消息（补齐流式事件未覆盖的最终正文与产出 id）。 */
function applyRunResult(session: ChatSession, run: AgentRunResult): void {
  const existing = findAgentMessage(session, run.runId)
  const createdAt = existing?.createdAt ?? new Date().toISOString()
  session.knownRunIds.add(run.runId)
  upsertAgentMessage(session, {
    id: `run:${run.runId}`,
    kind: 'agent',
    taskId: run.taskId,
    text: run.text,
    createdAt,
    role: run.role,
    model: run.model,
    status: 'completed',
    runId: run.runId,
    durationMs: run.durationMs,
    inputTokens: run.inputTokens,
    outputTokens: run.outputTokens,
    memoId: run.memo?.id ?? null,
    submissionId: run.submission?.id ?? null,
    reviewId: run.review?.id ?? null,
    changedFiles: run.changedFiles,
    error: null,
    history: existing?.history ?? false,
  })
  if (run.memo !== null) {
    pushLog(session, 'ok', `Memo 已写入：${run.memo.title}`)
  }
  if (run.review !== null) {
    pushLog(session, 'ok', `Review 已写入：评分 ${run.review.rating}/5`)
  }
  if (run.submission !== null) {
    pushLog(session, 'ok', `Submission 已写入：${run.submission.hash}`)
  }
  if (run.changedFiles.length > 0) {
    pushLog(session, 'info', `改动文件：${run.changedFiles.join(', ')}`)
  }
}

/** 历史运行记录 → 聊天消息（正文来自 Memo / Review）。 */
async function recordToMessage(record: AgentRunRecord): Promise<ChatMessage> {
  let text = ''
  let bodyError: string | null = null
  if (record.memoId !== null) {
    try {
      text = await fetchMemoBody(record.memoId)
    } catch (cause) {
      bodyError = chatErrorMessage(cause)
    }
  } else if (record.reviewId !== null) {
    try {
      text = await fetchReviewBody(record.reviewId)
    } catch (cause) {
      bodyError = chatErrorMessage(cause)
    }
  }
  const status =
    record.status === 'running'
      ? 'streaming'
      : record.status === 'failed'
        ? 'failed'
        : record.status === 'cancelled'
          ? 'cancelled'
          : 'completed'
  return {
    id: `run:${record.runId}`,
    kind: 'agent',
    taskId: record.taskId,
    text,
    createdAt: record.startedAt,
    role: record.role,
    actorName: record.actorName,
    model: record.model,
    status,
    runId: record.runId,
    durationMs: record.durationMs,
    inputTokens: record.inputTokens,
    outputTokens: record.outputTokens,
    memoId: record.memoId,
    submissionId: record.submissionId,
    reviewId: record.reviewId,
    changedFiles: record.changedFiles,
    error: record.status === 'failed' ? (record.error ?? '运行失败') : bodyError,
    history: true,
  }
}

/** 载入某个任务的历史 Agent 运行记录（幂等；force 时重新拉取并更新）。 */
export async function ensureTaskHistory(
  key: string,
  taskId: string,
  options: { force?: boolean } = {},
): Promise<void> {
  const session = getOrCreateSession(key)
  const force = options.force === true
  if (!force && session.loadedHistory.has(taskId)) return
  session.loadedHistory.add(taskId)
  if (!session.state.historyLoadingTaskIds.includes(taskId)) {
    updateState(session, {
      historyLoadingTaskIds: [...session.state.historyLoadingTaskIds, taskId],
    })
  }
  try {
    const records = await fetchAgentRuns(taskId, HISTORY_LIMIT)
    let added = 0
    let updated = 0
    for (const record of records) {
      if (session.knownRunIds.has(record.runId)) {
        if (!force) continue
        const existing = findAgentMessage(session, record.runId)
        if (existing === undefined || existing.status === 'streaming') continue
        const message = await recordToMessage(record)
        upsertAgentMessage(session, { ...existing, ...message, history: existing.history })
        updated += 1
        continue
      }
      const message = await recordToMessage(record)
      session.knownRunIds.add(record.runId)
      upsertAgentMessage(session, message)
      added += 1
    }
    if (added > 0 || updated > 0) {
      updateState(session, { messages: sortChatMessages(session.state.messages) })
      pushLog(
        session,
        'info',
        `已载入任务${taskLabel(session, taskId)}的 Agent 运行记录（新增 ${added} 条${updated > 0 ? `，更新 ${updated} 条` : ''}）`,
      )
    }
  } catch (cause) {
    session.loadedHistory.delete(taskId)
    pushLog(session, 'warn', `载入历史失败：${chatErrorMessage(cause)}`)
  } finally {
    updateState(session, {
      historyLoadingTaskIds: session.state.historyLoadingTaskIds.filter((id) => id !== taskId),
    })
  }
}

/** 同步任务标题缓存（用于日志与用户消息里的任务卡标签）。 */
export function syncChatTaskTitles(
  key: string,
  tasks: ReadonlyArray<{ id: string; title: string }>,
): void {
  const session = getOrCreateSession(key)
  for (const task of tasks) session.taskTitles.set(task.id, task.title)
}

/** 关联一张任务卡到当前对话，并开始加载其历史运行记录（运行中也可预先关联下一轮任务卡）。 */
export function attachChatTask(key: string, taskId: string, title?: string): void {
  const session = getOrCreateSession(key)
  if (title !== undefined && title.length > 0) session.taskTitles.set(taskId, title)
  const already = session.state.attachedTaskIds.includes(taskId)
  if (!already) {
    updateState(session, {
      attachedTaskIds: [...session.state.attachedTaskIds, taskId],
      error: null,
    })
    pushLog(session, 'info', `关联任务${taskLabel(session, taskId)}`)
  }
  void ensureTaskHistory(key, taskId)
}

/** 从当前对话移除一张任务卡（不清除已产生的消息）。 */
export function detachChatTask(key: string, taskId: string): void {
  const session = getOrCreateSession(key)
  if (session.state.running) return
  updateState(session, {
    attachedTaskIds: session.state.attachedTaskIds.filter((id) => id !== taskId),
  })
}

/** 切换运行方式（单角色 / Team 流水线）；运行中不允许切换。 */
export function setChatRoleChoice(key: string, choice: ChatRoleChoice): void {
  const session = getOrCreateSession(key)
  if (session.state.running) return
  if (session.state.roleChoice === choice) return
  updateState(session, { roleChoice: choice })
}

/** 清空错误提示。 */
export function clearChatError(key: string): void {
  const session = getOrCreateSession(key)
  if (session.state.error === null) return
  updateState(session, { error: null })
}

/** 刷新已关联任务的历史记录（重新拉取 agentRuns 并更新已有消息）。 */
export async function reloadChatHistory(key: string): Promise<void> {
  const session = getOrCreateSession(key)
  const taskIds = [...session.state.attachedTaskIds]
  await Promise.all(taskIds.map((taskId) => ensureTaskHistory(key, taskId, { force: true })))
}

/** 停止当前运行：请求取消 activeRunId；若尚未收到 started 事件则标记取消意图。 */
export function cancelChatRun(key: string): void {
  const session = getOrCreateSession(key)
  if (!session.state.running || session.cancelRequested) return
  session.cancelRequested = true
  pushLog(session, 'warn', '收到停止请求，正在取消当前运行…')
  updateState(session, { statusText: '取消中…' })
  const runId = session.state.activeRunId
  if (runId !== null) void requestCancelRun(session, runId)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

type ChatRunTarget =
  | { kind: 'task'; id: string }
  | { kind: 'project'; id: string }

/** 发送一条消息：有关联任务卡时按任务运行；没有任务卡时直接按项目上下文对话。 */
export async function sendChatMessage(
  key: string,
  input: {
    text: string
    fallbackText: string
    /** 当前项目 id：没有关联任务卡时用于项目直接对话。 */
    projectId?: string | null
    /** 是否追加用户消息气泡；重试已有消息时设为 false。 */
    echoUser?: boolean
    /** 指定本次运行方式（重试历史失败时沿用原角色）。 */
    roleChoice?: ChatRoleChoice
    /** 只对指定任务运行（重试单条失败消息时使用）。 */
    taskIds?: string[]
    /** 强制项目直接对话（重试无任务卡消息时使用）。 */
    projectOnly?: boolean
  },
): Promise<void> {
  const session = getOrCreateSession(key)
  if (session.state.running) return
  const attachedIds = session.state.attachedTaskIds
  const projectId = (input.projectId ?? '').trim()
  let targets: ChatRunTarget[]
  if (input.projectOnly === true || attachedIds.length === 0) {
    if (projectId.length === 0) return
    targets = [{ kind: 'project', id: `project:${projectId}` }]
  } else {
    const taskIds = (input.taskIds ?? attachedIds).filter((id) => attachedIds.includes(id))
    if (taskIds.length === 0) return
    targets = taskIds.map((id) => ({ kind: 'task' as const, id }))
  }
  const trimmed = input.text.trim()
  const messageText = trimmed.length > 0 ? trimmed : input.fallbackText
  const roleChoice = input.roleChoice ?? session.state.roleChoice
  const echoUser = input.echoUser !== false
  const taskTargets = targets.filter(
    (target): target is { kind: 'task'; id: string } => target.kind === 'task',
  )

  const userMessage: ChatMessage | null = echoUser
    ? {
        id: newId('user'),
        kind: 'user',
        taskId: null,
        text: messageText,
        createdAt: new Date().toISOString(),
        attachedTasks:
          taskTargets.length > 0
            ? taskTargets.map(({ id }) => ({
                id,
                title: session.taskTitles.get(id) ?? id.slice(0, 8),
              }))
            : undefined,
      }
    : null
  session.cancelRequested = false
  updateState(session, {
    messages: userMessage !== null ? [...session.state.messages, userMessage] : session.state.messages,
    roleChoice,
    running: true,
    error: null,
    activeRunId: null,
    activeTaskId: null,
    activeRole: null,
    statusText: roleChoice === 'team' ? '准备运行 Team 流水线…' : `准备运行 ${roleChoice}…`,
  })
  pushLog(
    session,
    'cmd',
    roleChoice === 'team'
      ? `$ runTeamPipeline · ${targets.map((target) => (target.kind === 'project' ? '项目对话' : taskLabel(session, target.id))).join('、')}`
      : `$ runAgent --role ${roleChoice} · ${targets.map((target) => (target.kind === 'project' ? '项目对话' : taskLabel(session, target.id))).join('、')}`,
  )

  try {
    for (const target of targets) {
      const targetId = target.id
      const targetLabel = target.kind === 'project' ? '项目对话' : taskLabel(session, targetId)
      if (session.cancelRequested) break
      updateState(session, {
        activeTaskId: targetId,
        activeRunId: null,
        activeRole: null,
        statusText:
          roleChoice === 'team'
            ? `Team 流水线 · ${targetLabel} · 等待启动…`
            : `${roleChoice} · ${targetLabel} · 等待启动…`,
      })
      ensureTaskSubscription(session, targetId)
      // 留出时间让 WebSocket 订阅在服务端注册完成，再触发运行。
      await delay(RUN_START_DELAY_MS)
      if (session.cancelRequested) break
      try {
        if (target.kind === 'project') {
          const projectTargetId = targetId.slice('project:'.length)
          if (roleChoice === 'team') {
            const result = await runTeamPipeline({
              projectId: projectTargetId,
              extraInstructions: messageText,
            })
            for (const run of result.runs) applyRunResult(session, run)
            pushLog(session, 'ok', `Team 流水线完成：${result.roles.join(' → ')}`)
          } else {
            const result = await runAgent({
              projectId: projectTargetId,
              role: roleChoice,
              extraInstructions: messageText,
            })
            applyRunResult(session, result)
          }
        } else if (roleChoice === 'team') {
          const result = await runTeamPipeline({
            taskId: targetId,
            extraInstructions: messageText,
          })
          for (const run of result.runs) applyRunResult(session, run)
          pushLog(session, 'ok', `Team 流水线完成：${result.roles.join(' → ')}`)
        } else {
          const result = await runAgent({
            taskId: targetId,
            role: roleChoice,
            extraInstructions: messageText,
          })
          applyRunResult(session, result)
        }
      } catch (cause) {
        const message = chatErrorMessage(cause)
        const cancelled = session.cancelRequested || /取消|cancel|abort/i.test(message)
        const messages = session.state.messages.map((item) =>
          item.kind === 'agent' && item.taskId === targetId && item.status === 'streaming'
            ? {
                ...item,
                status: cancelled ? ('cancelled' as const) : ('failed' as const),
                error: cancelled ? null : message,
              }
            : item,
        )
        if (cancelled) {
          updateState(session, { messages })
          pushLog(session, 'warn', `已停止${targetLabel}的运行`)
        } else {
          updateState(session, { messages, error: message })
          pushLog(session, 'error', `运行失败：${message}`)
        }
        break
      } finally {
        releaseTaskSubscription(session, targetId)
      }
    }
  } finally {
    for (const target of targets) releaseTaskSubscription(session, target.id)
    // 兜底：循环提前结束（取消 / 失败）后不应残留流式占位消息。
    const messages = session.state.messages.map((item) => {
      if (item.kind !== 'agent' || item.status !== 'streaming') return item
      if (session.cancelRequested) return { ...item, status: 'cancelled' as const, error: null }
      const error = session.state.error ?? '运行未完成'
      return { ...item, status: 'failed' as const, error }
    })
    updateState(session, {
      messages,
      running: false,
      activeRunId: null,
      activeTaskId: null,
      activeRole: null,
      statusText: null,
    })
    session.cancelRequested = false
  }
}

/** 重试某条失败的 Agent 消息：沿用前一条用户指令与失败消息的角色 / 目标（任务或项目对话）。 */
export async function retryChatMessage(
  key: string,
  messageId: string,
  projectId?: string | null,
): Promise<void> {
  const session = getOrCreateSession(key)
  if (session.state.running) return
  const index = session.state.messages.findIndex((message) => message.id === messageId)
  if (index < 0) return
  const failed = session.state.messages[index]
  if (failed.kind !== 'agent') return
  let instruction = ''
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const candidate = session.state.messages[cursor]
    if (candidate.kind === 'user') {
      instruction = candidate.text
      break
    }
  }
  const failedRole =
    failed.role !== undefined && ROLE_CHOICES.includes(failed.role as ChatRoleChoice)
      ? (failed.role as ChatRoleChoice)
      : session.state.roleChoice
  const failedTarget = failed.taskId
  const isProjectTarget = failedTarget === null || failedTarget.startsWith('project:')
  const targetProjectId =
    failedTarget !== null && failedTarget.startsWith('project:')
      ? failedTarget.slice('project:'.length)
      : (projectId ?? '')
  await sendChatMessage(key, {
    text: instruction,
    fallbackText: isProjectTarget ? '请开始这次项目对话。' : '请基于关联的任务卡开始处理。',
    projectId: targetProjectId,
    echoUser: false,
    roleChoice: failedRole,
    taskIds: !isProjectTarget && failedTarget !== null ? [failedTarget] : undefined,
    projectOnly: isProjectTarget,
  })
}
