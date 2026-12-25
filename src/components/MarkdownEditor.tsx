/**
 * Markdown 编辑器：编辑 / 预览两种模式，正文由调用方持有。
 */
import { useRef, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { AttachmentPickerDialog } from '@/components/AttachmentPickerDialog'
import { MarkdownView } from '@/components/MarkdownView'
import { useT } from '@/i18n'
import type { Attachment } from '@/shared/attachmentApi'
import { cn } from '@/lib/utils'

/** 编辑器属性。 */
export interface MarkdownEditorProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** 编辑区最小高度类，默认 `min-h-40`。 */
  minHeightClass?: string
  ariaLabel?: string
}

/** 编辑 / 预览切换按钮的样式。 */
function tabClass(active: boolean): string {
  return cn(
    'rounded px-2 py-0.5 text-[10.5px] transition-colors',
    active
      ? 'bg-background text-foreground shadow-sm'
      : 'text-muted-foreground hover:text-foreground',
  )
}

/** Markdown 编辑器：默认进入编辑模式，预览不触发变更。 */
export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  minHeightClass,
  ariaLabel,
}: MarkdownEditorProps) {
  const { t } = useT()
  const [mode, setMode] = useState<'edit' | 'preview'>('edit')
  const [pickerOpen, setPickerOpen] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  /** 把选中的附件 Markdown 片段插入 textarea 当前光标 / 选区位置。 */
  const insertAttachment = (attachment: Attachment): void => {
    const area = mode === 'edit' ? textareaRef.current : null
    const start = area?.selectionStart ?? value.length
    const end = area?.selectionEnd ?? value.length
    const before = value.slice(0, start)
    const after = value.slice(end)
    const leading = before.length > 0 && !before.endsWith('\n') ? '\n' : ''
    const trailing = after.length > 0 && !after.startsWith('\n') ? '\n' : ''
    const insertion = `${leading}${attachment.markdown}${trailing}`
    onChange(`${before}${insertion}${after}`)
    setPickerOpen(false)
    window.requestAnimationFrame(() => {
      const next = textareaRef.current
      if (next === null) return
      const caret = before.length + insertion.length
      next.focus()
      next.setSelectionRange(caret, caret)
    })
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border/80">
      <div className="flex items-center justify-between border-b border-border/70 bg-muted/40 px-2 py-1">
        <span className="text-[10px] font-medium tracking-widest text-muted-foreground/80 uppercase">
          Markdown
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title={t('插入附件')}
            aria-label={t('插入附件')}
            onClick={() => setPickerOpen(true)}
            className="mr-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
          >
            <Paperclip className="size-3" />
            {t('插入附件')}
          </button>
          <button type="button" className={tabClass(mode === 'edit')} onClick={() => setMode('edit')}>
            {t('编辑')}
          </button>
          <button
            type="button"
            className={tabClass(mode === 'preview')}
            onClick={() => setMode('preview')}
          >
            {t('预览')}
          </button>
        </div>
      </div>

      {mode === 'edit' ? (
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder ?? t('支持 Markdown：# 标题、- 列表、`代码`、[链接](url)…')}
          aria-label={ariaLabel ?? t('Markdown 内容')}
          className={cn(
            'w-full resize-none bg-transparent px-2.5 py-2 font-mono text-[11.5px] leading-5 outline-none placeholder:text-muted-foreground/60',
            minHeightClass ?? 'min-h-40',
          )}
        />
      ) : (
        <div className={cn('px-2.5 py-2', minHeightClass ?? 'min-h-40')}>
          <MarkdownView markdown={value} />
        </div>
      )}

      {pickerOpen && (
        <AttachmentPickerDialog onPick={insertAttachment} onClose={() => setPickerOpen(false)} />
      )}
    </div>
  )
}
