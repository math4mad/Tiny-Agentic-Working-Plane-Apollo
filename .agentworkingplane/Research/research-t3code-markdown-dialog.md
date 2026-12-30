# T3 Code Markdown 浏览弹窗样式调研

- 日期：2026-12-30
- 调研对象：本机 `/Applications/T3 Code (Beta).app`，`package.json` 显示 `t3code@0.1.18`（commit `54edf6af83e7`）
- 关联任务：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/a41c7dae-4306-456d-903e-f4a0ab74e0c9`（Markdown 浏览增强）
- 调研方式：解包 `Contents/Resources/app.asar`，读取客户端产物 `FilePreviewPanel-DbRTZirl.js`、`ChatMarkdown-BcFG7Ecq.js`、`dialog-C3h-9hwO.js` 与 `ownerWindow-CWf0a_dJ.css` 中的 React 组件与编译后 CSS 规则。

## 1. 结论摘要

T3 Code 的 Markdown 浏览体验由三层组成：

1. **文件预览弹层**：Markdown 文件预览复用统一对话框外壳（`dialog-(glass)`、`rounded-2xl`、`max-h-[92vh]`、`p-6` 内边距），内容区在可用宽度内居中阅读，Markdown 渲染列类名为 `mx-auto max-w-4xl px-6`（最大阅读宽度 56rem）。
2. **渲染 / 源码切换**：工具栏提供 `Show rendered markdown` / `Show markdown source`（以及 Mermaid、表格、HTML 类似切换），即同一弹窗内可切换 HTML 渲染视图与原始源码。
3. **Markdown 排版语汇（`.chat-markdown`）**：基于 rem 的清晰标题层级、统一块间距、带边框的代码块、轻分隔表格与 2px 左边框引用；全部使用主题语义变量（`--contrast-foreground`、`--contrast-border`、`--muted`、`--message-surface` 等），自动适配亮暗主题。

本应用采纳的是**版式语汇与交互形态**，不引入 T3 Code 的 Shiki 高亮、Mermaid、KaTeX、脚注等重依赖。

## 2. 观察到的具体样式

### 2.1 弹层与布局

| 项目 | T3 Code 实测值 | 说明 |
| --- | --- | --- |
| 遮罩层 | `fixed inset-0 z-50` | 全屏覆盖，带进出场透明度过渡 |
| 弹层主体 | `dialog-glass rounded-2xl border` | 毛玻璃质感圆角面板，亮暗主题均由 CSS 变量驱动 |
| 弹层尺寸 | 默认 `max-w-lg max-h-full`；媒体弹层 `max-h-[92vh] w-auto max-w-[92vw]`；移动端贴边 | 弹层高度上限 92vh，桌面窄弹窗默认 32rem |
| 内容内边距 | `p-6`，正文顶部在存在 header 时收紧为 `pt-1` | 分区由 header / content / footer 组成 |
| 弹层滚区 | `h-full max-h-[inherit] overflow-auto overscroll-contain rounded-[inherit]` | 滚动限制在弹层内部，带 `overscroll-contain` |
| Markdown 阅读列 | `mx-auto max-w-4xl px-6` | 居中，最大宽度 56rem，左右各 1.5rem 留白 |
| 列表项间距 | 渲染块包在 `pb-5` 容器中，并带 `data-markdown-find-row` | 同时支持页内查找与选区行号定位 |

### 2.2 Markdown 排版（`.chat-markdown`）

| 元素 | T3 Code 实测值 |
| --- | --- |
| 首尾块 | `:first-child { margin-top: 0 }`、`:last-child { margin-bottom: 0 }` |
| 段落 / 列表 / 引用 / 代码块 / 表格 | 上下外边距 `0.65rem` |
| 标题公共 | 颜色 `var(--contrast-foreground)`；外边距 `1.25rem 0 0.5rem`；`font-weight: 600`；`line-height: 1.3` |
| H1 / H2 / H3 | `1.25rem` / `1.125rem` / `1rem` |
| H4 / H5 / H6 | `0.875rem`；H6 使用 `var(--contrast-muted-foreground)` |
| 无序 / 有序列表 | 左内边距 `1.25rem`；`disc` / `decimal`；嵌套 `circle` / `square`，有序嵌套 `lower-alpha` / `lower-roman`；序号 `tabular-nums` |
| 列表项间距 | `li + li { margin-top: 0.25rem }` |
| 引用块 | 左（行内起始）边框 `2px solid color-mix(in srgb, currentColor 35%, transparent)`；左内边距 `0.8rem`；文字继承正文色 |
| 行内代码 | 背景 `color-mix(in srgb, var(--contrast-foreground) 10%, transparent)`；文字 `var(--contrast-foreground)`；圆角 `0.25rem`；内边距 `0.1em 0.35em`；字号 `0.85em`；`box-decoration-break: clone` |
| 加粗 | `font-weight: 700` |
| 代码块 `pre` | 1px 边框 `var(--contrast-border)`；背景 `var(--muted)`；圆角 `0.5rem`；内边距 `0.8rem 0.9rem`；`overflow-x: auto`；细滚动条 |
| 代码块容器 | `chat-markdown-codeblock` 带 header、语言标识、`data-wrap` 换行开关；代码字号取自 `--font-size-code` |
| 表格 | `border-collapse`；宽 100%；字号 `0.875rem`；`th`/`td` 内边距 `0.45rem 0.75rem`，顶部对齐，最大宽 `24rem`，自动换行；表头 `font-weight: 600`、底部 1px 边框；首列去掉左内边距、末列右内边距 `0.4em` |
| 链接 | 使用 `var(--info-foreground)`；悬停为点阵下划线（radial-gradient） |
| 图片 | `display: inline-block` |
| 脚注 | 顶部 1px 分隔线、`0.75rem` 字号、`0.75rem` 上内边距 |

### 2.3 本应用与 T3 Code 的差异

- 本应用 `MarkdownView` 是自研轻量渲染器，只覆盖标题、段落、引用、列表、表格、代码块、行内格式、链接/图片与 4 类 infographic 块；不提供 Shiki 高亮、Mermaid、数学公式与脚注。
- 本应用整体信息密度更高（界面正文约 11–13px，而 T3 Code 基于 16px rem），因此直接照搬 rem 数值会偏大。调研后将 T3 的**比例与留白**转译为独立的 `T3 阅读` 预设（正文 13px，H1 1.25rem / H2 1.125rem / H3 1rem / H4 0.875rem），并保留原有精简排版为默认 `紧凑` 预设。
- T3 Code 的弹层毛玻璃属于其桌面端视觉体系；本应用坚持语义令牌与现有卡片表面，不引入 backdrop-filter / 新依赖。

## 3. 本应用落地决策

1. **Markdown 弹窗全屏**：`Modal` 增加可选 `fullscreenable`，标题栏提供「全屏查看 / 退出全屏」按钮；全屏时面板 `fixed inset-0` 铺满视口，内容区统一滚动，原先的 `62vh` / `66vh` 内层高度上限解除；Esc 在全屏时先退出全屏。`BodyDialog`（Memo / Review / Stage / Research）与 `LocalFilePreviewDialog`（本地 md 文件）启用该能力。
2. **阅读列宽度**：弹窗内 Markdown 内容包装为 `mx-auto w-full max-w-[var(--md-measure)]`，默认 56rem，呼应 T3 Code 的 `max-w-4xl` 居中阅读列。
3. **系统级 Markdown 样式预设**：设置新增「Markdown 样式」分区（偏好分组，设备本地持久化），提供 `紧凑（默认）`、`舒适阅读`、`T3 阅读` 三个预设，通过 `<html data-markdown-style>` 切换 `--md-*` 令牌；设置页带实时预览。规则全部基于语义令牌，自动适配四套调色板、亮暗与高对比模式。
4. **渲染与源码切换**：沿用 `BodyDialog` 已有「渲染 / 原文」切换；本地文件弹窗保持 Markdown 预览与纯文本预览分支，不新增依赖。

## 4. 采纳与未采纳

| 项目 | 决策 | 理由 |
| --- | --- | --- |
| 清晰的 H1–H4 字号层级、1.3 标题行高 | 采纳（T3 预设） | 提升长文档可扫读性 |
| 0.65rem 块间距、标题上留白 | 采纳（T3 预设） | 与紧凑默认形成明显但不突兀的差异 |
| 带边框圆角代码块、0.85em 行内代码 | 采纳（预设令牌） | 纯 CSS 令牌，低成本 |
| 表格单元格 0.45/0.75rem 内边距（内容列最大宽 24rem） | 采纳（令牌化） | 提升表格可读性 |
| 引用块 2px 左边框 + 0.8rem 内边距 | 采纳（令牌化） | 与现有 `border-border` 语义令牌兼容 |
| `max-w-4xl` 居中阅读列 | 采纳（全屏弹窗） | 避免宽屏下长行难以阅读 |
| 全屏切换 | 采纳 | 任务需求 1；采用 lucide `Maximize2` / `Minimize2` |
| Shiki 代码高亮、Mermaid、KaTeX、脚注 | 不采纳 | 避免引入重依赖，保持轻量渲染器 |
| 毛玻璃弹层 `dialog-glass` | 不采纳 | 保持本应用既有卡片表面与语义令牌体系 |
| 点阵下划线链接 | 不采纳 | 与现有链接风格差异过大，保持 `text-primary hover:underline` |

## 5. 验证与代码位置

- `src/domain/markdownStyle.ts`：预设定义与归一化；`tests/domain/markdownStyle.test.ts` 单测。
- `src/index.css`：三套 `--md-*` 预设令牌与全屏内层滚动解除规则。
- `src/components/MarkdownView.tsx`：消费 `--md-*` 令牌渲染标题、行内代码、代码块、表格、引用与列表。
- `src/components/ui/modal.tsx`：`fullscreenable` 全屏切换、Esc 处理与全屏布局。
- `src/components/activity/BodyDialog.tsx`、`src/components/project/LocalFilePreviewDialog.tsx`：启用全屏并应用阅读列宽度。
- `src/components/settings/MarkdownSettings.tsx`：设置页「Markdown 样式」分区与实时预览。
- `docs/markdown-viewer.md`：面向用户与开发者的功能说明与预设令牌表。
