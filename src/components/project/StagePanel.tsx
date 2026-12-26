/**
 * Stage 页签：读取当前项目的 stage 附件（方案 A，上传 .md 阶段文档）并兼容
 * 工作区数据目录 `.agentworkingplane/Stage/*.md` 阶段文档；支持上传、排序、分页展开、正文弹窗与删除上传文档。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ScrollText, Trash2, Upload } from 'lucide-react'
import { BodyDialog } from '@/components/activity/BodyDialog'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import {
  fetchAttachmentText,
  fetchAttachments,
  removeAttachment,
  uploadAttachment,
} from '@/api/attachments'
import { fetchStageBody, fetchStages } from '@/api/repo'
import { useT } from '@/i18n'
import type { Attachment } from '@/shared/attachmentApi'
import type { StageFile } from '@/shared/repoApi'
import { Hint, PanelShell, PanelToolbar, SortToggle, stamp } from './ProjectPanels'

/** Stage 列表默认展示条数，其余按需展开（参照 Tiny-Todo Stages 的 Show remaining）。 */
const STAGE_PREVIEW = 10

/** 列表项：上传的 stage 附件或本地 Stage 旧文件。 */
interface StageItem {
  key: string
  source: 'attachment' | 'legacy'
  /** 附件 id 或旧文件名（用于读取正文 / 删除）。 */
  id: string
  name: string
  title: string
  summary: string
  updatedAt: string
  size: number
  /** 仅附件来源有 URL。 */
  url: string | null
}

/** 合并 stage 附件与本地 Stage 文件（同名时优先附件，避免重复展示）。 */
function mergeStageItems(attachments: Attachment[], legacy: StageFile[]): StageItem[] {
  const uploadedNames = new Set(attachments.map((item) => item.filename.toLowerCase()))
  const attachmentItems: StageItem[] = attachments.map((item) => ({
    key: `attachment:${item.id}`,
    source: 'attachment',
    id: item.id,
    name: item.filename,
    title: item.title || item.filename,
    summary: item.summary,
    updatedAt: item.createdAt,
    size: item.size,
    url: item.url,
  }))
  const legacyItems: StageItem[] = legacy
    .filter((file) => !uploadedNames.has(file.name.toLowerCase()))
    .map((file) => ({
      key: `legacy:${file.name}`,
      source: 'legacy',
      id: file.name,
      name: file.name,
      title: file.title,
      summary: file.summary,
      updatedAt: file.updatedAt,
      size: file.size,
      url: null,
    }))
  return [...attachmentItems, ...legacyItems]
}

/** Stage 页签属性。 */
export interface StagePanelProps {
  projectId: string
}

/** Stage：项目 stage 附件 + 工作区 `.agentworkingplane/Stage/*.md` 文档。 */
export function StagePanel({ projectId }: StagePanelProps) {
  const { t } = useT()
  const [items, setItems] = useState<StageItem[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState<StageItem | null>(null)
  const [confirm, setConfirm] = useState<StageItem | null>(null)
  const [descending, setDescending] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const load = useCallback((): void => {
    setLoading(true)
    setError(null)
    void Promise.all([
      fetchAttachments(projectId, 'stage').catch(() => [] as Attachment[]),
      fetchStages().catch(() => [] as StageFile[]),
    ])
      .then(([attachments, legacy]) => {
        setItems(mergeStageItems(attachments, legacy))
      })
      .finally(() => setLoading(false))
  }, [projectId])

  useEffect(() => {
    load()
  }, [load])

  const sorted = useMemo(() => {
    const copy = [...items]
    copy.sort((a, b) => (descending ? -1 : 1) * a.updatedAt.localeCompare(b.updatedAt))
    return copy
  }, [descending, items])
  const visible = expanded ? sorted : sorted.slice(0, STAGE_PREVIEW)

  const handlePick = async (fileList: FileList | null): Promise<void> => {
    if (fileList === null || fileList.length === 0) return
    setUploading(true)
    setError(null)
    try {
      for (const file of Array.from(fileList)) {
        await uploadAttachment(projectId, file, 'stage')
      }
      load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('上传阶段文档失败'))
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
      if (reading?.key === target.key) setReading(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('删除阶段文档失败'))
    }
  }

  return (
    <PanelShell
      icon={ScrollText}
      title="Stage"
      hint={t('阶段总结 · {{n}}', { n: items.length })}
      onRefresh={load}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".md,text/markdown"
        className="hidden"
        aria-label={t('上传阶段文档')}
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
          {uploading ? t('上传中…') : t('上传阶段文档')}
        </Button>
        <span className="text-[11px] text-muted-foreground/80 tabular-nums">
          STAGES · {items.length}
        </span>
        <SortToggle descending={descending} onChange={setDescending} />
      </PanelToolbar>

      {error !== null && (
        <p className="mx-2 mb-2 rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive">
          {error}
        </p>
      )}

      {loading ? (
        <Hint>{t('正在读取 Stage 文档…')}</Hint>
      ) : sorted.length === 0 ? (
        <Hint>
          {t('还没有 Stage 阶段文档。点击「上传阶段文档」上传 .md 阶段文档后会显示在这里。')}
        </Hint>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-border/60">
            {visible.map((stage) => (
              <li
                key={stage.key}
                className="group flex items-start gap-1 rounded-lg transition-colors hover:bg-accent/55"
              >
                <button
                  type="button"
                  onClick={() => setReading(stage)}
                  className="flex min-w-0 flex-1 items-start gap-3 rounded-lg px-2 py-2.5 text-left"
                >
                  <span className="mt-0.5 shrink-0 text-[10px] tabular-nums text-muted-foreground/60">
                    {stamp(stage.updatedAt)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{stage.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-5 text-muted-foreground">
                      {stage.summary}
                    </p>
                  </div>
                  <span className="mt-0.5 max-w-44 shrink-0 truncate font-mono text-[9.5px] text-muted-foreground/60">
                    {stage.name}
                  </span>
                </button>
                {stage.source === 'attachment' && (
                  <button
                    type="button"
                    title={t('删除 Stage 文档')}
                    aria-label={t('删除 Stage 文档 {{name}}', { name: stage.name })}
                    onClick={() => setConfirm(stage)}
                    className="mt-2 mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground/40 transition-colors hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>

          {sorted.length > STAGE_PREVIEW && (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className="mt-1 w-full rounded-lg py-2 text-center text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {expanded
                ? t('收起其余阶段')
                : t('展开其余 {{n}} 项', { n: sorted.length - STAGE_PREVIEW })}
            </button>
          )}
        </>
      )}

      {reading !== null && (
        <BodyDialog
          title={reading.title}
          uri={
            reading.source === 'attachment' && reading.url !== null
              ? reading.url
              : `.agentworkingplane/Stage/${reading.name}`
          }
          load={() =>
            reading.source === 'attachment' && reading.url !== null
              ? fetchAttachmentText(reading.url)
              : fetchStageBody(reading.name)
          }
          onClose={() => setReading(null)}
        />
      )}

      {confirm !== null && (
        <Modal
          title={t('删除 Stage 文档')}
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
            {t('确定删除 Stage 文档「{{title}}」？', { title: confirm.title })}
          </p>
        </Modal>
      )}
    </PanelShell>
  )
}
