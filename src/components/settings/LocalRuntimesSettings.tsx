/**
 * 本地 Runtime 设置分区：
 * - daemon Token 管理（创建/明文仅显示一次/吊销）；
 * - 本地 Runtime 列表（在线状态 / 可用 CLI / 活动运行数）；
 * - 项目仓库绑定（repoUrl / 默认分支 / 可选本地 base repo 路径）。
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@apollo/client/react'
import { Copy, Server, Trash2 } from 'lucide-react'
import {
  clearProjectRepository,
  createLocalDaemonToken,
  fetchLocalDaemonTokens,
  fetchLocalRuntimes,
  fetchProjectRepositories,
  revokeLocalDaemonToken,
  setProjectRepository,
} from '@/api/localRuntimes'
import { WORKSPACE_ORG_QUERY } from '@/apollo/workspaceOrgGraphql'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import type {
  LocalDaemonTokenView,
  LocalRuntimeView,
  ProjectRepositoryBinding,
} from '@/domain/localRuntime'
import { SettingsSection } from './SettingsShared'

interface OrgData {
  workspaceOrg: {
    workspaceId: string
    projects: Array<{ id: string; name: string }>
  }
}

function errorText(cause: unknown, fallback: string): string {
  const errors = (cause as { graphQLErrors?: Array<{ message?: string }> }).graphQLErrors
  if (Array.isArray(errors) && typeof errors[0]?.message === 'string') return errors[0].message
  return cause instanceof Error ? cause.message : fallback
}

function formatTime(value: string | null): string {
  if (value === null) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function daemonServerUrl(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:4000'
  if (window.location.port === '5173') {
    return `${window.location.protocol}//${window.location.hostname}:4000`
  }
  return window.location.origin
}

function ProjectRepoRow({
  project,
  binding,
  onChanged,
}: {
  project: { id: string; name: string }
  binding: ProjectRepositoryBinding | null
  onChanged: () => Promise<void> | void
}) {
  const { tText } = useT()
  const [repoUrl, setRepoUrl] = useState(binding?.repoUrl ?? '')
  const [branch, setBranch] = useState(binding?.defaultBranch ?? 'main')
  const [localPath, setLocalPath] = useState(binding?.localPath ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  async function save(): Promise<void> {
    if (busy) return
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      await setProjectRepository({
        projectId: project.id,
        repoUrl: repoUrl.trim(),
        defaultBranch: branch.trim() || null,
        localPath: localPath.trim().length > 0 ? localPath.trim() : null,
      })
      setSaved(tText('已保存仓库绑定'))
      await onChanged()
    } catch (cause) {
      setError(errorText(cause, tText('保存失败')))
    } finally {
      setBusy(false)
    }
  }

  async function clear(): Promise<void> {
    if (busy) return
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      await clearProjectRepository(project.id)
      setRepoUrl('')
      setBranch('main')
      setLocalPath('')
      setSaved(tText('已清除仓库绑定'))
      await onChanged()
    } catch (cause) {
      setError(errorText(cause, tText('清除失败')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-lg border border-border/70 bg-background/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium">{project.name}</span>
        <span className="text-[10px] text-muted-foreground">
          {binding
            ? tText('已绑定 {{branch}}', { branch: binding.defaultBranch })
            : tText('未绑定')}
        </span>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-[1.4fr_0.7fr_1fr]">
        <input
          className="h-8 rounded-md border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
          value={repoUrl}
          onChange={(event) => setRepoUrl(event.target.value)}
          placeholder="https://github.com/owner/repo.git"
          aria-label={tText('仓库地址')}
        />
        <input
          className="h-8 rounded-md border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
          value={branch}
          onChange={(event) => setBranch(event.target.value)}
          placeholder="main"
          aria-label={tText('默认分支')}
        />
        <input
          className="h-8 rounded-md border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
          value={localPath}
          onChange={(event) => setLocalPath(event.target.value)}
          placeholder={tText('本机仓库路径（可选）')}
          aria-label={tText('本机仓库路径')}
        />
      </div>
      <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted-foreground">
        {tText(
          '本机仓库路径为空时 daemon 会 clone 到 ~/.workingplane-daemon/repos；提供本地仓库路径时仅作为 base repo，不会修改其工作树，任务运行在独立 git worktree 中。',
        )}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="xs" className="h-7 text-[11px]" disabled={busy} onClick={() => void save()}>
          {busy ? tText('保存中…') : tText('保存绑定')}
        </Button>
        {binding !== null && (
          <Button
            variant="ghost"
            size="xs"
            className="h-7 text-[11px]"
            disabled={busy}
            onClick={() => void clear()}
          >
            {tText('清除')}
          </Button>
        )}
        {saved !== null && (
          <span className="text-[10.5px] text-emerald-600 dark:text-emerald-400">{saved}</span>
        )}
        {error !== null && <span className="text-[10.5px] text-destructive">{error}</span>}
      </div>
    </div>
  )
}

function RuntimeList({ runtimes }: { runtimes: LocalRuntimeView[] }) {
  const { tText } = useT()
  if (runtimes.length === 0) {
    return (
      <p className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
        <Server className="mt-0.5 size-3.5 shrink-0" />
        {tText('尚未注册本地 Runtime。创建 daemon Token 并运行 daemon 后会自动出现。')}
      </p>
    )
  }
  return (
    <ul className="space-y-2">
      {runtimes.map((runtime) => (
        <li key={runtime.id} className="rounded-lg border border-border/70 bg-background/40 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={
                  runtime.online
                    ? 'size-2 rounded-full bg-emerald-500'
                    : 'size-2 rounded-full bg-muted-foreground/50'
                }
              />
              <span className="text-[12px] font-medium">{runtime.name}</span>
              <span className="text-[10px] text-muted-foreground">
                {runtime.os} / {runtime.arch}
              </span>
            </div>
            <span className="text-[10.5px] text-muted-foreground">
              {runtime.online ? tText('在线') : tText('离线')} ·{' '}
              {tText('最近心跳：{{time}}', { time: formatTime(runtime.lastHeartbeatAt) })}
              {runtime.activeRunCount > 0 ? ` · 运行中 ${runtime.activeRunCount}` : ''}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {runtime.tools.map((tool) => (
              <span
                key={tool.tool}
                className={
                  tool.available
                    ? 'rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-px text-[10px] text-emerald-700 dark:text-emerald-400'
                    : 'rounded-md border border-border/70 px-1.5 py-px text-[10px] text-muted-foreground'
                }
              >
                {tool.tool}
                {tool.version ? ` ${tool.version}` : ''}
                {tool.available ? '' : tText('（未安装）')}
              </span>
            ))}
          </div>
        </li>
      ))}
    </ul>
  )
}

export function LocalRuntimesSettings() {
  const { tText } = useT()
  const [runtimes, setRuntimes] = useState<LocalRuntimeView[]>([])
  const [tokens, setTokens] = useState<LocalDaemonTokenView[]>([])
  const [repos, setRepos] = useState<ProjectRepositoryBinding[]>([])
  const { data: orgData } = useQuery<OrgData>(WORKSPACE_ORG_QUERY, {
    fetchPolicy: 'cache-first',
  })
  const [tokenName, setTokenName] = useState('')
  const [issuedToken, setIssuedToken] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const projects = orgData?.workspaceOrg.projects ?? []

  const refresh = useCallback(async (): Promise<void> => {
    const [nextRuntimes, nextTokens, nextRepos] = await Promise.all([
      fetchLocalRuntimes().catch(() => [] as LocalRuntimeView[]),
      fetchLocalDaemonTokens().catch(() => [] as LocalDaemonTokenView[]),
      fetchProjectRepositories().catch(() => [] as ProjectRepositoryBinding[]),
    ])
    setRuntimes(nextRuntimes)
    setTokens(nextTokens)
    setRepos(nextRepos)
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      void refresh()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [refresh])

  async function handleCreateToken(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy) return
    const name = tokenName.trim()
    if (name.length === 0) {
      setError(tText('请填写 daemon 名称'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await createLocalDaemonToken(name)
      setIssuedToken(created.token)
      setCopied(false)
      setTokenName('')
      await refresh()
    } catch (cause) {
      setError(errorText(cause, tText('创建失败')))
    } finally {
      setBusy(false)
    }
  }

  async function handleRevoke(id: string): Promise<void> {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await revokeLocalDaemonToken(id)
      await refresh()
    } catch (cause) {
      setError(errorText(cause, tText('吊销失败')))
    } finally {
      setBusy(false)
    }
  }

  async function copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // ignore
    }
  }

  const serverUrl = daemonServerUrl()
  const loginCommand =
    issuedToken !== null
      ? `pnpm daemon:dev -- login --server ${serverUrl} --token ${issuedToken}`
      : ''
  const startCommand = 'pnpm daemon:dev -- start'
  const repoByProject = new Map(repos.map((item) => [item.projectId, item]))

  return (
    <div className="space-y-6">
      <SettingsSection
        title={tText('本地 Daemon Token')}
        hint={tText(
          'daemon 使用 wp_daemon_... Token 连接服务端并领取本地 CLI 运行；明文仅创建时显示一次，请妥善保存。',
        )}
        scope="workspace"
      >
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => void handleCreateToken(event)}
        >
          <input
            className="h-8 w-56 rounded-md border border-border/70 bg-card px-2 text-[11.5px] outline-none focus-visible:border-ring"
            value={tokenName}
            onChange={(event) => setTokenName(event.target.value)}
            placeholder={tText('daemon 名称（如 my-macbook）')}
            aria-label={tText('daemon 名称')}
          />
          <Button type="submit" size="xs" className="h-7 text-[11px]" disabled={busy}>
            {busy ? tText('创建中…') : tText('创建 daemon Token')}
          </Button>
          {error !== null && <span className="text-[10.5px] text-destructive">{error}</span>}
        </form>
        {issuedToken !== null && (
          <div className="mt-2 space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
            <div className="flex items-center justify-between gap-2">
              <code className="min-w-0 flex-1 break-all text-[11px]">{issuedToken}</code>
              <Button
                variant="outline"
                size="xs"
                className="h-7 shrink-0 gap-1 text-[11px]"
                onClick={() => void copyText(issuedToken)}
              >
                <Copy className="size-3" />
                {copied ? tText('已复制') : tText('复制')}
              </Button>
            </div>
            <div className="rounded-md bg-card/70 p-2 text-[10.5px] leading-relaxed text-muted-foreground">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="font-medium text-foreground/80">
                  {tText('在仓库根目录启动 daemon：')}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-6 gap-1 px-1.5 text-[10.5px]"
                  onClick={() => void copyText(`${loginCommand}\n${startCommand}`)}
                >
                  <Copy className="size-3" />
                  {tText('复制命令')}
                </Button>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all">{loginCommand}</pre>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all">{startCommand}</pre>
            </div>
          </div>
        )}
        {tokens.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {tokens.map((token) => (
              <li
                key={token.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-background/40 px-2.5 py-1.5 text-[11px]"
              >
                <div className="min-w-0">
                  <span className="font-medium">{token.name}</span>
                  <span className="ml-1.5 text-muted-foreground">{token.tokenPrefix}…</span>
                  <span className="ml-1.5 text-[10px] text-muted-foreground">
                    {token.revokedAt !== null
                      ? tText('已吊销')
                      : tText('最近使用：{{time}}', { time: formatTime(token.lastUsedAt) })}
                  </span>
                </div>
                {token.revokedAt === null && (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="h-6 gap-1 px-1.5 text-[10.5px] text-destructive"
                    disabled={busy}
                    onClick={() => void handleRevoke(token.id)}
                  >
                    <Trash2 className="size-3" />
                    {tText('吊销')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>

      <SettingsSection
        title={tText('本地 Runtime 状态')}
        hint={tText('daemon 每 10 秒心跳；在线时可在任务详情发起 pi / opencode 运行。')}
        scope="workspace"
        action={
          <Button
            variant="ghost"
            size="xs"
            className="h-6 text-[10.5px]"
            onClick={() => void refresh()}
          >
            {tText('刷新')}
          </Button>
        }
      >
        <RuntimeList runtimes={runtimes} />
      </SettingsSection>

      <SettingsSection
        title={tText('项目仓库绑定')}
        hint={tText(
          '每个项目绑定一个 Git 仓库与默认分支；daemon 在独立 git worktree 中执行本地 CLI 任务。',
        )}
        scope="workspace"
      >
        {projects.length === 0 ? (
          <p className="text-[11.5px] text-muted-foreground">{tText('当前工作区没有项目')}</p>
        ) : (
          <div className="space-y-2">
            {projects.map((project) => (
              <ProjectRepoRow
                key={`${project.id}:${repoByProject.get(project.id)?.updatedAt ?? 'none'}`}
                project={project}
                binding={repoByProject.get(project.id) ?? null}
                onChanged={refresh}
              />
            ))}
          </div>
        )}
      </SettingsSection>
    </div>
  )
}
