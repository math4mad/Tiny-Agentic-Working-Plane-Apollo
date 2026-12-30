/**
 * Markdown 样式设置：选择全局 Markdown 渲染预设，并即时预览排版效果。
 */
import { Check } from 'lucide-react'
import { MarkdownView } from '@/components/MarkdownView'
import { useT } from '@/i18n'
import { MARKDOWN_STYLE_PRESET_OPTIONS } from '@/domain/markdownStyle'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { uiActions } from '@/store/uiSlice'
import { cn } from '@/lib/utils'
import { SettingsSection } from './SettingsShared'

/** 预览用的 Markdown 样例，覆盖标题、行内语法、代码块、表格、引用与信息块。 */
const PREVIEW_MARKDOWN = `## Markdown 样式预览
普通段落包含 **粗体**、*斜体*、\`行内代码\` 与 [链接](https://example.com)。

### 三级标题
> 引用块用于强调结论与注意事项。

- 列表项一
- 列表项二

\`\`\`ts
const preset = 'markdown'
\`\`\`

| 元素 | 效果 |
| --- | --- |
| 表格 | 对齐与留白 |

\`\`\`stats
3 | 样式预设
100% | 渲染覆盖
\`\`\``

/** Markdown 样式分区。 */
export function MarkdownSettings() {
  const dispatch = useAppDispatch()
  const markdownStyle = useAppSelector((state) => state.ui.markdownStyle)
  const { t, tText } = useT()

  return (
    <div className="space-y-6">
      <SettingsSection
        title={t('Markdown 样式预设')}
        hint={t(
          '应用于所有 Markdown 渲染（任务备注、评论、Memo、Stage/Research 弹窗与本地 md 文件预览），立即生效并保存在此设备。',
        )}
        scope="device"
      >
        <div className="grid gap-2 sm:grid-cols-3">
          {MARKDOWN_STYLE_PRESET_OPTIONS.map((option) => {
            const active = markdownStyle === option.id
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => dispatch(uiActions.markdownStyleChanged(option.id))}
                className={cn(
                  'flex min-w-0 flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors',
                  active
                    ? 'border-primary/50 bg-primary/5'
                    : 'border-border/80 hover:bg-accent/60',
                )}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="text-[12px] font-medium">{tText(option.label)}</span>
                  {active ? (
                    <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="size-2.5" />
                    </span>
                  ) : (
                    <span className="size-4 shrink-0 rounded-full border border-border" aria-hidden />
                  )}
                </span>
                <span className="text-[11px] leading-relaxed text-muted-foreground">
                  {tText(option.hint)}
                </span>
              </button>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection title={t('预览')} scope="device">
        <div className="rounded-xl border border-border/70 bg-background/60 p-4">
          <MarkdownView markdown={PREVIEW_MARKDOWN} />
        </div>
      </SettingsSection>
    </div>
  )
}
