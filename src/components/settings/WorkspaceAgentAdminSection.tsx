/**
 * 工作区 Agent 管理（仅工作区所有者 / 管理员或实例管理员可见）：
 * - Agent 策略：模型 allowlist、默认 / 角色模型、角色步数上限、禁用角色、工具审批（全局 / 按角色）；
 * - 运行看板：累计 / 按角色 / 按模型 / 按日统计与最近运行；
 * - 本工作区审计日志。
 *
 * 修改策略仅限工作区所有者 / 管理员（服务端 updateWorkspaceAgentPolicy 会再次校验）；
 * 实例管理员可只读查看策略、看板与审计。
 */
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@apollo/client/react'
import { apolloClient } from '@/apollo/client'
import { AGENT_ROLES_QUERY } from '@/apollo/agentRuntimeGraphql'
import { ME_QUERY } from '@/apollo/authGraphql'
import { WORKSPACE_QUERY } from '@/apollo/workspaceGraphql'
import { MY_WORKSPACES_QUERY } from '@/apollo/workspacesGraphql'
import {
  UPDATE_WORKSPACE_AGENT_POLICY_MUTATION,
  WORKSPACE_AGENT_POLICY_QUERY,
  WORKSPACE_AGENT_STATS_QUERY,
  WORKSPACE_AUDIT_LOG_QUERY,
} from '@/apollo/workspaceAdminGraphql'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/i18n'
import type { WorkspaceInfo, WorkspaceSummary } from '@/shared/workspaceApi'
import { SettingsSection } from './SettingsShared'

const APPROVAL_TOOLS = ['write_file', 'run_command', 'dispatch_cli_agent'] as const

interface AgentRoleInfo {
  role: string
  name: string
  description: string
  model: string
  tools: string[]
}

interface PolicyData {
  workspaceAgentPolicy: {
    exists: boolean
    allowedModels: string[]
    defaultModel: string | null
    roleModels: Array<{ role: string; model: string }>
    roleMaxSteps: Array<{ role: string; maxSteps: number }>
    disabledRoles: string[]
    approvedTools: string[]
    perRoleApprovedTools: Array<{ role: string; tools: string[] }>
    instanceApprovedTools: string[]
  }
}

interface StatsBucket {
  runs: number
  completed: number
  failed: number
  cancelled: number
  durationMs: number
  inputTokens: number
  outputTokens: number
}

interface StatsData {
  workspaceAgentStats: {
    totals: StatsBucket
    byRole: Array<{ key: string; stats: StatsBucket }>
    byModel: Array<{ key: string; stats: StatsBucket }>
    byDay: Array<{ key: string; stats: StatsBucket }>
    periodDays: number | null
    recentRuns: Array<{
      runId: string
      taskId: string
      role: string
      actorName: string
      model: string
      status: string
      startedAt: string
      endedAt: string | null
      durationMs: number | null
      totalTokens: number | null
      error: string | null
      modelSource: string | null
      roleTemplateVersion: string | null
    }>
  }
}

interface WorkspaceAuditData {
  workspaceAuditLog: {
    total: number
    events: Array<{
      id: string
      at: string
      actorName: string
      actorKind: string
      action: string
      targetType: string
      targetId: string
      detail: string | null
    }>
  }
}

interface MeData {
  me: { id: string; isInstanceAdmin: boolean } | null
}

interface MyWorkspacesData {
  myWorkspaces: WorkspaceSummary[]
}

interface WorkspaceData {
  workspace: WorkspaceInfo
}

interface RolesData {
  agentRoles: AgentRoleInfo[]
}

function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

function formatTime(value: string | null | undefined): string {
  if (value === null || value === undefined || value.length === 0) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${(ms / 60_000).toFixed(1)}m`
}

function successRate(bucket: StatsBucket): string {
  if (bucket.runs === 0) return '—'
  return `${Math.round((bucket.completed / bucket.runs) * 100)}%`
}

/** 工作区 Agent 策略与运行看板。 */
export function WorkspaceAgentAdminSection() {
  const { t } = useT()
  const { data: meData } = useQuery<MeData>(ME_QUERY, { fetchPolicy: 'cache-first' })
  const { data: workspacesData } = useQuery<MyWorkspacesData>(MY_WORKSPACES_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: workspaceData } = useQuery<WorkspaceData>(WORKSPACE_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const currentWorkspaceId = workspaceData?.workspace?.workspaceId ?? null
  const currentRecord =
    workspacesData?.myWorkspaces.find((item) => item.id === currentWorkspaceId) ?? null
  const myId = meData?.me?.id ?? null
  const isWorkspaceOwner = currentRecord !== null && currentRecord.ownerId === myId
  const isWorkspaceAdmin =
    currentRecord !== null && myId !== null && (currentRecord.admins ?? []).includes(myId)
  const isWorkspaceManager = isWorkspaceOwner || isWorkspaceAdmin
  const isInstanceAdmin = meData?.me?.isInstanceAdmin === true
  const canView = isWorkspaceManager || isInstanceAdmin
  const canEdit = isWorkspaceManager

  const policyQuery = useQuery<PolicyData>(WORKSPACE_AGENT_POLICY_QUERY, {
    fetchPolicy: 'network-only',
    skip: !canView,
  })
  const rolesQuery = useQuery<RolesData>(AGENT_ROLES_QUERY, {
    fetchPolicy: 'cache-first',
    skip: !canView,
  })
  const statsQuery = useQuery<StatsData>(WORKSPACE_AGENT_STATS_QUERY, {
    variables: { days: 30 },
    fetchPolicy: 'network-only',
    skip: !canView,
  })
  const auditQuery = useQuery<WorkspaceAuditData>(WORKSPACE_AUDIT_LOG_QUERY, {
    variables: { limit: 30 },
    fetchPolicy: 'network-only',
    skip: !canView,
  })

  const roleNames = useMemo(
    () => (rolesQuery.data?.agentRoles ?? []).map((role) => role.role),
    [rolesQuery.data],
  )
  const roleInfos = rolesQuery.data?.agentRoles ?? []
  const policy = policyQuery.data?.workspaceAgentPolicy

  const [allowedModelsText, setAllowedModelsText] = useState('')
  const [defaultModel, setDefaultModel] = useState('')
  const [roleModels, setRoleModels] = useState<Record<string, string>>({})
  const [roleMaxSteps, setRoleMaxSteps] = useState<Record<string, string>>({})
  const [disabledRoles, setDisabledRoles] = useState<string[]>([])
  const [approvedTools, setApprovedTools] = useState<string[]>([])
  const [perRoleTools, setPerRoleTools] = useState<Record<string, string[]>>({})
  const [initialized, setInitialized] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (initialized || policy === undefined) return
    setAllowedModelsText(policy.allowedModels.join('\n'))
    setDefaultModel(policy.defaultModel ?? '')
    setRoleModels(Object.fromEntries(policy.roleModels.map((item) => [item.role, item.model])))
    setRoleMaxSteps(
      Object.fromEntries(policy.roleMaxSteps.map((item) => [item.role, String(item.maxSteps)])),
    )
    setDisabledRoles(policy.disabledRoles)
    setApprovedTools(policy.approvedTools)
    setPerRoleTools(
      Object.fromEntries(policy.perRoleApprovedTools.map((item) => [item.role, item.tools])),
    )
    setInitialized(true)
  }, [initialized, policy])

  if (!canView) return null

  const roleList = roleNames.length > 0 ? roleNames : ['plan', 'coding', 'test', 'reviewer', 'research']

  function toggleTool(list: string[], tool: string, checked: boolean): string[] {
    return checked ? [...new Set([...list, tool])] : list.filter((item) => item !== tool)
  }

  async function handleSave(): Promise<void> {
    if (!canEdit) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const allowedModels = allowedModelsText
        .split(/[\n,]/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
      const mappedRoleModels = Object.entries(roleModels)
        .map(([role, model]) => ({ role, model: model.trim() }))
        .filter((item) => item.model.length > 0)
      const mappedRoleSteps = Object.entries(roleMaxSteps)
        .map(([role, raw]) => ({ role, maxSteps: Number.parseInt(raw, 10) }))
        .filter((item) => Number.isFinite(item.maxSteps) && item.maxSteps > 0)
      const mappedPerRole = Object.entries(perRoleTools)
        .map(([role, tools]) => ({ role, tools }))
        .filter((item) => item.tools.length > 0)
      await apolloClient.mutate({
        mutation: UPDATE_WORKSPACE_AGENT_POLICY_MUTATION,
        variables: {
          input: {
            allowedModels,
            defaultModel: defaultModel.trim().length > 0 ? defaultModel.trim() : null,
            roleModels: mappedRoleModels,
            roleMaxSteps: mappedRoleSteps,
            disabledRoles,
            approvedTools,
            perRoleApprovedTools: mappedPerRole,
          },
        },
      })
      await Promise.all([policyQuery.refetch(), statsQuery.refetch(), auditQuery.refetch()])
      setNotice(t('工作区 Agent 策略已保存'))
    } catch (cause) {
      setError(errorText(cause, t('保存失败')))
    } finally {
      setBusy(false)
    }
  }

  const stats = statsQuery.data?.workspaceAgentStats
  const audit = auditQuery.data?.workspaceAuditLog

  return (
    <div className="space-y-6">
      {/* Agent 策略 */}
      <SettingsSection
        title={t('工作区 Agent 策略')}
        hint={
          canEdit
            ? t('模型 allowlist、默认 / 角色模型、角色步数上限、禁用角色与工具审批；空 allowlist 表示继承实例可用模型。')
            : t('仅工作区所有者或管理员可修改策略；当前账号为只读查看。')
        }
        scope="workspace"
        action={
          <Button variant="outline" size="xs" disabled={busy || !canEdit} onClick={() => void handleSave()}>
            {t('保存策略')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-3">
          {(error !== null || notice !== null) && (
            <p className={error !== null ? 'text-[11px] text-destructive' : 'text-[11px] text-emerald-600'}>
              {error ?? notice}
            </p>
          )}
          {policy !== undefined && !policy.exists && (
            <p className="rounded-lg border border-dashed border-border px-2.5 py-2 text-[11px] text-muted-foreground">
              {t('尚未保存工作区策略：高风险工具审批仅由实例环境变量决定；保存后将与实例上限取交集。')}
            </p>
          )}

          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('模型 allowlist（每行一个 provider/model；留空继承实例）')}
            <textarea
              value={allowedModelsText}
              disabled={!canEdit || busy}
              onChange={(event) => setAllowedModelsText(event.target.value)}
              rows={2}
              placeholder="opencode-go/deepseek-v4.1-flash"
              className="rounded-md border border-input bg-transparent px-2 py-1.5 font-mono text-[11px] disabled:opacity-60"
            />
          </label>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('工作区默认模型（留空继承实例默认）')}
              <Input
                value={defaultModel}
                disabled={!canEdit || busy}
                onChange={(event) => setDefaultModel(event.target.value)}
                placeholder="opencode-go/deepseek-v4.1-flash"
                className="h-7 font-mono text-[11px]"
              />
            </label>
            <div className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('角色配置（模型 / 步数上限 / 禁用）')}
              <div className="flex flex-col gap-1 rounded-md border border-border/70 p-1.5">
                {roleList.map((role) => {
                  const template = roleInfos.find((item) => item.role === role)
                  const disabled = disabledRoles.includes(role)
                  return (
                    <div key={role} className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                      <label className="flex w-16 items-center gap-1">
                        <input
                          type="checkbox"
                          checked={disabled}
                          disabled={!canEdit || busy}
                          onChange={(event) =>
                            setDisabledRoles((current) =>
                              event.target.checked
                                ? [...new Set([...current, role])]
                                : current.filter((item) => item !== role),
                            )
                          }
                          className="size-3 accent-primary"
                        />
                        <span className="font-mono">{role}</span>
                      </label>
                      <Input
                        value={roleModels[role] ?? ''}
                        disabled={!canEdit || busy}
                        onChange={(event) =>
                          setRoleModels((current) => ({ ...current, [role]: event.target.value }))
                        }
                        placeholder={template?.model ?? t('模型')}
                        className="h-6 min-w-36 flex-1 font-mono text-[10px]"
                      />
                      <Input
                        type="number"
                        min={1}
                        value={roleMaxSteps[role] ?? ''}
                        disabled={!canEdit || busy}
                        onChange={(event) =>
                          setRoleMaxSteps((current) => ({ ...current, [role]: event.target.value }))
                        }
                        placeholder={t('步数')}
                        className="h-6 w-16 text-[10px]"
                      />
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] text-muted-foreground">
              {t('工具审批：实例上限（WORKING_PLANE_AGENT_APPROVED_TOOLS）')}
              <span className="ml-1 font-mono text-[10px]">
                {(policy?.instanceApprovedTools ?? []).join(', ') || t('（未放行任何高风险工具）')}
              </span>
            </span>
            <div className="flex flex-wrap gap-3">
              {APPROVAL_TOOLS.map((tool) => (
                <label
                  key={tool}
                  className="flex cursor-pointer items-center gap-1 font-mono text-[10.5px]"
                >
                  <input
                    type="checkbox"
                    checked={approvedTools.includes(tool)}
                    disabled={!canEdit || busy}
                    onChange={(event) =>
                      setApprovedTools((current) => toggleTool(current, tool, event.target.checked))
                    }
                    className="size-3 accent-primary"
                  />
                  {tool}
                </label>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {roleList.map((role) => (
                <div key={role} className="flex flex-wrap items-center gap-1.5">
                  <span className="w-16 font-mono text-[10px] text-muted-foreground">{role}</span>
                  {APPROVAL_TOOLS.map((tool) => (
                    <label
                      key={tool}
                      className="flex cursor-pointer items-center gap-0.5 font-mono text-[9.5px]"
                    >
                      <input
                        type="checkbox"
                        checked={(perRoleTools[role] ?? []).includes(tool)}
                        disabled={!canEdit || busy}
                        onChange={(event) =>
                          setPerRoleTools((current) => ({
                            ...current,
                            [role]: toggleTool(current[role] ?? [], tool, event.target.checked),
                          }))
                        }
                        className="size-2.5 accent-primary"
                      />
                      {tool.replace('_', ' ')}
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </SettingsSection>

      {/* 运行看板 */}
      <SettingsSection
        title={t('Agent 运行看板')}
        hint={t('工作区最近 30 天运行统计（累计计数，不受最近 200 条运行记录上限影响）。')}
        scope="workspace"
        action={
          <Button
            variant="outline"
            size="xs"
            disabled={statsQuery.loading}
            onClick={() => void statsQuery.refetch()}
          >
            {t('刷新')}
          </Button>
        }
      >
        {stats === undefined ? (
          <p className="text-[11.5px] text-muted-foreground">{t('读取中')}…</p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: t('运行次数'), value: String(stats.totals.runs) },
                { label: t('成功率'), value: successRate(stats.totals) },
                { label: t('失败 / 取消'), value: `${stats.totals.failed} / ${stats.totals.cancelled}` },
                {
                  label: t('总 Token'),
                  value: String(stats.totals.inputTokens + stats.totals.outputTokens),
                },
              ].map((item) => (
                <div key={item.label} className="rounded-lg border border-border/70 bg-card px-2.5 py-2">
                  <p className="text-[10px] text-muted-foreground">{item.label}</p>
                  <p className="mt-0.5 text-[13px] font-semibold tabular-nums">{item.value}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-border/70 bg-card p-2">
                <p className="mb-1 text-[10.5px] font-medium text-muted-foreground">
                  {t('按角色')}
                </p>
                {stats.byRole.length === 0 ? (
                  <p className="text-[10.5px] text-muted-foreground/70">{t('暂无数据')}</p>
                ) : (
                  <ul className="flex flex-col gap-0.5 text-[10.5px]">
                    {stats.byRole.map((entry) => (
                      <li key={entry.key} className="flex justify-between gap-2">
                        <span className="font-mono">{entry.key}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {entry.stats.runs} · {successRate(entry.stats)} ·{' '}
                          {formatDuration(entry.stats.durationMs / Math.max(entry.stats.runs, 1))}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="rounded-lg border border-border/70 bg-card p-2">
                <p className="mb-1 text-[10.5px] font-medium text-muted-foreground">
                  {t('按模型')}
                </p>
                {stats.byModel.length === 0 ? (
                  <p className="text-[10.5px] text-muted-foreground/70">{t('暂无数据')}</p>
                ) : (
                  <ul className="flex flex-col gap-0.5 text-[10.5px]">
                    {stats.byModel.map((entry) => (
                      <li key={entry.key} className="flex justify-between gap-2">
                        <span className="truncate font-mono">{entry.key}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {entry.stats.runs} · {successRate(entry.stats)} ·{' '}
                          {entry.stats.inputTokens + entry.stats.outputTokens} tok
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {stats.byDay.length > 0 && (
              <div className="rounded-lg border border-border/70 bg-card p-2">
                <p className="mb-1 text-[10.5px] font-medium text-muted-foreground">
                  {t('按日（最近 14 天）')}
                </p>
                <ul className="flex flex-wrap gap-1.5 text-[10px]">
                  {stats.byDay.slice(0, 14).map((entry) => (
                    <li
                      key={entry.key}
                      className="rounded-md border border-border/60 px-1.5 py-0.5 tabular-nums"
                    >
                      <span className="font-mono">{entry.key}</span>
                      <span className="ml-1 text-muted-foreground">
                        {entry.stats.runs} · {successRate(entry.stats)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-border/70 bg-card">
              <table className="w-full min-w-[560px] text-left text-[10.5px]">
                <thead className="border-b border-border/70 text-[10px] text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1 font-medium">{t('最近运行')}</th>
                    <th className="px-2 py-1 font-medium">{t('角色')}</th>
                    <th className="px-2 py-1 font-medium">{t('模型')}</th>
                    <th className="px-2 py-1 font-medium">{t('状态')}</th>
                    <th className="px-2 py-1 font-medium">{t('耗时')}</th>
                    <th className="px-2 py-1 font-medium">Token</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {stats.recentRuns.map((run) => (
                    <tr key={run.runId}>
                      <td className="px-2 py-1">
                        <span className="font-medium">{run.actorName}</span>
                        <span className="block text-[9.5px] text-muted-foreground">
                          {formatTime(run.startedAt)}
                        </span>
                      </td>
                      <td className="px-2 py-1 font-mono">{run.role}</td>
                      <td className="px-2 py-1">
                        <span className="font-mono">{run.model}</span>
                        {run.modelSource !== null && (
                          <span className="block text-[9px] text-muted-foreground">
                            {run.modelSource}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1">
                        <span
                          className={
                            run.status === 'completed'
                              ? 'text-emerald-600'
                              : run.status === 'failed'
                                ? 'text-destructive'
                                : 'text-amber-600'
                          }
                        >
                          {run.status}
                        </span>
                        {run.error !== null && (
                          <span className="block max-w-48 truncate text-[9px] text-destructive/80">
                            {run.error}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1 tabular-nums">
                        {formatDuration(run.durationMs ?? 0)}
                      </td>
                      <td className="px-2 py-1 tabular-nums">{run.totalTokens ?? '—'}</td>
                    </tr>
                  ))}
                  {stats.recentRuns.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-2 py-2 text-muted-foreground/70">
                        {t('暂无运行记录')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </SettingsSection>

      {/* 本工作区审计 */}
      <SettingsSection
        title={t('本工作区审计')}
        hint={t('当前工作区相关管理动作（成员角色、所有权、归档、Agent 策略、Token 等）。')}
        scope="workspace"
        action={
          <span className="text-[10.5px] text-muted-foreground tabular-nums">
            {t('共 {{n}} 条', { n: audit?.total ?? 0 })}
          </span>
        }
      >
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
                  {event.detail !== null && ` — ${event.detail}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>
    </div>
  )
}

/** 供父组件渲染的可见性判断（同一规则）。 */
export function WorkspaceAgentAdminGate() {
  const { data: meData } = useQuery<MeData>(ME_QUERY, { fetchPolicy: 'cache-first' })
  const { data: workspacesData } = useQuery<MyWorkspacesData>(MY_WORKSPACES_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const { data: workspaceData } = useQuery<WorkspaceData>(WORKSPACE_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const currentWorkspaceId = workspaceData?.workspace?.workspaceId ?? null
  const currentRecord =
    workspacesData?.myWorkspaces.find((item) => item.id === currentWorkspaceId) ?? null
  const myId = meData?.me?.id ?? null
  const isWorkspaceManager =
    currentRecord !== null &&
    myId !== null &&
    (currentRecord.ownerId === myId || (currentRecord.admins ?? []).includes(myId))
  const isInstanceAdmin = meData?.me?.isInstanceAdmin === true
  if (!isWorkspaceManager && !isInstanceAdmin) return null
  return <WorkspaceAgentAdminSection />
}
