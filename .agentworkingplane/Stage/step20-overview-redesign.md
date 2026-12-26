# Step 20：Overview 重构（Jira 风格项目总览 + 可编辑概览文字）

> 日期：2026-12-25
> 对应任务：`9fe75693-8850-4496-9da2-a7834f57bf13`（Overview 重构）
> 参考截图：任务 notes 中的 Jira 项目摘要页（`/attachments/19f4d2b5-36a9-4458-b870-989f924e3a3c`）
> 需求：参照截图实现 Overview；原有 README 成为总览的一部分；新增一个 section 容纳文字。

## 1. 实现概览

项目 Overview 页签由原先单一 README 面板重构为 **Jira 风格项目总览仪表盘**，并保留 / 整合 README：

1. **顶部 KPI 卡片（4 个）**
   - 过去 7 天内：`N 项已完成`（completedAt ≥ now-7d）、`N 项已更新`（updatedAt ≥ now-7d）、`N 项已创建`（createdAt ≥ now-7d）；
   - 未来 7 天内：`N 项即将到期`（未完成且 dueDate 在 today..today+7）。
2. **状态概述**：纯 CSS `conic-gradient` 环形图 + 中心总数「工作项总计」；图例按状态（待办 / 进行中 / 待评审 / 已完成）显示颜色与数量；「查看所有工作项」切换到 Board 页签。
3. **近期动态**：从当前项目任务的创建 / 更新 / 完成记录生成时间线（最多 12 条），按日期分组（如 `2026年12月25日 星期五`），显示操作者（来自 workspace users，未知显示「成员」）、动作、任务标题 + 状态徽标、相对时间（`刚刚 / N 分钟前 / N 天前` 等，`Intl.RelativeTimeFormat`）；点击任务标题打开右侧 TaskDetail（Overview 页签加入 TaskDetail 条件）。
4. **优先级细分**：高 / 中 / 低优先级竖向柱状图（高度按最大数量归一化，使用 `PRIORITY_META` 颜色），带网格参考线、标签与数量。
5. **工作类型**：按每个工作项的首个标签归类（无标签归入「未分类」），横向占比条 + 百分比（合计 100%），最多展示前 5 个标签 + 未分类；「查看所有工作项」切换到 List 页签。
6. **项目概览文字（新增 section）**：可编辑 Markdown 卡片，展示态用 `MarkdownView`，编辑态用 `MarkdownEditor`（编辑 → 保存 / 取消），保存调用 GraphQL `updateProjectOverview` 持久化到 `projects.json` 并更新 Redux；空态提供引导文案。
7. **README 卡片**：原 README 面板成为 Overview 下方卡片，保留加载 / 刷新 / 缺失提示与 `MarkdownView` 渲染；与「项目概览文字」并排展示。

## 2. 后端 / GraphQL / MCP 改动

| 文件 | 改动 |
| --- | --- |
| `src/domain/workspace.ts` | `Project` 增加 `overview: string`（Overview 概览文字 Markdown） |
| `server/workspaceOrg.ts` | 种子 / 新建项目补 `overview: ''`；`normalizeProject` 兼容旧 `projects.json` 缺失 overview；新增 `updateProjectOverview(projectId, overview)`（trim、≤20000 字符、项目不存在报错、`enqueue` 串行写回） |
| `server/graphql/schema.ts` | `Project.overview: String!`；`Mutation.updateProjectOverview(projectId: ID!, overview: String!): Project!` |
| `server/graphql/resolvers.ts` | `updateProjectOverview` 需要 `WORKSPACE_WRITE`，成功后 `publishWorkspaceOrgChange()` 实时同步给同工作区成员 |
| `src/apollo/workspaceOrgGraphql.ts` | `ProjectFields` 增加 `overview`；新增 `UPDATE_PROJECT_OVERVIEW_MUTATION` |
| `src/api/workspaceOrg.ts` | 新增 `updateProjectOverview(projectId, overview)` |
| `src/store/workspaceSlice.ts` | 新增 `projectOverviewUpdated` reducer，保存成功后立即更新本地 Redux |
| `mcp/schema.graphql` | 原子重生成（含 `overview` 与 `updateProjectOverview`） |
| `mcp/operations/UpdateProjectOverview.graphql`（新增） | MCP 工具 `UpdateProjectOverview(projectId, overview)` |
| `mcp/README.md` | 工具表补充 `UpdateProjectOverview` |

## 3. 前端改动

- `src/components/project/OverviewPanel.tsx`（新增）：完整 Overview 仪表盘实现（KPI / 状态环形图 / 近期动态 / 优先级柱状图 / 工作类型 / 概览文字编辑 / README）。
- `src/routes/ProjectPage.tsx`：Overview 页签渲染 `<OverviewPanel project onSwitchTab onOpenTask />`；TaskDetail 右侧面板显示条件加入 `overview`。
- `src/i18n/translations.ts`：新增 Overview 全部中文文案的英文翻译（过去/未来 7 天、状态概述、近期动态、优先级细分、工作类型、项目概览文字等）。
- 原 `ProjectPanels.ReadmePanel` 保留导出（不再被 ProjectPage 使用），`TimelinePanel` 等继续复用 `PanelShell`。

## 4. 改动文件（14 个）

`src/domain/workspace.ts`、`server/workspaceOrg.ts`、`server/graphql/schema.ts`、`server/graphql/resolvers.ts`、`src/apollo/workspaceOrgGraphql.ts`、`src/api/workspaceOrg.ts`、`src/store/workspaceSlice.ts`、`src/components/project/OverviewPanel.tsx`、`src/routes/ProjectPage.tsx`、`src/i18n/translations.ts`、`mcp/schema.graphql`、`mcp/operations/UpdateProjectOverview.graphql`、`mcp/README.md`、`docs/step20-overview-redesign.md`。

## 5. 验证记录（2026-12-25）

- `pnpm typecheck` 通过；`pnpm build` 通过（Web + 服务端 bundle）；Apollo MCP Server 热加载新增 `UpdateProjectOverview` 工具。
- Playwright 无头浏览器端到端（临时 HOME / WORKING_PLANE_ROOT，生产 dist，4210 端口，zh-CN，1600×1100）全部通过，无 console error / warning / pageerror：
  - 创建 4 个测试任务（高/中/低优先级、Feature/Research/Design 标签、一个已完成、一个 Pending、一个未来 3 天到期、一个更新过）后打开项目 Overview：
    - KPI 显示 `1 项已完成`、`4 项已更新`、`4 项已创建`、`1 项即将到期`；
    - 「状态概述」环形图总数 4，图例包含 待办: 3 / 已完成: 1；
    - 「近期动态」包含 创建了 / 完成了 / 更新了 事件并显示日期分组；
    - 「优先级细分」显示高/中/低三柱与数量 1 / 2 / 1；
    - 「工作类型」显示 Feature / Research / Design / 未分类 四类各 25%；
    - 「README」卡片渲染临时根目录 README 标题与正文。
  - 「项目概览文字」：点击「编辑」输入 Markdown `## 项目定位 ...` → 点击「保存」→ 页面渲染标题与列表 → GraphQL `workspaceOrg.projects[0].overview` 持久化一致 → 刷新页面仍存在；再次编辑后点击「取消」不保存。
  - 点击「查看所有工作项」切换到 Board 页签（URL `tab=board`）；点击近期动态中的任务打开 TaskDetail（`#task-notes` 存在）。
  - 截图核对：4 KPI + 2×2 仪表盘（环形图 / 动态 / 优先级柱状图 / 工作类型）+ 项目概览文字 + README 布局与参考图一致。
- 主服务（4000）重启加载新 schema；测试使用临时数据目录与进程并已清理，未改动正式工作区数据。
