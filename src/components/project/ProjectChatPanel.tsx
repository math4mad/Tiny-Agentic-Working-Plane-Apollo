/**
 * Project 视图的 Chat 页签：中间消息流 + 拖拽投放输入区 + 终端日志，右侧 Proposals / Tasks 栏。
 *
 * 与 Tiny-Agentic-Working-Plane 桌面版 Chat 视觉对齐，但运行时替换为服务端 Mastra Agent Runtime：
 * - 关联任务卡后，选择角色（plan / coding / test / reviewer / research）或 Team 流水线发送消息；
 * - 通过 GraphQL `runAgent` / `runTeamPipeline` 触发服务端运行，`agentRunEvent` 订阅驱动流式输出；
 * - 运行结果（Memo / Submission / Review）写回任务协作记录，本页用 `agentRuns` 读取历史。
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useQuery } from '@apollo/client/react'
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  CircleCheck,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { AGENT_ROLES_QUERY } from '@/apollo/agentRuntimeGraphql'
import { ChatComposer } from '@/components/project/chat/ChatComposer'
import { ChatMessageItem } from '@/components/project/chat/ChatMessageItem'
import { ChatTaskRail, type ChatRailTab } from '@/components/project/chat/ChatTaskRail'
import { ChatTerminalPanel } from '@/components/project/chat/ChatTerminalPanel'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  chatDateLabel,
  type AgentRoleInfo,
  type ChatRoleChoice,
} from '@/domain/agentChat'
import type { Proposal } from '@/domain/proposal'
import type { Task } from '@/domain/task'
import type { Project } from '@/domain/workspace'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppSelector } from '@/store/hooks'
import {
  attachChatTask,
  cancelChatRun,
  clearChatError,
  detachChatTask,
  ensureTaskHistory,
  getChatStore,
  reloadChatHistory,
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
}: ProjectChatPanelProps) {
  const { locale, t } = useT()
  const workspaceId = useAppSelector(selectWorkspaceId)
  const sessionKey = `${workspaceId}:${project.id}`
  const store = useMemo(() => getChatStore(sessionKey), [sessionKey])
  const chat = useSyncExternalStore(store.subscribe, store.getSnapshot)

  const {
    data: rolesData,
    loading: rolesLoading,
    error: rolesError,
    refetch: refetchRoles,
  } = useQuery<AgentRolesData>(AGENT_ROLES_QUERY, { fetchPolicy: 'cache-first' })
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

  const taskTitleMap = useMemo(
    () => new Map(tasks.map((task) => [task.id, task.title])),
    [tasks],
  )
  const taskTitle = useCallback(
    (taskId: string | null): string | null =>
      taskId === null ? null : (taskTitleMap.get(taskId) ?? null),
    [taskTitleMap],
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

  const handleRoleChange = (choice: ChatRoleChoice): void => {
    setChatRoleChoice(sessionKey, choice)
  }

  const submit = (): void => {
    if (!ready || chat.running || attachedTasks.length === 0) return
    const text = draft
    setDraft('')
    void sendChatMessage(sessionKey, {
      text,
      fallbackText: t('请基于关联的任务卡开始处理。'),
    })
  }

  const refresh = (): void => {
    void refetchRoles()
    void reloadChatHistory(sessionKey)
  }

  const selectedRole = roles.find((role) => role.role === chat.roleChoice) ?? null
  const isTeam = chat.roleChoice === 'team'
  const roleLabel = isTeam ? t('Team 流水线') : chat.roleChoice
  const modelLabel = selectedRole?.model ?? (isTeam ? 'team pipeline' : null)
  const statusDotClass = chat.running
    ? 'bg-amber-500 animate-pulse'
    : rolesError !== null && rolesError !== undefined
      ? 'bg-destructive'
      : ready
        ? 'bg-emerald-500'
        : 'bg-muted-foreground/40'

  const placeholder = rolesError
    ? t('无法读取 Agent 角色，请刷新重试')
    : !ready
      ? t('正在加载 Agent 角色…')
      : attachedTasks.length === 0
        ? t('请先关联任务卡，再输入消息')
        : t('输入消息，或把任务卡拖到此处…')

  const footerHint = !ready
    ? rolesError
      ? t('无法读取 Agent 角色，请刷新重试')
      : t('正在加载 Agent 角色…')
    : attachedTasks.length === 0
      ? t('请先关联任务卡（从右侧拖入，或点击任务卡上的 +）')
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

  const renderMessages = (): React.ReactNode => {
    let previousDate: string | null = null
    return chat.messages.map((message) => {
      const dateLabel = chatDateLabel(message.createdAt, locale)
      const showDate = dateLabel !== previousDate
      previousDate = dateLabel
      return (
        <Fragment key={message.id}>
          {showDate && (
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground/60">
              <span className="h-px flex-1 bg-border/70" />
              {dateLabel}
              <span className="h-px flex-1 bg-border/70" />
            </div>
          )}
          <ChatMessageItem message={message} taskTitle={taskTitle} />
        </Fragment>
      )
    })
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/70 px-4">
            <MessageSquare className="size-3.5 text-primary/80" />
            <span className="text-[12.5px] font-semibold">{t('Chat / Session')}</span>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  disabled={chat.running || !ready}
                  title={t('Agent 角色')}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-border/80 bg-background/60 px-2 text-[11px] text-foreground/85 transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Bot className="size-3 text-primary/80" />
                  <span>{roleLabel}</span>
                  <ChevronDown className="size-3 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-80">
                <DropdownMenuLabel>{t('Agent 角色')}</DropdownMenuLabel>
                {roles.length === 0 && (
                  <DropdownMenuItem disabled>
                    {rolesLoading ? t('正在加载 Agent 角色…') : t('暂无可用角色')}
                  </DropdownMenuItem>
                )}
                {roles.map((role) => (
                  <DropdownMenuItem
                    key={role.role}
                    onSelect={() => handleRoleChange(role.role)}
                    className="flex flex-col items-start gap-0.5"
                  >
                    <span className="flex w-full items-center gap-1.5 text-[12px] font-medium">
                      <span className="font-mono">{role.role}</span>
                      <span className="truncate font-mono text-[10px] font-normal text-muted-foreground">
                        {role.model}
                      </span>
                      {chat.roleChoice === role.role && (
                        <Check className="ml-auto size-3 text-primary" />
                      )}
                    </span>
                    <span className="line-clamp-2 text-[10.5px] leading-4 font-normal text-muted-foreground">
                      {role.description}
                    </span>
                    {role.tools.length > 0 && (
                      <span className="max-w-full truncate text-[9.5px] font-normal text-muted-foreground/70">
                        tools: {role.tools.join(', ')}
                      </span>
                    )}
                  </DropdownMenuItem>
                ))}
                {roles.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuItem
                  onSelect={() => handleRoleChange('team')}
                  className="flex flex-col items-start gap-0.5"
                >
                  <span className="flex w-full items-center gap-1.5 text-[12px] font-medium">
                    <span>{t('Team 流水线')}</span>
                    {chat.roleChoice === 'team' && (
                      <Check className="ml-auto size-3 text-primary" />
                    )}
                  </span>
                  <span className="text-[10.5px] leading-4 font-normal text-muted-foreground">
                    {t('按任务 Team 配置或默认 plan → coding → test → reviewer 依次运行')}
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <span className="ml-1 flex min-w-0 items-center gap-1.5 text-[10.5px] text-muted-foreground">
              <span className={cn('size-1.5 shrink-0 rounded-full', statusDotClass)} />
              <span className="truncate">
                Mastra{modelLabel !== null ? ` · ${modelLabel}` : ''}
                {chat.running ? ` · ${t('回答中')}` : ` · ${t('待命')}`}
              </span>
            </span>
            <div className="ml-auto flex items-center gap-0.5">
              <Button
                variant="ghost"
                size="icon-xs"
                title={t('刷新')}
                aria-label={t('刷新')}
                disabled={rolesLoading}
                onClick={refresh}
              >
                <RefreshCw className={cn('size-3', rolesLoading && 'animate-spin')} />
              </Button>
            </div>
          </div>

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
                    '从右侧拖入或添加任务卡，选择 Agent 角色后发送消息；服务端 Mastra Agent 会读取任务上下文并把结果写回任务协作记录。',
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

          <ChatTerminalPanel
            logs={chat.logs}
            running={chat.running}
            statusText={chat.statusText}
            roleCount={roles.length}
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
          agentModelLabel={selectedRole?.model ?? (isTeam ? 'team' : null)}
          agentRunning={chat.running}
        />
      </div>

      <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-border/70 bg-card/55 px-4 text-[10px] text-muted-foreground">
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
