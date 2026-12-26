/**
 * 快速添加任务弹窗的受控字段控件（下拉外壳 / 标签 Chip 输入）。
 */
import { useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, Plus, X } from 'lucide-react'
import { DEFAULT_TAGS, normalizeTag, tagMeta } from '@/domain/tags'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppSelector } from '@/store/hooks'
import { selectAllTasks } from '@/store/todoSelectors'

/** 统一的下拉框外壳：隐藏原生双箭头，改用明确的向下箭头与可选前置图标。 */
export function SelectControl({
  value,
  onChange,
  ariaLabel,
  leading,
  title,
  children,
}: {
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  leading?: ReactNode
  title?: string
  children: ReactNode
}) {
  return (
    <div className="relative min-w-0" title={title}>
      {leading !== undefined && (
        <span className="pointer-events-none absolute top-1/2 left-2.5 flex -translate-y-1/2 items-center">
          {leading}
        </span>
      )}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={ariaLabel}
        className={cn(
          'h-9 w-full appearance-none rounded-lg border border-border/70 bg-background/75 pr-8 text-[12.5px] text-foreground shadow-xs transition-colors hover:border-border focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none',
          leading !== undefined ? 'pl-8' : 'pl-2.5',
        )}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
    </div>
  )
}

/** 快速添加的标签输入：胶囊 Chip + 回车 / 逗号确认 + 已有标签建议。 */
export function QuickTagInput({
  tags,
  onChange,
}: {
  tags: string[]
  onChange: (tags: string[]) => void
}) {
  const { t } = useT()
  const allTasks = useAppSelector(selectAllTasks)
  const [draft, setDraft] = useState('')

  const suggestions = useMemo(() => {
    const seen = new Set(tags.map((tag) => tag.toLowerCase()))
    const options: Array<{ name: string; emoji: string }> = []
    for (const tag of DEFAULT_TAGS) {
      if (seen.has(tag.name.toLowerCase())) continue
      seen.add(tag.name.toLowerCase())
      options.push({ name: tag.name, emoji: tag.emoji })
    }
    for (const task of allTasks) {
      for (const name of task.tags) {
        if (seen.has(name.toLowerCase())) continue
        seen.add(name.toLowerCase())
        options.push({ name, emoji: tagMeta(name)?.emoji ?? '🏷️' })
      }
    }
    return options.slice(0, 8)
  }, [allTasks, tags])

  const addTags = (raw: string): void => {
    const pieces = raw
      .split(/[,，]/)
      .map(normalizeTag)
      .filter((piece) => piece.length > 0)
    if (pieces.length === 0) return
    const next = [...tags]
    for (const piece of pieces) {
      if (!next.some((tag) => tag.toLowerCase() === piece.toLowerCase())) next.push(piece)
    }
    onChange(next)
    setDraft('')
  }

  const removeTag = (name: string): void => {
    onChange(tags.filter((tag) => tag !== name))
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-9 w-full flex-wrap items-center gap-1 rounded-lg border border-border/70 bg-background/75 px-2 py-1 shadow-xs transition-colors focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/40">
        {tags.map((tag) => {
          const meta = tagMeta(tag)
          return (
            <span
              key={tag}
              className="inline-flex h-5 max-w-full items-center gap-1 rounded-md bg-primary/10 px-1.5 text-[11px] text-foreground"
            >
              <span className="shrink-0 text-[10px] leading-none">{meta?.emoji ?? '🏷️'}</span>
              <span className="truncate">{tag}</span>
              <button
                type="button"
                aria-label={t('移除标签 {{tag}}', { tag })}
                onClick={() => removeTag(tag)}
                className="ml-0.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </span>
          )
        })}
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft.trim().length > 0) addTags(draft)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
              event.preventDefault()
              if (draft.trim().length > 0) addTags(draft)
              return
            }
            if (event.key === 'Backspace' && draft.length === 0 && tags.length > 0) {
              event.preventDefault()
              onChange(tags.slice(0, -1))
            }
          }}
          placeholder={tags.length === 0 ? t('输入标签后按回车或逗号') : t('添加标签…')}
          aria-label={t('标签')}
          className="h-6 min-w-24 flex-1 bg-transparent px-0.5 text-[12px] outline-none placeholder:text-muted-foreground/60"
        />
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {suggestions.map((option) => (
            <button
              key={option.name}
              type="button"
              onClick={() => addTags(option.name)}
              className="inline-flex h-5 items-center gap-1 rounded-md border border-border/60 bg-background/45 px-1.5 text-[10px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              <Plus className="size-2.5" />
              <span className="leading-none">{option.emoji}</span>
              {option.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

