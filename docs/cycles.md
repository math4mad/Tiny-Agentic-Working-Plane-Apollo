# 项目周期（Cycle，Plane P1-1a）

> 来源：Plane 功能调研报告第 5 节 P1-1（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`）。
> 实现任务：Plane P1-1a。
> 目标：为项目提供时间盒（Cycle）：任务最多属于一个同项目周期；周期进度由任务实时派生；完成周期时可将未完成任务迁移到同项目另一个未完成周期；GraphQL / MCP 全量管理并写审计。

## 1. 领域模型与存储

`<workspace dataDir>/cycles.json`：

```json
{
  "cycles": [
    {
      "id": "uuid",
      "projectId": "project-id",
      "title": "Sprint 1",
      "description": "",
      "startDate": "2026-01-10 | null",
      "endDate": "2026-01-20 | null",
      "status": "draft | active | completed",
      "leadId": "userId | null",
      "version": 1,
      "createdAt": "ISO",
      "updatedAt": "ISO"
    }
  ]
}
```

规则（`src/domain/cycle.ts`、`server/cycles.ts`）：

- **归属**：Cycle 属于单个项目；`projectId` 必须存在于工作区项目列表；
- **标题**：必填，≤120 字符；**说明**：≤2000 字符；
- **起止日期**：`yyyy-mm-dd`；必须**同时填写或同时留空**，且 `startDate <= endDate`；
- **状态**：`draft`（默认）/ `active` / `completed`；更新时非法状态拒绝；
- **负责人**：可选 `leadId`，必须是当前工作区成员；
- **版本**：每次更新 / 完成递增；`updateCycle` / `completeCycle` 支持 `expectedVersion` 乐观锁，冲突返回 `周期版本冲突：当前版本为 N，请刷新后重试`；
- **Task.cycleId**：任务增加可选 `cycleId`（`null` 表示未加入周期）；一个任务最多一个 cycleId；设置时必须与任务同项目且周期不能是 `completed`（`assertCycleForTask`）；任务更换项目且未显式传新 `cycleId` 时自动清空；
- **进度实时派生**：`cycleProgress(tasks)` 计算 `total / todo / inProgress / review / done / percent`（`completed → done`，`open → todo`，`in_progress → inProgress`，`review → review`，`percent = round(done / total * 100)`，空周期 `percent = 0`）；不存储冗余计数；
- **GraphQL 读取进度**：`Cycle.progress` 按当前主体可见性过滤任务（`canViewTask`），private 任务不会计入不可见成员的进度；
- **删除周期**：删除 `cycles.json` 中记录，并解除所有任务的 `cycleId`（保留任务、递增任务 `version` / `updatedAt`）；
- **完成周期**（`completeCycle`）：
  - 将周期 `status` 置为 `completed`（已完成后重复调用为幂等返回当前周期）；
  - 默认（未传 `migrateToCycleId`）：全部任务保留在原周期（包括未完成任务）；
  - 传入 `migrateToCycleId`：仅将该周期内**未完成**任务（`status !== 'completed'`）迁移到目标周期并递增任务 `version` / `updatedAt`；已完成任务保留在原周期；
  - 目标周期必须存在、同项目、非自身、且状态不是 `completed`；否则拒绝；
  - 已完成周期不能再被分配任务（通过 `Task.cycleId` 或迁移）；
- 写入均经 `storage.enqueue + writeTextAtomic`，按工作区隔离。

## 2. GraphQL API

### 类型 / 输入

```graphql
enum CycleStatus { draft active completed }

type CycleProgress {
  total: Int!
  todo: Int!
  inProgress: Int!
  review: Int!
  done: Int!
  percent: Int!
}

type Cycle {
  id: ID!
  projectId: ID!
  title: String!
  description: String!
  startDate: String
  endDate: String
  status: CycleStatus!
  leadId: ID
  version: Int!
  createdAt: String!
  updatedAt: String!
  progress: CycleProgress!
}

input CreateCycleInput {
  projectId: ID!
  title: String!
  description: String
  startDate: String
  endDate: String
  leadId: ID
  status: CycleStatus
}

input UpdateCycleInput {
  id: ID!
  title: String
  description: String
  startDate: String
  endDate: String
  leadId: ID
  status: CycleStatus
  expectedVersion: Int
}
```

Task 契约（additive）：`Task.cycleId: ID`；`CreateTaskInput.cycleId: ID`；`UpdateTaskInput.cycleId: ID`（传 `null` 清除）。

### Query / Mutation

- `projectCycles(projectId: ID!): [Cycle!]!`
  - 需 `WORKSPACE_READ` + 项目可见性（`requireVisibleProject`，Agent Token 受 `allowedProjectIds` 限制）；
  - 按开始日期升序（无日期排后），再按创建时间；
- `cycle(id: ID!): Cycle`（不存在返回 `null`；存在时校验其项目可见性）；
- `createCycle(input)`：需 `WORKSPACE_WRITE` + 项目可见；审计 `cycle.created`；
- `updateCycle(input: { id, ..., expectedVersion? })`：需 `WORKSPACE_WRITE` + 项目可见；审计 `cycle.updated`；
- `deleteCycle(id)`：需 `WORKSPACE_WRITE` + 项目可见；审计 `cycle.deleted`；
- `completeCycle(id, migrateToCycleId?, expectedVersion?)`：需 `WORKSPACE_WRITE` + 项目可见；审计 `cycle.completed`（detail 记录 `projectId` 与 `migratedTo`）；
- 全部写操作通过 `toGraphQLError(..., 'BAD_USER_INPUT')` 返回可读错误。

### 权限说明

与 Milestones / Project Updates 一致：`WORKSPACE_READ` 可读，`WORKSPACE_WRITE` 可写；Agent Token 受 Scope 与项目范围限制；Human 工作区成员角色（owner / admin / member）沿用既有写权限规则；写操作写审计（`actor` 取当前主体）。

## 3. MCP 工具

新增 operation 文件并同步生成远程 MCP 清单 / schema：

- Read（归类 `WORKSPACE_READ`）：`ProjectCycles(projectId)`、`GetCycle(id)`
- Write（归类 `WORKSPACE_WRITE`）：`CreateCycle`、`UpdateCycle`、`DeleteCycle`、`CompleteCycle`
- Task 相关 operation（`CreateTask / UpdateTask / GetTask / ListTasks`）选择集增加 `cycleId`，Agent 可通过 MCP 创建 / 更新任务周期归属。

## 4. 与其他功能的关系

- **Milestones / Project Updates**：独立维度；同一任务可同时属于一个 Milestone 与一个 Cycle；
- **SavedView / Insights**：`SavedView` 的 cycleId / moduleId 过滤与分组、Insights 的周期维度将在 P1-1b / 后续任务补充；
- **Webhook v2**：`task.updated` 的 `previous_attributes` 会自动包含 `cycleId` 变更（`diffWebhookAttributes` 通用字段 diff）；
- **Share Link**：公开分享不暴露内部 `cycleId`（继续按允许字段清单脱敏）；
- **删除保护**：删除周期 / 迁移不会删除任务，也不会改变任务状态机与证据门禁。

## 5. 已知边界与后续

- 当前未提供周期管理前端 UI（通过 GraphQL / MCP 管理；前端面板可在 P1-1b / 后续 UI 任务补充）；
- 周期不做自动按日期激活 / 结束（状态由创建/更新/`completeCycle` 显式控制）；
- 一个任务最多一个周期；不支持并行周期嵌套 / 层级；
- 多实例部署下 `cycles.json` / `tasks.json` 写入仍受现有单进程 enqueue + 文件锁边界约束。

## 6. 验证

- 领域测试：`tests/domain/cycle.test.ts`（进度计算、空周期、归一化与状态校验）；
- 服务端测试：`tests/server/cycles.test.ts`：
  - 创建 / 排序 / 乐观锁更新 / 日期与状态 / 负责人校验；
  - 同项目守卫、任务单周期归属、换项目自动清空、删除周期解绑任务；
  - 完成周期：保留 / 迁移未完成任务、已完成任务保留、拒绝非法目标 / 已完成目标 / 版本冲突、幂等、已完成周期禁止再分配；
  - GraphQL create / update / delete / complete / task cycleId 赋值、进度实时统计与 private 任务可见性过滤、审计事件；
- `pnpm check` 与 `pnpm build` 全通过。
