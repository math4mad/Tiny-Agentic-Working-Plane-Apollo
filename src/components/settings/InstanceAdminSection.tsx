/**
 * 实例管理分区（仅 instance_owner / instance_admin 可见）：
 * 实例概览、实例设置、账号管理、工作区元数据、Agent Fleet 与审计日志。
 *
 * 服务端权限规则：
 * - 实例所有者：修改角色、实例设置、禁用/下线/重置密码、跨工作区吊销 Token；
 * - 实例管理员：禁用/启用/强制下线/重置密码、跨工作区吊销 Token（不能操作实例所有者）；
 * - 默认不展示任何工作区私有内容，也绝不展示密码哈希 / Token 哈希 / API Key。
 */
import { useState } from 'react'
import { useQuery } from '@apollo/client/react'
import { apolloClient } from '@/apollo/client'
import { ME_QUERY } from '@/apollo/authGraphql'
import {
  FORCE_LOGOUT_USER_MUTATION,
  INSTANCE_AGENT_TOKENS_QUERY,
  INSTANCE_AUDIT_LOG_QUERY,
  INSTANCE_OVERVIEW_QUERY,
  INSTANCE_SETTINGS_QUERY,
  INSTANCE_USERS_QUERY,
  INSTANCE_WORKSPACES_QUERY,
  RESET_USER_PASSWORD_MUTATION,
  REVOKE_AGENT_TOKEN_AS_ADMIN_MUTATION,
  SET_USER_DISABLED_MUTATION,
  SET_USER_ROLE_MUTATION,
  UPDATE_INSTANCE_SETTINGS_MUTATION,
} from '@/apollo/instanceGraphql'
import {
  ARCHIVE_WORKSPACE_MUTATION,
  RESTORE_WORKSPACE_MUTATION,
} from '@/apollo/workspaceAdminGraphql'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { SettingsSection } from './SettingsShared'

type UserRoleValue = 'instance_owner' | 'instance_admin' | 'member'
type RegistrationModeValue = 'open' | 'closed'

interface MeData {
  me: { id: string; role: UserRoleValue; isInstanceAdmin: boolean } | null
}

interface InstanceOverviewData {
  instanceOverview: {
    totalUsers: number
    activeUsers: number
    disabledUsers: number
    instanceOwnerCount: number
    totalWorkspaces: number
    archivedWorkspaces: number
    totalAgentTokens: number
    ownerlessAgentTokens: number
    totalAgentRuns: number
    agentRunsLast24h: number
    registration: RegistrationModeValue
    autoJoinDefaultWorkspace: boolean
    modelConfig: {
      source: string
      configPath: string | null
      provider: string | null
      model: string | null
      apiKeyEnv: string | null
      apiKeyConfigured: boolean
      detail: string
    }
  }
}

interface InstanceUsersData {
  instanceUsers: Array<{
    id: string
    username: string
    name: string
    role: UserRoleValue
    createdAt: string
    disabledAt: string | null
    sessionCount: number
    lastActiveAt: string | null
    workspaceCount: number
    agentTokenCount: number
  }>
}

interface InstanceWorkspacesData {
  instanceWorkspaces: Array<{
    id: string
    name: string
    isDefault: boolean
    ownerId: string
    ownerName: string | null
    memberCount: number
    adminCount: number
    agentTokenCount: number
    archivedAt: string | null
    createdAt: string
  }>
}

interface InstanceAgentTokensData {
  instanceAgentTokens: Array<{
    id: string
    workspaceId: string
    workspaceName: string
    name: string
    modelId: string | null
    description: string
    scopes: string[]
    createdAt: string
    createdBy: string
    createdByName: string
    lastUsedAt: string | null
    ownerless: boolean
  }>
}

interface InstanceSettingsData {
  instanceSettings: { registration: RegistrationModeValue; autoJoinDefaultWorkspace: boolean }
}

interface AuditEventItem {
  id: string
  at: string
  actorId: string | null
  actorName: string
  actorKind: string
  action: string
  targetType: string
  targetId: string
  workspaceId: string | null
  detail: string | null
}

interface InstanceAuditLogData {
  instanceAuditLog: { total: number; events: AuditEventItem[] }
}

function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

function formatTime(value: string | null | undefined): string {
  if (value === null || value === undefined || value.length === 0) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

const AUDIT_PAGE_SIZE = 30

/** 实例管理分区。 */
export function InstanceAdminSection() {
  const { t } = useT()
  const { data: meData } = useQuery<MeData>(ME_QUERY, { fetchPolicy: 'cache-first' })
  const isOwner = meData?.me?.role === 'instance_owner'
  const myId = meData?.me?.id ?? null

  const overviewQuery = useQuery<InstanceOverviewData>(INSTANCE_OVERVIEW_QUERY, {
    fetchPolicy: 'network-only',
  })
  const usersQuery = useQuery<InstanceUsersData>(INSTANCE_USERS_QUERY, {
    fetchPolicy: 'network-only',
  })
  const workspacesQuery = useQuery<InstanceWorkspacesData>(INSTANCE_WORKSPACES_QUERY, {
    fetchPolicy: 'network-only',
  })
  const tokensQuery = useQuery<InstanceAgentTokensData>(INSTANCE_AGENT_TOKENS_QUERY, {
    fetchPolicy: 'network-only',
  })
  const settingsQuery = useQuery<InstanceSettingsData>(INSTANCE_SETTINGS_QUERY, {
    fetchPolicy: 'network-only',
  })

  const [auditAction, setAuditAction] = useState('')
  const [auditOffset, setAuditOffset] = useState(0)
  const auditQuery = useQuery<InstanceAuditLogData>(INSTANCE_AUDIT_LOG_QUERY, {
    variables: {
      action: auditAction.trim().length > 0 ? auditAction.trim() : null,
      limit: AUDIT_PAGE_SIZE,
      offset: auditOffset,
    },
    fetchPolicy: 'network-only',
  })

  const [registration, setRegistration] = useState<RegistrationModeValue | null>(null)
  const [autoJoin, setAutoJoin] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [temporaryPassword, setTemporaryPassword] = useState<{
    username: string
    password: string
  } | null>(null)
  const [copied, setCopied] = useState(false)

  const overview = overviewQuery.data?.instanceOverview
  const users = usersQuery.data?.instanceUsers ?? []
  const workspaces = workspacesQuery.data?.instanceWorkspaces ?? []
  const tokens = tokensQuery.data?.instanceAgentTokens ?? []
  const settings = settingsQuery.data?.instanceSettings
  const audit = auditQuery.data?.instanceAuditLog

  const effectiveRegistration = registration ?? settings?.registration ?? 'open'
  const effectiveAutoJoin = autoJoin ?? settings?.autoJoinDefaultWorkspace ?? true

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

  async function handleRoleChange(userId: string, role: UserRoleValue): Promise<void> {
    if (!window.confirm(t('确认修改该账号的实例角色？'))) return
    await runAction(
      async () => {
        await apolloClient.mutate({
          mutation: SET_USER_ROLE_MUTATION,
          variables: { userId, role },
        })
      },
      t('角色已更新'),
      [overviewQuery.refetch, usersQuery.refetch, auditQuery.refetch],
    )
  }

  async function handleToggleDisabled(userId: string, disabled: boolean): Promise<void> {
    const prompt = disabled
      ? t('确认禁用该账号？禁用后其会话将立即失效。')
      : t('确认重新启用该账号？')
    if (!window.confirm(prompt)) return
    await runAction(
      async () => {
        await apolloClient.mutate({
          mutation: SET_USER_DISABLED_MUTATION,
          variables: { userId, disabled },
        })
      },
      disabled ? t('账号已禁用') : t('账号已启用'),
      [overviewQuery.refetch, usersQuery.refetch, tokensQuery.refetch, auditQuery.refetch],
    )
  }

  async function handleForceLogout(userId: string): Promise<void> {
    if (!window.confirm(t('确认强制下线该账号的全部会话？'))) return
    await runAction(
      async () => {
        await apolloClient.mutate({
          mutation: FORCE_LOGOUT_USER_MUTATION,
          variables: { userId },
        })
      },
      t('已强制下线'),
      [usersQuery.refetch, auditQuery.refetch],
    )
  }

  async function handleResetPassword(userId: string, username: string): Promise<void> {
    if (!window.confirm(t('确认为该账号生成一次性临时密码？其全部会话将立即失效。'))) return
    setBusy(true)
    setError(null)
    setNotice(null)
    setTemporaryPassword(null)
    try {
      const result = await apolloClient.mutate<{ resetUserPassword: string }>({
        mutation: RESET_USER_PASSWORD_MUTATION,
        variables: { userId },
      })
      const password = result.data?.resetUserPassword
      if (password === undefined) throw new Error(t('操作失败'))
      setTemporaryPassword({ username, password })
      setCopied(false)
      await Promise.all([usersQuery.refetch(), auditQuery.refetch()])
    } catch (cause) {
      setError(errorText(cause, t('操作失败')))
    } finally {
      setBusy(false)
    }
  }

  async function handleWorkspaceArchived(
    workspaceId: string,
    archived: boolean,
  ): Promise<void> {
    const prompt = archived
      ? t('确认归档该工作区？归档后成员将无法切换进入，可随时恢复。')
      : t('确认恢复该工作区？')
    if (!window.confirm(prompt)) return
    await runAction(
      async () => {
        await apolloClient.mutate({
          mutation: archived ? ARCHIVE_WORKSPACE_MUTATION : RESTORE_WORKSPACE_MUTATION,
          variables: { workspaceId },
        })
      },
      archived ? t('工作区已归档') : t('工作区已恢复'),
      [overviewQuery.refetch, workspacesQuery.refetch, auditQuery.refetch],
    )
  }

  async function handleRevokeToken(id: string, name: string): Promise<void> {
    if (!window.confirm(t('确认吊销 Agent Token「{{name}}」？吊销后使用该 Token 的调用将立即失败。', { name }))) {
      return
    }
    await runAction(
      async () => {
        await apolloClient.mutate({
          mutation: REVOKE_AGENT_TOKEN_AS_ADMIN_MUTATION,
          variables: { id },
        })
      },
      t('Token 已吊销'),
      [overviewQuery.refetch, workspacesQuery.refetch, tokensQuery.refetch, auditQuery.refetch],
    )
  }

  async function handleSaveSettings(): Promise<void> {
    await runAction(
      async () => {
        await apolloClient.mutate({
          mutation: UPDATE_INSTANCE_SETTINGS_MUTATION,
          variables: {
            input: {
              registration: effectiveRegistration,
              autoJoinDefaultWorkspace: effectiveAutoJoin,
            },
          },
        })
      },
      t('实例设置已保存'),
      [overviewQuery.refetch, settingsQuery.refetch, auditQuery.refetch],
    )
  }

  async function copyTemporaryPassword(): Promise<void> {
    if (temporaryPassword === null) return
    try {
      await navigator.clipboard.writeText(temporaryPassword.password)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setError(t('复制失败，请手动复制'))
    }
  }

  const roleLabel = (role: UserRoleValue): string => {
    if (role === 'instance_owner') return t('实例所有者')
    if (role === 'instance_admin') return t('实例管理员')
    return t('成员')
  }

  return (
    <div className="space-y-6">
      {(error !== null || notice !== null) && (
        <div
          role="status"
          className={
            error !== null
              ? 'rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-[11.5px] text-destructive'
              : 'rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-[11.5px] text-emerald-700 dark:text-emerald-400'
          }
        >
          {error ?? notice}
        </div>
      )}

      {temporaryPassword !== null && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-2.5">
          <p className="text-[11px] text-amber-700 dark:text-amber-400">
            {t('「{{username}}」的临时密码仅显示一次，请立即交给账号持有人并提示其尽快修改。', {
              username: temporaryPassword.username,
            })}
          </p>
          <div className="flex items-center gap-1.5">
            <code className="min-w-0 flex-1 overflow-x-auto rounded bg-background/70 px-1.5 py-1 font-mono text-[11px]">
              {temporaryPassword.password}
            </code>
            <Button
              variant="outline"
              size="xs"
              className="shrink-0"
              onClick={() => void copyTemporaryPassword()}
            >
              {copied ? t('已复制') : t('复制临时密码')}
            </Button>
          </div>
        </div>
      )}

      {/* 概览 */}
      <SettingsSection
        title={t('实例概览')}
        hint={t('实例级聚合指标；默认不读取任何工作区私有内容。')}
        scope="instance"
      >
        {overview === undefined ? (
          <p className="text-[11.5px] text-muted-foreground">{t('读取中')}…</p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: t('账号数'), value: `${overview.activeUsers} / ${overview.totalUsers}` },
              { label: t('禁用账号'), value: String(overview.disabledUsers) },
              { label: t('工作区'), value: `${overview.totalWorkspaces - overview.archivedWorkspaces} / ${overview.totalWorkspaces}` },
              { label: t('Agent Token'), value: String(overview.totalAgentTokens) },
              { label: t('需复核 Token'), value: String(overview.ownerlessAgentTokens) },
              { label: t('Agent 运行（24h）'), value: `${overview.agentRunsLast24h} / ${overview.totalAgentRuns}` },
              { label: t('注册策略'), value: overview.registration === 'open' ? t('开放注册') : t('关闭注册') },
              { label: t('实例所有者'), value: String(overview.instanceOwnerCount) },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-border/70 bg-card px-2.5 py-2"
              >
                <p className="text-[10px] text-muted-foreground">{item.label}</p>
                <p className="mt-0.5 text-[13px] font-semibold tabular-nums">{item.value}</p>
              </div>
            ))}
            <div className="col-span-2 rounded-lg border border-border/70 bg-card px-2.5 py-2 sm:col-span-4">
              <p className="text-[10px] text-muted-foreground">{t('模型配置（只读）')}</p>
              <p className="mt-0.5 text-[11.5px]">
                {overview.modelConfig.detail}
                {overview.modelConfig.apiKeyEnv !== null && (
                  <span className="ml-1.5 font-mono text-[10.5px] text-muted-foreground">
                    {overview.modelConfig.apiKeyEnv}
                    {overview.modelConfig.apiKeyConfigured ? t('（已配置）') : t('（未配置）')}
                  </span>
                )}
              </p>
            </div>
          </div>
        )}
      </SettingsSection>

      {/* 实例设置 */}
      <SettingsSection
        title={t('实例设置')}
        hint={
          isOwner
            ? t('控制注册策略与新账号是否自动加入默认工作区；仅实例所有者可修改。')
            : t('仅实例所有者可修改实例设置（当前账号只读）。')
        }
        scope="instance"
      >
        <div className="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-card p-3">
          <label className="flex items-center justify-between gap-3 text-[12px]">
            <span>{t('注册策略')}</span>
            <select
              value={effectiveRegistration}
              disabled={!isOwner || busy}
              onChange={(event) => setRegistration(event.target.value as RegistrationModeValue)}
              className="h-7 rounded-md border border-input bg-background px-2 text-[11.5px] disabled:opacity-60"
            >
              <option value="open">{t('开放注册')}</option>
              <option value="closed">{t('关闭注册')}</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-3 text-[12px]">
            <span>{t('新账号自动加入默认工作区')}</span>
            <input
              type="checkbox"
              checked={effectiveAutoJoin}
              disabled={!isOwner || busy}
              onChange={(event) => setAutoJoin(event.target.checked)}
              className="size-3.5 accent-primary"
            />
          </label>
          {isOwner && (
            <div className="flex justify-end">
              <Button
                type="button"
                size="xs"
                disabled={busy}
                onClick={() => void handleSaveSettings()}
              >
                {t('保存实例设置')}
              </Button>
            </div>
          )}
        </div>
      </SettingsSection>

      {/* 账号 */}
      <SettingsSection
        title={t('账号管理')}
        hint={t('修改角色（仅所有者）、禁用/启用、强制下线与重置密码；管理员不能操作实例所有者。')}
        scope="instance"
        action={
          <span className="text-[10.5px] text-muted-foreground tabular-nums">
            {t('{{n}} 个账号', { n: users.length })}
          </span>
        }
      >
        <div className="overflow-x-auto rounded-xl border border-border/70 bg-card">
          <table className="w-full min-w-[640px] text-left text-[11.5px]">
            <thead className="border-b border-border/70 text-[10px] text-muted-foreground">
              <tr>
                <th className="px-2.5 py-1.5 font-medium">{t('账号')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('实例角色')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('状态')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('最近活跃')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('操作')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {users.map((user) => {
                const self = user.id === myId
                const targetIsOwner = user.role === 'instance_owner'
                const disabled = user.disabledAt !== null
                const canManage = !self && (isOwner || !targetIsOwner)
                return (
                  <tr key={user.id} className={disabled ? 'opacity-60' : undefined}>
                    <td className="px-2.5 py-1.5">
                      <p className="font-medium">
                        {user.name}
                        <span className="ml-1 font-mono text-[10px] text-muted-foreground">
                          @{user.username}
                        </span>
                      </p>
                      <p className="font-mono text-[9.5px] text-muted-foreground/70">{user.id}</p>
                    </td>
                    <td className="px-2.5 py-1.5">
                      {isOwner && !self ? (
                        <select
                          value={user.role}
                          disabled={busy}
                          onChange={(event) =>
                            void handleRoleChange(user.id, event.target.value as UserRoleValue)
                          }
                          className="h-6 rounded-md border border-input bg-background px-1.5 text-[10.5px]"
                        >
                          <option value="instance_owner">{t('实例所有者')}</option>
                          <option value="instance_admin">{t('实例管理员')}</option>
                          <option value="member">{t('成员')}</option>
                        </select>
                      ) : (
                        <Badge variant="outline" className="h-4 rounded px-1 text-[9.5px]">
                          {roleLabel(user.role)}
                        </Badge>
                      )}
                    </td>
                    <td className="px-2.5 py-1.5">
                      <span className={disabled ? 'text-destructive' : 'text-emerald-600'}>
                        {disabled ? t('已禁用') : t('正常')}
                      </span>
                      <span className="ml-1.5 text-[10px] text-muted-foreground">
                        {t('{{sessions}} 会话 · {{workspaces}} 工作区 · {{tokens}} Token', {
                          sessions: user.sessionCount,
                          workspaces: user.workspaceCount,
                          tokens: user.agentTokenCount,
                        })}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 text-[10.5px] text-muted-foreground">
                      {formatTime(user.lastActiveAt)}
                    </td>
                    <td className="px-2.5 py-1.5">
                      {canManage && (
                        <div className="flex flex-wrap gap-1">
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() => void handleToggleDisabled(user.id, !disabled)}
                          >
                            {disabled ? t('启用') : t('禁用')}
                          </Button>
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() => void handleForceLogout(user.id)}
                          >
                            {t('强制下线')}
                          </Button>
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() => void handleResetPassword(user.id, user.username)}
                          >
                            {t('重置密码')}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </SettingsSection>

      {/* 工作区 */}
      <SettingsSection
        title={t('工作区（仅元数据）')}
        hint={t('列出全部工作区的所有者、成员与 Token 计数；不读取任务、备忘录或附件正文。')}
        scope="instance"
      >
        <div className="overflow-x-auto rounded-xl border border-border/70 bg-card">
          <table className="w-full min-w-[560px] text-left text-[11.5px]">
            <thead className="border-b border-border/70 text-[10px] text-muted-foreground">
              <tr>
                <th className="px-2.5 py-1.5 font-medium">{t('工作区')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('所有者')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('成员 / 管理员')}</th>
                <th className="px-2.5 py-1.5 font-medium">Token</th>
                <th className="px-2.5 py-1.5 font-medium">{t('状态')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('操作')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {workspaces.map((workspace) => (
                <tr key={workspace.id} className={workspace.archivedAt !== null ? 'opacity-60' : undefined}>
                  <td className="px-2.5 py-1.5">
                    <span className="font-medium">{workspace.name}</span>
                    {workspace.isDefault && (
                      <Badge variant="secondary" className="ml-1.5 h-4 rounded px-1 text-[9.5px]">
                        {t('默认')}
                      </Badge>
                    )}
                    <span className="block font-mono text-[9.5px] text-muted-foreground/70">
                      {workspace.id}
                    </span>
                  </td>
                  <td className="px-2.5 py-1.5">{workspace.ownerName ?? '—'}</td>
                  <td className="px-2.5 py-1.5 tabular-nums">
                    {workspace.memberCount} / {workspace.adminCount}
                  </td>
                  <td className="px-2.5 py-1.5 tabular-nums">{workspace.agentTokenCount}</td>
                  <td className="px-2.5 py-1.5">
                    {workspace.archivedAt !== null ? (
                      <span className="text-amber-600">{t('已归档')}</span>
                    ) : (
                      <span className="text-emerald-600">{t('正常')}</span>
                    )}
                  </td>
                  <td className="px-2.5 py-1.5">
                    {workspace.archivedAt !== null ? (
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={busy}
                        onClick={() => void handleWorkspaceArchived(workspace.id, false)}
                      >
                        {t('恢复')}
                      </Button>
                    ) : workspace.isDefault ? (
                      <span className="text-[10px] text-muted-foreground">{t('默认工作区不可归档')}</span>
                    ) : (
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={busy}
                        onClick={() => void handleWorkspaceArchived(workspace.id, true)}
                      >
                        {t('归档')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SettingsSection>

      {/* Agent Fleet */}
      <SettingsSection
        title={t('Agent Fleet')}
        hint={t('跨工作区 Agent Token 元数据；创建人已禁用或已离开工作区的 Token 会标记为「需复核」。')}
        scope="instance"
        action={
          <span className="text-[10.5px] text-muted-foreground tabular-nums">
            {t('{{n}} 个 Token', { n: tokens.length })}
          </span>
        }
      >
        {tokens.length === 0 ? (
          <p className="text-[11.5px] text-muted-foreground/70">{t('还没有 Agent Token')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border/60 rounded-xl border border-border/70 bg-card">
            {tokens.map((token) => (
              <li
                key={token.id}
                className={
                  token.ownerless
                    ? 'flex items-center gap-2 bg-amber-500/5 px-2.5 py-2'
                    : 'flex items-center gap-2 px-2.5 py-2'
                }
              >
                <span className="min-w-0 flex-1">
                  <span className="text-[12px]">
                    <span className="font-medium">{token.name}</span>
                    {token.ownerless && (
                      <Badge
                        variant="outline"
                        className="ml-1.5 h-4 rounded border-amber-500/50 px-1 text-[9.5px] text-amber-700 dark:text-amber-400"
                      >
                        {t('需复核')}
                      </Badge>
                    )}
                    <span className="text-muted-foreground"> · {token.workspaceName}</span>
                    {token.modelId !== null && (
                      <span className="text-muted-foreground"> · {token.modelId}</span>
                    )}
                  </span>
                  <span className="block text-[10.5px] text-muted-foreground">
                    {t('创建人')}：{token.createdByName} · {t('最近使用')}：{formatTime(token.lastUsedAt)}
                  </span>
                  <span className="block font-mono text-[9.5px] text-muted-foreground/70">
                    {token.scopes.join(' · ')}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => void handleRevokeToken(token.id, token.name)}
                >
                  {t('吊销')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>

      {/* 审计日志 */}
      <SettingsSection
        title={t('审计日志')}
        hint={t('append-only 审计记录（按时间倒序）；不包含密码、临时密码、Token 明文或 API Key。')}
        scope="instance"
        action={
          <span className="text-[10.5px] text-muted-foreground tabular-nums">
            {t('共 {{n}} 条', { n: audit?.total ?? 0 })}
          </span>
        }
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-48 flex-1 flex-col gap-1 text-[11px] text-muted-foreground">
              {t('按动作过滤（精确匹配）')}
              <input
                value={auditAction}
                onChange={(event) => {
                  setAuditAction(event.target.value)
                  setAuditOffset(0)
                }}
                placeholder="e.g. user.disabled"
                className="h-7 rounded-md border border-input bg-background px-2 text-[11.5px]"
              />
            </label>
            <Button
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={() => void auditQuery.refetch()}
            >
              {t('刷新')}
            </Button>
          </div>
          {(audit?.events.length ?? 0) === 0 ? (
            <p className="text-[11.5px] text-muted-foreground/70">{t('暂无审计记录')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border/60 rounded-xl border border-border/70 bg-card">
              {audit?.events.map((event) => (
                <li key={event.id} className="flex flex-col gap-0.5 px-2.5 py-1.5 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10.5px] font-medium">{event.action}</span>
                    <span className="text-[10px] text-muted-foreground">
                      {event.actorName} ({event.actorKind})
                    </span>
                    <span className="ml-auto text-[10px] text-muted-foreground tabular-nums">
                      {formatTime(event.at)}
                    </span>
                  </div>
                  <p className="text-[10.5px] text-muted-foreground">
                    {event.targetType}:{event.targetId}
                    {event.workspaceId !== null && ` · ws:${event.workspaceId}`}
                    {event.detail !== null && ` — ${event.detail}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center justify-end gap-1.5">
            <Button
              variant="outline"
              size="xs"
              disabled={auditOffset <= 0 || auditQuery.loading}
              onClick={() => setAuditOffset((value) => Math.max(0, value - AUDIT_PAGE_SIZE))}
            >
              {t('上一页')}
            </Button>
            <span className="text-[10.5px] text-muted-foreground tabular-nums">
              {auditOffset + 1}–{Math.min(auditOffset + AUDIT_PAGE_SIZE, audit?.total ?? 0)}
            </span>
            <Button
              variant="outline"
              size="xs"
              disabled={
                auditQuery.loading || auditOffset + AUDIT_PAGE_SIZE >= (audit?.total ?? 0)
              }
              onClick={() => setAuditOffset((value) => value + AUDIT_PAGE_SIZE)}
            >
              {t('下一页')}
            </Button>
          </div>
        </div>
      </SettingsSection>
    </div>
  )
}
