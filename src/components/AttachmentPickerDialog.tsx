/**
 * 插入附件选择器：在 Markdown 文档编辑器中挑选工作区附件并插入链接片段。
 */
import { useEffect, useMemo, useState } from 'react'
import { Check, Image as ImageIcon, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { fetchAttachments } from '@/api/attachments'
import { attachmentIcon, formatFileSize, isImageAttachment } from '@/lib/attachmentFormat'
import { useT } from '@/i18n'
import type { Attachment } from '@/shared/attachmentApi'

/** 插入附件选择器属性。 */
export interface AttachmentPickerDialogProps {
  onPick: (attachment: Attachment) => void
  onClose: () => void
}

/** 从工作区全部附件中选择一个插入文档。 */
export function AttachmentPickerDialog({ onPick, onClose }: AttachmentPickerDialogProps) {
  const { t } = useT()
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let alive = true
    setLoading(true)
    void fetchAttachments()
      .then((items) => {
        if (alive) setAttachments(items)
      })
      .catch((cause: unknown) => {
        if (alive) setError(cause instanceof Error ? cause.message : t('读取附件失败'))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [t])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (keyword.length === 0) return attachments
    return attachments.filter(
      (item) =>
        item.filename.toLowerCase().includes(keyword) ||
        item.mimeType.toLowerCase().includes(keyword),
    )
  }, [attachments, query])

  return (
    <Modal
      title={t('插入附件到文档')}
      subtitle={t('点击附件，在当前光标位置插入 Markdown 链接或图片')}
      widthClass="max-w-xl"
      onClose={onClose}
      footer={
        <Button variant="ghost" size="sm" onClick={onClose}>
          {t('关闭')}
        </Button>
      }
    >
      <div className="flex flex-col gap-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('搜索附件文件名或类型')}
            aria-label={t('搜索附件')}
            className="h-8 w-full rounded-lg border border-border/70 bg-background/50 pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
          />
        </div>

        {error !== null ? (
          <p className="px-1 py-3 text-[12px] text-destructive">{error}</p>
        ) : loading ? (
          <p className="px-1 py-3 text-[12px] text-muted-foreground">{t('正在读取附件列表…')}</p>
        ) : attachments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 px-4 py-8 text-center text-[12px] leading-5 text-muted-foreground">
            {t('还没有附件。请先在项目面板的「Attachments 附件」页签上传文件。')}
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-1 py-3 text-[12px] text-muted-foreground">
            {t('没有匹配的附件。')}
          </p>
        ) : (
          <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto pr-1">
            {filtered.map((item) => {
              const Icon = attachmentIcon(item)
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onPick(item)}
                    className="group flex w-full items-center gap-2.5 rounded-lg border border-border/60 bg-background/40 px-2 py-1.5 text-left transition-colors hover:border-primary/40 hover:bg-accent/60"
                  >
                    {isImageAttachment(item) ? (
                      <img
                        src={item.url}
                        alt=""
                        loading="lazy"
                        className="size-8 shrink-0 rounded-md border border-border/60 object-cover"
                      />
                    ) : (
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted/70 text-muted-foreground">
                        <Icon className="size-4" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium">
                        {item.filename}
                      </span>
                      <span className="block truncate text-[10.5px] text-muted-foreground">
                        {formatFileSize(item.size)} · {item.mimeType}
                      </span>
                    </span>
                    {isImageAttachment(item) && (
                      <ImageIcon className="size-3.5 shrink-0 text-muted-foreground/50 group-hover:text-primary" />
                    )}
                    <Check className="size-3.5 shrink-0 text-primary opacity-0 transition-opacity group-hover:opacity-100" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Modal>
  )
}
