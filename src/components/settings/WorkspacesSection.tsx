/**
 * 多工作区管理：列出可访问工作区、切换当前工作区、新建工作区与添加成员。
 *
 * 切换通过非 HttpOnly Cookie `wp_workspace` 完成（HTTP 与 WebSocket 都会携带），
 * 保存后刷新页面让所有查询与订阅切换到目标工作区的数据目录。
 */
import { useState, type FormEvent } from 'react'
import { useQuery } from '@apollo/client/react'
import { apolloClient } from '@/apollo/client'
import { ME_QUERY } from '@/apollo/authGraphql'
import { WORKSPACE_QUERY } from '@/apollo/workspaceGraphql'
import {
  ADD_WORKSPACE_MEMBER_MUTATION,
  CREATE_WORKSPACE_MUTATION,
  MY_WORKSPACES_QUERY,
} from '@/apollo/workspacesGraphql'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/i18n'
import type { WorkspaceInfo, WorkspaceSummary } from '@/shared/workspaceApi'
import { SettingsSection } from './SettingsShared'

interface MyWorkspacesData {
  myWorkspaces: WorkspaceSummary[]
}

interface CreateWorkspaceData {
  createWorkspace: WorkspaceSummary
}

interface AddMemberData {
  addWorkspaceMember: WorkspaceSummary
}

interface MeData {
  me: { id: string } | null
}

/** 错误信息提取。 */
function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

/** 设置当前活动工作区 Cookie；仅允许安全 id 字符。 */
function setActiveWorkspaceCookie(id: string): void {
  document.cookie = `wp_workspace=${encodeURIComponent(id)}; Path=/; SameSite=Lax; Max-Age=31536000`
}

/** 多工作区设置分区。 */
export function WorkspacesSection() {
  const { t } = useT()
  const { data, refetch } = useQuery<MyWorkspacesData>(MY_WORKSPACES_QUERY, {
    fetchPolicy: 'network-only',
  })
  const { data: currentData } = useQuery<{ workspace: WorkspaceInfo }>(WORKSPACE_QUERY, {
    fetchPolicy: 'network-only',
  })
  const { data: meData } = useQuery<MeData>(ME_QUERY, { fetchPolicy: 'cache-first' })
  const [name, setName] = useState('')
  const [memberName, setMemberName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const workspaces = data?.myWorkspaces ?? []
  const currentId = currentData?.workspace?.workspaceId ?? null
  const currentRecord = workspaces.find((item) => item.id === currentId) ?? null
  const isOwner = currentRecord !== null && currentRecord.ownerId === (meData?.me?.id ?? null)

  function switchWorkspace(id: string): void {
    setActiveWorkspaceCookie(id)
    window.location.reload()
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const nextName = name.trim()
    if (nextName.length === 0) {
      setError(t('工作区名称不能为空'))
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await apolloClient.mutate<CreateWorkspaceData, { input: { name: string } }>({
        mutation: CREATE_WORKSPACE_MUTATION,
        variables: { input: { name: nextName } },
      })
      const created = result.data?.createWorkspace
      if (!created) throw new Error(t('创建失败'))
      switchWorkspace(created.id)
    } catch (cause) {
      setError(errorText(cause, t('创建失败')))
      setBusy(false)
    }
  }

  async function handleAddMember(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (currentId === null) return
    const username = memberName.trim()
    if (username.length === 0) {
      setError(t('请输入用户名'))
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await apolloClient.mutate<AddMemberData, { workspaceId: string; username: string }>({
        mutation: ADD_WORKSPACE_MEMBER_MUTATION,
        variables: { workspaceId: currentId, username },
      })
      setMemberName('')
      setNotice(t('成员已添加'))
      await refetch()
    } catch (cause) {
      setError(errorText(cause, t('添加成员失败')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsSection
      title={t('我的工作区')}
      hint={t('每个工作区是独立的应用内空间，拥有各自的任务、项目与成员列表；切换工作区会重新加载页面。')}
      scope="workspace"
    >
      <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-3">
        <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border/70">
          {workspaces.map((workspace) => {
            const active = workspace.id === currentId
            return (
              <li key={workspace.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[12px]">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{workspace.name}</span>
                  {workspace.isDefault && (
                    <Badge variant="secondary" className="ml-1.5 h-4 rounded px-1 text-[9.5px]">
                      {t('默认')}
                    </Badge>
                  )}
                </span>
                {active ? (
                  <Badge variant="outline" className="h-5 shrink-0 rounded px-1.5 text-[10px]">
                    {t('当前')}
                  </Badge>
                ) : (
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy}
                    onClick={() => switchWorkspace(workspace.id)}
                  >
                    {t('切换工作区')}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>

        <form onSubmit={(event) => void handleCreate(event)} className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-[11px] text-muted-foreground">
            {t('新建工作区')}
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('例如：个人工作区')}
              className="h-7 text-[12px]"
            />
          </label>
          <Button type="submit" size="xs" disabled={busy}>
            {t('创建并切换')}
          </Button>
        </form>

        {isOwner && (
          <form onSubmit={(event) => void handleAddMember(event)} className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-48 flex-1 flex-col gap-1 text-[11px] text-muted-foreground">
              {t('添加成员（用户名）')}
              <Input
                value={memberName}
                onChange={(event) => setMemberName(event.target.value)}
                placeholder={t('成员用户名')}
                className="h-7 text-[12px]"
              />
            </label>
            <Button type="submit" variant="outline" size="xs" disabled={busy}>
              {t('添加成员')}
            </Button>
          </form>
        )}

        {notice !== null && <p className="text-[11px] text-emerald-600">{notice}</p>}
        {error !== null && <p className="text-[11px] text-destructive">{error}</p>}
      </div>
    </SettingsSection>
  )
}
