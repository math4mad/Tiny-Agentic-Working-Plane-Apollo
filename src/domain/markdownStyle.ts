/**
 * Markdown 浏览样式预设（前端设备偏好）。
 *
 * 预设本身只保存 id；具体的字号、行距、间距与区块令牌定义在
 * `src/index.css` 的 `--md-*` 变量中，由 `<html data-markdown-style="...">` 切换。
 * 这样 MarkdownView 无需知道当前预设，也能让所有展示面（弹窗、评论、笔记、聊天）一致生效。
 */

/** 可选的 Markdown 样式预设 id。 */
export const MARKDOWN_STYLE_PRESETS = ['compact', 'comfortable', 't3'] as const

/** Markdown 样式预设。 */
export type MarkdownStylePreset = (typeof MARKDOWN_STYLE_PRESETS)[number]

/** 默认预设：沿用工作台原有紧凑排版。 */
export const DEFAULT_MARKDOWN_STYLE: MarkdownStylePreset = 'compact'

/** 单个预设的展示元数据（label / hint 通过 tText 翻译）。 */
export interface MarkdownStylePresetOption {
  id: MarkdownStylePreset
  label: string
  hint: string
}

/** 设置面板展示顺序与说明。 */
export const MARKDOWN_STYLE_PRESET_OPTIONS: ReadonlyArray<MarkdownStylePresetOption> = [
  {
    id: 'compact',
    label: '紧凑（默认）',
    hint: '沿用小字号高密度排版，适合任务备注、评论与聊天。',
  },
  {
    id: 'comfortable',
    label: '舒适阅读',
    hint: '更大的正文字号与行距，适合长备忘录与项目文档。',
  },
  {
    id: 't3',
    label: 'T3 阅读',
    hint: '参考 T3 Code 的 Markdown 排版：清晰标题层级、留白代码块、表格与引用。',
  },
]

/** 把未知输入归一化为合法预设，非法值回退默认。 */
export function normalizeMarkdownStyle(value: unknown): MarkdownStylePreset {
  return typeof value === 'string' && (MARKDOWN_STYLE_PRESETS as readonly string[]).includes(value)
    ? (value as MarkdownStylePreset)
    : DEFAULT_MARKDOWN_STYLE
}
