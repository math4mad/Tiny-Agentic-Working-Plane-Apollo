# 任务类型与项目自定义字段（Plane P1-2a）

> 来源：Plane 功能调研报告第 5 节 P1-2（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`）。
> 实现任务：Plane P1-2a。
> 目标：为项目提供轻量 Work item type（TaskType）与项目级自定义字段定义（ProjectCustomField）；任务通过 `Task.typeId` 选择类型、通过 `Task.customFields` 保存字段值；create / update / batch / Agent Token 写入统一校验，旧任务缺失字段兼容。前端表单 / 列表与可选 Estimate 留给 P1-2b。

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

Task 契约（additive）：`Task.typeId: ID`、`Task.customFields: JSON!`；`CreateTaskInput.typeId/customFields`；`UpdateTaskInput.typeId/customFields`；`BatchUpdateTaskPatchInput.typeId/customFields`。

### Query / Mutation

- `projectTaskTypes(projectId: ID!): [TaskType!]!`（默认类型排前，再按创建时间）
- `taskType(id: ID!): TaskType`
- `projectCustomFields(projectId: ID!): [ProjectCustomField!]!`
- `projectCustomField(id: ID!): ProjectCustomField`
- `createTaskType(input)` / `updateTaskType(input: { id, ..., expectedVersion? })` / `deleteTaskType(id)`
- `createProjectCustomField(input)` / `updateProjectCustomField(input: { id, ..., expectedVersion? })` / `deleteProjectCustomField(id)`

权限与审计：
- 查询需 `WORKSPACE_READ` + 项目可见性；写操作需 `WORKSPACE_WRITE` + 项目可见性；Agent Token 受 `allowedProjectIds` 与只读限制约束；
- 写操作审计：`task_type.created / updated / deleted`、`custom_field.created / updated / deleted`。

## 3. MCP 工具

新增 operation 文件并同步生成远程 MCP 清单 / schema：

- Read（`WORKSPACE_READ`）：`ProjectTaskTypes`、`GetTaskType`、`ProjectCustomFields`、`GetProjectCustomField`
- Write（`WORKSPACE_WRITE`）：`CreateTaskType`、`UpdateTaskType`、`DeleteTaskType`、`CreateProjectCustomField`、`UpdateProjectCustomField`、`DeleteProjectCustomField`
- Task 相关 operation（`CreateTask / UpdateTask / GetTask / ListTasks`）选择集增加 `typeId` 与 `customFields`；
- `BatchUpdateTasks` 输入 schema 支持 `typeId` / `customFields`。

## 4. 与其他功能的关系

- **P1-2b**：自定义字段前端表单 / 列表、可选 Estimate（`estimateSystem` + `Task.estimate`）与对应测试文档将在下一任务实现；
- **Proposal / Cycle / Module / Milestone**：独立维度，互不冲突；
- **Webhook v2**：`task.updated` 的 `previous_attributes` 自动包含 `typeId` / `customFields` 变更；
- **Share Link**：公开分享继续按允许字段清单脱敏，不输出 typeId / customFields；
- **SavedView / Insights**：过滤与指标暂时不按自定义字段查询（后续按需扩展）。

## 5. 已知边界

- 未实现公式字段、字段级权限、字段值历史版本；
- 修改字段类型 / options 不迁移旧任务已有值，后续读取按原值保留，下一次写入该任务字段时按新定义校验；
- 当前无前端字段配置 UI（P1-2b 实现任务表单 / 列表展示）。

## 6. 验证

- 领域测试：`tests/domain/customField.test.ts`（归一化、8 种字段类型值校验、默认值回填、必填、适用类型、成员校验、存储归一化）；
- 服务端测试：`tests/server/customFields.test.ts`：
  - TaskType 创建/唯一名/唯一默认/乐观锁/删除清理任务 typeId 与字段 appliesToTypeIds；
  - ProjectCustomField 创建/唯一名/options/defaultValue/成员默认值/适用类型/乐观锁/类型切换清默认/删除清理任务值；
  - GraphQL CRUD、Agent Token `allowedProjectIds` 限制、审计事件；
  - Task.create / update / batchUpdateTasks / Agent Token 创建统一必填与类型校验、默认值回填、旧任务仅改标题兼容、类型切换补字段、换项目清空、private 任务 customFields 可见性隔离；
- `pnpm check` 与 `pnpm build` 全通过。
