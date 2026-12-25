/**
 * 登录 / 注册门禁：未登录时展示登录页，登录成功后进入应用。
 *
 * 会话保存在 HTTP-only Cookie；页面只通过 `me` 查询读取当前用户。
 */
import { useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@apollo/client/react'
import { apolloClient } from '@/apollo/client'
import { LOGIN_MUTATION, ME_QUERY, REGISTER_MUTATION } from '@/apollo/authGraphql'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/i18n'

interface MeData {
  me: { id: string; username: string; name: string; createdAt: string } | null
}

/** 从 Apollo / GraphQL 错误中提取第一条可读信息。 */
function authErrorText(cause: unknown): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : '操作失败，请稍后重试'
}

/** 登录 / 注册表单。 */
function AuthScreen({ onAuthed }: { onAuthed: () => Promise<void> }) {
  const { t } = useT()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const nextUsername = username.trim()
    if (nextUsername.length === 0 || password.length === 0) {
      setError(t('请输入用户名和密码'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (mode === 'login') {
        await apolloClient.mutate({
          mutation: LOGIN_MUTATION,
          variables: { input: { username: nextUsername, password } },
        })
      } else {
        await apolloClient.mutate({
          mutation: REGISTER_MUTATION,
          variables: {
            input: {
              username: nextUsername,
              password,
              name: name.trim().length > 0 ? name.trim() : null,
            },
          },
        })
      }
      await onAuthed()
    } catch (cause) {
      setError(authErrorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-dvh w-full items-center justify-center bg-background p-6 text-foreground">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-5">
          <p className="text-[18px] font-semibold">Working Plane</p>
          <p className="mt-1 text-[12px] text-muted-foreground">{t('Human · Agent 协作工作台')}</p>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
            {t('用户名')}
            <Input
              autoFocus
              value={username}
              onChange={(event) => {
                setUsername(event.target.value)
                if (error) setError(null)
              }}
              placeholder="alice"
              autoComplete="username"
              className="text-[13px]"
            />
          </label>

          {mode === 'register' && (
            <label className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
              {t('显示名称（可选）')}
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t('例如：Alice Chen')}
                autoComplete="name"
                className="text-[13px]"
              />
            </label>
          )}

          <label className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
            {t('密码')}
            <Input
              type="password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
                if (error) setError(null)
              }}
              placeholder={t('至少 6 个字符')}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              className="text-[13px]"
            />
          </label>

          {error !== null && <p className="text-[11.5px] text-destructive">{error}</p>}

          <Button type="submit" size="sm" disabled={busy} className="mt-1 w-full">
            {busy ? t('处理中…') : mode === 'login' ? t('登录') : t('注册并登录')}
          </Button>
        </form>

        <button
          type="button"
          className="mt-4 w-full text-center text-[11.5px] text-muted-foreground hover:text-foreground"
          onClick={() => {
            setMode(mode === 'login' ? 'register' : 'login')
            setError(null)
          }}
        >
          {mode === 'login' ? t('还没有账号？注册') : t('已有账号？去登录')}
        </button>
      </div>
    </div>
  )
}

/** 未登录显示登录页；已登录渲染子节点。 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { t } = useT()
  const { data, loading, refetch } = useQuery<MeData>(ME_QUERY, {
    fetchPolicy: 'network-only',
  })

  if (loading && data === undefined) {
    return (
      <div className="flex h-dvh w-full items-center justify-center text-[12px] text-muted-foreground">
        {t('加载中…')}
      </div>
    )
  }

  if (!data?.me) {
    return (
      <AuthScreen
        onAuthed={async () => {
          await apolloClient.clearStore()
          await refetch()
        }}
      />
    )
  }

  return <>{children}</>
}
