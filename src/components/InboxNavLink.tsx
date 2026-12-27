/**
 * 侧栏「通知中心」入口：显示未读数量并随 inboxChanged 订阅实时刷新。
 */
import { useEffect, useState } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { Bell } from 'lucide-react'
import { apolloClient } from '@/apollo/client'
import { INBOX_CHANGED_SUBSCRIPTION } from '@/apollo/inboxGraphql'
import { fetchInboxUnreadCount } from '@/api/inbox'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

interface InboxChangedEvent {
  inboxChanged: {
    type: string
    userId: string
    unreadCount: number
    at: string
  }
}

export function InboxNavLink({ collapsed }: { collapsed: boolean }) {
  const { tText } = useT()
  const [unread, setUnread] = useState(0)
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const active = pathname === '/notifications'

  useEffect(() => {
    let alive = true
    const refresh = (): void => {
      void fetchInboxUnreadCount()
        .then((count) => {
          if (alive) setUnread(count)
        })
        .catch(() => undefined)
    }
    refresh()
    const subscription = apolloClient
      .subscribe<InboxChangedEvent>({ query: INBOX_CHANGED_SUBSCRIPTION })
      .subscribe({
        next: ({ data }) => {
          const event = data?.inboxChanged
          if (event !== undefined) setUnread(event.unreadCount)
        },
        error: () => undefined,
      })
    const onFocus = (): void => {
      if (document.visibilityState === 'visible') refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      alive = false
      window.removeEventListener('focus', onFocus)
      subscription.unsubscribe()
    }
  }, [])

  const label = tText('通知中心')
  return (
    <Link
      to="/notifications"
      search={{}}
      title={collapsed ? label : undefined}
      aria-label={collapsed ? `${label}${unread > 0 ? ` · ${unread}` : ''}` : undefined}
      className={cn(
        'relative flex items-center rounded-[7px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground',
        collapsed
          ? 'h-9 w-full justify-center px-0'
          : 'h-8 gap-2.5 px-2.5 text-[13.5px]',
        active && 'bg-sidebar-accent font-medium text-sidebar-accent-foreground',
      )}
    >
      <Bell className="size-4 shrink-0 text-amber-600 dark:text-amber-400" strokeWidth={2.2} />
      {!collapsed && <span className="relative truncate">{label}</span>}
      {!collapsed && unread > 0 && (
        <span className="relative ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-flag px-1 text-[10px] font-semibold text-white tabular-nums">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
      {collapsed && unread > 0 && (
        <span
          aria-hidden="true"
          className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-flag"
        />
      )}
      <span className="sr-only">{tText('通知中心')}</span>
    </Link>
  )
}
