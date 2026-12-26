/**
 * Research 页签：读取当前项目的 research 附件（方案 A，上传 .md 研究报告）并兼容
 * `.agentworkingplane/Research` 旧报告；支持上传、搜索、排序、正文弹窗与删除上传文档。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Search, Trash2, Upload } from 'lucide-react'
import { BodyDialog } from '@/components/activity/BodyDialog'
import { EntityLinksPanel } from '@/components/links/EntityLinksPanel'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import {
  fetchAttachmentText,
  fetchAttachments,
  removeAttachment,
  uploadAttachment,
} from '@/api/attachments'
import { fetchResearchBody, fetchResearchReports } from '@/api/workspace'
import { researchUri } from '@/domain/research'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'
import type { Attachment } from '@/shared/attachmentApi'
import type { ResearchReport } from '@/shared/workspaceApi'
import { useAppSelector } from '@/store/hooks'
import { selectWorkspaceId } from '@/store/workspaceSelectors'
import { Hint, PanelShell, PanelToolbar, SortToggle, stamp } from './ProjectPanels'
import { ResearchLinkMenu } from './ResearchLinkMenu'

/** 列表项：上传的 research 附件或旧 Research 报告。 */
interface ResearchItem {
  key: string
  source: 'attachment' | 'legacy'
  /** 附件 id 或旧报告 id。 */
  id: string
  name: string
  title: string
  summary: string
  updatedAt: string
  url: string | null
}

/** 合并 research 附件与旧 Research 报告（标题相同则优先附件）。 */
function mergeResearchItems(
  attachments: Attachment[],
  legacy: ResearchReport[],
): ResearchItem[] {
  const uploadedTitles = new Set(
    attachments.map((item) => (item.title || item.filename).trim().toLowerCase()),
  )
  const attachmentItems: ResearchItem[] = attachments.map((item) => ({
    key: `attachment:${item.id}`,
    source: 'attachment',
    id: item.id,
    name: item.filename,
    title: item.title || item.filename,
    summary: item.summary,
    updatedAt: item.createdAt,
    url: item.url,
  }))
  const legacyItems: ResearchItem[] = legacy
    .filter((report) => !uploadedTitles.has(report.title.trim().toLowerCase()))
    .map((report) => ({
      key: `legacy:${report.id}`,
      source: 'legacy',
      id: report.id,
      name: report.file.replace(/^Research\//, ''),
      title: report.title,
      summary: report.summary,
      updatedAt: report.createdAt,
      url: null,
    }))
  return [...attachmentItems, ...legacyItems]
}

/** Research 页签属性。 */
export interface ResearchPanelProps {
  projectId: string
  /** 当前 URL 选中的研究报告 id（`?research=<id>`）。 */
  selectedResearchId?: string | null
  /** 选中 / 打开某份报告（写入 URL）；传 null 表示关闭。 */
  onSelectResearch?: (id: string | null) => void
}

/** Research：项目 research 附件 + 旧 `.agentworkingplane/Research` 兼容。 */
export function ResearchPanel({
  projectId,
  selectedResearchId,
  onSelectResearch,
}: ResearchPanelProps) {
  const { t } = useT()
  const workspaceId = useAppSelector(selectWorkspaceId)
  const [items, setItems] = useState<ResearchItem[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [localReadingId, setLocalReadingId] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ResearchItem | null>(null)
  const [query, setQuery] = useState('')
  const [descending, setDescending] = useState(true)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const activeReadingId =
    selectedResearchId !== undefined ? selectedResearchId : localReadingId
  const setActiveReadingId = (id: string | null): void => {
    if (onSelectResearch !== undefined) onSelectResearch(id)
    else setLocalReadingId(id)
  }
  const reading =
    activeReadingId === null
      ? null
      : (items.find((item) => item.id === activeReadingId) ?? null)
  const selectedMissing =
    !loading &&
    activeReadingId !== null &&
    activeReadingId.length > 0 &&
    !items.some((item) => item.id === activeReadingId)

  const load = useCallback((): void => {
    setLoading(true)
    setError(null)
    void Promise.all([
      fetchAttachments(projectId, 'research').catch(() => [] as Attachment[]),
      fetchResearchReports().catch(() => [] as ResearchReport[]),
    ])
      .then(([attachments, legacy]) => {
        setItems(mergeResearchItems(attachments, legacy))
      })
      .finally(() => setLoading(false))
  }, [projectId])

  useEffect(() => {
    load()
  }, [load])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const result =
      keyword.length === 0
        ? [...items]
        : items.filter(
            (item) =>
              item.title.toLowerCase().includes(keyword) ||
              item.summary.toLowerCase().includes(keyword) ||
              item.name.toLowerCase().includes(keyword),
          )
    result.sort((a, b) => (descending ? -1 : 1) * a.updatedAt.localeCompare(b.updatedAt))
    return result
  }, [descending, items, query])

  const handlePick = async (fileList: FileList | null): Promise<void> => {
    if (fileList === null || fileList.length === 0) return
    setUploading(true)
    setError(null)
    try {
      for (const file of Array.from(fileList)) {
        await uploadAttachment(projectId, file, 'research')
      }
      load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('上传研究报告失败'))
    } finally {
      setUploading(false)
      if (inputRef.current !== null) inputRef.current.value = ''
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (confirm === null) return
    const target = confirm
    setConfirm(null)
    setError(null)
    try {
      await removeAttachment(target.id)
      setItems((current) => current.filter((item) => item.key !== target.key))
      if (reading?.key === target.key) setActiveReadingId(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('删除研究报告失败'))
    }
  }

  return (
    <PanelShell
      icon={FileText}
      title="Research"
      hint={t('调研文档 · {{count}}', {
        count: filtered.length === items.length ? items.length : `${filtered.length}/${items.length}`,
      })}
      onRefresh={load}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".md,text/markdown"
        className="hidden"
        aria-label={t('上传研究报告')}
        onChange={(event) => void handlePick(event.target.files)}
      />

      <PanelToolbar>
        <Button
          size="sm"
          className="h-8"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
        >
          <Upload className="size-3.5" />
          {uploading ? t('上传中…') : t('上传研究报告')}
        </Button>
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('搜索报告标题、摘要或文件名')}
            aria-label={t('搜索研究报告')}
            className="h-8 w-full rounded-lg border border-border/70 bg-background/50 pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
          />
        </div>
        <SortToggle
          descending={descending}
          onChange={setDescending}
          descendingLabel={t('最新')}
          ascendingLabel={t('最早')}
        />
      </PanelToolbar>

      {error !== null && (
        <p className="mx-2 mb-2 rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive">
          {error}
        </p>
      )}

      {selectedMissing && (
        <div className="mx-2 mb-2 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-400">
          <span className="min-w-0 flex-1">{t('链接中的研究报告不存在或已被删除')}</span>
          <Button variant="ghost" size="xs" onClick={() => setActiveReadingId(null)}>
            {t('关闭')}
          </Button>
        </div>
      )}

      {loading ? (
        <Hint>{t('正在读取研究报告…')}</Hint>
      ) : items.length === 0 ? (
        <Hint>
          {t('还没有研究报告。点击「上传研究报告」上传 .md 报告后会显示在这里。')}
        </Hint>
      ) : filtered.length === 0 ? (
        <Hint>{t('没有匹配「{{query}}」的研究报告。', { query: query.trim() })}</Hint>
      ) : (
        <ul className="flex flex-col divide-y divide-border/60">
          {filtered.map((report) => {
            const selected = activeReadingId === report.id
            return (
              <li
                key={report.key}
                data-research-id={report.id}
                data-research-selected={selected ? 'true' : undefined}
                className={cn(
                  'group flex items-start gap-1 rounded-lg transition-colors hover:bg-accent/55',
                  selected && 'bg-primary/6 ring-1 ring-primary/25',
                )}
              >
                <button
                  type="button"
                  onClick={() => setActiveReadingId(report.id)}
                  className="flex min-w-0 flex-1 items-start gap-3 rounded-lg px-2 py-2.5 text-left"
                >
                  <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{report.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-5 text-muted-foreground">
                      {report.summary}
                    </p>
                  </div>
                  <div className="mt-0.5 flex shrink-0 flex-col items-end gap-0.5">
                    <span className="max-w-44 truncate font-mono text-[9.5px] text-muted-foreground/60">
                      {report.name}
                    </span>
                    <span className="text-[9.5px] tabular-nums text-muted-foreground/50">
                      {stamp(report.updatedAt)}
                    </span>
                  </div>
                </button>
                <ResearchLinkMenu
                  research={{ id: report.id, title: report.title }}
                  projectId={projectId}
                  workspaceId={workspaceId}
                  className="mt-2"
                />
                {report.source === 'attachment' && (
                  <button
                    type="button"
                    title={t('删除研究报告')}
                    aria-label={t('删除研究报告 {{title}}', { title: report.title })}
                    onClick={() => setConfirm(report)}
                    className="mt-2 mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground/40 transition-colors hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {reading !== null && (
        <BodyDialog
          title={reading.title}
          uri={researchUri(workspaceId, reading.id)}
          load={() =>
            reading.source === 'attachment' && reading.url !== null
              ? fetchAttachmentText(reading.url)
              : fetchResearchBody(reading.id)
          }
          onClose={() => setActiveReadingId(null)}
          extra={
            <EntityLinksPanel
              uri={researchUri(workspaceId, reading.id)}
              title={reading.title}
              compact
            />
          }
        />
      )}

      {confirm !== null && (
        <Modal
          title={t('删除研究报告')}
          subtitle={t('删除后不可恢复，磁盘文件会一并清理')}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
                {t('取消')}
              </Button>
              <Button variant="destructive" size="sm" onClick={() => void handleDelete()}>
                {t('删除')}
              </Button>
            </>
          }
        >
          <p className="text-[12.5px]">
            {t('确定删除研究报告「{{title}}」？', { title: confirm.title })}
          </p>
        </Modal>
      )}
    </PanelShell>
  )
}
