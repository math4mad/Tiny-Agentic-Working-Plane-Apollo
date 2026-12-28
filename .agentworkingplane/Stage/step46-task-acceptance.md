# Step 46：任务独立审查 / 验收结构（方案 A）

> 日期：2026-12-28
> 对应任务：`caa71799-c7bd-4f36-82fe-0803f6a0e9d3`（正在check p0-1a）
> 分支：`feat/task-acceptance-structure`（worktree 开发，检查通过后合并入 `main`）

## 1. 问题与方案

- 问题：审查/验收证据放在普通 comment（Review）里不合适，缺少独立的验收状态与证据结构。
- 方案 A：Task 增加独立验收字段 + 独立 TaskAcceptance 记录 + 时间轴自动事件：
  - `Task.reviewStatus: pending | approved | changes_requested`
  - `Task.reviewedBy`（Actor：human / agent）、`reviewedAt`、`reviewCommit`
  - 独立 `TaskAcceptance`：`conclusion`（approved / changes_requested）、`comment`（可选短文本）、`evidence`（检查项 / 证据：测试结果、diff 链接等）、`commit`、`reviewer` Actor、`createdAt`
  - 仅 `status=review` 任务可提交；提交后更新任务验收字段并递增 version，同时写入 `task-activity.json` 的 `acceptances[]` 与底部时间轴（例如「审查通过 · pi-worker · commit 58fe8b5」）。

## 2. 实现内容

- 领域：`src/domain/task.ts`（ReviewStatus / ReviewConclusion / normalizeReviewActor / Task 字段 / applyTaskReviewResult）、`src/domain/activity.ts`（TaskAcceptance / TaskActivity.acceptances / timelineFor acceptance 事件）。
- 服务端：`server/activity.ts`（acceptances 索引读写、createTaskAcceptance、listActivity 返回、deleteActivityForTask 清理）、`server/tasks.ts`（recordTaskAcceptanceResult）、`server/storage.ts`（初始化默认含 acceptances）。
- GraphQL：Task 验收字段、`TaskAcceptance` / `ReviewStatus` / `ReviewConclusion`、`SubmitTaskAcceptanceInput`、`taskAcceptances` 查询、`submitTaskAcceptance` 变更、`TaskActivity.acceptances`、`ActivityChangeType.ACCEPTANCE_CREATED`；提交通知任务参与者、写审计 `task.acceptance_submitted`、发布 `activityChanged` 与 `taskChanged`。
- 前端：`TaskAcceptancePanel`（当前状态/最近验收、通过/驳回表单、意见/证据/commit、审查记录列表）、TaskDetail 挂载、TaskActivityPanel 时间轴支持验收事件；tasks/activity GraphQL 文档与 API `submitTaskAcceptance` 同步；`TaskActivity` 空集合含 acceptances。
- MCP：新增 `SubmitTaskAcceptance`、`GetTaskAcceptances` 操作，`GetTask` / `ListTasks` / `SubmitTaskForReview` 返回验收字段；重新生成 `mcp/schema.graphql`。
- 文档：README、docs/architecture、docs/agent-guide、skills/working-plane/SKILL.md、mcp/README 同步。
- 测试：`tests/domain/taskAcceptance.test.ts`、`tests/server/acceptances.test.ts`；并补充临时服务 E2E 验证。

## 3. 验证

- `tsc -b` 0 error；`eslint .` 0 error/0 warning；`vitest run` 全部通过；`vite build` 与 esbuild 服务端打包成功。
- 临时隔离服务 E2E：创建任务 -> 更新为 review -> Human/Agent 提交 `submitTaskAcceptance`（通过/驳回）-> 任务 `reviewStatus/reviewedBy/reviewedAt/reviewCommit` 更新、version 递增 -> GetTaskAcceptances / activity.acceptances 返回 -> 非 review 任务被拒绝 -> 清理。
