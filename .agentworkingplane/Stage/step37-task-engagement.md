# Step 37：任务卡互动计数（Human / Agent 点击与阅读次数）

> 日期：2026-12-26
> 对应任务：`cdb780b6-7ad2-477d-9cf1-ee0e03ce6b2d`（为每个 Task Card 增加点击和阅读次数）
> 需求：为每个 Task Card 增加点击和阅读次数；Human 和 Agent 的都需要记录，只显示 Human 点击次数。

## 1. 语义与数据模型

- **计数分开记录**：`TaskEngagement = { humanClicks, humanReads, agentClicks, agentReads }`，均从 0 起，只增不减。
- **Human 点击**：UI 点击任务卡（列表行 / 看板卡片 / Chat 侧栏卡片 / Proposals 任务行 / 日历 / 概览等通过 `openTask` 打开卡片的操作）→ `recordTaskClick` mutation，累加 `humanClicks`。
- **Human 阅读**：打开 `TaskDetail` 详情面板（Component 按 `task.id` 挂载时记录一次）或 Chat 侧栏展开 `ChatTaskPopover` → `recordTaskRead`（Chat 展开同时记 click），累加 `humanReads`；直接通过 URL 深链打开详情只计阅读不计点击。
- **Agent 点击 / 阅读**（服务端自动记录，无需 Agent 主动上报）：
  - 获取单个任务卡 `task(id)`（MCP `GetTask`）→ `agentClicks +1` 且 `agentReads +1`（打开并阅读卡片）；
  - 读取协作记录 `activity(taskId)`（MCP `GetActivity`）、`memoBody`（`ReadMemoBody`）、`reviewBody`（`ReadReviewBody`）、或 Agent Token 触发 `runAgent` / `runPlanAgent` / `runTeamPipeline`（带 taskId）→ `agentReads +1`；
  - `ListTasks` / `tasks` 列表查询不累加，避免浏览列表造成虚高；
  - Agent 也可显式调用 `recordTaskClick` / `recordTaskRead` mutation（按当前主体类型累加对应计数）。
- **展示**：界面只显示 `humanClicks`（`TaskClickCount` 组件的鼠标图标 + 数字），不显示 Human 阅读、Agent 点击/阅读；全部计数可通过 GraphQL `Task.engagement` 或 MCP `GetTask`/`ListTasks` 读取。
- **存储隔离**：独立文件 `<workspace dataDir>/task-engagement.json`（`{ version: 1, tasks: { [taskId]: TaskEngagement } }`），不写入 `tasks.json`，不递增 `Task.version`/`updatedAt`，不触发 `taskChanged` 更新钩子；按工作区数据目录隔离；损坏/旧数据归一化为非负整数；任务删除时清理对应条目。

## 2. 变更文件

新增：
- `server/taskEngagement.ts`：计数存储、归一化、并发串行累加、删除清理、事件常量/类型
- `tests/server/taskEngagement.test.ts`：计数矩阵 / 并发 / 隔离 / 损坏文件 / 删除清理测试
- `src/api/taskEngagement.ts`：客户端 `recordTaskClick` / `recordTaskRead`
- `src/components/TaskClickCount.tsx`：卡片上仅展示 Human 点击次数
- `.agentworkingplane/Stage/step37-task-engagement.md`

修改：
- `src/domain/task.ts`：`TaskEngagement` 类型、`emptyTaskEngagement`、`normalizeTaskEngagement`；`Task.engagement` 可选派生字段
- `server/tasks.ts`：`deleteTask` 联动 `deleteTaskEngagement`
- `server/graphql/schema.ts`：`TaskEngagement` / `TaskEngagementChange` 类型、`Task.engagement`、`recordTaskClick` / `recordTaskRead` mutation、`taskEngagementChanged` subscription
- `server/graphql/resolvers.ts`：`Task.engagement` 字段解析、`tasks` 批量附加计数、`task` 查询返回计数并自动记录 Agent 点击+阅读、`activity` / `memoBody` / `reviewBody` / `runAgent` / `runTeamPipeline` 自动记录 Agent 阅读、互动计数 mutation 与订阅（private 可见性过滤）
- `mcp/schema.graphql`、`mcp/operations/GetTask.graphql`、`mcp/operations/ListTasks.graphql`（返回 `engagement`）；`mcp/README.md`
- `src/apollo/tasksGraphql.ts`：任务字段加入 `engagement`、新增两个 mutation 与 `taskEngagementChanged` 订阅
- `src/store/todoSlice.ts`：`engagementUpdated`（按字段取最大值，防止乱序响应覆盖）
- `src/hooks/useRealtimeSync.ts`：订阅 `taskEngagementChanged` 实时更新 Redux 与 Apollo 缓存
- `src/routes/ViewPage.tsx`、`src/routes/ProjectPage.tsx`：`openTask` 记录 Human 点击并更新本地计数
- `src/components/TaskDetail.tsx`：挂载记录 Human 阅读
- `src/components/TaskRow.tsx`、`src/components/project/ProjectBoardParts.tsx`、`src/components/project/chat/ChatTaskRail.tsx`、`src/components/project/ProposalsPanel.tsx`：展示 Human 点击次数；ChatTaskRail 展开卡片记点击+阅读
- `src/i18n/translations.ts` 新增 `Human 点击次数：{{n}}`
- `README.md`、`llms.txt`、`docs/architecture.md`、`mcp/README.md` 文档

## 3. 验证记录（2026-12-26）

### 3.1 静态与单测

- `pnpm check` 通过：typecheck + lint + **11 个测试文件 / 74 个用例全部通过** + check:runtime
  - 新增 `tests/server/taskEngagement.test.ts` 8 个用例：默认零值不创建文件；Human/Agent 点击与阅读互不混淆；20 并发点击不丢计数；零/负增量处理；损坏 JSON / 旧字段恢复；工作区隔离；`deleteTaskEngagement` 与 `deleteTask` 联动清理。
- `pnpm build` 通过。

### 3.2 临时服务 GraphQL / Subscription E2E（独立 HOME/数据目录，端口 4311，未触碰正式数据）

全部断言通过（1 处断言文本误检查标题含 engagement 属测试脚本问题，已确认 tasks.json 无 `engagement` 字段）：
- 新任务 `engagement` 全 0；`tasks` 列表与 `task` 查询均返回 `engagement`；
- Human `recordTaskClick` → `humanClicks=1`（其它为 0）；`recordTaskRead` → `humanReads=1`；members 可见同一任务计数；
- 对 private 任务：bob 记录/查询被拒（`FORBIDDEN` / `null`）；更新任务（`UpdateTask`）不覆盖也不持久化计数；
- 创建 Agent Token：
  - `task(id)`（GetTask）→ `agentClicks=1, agentReads=1`；
  - `tasks`（ListTasks）不增加计数；
  - Agent 读取 private 任务返回 `null` 且不计数；
  - `activity(taskId)` → `agentReads=2`；
  - `memoBody(id)` → `agentReads=3`；
  - Agent 显式 `recordTaskClick` / `recordTaskRead` → `agentClicks=2` / `agentReads=4`；
  - 最终矩阵 `{ humanClicks: 1, humanReads: 1, agentClicks: 2, agentReads: 4 }` 正确，Human 计数始终未被 Agent 操作影响；
- 未认证调用 `recordTaskClick` → `UNAUTHENTICATED`；
- WebSocket 订阅 `taskEngagementChanged`：
  - bob 订阅 public 任务后，alice 点击 → bob 收到 `actorKind=human, event=click, humanClicks=2` 的推送；
  - bob 订阅 private 任务后，alice 点击 → bob 未收到任何事件（private 可见性过滤生效）；
- 数据文件核对：`tasks.json` 无 `engagement` 字段，`task-engagement.json` 分别保存 Human/Agent 四项计数。

## 4. 已知边界与后续

- 仅服务端记录“点击/阅读次数”，不记录单次行为明细（谁、何时点击）与去重；如需审计明细或按用户去重可另立需求。
- Human 点击以 UI 显式调用记录；直接通过 GraphQL/MCP 的 Human token 读取 `task(id)` 不自动推断为 UI 点击（可由 Human 调用 `recordTaskClick`/`recordTaskRead` 或走 Agent Token 自动计数）。
- `taskEngagementChanged` 为进程内/Redis PubSub 推送，遵循现有单实例/Redis 多实例边界。
- UI 目前仅展示 `humanClicks`；`humanReads`、`agentClicks`、`agentReads` 已可通过 GraphQL `Task.engagement` / MCP 读取，后续若需展示可按产品决定扩展。
