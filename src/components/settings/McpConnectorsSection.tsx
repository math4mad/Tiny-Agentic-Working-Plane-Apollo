/**
 * 设置分区：外部 MCP connectors（管理员可控 allowlist，只读优先、审批策略、工具白名单与审计）。
 */
import { useCallback, useEffect, useState } from 'react'
import {
  createMcpConnector,
  deleteMcpConnector,
  fetchMcpConnectors,
  probeMcpConnector,
  updateMcpConnector,
  type McpConnector,
  type McpConnectorProbe,
} from '@/api/linearP1'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/i18n'
import { SettingsSection } from './SettingsShared'

export function McpConnectorsSection() {
  const { t } = useT()
  const [connectors, setConnectors] = useState<McpConnector[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [probe, setProbe] = useState<{ id: string; result: McpConnectorProbe } | null>(null)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [description, setDescription] = useState('')
  const [allowedTools, setAllowedTools] = useState('')
  const [allowedRoles, setAllowedRoles] = useState('')
  const [readOnly, setReadOnly] = useState(true)
  const [approvalPolicy, setApprovalPolicy] = useState('inherit')
  const [enabled, setEnabled] = useState(true)

  const load = useCallback(async () => {
    try {
      setConnectors(await fetchMcpConnectors())
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('加载失败'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  const create = async (): Promise<void> => {
    setBusy(true)
    try {
      await createMcpConnector({
        name: name.trim(),
        url: url.trim(),
        description: description.trim() || undefined,
        allowedTools: allowedTools.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean),
        allowedRoles: allowedRoles.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean),
        readOnly,
        approvalPolicy,
        enabled,
      })
      setName('')
      setUrl('')
      setDescription('')
      setAllowedTools('')
      setAllowedRoles('')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('创建失败'))
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (connector: McpConnector): Promise<void> => {
    setBusy(true)
    try {
      await updateMcpConnector({
        id: connector.id,
        enabled: !connector.enabled,
        expectedVersion: connector.version,
      })
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('更新失败'))
    } finally {
      setBusy(false)
    }
  }

  const runProbe = async (connector: McpConnector): Promise<void> => {
    setBusy(true)
    try {
      const result = await probeMcpConnector(connector.id)
      setProbe({ id: connector.id, result })
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('探测失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsSection
      title={t('MCP connectors')}
      hint={t('管理员配置服务端 Agent 可用的外部 HTTP MCP Server 白名单：只读优先、工具白名单、角色范围与审批策略；每次工具调用写入审计。')}
      scope="workspace"
    >
      {error && <p className="text-[11.5px] text-destructive">{error}</p>}

      <div className="rounded-xl border border-border/70 bg-card p-3">
        <h4 className="mb-2 text-[12px] font-semibold">{t('添加 connector')}</h4>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('名称')}
            <Input value={name} onChange={(e) => setName(e.target.value)} className="h-8 text-[12px]" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('MCP Server URL（https；本地允许 127.0.0.1）')}
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" className="h-8 text-[12px]" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('工具白名单（逗号 / 空格分隔）')}
            <Input value={allowedTools} onChange={(e) => setAllowedTools(e.target.value)} placeholder="list_docs, search_issues" className="h-8 text-[12px]" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('可用角色（留空=全部）')}
            <Input value={allowedRoles} onChange={(e) => setAllowedRoles(e.target.value)} placeholder="plan, research" className="h-8 text-[12px]" />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('说明')}
            <Input value={description} onChange={(e) => setDescription(e.target.value)} className="h-8 text-[12px]" />
          </label>
          <div className="flex flex-wrap items-center gap-3 pt-4 text-[11.5px]">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
              {t('只读')}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              {t('启用')}
            </label>
            <label className="flex items-center gap-1.5">
              {t('审批')}
              <select
                value={approvalPolicy}
                onChange={(e) => setApprovalPolicy(e.target.value)}
                className="h-7 rounded-md border border-border bg-background px-1.5 text-[11.5px]"
              >
                <option value="inherit">inherit</option>
                <option value="deny_high_risk">deny_high_risk</option>
              </select>
            </label>
          </div>
        </div>
        <Button size="xs" className="mt-2" disabled={busy || name.trim() === '' || url.trim() === ''} onClick={() => void create()}>
          {t('创建 connector')}
        </Button>
      </div>

      {connectors.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{t('尚未配置外部 MCP connector。')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {connectors.map((connector) => (
            <li key={connector.id} className="rounded-xl border border-border/70 bg-card p-3 text-[12px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{connector.name}</span>
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {connector.enabled ? 'enabled' : 'disabled'} · {connector.readOnly ? 'readOnly' : 'writable'} · {connector.approvalPolicy}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">{connector.url}</span>
                <div className="ml-auto flex gap-1.5">
                  <Button size="xs" variant="outline" disabled={busy} onClick={() => void toggle(connector)}>
                    {connector.enabled ? t('停用') : t('启用')}
                  </Button>
                  <Button size="xs" variant="outline" disabled={busy} onClick={() => void runProbe(connector)}>
                    {t('探测工具')}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    className="text-destructive"
                    disabled={busy}
                    onClick={() => void deleteMcpConnector(connector.id).then(load).catch((cause) => setError(String(cause)))}
                  >
                    {t('删除')}
                  </Button>
                </div>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                tools: {connector.allowedTools.join(', ') || '—'} · roles: {connector.allowedRoles.join(', ') || 'all'}
              </p>
              {probe?.id === connector.id && (
                <div className="mt-2 rounded-lg border border-border/60 bg-muted/20 p-2 text-[11px]">
                  <p>
                    {t('允许')}: {probe.result.allowed.join(', ') || '—'}
                  </p>
                  {probe.result.denied.length > 0 && (
                    <p className="mt-0.5 text-muted-foreground">
                      {t('拒绝')}: {probe.result.denied.map((item) => `${item.name}(${item.reason})`).join(', ')}
                    </p>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  )
}
