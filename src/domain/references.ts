/**
 * References 参考资料的领域元数据与输入辅助函数。
 */
import type {
  ReferenceCategory,
  ReferenceStatus,
} from '../shared/referencesApi'

/** 分类元数据（值、中文标签、徽标配色）。 */
export const REFERENCE_CATEGORY_OPTIONS: ReadonlyArray<{
  value: ReferenceCategory
  label: string
  badgeClass: string
}> = [
  {
    value: 'article',
    label: '网页 / 文章',
    badgeClass: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  },
  {
    value: 'book',
    label: '书籍',
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  },
  {
    value: 'tool',
    label: '工具 / 文档',
    badgeClass: 'bg-violet-500/10 text-violet-700 dark:text-violet-400',
  },
  {
    value: 'case',
    label: '竞品 / 案例',
    badgeClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  },
  {
    value: 'other',
    label: '其他',
    badgeClass: 'bg-muted text-muted-foreground',
  },
]

/** 状态元数据。 */
export const REFERENCE_STATUS_OPTIONS: ReadonlyArray<{
  value: ReferenceStatus
  label: string
  badgeClass: string
}> = [
  {
    value: 'unread',
    label: '待读',
    badgeClass: 'border-border/80 text-muted-foreground',
  },
  {
    value: 'reading',
    label: '在读',
    badgeClass: 'border-sky-500/30 bg-sky-500/5 text-sky-700 dark:text-sky-400',
  },
  {
    value: 'read',
    label: '已读',
    badgeClass: 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400',
  },
  {
    value: 'core',
    label: '核心参考',
    badgeClass: 'border-primary/35 bg-primary/8 text-primary',
  },
]

/** 是否 http / https 链接（用于渲染可点击链接）。 */
export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim())
}

/** 把逗号 / 空白 / 中文顿号分隔的标签输入解析为去重数组。 */
export function parseTagInput(raw: string): string[] {
  const seen = new Set<string>()
  const tags: string[] = []
  for (const part of raw.split(/[,，、\s]+/)) {
    const tag = part.trim().replace(/^#/, '')
    if (tag.length === 0) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(tag.slice(0, 40))
    if (tags.length >= 20) break
  }
  return tags
}

/** 把标签数组格式化为输入框文本。 */
export function formatTagInput(tags: readonly string[]): string {
  return tags.join(' ')
}
