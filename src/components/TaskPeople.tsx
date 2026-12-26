/**
 * 任务卡上的人员 / Agent 标识：
 * - 负责人（assignee）与上报人（reporter）以小头像/图标展示；
 * - 进行中的任务若由 Agent 处理（或配置了 Agent Team）显示 Agent 徽标；
 * - 悬停 / 聚焦时通过 Portal 浮层显示角色、姓名与模型等详情，不拦截卡片原有 hover / click。
 */
import { useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@apollo/client/react'
import { Bot } from 'lucide-react'
import { AGENTS_QUERY } from '@/apollo/agentsGraphql'
import { USERS_QUERY } from '@/apollo/authGraphql'
import type { Task } from '@/domain/task'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

interface UserItem {
  id: string
  username: string
  name: string
}

interface AgentItem {
  id: string
  name: string
  modelId: string | null
}

interface PersonInfo {
  id: string
  name: string
  kind: 'human' | 'agent'
  modelId?: string | null
}

interface TipState {
  left: number
  top: number
  placement: 'top' | 'bottom'
  title: string
  subtitle: string | null
}

const AVATAR_COLORS = [
  'bg-sky-500',
  'bg-violet-500',
  'bg-emerald-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-primary',
] as const

function avatarColor(id: string): string {
  let hash = 0
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) % 997
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]
}

function initials(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length === 0) return '?'
  if (/[\u4e00-\u9fff]/.test(trimmed)) return trimmed.slice(0, 1)
  const parts = trimmed.split(/[\s._-]+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase()
  return trimmed.slice(0, 2).toUpperCase()
}

/** 计算 fixed 提示浮层位置，避让视口边缘。 */
function tipForElement(
  element: HTMLElement,
  title: string,
  subtitle: string | null,
): TipState {
  const rect = element.getBoundingClientRect()
  const placement = rect.top > 72 ? 'top' : 'bottom'
  const margin = 100
  return {
    left: Math.min(Math.max(rect.left + rect.width / 2, margin), window.innerWidth - margin),
    top: placement === 'top' ? rect.top - 8 : rect.bottom + 8,
    placement,
    title,
    subtitle,
  }
}

/** 通过 Portal 渲染的悬停详情，pointer-events-none 不影响原卡片 hover。 */
function HoverTooltip({ tip }: { tip: TipState | null }) {
  if (tip === null) return null
  return createPortal(
    <div
      role="tooltip"
      className={cn(
        'pointer-events-none fixed z-[100] w-max max-w-64 -translate-x-1/2 rounded-lg border border-border/80 bg-popover px-2 py-1 text-[11px] leading-4 text-popover-foreground shadow-lg',
        tip.placement === 'top' && '-translate-y-full',
      )}
      style={{ left: tip.left, top: tip.top }}
    >
      <div className="font-medium">{tip.title}</div>
      {tip.subtitle !== null && (
        <div className="text-[10px] text-muted-foreground">{tip.subtitle}</div>
      )}
    </div>,
    document.body,
  )
}

function PersonAvatar({
  person,
  role,
  subtle = false,
}: {
  person: PersonInfo
  role: string
  subtle?: boolean
}) {
  const [tip, setTip] = useState<TipState | null>(null)
  const subtitle =
    person.kind === 'agent' && person.modelId !== null && person.modelId !== undefined
      ? `${person.name} · ${person.modelId}`
      : person.name
  const show = (event: ReactMouseEvent<HTMLElement>): void => {
    setTip(tipForElement(event.currentTarget, role, subtitle))
  }
  const hide = (): void => setTip(null)
  const accessibleLabel = `${role}: ${subtitle}`

  if (person.kind === 'agent') {
    return (
      <span className="relative inline-flex shrink-0">
        <span
          role="img"
          aria-label={accessibleLabel}
          onMouseEnter={show}
          onMouseLeave={hide}
          className={cn(
            'inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-violet-600 ring-1 ring-violet-500/35 transition-colors hover:bg-violet-500/25 dark:text-violet-300',
            subtle && 'size-4.5 bg-violet-500/10',
          )}
        >
          <Bot className="size-3" />
        </span>
        <HoverTooltip tip={tip} />
      </span>
    )
  }
  return (
    <span className="relative inline-flex shrink-0">
      <span
        role="img"
        aria-label={accessibleLabel}
        onMouseEnter={show}
        onMouseLeave={hide}
        className={cn(
          'inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white shadow-xs ring-1 ring-background transition-transform hover:scale-105',
          avatarColor(person.id),
          subtle && 'size-4.5 opacity-85 ring-border',
        )}
      >
        {initials(person.name)}
      </span>
      <HoverTooltip tip={tip} />
    </span>
  )
}

/** 任务卡人员与 Agent 标识。 */
export function TaskPeople({
  task,
  className,
  showAgent = true,
}: {
  task: Task
  className?: string
  showAgent?: boolean
}) {
  const { t } = useT()
  const { data: usersData } = useQuery<{ users: UserItem[] }>(USERS_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: agentsData } = useQuery<{ agents: AgentItem[] }>(AGENTS_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const [agentTip, setAgentTip] = useState<TipState | null>(null)

  const people = useMemo(() => {
    const users = new Map<string, PersonInfo>()
    for (const user of usersData?.users ?? []) {
      users.set(user.id, {
        id: user.id,
        name: user.name || user.username,
        kind: 'human',
      })
    }
    const agents = new Map<string, PersonInfo>()
    for (const agent of agentsData?.agents ?? []) {
      agents.set(agent.id, {
        id: agent.id,
        name: agent.name,
        kind: 'agent',
        modelId: agent.modelId,
      })
    }
    return { users, agents }
  }, [usersData?.users, agentsData?.agents])

  const resolve = (id: string | null): PersonInfo | null => {
    if (id === null || id.length === 0) return null
    return people.agents.get(id) ?? people.users.get(id) ?? null
  }

  const assignee = resolve(task.assigneeId)
  const reporter = resolve(task.reporterId)
  const claimer = resolve(task.claimedBy)
  const teamHasAgent = task.team.some((member) => member.kind === 'agent')
  const agentActive =
    showAgent &&
    task.status === 'in_progress' &&
    (claimer?.kind === 'agent' || teamHasAgent)

  if (!agentActive && assignee === null && reporter === null) return null

  const agentTitle =
    claimer?.kind === 'agent'
      ? claimer.modelId !== null && claimer.modelId !== undefined
        ? `Agent · ${claimer.name} · ${claimer.modelId}`
        : `Agent · ${claimer.name}`
      : teamHasAgent
        ? t('Agent Team')
        : 'Agent'

  return (
    <div className={cn('flex shrink-0 items-center gap-1', className)}>
      {agentActive && (
        <span className="relative inline-flex shrink-0">
          <span
            role="img"
            aria-label={agentTitle}
            onMouseEnter={(event) =>
              setAgentTip(tipForElement(event.currentTarget, 'Agent', agentTitle))
            }
            onMouseLeave={() => setAgentTip(null)}
            className="inline-flex h-4.5 items-center gap-0.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-1.5 text-[9.5px] font-medium text-violet-600 transition-colors hover:bg-violet-500/20 dark:text-violet-300"
          >
            <Bot className="size-2.5" />
            Agent
          </span>
          <HoverTooltip tip={agentTip} />
        </span>
      )}
      {assignee !== null && <PersonAvatar person={assignee} role={t('负责人')} />}
      {reporter !== null && <PersonAvatar person={reporter} role={t('上报人')} subtle />}
    </div>
  )
}
