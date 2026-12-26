/**
 * 多工作区管理：列出可访问工作区、切换当前工作区、新建工作区、成员角色、
 * 所有权转让与归档当前工作区。
 *
 * 权限：
 * - 所有者：添加成员、设置成员 admin/member、移除成员、转让所有权、归档工作区；
 * - 管理员：添加成员、移除非所有者/非其他管理员的成员；
 * - 成员：只能查看与切换。
 *
 * 切换通过非 HttpOnly Cookie `wp_workspace` 完成（HTTP 与 WebSocket 都会携带），
 * 保存后刷新页面让所有查询与订阅切换到目标工作区的数据目录。
 */
import { useState, type FormEvent } from 'react'
import { useQuery } from '@apollo/client/react'
import { apolloClient } from '@/apollo/client'
import { ME_QUERY, USERS_QUERY } from '@/apollo/authGraphql'
import { WORKSPACE_QUERY } from '@/apollo/workspaceGraphql'
import {
  ADD_WORKSPACE_MEMBER_MUTATION,
  CREATE_WORKSPACE_MUTATION,
  MY_WORKSPACES_QUERY,
} from '@/apollo/workspacesGraphql'
import {
  ARCHIVE_WORKSPACE_MUTATION,
  REMOVE_WORKSPACE_MEMBER_MUTATION,
  TRANSFER_WORKSPACE_OWNERSHIP_MUTATION,
  UPDATE_WORKSPACE_MEMBER_ROLE_MUTATION,
} from '@/apollo/workspaceAdminGraphql'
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
  me: { id: string; role: string; isInstanceAdmin: boolean } | null
}

interface WorkspaceMember {
  id: string
  username: string
  name: string
  role: string
  disabledAt: string | null
}

interface UsersData {
  users: WorkspaceMember[]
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
  const { data: usersData, refetch: refetchUsers } = useQuery<UsersData>(USERS_QUERY, {
    fetchPolicy: 'network-only',
  })
  const [name, setName] = useState('')
  const [memberName, setMemberName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const workspaces = data?.myWorkspaces ?? []
  const members = usersData?.users ?? []
  const currentId = currentData?.workspace?.workspaceId ?? null
  const currentRecord = workspaces.find((item) => item.id === currentId) ?? null
  const myId = meData?.me?.id ?? null
  const isOwner = currentRecord !== null && currentRecord.ownerId === myId
  const isAdmin =
    currentRecord !== null && myId !== null && (currentRecord.admins ?? []).includes(myId)
  const canManage = isOwner || isAdmin

  function switchWorkspace(id: string): void {
    setActiveWorkspaceCookie(id)
    window.location.reload()
  }

  async function runAction(
    work: () => Promise<void>,
    successNotice: string,
    refresh: Array<() => Promise<unknown>>,
  ): Promise<void> {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await work()
      await Promise.all(refresh.map((fn) => fn()))
      setNotice(successNotice)
    } catch (cause) {
      setError(errorText(cause, t('操作失败')))
    } finally {
      setBusy(false)
    }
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
      await Promise.all([refetch(), refetchUsers()])
    } catch (cause) {
      setError(errorText(cause, t('添加成员失败')))
    } finally {
      setBusy(false)
    }
  }

  async function handleMemberRole(userId: string, role: 'admin' | 'member'): Promise<void> {
    if (currentId === null) return
    await runAction(
      async () => {
        await apolloClient.mutate({
          mutation: UPDATE_WORKSPACE_MEMBER_ROLE_MUTATION,
          variables: { workspaceId: currentId, userId, role },
        })
      },
      t('成员角色已更新'),
      [refetch, refetchUsers],
    )
  }

  async function handleRemoveMember(userId: string, displayName: string): Promise<void> {
    if (currentId === null) return
    if (!window.confirm(t('确认将「{{name}}」移出当前工作区？', { name: displayName }))) return
    await runAction(
      async () => {
        await apolloClient.mutate({
          mutation: REMOVE_WORKSPACE_MEMBER_MUTATION,
          variables: { workspaceId: currentId, userId },
        })
      },
      t('成员已移除'),
      [refetch, refetchUsers],
    )
  }

  async function handleTransfer(newOwnerId: string, displayName: string): Promise<void> {
    if (currentId === null) return
    if (
      !window.confirm(
        t('确认将工作区所有权转让给「{{name}}」？转让后你将成为普通成员。', {
          name: displayName,
        }),
      )
    ) {
      return
    }
    await runAction(
      async () => {
        await apolloClient.mutate({
          mutation: TRANSFER_WORKSPACE_OWNERSHIP_MUTATION,
          variables: { workspaceId: currentId, newOwnerId },
        })
      },
      t('所有权已转让'),
      [refetch, refetchUsers],
    )
  }

  async function handleArchiveCurrent(): Promise<void> {
    if (currentId === null || !isOwner) return
    if (
      !window.confirm(t('确认归档当前工作区？归档后成员将无法切换进入，可由所有者或实例管理员恢复。'))
    ) {
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await apolloClient.mutate({
        mutation: ARCHIVE_WORKSPACE_MUTATION,
        variables: { workspaceId: currentId },
      })
      const fallback = workspaces.find((item) => item.isDefault && item.id !== currentId)
      if (fallback !== undefined) setActiveWorkspaceCookie(fallback.id)
      window.location.reload()
    } catch (cause) {
      setError(errorText(cause, t('操作失败')))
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
                  {workspace.archivedAt !== null && workspace.archivedAt !== undefined && (
                    <Badge variant="outline" className="ml-1.5 h-4 rounded px-1 text-[9.5px]">
                      {t('已归档')}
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

        {canManage && (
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

        {currentRecord !== null && members.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">
                {t('当前工作区成员（{{n}}）', { n: members.length })}
              </span>
              {isOwner && !currentRecord.isDefault && (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => void handleArchiveCurrent()}
                >
                  {t('归档当前工作区')}
                </Button>
              )}
            </div>
            <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border/70">
              {members.map((member) => {
                const memberRole =
                  member.id === currentRecord.ownerId
                    ? 'owner'
                    : (currentRecord.admins ?? []).includes(member.id)
                      ? 'admin'
                      : 'member'
                const isSelf = member.id === myId
                const isMemberOwner = memberRole === 'owner'
                const isMemberAdmin = memberRole === 'admin'
                const canChangeRole = isOwner && !isMemberOwner
                const canRemove =
                  !isSelf &&
                  !isMemberOwner &&
                  (isOwner || (isAdmin && !isMemberAdmin))
                return (
                  <li
                    key={member.id}
                    className={
                      member.disabledAt !== null
                        ? 'flex items-center gap-2 px-2.5 py-1.5 text-[12px] opacity-60'
                        : 'flex items-center gap-2 px-2.5 py-1.5 text-[12px]'
                    }
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{member.name}</span>
                      <span className="ml-1 font-mono text-[10px] text-muted-foreground">
                        @{member.username}
                      </span>
                      {member.disabledAt !== null && (
                        <Badge variant="outline" className="ml-1.5 h-4 rounded px-1 text-[9.5px]">
                          {t('已禁用')}
                        </Badge>
                      )}
                    </span>
                    {canChangeRole ? (
                      <select
                        value={memberRole === 'admin' ? 'admin' : 'member'}
                        disabled={busy}
                        onChange={(event) =>
                          void handleMemberRole(
                            member.id,
                            event.target.value as 'admin' | 'member',
                          )
                        }
                        className="h-6 rounded-md border border-input bg-background px-1.5 text-[10.5px]"
                      >
                        <option value="member">{t('成员')}</option>
                        <option value="admin">{t('管理员')}</option>
                      </select>
                    ) : (
                      <Badge variant="outline" className="h-4 shrink-0 rounded px-1 text-[9.5px]">
                        {memberRole === 'owner'
                          ? t('所有者')
                          : memberRole === 'admin'
                            ? t('管理员')
                            : t('成员')}
                      </Badge>
                    )}
                    {isOwner && !isMemberOwner && !isSelf && (
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={busy}
                        onClick={() => void handleTransfer(member.id, member.name || member.username)}
                      >
                        {t('转让所有权')}
                      </Button>
                    )}
                    {canRemove && (
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={busy}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => void handleRemoveMember(member.id, member.name || member.username)}
                      >
                        {t('移除')}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {notice !== null && <p className="text-[11px] text-emerald-600">{notice}</p>}
        {error !== null && <p className="text-[11px] text-destructive">{error}</p>}
      </div>
    </SettingsSection>
  )
}
