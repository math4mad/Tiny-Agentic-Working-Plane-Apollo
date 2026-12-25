# Step 21：分离创建任务功能（Jira Forms 风格 + 大弹窗任务表单）

> 日期：2026-12-25
> 对应任务：`f79c3a2e-3d6b-477f-93e4-f9e94eeb00af`（分离创建任务功能）
> 参考截图：任务 notes 中 Jira 表单列表（`/attachments/263714ac-...`）、表单编辑器（`/attachments/b935941d-...`）、大弹窗布局（`/attachments/5fbdf4c0-...`）

## 1. 实现概览

将「添加任务」从看板 / 列表的内联快速输入中独立出来，新增项目 **Forms 表单** 页签：

1. **模板选择**（`创建新表单`）：参照 Jira Forms 提供 6 个模板按钮 —— 空白表单 / 功能请求 / 缺陷报告 / 事件报告 / 技术审查 / 变更请求；可「隐藏模板 / 显示模板」。
2. **最近的表单**：模板卡片（紫色渐变缩略图 + 名称 + 说明 + 分类），按最近使用顺序排序；点击直接打开对应模板的大弹窗表单。
3. **大弹窗任务表单**（`TaskFormDialog`，`max-w-5xl`，`72vh` 可滚动区域，既是创建表单也是编辑 / 显示视图）：
   - **标题**
   - **宏信息**：所属项目、状态、优先级、归属（bucket）、到期日、标签（逗号分隔），Pending 归属自动禁用 / 清空到期日
   - **任务描述**：`MarkdownEditor`，按模板预填 Markdown 大纲
   - **创建模式**：可选「备忘（备忘标题 + Markdown 正文）」与「提交信息（hash / machine / note）」；创建任务后自动写入 Memo 与 Submission，并提示评论与时间轴在创建后显示
   - **编辑 / 显示模式**：内嵌 `TaskActivityPanel`，显示并编辑 **备忘、提交信息、评论、时间轴**（复用现有活动组件与弹窗）
   - **样式展示 Snapshot**：实时任务卡片预览（标题、状态、优先级、项目、到期日、标签、Markdown 描述）
4. **最近的任务**：Forms 页签列出最近更新的项目任务，点击用同一个大弹窗查看 / 编辑；表格即编辑也是显示；另提供「详情」按钮打开右侧 TaskDetail。
5. **TaskDetail 扩展**：任务详情右上角新增「在大表单中打开」按钮（`Maximize2`），从任意任务详情可直接打开大弹窗表单。
6. **去除内联添加**：
   - Board 待办列不再内嵌 `ColumnAdd` 输入框，改为「＋ 添加任务」按钮跳转 Forms 页签；
   - List 页签移除 `QuickAdd`，改为「添加任务 · 从模板创建」入口跳转 Forms 页签；
   - 项目头部新增「＋ 添加任务」按钮跳转 Forms 页签；
   - ViewPage 的全局 QuickAdd 保留（全局智能视图的快速收集入口不受影响）。

## 2. 模板定义（`src/domain/taskTemplates.ts`）

| 模板 | 默认优先级 | 默认标签 | 描述大纲 |
| --- | --- | --- | --- |
| 空白表单 | medium | — | 空 |
| 功能请求 | medium | Feature | 背景与目标 / 功能描述 / 验收标准 |
| 缺陷报告 | high | Fix-Bug | 问题描述 / 复现步骤 / 期望结果 / 实际结果 |
| 事件报告 | high | — | 事件概述 / 影响范围 / 处理进展 / 后续改进 |
| 技术审查 | medium | Research | 审查范围 / 关注点 / 结论 |
| 变更请求 | medium | — | 变更内容 / 影响评估 / 回滚方案 |

模板结构保留 `id / name / description / icon / category / defaultPriority / defaultTags / defaultNotes`，后续 Proposals 与 Matt Pocock 六步法可继续扩展模板。

## 3. 页签与迁移

- `src/domain/projectTabs.ts`：`PROJECT_TAB_IDS` 增加 `forms`；`DEFAULT_PROJECT_TABS` 为 `overview / board / calendar / forms / attachments`。
- `src/components/project/projectTabMeta.ts`：新增「Forms 表单」元数据（FileText 图标）。
- `src/hooks/useProjectTabs.ts`：通用 `migrateTabOnce` 增加一次性补上 `forms`（与 attachments / calendar 一致，尊重后续手动移除）。
- `src/routes/ProjectPage.tsx`：接入 `FormsPanel`、`TaskFormDialog`（TaskDetail 展开时使用）、头部「添加任务」按钮、传递 List/Board 入口；`TaskDetail` 显示条件加入 `forms`。

## 4. 改动文件（11 个）

`src/domain/taskTemplates.ts`（新增）、`src/components/project/TaskFormDialog.tsx`（新增）、`src/components/project/FormsPanel.tsx`（新增）、`src/components/project/ProjectListPanel.tsx`、`src/components/TaskDetail.tsx`、`src/domain/projectTabs.ts`、`src/components/project/projectTabMeta.ts`、`src/hooks/useProjectTabs.ts`、`src/routes/ProjectPage.tsx`、`src/i18n/translations.ts`、`docs/step21-forms-task-creation.md`（新增）。无后端 / GraphQL / MCP 变更。

## 5. 验证记录（2026-12-25）

- `pnpm typecheck` 通过；`pnpm build` 通过（Web + 服务端 bundle）。
- Playwright 无头浏览器端到端（临时 HOME / WORKING_PLANE_ROOT，生产 dist，4210 端口，zh-CN，1600×1050）全部通过，无 console error / warning / pageerror：
  - Forms 页签渲染「创建新表单」6 个模板按钮、6 张「最近的表单」紫色模板卡片、「最近的任务」区域与模板按钮 / 卡片；
  - 点击「功能请求」模板打开大弹窗：标题「添加任务 · 功能请求」，包含 标题 / 宏信息 / 任务描述 / 备忘（可选）/ 提交信息（可选）/ 样式展示 Snapshot 分块；模板预填描述 `## 背景与目标` 与标签 `Feature`；
  - 填写标题「表单功能任务」、描述、初始备忘标题与正文、提交 hash/machine/note，Snapshot 实时显示标题与描述；点击「创建任务」后弹窗关闭并提示「已创建任务」；GraphQL 验证任务（priority medium、tags 含 Feature、notes 保存）、1 条 Memo（标题与正文）与 1 条 Submission（hash `abc1234`、machine `form-test-machine`）均落库；
  - 在「最近的任务」点击该任务打开大弹窗编辑 / 显示视图：包含 Memo 备忘录 / 提交信息 / 评论 / 时间轴 / 样式展示 Snapshot / 保存修改；已存在的备忘与提交记录可见；修改标题为「表单功能任务-已编辑」、优先级 high、状态 in_progress 后保存成功；
  - Board 页签不存在 `在待办中添加任务` 内联输入框，点击「添加任务」跳转 Forms；List 页签不存在全局 QuickAdd 输入，显示「添加任务」入口；
  - 从 Forms 的「详情」打开 TaskDetail，点击「在大表单中打开」成功弹出任务表单大弹窗并可取消；
  - 截图核对 Forms 模板页与创建大弹窗布局符合参考图风格。
- 临时测试目录与进程已清理，未改动正式工作区数据。
- 说明：当前工作区不是 Git 仓库（无 `.git`），无法执行「创建分支 → 迭代 → 合并主分支」的 Git 分支流程；改动保留在工作区文件中。
