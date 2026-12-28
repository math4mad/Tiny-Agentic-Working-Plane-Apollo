/**
 * 设置分区：Agent guidance（工作区 / 项目级 Markdown 指引，项目覆盖工作区；版本历史可查）。
 */
import { useCallback, useEffect, useState } from 'react'
import { fetchAgentGuidance, updateAgentGuidance, type AgentGuidanceData } from '@/api/linearP1'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { useAppSelector } from '@/store/hooks'
import { selectProjects } from '@/store/workspaceSelectors'
import { SettingsSection } from './SettingsShared'

export function AgentGuidanceSection() {
  const { t } = useT()
  const projects = useAppSelector(selectProjects)
  const [scope, setScope] = useState<'workspace' | 'project'>('workspace')
  const [projectId, setProjectId] = useState<string>('')
  const [data, setData] = useState<AgentGuidanceData | null>(null)
  const [body, setBody] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (projectId === '' && projects.length > 0) setProjectId(projects[0].id)
  }, [projectId, projects])

  const load = useCallback(async () => {
    try {
      const next = await fetchAgentGuidance(scope === 'project' ? projectId || null : null)
      setData(next)
      setBody((scope === 'project' ? next.project?.body : next.workspace?.body) ?? '')
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('加载失败'))
    }
  }, [projectId, scope, t])

  useEffect(() => {
    if (scope === 'project' && projectId.length === 0) return
    void load()
  }, [load, projectId, scope])

  const current = scope === 'project' ? data?.project ?? null : data?.workspace ?? null

  const save = async (): Promise<void> => {
    setBusy(true)
    setStatus(null)
    try {
      await updateAgentGuidance({
        scope,
        projectId: scope === 'project' ? projectId : null,
        body,
        expectedVersion: current?.version,
      })
      setStatus(t('已保存'))
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('保存失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsSection
      title={t('Agent guidance')}
      hint={t('工作区 / 项目级 Markdown 指引；项目指引覆盖工作区。运行时按「基础角色 → Expert Job → guidance → 长期记忆」注入并记录版本。')}
      scope="workspace"
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          {t('作用域')}
          <select
            value={scope}
            onChange={(event) => setScope(event.target.value as 'workspace' | 'project')}
            className="h-8 rounded-md border border-border bg-background px-2 text-[12px]"
          >
            <option value="workspace">{t('工作区')}</option>
            <option value="project">{t('项目（覆盖工作区）')}</option>
          </select>
        </label>
        {scope === 'project' && (
          <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {t('项目')}
            <select
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-[12px]"
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button size="xs" disabled={busy} onClick={() => void save()}>
          {t('保存 guidance')}
        </Button>
        {current && (
          <span className="text-[11px] text-muted-foreground">
            v{current.version} · {current.updatedBy || '—'} · {new Date(current.updatedAt).toLocaleString()}
          </span>
        )}
      </div>

      {error && <p className="text-[11.5px] text-destructive">{error}</p>}
      {status && <p className="text-[11.5px] text-emerald-600">{status}</p>}

      <textarea
        value={body}
        onChange={(event) => setBody(event.target.value)}
        rows={8}
        placeholder={t('例如：回答与评审使用中文；修改代码前先列出计划；禁止修改部署脚本。')}
        className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-[12px] leading-relaxed"
      />

      {data && (
        <div className="rounded-xl border border-border/70 bg-muted/20 p-3 text-[11.5px]">
          <p className="font-medium">
            {t('当前生效')}：{data.effective.source === 'project' ? t('项目指引') : data.effective.source === 'workspace' ? t('工作区指引') : t('无')}
            {data.effective.version !== null && ` · v${data.effective.version}`}
          </p>
          <p className="mt-1 text-muted-foreground">
            {data.effective.body.trim().length > 0 ? data.effective.body : t('（未配置 guidance）')}
          </p>
        </div>
      )}

      {current && current.history.length > 0 && (
        <details className="rounded-xl border border-border/70 bg-muted/20 px-3 py-2 text-[11.5px]">
          <summary className="cursor-pointer select-none font-medium">
            {t('版本历史（{{count}}）', { count: current.history.length })}
          </summary>
          <ul className="mt-2 space-y-1">
            {[...current.history].reverse().map((entry) => (
              <li key={entry.version} className="flex flex-wrap gap-x-2 text-muted-foreground">
                <span className="font-mono">v{entry.version}</span>
                <span>{new Date(entry.updatedAt).toLocaleString()}</span>
                <span>{entry.updatedBy || '—'}</span>
                <span className="truncate">{entry.body.slice(0, 80)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </SettingsSection>
  )
}
