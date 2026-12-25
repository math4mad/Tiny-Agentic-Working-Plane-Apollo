# Step 22：Proposals 提案聚合第一版（总卡片 + Board 包络框）

> 日期：2026-12-25
> 对应任务：`28af03fe-6e02-49a6-85d6-97db91744d50`（Proposals 选项创建）
> 参考：Tiny-Todo · Workflow「Proposals：把复杂任务聚合成总卡片」  
> 定位：尝试性任务第一轮迭代 —— 先建立 Proposal 实体、任务归属、聚合展示与 Board 包络框。

## 1. 实现概览

### 数据模型
- `src/domain/proposal.ts`（新增）：
  - `Proposal { id, projectId, title, goal, status, createdAt, updatedAt, version }`；
  - 状态 `ProposalStatus = backlog | drafting | active | done | archived`；
  - `proposalProgress(tasks)` 由名下任务实时推导 `total / todo / inProgress / review / done / percent`（不在提案里重复存计数）；
  - `groupBoardTasks(tasks)` 看板列内按 `proposalId` 聚合分组（不属于提案的任务单独成组）；
  - `sortProposals(proposals)` 状态优先（active → drafting → backlog → done → archived）+ 更新时间倒序。
- `src/domain/task.ts` / `src/domain/validation.ts`：`Task`、`TaskDraft`、`TaskPatch`、`NormalizedTaskDraft` 增加 `proposalId: string | null`；`makeTask / applyTaskPatch / normalizeTask` 完整支持与旧数据兼容（缺省 null）。
- 服务端 `server/proposals.ts`（新增）：`proposals.json` 存储；`listProposals` / `getProposal` / `createProposal` / `updateProposal`（支持 expectedVersion 乐观锁）/ `deleteProposal`（删除提案时保留任务并把名下任务 `proposalId` 置空、更新版本与更新时间）；校验项目存在、标题 ≤140、目标 ≤4000。`server/storage.ts` 初始化 `proposals.json`。
- GraphQL：`ProposalStatus`、`Proposal`、`CreateProposalInput`、`UpdateProposalInput`；`Task.proposalId`、`CreateTaskInput.proposalId`、`UpdateTaskInput.proposalId`；`Query.proposals(projectId)`；`Mutation.createProposal / updateProposal / deleteProposal`。读需 `WORKSPACE_READ`，写需 `WORKSPACE_WRITE`。
- MCP：重新生成 `mcp/schema.graphql`；任务 operations（ListTasks / GetTask / CreateTask / UpdateTask / ClaimTask / SubmitTaskForReview）返回 `proposalId`；新增 `ListProposals`、`CreateProposal`、`UpdateProposal`、`DeleteProposal` 操作文件；`mcp/README.md` 补充工具说明。

### Proposals 页签（`src/components/project/ProposalsPanel.tsx` + `ProposalDialog.tsx`，新增）
- 项目页签新增 **Proposals 提案**（默认页签 overview / board / calendar / forms / proposals / attachments；已有项目一次性迁移补上）。
- 提案卡片展示：
  - 标题、状态徽标（长期计划 / 草拟中 / 进行中 / 已完成 / 已归档）、版本号、目标说明；
  - 实时聚合进度：`已完成 N / M` + 百分比 + 进度条 + 状态分布（待办 / 进行中 / 待评审 / 已完成）；
  - 名下任务实时列表（来自 Redux 任务表，点击打开 TaskDetail）；任务状态变化通过现有 `taskChanged` 实时订阅自动反映到进度。
- 新建 / 编辑提案弹层：标题、目标、状态，以及项目任务勾选列表（含「其他提案」提示）；保存时同步 `proposalId` 归属（一个任务只归属一张提案；勾选即归入、取消勾选即解除）。
- 删除提案确认弹层：删除后保留任务并解除 `proposalId`，重新拉取任务与提案。

### 任务归属入口
- `TaskDetail`：新增「所属提案」字段下拉（无提案 + 当前项目提案），通过 `updateTask({ proposalId })` 归属 / 解除；项目任务列表 / 看板实时同步。
- `TaskFormDialog` 大弹窗：宏信息新增「所属提案」选择器，创建 / 编辑任务时一并写入 `proposalId`；`useEffect` 按所选项目加载提案列表。
- `src/apollo/proposalGraphql.ts` / `src/api/proposals.ts`（新增）：提案查询与 CRUD API；`src/apollo/tasksGraphql.ts` 任务 fragment 增加 `proposalId`。

### Board 包络框（不明显的聚合边界）
- `ProjectPage` 加载当前项目提案并传给看板；每列使用 `groupBoardTasks(cards)` 分组：
  - 同一 `proposalId` 的任务包在同一个轻量包络框内：`rounded-xl border border-dashed border-border/45 bg-muted/10 p-1`（虚线浅边框 + 极淡背景）；
  - 包络框顶部一行小字显示提案图标、提案标题与整张提案的进度 `done/total`（不抢卡片视觉）；
  - 不属于提案的任务保持原样；包络框保留卡片拖拽换列、右键菜单等全部能力；同一提案的任务跨列时各自在所在列形成包络组；
  - 包络框带 `data-proposal-group="<proposalId>"` 便于测试与后续扩展。
- Proposal 卡片进度与 Board 包络进度使用同一 `proposalProgress` 纯函数，实时来源于任务状态。

## 2. 本轮范围与后续迭代
- 本轮为第一版（实验性）：
  - 已实现：Proposal 实体 / 存储 / GraphQL / MCP；Proposals 聚合页签（进度 + 任务列表 + 状态分布）；任务归属（详情 / 表单 / 提案弹层）；Board 轻量包络框；删除提案保留任务。
  - 后续迭代可考虑：提案 `sourceLinks` 来源链接、`drafting → active` 自动展示规则、全部完成「可收尾」与 `proposal-close` 决议记录、子提案 / 六步模板阶段卡、提案变更的实时订阅（当前为本地刷新）、提案排序拖拽等。

## 3. 改动文件（32 个）
- 领域 / 服务端：`src/domain/proposal.ts`（新）、`src/domain/task.ts`、`src/domain/validation.ts`、`server/proposals.ts`（新）、`server/storage.ts`、`server/graphql/schema.ts`、`server/graphql/resolvers.ts`。
- 前端：`src/apollo/proposalGraphql.ts`（新）、`src/api/proposals.ts`（新）、`src/apollo/tasksGraphql.ts`、`src/components/project/ProposalsPanel.tsx`（新）、`src/components/project/ProposalDialog.tsx`（新）、`src/components/project/TaskFormDialog.tsx`、`src/components/TaskDetail.tsx`、`src/domain/projectTabs.ts`、`src/components/project/projectTabMeta.ts`、`src/hooks/useProjectTabs.ts`、`src/routes/ProjectPage.tsx`、`src/i18n/translations.ts`。
- MCP：`mcp/schema.graphql`、`mcp/operations/ListTasks.graphql`、`GetTask.graphql`、`CreateTask.graphql`、`UpdateTask.graphql`、`ClaimTask.graphql`、`SubmitTaskForReview.graphql`、`ListProposals.graphql`（新）、`CreateProposal.graphql`（新）、`UpdateProposal.graphql`（新）、`DeleteProposal.graphql`（新）、`mcp/README.md`。
- 文档：`docs/step22-proposals-aggregation.md`（新）。

## 4. 验证记录（2026-12-25）

- `pnpm typecheck` 通过；`pnpm build` 通过（Web + 服务端 bundle）；主服务 4000 已重启加载新 schema；MCP Server 热加载出现 `ListProposals / CreateProposal / UpdateProposal / DeleteProposal` 工具。
- Playwright 无头浏览器端到端（临时 HOME / WORKING_PLANE_ROOT，生产 dist，4210 端口，zh-CN，1600×1050）全部通过，无 console error / warning / pageerror：
  1. 创建 4 个测试任务 A/B/C/D；Proposals 页签空态正常；
  2. 新建提案「Proposal Alpha」（目标、状态 active、勾选 Task A/Task B）→ 卡片显示 `已完成 0 / 2`、`0%`，仅列出 Task A / Task B；GraphQL 验证提案落库且 A/B 的 `proposalId` 指向提案；
  3. 编辑提案：取消 Task B、勾选 Task C → Task B `proposalId=null`、Task C 归属提案；
  4. 将 Task A 置为 completed → 通过实时 `taskChanged` 订阅，提案卡片自动更新为 `已完成 1 / 2`、`50%`；
  5. Board 页签：`[data-proposal-group]` 共 2 个（待办列含 Task C、已完成列含 Task A），包络框标题为 Proposal Alpha 且显示 `1/2`；样式类含 `border-dashed` + `bg-muted/10`（浅色不抢眼）；非提案任务 Task D 不在包络框内；
  6. TaskDetail 中选择「所属提案 → Proposal Alpha」归属 Task D → Board 待办列包络框内出现 Task C 与 Task D；
  7. Forms 大弹窗编辑 Task B，选择所属提案 Proposal Alpha 并保存 → Task B 归属提案；提案卡片更新为 `已完成 1 / 4`、`25%`；
  8. 删除提案 → 提案列表清空，4 个任务保留且 `proposalId` 全部为 null，Board 包络框消失；
  9. 截图核对 Proposal 卡片（进度条 + 状态分布 + 任务列表）与 Board 虚线包络框视觉效果。
- 临时测试目录与进程已清理，未改动正式工作区数据。
