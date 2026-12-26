/**
 * Chat 左下角 Agent 状态描述：位于输入区下方、Terminal / Logs 状态栏上方。
 *
 * 从顶部页签栏右侧移出，避免占用页签横向滚动区域；固定高度、单行截断，状态切换不引起画面跳动。
 */
import { useMemo, useSyncExternalStore } from 'react'
import { useQuery } from '@apollo/client/react'
import { AGENT_ROLES_QUERY } from '@/apollo/agentRuntimeGraphql'
import { EXPERTS_QUERY } from '@/apollo/expertsGraphql'
import type { AgentRoleInfo } from '@/domain/agentChat'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppSelector } from '@/store/hooks'
import { getChatStore } from '@/store/agentChatSession'
import { selectWorkspaceId } from '@/store/workspaceSelectors'

interface AgentRolesData {
  agentRoles: AgentRoleInfo[]
}

interface ExpertOption {
  id: string
  model: string | null
  enabled: boolean
  canUse: boolean
}

interface ExpertsData {
  experts: ExpertOption[]
}

export interface ChatAgentStatusProps {
  projectId: string
}

/** 左下角 Agent 描述状态行。 */
export function ChatAgentStatus({ projectId }: ChatAgentStatusProps) {
  const { t } = useT()
  const workspaceId = useAppSelector(selectWorkspaceId)
  const sessionKey = `${workspaceId}:${projectId}`
  const store = useMemo(() => getChatStore(sessionKey), [sessionKey])
  const chat = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { data: rolesData, error: rolesError } = useQuery<AgentRolesData>(AGENT_ROLES_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: expertsData } = useQuery<ExpertsData>(EXPERTS_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const roles = useMemo(() => rolesData?.agentRoles ?? [], [rolesData])
  const experts = useMemo(
    () => (expertsData?.experts ?? []).filter((expert) => expert.enabled && expert.canUse),
    [expertsData],
  )
  const selectedRole = roles.find((role) => role.role === chat.roleChoice) ?? null
  const selectedExpert =
    chat.expertId === null ? null : (experts.find((expert) => expert.id === chat.expertId) ?? null)
  const isTeam = chat.roleChoice === 'team'
  const ready = roles.length > 0
  const modelLabel = selectedExpert?.model ?? selectedRole?.model ?? (isTeam ? 'team pipeline' : null)
  const statusDotClass = chat.running
    ? 'bg-amber-500 animate-pulse'
    : rolesError !== null && rolesError !== undefined
      ? 'bg-destructive'
      : ready
        ? 'bg-emerald-500'
        : 'bg-muted-foreground/40'

  return (
    <div
      className="flex h-6 shrink-0 items-center gap-1.5 px-4 text-[10.5px] text-muted-foreground"
      aria-live="polite"
    >
      <span className={cn('size-1.5 shrink-0 rounded-full', statusDotClass)} />
      <span className="min-w-0 truncate">
        Mastra{modelLabel !== null ? ` · ${modelLabel}` : ''}
        {chat.running ? ` · ${t('回答中')}` : ` · ${t('待命')}`}
      </span>
    </div>
  )
}
