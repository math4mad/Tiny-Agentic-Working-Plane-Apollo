/**
 * 工作区设置：工作区列表与切换、上下文地图、研究报告。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { BodyDialog } from '@/components/activity/BodyDialog'
import { Badge } from '@/components/ui/badge'
import { fetchAttachmentText, fetchAttachments } from '@/api/attachments'
import {
  fetchContextMap,
  fetchResearchBody,
  fetchResearchReports,
  fetchWorkspaceInfo,
} from '@/api/workspace'
import { fetchWorkspaceOrg } from '@/api/workspaceOrg'
import type { Attachment } from '@/shared/attachmentApi'
import type { ContextKind, ContextMap, ResearchReport, WorkspaceInfo } from '@/shared/workspaceApi'
import type { Project } from '@/domain/workspace'
import { researchUri as buildResearchUri } from '@/domain/research'
import { useT } from '@/i18n'
import { SettingsSection } from './SettingsShared'
import { TrashSettingsSection } from './TrashSettingsSection'
import { WorkspaceAgentAdminGate } from './WorkspaceAgentAdminSection'
import { WorkspacesSection } from './WorkspacesSection'
import { CopyUri, ResearchDialog } from './WorkspaceParts'

/** 上下文类型的中文标签。 */
const KIND_LABEL: Record<ContextKind, string> = {
  'task-note': '任务备注',
  memo: '备忘录',
  review: '评论',
  research: '研究报告',
}

/** 上下文筛选项。 */
const KIND_FILTERS: ReadonlyArray<ContextKind | 'all'> = [
  'all',
  'task-note',
  'memo',
  'review',
  'research',
]

/** 研究报告列表项：Research 附件（方案 A）或旧 `.agentworkingplane/Research` 报告。 */
interface ResearchListItem {
  key: string
  source: 'attachment' | 'legacy'
  id: string
  name: string
  title: string
  summary: string
  createdAt: string
  url: string | null
}

/** 工作区分区。 */
export function WorkspaceSettings() {
  const { t, tText } = useT()
  const [info, setInfo] = useState<WorkspaceInfo | null>(null)
  const [context, setContext] = useState<ContextMap | null>(null)
  const [reports, setReports] = useState<ResearchReport[]>([])
  const [researchAttachments, setResearchAttachments] = useState<Attachment[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [researchOpen, setResearchOpen] = useState(false)
  const [reading, setReading] = useState<ResearchListItem | null>(null)
  const [filter, setFilter] = useState<ContextKind | 'all'>('all')

  /** 拉取工作区信息、上下文地图、项目列表与研究报告（附件 + 旧文件）。 */
  const reload = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const [nextInfo, nextContext, nextReports, nextAttachments, nextProjects] = await Promise.all([
        fetchWorkspaceInfo(),
        fetchContextMap(),
        fetchResearchReports(),
        fetchAttachments(undefined, 'research'),
        fetchWorkspaceOrg()
          .then((org) => org.projects)
          .catch(() => [] as Project[]),
      ])
      setInfo(nextInfo)
      setContext(nextContext)
      setReports(nextReports)
      setResearchAttachments(nextAttachments)
      setProjects(nextProjects)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('读取工作区失败'))
    } finally {
      setLoading(false)
    }
  }, [t])

  const researchItems = useMemo<ResearchListItem[]>(() => {
    const uploadedTitles = new Set(
      researchAttachments.map((item) => (item.title || item.filename).trim().toLowerCase()),
    )
    const attachmentItems: ResearchListItem[] = researchAttachments.map((item) => ({
      key: `attachment:${item.id}`,
      source: 'attachment',
      id: item.id,
      name: item.filename,
      title: item.title || item.filename,
      summary: item.summary,
      createdAt: item.createdAt,
      url: item.url,
    }))
    const legacyItems: ResearchListItem[] = reports
      .filter((report) => !uploadedTitles.has(report.title.trim().toLowerCase()))
      .map((report) => ({
        key: `legacy:${report.id}`,
        source: 'legacy',
        id: report.id,
        name: report.file.replace(/^Research\//, ''),
        title: report.title,
        summary: report.summary,
        createdAt: report.createdAt,
        url: null,
      }))
    return [...attachmentItems, ...legacyItems].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    )
  }, [reports, researchAttachments])

  useEffect(() => {
    void reload()
  }, [reload])

  const entries = useMemo(() => {
    if (context === null) return []
    return filter === 'all'
      ? context.entries
      : context.entries.filter((entry) => entry.kind === filter)
  }, [context, filter])

  // 统一使用稳定 Research URI（不再使用 `Research/<文件名>` 这类易失效文件路径）。
  const researchItemUri = (report: ResearchListItem): string =>
    buildResearchUri(info?.workspaceId ?? '', report.id)

  return (
    <div className="space-y-6">
      <WorkspacesSection />
      <WorkspaceAgentAdminGate />
      {loading && <p className="text-[12px] text-muted-foreground">{t('正在读取工作区…')}</p>}

      {!loading && info === null && (
        <div className="rounded-xl border border-dashed border-border px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground">
          {error ?? t('读取工作区失败')}
        </div>
      )}

      <TrashSettingsSection />

      {info !== null && (
        <SettingsSection
          title={t('当前工作区')}
          hint={t('工作区由应用内创建与管理，数据自动保存在服务端。')}
          scope="workspace"
        >
          <div className="flex flex-col gap-1 rounded-xl border border-border/80 bg-card p-3">
            <p className="text-[12.5px] font-medium">{info.name}</p>
            <p className="text-[10.5px] text-muted-foreground/70">
              workspaceId：<span className="font-mono">{info.workspaceId}</span>
            </p>
          </div>
        </SettingsSection>
      )}

      {context !== null && (
        <SettingsSection
          title={t('上下文地图')}
          hint={t('供 Agent 与人类检索的可披露上下文，摘要优先。')}
          scope="workspace"
          action={
            <span className="text-[10.5px] text-muted-foreground tabular-nums">
              {t('{{n}} 条', { n: context.entries.length })}
            </span>
          }
        >
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1">
              {KIND_FILTERS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setFilter(kind)}
                  className={
                    filter === kind
                      ? 'rounded-full bg-secondary px-2 py-0.5 text-[10.5px] font-medium text-secondary-foreground'
                      : 'rounded-full border border-border/70 px-2 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent'
                  }
                >
                  {kind === 'all' ? t('全部') : tText(KIND_LABEL[kind])}
                </button>
              ))}
            </div>

            {entries.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-3 py-2.5 text-[11px] text-muted-foreground/80">
                {t('还没有可披露的上下文；添加任务备注、备忘录或研究报告后会出现在这里。')}
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-border/60 rounded-xl border border-border/70 bg-card">
                {entries.map((entry) => (
                  <li key={entry.id} className="group flex items-start gap-2 px-2.5 py-2">
                    <Badge
                      variant="outline"
                      className="mt-0.5 h-4 shrink-0 rounded border-border/70 px-1 text-[9.5px] font-normal text-muted-foreground"
                    >
                      {tText(KIND_LABEL[entry.kind])}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11.5px]">{entry.title}</p>
                      <p className="truncate text-[10.5px] text-muted-foreground">
                        {entry.summary}
                      </p>
                    </div>
                    <span className="mt-0.5 shrink-0 font-mono text-[9.5px] text-muted-foreground/60">
                      {entry.path ?? '—'}
                    </span>
                    <CopyUri uri={entry.uri} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SettingsSection>
      )}

      {info !== null && (
        <SettingsSection
          title={t('研究报告')}
          hint={t('Research 文件夹用于沉淀调研结论，可在此新建或阅读。')}
          scope="workspace"
          action={
            <button
              type="button"
              onClick={() => setResearchOpen(true)}
              className="flex items-center gap-0.5 rounded-full border border-dashed border-border px-2 py-0.5 text-[10.5px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
            >
              <Plus className="size-2.5" />
              {t('新建报告')}
            </button>
          }
        >
          {researchItems.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3 py-2.5 text-[11px] text-muted-foreground/80">
              {t('还没有报告；点击「新建报告」开始记录调研结论。')}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border/60 rounded-xl border border-border/70 bg-card">
              {researchItems.map((report) => (
                <li key={report.key} className="flex items-center gap-2 px-2.5 py-1.5">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => setReading(report)}
                  >
                    <p className="truncate text-[11.5px] font-medium">{report.title}</p>
                    <p className="truncate text-[10.5px] text-muted-foreground">
                      {report.summary}
                    </p>
                  </button>
                  <CopyUri uri={researchItemUri(report)} />
                </li>
              ))}
            </ul>
          )}
        </SettingsSection>
      )}

      {researchOpen && (
        <ResearchDialog
          projects={projects}
          onClose={() => setResearchOpen(false)}
          onCreated={() => void reload()}
        />
      )}

      {reading !== null && (
        <BodyDialog
          title={reading.title}
          uri={researchItemUri(reading)}
          load={() =>
            reading.source === 'attachment' && reading.url !== null
              ? fetchAttachmentText(reading.url)
              : fetchResearchBody(reading.id)
          }
          onClose={() => setReading(null)}
        />
      )}
    </div>
  )
}
