/**
 * Attachments 页签：项目附件的上传、浏览、URL / Markdown 复制、下载与 ZIP 导出。
 *
 * 上传走 GraphQL multipart（UploadHttpLink → uploadAttachment mutation）；
 * 浏览 / 下载 / 导出走同源 `/attachments/:id` 与 `/projects/:projectId/attachments/export`。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  Check,
  Download,
  Eye,
  FileArchive,
  Link2,
  Paperclip,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import {
  absoluteAttachmentUrl,
  fetchAttachments,
  projectAttachmentsExportUrl,
  removeAttachment,
  uploadAttachment,
} from '@/api/attachments'
import { MAX_ATTACHMENT_SIZE, type Attachment } from '@/shared/attachmentApi'
import { attachmentIcon, formatFileSize, isImageAttachment } from '@/lib/attachmentFormat'
import { copyToClipboard } from '@/lib/taskLink'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'
import { Hint, PanelShell, PanelToolbar, stamp } from './ProjectPanels'

/** Attachments 页签属性。 */
export interface AttachmentsPanelProps {
  projectId: string
}

/** 附件预览弹层：图片 / PDF / 文本内联预览，其余类型提供下载。 */
function AttachmentPreviewDialog({
  attachment,
  onClose,
  onCopy,
  copied,
}: {
  attachment: Attachment
  onClose: () => void
  onCopy: (text: string, key: string) => void
  copied: string | null
}) {
  const { t } = useT()
  const [textBody, setTextBody] = useState<string | null>(null)
  const [textError, setTextError] = useState<string | null>(null)
  const mime = attachment.mimeType.toLowerCase()
  const isImage = isImageAttachment(attachment)
  const isPdf = mime === 'application/pdf'
  const isText = mime.startsWith('text/')
  const url = absoluteAttachmentUrl(attachment.url)

  useEffect(() => {
    if (!isText) return
    let alive = true
    setTextBody(null)
    setTextError(null)
    void fetch(attachment.url)
      .then((response) => {
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
        return response.text()
      })
      .then((text) => {
        if (alive) setTextBody(text)
      })
      .catch((cause: unknown) => {
        if (alive) setTextError(cause instanceof Error ? cause.message : t('读取附件失败'))
      })
    return () => {
      alive = false
    }
  }, [attachment.url, isText, t])

  return (
    <Modal
      title={attachment.filename}
      subtitle={url}
      subtitleMono
      widthClass="max-w-3xl"
      onClose={onClose}
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            onClick={() => onCopy(attachment.url, `preview-url-${attachment.id}`)}
          >
            {copied === `preview-url-${attachment.id}` ? (
              <Check className="size-3.5 text-emerald-600" />
            ) : (
              <Link2 className="size-3.5" />
            )}
            {t('复制 URL')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            onClick={() => onCopy(attachment.markdown, `preview-md-${attachment.id}`)}
          >
            {copied === `preview-md-${attachment.id}` ? (
              <Check className="size-3.5 text-emerald-600" />
            ) : (
              <Paperclip className="size-3.5" />
            )}
            {t('复制 Markdown')}
          </Button>
          <Button size="sm" asChild>
            <a href={attachment.downloadUrl} download={attachment.filename}>
              <Download className="size-3.5" />
              {t('导出 / 下载')}
            </a>
          </Button>
        </>
      }
    >
      {isImage ? (
        <div className="flex max-h-[68vh] items-center justify-center overflow-auto rounded-lg bg-muted/40 p-3">
          <img
            src={attachment.url}
            alt={attachment.filename}
            className="max-h-[64vh] max-w-full rounded-md object-contain"
          />
        </div>
      ) : isPdf ? (
        <iframe
          src={attachment.url}
          title={attachment.filename}
          className="h-[68vh] w-full rounded-lg border border-border/70 bg-background"
        />
      ) : isText ? (
        textError !== null ? (
          <p className="text-[12px] text-destructive">{textError}</p>
        ) : textBody === null ? (
          <p className="text-[12px] text-muted-foreground">{t('正在读取附件内容…')}</p>
        ) : (
          <pre className="max-h-[64vh] overflow-auto rounded-lg border border-border/60 bg-muted/30 p-3 font-mono text-[11.5px] leading-5 whitespace-pre-wrap">
            {textBody}
          </pre>
        )
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/70 px-4 py-10 text-center">
          <FileArchive className="size-7 text-muted-foreground/50" />
          <p className="text-[13px] font-medium">{t('该类型不支持在线预览')}</p>
          <p className="text-[11.5px] text-muted-foreground">
            {t('{{name}} · {{size}} · {{mime}}', {
              name: attachment.filename,
              size: formatFileSize(attachment.size),
              mime: attachment.mimeType,
            })}
          </p>
          <Button size="sm" className="mt-1" asChild>
            <a href={attachment.downloadUrl} download={attachment.filename}>
              <Download className="size-3.5" />
              {t('导出 / 下载')}
            </a>
          </Button>
        </div>
      )}
    </Modal>
  )
}

/** 项目附件面板。 */
export function AttachmentsPanel({ projectId }: AttachmentsPanelProps) {
  const { t } = useT()
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState<{ done: number; total: number; name: string } | null>(
    null,
  )
  const [preview, setPreview] = useState<Attachment | null>(null)
  const [confirm, setConfirm] = useState<Attachment | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const dragDepth = useRef(0)

  const load = useCallback((): void => {
    setLoading(true)
    setError(null)
    void fetchAttachments(projectId)
      .then(setAttachments)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : t('读取附件失败'))
      })
      .finally(() => setLoading(false))
  }, [projectId, t])

  useEffect(() => {
    load()
  }, [load])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (keyword.length === 0) return attachments
    return attachments.filter(
      (item) =>
        item.filename.toLowerCase().includes(keyword) ||
        item.mimeType.toLowerCase().includes(keyword) ||
        item.uploadedBy.toLowerCase().includes(keyword),
    )
  }, [attachments, query])

  const markCopied = (key: string): void => {
    setCopied(key)
    window.setTimeout(() => {
      setCopied((current) => (current === key ? null : current))
    }, 1500)
  }

  const copy = (text: string, key: string): void => {
    void copyToClipboard(text).then((ok) => {
      if (ok) markCopied(key)
    })
  }

  const uploadFiles = async (files: File[]): Promise<void> => {
    if (files.length === 0 || uploading !== null) return
    const valid = files.filter((file) => file.size <= MAX_ATTACHMENT_SIZE)
    if (valid.length < files.length) {
      setError(
        t('有 {{n}} 个文件超过 {{mb}}MB 上限，已跳过', {
          n: files.length - valid.length,
          mb: Math.round(MAX_ATTACHMENT_SIZE / (1024 * 1024)),
        }),
      )
    } else {
      setError(null)
    }
    if (valid.length === 0) return

    setUploading({ done: 0, total: valid.length, name: valid[0].name })
    try {
      for (const [index, file] of valid.entries()) {
        setUploading({ done: index, total: valid.length, name: file.name })
        const created = await uploadAttachment(projectId, file)
        setAttachments((current) => [created, ...current])
      }
      setUploading(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('上传附件失败'))
      setUploading(null)
      load()
    }
  }

  const handlePick = (fileList: FileList | null): void => {
    if (fileList === null) return
    void uploadFiles(Array.from(fileList))
    if (inputRef.current !== null) inputRef.current.value = ''
  }

  const handleDragEnter = (event: DragEvent<HTMLDivElement>): void => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepth.current += 1
    setDragging(true)
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    if (event.dataTransfer.files.length > 0) void uploadFiles(Array.from(event.dataTransfer.files))
  }

  const confirmDelete = async (): Promise<void> => {
    if (confirm === null) return
    const target = confirm
    setConfirm(null)
    try {
      await removeAttachment(target.id)
      setAttachments((current) => current.filter((item) => item.id !== target.id))
      if (preview?.id === target.id) setPreview(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('删除附件失败'))
    }
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragEnter={handleDragEnter}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <PanelShell
        icon={Paperclip}
        title={t('项目附件')}
        hint={t('共 {{n}} 个附件', { n: attachments.length })}
        onRefresh={load}
      >
        <PanelToolbar>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            aria-label={t('上传附件')}
            onChange={(event) => handlePick(event.target.files)}
          />
          <Button
            size="sm"
            className="h-8"
            disabled={uploading !== null}
            onClick={() => inputRef.current?.click()}
          >
            <Upload className="size-3.5" />
            {uploading !== null
              ? t('上传中 {{done}}/{{total}}…', {
                  done: uploading.done,
                  total: uploading.total,
                })
              : t('上传附件')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            asChild
            aria-disabled={attachments.length === 0}
          >
            <a
              href={projectAttachmentsExportUrl(projectId)}
              download
              onClick={(event) => {
                if (attachments.length === 0) event.preventDefault()
              }}
              className={attachments.length === 0 ? 'pointer-events-none opacity-50' : undefined}
            >
              <Download className="size-3.5" />
              {t('导出全部 (ZIP)')}
            </a>
          </Button>
          <div className="relative min-w-40 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('搜索附件文件名、类型或上传人')}
              aria-label={t('搜索附件')}
              className="h-8 w-full rounded-lg border border-border/70 bg-background/50 pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            />
          </div>
        </PanelToolbar>

        {uploading !== null && (
          <p className="px-2 pb-2 text-[11px] text-primary">
            {t('正在上传 {{name}}（{{done}}/{{total}}）…', {
              name: uploading.name,
              done: uploading.done + 1,
              total: uploading.total,
            })}
          </p>
        )}
        {error !== null && (
          <p className="mx-2 mb-2 rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive">
            {error}
          </p>
        )}

        {loading ? (
          <Hint>{t('正在读取附件列表…')}</Hint>
        ) : attachments.length === 0 ? (
          <div
            className={cn(
              'mx-2 my-2 flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center transition-colors',
              dragging ? 'border-primary bg-primary/5' : 'border-border/70',
            )}
          >
            <Paperclip className="size-6 text-muted-foreground/40" />
            <p className="text-[13px] font-medium">{t('还没有附件')}</p>
            <p className="max-w-100 text-[11.5px] leading-5 text-muted-foreground">
              {t('点击「上传附件」或把文件拖到这里；上传后可复制 URL / Markdown 插入文档，也可导出 ZIP。')}
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-1"
              disabled={uploading !== null}
              onClick={() => inputRef.current?.click()}
            >
              <Upload className="size-3.5" />
              {t('选择文件上传')}
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <Hint>{t('没有匹配「{{query}}」的附件。', { query: query.trim() })}</Hint>
        ) : (
          <ul className="flex flex-col divide-y divide-border/60">
            {filtered.map((item) => {
              const Icon = attachmentIcon(item)
              const image = isImageAttachment(item)
              return (
                <li
                  key={item.id}
                  className="group flex items-start gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-accent/40"
                >
                  <button
                    type="button"
                    onClick={() => setPreview(item)}
                    aria-label={t('预览 {{name}}', { name: item.filename })}
                    className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-muted/40 text-muted-foreground transition-colors hover:border-primary/40"
                  >
                    {image ? (
                      <img
                        src={item.url}
                        alt=""
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    ) : (
                      <Icon className="size-4.5" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setPreview(item)}
                      className="block max-w-full truncate text-left text-[13px] font-medium hover:text-primary"
                      title={item.filename}
                    >
                      {item.filename}
                    </button>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10.5px] text-muted-foreground">
                      <span>{formatFileSize(item.size)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.mimeType}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.uploadedBy}</span>
                      <span aria-hidden="true">·</span>
                      <span>{stamp(item.createdAt)}</span>
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground/70">
                      {item.url}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      title={t('预览')}
                      aria-label={t('预览 {{name}}', { name: item.filename })}
                      onClick={() => setPreview(item)}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <Eye className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      title={t('复制 URL')}
                      aria-label={t('复制 {{name}} 的 URL', { name: item.filename })}
                      onClick={() => copy(item.url, `url-${item.id}`)}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {copied === `url-${item.id}` ? (
                        <Check className="size-3.5 text-emerald-600" />
                      ) : (
                        <Link2 className="size-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      title={t('复制 Markdown')}
                      aria-label={t('复制 {{name}} 的 Markdown', { name: item.filename })}
                      onClick={() => copy(item.markdown, `md-${item.id}`)}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {copied === `md-${item.id}` ? (
                        <Check className="size-3.5 text-emerald-600" />
                      ) : (
                        <Paperclip className="size-3.5" />
                      )}
                    </button>
                    <a
                      href={item.downloadUrl}
                      download={item.filename}
                      title={t('导出 / 下载')}
                      aria-label={t('导出 {{name}}', { name: item.filename })}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <Download className="size-3.5" />
                    </a>
                    <button
                      type="button"
                      title={t('删除附件')}
                      aria-label={t('删除 {{name}}', { name: item.filename })}
                      onClick={() => setConfirm(item)}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground/50 transition-colors hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {dragging && (
          <div className="pointer-events-none mx-2 mt-2 rounded-lg border border-primary/50 bg-primary/5 px-3 py-2 text-center text-[11.5px] text-primary">
            {t('松开鼠标即可上传附件')}
          </div>
        )}
      </PanelShell>

      {preview !== null && (
        <AttachmentPreviewDialog
          attachment={preview}
          onClose={() => setPreview(null)}
          onCopy={copy}
          copied={copied}
        />
      )}

      {confirm !== null && (
        <Modal
          title={t('删除附件')}
          subtitle={t('删除后不可恢复，磁盘文件会一并清理')}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
                {t('取消')}
              </Button>
              <Button variant="destructive" size="sm" onClick={() => void confirmDelete()}>
                {t('删除')}
              </Button>
            </>
          }
        >
          <p className="text-[12.5px]">
            {t('确定删除附件「{{name}}」？', { name: confirm.filename })}
          </p>
        </Modal>
      )}
    </div>
  )
}
