/**
 * 侧栏当前用户与退出登录入口。
 */
import { useQuery } from '@apollo/client/react'
import { LogOut, UserRound } from 'lucide-react'
import { apolloClient } from '@/apollo/client'
import { LOGOUT_MUTATION, ME_QUERY } from '@/apollo/authGraphql'
import { useT } from '@/i18n'

interface MeData {
  me: { id: string; username: string; name: string } | null
}

/** 显示当前登录用户，点击按钮退出登录并刷新页面。 */
export function UserMenu({ compact = false }: { compact?: boolean }) {
  const { t } = useT()
  const { data } = useQuery<MeData>(ME_QUERY, { fetchPolicy: 'cache-first' })
  const user = data?.me ?? null
  if (user === null) return null

  const label = user.name.length > 0 ? user.name : user.username

  async function handleLogout(): Promise<void> {
    try {
      await apolloClient.mutate({ mutation: LOGOUT_MUTATION })
      await apolloClient.clearStore()
    } finally {
      window.location.reload()
    }
  }

  if (compact) {
    return (
      <div className="flex flex-col items-center gap-0.5 py-0.5">
        <span
          title={label}
          aria-label={label}
          className="flex size-7 items-center justify-center rounded-md text-sidebar-foreground/80"
        >
          <UserRound className="size-3.5 shrink-0 text-muted-foreground/80" />
        </span>
        <button
          type="button"
          aria-label={t('退出登录')}
          title={t('退出登录')}
          onClick={() => void handleLogout()}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <LogOut className="size-3" />
        </button>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-1.5 rounded-[7px] px-1.5 py-1 text-[11.5px] text-sidebar-foreground/80">
      <UserRound className="size-3.5 shrink-0 text-muted-foreground/80" />
      <span className="min-w-0 flex-1 truncate" title={user.username}>
        {label}
      </span>
      <button
        type="button"
        aria-label={t('退出登录')}
        title={t('退出登录')}
        onClick={() => void handleLogout()}
        className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-foreground"
      >
        <LogOut className="size-3" />
      </button>
    </div>
  )
}
