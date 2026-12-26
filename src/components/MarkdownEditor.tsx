/**
 * Markdown 编辑器：编辑 / 预览两种模式，正文由调用方持有。
 */
import { useRef, useState } from 'react'
import { Bold, Code2, Italic, List, Paperclip } from 'lucide-react'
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
    'flex h-6 items-center gap-1 rounded-md px-1.5 text-[10.5px] font-medium transition-colors',
    active
      ? 'bg-background text-foreground shadow-sm'
      : 'text-muted-foreground hover:text-foreground',
  )
}

/** 工具栏小图标按钮样式。 */
const toolButtonClass =
  'flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none'

/** 光标位置：优先使用 textarea 当前选区，预览模式回退到末尾。 */
function selectionOf(area: HTMLTextAreaElement | null, length: number): [number, number] {
  if (area === null) return [length, length]
  return [area.selectionStart, area.selectionEnd]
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

  /** 更新正文并把光标移动到指定位置。 */
  const applyChange = (next: string, caretStart: number, caretEnd = caretStart): void => {
    onChange(next)
    window.requestAnimationFrame(() => {
      const area = textareaRef.current
      if (area === null) return
      area.focus()
      area.setSelectionRange(caretStart, caretEnd)
    })
  }

  /** 把选中的附件 Markdown 片段插入 textarea 当前光标 / 选区位置。 */
  const insertAttachment = (attachment: Attachment): void => {
    const area = mode === 'edit' ? textareaRef.current : null
    const [start, end] = selectionOf(area, value.length)
    const before = value.slice(0, start)
    const after = value.slice(end)
    const leading = before.length > 0 && !before.endsWith('\n') ? '\n' : ''
    const trailing = after.length > 0 && !after.startsWith('\n') ? '\n' : ''
    const insertion = `${leading}${attachment.markdown}${trailing}`
    applyChange(`${before}${insertion}${after}`, before.length + insertion.length)
    setPickerOpen(false)
  }

  /** 给选区套上行内标记（粗体 / 斜体 / 行内代码）。 */
  const wrapSelection = (marker: string): void => {
    if (mode !== 'edit') return
    const area = textareaRef.current
    const [start, end] = selectionOf(area, value.length)
    const selected = value.slice(start, end)
    const inner = selected.length > 0 ? selected : t('文本')
    const insertion = `${marker}${inner}${marker}`
    const next = `${value.slice(0, start)}${insertion}${value.slice(end)}`
    if (selected.length > 0) {
      applyChange(next, start + marker.length, start + marker.length + inner.length)
    } else {
      applyChange(next, start + marker.length, start + marker.length + inner.length)
    }
  }

  /** 在当前行或选区前添加无序列表标记。 */
  const insertList = (): void => {
    if (mode !== 'edit') return
    const area = textareaRef.current
    const [start, end] = selectionOf(area, value.length)
    const before = value.slice(0, start)
    const lineStart = before.lastIndexOf('\n') + 1
    const selected = value.slice(lineStart, end)
    const lines = selected.split('\n')
    const insertion = lines.map((line) => `- ${line}`).join('\n')
    const next = `${value.slice(0, lineStart)}${insertion}${value.slice(end)}`
    applyChange(next, lineStart + insertion.length)
  }

  return (
    <div className="overflow-x-hidden rounded-xl border border-border/70 bg-background/70 shadow-xs transition-colors focus-within:border-ring/70 focus-within:ring-[3px] focus-within:ring-ring/20">
      <div className="flex items-center justify-between gap-2 border-b border-border/55 bg-muted/25 px-1.5 py-1">
        <div className="flex min-w-0 items-center gap-0.5">
          <button
            type="button"
            title={t('粗体')}
            aria-label={t('粗体')}
            disabled={mode !== 'edit'}
            onClick={() => wrapSelection('**')}
            className={cn(toolButtonClass, mode !== 'edit' && 'opacity-40')}
          >
            <Bold className="size-3.5" />
          </button>
          <button
            type="button"
            title={t('斜体')}
            aria-label={t('斜体')}
            disabled={mode !== 'edit'}
            onClick={() => wrapSelection('_')}
            className={cn(toolButtonClass, mode !== 'edit' && 'opacity-40')}
          >
            <Italic className="size-3.5" />
          </button>
          <button
            type="button"
            title={t('行内代码')}
            aria-label={t('行内代码')}
            disabled={mode !== 'edit'}
            onClick={() => wrapSelection('`')}
            className={cn(toolButtonClass, mode !== 'edit' && 'opacity-40')}
          >
            <Code2 className="size-3.5" />
          </button>
          <button
            type="button"
            title={t('列表')}
            aria-label={t('列表')}
            disabled={mode !== 'edit'}
            onClick={insertList}
            className={cn(toolButtonClass, mode !== 'edit' && 'opacity-40')}
          >
            <List className="size-3.5" />
          </button>
          <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />
          <button
            type="button"
            title={t('插入附件')}
            aria-label={t('插入附件')}
            onClick={() => setPickerOpen(true)}
            className={cn(toolButtonClass, 'w-auto gap-1 px-1.5')}
          >
            <Paperclip className="size-3.5" />
            <span className="hidden text-[10.5px] sm:inline">{t('插入附件')}</span>
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-border/60 bg-muted/40 p-0.5">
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
          wrap="soft"
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder ?? t('支持 Markdown：# 标题、- 列表、`代码`、[链接](url)…')}
          aria-label={ariaLabel ?? t('Markdown 内容')}
          className={cn(
            'block w-full resize-none overflow-x-hidden overflow-y-auto bg-transparent px-3 py-2 text-[12.5px] leading-5 outline-none placeholder:text-muted-foreground/55',
            minHeightClass ?? 'min-h-40',
          )}
        />
      ) : (
        <div
          className={cn(
            'overflow-x-hidden px-3 py-2 text-[12.5px] leading-5',
            minHeightClass ?? 'min-h-40',
          )}
        >
          <MarkdownView markdown={value} />
        </div>
      )}

      {pickerOpen && (
        <AttachmentPickerDialog onPick={insertAttachment} onClose={() => setPickerOpen(false)} />
      )}
    </div>
  )
}
