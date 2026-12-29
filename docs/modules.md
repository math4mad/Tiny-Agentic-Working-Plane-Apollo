# 项目交付模块（Module，Plane P1-1b）

> 来源：Plane 功能调研报告第 5 节 P1-1（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`）。
> 实现任务：Plane P1-1b。
> 目标：为项目提供交付范围与时间边界（Module）：一个任务可属于多个同项目模块；模块进度由任务实时派生；提供项目页签 UI；SavedView 支持 `cycleId / moduleId` 筛选与 `cycle / module` 分组；GraphQL / MCP 全量管理并写审计。

## 1. 领域模型与存储

`<workspace dataDir>/modules.json`：

```json
{
  "modules": [
    {
      "id": "uuid",
      "projectId": "project-id",
      "title": "Checkout Revamp",
      "description": "",
      "leadId": "userId | null",
      "memberIds": ["userId"],
      "status": "planned | in_progress | paused | completed",
      "startDate": "2026-02-01 | null",
      "targetDate": "2026-02-28 | null",
      "version": 1,
      "createdAt": "ISO",
      "updatedAt": "ISO"
    }
  ]
}
```

规则（`src/domain/module.ts`、`server/modules.ts`）：

- **归属**：Module 属于单个项目；`projectId` 必须存在于工作区项目列表；
- **标题**：必填，≤120 字符，**项目内唯一**（忽略大小写与首尾空白，重命名自身不冲突）；
- **说明**：≤2000 字符；
- **负责人 / 成员**：`leadId` 可选、`memberIds[]` 去重；都必须存在且是当前工作区成员；
- **起止日期**：`yyyy-mm-dd`；必须**同时填写或同时留空**，且 `startDate <= targetDate`；
- **状态**：`planned`（默认）/ `in_progress` / `paused` / `completed`（更新非法状态拒绝）；
- **版本**：每次更新递增；`updateModule` 支持 `expectedVersion` 乐观锁，冲突返回 `模块版本冲突：当前版本为 N，请刷新后重试`；
- **Task.moduleIds**：任务可属于**多个**模块（字符串数组，默认 `[]`，去重）；设置时每个模块必须存在且与任务同项目（`assertModulesForTask`，项目为空时拒绝非空列表）；任务更换项目且未显式传 `moduleIds` 时自动清空；
- **进度实时派生**：`moduleProgress(tasks)` 计算 `total / todo / inProgress / review / done / percent`（`completed → done`，`open → todo`，`in_progress → inProgress`，`review → review`，`percent = round(done / total * 100)`，空模块 `percent = 0`）；不存储冗余计数；
- **GraphQL 读取进度**：`Module.progress` 按当前主体可见性过滤任务（`canViewTask`），private 任务不会计入不可见成员的进度；
- **删除模块**：删除 `modules.json` 中记录，并从所有相关任务的 `moduleIds` 中移除该 id（保留任务、递增任务 `version` / `updatedAt`）；
- 写入均经 `storage.enqueue + writeTextAtomic`，按工作区隔离。

## 2. GraphQL API

### 类型 / 输入

```graphql
enum ModuleStatus { planned in_progress paused completed }

type ModuleProgress {
  total: Int!
  todo: Int!
  inProgress: Int!
  review: Int!
  done: Int!
  percent: Int!
}

type Module {
  id: ID!
  projectId: ID!
  title: String!
  description: String!
  leadId: ID
  memberIds: [ID!]!
  status: ModuleStatus!
  startDate: String
  targetDate: String
  version: Int!
  createdAt: String!
  updatedAt: String!
  progress: ModuleProgress!
}

input CreateModuleInput {
  projectId: ID!
  title: String!
  description: String
  leadId: ID
  memberIds: [ID!]
  status: ModuleStatus
  startDate: String
  targetDate: String
}

input UpdateModuleInput {
  id: ID!
  title: String
  description: String
  leadId: ID
  memberIds: [ID!]
  status: ModuleStatus
  startDate: String
  targetDate: String
  expectedVersion: Int
}
```

Task 契约（additive）：`Task.moduleIds: [ID!]!`；`CreateTaskInput.moduleIds: [ID!]`；`UpdateTaskInput.moduleIds: [ID!]`（传 `[]` 清除）。

### Query / Mutation

- `projectModules(projectId: ID!): [Module!]!`
  - 需 `WORKSPACE_READ` + 项目可见性（`requireVisibleProject`，Agent Token 受 `allowedProjectIds` 限制）；
  - 按开始日期升序（无日期排后），再按创建时间；
- `module(id: ID!): Module`（不存在返回 `null`；存在时校验其项目可见性）；
- `createModule(input)`：需 `WORKSPACE_WRITE` + 项目可见；审计 `module.created`；
- `updateModule(input: { id, ..., expectedVersion? })`：需 `WORKSPACE_WRITE` + 项目可见；审计 `module.updated`；
- `deleteModule(id)`：需 `WORKSPACE_WRITE` + 项目可见；审计 `module.deleted`；
- 全部写操作通过 `toGraphQLError(..., 'BAD_USER_INPUT')` 返回可读错误。

### SavedView 扩展（同属 P1-1b）

- `TaskViewFilters` / `TaskViewFiltersInput` 新增 `cycleId` / `moduleId`（支持特殊值 `none` 表示无周期 / 未加入任何模块）；
- `SavedViewGroupBy` 新增 `cycle` / `module`；`module` 分组下一个属于多个模块的任务会出现在每个模块分组中（无模块归入 `none`）；
- 过滤、分组与规范化纯函数位于 `src/domain/savedView.ts`，同时被 SavedView、URL 分享状态、Insights 与公开分享复用。

## 3. MCP 工具

新增 operation 文件并同步生成远程 MCP 清单 / schema：

- Read（归类 `WORKSPACE_READ`）：`ProjectModules(projectId)`、`GetModule(id)`
- Write（归类 `WORKSPACE_WRITE`）：`CreateModule`、`UpdateModule`、`DeleteModule`
- Task 相关 operation（`CreateTask / UpdateTask / GetTask / ListTasks`）选择集增加 `moduleIds`；
- `ListSavedViews` 选择集增加 `filters.cycleId` / `filters.moduleId`。

## 4. 前端

- 新增项目页签 **模块（`?tab=modules`）**（`src/components/project/ModulesPanel.tsx`，加入 `PROJECT_TAB_IDS` / `DEFAULT_PROJECT_TABS` 与 `projectTabMeta`）；
- 模块页签支持：创建模块（标题 / 说明 / 状态 / 负责人 / 成员 / 起止日期）、列表展示负责人/成员/日期/实时进度、更新状态、删除模块、向模块添加 / 移除项目任务（调用 `UpdateTask.moduleIds` 并刷新任务与模块进度）；
- 项目页签加载项目周期与模块选项；`TaskViewBar` 的筛选面板新增「周期 / 模块」下拉（含「无周期 / 无模块」），分组新增「周期 / 模块」；TaskList / ProjectListPanel 提供对应分组标题；
- 既有项目的 localStorage 页签列表不会自动包含新页签，可通过页签栏「+」添加「模块」。

## 5. 与其他功能的关系

- **Cycle / Milestone**：独立维度；同一任务可同时属于一个 Cycle、一个 Milestone 和多个 Module；
- **Proposal**：Proposal 是目标聚合卡片；Module 是交付范围 / 时间边界，二者不互斥；
- **Webhook v2**：`task.updated` 的 `previous_attributes` 会自动包含 `moduleIds` 变更（`diffWebhookAttributes` 通用字段 diff）；
- **Share Link**：公开分享仍按允许字段清单脱敏，不暴露内部 `moduleIds` / `cycleId`；
- **删除保护**：删除模块 / 清空 moduleIds 不会删除任务，也不会改变任务状态机与证据门禁。

## 6. 已知边界与后续

- Module 没有独立的「完成」mutation（通过 `updateModule(status: completed)` 即可）；状态不会自动按日期切换；
- Module 页签 UI 聚焦创建 / 状态 / 删除 / 任务归属与进度；标题 / 说明 / 日期 / 成员的完整编辑可通过 GraphQL / MCP 或后续 UI 补充；
- 一个任务可属于多个 Module；不支持模块嵌套 / 层级；
- 多实例部署下 `modules.json` / `tasks.json` 写入仍受现有单进程 enqueue + 文件锁边界约束。

## 7. 验证

- 领域测试：`tests/domain/module.test.ts`（进度、状态校验、成员归一化、存储归一化）；`tests/domain/savedView.test.ts` 覆盖 `cycleId` / `moduleId` 过滤与 `cycle` / `module` 分组；
- 服务端测试：`tests/server/modules.test.ts`：
  - 创建 / 校验 / 项目内标题唯一（忽略大小写）/ 成员与负责人校验 / 日期与状态 / 乐观锁 / 列表排序；
  - 任务多模块归属、同项目守卫、换项目清空、删除模块移除 `moduleIds` 并递增 version；
  - GraphQL create / update / delete、Task moduleIds、模块进度实时统计与 private 任务可见性过滤、审计事件；
  - SavedView 持久化 `cycleId` / `moduleId` 筛选与 `module` 分组；
- `pnpm check` 与 `pnpm build` 全通过。
