/**
 * Chat 左下角会话控制条：角色 / 专家选择与刷新。
 *
 * 位于输入区下方、Agent 状态描述与 Terminal / Logs 状态栏同一区域，
 * 不再占用顶部页签栏横向空间，避免挤压页签滚动条引起画面跳动。
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useQuery } from '@apollo/client/react'
import { Bot, Check, ChevronDown, RefreshCw } from 'lucide-react'
import { AGENT_ROLES_QUERY } from '@/apollo/agentRuntimeGraphql'
import { EXPERTS_QUERY } from '@/apollo/expertsGraphql'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { AgentRoleInfo, ChatRoleChoice } from '@/domain/agentChat'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppSelector } from '@/store/hooks'
import {
  getChatStore,
  reloadChatHistory,
  setChatExpertId,
  setChatRoleChoice,
} from '@/store/agentChatSession'
import { selectWorkspaceId } from '@/store/workspaceSelectors'

interface AgentRolesData {
  agentRoles: AgentRoleInfo[]
}

interface ExpertOption {
  id: string
  name: string
  avatar: string
  baseRole: string
  model: string | null
  enabled: boolean
  canUse: boolean
}

interface ExpertsData {
  experts: ExpertOption[]
}

/** 角色选项排序（与服务端 config.ts 一致）。 */
const ROLE_ORDER: readonly ChatRoleChoice[] = ['plan', 'coding', 'test', 'reviewer', 'research']

/** Chat 会话控制条属性。 */
export interface ChatSessionControlsProps {
  projectId: string
}

/** Chat 会话控制条（底部左侧）。 */
export function ChatSessionControls({ projectId }: ChatSessionControlsProps) {
  const { t } = useT()
  const workspaceId = useAppSelector(selectWorkspaceId)
  const sessionKey = `${workspaceId}:${projectId}`
  const store = useMemo(() => getChatStore(sessionKey), [sessionKey])
  const chat = useSyncExternalStore(store.subscribe, store.getSnapshot)

  const { data, loading, refetch } = useQuery<AgentRolesData>(AGENT_ROLES_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const roles = useMemo(() => {
    const list = data?.agentRoles ?? []
    return [...list].sort((a, b) => {
      const ai = ROLE_ORDER.indexOf(a.role)
      const bi = ROLE_ORDER.indexOf(b.role)
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
    })
  }, [data])
  const { data: expertsData, loading: expertsLoading } = useQuery<ExpertsData>(EXPERTS_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const experts = useMemo(
    () => (expertsData?.experts ?? []).filter((expert) => expert.enabled && expert.canUse),
    [expertsData],
  )
  const selectedExpert =
    chat.expertId === null ? null : (experts.find((expert) => expert.id === chat.expertId) ?? null)
  const isTeam = chat.roleChoice === 'team'
  const ready = roles.length > 0
  const roleLabel =
    selectedExpert !== null
      ? `${selectedExpert.avatar} ${selectedExpert.name}`
      : isTeam
        ? t('Team 流水线')
        : chat.roleChoice

  useEffect(() => {
    if (chat.running || expertsLoading) return
    if (chat.expertId !== null && selectedExpert === null) {
      setChatExpertId(sessionKey, null)
    }
  }, [chat.running, chat.expertId, expertsLoading, selectedExpert, sessionKey])

  const chooseRole = (role: ChatRoleChoice): void => {
    if (selectedExpert !== null && role !== 'team' && role !== selectedExpert.baseRole) {
      setChatExpertId(sessionKey, null)
    }
    setChatRoleChoice(sessionKey, role)
  }

  const chooseExpert = (expert: ExpertOption | null): void => {
    setChatExpertId(sessionKey, expert?.id ?? null)
    if (expert !== null && chat.roleChoice !== 'team' && chat.roleChoice !== expert.baseRole) {
      setChatRoleChoice(sessionKey, expert.baseRole as ChatRoleChoice)
    }
  }
  const refresh = (): void => {
    void refetch()
    void reloadChatHistory(sessionKey)
  }

  return (
    <div className="flex shrink-0 items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={chat.running || !ready}
            title={t('Agent 角色')}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-border/80 bg-background/60 px-2 text-[11px] text-foreground/85 transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Bot className="size-3 text-primary/80" />
            <span className="max-w-24 truncate">{roleLabel}</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80">
          <DropdownMenuLabel>{t('Agent 角色')}</DropdownMenuLabel>
          {roles.length === 0 && (
            <DropdownMenuItem disabled>
              {loading ? t('正在加载 Agent 角色…') : t('暂无可用角色')}
            </DropdownMenuItem>
          )}
          {roles.map((role) => (
            <DropdownMenuItem
              key={role.role}
              onSelect={() => chooseRole(role.role)}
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
            onSelect={() => chooseRole('team')}
            className="flex flex-col items-start gap-0.5"
          >
            <span className="flex w-full items-center gap-1.5 text-[12px] font-medium">
              <span>{t('Team 流水线')}</span>
              {chat.roleChoice === 'team' && <Check className="ml-auto size-3 text-primary" />}
            </span>
            <span className="text-[10.5px] leading-4 font-normal text-muted-foreground">
              {t('按任务 Team 配置或默认 plan → coding → test → reviewer 依次运行')}
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('专家助手')}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => chooseExpert(null)}>
            <span className="flex w-full items-center gap-1.5 text-[11.5px]">
              <span>{t('不使用专家')}</span>
              {chat.expertId === null && <Check className="ml-auto size-3 text-primary" />}
            </span>
          </DropdownMenuItem>
          {experts.length === 0 ? (
            <DropdownMenuItem disabled>
              {expertsLoading ? t('读取中') : t('暂无可用专家')}
            </DropdownMenuItem>
          ) : (
            experts.map((expert) => (
              <DropdownMenuItem
                key={expert.id}
                onSelect={() => chooseExpert(expert)}
                className="flex flex-col items-start gap-0.5"
              >
                <span className="flex w-full items-center gap-1.5 text-[11.5px] font-medium">
                  <span>{expert.avatar}</span>
                  <span className="truncate">{expert.name}</span>
                  <span className="font-mono text-[9.5px] font-normal text-muted-foreground">
                    {expert.baseRole}
                  </span>
                  {chat.expertId === expert.id && (
                    <Check className="ml-auto size-3 text-primary" />
                  )}
                </span>
                {expert.model !== null && (
                  <span className="font-mono text-[9.5px] font-normal text-muted-foreground">
                    {expert.model}
                  </span>
                )}
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Button
        variant="ghost"
        size="icon-xs"
        title={t('刷新')}
        aria-label={t('刷新')}
        disabled={loading}
        onClick={refresh}
      >
        <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
      </Button>
    </div>
  )
}
