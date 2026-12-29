/**
 * Project Templates / Workflow Bundles 画廊（Asana 吸纳 P0-4）：
 * 浏览内置领域模板、预览 Project Config YAML、一键创建项目并应用配置。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Layers } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { fetchWorkspaceOrg } from '@/api/workspaceOrg'
import {
  createProjectFromTemplate,
  fetchProjectTemplate,
  fetchProjectTemplates,
  type ProjectTemplatePreview,
  type ProjectTemplateSummary,
} from '@/api/projectTemplates'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { workspaceActions } from '@/store/workspaceSlice'
import { selectAreas } from '@/store/workspaceSelectors'
import { cn } from '@/lib/utils'

/** 项目模板画廊页面（/templates）。 */
export function ProjectTemplatesPage() {
  const { tText } = useT()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const areas = useAppSelector(selectAreas)
  const [templates, setTemplates] = useState<ProjectTemplateSummary[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [preview, setPreview] = useState<ProjectTemplatePreview | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [areaId, setAreaId] = useState('')
  const [loading, setLoading] = useState(true)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const list = await fetchProjectTemplates()
      setTemplates(list)
      const first = list[0]?.id ?? null
      setSelectedId((current) => current ?? first)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('加载项目模板失败'))
    } finally {
      setLoading(false)
    }
  }, [tText])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (selectedId === null) return
    setPreviewLoading(true)
    void fetchProjectTemplate(selectedId)
      .then((next) => {
        setPreview(next)
        setName(next.template.name)
        setDescription('')
      })
      .catch((cause) => {
        setError(cause instanceof Error ? cause.message : tText('加载模板预览失败'))
      })
      .finally(() => setPreviewLoading(false))
  }, [selectedId, tText])

  const selected = useMemo(
    () => templates.find((template) => template.id === selectedId) ?? null,
    [templates, selectedId],
  )

  const create = async (): Promise<void> => {
    if (selectedId === null) return
    setBusy(true)
    setError(null)
    try {
      const result = await createProjectFromTemplate({
        templateId: selectedId,
        name: name.trim().length > 0 ? name.trim() : null,
        description: description.trim().length > 0 ? description.trim() : null,
        areaId: areaId.length > 0 ? areaId : null,
      })
      const org = await fetchWorkspaceOrg()
      dispatch(workspaceActions.orgLoaded(org))
      void navigate({ to: '/projects/$projectId', params: { projectId: result.project.id } })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText('从模板创建项目失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-7 pt-10">
        <header className="flex items-center gap-2 pb-2">
          <Layers className="size-5 shrink-0 text-primary" strokeWidth={2.2} />
          <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em]">
            {tText('项目模板库')}
          </h1>
        </header>
        <p className="pb-4 text-[12.5px] text-muted-foreground">
          {tText('选择领域模板，一键创建项目并应用工作流、视图、Skills 与 starter tasks。')}
        </p>

        {error !== null && (
          <div className="mb-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <p className="px-1 py-6 text-[13px] text-muted-foreground">{tText('正在加载模板…')}</p>
        ) : (
          <div className="grid min-h-0 flex-1 gap-4 overflow-hidden lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
            <div className="flex flex-col gap-2 overflow-y-auto pb-6">
              {templates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => setSelectedId(template.id)}
                  className={cn(
                    'rounded-xl border p-3 text-left transition-colors',
                    selectedId === template.id
                      ? 'border-primary/40 bg-primary/5'
                      : 'border-border/70 bg-card/70 hover:bg-accent/50',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-lg">{template.icon}</span>
                    <span className="text-[13px] font-semibold">{tText(template.name)}</span>
                    <span className="ml-auto rounded-md border border-border/70 px-1.5 py-px text-[10px] text-muted-foreground">
                      {template.category}
                    </span>
                  </div>
                  <p className="mt-1 text-[11.5px] leading-5 text-muted-foreground">
                    {tText(template.description)}
                  </p>
                  <p className="mt-1 text-[10.5px] text-muted-foreground/75">
                    {template.starterTaskCount} tasks · {template.savedViewCount} views ·{' '}
                    {template.skillCount} skills
                    {template.workflowSummary.length > 0 ? ` · ${template.workflowSummary}` : ''}
                  </p>
                </button>
              ))}
            </div>

            <div className="flex min-h-0 flex-col overflow-y-auto rounded-xl border border-border/70 bg-card/60 p-4 pb-6">
              {selected !== null ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-xl">{selected.icon}</span>
                    <div>
                      <h2 className="text-[15px] font-semibold">{tText(selected.name)}</h2>
                      <p className="text-[11px] text-muted-foreground">
                        {selected.category} · {tText('估算系统')} {selected.estimateSystem}
                      </p>
                    </div>
                  </div>
                  <ul className="mt-3 flex flex-col gap-1 text-[11.5px] text-muted-foreground">
                    {selected.highlights.map((item) => (
                      <li key={item}>· {tText(item)}</li>
                    ))}
                  </ul>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
                      {tText('项目名称')}
                      <input
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        maxLength={64}
                        className="h-8 rounded-lg border border-border/70 bg-card px-2 text-[12px] text-foreground"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
                      {tText('所属 Area（可选）')}
                      <select
                        value={areaId}
                        onChange={(event) => setAreaId(event.target.value)}
                        className="h-8 rounded-lg border border-border/70 bg-card px-2 text-[12px] text-foreground"
                      >
                        <option value="">{tText('未分组')}</option>
                        {areas.map((area) => (
                          <option key={area.id} value={area.id}>
                            {area.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="mt-2 flex flex-col gap-1 text-[11.5px] text-muted-foreground">
                    {tText('项目说明（可选）')}
                    <input
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                      maxLength={200}
                      placeholder={selected.description}
                      className="h-8 rounded-lg border border-border/70 bg-card px-2 text-[12px] text-foreground"
                    />
                  </label>

                  <div className="mt-3 flex items-center gap-2">
                    <Button size="sm" disabled={busy} onClick={() => void create()}>
                      {busy ? tText('正在创建…') : tText('使用此模板创建项目')}
                    </Button>
                    <span className="text-[10.5px] text-muted-foreground/75">
                      {tText('仅工作区所有者 / 管理员可创建')}
                    </span>
                  </div>

                  <h3 className="mt-5 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                    {tText('配置预览（workingplane.yaml）')}
                  </h3>
                  {previewLoading ? (
                    <p className="mt-2 text-[11.5px] text-muted-foreground">{tText('加载预览…')}</p>
                  ) : (
                    <pre className="mt-2 max-h-72 overflow-auto rounded-lg border border-border/70 bg-background/70 p-2.5 font-mono text-[10.5px] leading-4 whitespace-pre-wrap">
                      {preview?.yaml ?? ''}
                    </pre>
                  )}
                </>
              ) : (
                <p className="my-auto text-center text-[12px] text-muted-foreground">
                  {tText('请选择一个模板')}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
