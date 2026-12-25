# Step 19：项目日历视图（Calendar 页签）

> 日期：2026-12-25
> 对应任务：`f2953071-4799-4627-8a41-b2efa15bdfa2`（创建日历视图）
> 参考截图：任务 notes 中的 Jira 项目日历视图（`/attachments/0a9cfcde-2010-4364-85ab-b924d4c094ec`）

## 1. 实现概览

项目页签新增 **Calendar 日历**（`calendar`），按工作周（周一至周五，5 列）展示当前月份任务到期日；右侧附带 **未安排的工作** 面板，支持通过拖拽为任务设置 / 修改 / 清除到期日。整体布局与交互参照 Jira 项目日历截图。

## 2. 功能细节

### 月历网格（周一至周五）
- 纯日期工具 `src/domain/calendar.ts` 的 `buildWorkweekGrid(year, month)`：
  - 从月初所在周的周一开始，生成覆盖整月的 5 列工作周网格；
  - 月初落在周六 / 周日时自动跳到下周一，避免出现整周没有当月日期的空行；
  - 保留相邻月份工作日（如 2026-12 网格为 11-30 至 2027-01-01，与截图一致）；
  - 单元格带 `data-date="YYYY-MM-DD"` 便于测试与交互定位。
- 每个日期格：日期数字（今天高亮 + 「今天」标记，非本月日期淡化）；显示当日任务卡片（含已完成任务，已完成显示删除线与勾选状态）。
- 任务卡片：复选框切换完成 / 未完成；点击卡片在右侧打开 `TaskDetail`（Calendar 页签加入 ProjectPage 的详情面板条件）；支持右键 `TaskContextMenu`；可拖拽到其他日期改期。
- 工具条：搜索日历任务（按标题 / 备注 / 标签过滤）、`今天` 按钮、上/下月切换、月份标题（`Intl.DateTimeFormat` 本地化）；关闭未安排面板后可通过「未安排的工作」按钮重新展开。

### 未安排的工作面板
- 来源：当前项目 `dueDate === null && status !== 'completed'` 的任务（含 Pending 暂缓任务），按 `sortTasks` 排序；支持关键词搜索。
- 空状态：「所有工作都已安排妥当」+ 拖回提示（与参考图一致）。
- 拖拽：
  - 从未安排面板拖到日期格 → 设置 `dueDate`；若任务 `bucket === 'pending'` 同时恢复为 `today`（目标为今天）或 `inbox`，避免 Pending 归一化清空到期日；
  - 日期格之间拖拽 → 修改 `dueDate`；
  - 从日期格拖回未安排面板 → 清空 `dueDate`。
- 所有写入复用 Redux `todoActions.updateRequested` → 现有 `updateTask`（含版本冲突自动刷新重试与错误横幅）。

### 页签配置与迁移
- `src/domain/projectTabs.ts`：`PROJECT_TAB_IDS` 增加 `calendar`；`DEFAULT_PROJECT_TABS` 为 `overview / board / calendar / attachments`。
- `src/components/project/projectTabMeta.ts`：新增「Calendar 日历」元数据（`CalendarDays` 图标，提示「按月查看任务到期日，拖拽安排日期」）。
- `src/hooks/useProjectTabs.ts`：抽出通用 `migrateTabOnce`，已有项目页签配置一次性补上 Attachments 与 Calendar，之后尊重用户主动移除；已有配置若已包含该页签会直接写入迁移标记，避免用户移除后重新出现。
- `src/routes/ProjectPage.tsx`：接入 `CalendarPanel` 并传入 `projectId` 与 `openTask`；`selectedTask` 详情面板条件加入 `calendar`。

### i18n
- `src/i18n/translations.ts` 新增 Calendar 页签、日历搜索、月份切换、未安排面板、空状态等英文翻译。

## 3. 改动文件（8 个）

`src/domain/calendar.ts`（新增）、`src/components/project/CalendarPanel.tsx`（新增）、`src/domain/projectTabs.ts`、`src/components/project/projectTabMeta.ts`、`src/hooks/useProjectTabs.ts`、`src/routes/ProjectPage.tsx`、`src/i18n/translations.ts`、`docs/step19-calendar-view.md`（新增；无后端 / GraphQL 变更）。

## 4. 验证记录（2026-12-25）

- `pnpm typecheck` 通过；`pnpm build` 通过（Web + 服务端 bundle）。
- 日历网格单测（`tsx` 脚本）：
  - `buildWorkweekGrid(2026, 11)` → 5 周：`2026-11-30..12-04`、`12-07..12-11`、`12-14..12-18`、`12-21..12-25`、`12-28..2027-01-01`（与参考截图一致）；
  - `buildWorkweekGrid(2026, 2)` → 首周从 `2026-03-02` 开始（3 月 1 日为周日不产生空周）；`buildWorkweekGrid(2026, 1)` 4 周；每周 5 天。
- Playwright 无头浏览器端到端（临时 HOME / 数据目录，生产构建 dist，4210 端口，zh-CN locale，1600×1000）全部通过且无 console error / warning / pageerror：
  - 页面默认显示 Calendar 页签，周一至周五表头与 2026 年 12 月 5 周网格渲染正确；
  - 已安排任务显示在 12-25 / 12-28（已完成带删除线），未安排任务显示在右侧面板；
  - 拖拽未安排任务到 12-24 → 服务端 `dueDate = 2026-12-24`，卡片出现在对应日期格；
  - 日期格内拖拽到 12-29 → `dueDate = 2026-12-29`；
  - 拖回未安排面板 → `dueDate = null`，回到未安排列表；
  - 下个月 / 今天按钮、日历搜索过滤、点击卡片打开任务详情（`#task-notes`）、未安排面板收起 / 重新展开均通过；
  - 截图核对布局与参考图一致（左日历 + 右未安排面板、今天高亮、空状态文案）。
- 测试使用临时目录与进程，已清理；未改动正式工作区数据。
