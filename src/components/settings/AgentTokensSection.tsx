/**
 * Agent API Token 管理：创建（明文仅显示一次）、列表与吊销。
 *
 * Token 用于外部 Agent 以 `Authorization: Bearer wp_agent_...` 调用
 * GraphQL 端点或通过 Apollo MCP Server 暴露的工具。
 */
import { useState, type FormEvent } from 'react'
import { useQuery } from '@apollo/client/react'
import { Copy, KeyRound, Trash2 } from 'lucide-react'
import { apolloClient } from '@/apollo/client'
import {
  AGENTS_QUERY,
  CREATE_AGENT_TOKEN_MUTATION,
  REVOKE_AGENT_TOKEN_MUTATION,
} from '@/apollo/agentsGraphql'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/i18n'
import { SettingsSection } from './SettingsShared'

/** Agent Token 可授予的权限范围（与 GraphQL AgentScope 枚举一致）。 */
const ALL_SCOPES = [
  'TASKS_READ',
  'TASKS_WRITE',
  'ACTIVITY_READ',
  'ACTIVITY_WRITE',
  'WORKSPACE_READ',
  'WORKSPACE_WRITE',
  'REPO_READ',
] as const

interface AgentItem {
  id: string
  name: string
  modelId: string | null
  description: string
  scopes: string[]
  createdAt: string
  createdBy: string
}

interface AgentsData {
  agents: AgentItem[]
}

interface CreateAgentTokenData {
  createAgentToken: { token: string; agent: AgentItem }
}

/** 从 Apollo / GraphQL 错误中提取可读信息。 */
function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

/** Agent Token 设置分区。 */
export function AgentTokensSection() {
  const { t } = useT()
  const { data, refetch } = useQuery<AgentsData>(AGENTS_QUERY, {
    fetchPolicy: 'network-only',
  })
  const [name, setName] = useState('')
  const [modelId, setModelId] = useState('')
  const [description, setDescription] = useState('')
  const [scopes, setScopes] = useState<string[]>([...ALL_SCOPES])
  const [issuedToken, setIssuedToken] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const agents = data?.agents ?? []

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const nextName = name.trim()
    if (nextName.length === 0) {
      setError(t('Agent 名称不能为空'))
      return
    }
    if (scopes.length === 0) {
      setError(t('至少选择一个权限范围'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await apolloClient.mutate<CreateAgentTokenData>({
        mutation: CREATE_AGENT_TOKEN_MUTATION,
        variables: {
          input: {
            name: nextName,
            modelId: modelId.trim().length > 0 ? modelId.trim() : null,
            description: description.trim().length > 0 ? description.trim() : null,
            scopes,
          },
        },
      })
      const created = result.data?.createAgentToken
      if (!created) throw new Error(t('创建失败'))
      setIssuedToken(created.token)
      setCopied(false)
      setName('')
      setModelId('')
      setDescription('')
      setScopes([...ALL_SCOPES])
      await refetch()
    } catch (cause) {
      setError(errorText(cause, t('创建失败')))
    } finally {
      setBusy(false)
    }
  }

  async function handleRevoke(id: string): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await apolloClient.mutate({ mutation: REVOKE_AGENT_TOKEN_MUTATION, variables: { id } })
      await refetch()
    } catch (cause) {
      setError(errorText(cause, t('吊销失败')))
    } finally {
      setBusy(false)
    }
  }

  async function copyToken(): Promise<void> {
    if (issuedToken === null) return
    try {
      await navigator.clipboard.writeText(issuedToken)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setError(t('复制失败，请手动复制'))
    }
  }

  return (
    <SettingsSection
      title={t('Agent API Token')}
      hint={t('供外部 Agent 通过 Authorization: Bearer 头调用 GraphQL / Apollo MCP Server；明文 Token 仅创建时显示一次。')}
      scope="workspace"
    >
      <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-3">
        <form onSubmit={(event) => void handleCreate(event)} className="flex flex-col gap-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('Agent 名称')}
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t('例如：pi-worker')}
                className="h-7 text-[12px]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('模型标识（可选）')}
              <Input
                value={modelId}
                onChange={(event) => setModelId(event.target.value)}
                placeholder={t('例如：claude-sonnet-4.5')}
                className="h-7 text-[12px]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {t('说明（可选）')}
              <Input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t('用途或所属 Worker')}
                className="h-7 text-[12px]"
              />
            </label>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">{t('权限范围')}</span>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {ALL_SCOPES.map((scope) => (
                <label
                  key={scope}
                  className="flex cursor-pointer items-center gap-1 font-mono text-[10.5px] text-foreground/85"
                >
                  <input
                    type="checkbox"
                    checked={scopes.includes(scope)}
                    onChange={(event) =>
                      setScopes((current) =>
                        event.target.checked
                          ? [...current, scope]
                          : current.filter((item) => item !== scope),
                      )
                    }
                    className="size-3 accent-primary"
                  />
                  {scope}
                </label>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="submit" size="xs" disabled={busy} className="gap-1">
              <KeyRound className="size-3" />
              {t('生成 Agent Token')}
            </Button>
            {error !== null && <span className="text-[11px] text-destructive">{error}</span>}
          </div>
        </form>

        {issuedToken !== null && (
          <div className="flex flex-col gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-2">
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              {t('Token 仅显示一次，请立即保存到安全位置。')}
            </p>
            <div className="flex items-center gap-1.5">
              <code className="min-w-0 flex-1 overflow-x-auto rounded bg-background/70 px-1.5 py-1 font-mono text-[10.5px]">
                {issuedToken}
              </code>
              <Button variant="outline" size="xs" className="shrink-0 gap-1" onClick={() => void copyToken()}>
                <Copy className="size-3" />
                {copied ? t('已复制') : t('复制 Token')}
              </Button>
            </div>
          </div>
        )}

        {agents.length === 0 ? (
          <p className="text-[11.5px] text-muted-foreground/70">{t('还没有 Agent Token')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border/70">
            {agents.map((agent) => (
              <li key={agent.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[12px]">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{agent.name}</span>
                  {agent.modelId !== null && (
                    <span className="text-muted-foreground"> · {agent.modelId}</span>
                  )}
                  {agent.description.length > 0 && (
                    <span className="text-muted-foreground"> — {agent.description}</span>
                  )}
                  <span className="block font-mono text-[10px] text-muted-foreground/70">
                    {agent.scopes.join(' · ')}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  className="shrink-0 gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => void handleRevoke(agent.id)}
                >
                  <Trash2 className="size-3" />
                  {t('吊销')}
                </Button>
              </li>
            ))}
          </ul>
        )}

        <p className="text-[10.5px] leading-relaxed text-muted-foreground/70">
          {t('本地 Apollo MCP Server 配置见 mcp/apollo-mcp.yaml；设置环境变量 WORKING_PLANE_AGENT_TOKEN 后启动即可把操作暴露为 MCP 工具。')}
        </p>
      </div>
    </SettingsSection>
  )
}
