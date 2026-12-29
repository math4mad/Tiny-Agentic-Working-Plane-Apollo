# 任务类型、项目自定义字段与可选估算（Plane P1-2a / P1-2b）

> 来源：Plane 功能调研报告第 5 节 P1-2（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`）。
> 实现任务：Plane P1-2a（模型 / 校验 / GraphQL / MCP）与 P1-2b（前端表单 / 列表 / 看板 / 详情展示与可选 Estimate）。
> 目标：为项目提供轻量 Work item type（TaskType）与项目级自定义字段定义（ProjectCustomField）；任务通过 `Task.typeId` 选择类型、通过 `Task.customFields` 保存字段值；create / update / batch / Agent Token 写入统一校验，旧任务缺失字段兼容；项目级可选 Estimate（`none` 默认关闭 / `points` / `categories` / `time`）与 `Task.estimate`，不强制任何任务填写。

## 1. 领域模型与存储

`<workspace dataDir>/task-types.json`：

```json
{
  "taskTypes": [
    {
      "id": "uuid",
      "projectId": "project-id",
      "name": "Bug",
      "icon": "bug",
      "color": "#ef4444",
      "isDefault": false,
      "version": 1,
      "createdAt": "ISO",
      "updatedAt": "ISO"
    }
  ]
}
```

`<workspace dataDir>/project-custom-fields.json`：

```json
{
  "customFields": [
    {
      "id": "uuid",
      "projectId": "project-id",
      "name": "Severity",
      "type": "select",
      "options": ["High", "Low"],
      "required": true,
      "defaultValue": "High",
      "appliesToTypeIds": ["task-type-id"],
      "version": 1,
      "createdAt": "ISO",
      "updatedAt": "ISO"
    }
  ]
}
```

规则（`src/domain/customField.ts`、`server/customFields.ts`）：

### TaskType
- 归属单个项目；`name` 必填 ≤80，项目内唯一（忽略大小写与首尾空白）；
- `icon` ≤60、`color` ≤32（存储字符串，不强制配色格式）；
- 一个项目最多一个 `isDefault: true`；创建/更新某类型为默认时，自动取消同项目其他类型的默认标记；
- `updateTaskType` 支持 `expectedVersion` 乐观锁；
- 删除类型：清空相关任务的 `typeId`（递增任务 version）并从所有自定义字段 `appliesToTypeIds` 中移除该 id（递增字段 version）。

### ProjectCustomField
- 归属单个项目；`name` 必填 ≤120，项目内唯一（忽略大小写）；
- `type`: `text | number | date | select | multi_select | boolean | member | url`；
- `options`：`select` / `multi_select` 至少 1 个、最多 50 个、单个 ≤80 字符，归一化去重；其他类型强制为空数组；
- `required`: 默认 false；
- `defaultValue`: 可空；提供时按字段类型校验（`member` 还须为工作区成员）；更换字段类型且未显式传默认值时自动清空默认值；
- `appliesToTypeIds`: 引用的 TaskType 必须存在且属于同项目；空数组表示适用于项目内所有类型；
- `updateProjectCustomField` 支持 `expectedVersion` 乐观锁；
- 删除字段：从相关任务 `customFields` 中删除该字段键（递增任务 version），保留任务。

### Task.typeId 与 Task.customFields
- `Task.typeId: ID`（同项目，最多一个）；`CreateTaskInput.typeId` / `UpdateTaskInput.typeId`；创建时若未传 `typeId` 且项目存在默认类型，自动套用默认类型；
- `Task.customFields: JSON`（字段 id → 值，`Record<string, CustomFieldValue>`）；旧任务读取时归一化为 `{}`；
- **值类型校验**：
  - `text`：字符串（trim，≤10000 字符，空串归一化为缺失）；
  - `number`：有限数字；
  - `date`：`yyyy-mm-dd`；
  - `boolean`：布尔值；
  - `select`：字符串且必须在 options 内；
  - `multi_select`：字符串数组、去重、全部在 options 内；
  - `member`：字符串（工作区成员 id，服务端校验成员存在）；
  - `url`：`http://` / `https://` URL。
- **未知字段 id 拒绝**；传入 `null` / 空串 / 空数组视为清空该字段；
- **默认值回填**：applicable 字段未填写且有非空 `defaultValue` 时自动写入；
- **必填校验**：applicable（`appliesToTypeIds` 为空或包含当前 `typeId`）且 `required` 的字段缺失时报错 `<字段名>：必填自定义字段缺失`；
- **统一校验路径**：
  - `createTask`：始终校验必填与类型（含 Agent Token 创建）；
  - `updateTask`：仅当请求触及 `typeId` / `customFields` / `projectId` 时执行完整校验；只改标题/状态等不会因项目后来新增的必填字段阻塞旧任务（“旧任务缺失字段兼容”）；
  - `batchUpdateTasks`：可通过 patch 设置 `typeId` / `customFields`，触及字段时逐任务执行同样校验并写入 `failed[]`；
  - 更换项目且未显式传 `typeId` / `customFields` 时自动清空两者；显式传入时按新项目字段定义校验。
- **私有任务**：自定义字段随任务一起遵守 `canViewTask` 可见性，不可见成员读取不到任务（含 customFields）。

### 可选 Estimate（P1-2b）
- 项目级 `estimateSystem` 保存于 `<dataDir>/projects.json` 的 Project 上，取值 `none`（默认关闭）/ `points` / `categories` / `time`；
- `Task.estimate: String | null`，默认 null，不强制填写；
- 校验（`src/domain/estimate.ts`、`server/estimates.ts`，统一在 create / update / batch / Agent Token 路径）：
  - 空值（null / 空串）始终允许，表示清除估算；
  - `estimateSystem = none` 时拒绝非空估算：`项目未启用 Estimate 估算`；
  - `points`：正数（`1` / `3` / `1.5`），范围 0–10000，归一化为 `String(Number(value))`；
  - `categories` / `time`：非空短文本，≤40 字符（如 `M` / `L`、`2h` / `30m`）；
  - 更换项目且未显式传 `estimate` 时自动清空旧估算；显式传入时按新项目 `estimateSystem` 校验。
- 切换项目 `estimateSystem` 不会批量改写已有任务估算值；关闭后只是不再接受新的非空估算，已有值在 GraphQL / MCP 中仍可读取并可通过传 null 清除。

## 2. GraphQL API

### 类型 / 输入

```graphql
scalar JSON

type TaskType {
  id: ID!
  projectId: ID!
  name: String!
  icon: String!
  color: String!
  isDefault: Boolean!
  version: Int!
  createdAt: String!
  updatedAt: String!
}

enum CustomFieldType { text number date select multi_select boolean member url }

type ProjectCustomField {
  id: ID!
  projectId: ID!
  name: String!
  type: CustomFieldType!
  options: [String!]!
  required: Boolean!
  defaultValue: JSON
  appliesToTypeIds: [ID!]!
  version: Int!
  createdAt: String!
  updatedAt: String!
}
```

Project / Estimate 扩展：

```graphql
enum EstimateSystem { none points categories time }

type Project {
  # ...
  estimateSystem: EstimateSystem!
}
```

Task 契约（additive）：`Task.typeId: ID`、`Task.customFields: JSON!`、`Task.estimate: String`；`CreateTaskInput.typeId/customFields/estimate`；`UpdateTaskInput.typeId/customFields/estimate`；`BatchUpdateTaskPatchInput.typeId/customFields/estimate`。

### Query / Mutation

- `projectTaskTypes(projectId: ID!): [TaskType!]!`（默认类型排前，再按创建时间）
- `taskType(id: ID!): TaskType`
- `projectCustomFields(projectId: ID!): [ProjectCustomField!]!`
- `projectCustomField(id: ID!): ProjectCustomField`
- `createTaskType(input)` / `updateTaskType(input: { id, ..., expectedVersion? })` / `deleteTaskType(id)`
- `createProjectCustomField(input)` / `updateProjectCustomField(input: { id, ..., expectedVersion? })` / `deleteProjectCustomField(id)`
- `updateProjectEstimateSystem(projectId: ID!, estimateSystem: EstimateSystem!): Project!`（需 `WORKSPACE_WRITE`；审计 `project.estimate_system_updated`）
- `createProject(input.estimateSystem?)` 可在创建项目时指定估算系统（默认 `none`）。

权限与审计：
- 查询需 `WORKSPACE_READ` + 项目可见性；写操作需 `WORKSPACE_WRITE` + 项目可见性；Agent Token 受 `allowedProjectIds` 与只读限制约束；
- 写操作审计：`task_type.created / updated / deleted`、`custom_field.created / updated / deleted`、`project.estimate_system_updated`。

## 3. MCP 工具

新增 operation 文件并同步生成远程 MCP 清单 / schema：

- Read（`WORKSPACE_READ`）：`ProjectTaskTypes`、`GetTaskType`、`ProjectCustomFields`、`GetProjectCustomField`
- Write（`WORKSPACE_WRITE`）：`CreateTaskType`、`UpdateTaskType`、`DeleteTaskType`、`CreateProjectCustomField`、`UpdateProjectCustomField`、`DeleteProjectCustomField`
- Task 相关 operation（`CreateTask / UpdateTask / GetTask / ListTasks`）选择集增加 `typeId`、`customFields` 与 `estimate`；
- `BatchUpdateTasks` 输入 schema 支持 `typeId` / `customFields` / `estimate`；
- `UpdateProjectEstimateSystem`（`WORKSPACE_WRITE`）；`ListWorkspaceOrg` 选择集包含 `estimateSystem`。

## 4. 前端（P1-2b）

- **TaskFormDialog**：动态加载项目 TaskType 与 ProjectCustomField；提供任务类型选择、仅当项目启用时显示估算输入、按类型过滤的 `CustomFieldInputs` 动态表单（文本/数字/日期/单选/多选/布尔/成员/URL）；必填字段显示 `*` 并在提交前做客户端提示，服务端仍为最终校验；编辑旧任务时仅当类型 / 字段 / 估算实际变化才提交对应 patch，避免误触发必填校验。
- **TaskDetail**：显示任务类型选择、估算输入（项目关闭估算但任务已有值时仍显示以便清除）、自定义字段动态编辑区（`CustomFieldInputs` 复用）；变更经 Redux `updateRequested` 写回。
- **TaskRow / KanbanCard**：通过 `useProjectFieldMeta` 共享 TaskType / CustomField / 用户名缓存，展示任务类型徽标、估算值与最多 2 个自定义字段值。
- **Project Overview「任务类型、自定义字段与估算」区**（`ProjectFieldsSection`）：
  - 切换项目 Estimate 系统（none / points / categories / time），经 `updateProjectEstimateSystem` 保存并写回 Redux workspace；
  - 创建 / 删除 TaskType，设置默认类型；
  - 创建 / 删除 ProjectCustomField（名称 / 类型 / 选项 / 必填 / 默认值 / 适用类型）。
- 新增客户端 API：`src/api/customFields.ts`、`src/apollo/customFieldsGraphql.ts`、`src/hooks/useProjectFieldMeta.ts`、`src/components/CustomFieldInputs.tsx`；`workspaceOrgGraphql.ts` 增加 `Project.estimateSystem` 与 `UPDATE_PROJECT_ESTIMATE_SYSTEM_MUTATION`，`workspaceSlice` 增加 `projectUpdated`。

## 5. 与其他功能的关系

- **Proposal / Cycle / Module / Milestone**：独立维度，互不冲突；
- **Webhook v2**：`task.updated` 的 `previous_attributes` 自动包含 `typeId` / `customFields` 变更；
- **Share Link**：公开分享继续按允许字段清单脱敏，不输出 typeId / customFields；
- **SavedView / Insights**：过滤与指标暂时不按自定义字段查询（后续按需扩展）。

## 6. 已知边界

- 未实现公式字段、字段级权限、字段值历史版本；
- 修改字段类型 / options 不迁移旧任务已有值，后续读取按原值保留，下一次写入该任务字段时按新定义校验；
- Estimate 仅支持单值字符串，不提供燃尽图 / 按估算汇总统计（后续按需扩展）；切换估算系统不会批量迁移旧值。

## 7. 验证

- 领域测试：`tests/domain/customField.test.ts`（归一化、8 种字段类型值校验、默认值回填、必填、适用类型、成员校验、存储归一化、展示格式化）；`tests/domain/estimate.test.ts`（估算系统归一化、points/categories/time 校验、展示辅助）；
- 服务端测试：`tests/server/estimates.test.ts`（项目估算默认 none、切换系统与审计、points/categories/time/none 校验、create/update/batch、换项目清空与显式校验、CreateProjectInput.estimateSystem、非法系统/项目拒绝）；
- 服务端测试：`tests/server/customFields.test.ts`：
  - TaskType 创建/唯一名/唯一默认/乐观锁/删除清理任务 typeId 与字段 appliesToTypeIds；
  - ProjectCustomField 创建/唯一名/options/defaultValue/成员默认值/适用类型/乐观锁/类型切换清默认/删除清理任务值；
  - GraphQL CRUD、Agent Token `allowedProjectIds` 限制、审计事件；
  - Task.create / update / batchUpdateTasks / Agent Token 创建统一必填与类型校验、默认值回填、旧任务仅改标题兼容、类型切换补字段、换项目清空、private 任务 customFields 可见性隔离；
- `pnpm check` 与 `pnpm build` 全通过。
