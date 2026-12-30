# 在 Markdown 渲染中引入 infographic-css 可行性研究报告

> 日期：2026-12-30
> 对应任务：`9a4e145b-25c2-475b-aada-ffc5b82d0c5e`（在本应用中 markdown 渲染中引入 infographic-css 可行性）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/9a4e145b-25c2-475b-aada-ffc5b82d0c5e`
> 调研对象：<https://github.com/geopopos/infographic-css>（main @ `4f0f34e`，2024-11-04）
> 仓库现状：`MarkdownView.tsx`（自定义极简 Markdown 渲染器）、`src/index.css`（Tailwind 4 + 语义主题令牌）、`package.json`
> 说明：本报告只做可行性评估与方案设计，未改动产品代码，等待 Human 确认后再决定是否立项 PoC。

---

## 1. 结论摘要

**结论：需求本身可行，且实现成本不高；但不建议直接引入 `infographic-css` 原库，建议只借鉴其块级布局语汇，在现有 `MarkdownView` 内实现零依赖的「infographic 块」。**

| 方案 | 可行性 | 建议 |
| --- | --- | --- |
| A. Markdown 中直接写 HTML + 引入 `infographic.css` | **不可行 / 不推荐**：当前渲染器不解析原始 HTML；放开 HTML 需引入 sanitizer 并扩大 XSS 面 | 放弃 |
| B. 全局 `import 'infographic.css'`，自建语法生成对应 DOM | **技术可行、体验不佳**：原库硬编码浅色、全局类名、依赖 Font Awesome/Inter CDN、仓库无 LICENSE 文件 | 不建议原样引入 |
| C. 借鉴 infographic-css 的块级版式，在 `MarkdownView` 中增加轻量块语法 + 主题化样式（Tailwind 令牌 + lucide-react 图标） | **推荐**：零新依赖、兼容亮/暗色与 4 套调色板、无 CDN、可降级、改动集中在渲染层 | 如同意，先做最小 PoC |

一句话：**「块级信息呈现」的目标用 1 个解析器扩展 + 3~5 个纯展示块就能达到；`infographic-css` 的价值主要是版式参考，而不是作为运行时依赖被引入。**

---

## 2. 调研对象事实核查（infographic-css）

仓库极小（共 4 个跟踪文件，约 10 KB）：

| 文件 | 大小 / 行数 | 说明 |
| --- | --- | --- |
| `infographic.css` | 6.4 KB / 315 行 | 唯一运行时文件；纯 CSS，无 JS |
| `README.md` | 7.7 KB | 组件类名参考；声明 MIT |
| `demo.html` | 4.9 KB | 通过 CDN 引入 Font Awesome 6.4.2 + Google Fonts Inter + 远端 CSS |
| `.gitignore` | 13 B | — |

关键事实：

1. **维护度极低**：1 star、0 fork、无 release、无 package.json / npm 发布、全部提交集中在 2024-11-04 同一天，此后未更新。README 写 MIT，但仓库**没有 `LICENSE` 文件**（raw LICENSE 请求 404）。
2. **提供的是纯类名 CSS，不是 Markdown 语法**：组件全部要求手写 HTML 结构：
   - 容器：`.infographic`
   - 网格：`.info-grid` + `.grid-2/3/4`
   - 统计卡：`.stat-box` / `.info-icon` / `.stat-number` / `.stat-label`
   - 时间线：`.timeline` / `.timeline-item` / `.timeline-content`
   - 进度条 / 对比卡：`.progress-bar` / `.progress-fill` / `.compare-card` / `.compare-title`
   - 对比区：`.comparison-section` / `.comparison-grid` / `.comparison-item` / `.comparison-value` / `.comparison-label` / `.comparison-divider`
   - 信息卡：`.info-card` / `.info-card-icon` / `.info-card-content`
   - 要点列表：`.key-points` / `.key-point-item`
   - 数据高亮：`.data-highlight` / `.highlight-header` / `.highlight-content`
   - 主题色：`.theme-{blue,green,orange,purple,pink,teal,indigo,red}` 与 `.theme-gradient-*`
3. **强假设外部资源**：
   - 图标全部是 `<i class="fas fa-...">`，**没有 Font Awesome 就是空圆/空方块**；库本身不引入 FA，由使用方加载 CDN。
   - `.infographic` 指定 `font-family: 'Inter', ...`，demo 通过 Google Fonts CDN 加载；离线/内网部署会留空或回退系统字体。
4. **硬编码浅色视觉，无主题令牌**：
   - `.infographic`：`background: #fafafa; color: #1a1a1a; padding: 40px; max-width: 1200px;`
   - 卡片固定 `#ffffff` / `#f8f9fa` 背景 + `#1a1a1a`/`#4a4a4a`/`#2c3e50` 文字 + 固定阴影；无 CSS 变量、无 `prefers-color-scheme` / `.dark` 适配。
   - 应用现有 4 套调色板（sand/blue/ocean/ember）+ `.dark` + 高对比模式（`src/index.css`），原样式放进去会在暗色下出现刺眼白卡与深色文字。
5. **全局无前缀类名 + 定宽/大间距**：`.timeline`、`.progress-bar`、`.info-card`、`.grid-2`、`.theme-blue` 等直接进入全局命名空间；`.infographic` 的 40px 内边距、`3em` 数字、卡片 24–32px padding 是按「独立展示页」设计的，嵌入任务详情侧栏、评论区、`ChatTaskPopover`（正文 10.5px）会明显过重。
6. **少量交互/装饰**：`.stat-box:hover` 上浮 5px + 阴影过渡（0.3s）；`.timeline::before` 居中竖线 + 左右交错；`.comparison-divider::after` 用伪元素画 "vs"。在窄容器/移动端需要媒体查询回退（库只在 768px 断点处理）。

---

## 3. 本应用 Markdown 渲染现状

### 3.1 渲染器是自研极简解析器

`src/components/MarkdownView.tsx`（322 行）是唯一前端 Markdown 渲染入口：

- 自研 `parseBlocks()`，支持块类型：`heading | paragraph | quote | list | table | code | hr`（第 13–20 行）。
- 行内仅支持 `**粗体**`、`*斜体*`、`` `代码` ``、图片、链接 + `@提及` 高亮（第 128–201 行）。
- **全部输出 React 元素，明确不使用 `dangerouslySetInnerHTML`**（文件头注释第 4–5 行），用户/Agent 输入不会被当 HTML 执行。
- 代码块解析现状：`line.startsWith('```')` 直接吞掉所有内容，不区分 info string（第 52–62 行）——这正好提供了无冲突的扩展点。
- 表格已原生支持（第 87–97 行），但只是普通表格，无统计卡/信息卡语义。

`package.json` 中**没有任何 Markdown 解析依赖**（无 marked / markdown-it / react-markdown / remark / rehype），继续保持零依赖符合现有架构取向。

### 3.2 改动一处即覆盖所有展示面

`MarkdownView` 被 14 个组件复用：任务备注预览（`TaskNotesField`）、Memo/Review/Submission 正文（`BodyDialog`）、任务评论（`TaskCommentsPanel`）、项目 Overview/README（`OverviewPanel`、`ProjectPanels`）、本地文件预览（`LocalFilePreviewDialog`）、项目聊天（`ChatMessageItem`、`ChatTaskPopover`）、任务表单预览（`TaskFormDialog`）、Project Update（`ProjectPlanningSections`）、Linear 面板（`LinearPanels`）、RAG 回答（`RagPanel`）、编辑器预览（`MarkdownEditor`）。

- 好处：只改 `MarkdownView`（+ 解析纯函数 + 样式）即可让所有 Markdown 场景获得块级呈现。
- 边界：服务端导出/公开分享（`server/documentShare.ts`、`server/share.ts`、`server/content.ts`）使用各自的安全转义 HTML，不经过 `MarkdownView`；这些出口可继续降级为纯文本/普通块，不影响一致性。

### 3.3 现有可用资产

- 语义主题令牌：`bg-card`、`bg-muted`、`border-border`、`text-foreground`、`text-muted-foreground`、`text-primary` 等，自动适配亮/暗色与 4 套 palette。
- `lucide-react` 已在依赖中（`^1.94.0`），可替代 Font Awesome，无外部请求、无版权/CDN 依赖。
- Tailwind 4 的响应式与 `dark:` 变体、`@custom-variant dark` 已配置（`src/index.css` 第 4 行）。
- 面向 Agent 的说明文件 `llms.txt` / docs 可补充块语法示例，便于 Human 与 Agent 共同产出。

---

## 4. 三条实现路径对比

### 方案 A：Markdown 内嵌 HTML + 引入 `infographic.css`（不推荐）

- 当前解析器会把 `<div class="infographic">` 当普通段落文本渲染（React 转义），完全无效。
- 要支持必须引入 `rehype-raw`/`html-react-parser` + `DOMPurify`/`rehype-sanitize` 或自写白名单，把「纯 React 元素、不执行用户 HTML」的架构承诺改为「解析并净化 HTML」。
- 任务评论、Memo、Agent 输出都能写 Markdown；开放 raw HTML 意味着持续维护 sanitizer 白名单与 XSS 回归测试，**复杂度上升明显，与任务「不要使用非常复杂的技术」相悖**。

### 方案 B：原样引入 `infographic.css` + 新语法生成对应 DOM（技术可行，不推荐）

- 可行性：把 315 行 CSS vendored 进仓库（需自行补 LICENSE 声明 / 注明来源与版本），在 `MarkdownView` 里解析新语法输出 `.infographic > .info-grid > .stat-box` 等结构即可。无 JS、无构建步骤，纯技术上简单。
- 但会同时引入：
  1. **主题冲突**：硬编码白底黑字，暗色模式/4 套 palette 下需额外写一层覆盖 CSS，覆盖成本接近重写样式；
  2. **全局类名污染**：`.timeline`、`.progress-bar`、`.theme-blue` 等无前缀，与未来组件/Tailwind 类名存在冲突风险（当前 grep 未发现冲突，但不可控）；
  3. **外部资源依赖**：Font Awesome 图标与 Inter 字体需要 CDN（违背自托管/离线友好），或额外引入两套资源；
  4. **尺寸不适配嵌入场景**：40px padding、`3em` 数字、1200px 定宽不适合侧栏/评论区/聊天浮层；
  5. **维护风险**：上游 2024-11 后停更、无 LICENSE 文件、1 star，后续只能自行 fork 维护。

### 方案 C：借鉴版式 + 自研轻量块语法（推荐）

- 零新增依赖：不引入 CSS 库、不需要 Font Awesome/Google Fonts，图标用已有 `lucide-react`。
- 在 `parseBlocks()` 中识别少量 fenced info string（例如 ` ```stats ` / ` ```cards ` / ` ```callout ` / ` ```progress `），解析为纯数据块；未知或格式错误时**回退为普通代码块**，保证旧内容与不支持出口可读。
- 渲染为语义化 React 元素（如 `<dl>` / `<ul>` / `<section aria-label>` / `<div role="progressbar">`），样式全部用现有 Tailwind 令牌与响应式网格，自动适配亮/暗色、palette、高对比。
- 解析逻辑抽成纯函数（可单测），`MarkdownView` 只增加一个 `switch` 分支；不触碰 GraphQL/MCP/存储/任务模型。

---

## 5. 推荐方案设计（最小切片）

### 5.1 块语法建议

选择 **fenced code block info string** 而不是 `:::` 容器或 HTML：

- 现有代码块解析从 ` ``` ` 开始到下一个 ` ``` ` 结束，扩展捕获首行 info string 即可，不与标题/引用/表格/列表冲突；
- Human 与 LLM/Agent 都熟悉围栏代码块，容易生成与修复；
- 原生 Markdown 渲染器/外部平台会把它当普通代码块展示，降级自然。

语法示意（内容为逐行 `|` 分隔，空行忽略）：

```text
```stats
87% | 营收增长
500k | 新增用户
4.9 | 用户评分
```

```cards
lightbulb | 创新 | 用更少的技术表达更多信息
leaf | 可持续 | 沿用现有主题令牌，暗色也清晰
```

```callout
## 结论
只借鉴版式，不引入原库依赖。
```

```progress
测试覆盖 | 80%
```
```

对应块类型与版式（均来自 infographic-css 中适合嵌入的部分）：

| 语法 | 视觉 | 说明 |
| --- | --- | --- |
| `stats` | 自适应 `auto-fit minmax(140px, 1fr)` 卡片网格，大号数字 + 说明 | 对应 `.stat-box`；数字用 `tabular-nums`，不强制 `3em`，随容器字号缩放 |
| `cards` | 图标 + 标题 + 正文卡片，1–3 列自适应 | 对应 `.info-card` + `.info-grid`；图标名映射 lucide-react，未匹配时回退为圆点/无图标 |
| `callout` | 左侧强调边 + 标题 + 正文，内部仍走 `renderInline` 支持粗体/链接/提及 | 对应 `.data-highlight` / `.key-points`；首行 `## ` 或 `!标题` 可选 |
| `progress` | 标签 + 进度条 + 百分比，`role="progressbar"` 带 `aria-valuenow` | 对应 `.progress-bar` / `.compare-card`；百分比限制 0–100 |
| `timeline`（可选，PoC 后再定） | 单列左侧竖线时间线，不做左右交错 | 窄侧栏更稳，避免 `.timeline::before` 居中布局在 320px 宽浮层错位 |

不建议纳入最小切片的原库特性：`.comparison-divider` 伪元素 "vs"、hover 上浮动效（`prefers-reduced-motion` 下也应关闭）、固定 1200px 容器与 40px 留白、`theme-gradient-*`（与现有 palette 体系重叠且对比度难控）。

### 5.2 代码落点（预估）

- `src/domain/markdownInfographic.ts`（新增，纯函数）：
  - `parseInfographicBlock(infoString, lines)` → 判别联合类型或 `null`；
  - 校验行数/分隔符/百分比范围；异常返回 `null` 让调用方回退代码块。
- `src/components/MarkdownView.tsx`：
  - `Block` 联合类型增加 `infographic`（或按子类型拆分）；
  - 代码块分支读取 info string；命中已知类型走新渲染分支；渲染函数保持 React 元素，不新增 HTML 注入。
- `src/components/markdown/InfographicBlocks.tsx`（新增，可选拆分）：`StatsBlock` / `CardsBlock` / `CalloutBlock` / `ProgressBlock`，纯展示、无状态。
- 样式优先用 Tailwind class（必要时在 `src/index.css` 增加少量 `.md-info-*` 组件类，使用语义令牌，不引入外部字体/图标）。
- `tests/domain/markdownInfographic.test.ts`（或现有测试目录对应位置）：解析正常/异常/边界、回退代码块、百分比夹取。
- 文档：在 `llms.txt` / 相关 Markdown 使用说明补一节语法示例，方便 Agent 写任务备注与 Research 报告。

**不改动**：GraphQL schema、MCP operations、server 存储、任务状态机、导出/分享端点。

### 5.3 成本估算

| 项 | 估算 |
| --- | --- |
| 解析纯函数 + 单测 | ~0.5 天 |
| 4 类块组件 + 主题化样式 + 响应式/暗色检查 | ~0.5 天 |
| 文档/示例 + 人工验收（含窄容器、暗色、移动端） | ~0.5 天 |
| **合计（最小 PoC）** | **约 0.5–1 人天，0 新依赖** |
| 若强行采用方案 B（vendored 原库 + 覆盖主题 + 许可证声明） | 额外 0.5 天以上，且后续维护成本更高 |

---

## 6. 风险与边界

1. **安全**：保持「React 元素渲染、不执行用户 HTML」即可延续现有安全模型；块内容只作为文本/结构化字段进入组件，不拼接 HTML 字符串。建议对单个块行数设上限（例如 50 行），避免超长内容撑爆布局，但不影响普通代码块。
2. **降级**：服务端 `documentExport`、公开分享页、`/content` 等不经过 `MarkdownView`，会显示原始围栏代码；这属于可接受降级，若未来需要导出保留样式需另行设计。
3. **可访问性**：统计/卡片使用语义列表或 `<dl>`；进度条带 `role="progressbar"` 与 `aria-valuemin/max/now`；颜色不作为唯一信息载体（标签文字始终存在）；暗色与高对比令牌沿用现有体系。
4. **窄容器适配**：`ChatTaskPopover`（10.5px 正文）、侧栏、移动端宽度有限，网格使用 `auto-fit minmax()` 自动折行，卡片内边距用相对紧凑值（如 12–16px），不采用原库 24–32px padding 与 40px 外容器留白。
5. **作者体验与兼容**：`:::` 或自定义 HTML 在外部工具中不可读，围栏代码块是兼容性最好的载体；解析失败时回退代码块，不丢内容、不报错。
6. **供应链/许可**：方案 C 不复制原库代码，仅借鉴通用版式思路，不引入来源与许可不确定性；若 Human 仍希望与原库视觉完全一致，再单独评估 vendoring 与 MIT 声明缺失问题。
7. **不夸大收益**：infographic-css 解决的是「版式美观」，不改变 Markdown 内容结构；已有 Markdown 表格/列表可覆盖部分需求，PoC 价值主要体现在统计卡、信息卡与高亮提示三类高频块级表达。

---

## 7. 评估结论与下一步建议

- **可行性判断：可行（条件：不直接依赖原库，改为轻量自研块 + 主题化样式）。**
- 建议下一步（需 Human 同意后立项）：
  1. 只实现最小 PoC：`stats` / `cards` / `callout` / `progress` 四类块 + 异常回退 + 单测；
  2. 验收场景：任务备注、Memo 正文、项目 README、暗色模式 + sand/blue/ocean/ember 调色板、窄屏/聊天气泡；
  3. 若 PoC 反馈良好，再决定是否补 `timeline`、是否在 `llms.txt` 中向 Agent 推广写法、是否扩展到导出/分享端点。
- 若 Human 明确要求「必须使用 geopopos/infographic-css 原样式」，则退回方案 B 做小规模验证，但需接受全局样式覆盖、Font Awesome/Inter 资源引入及许可证文件缺失三点额外成本。

---

## 8. 证据索引

- `src/components/MarkdownView.tsx`：第 4–5 行（不用 `dangerouslySetInnerHTML`）、第 13–20 行（Block 类型）、第 52–62 行（代码块解析）、第 87–97 行（表格）、第 128–201 行（行内渲染）、第 212–322 行（React 渲染）。
- `src/components/MarkdownEditor.tsx`：第 7、199 行（预览复用 `MarkdownView`）。
- `src/index.css`：第 1–4 行（Tailwind 4 与 dark variant）、第 11 行起（语义令牌）、第 54 行起（暗色）、第 124/183/242 行起（blue/ocean/ember 调色板）、高对比模式。
- `package.json`：dependencies 无 Markdown 解析库；含 `lucide-react`、`tailwindcss`。
- `src/components/*`：`MarkdownView` 的 14 处调用点（见 3.2）。
- `server/documentShare.ts`、`server/share.ts`、`server/content.ts`：服务端独立转义渲染，不经过 `MarkdownView`。
- GitHub `geopopos/infographic-css`：tree（`README.md` 7710B、`demo.html` 4891B、`infographic.css` 6399B/315 行、`.gitignore`）；commits 全部为 2024-11-04；raw `LICENSE` 返回 404。
