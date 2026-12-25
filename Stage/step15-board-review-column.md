# Step 15 报告：看板新增 Review 列 + Agent 完成 doing->review 钩子

> 日期：2026-12-25
> 对应任务：`1a270fdc-71ef-42e7-b543-17a3be6e7c44`（board 增加一列 Review）

## 1. 状态模型

- 任务状态扩展为 `open | in_progress | review | completed`（todo / doing / review / done）。
- 看板四列顺序：**待办 → 进行中 → Review 待评审 → 已完成**。
- `review` 不写入 `completedAt`；任务进入 `review` 视为未完成、仍出现在活跃视图，评审通过后设为 `completed`。
- 任务列表排序：进行中 → 待评审 → 待办 → 已完成。

## 2. 界面改动

| 位置 | 改动 |
| --- | --- |
| `src/routes/ProjectPage.tsx` | 看板 `COLUMNS` 增加 `{ status: 'review', label: 'Review 待评审' }`；项目摘要增加「待评审」指标；Review 空列提示「Agent 完成后会进入待评审，等待人类评审」；拖拽 / 卡片菜单「移动到」自动支持四列 |
| `src/components/project/ProjectListPanel.tsx` | 列表筛选与计数增加「待评审」 |
| `src/components/TaskDetail.tsx` | 状态下拉「看板列」增加 `review`（待评审） |
| `src/components/TaskRow.tsx` | 待评审任务显示紫色「待评审」徽标 |
| `src/domain/workspace.ts` | `groupTasksByStatus` 增加 `review`；`ProjectSummary` 增加 `review` 统计 |
| `src/domain/task.ts` | `TaskStatus` 增加 `review`，调整状态排序权重 |
| `src/lib/taskMeta.ts` | `STATUS_META.review = { label: '待评审', dotClass: 'bg-violet-500' }` |
| `src/hooks/useTaskMenuActions.ts` | 完成切换以 `status === 'completed'` 判定，review / in_progress 任务右键显示「标记完成」 |
| `src/i18n/translations.ts` | 补充 `Review 待评审` / `待评审` / Review 空列提示英文翻译 |
| `src/components/settings/AgentPromptSection.tsx` | Agent 提示词改为：写回 Submission 后将 status 设为 `review` 等待评审（触发 doing->review），评审通过后再置为 `completed` |

## 3. 服务端 / 钩子 / MCP

- `server/graphql/schema.ts`：`TaskStatus` 枚举新增 `review`；`TaskStatusChange.transition` 描述补充 `doing->review` / `review->done` 等。
- `server/taskHooks.ts`：
  - 新增迁移映射：`in_progress -> review` = `doing->review`、`review -> completed` = `review->done`，以及 `review->doing / review->todo / todo->review / done->review`；
  - 新增 `registerDoingToReviewHook(listener)`，仅监听 `doing->review`；
  - GraphQL `taskStatusChanged(from: in_progress, to: review)` 与 `WORKING_PLANE_TASK_HOOK_URLS` webhook 自动覆盖该迁移（`reason: "update"`）。
- `src/hooks/useTaskStatusChange.ts`：新增 `useDoingToReviewHook(onEvent, { projectId })`，只监听 `in_progress -> review`。
- MCP：
  - 新增 `mcp/operations/SubmitTaskForReview.graphql`：`SubmitTaskForReview(id, expectedVersion)` 将任务置为 `review` 等待人工评审；
  - 重新生成 `mcp/schema.graphql`（含 `review` 与 `SubmitTaskForReview`）；
  - `mcp/README.md`、`skills/working-plane/SKILL.md` 更新流程说明（Agent 完成后 `in_progress -> review`，评审通过后 `review -> completed`）。

## 4. 验证记录

- `pnpm typecheck` 通过；`pnpm build` 通过（Web + 服务端 bundle）。
- GraphQL / MCP 端到端（主服务 4000 / Vite 5173 / Apollo MCP 8001，Agent Token）：
  - MCP `CreateTask` 建临时任务：`status: open`；
  - MCP `ClaimTask`：`status: in_progress`、`version: 2`；
  - WebSocket 订阅 `taskStatusChanged(projectId: "project-working-plane", from: in_progress, to: review)`；
  - MCP `SubmitTaskForReview({ id, expectedVersion: 2 })`：返回 `status: "review"`、`version: 3`、`completedAt: null`；
  - 订阅收到事件：`from: "in_progress"`、`to: "review"`、`transition: "doing->review"`、`reason: "update"`、`actorKind: "agent"`、`actorName: "pi-workder"`、`task.status: "review"`；
  - `tasks(status: review)` 与 MCP `ListTasks({ status: "review" })` 均能查到该任务；
  - 订阅 `review -> completed` 后 `UpdateTask(status: completed)` 成功，收到 `transition: "review->done"` 事件；
  - `DeleteTask` 删除临时任务并确认列表无残留。
- 进程内钩子脚本：`transitionForStatusChange('in_progress','review') === 'doing->review'`、`('review','completed') === 'review->done'`；`emitTaskStatusChange` 触发通用 listener 与 `registerDoingToReviewHook`，不触发 `registerTodoToDoingHook`。
- 测试临时任务与临时脚本已清理。
