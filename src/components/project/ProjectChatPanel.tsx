/**
 * Project 视图的 Chat 页签：中间消息流 + 拖拽投放输入区 + 终端日志，右侧 Proposals / Tasks 栏。
 *
 * 与 Tiny-Agentic-Working-Plane 桌面版 Chat 视觉对齐，但运行时替换为服务端 Mastra Agent Runtime：
 * - 关联任务卡后，选择角色（plan / coding / test / reviewer / research）或 Team 流水线发送消息；
 * - 通过 GraphQL `runAgent` / `runTeamPipeline` 触发服务端运行，`agentRunEvent` 订阅驱动流式输出；
 * - 运行结果（Memo / Submission / Review）写回任务协作记录，本页用 `agentRuns` 读取历史。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useQuery } from '@apollo/client/react'
import {
  AlertCircle,
  Bot,
  CircleCheck,
  Loader2,
  Sparkles,
} from 'lucide-react'
import { AGENT_ROLES_QUERY } from '@/apollo/agentRuntimeGraphql'
import { ChatAgentStatus } from '@/components/project/chat/ChatAgentStatus'
import { ChatComposer } from '@/components/project/chat/ChatComposer'
import { ChatSessionControls } from '@/components/project/chat/ChatSessionControls'
import { ChatMessageItem } from '@/components/project/chat/ChatMessageItem'
import { ChatTaskRail, type ChatRailTab } from '@/components/project/chat/ChatTaskRail'
import { ChatTerminalPanel } from '@/components/project/chat/ChatTerminalPanel'
import {
  chatDateLabel,
  type AgentRoleInfo,
  type ChatRoleChoice,
} from '@/domain/agentChat'
import type { Proposal } from '@/domain/proposal'
import type { Task } from '@/domain/task'
import type { Project } from '@/domain/workspace'
import { useT } from '@/i18n'
import { useAppSelector } from '@/store/hooks'
import {
  attachChatTask,
  cancelChatRun,
  clearChatError,
  detachChatTask,
  ensureTaskHistory,
  getChatStore,
  retryChatMessage,
  sendChatMessage,
  setChatRoleChoice,
  syncChatTaskTitles,
} from '@/store/agentChatSession'
import { selectSync } from '@/store/todoSelectors'
import { selectWorkspaceId } from '@/store/workspaceSelectors'

/** Chat 页签属性。 */
export interface ProjectChatPanelProps {
  /** 当前项目。 */
  project: Project
  /** 所属 Area 名称。 */
  areaName: string
  /** 项目内任务列表（用于右侧任务卡与输入区关联）。 */
  tasks: Task[]
  /** 项目内提案列表（用于右侧任务卡标题与聚合进度）。 */
  proposals: Proposal[]
  /** 去 Board 看板新建任务。 */
  onSwitchBoard: () => void
  /** 以右侧栏中的任务卡为父卡添加关联子卡。 */
  onAddChildTask?: (task: Task) => void
  /** 关联卡片堆的展开集合（按顶层父卡 id）。 */
  expandedStackIds?: ReadonlySet<string>
  onToggleStack?: (rootId: string, next: boolean) => void
}

interface AgentRolesData {
  agentRoles: AgentRoleInfo[]
}

/** 空状态快捷提问。 */
const SUGGESTIONS = [
  '为当前任务卡制定下一步实施计划',
  '总结这个任务的进展与阻塞项',
  '检查相关代码并给出评审建议',
] as const

/** 角色选项的排序（与服务端 config.ts 一致）。 */
const ROLE_ORDER: readonly ChatRoleChoice[] = ['plan', 'coding', 'test', 'reviewer', 'research']

/** Project 视图的 Chat 页面。 */
export function ProjectChatPanel({
  project,
  areaName,
  tasks,
  proposals,
  onSwitchBoard,
  onAddChildTask,
  expandedStackIds,
  onToggleStack,
}: ProjectChatPanelProps) {
  const { locale, t } = useT()
  const workspaceId = useAppSelector(selectWorkspaceId)
  const sessionKey = `${workspaceId}:${project.id}`
  const store = useMemo(() => getChatStore(sessionKey), [sessionKey])
  const chat = useSyncExternalStore(store.subscribe, store.getSnapshot)

  const { data: rolesData, error: rolesError } = useQuery<AgentRolesData>(
    AGENT_ROLES_QUERY,
    { fetchPolicy: 'cache-first' },
  )
  const roles = useMemo(() => {
    const list = rolesData?.agentRoles ?? []
    return [...list].sort((a, b) => {
      const ai = ROLE_ORDER.indexOf(a.role)
      const bi = ROLE_ORDER.indexOf(b.role)
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
    })
  }, [rolesData])
  const ready = roles.length > 0

  const [draft, setDraft] = useState('')
  const [railTab, setRailTab] = useState<ChatRailTab>('proposals')
  const [terminalOpen, setTerminalOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const tasksStatus = useAppSelector((state) => selectSync(state).status)

  // 任务标题缓存：用于日志、用户气泡与 Agent 回复头部的任务标签。
  useEffect(() => {
    syncChatTaskTitles(sessionKey, tasks)
  }, [sessionKey, tasks])

  // 任务数据加载完成后，清理已删除 / 已移出项目的关联任务卡（保留当前仍在运行的任务）。
  useEffect(() => {
    if (tasksStatus !== 'ready' || chat.running) return
    const knownIds = new Set(tasks.map((task) => task.id))
    for (const taskId of chat.attachedTaskIds) {
      if (!knownIds.has(taskId)) detachChatTask(sessionKey, taskId)
    }
  }, [tasksStatus, tasks, chat.attachedTaskIds, sessionKey, chat.running])

  // 已关联任务卡（含刷新后从 localStorage 恢复的）加载历史 Agent 运行记录。
  useEffect(() => {
    for (const taskId of chat.attachedTaskIds) void ensureTaskHistory(sessionKey, taskId)
  }, [sessionKey, chat.attachedTaskIds])

  // 角色配置加载后校验收起的 roleChoice 是否仍合法。
  useEffect(() => {
    if (roles.length === 0) return
    if (chat.roleChoice === 'team') return
    if (!roles.some((role) => role.role === chat.roleChoice)) {
      setChatRoleChoice(sessionKey, roles[0].role)
    }
  }, [roles, chat.roleChoice, sessionKey])

  // 新消息 / 流式增量 / 错误出现时滚到底部。
  useEffect(() => {
    const el = scrollRef.current
    if (el !== null) el.scrollTop = el.scrollHeight
  }, [chat.messages, chat.running, chat.error])

  const attachedTasks = useMemo(
    () =>
      chat.attachedTaskIds
        .map((id) => tasks.find((task) => task.id === id))
        .filter((task): task is Task => task !== undefined),
    [chat.attachedTaskIds, tasks],
  )

  const attachTask = useCallback(
    (id: string): void => {
      const task = tasks.find((item) => item.id === id)
      if (task === undefined) return
      attachChatTask(sessionKey, task.id, task.title)
    },
    [sessionKey, tasks],
  )

  const detachTask = useCallback(
    (id: string): void => {
      detachChatTask(sessionKey, id)
    },
    [sessionKey],
  )

  const submit = (): void => {
    if (!ready || chat.running) return
    const text = draft
    setDraft('')
    void sendChatMessage(sessionKey, {
      text,
      fallbackText:
        attachedTasks.length > 0
          ? t('请基于关联的任务卡开始处理。')
          : t('请开始这次项目对话。'),
      projectId: project.id,
    })
  }

  const isTeam = chat.roleChoice === 'team'
  const roleLabel = isTeam ? t('Team 流水线') : chat.roleChoice

  const placeholder = rolesError
    ? t('无法读取 Agent 角色，请刷新重试')
    : !ready
      ? t('正在加载 Agent 角色…')
      : attachedTasks.length === 0
        ? t('直接输入消息开始对话，或拖入任务卡…')
        : t('输入消息，或把任务卡拖到此处开始…')

  const footerHint = !ready
    ? rolesError
      ? t('无法读取 Agent 角色，请刷新重试')
      : t('正在加载 Agent 角色…')
    : attachedTasks.length === 0
      ? t('直接输入消息开始对话；也可以关联任务卡获取任务上下文')
      : t('Enter 发送 · Shift+Enter 换行 · 结果写回任务协作记录')

  // 运行失败信息已显示在对应的 Agent 消息气泡里时，不再在输入区上方重复展示同一错误。
  const runErrorInMessage =
    chat.error !== null &&
    chat.messages.some(
      (message) =>
        message.kind === 'agent' && message.status === 'failed' && message.error === chat.error,
    )
  const bannerRunError = chat.error !== null && !runErrorInMessage ? chat.error : null
  const errorText =
    bannerRunError ??
    (rolesError !== null && rolesError !== undefined
      ? t('读取 Agent 角色失败：{{error}}', { error: rolesError.message })
      : null)

  const renderMessages = (): ReactNode => {
    let previousDate: string | null = null
    const nodes: ReactNode[] = []
    const messages = chat.messages

    const pushDate = (key: string, createdAt: string): void => {
      const dateLabel = chatDateLabel(createdAt, locale)
      if (dateLabel === previousDate) return
      previousDate = dateLabel
      nodes.push(
        <div key={`date:${key}`} className="flex items-center gap-2 text-[10px] text-muted-foreground/60">
          <span className="h-px flex-1 bg-border/60" />
          {dateLabel}
          <span className="h-px flex-1 bg-border/60" />
        </div>,
      )
    }

    let index = 0
    while (index < messages.length) {
      const message = messages[index]
      const isFailure =
        message.kind === 'agent' &&
        message.status === 'failed' &&
        message.text.trim().length === 0
      if (isFailure) {
        // 合并连续同任务、同错误、同角色的空失败调用，避免重复堆叠红色错误块。
        let count = 1
        while (index + count < messages.length) {
          const next = messages[index + count]
          const nextIsSameFailure =
            next.kind === 'agent' &&
            next.status === 'failed' &&
            next.text.trim().length === 0 &&
            next.error === message.error &&
            next.role === message.role &&
            next.taskId === message.taskId
          if (!nextIsSameFailure) break
          count += 1
        }
        const retryTarget = messages[index + count - 1]
        pushDate(message.id, message.createdAt)
        nodes.push(
          <ChatMessageItem
            key={message.id}
            message={message}
            failureCount={count}
            onRetry={() => void retryChatMessage(sessionKey, retryTarget.id, project.id)}
            onViewLogs={() => setTerminalOpen(true)}
          />,
        )
        index += count
        continue
      }
      pushDate(message.id, message.createdAt)
      nodes.push(
        <ChatMessageItem
          key={message.id}
          message={message}
          onRetry={() => void retryChatMessage(sessionKey, message.id, project.id)}
          onViewLogs={() => setTerminalOpen(true)}
        />,
      )
      index += 1
    }
    return nodes
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div
            ref={scrollRef}
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-5 py-4"
          >
            {chat.messages.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
                <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <Bot className="size-5" />
                </div>
                <p className="text-[13px] font-medium">{t('开始一段项目对话')}</p>
                <p className="max-w-80 text-[11.5px] leading-5 text-muted-foreground">
                  {t(
                    '直接输入消息开始对话，或从右侧拖入任务卡获取任务上下文；服务端 Mastra Agent 会结合项目上下文回答。',
                  )}
                </p>
                <div className="mt-1 flex w-full max-w-80 flex-col gap-1.5">
                  {SUGGESTIONS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => setDraft(t(prompt))}
                      className="flex items-start gap-1.5 rounded-xl border border-border/70 bg-muted/25 px-2.5 py-1.5 text-left text-[11.5px] leading-4 text-foreground/80 transition-colors hover:bg-accent/60"
                    >
                      <Sparkles className="mt-px size-3 shrink-0 text-primary/80" />
                      <span>{t(prompt)}</span>
                    </button>
                  ))}
                </div>
                {chat.historyLoadingTaskIds.length > 0 && (
                  <p className="mt-1 flex items-center gap-1 text-[10.5px] text-muted-foreground/80">
                    <Loader2 className="size-2.5 animate-spin" />
                    {t('正在读取历史运行记录…')}
                  </p>
                )}
              </div>
            ) : (
              renderMessages()
            )}
          </div>

          {errorText !== null && (
            <div className="mx-4 mb-2 flex shrink-0 items-start gap-2 rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] leading-4 text-destructive">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{errorText}</span>
              {bannerRunError !== null && (
                <button
                  type="button"
                  onClick={() => clearChatError(sessionKey)}
                  className="shrink-0 rounded px-1 transition-colors hover:bg-destructive/10"
                >
                  {t('关闭')}
                </button>
              )}
            </div>
          )}

          <ChatComposer
            projectName={project.name}
            attachedTasks={attachedTasks}
            draft={draft}
            ready={ready}
            sending={chat.running}
            roleLabel={roleLabel}
            statusText={chat.statusText}
            footerHint={footerHint}
            placeholder={placeholder}
            onDraftChange={setDraft}
            onAttachTask={attachTask}
            onDetachTask={detachTask}
            onSubmit={submit}
            onStop={() => cancelChatRun(sessionKey)}
            onShowTasks={() => setRailTab('tasks')}
          />

          <div className="flex h-7 shrink-0 items-center gap-2 px-4 text-[10.5px] text-muted-foreground">
            <ChatSessionControls projectId={project.id} />
            <ChatAgentStatus projectId={project.id} />
          </div>

          <ChatTerminalPanel
            logs={chat.logs}
            running={chat.running}
            statusText={chat.statusText}
            roleCount={roles.length}
            expanded={terminalOpen}
            onExpandedChange={setTerminalOpen}
          />
        </div>

        <ChatTaskRail
          projectName={project.name}
          areaName={areaName}
          tasks={tasks}
          proposals={proposals}
          attachedTaskIds={chat.attachedTaskIds}
          activeTab={railTab}
          onTabChange={setRailTab}
          onAttachTask={attachTask}
          onSwitchBoard={onSwitchBoard}
          onAddChildTask={onAddChildTask}
          expandedStackIds={expandedStackIds}
          onToggleStack={onToggleStack}
        />
      </div>

      <footer className="flex h-7 shrink-0 items-center gap-3 border-t border-border/60 bg-card/45 px-4 text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-emerald-500" />
          Local Service · Mastra
        </span>
        <span className="h-3 w-px bg-border/80" aria-hidden="true" />
        <span className="flex items-center gap-1">
          <CircleCheck className="size-3 text-emerald-600/80" />
          Sync OK
        </span>
        <span className="ml-auto flex min-w-0 items-center gap-1 truncate tabular-nums">
          {chat.running && <Loader2 className="size-2.5 shrink-0 animate-spin" />}
          <span className="truncate">
            {project.name} ·{' '}
            {chat.running
              ? (chat.statusText ?? t('回答中'))
              : chat.attachedTaskIds.length > 0
                ? t('{{n}} 张关联任务卡', { n: chat.attachedTaskIds.length })
                : t('新会话')}
          </span>
        </span>
      </footer>
    </section>
  )
}
