# Markdown 轻量块级信息呈现（infographic blocks）

`MarkdownView` 在原有标题 / 列表 / 引用 / 表格 / 代码块基础上，识别 4 种 fenced code block info string，把块内纯文本渲染为卡片式信息块：`stats`、`cards`、`callout`、`progress`。

设计目标：借鉴 [infographic-css](https://github.com/geopopos/infographic-css) 的块级版式语汇，但**不引入该 CSS 库、不引入 Font Awesome / Google Fonts、不放开 raw HTML**。渲染仍全部输出 React 元素，沿用 Tailwind 语义令牌（自动适配亮 / 暗色与 4 套 palette）和已有 `lucide-react` 图标。

## 语法

块内按行书写，字段用 `|` 分隔（兼容全角 `｜`），空行忽略。格式错误、未知 info string 或超出上限时**自动回退为普通代码块**，内容不会丢失。

### stats — 统计卡

```text
```stats
87% | 营收增长
500k | 新增用户
4.9 | 用户评分
```
```

每行 `值 | 说明`，1–12 条；自适应网格（窄容器自动折行）。

### cards — 信息卡

```text
```cards
lightbulb | 创新 | 用更少的技术表达更多信息
leaf | 可持续 | 沿用现有主题令牌，暗色也清晰
纯文本卡片 | 第二三字段可省略图标
```
```

每行 `标题 | 正文` 或 `图标 | 标题 | 正文`。图标名白名单（小写 kebab-case）：`lightbulb`、`leaf`、`chart-line`/`chart`、`users`、`star`、`check`、`check-circle`、`flag`、`target`、`zap`、`book-open`/`book`、`code`、`shield`、`clock`、`warning`/`alert`、`info`、`heart`、`rocket`、`layers`；未知图标忽略，不报错。

### callout — 高亮提示

```text
```callout
## 结论
只借鉴版式，不引入原库依赖。
```
```

可选首行 `# 标题`（1–6 级标题语法）作为标题，其余为正文，保留内部换行。无标题时整块为正文。

### progress — 进度条

```text
```progress
测试覆盖 | 80%
文档 | 12.5
```
```

每行 `标签 | 百分比`（可带 `%`），超出 0–100 自动夹取；带 `role="progressbar"` 与 `aria-valuenow`。

## 边界与降级

- 仅前端 `MarkdownView` 生效，覆盖任务备注、Memo/Review/Submission 正文、评论、项目 Overview/README、聊天、RAG 回答等所有复用该组件的展示面。
- 服务端导出 / 公开分享（`documentExport`、`/doc/<token>`、`/share/<token>`、`/content`）不经过 `MarkdownView`，这些内容会按原始围栏代码块展示。
- 上限：单块最多 50 行，列表类最多 12 条（`src/domain/markdownInfographic.ts` 常量）。
- 无 `dangerouslySetInnerHTML`；文本仍走原有行内渲染（粗体 / 斜体 / 行内代码 / 链接）与 `@提及` 高亮。
- 样式全部使用语义令牌：`bg-card`、`bg-muted`、`border-border`、`text-foreground`、`text-muted-foreground`、`bg-primary/10`、`text-primary`，无硬编码浅色、无 hover 位移动画。

## 代码位置

- `src/domain/markdownInfographic.ts`：纯函数解析与类型定义（`parseInfographicBlock`）。
- `src/components/markdown/InfographicBlocks.tsx`：4 类块的 React 渲染与 lucide 图标白名单。
- `src/components/MarkdownView.tsx`：围栏代码块解析 info string 并分派到 `InfographicBlockView`。
- `tests/domain/markdownInfographic.test.ts`：解析正常 / 异常 / 边界 / 回退单测。
