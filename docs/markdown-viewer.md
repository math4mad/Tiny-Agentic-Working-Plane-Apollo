# Markdown 浏览增强：全屏、阅读列与样式预设

本文记录 Markdown 浏览弹窗的全屏能力、T3 Code 样式调研结论与系统级 Markdown 样式预设。完整调研过程见 `.agentworkingplane/Research/research-t3code-markdown-dialog.md`。

## 1. Markdown 弹窗全屏

- `Modal` 新增可选属性 `fullscreenable`；启用后标题栏显示全屏切换按钮（`Maximize2` / `Minimize2`）。
- 进入全屏后面板 `fixed inset-0` 铺满视口，标题栏与页脚固定，内容区统一滚动；`Esc` 先退出全屏，再按一次才关闭弹窗。
- 以下 Markdown 阅读弹窗启用全屏：
  - `BodyDialog`：Memo、Review、Stage、Research 正文查看。
  - `LocalFilePreviewDialog`：本地 Markdown 文件预览。
- 弹窗内容居中为阅读列，最大宽度取自 `--md-measure`（默认 56rem），对应 T3 Code 文件预览的 `max-w-4xl` 阅读列。
- 原本限制在弹窗内滚动的 `62vh` / `66vh` 区域在 `data-fullscreen="true"` 下由 `[data-modal-scroll="true"]` 规则解除高度限制，避免嵌套滚动。

## 2. 系统级 Markdown 样式预设

入口：**设置 → 偏好 → Markdown 样式**（设备本地持久化，键名 `working-plane.markdown-style`）。

| 预设 | 定位 | 正文 | 块间距 | H1 / H2 / H3 / H4 | 代码块 | 表格 |
| --- | --- | --- | --- | --- | --- | --- |
| `compact` 紧凑（默认） | 沿用原有高密度工作台排版 | 12.5px / 1.25rem | 0.5rem | 18 / 15 / 13.5 / 12.5px | 11px，无边框，圆角 0.375rem | 11.5px，单元内边距 0.5rem × 0.25rem |
| `comfortable` 舒适阅读 | 长备忘录与项目文档 | 13.5px / 1.375rem | 0.625rem | 20 / 16.5 / 14.5 / 13.5px | 12px，带边框，圆角 0.5rem | 12.5px，单元内边距 0.6rem × 0.35rem |
| `t3` T3 阅读 | 参考 T3 Code 0.1.18 `.chat-markdown` | 13px / 1.6 | 0.65rem | 1.25 / 1.125 / 1 / 0.875rem（行高 1.3） | 12px，内边距 0.9rem × 0.8rem，圆角 0.5rem | 12px，单元内边距 0.75rem × 0.45rem |

三种预设共享的令牌化样式：

- 引用块：左边框宽度 `--md-quote-border`（2px），左内边距 `--md-quote-padding`（0.625 / 0.75 / 0.8rem）。
- 列表：左内边距 `--md-list-padding`（1 / 1.125 / 1.25rem），项间距 `--md-list-gap`（0.125 / 0.2 / 0.25rem）。
- 行内代码：字号、内边距由 `--md-inline-code-*` 控制；T3 预设为 `0.85em` / `0.35em` / `0.1em`。
- 标题额外上留白：`--md-heading-top-gap`（T3 预设为 0.6rem，呼应 `1.25rem` 标题上外边距与 `0.65rem` 块间距的差额）。
- 全部颜色使用 `--border`、`--muted`、`--foreground` 等语义令牌；预设自动适配亮暗主题、四套调色板和对比度模式，不引入外部字体、CSS 或图标依赖。

设置页提供实时预览（标题、行内语法、列表、引用、代码块、表格、infographic stats）。

## 3. T3 Code 调研摘要

调研自本机 T3 Code 0.1.18（commit `54edf6af83e7`）客户端产物：

- 文件预览面板：`apps/server/dist/client/assets/FilePreviewPanel-*.js`；Markdown 渲染列 `mx-auto max-w-4xl px-6`，工具栏在「Show rendered markdown / Show markdown source」之间切换。
- 渲染排版：`ChatMarkdown-*.js` 与 `ownerWindow-*.css` 的 `.chat-markdown*` 规则——标题 `1.25 / 1.125 / 1 / 0.875rem`、行高 1.3、标题外边距 `1.25rem 0 0.5rem`；块间距 `0.65rem`；代码块 `border + var(--muted) + 0.5rem 圆角 + 0.8rem 0.9rem 内边距`；表格 `0.875rem`、单元格 `0.45rem 0.75rem`；引用 `2px` 左边框 + `0.8rem` 内边距。
- 弹层：`dialog-*.js` 的圆角玻璃面板、`max-h-[92vh]` 与 `p-6` 内边距。

采纳版式语汇与全屏/阅读列形态；不引入 Shiki、Mermaid、KaTeX、脚注或毛玻璃，保持 `MarkdownView` 轻量与语义令牌体系。

## 4. 代码位置与验证

- 预设定义：`src/domain/markdownStyle.ts`；单测 `tests/domain/markdownStyle.test.ts`。
- 预设令牌：`src/index.css`（`data-markdown-style` + `--md-*`）。
- 渲染消费：`src/components/MarkdownView.tsx`。
- 全屏弹窗：`src/components/ui/modal.tsx`、`src/components/activity/BodyDialog.tsx`、`src/components/project/LocalFilePreviewDialog.tsx`。
- 设置界面：`src/components/settings/MarkdownSettings.tsx`、`src/components/settings/registry.ts`、`src/components/settings/SettingsPanel.tsx`。
- 状态与持久化：`src/store/uiSlice.ts`、`src/hooks/useAppearance.ts`。

本地验证：`pnpm check`（typecheck、lint、vitest、runtime data check）。
