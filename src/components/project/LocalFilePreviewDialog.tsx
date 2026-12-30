/**
 * 本地文件预览弹层（文本 / Markdown 预览与导入入口）。
 */
import { FileText, Upload } from 'lucide-react'
import { MarkdownView } from '@/components/MarkdownView'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { useT } from '@/i18n'
import { formatFileSize } from '@/lib/attachmentFormat'
import { isMarkdownFilename, type LocalFileEntry } from '@/lib/localFiles'
import { isPreviewableText } from './localFilesPanelUtils'

/** 预览弹层属性。 */
export interface LocalFilePreviewDialogProps {
  preview: LocalFileEntry | null
  text: string | null
  loading: boolean
  error: string | null
  busy: boolean
  onImport: (entry: LocalFileEntry) => void
  onClose: () => void
}

/** 本地文件预览弹层。 */
export function LocalFilePreviewDialog({
  preview,
  text,
  loading,
  error,
  busy,
  onImport,
  onClose,
}: LocalFilePreviewDialogProps) {
  const { t } = useT()
  if (preview === null) return null
  return (
    <Modal
          title={preview.name}
          subtitle={preview.relativePath}
          widthClass="max-w-3xl"
          fullscreenable
          onClose={onClose}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5"
                disabled={busy}
                onClick={() => void onImport(preview)}
              >
                <Upload className="size-3.5" />
                {t('导入为项目附件')}
              </Button>
              <Button size="sm" onClick={onClose}>
                {t('关闭')}
              </Button>
            </>
          }
        >
          {!isPreviewableText(preview) ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/70 px-4 py-10 text-center">
              <FileText className="size-7 text-muted-foreground/50" />
              <p className="text-[13px] font-medium">{t('该文件类型不支持在线预览，可导入为项目附件后查看。')}</p>
              <p className="text-[11.5px] text-muted-foreground">
                {formatFileSize(preview.size)}
                {preview.file.type.length > 0 ? ` · ${preview.file.type}` : ''}
              </p>
            </div>
          ) : error !== null ? (
            <p className="text-[12px] text-destructive">{error}</p>
          ) : loading ? (
            <p className="text-[12px] text-muted-foreground">{t('正在读取本地文件内容…')}</p>
          ) : isMarkdownFilename(preview.name) ? (
            <div
              data-modal-scroll="true"
              className="mx-auto max-h-[66vh] w-full max-w-[var(--md-measure)] overflow-auto rounded-lg border border-border/60 bg-background p-4"
            >
              <MarkdownView markdown={text ?? ''} />
            </div>
          ) : (
            <pre
              data-modal-scroll="true"
              className="mx-auto max-h-[66vh] w-full max-w-[var(--md-measure)] overflow-auto rounded-lg border border-border/60 bg-muted/30 p-3 font-mono text-[11.5px] leading-5 whitespace-pre-wrap"
            >
              {text ?? ''}
            </pre>
          )}
        </Modal>
  )
}
