# 配置即代码：项目配置包 YAML / JSON 导出导入（Plane P1-4）

> 来源：Plane 功能调研报告 P1-4（Project/Workspace Template + YAML 导入导出）。
> 目标：用一个可版本化的 `workingplane.yaml` / JSON 配置包复用「Human + Agent 工作流模板」，支持 dry-run 预览、引用校验、冲突策略与审计，并且**绝不覆盖运行时任务 / 活动数据、绝不导出密钥**。

## 1. 配置包结构（`schemaVersion: 1`）

根对象字段（`src/domain/projectConfig.ts` 定义领域类型与纯函数）：

| 字段 | 说明 |
| --- | --- |
| `schemaVersion` | 固定 `1`；导入时严格校验，其他版本拒绝 |
| `kind` | 固定 `workingplane.project-config` |
| `exportedAt` / `source` | 导出时间与源项目元信息（`projectId` / `projectName`），导入时可忽略 |
| `project` | 项目元信息：`name` / `description` / `overview` / `estimateSystem(none\|points\|categories\|time)`；`workflow`（`triageEnabled`、`autoCompleteChildrenOnParentDone`、`autoCompleteParentOnAllChildrenDone`、`timeTrackingEnabled`、`statusDisplay`：open / in_progress / review / completed 的 `label / color / order`）；`agentGuidance`（项目级 Agent guidance Markdown） |
| `savedViews` | 项目级 SavedView 定义：`name / description / filters / groupBy / sortBy / sortDirection / layout / visibleFields / isShared / pinned`；导出时仅保留可移植筛选字段（`statuses / priorities / buckets / tag / visibility / due / blocked / query`），**不导出**负责人 / 里程碑 / 周期 / 模块 / 任务类型等本地 id 引用 |
| `triageRules` | 项目相关 Triage 规则：`name / description / enabled / order / conditions / actions / expertRef`；项目引用导出为 `@project` 哨兵，导入时映射到目标项目；Expert 引用按名称解析为 `expertId` |
| `automations` | 项目 Automation 定义：`name / description / enabled / trigger / role / expertRef / instructions / capabilities`；**不含 webhook secret**：webhook 触发器仅导出 `{ type: "webhook", requiresSecret: true }`，导入时跳过该 Automation 并给出警告 `webhook_secret_not_included`（保留目标已有 webhook secret，不覆盖 / 不删除） |
| `experts` | 全部工作区 Expert 配置：`name / avatar / description / job / baseRole / model / effort / tools / approvalPolicy / skills / skillRefs / monthlyTokenBudget / monthlyCostBudgetUsd / permissions / enabled`；Skill 绑定以 `skillRefs` 名称引用表示；不包含任何模型密钥（密钥仍通过服务端环境变量提供） |
| `skills` | 项目可见的 Skill 配置：工作区级 Skill（`projectScoped: false`）与当前项目专属 Skill（`projectScoped: true`）：`name / description / instructions / enabled` |
| `taskTemplates` | 内置 Task 模板参考（只读参考，不参与导入写回） |
| `starterTasks` | 可选 starter tasks：`title` / 可选 `notes / priority / bucket / tags`；导出固定为 `[]`，导入时用于创建缺失任务（见 §3） |

**排除项**：不导出 / 不导入任务、活动（Memo / Submission / Review / Acceptance）、评论、运行记录、usage 账本、Inbox 等运行时数据；导出包不含 `workspaceId` / `projectId` 等实例内部配置绑定。

### 1.1 敏感字段拒绝

`findSensitiveConfigFields` 递归扫描配置根对象与嵌套结构，命中 `password / token / secret / apiKey / privateKey / credential / authorization / cookie` 等字段名（含 `*Secret*`、`endsWith('token')` 等变体）即视为敏感字段：

- 导出前断言：若出现敏感字段则直接拒绝导出（`配置包含敏感字段，拒绝导出：...`）；
- 导入时：根对象存在敏感字段则返回 `valid=false` 与 `配置包含敏感字段，拒绝导入：...`，不写入任何数据；
- 元数据字段 `requiresSecret`（布尔值，仅表示 webhook 需要凭证）豁免，不包含任何密钥值；`monthlyTokenBudget` 等合法预算字段不会误报。

## 2. 导出：`exportProjectConfig(projectId)`

- GraphQL Query `exportProjectConfig(projectId: ID!): ProjectConfigExport!`；
- 返回 `projectId / schemaVersion / config(JSON 对象) / yaml(String) / json(String)`；
- 权限：`WORKSPACE_READ` + 目标项目对当前主体可见；Agent Token 同样受 `allowedProjectIds` 约束；
- 审计：`project_config.exported`（detail 只记录 schemaVersion、字符数，不写配置正文）。

## 3. 导入：`importProjectConfig(projectId, payload, dryRun = false, conflictPolicy = merge)`

- GraphQL Mutation `importProjectConfig(...): ProjectConfigImportResult!`；
- `payload` 为 YAML 或 JSON 字符串（自动识别，解析失败返回 `valid=false`）；
- 权限：仅 **Human 工作区 owner / admin**（`requireWorkspaceManagerAudit`）；成员与 Agent Token 调用返回 `FORBIDDEN`；
- 返回：`projectId / valid / applied / dryRun / conflictPolicy / changes[{ resource, key, action(create\|update\|skip), reason }] / warnings / errors / created / updated / skipped`；
- **dry-run**：`dryRun=true` 时只解析、校验并返回完整计划（changes / warnings / errors），不写入任何数据；
- 校验顺序：payload 解析 → 敏感字段 → `schemaVersion` / `kind` → 结构归一化 → 引用校验（`skillRefs` 必须存在对应 Skill；Triage / Automation 的 `expertRef` 必须存在对应 Expert；项目引用 `@project` 或已存在项目 id）→ 生成变更计划；
- **不触碰运行时数据**：导入只创建 / 更新配置资源，绝不修改、删除或覆盖已有任务、活动、评论、运行记录；starter tasks 仅当目标项目不存在同名任务（忽略大小写与首尾空格）时才创建，已存在则跳过，**即使 `overwrite` 也不覆盖已有任务**；新建的 starter task 标记 `origin: "import"`。

### 3.1 冲突策略（按资源配置名称忽略大小写匹配）

| 资源 | `skip` | `merge` | `overwrite` |
| --- | --- | --- | --- |
| 命名资源（Skill / Expert / Triage 规则 / Automation / SavedView） | 已存在则保留，不更新 | 深合并：对象递归合并；数组取并集（已有项 + 新增项）；已有非空标量优先，仅空字段采用导入值 | 用导入字段替换已有资源（保留原 id） |
| 项目元信息（name / description / overview / estimateSystem） | 不变 | 仅填充当前为空的字段（name / description / overview；estimateSystem 为 `none` 时应用） | 替换导入的非空值 |
| 项目 workflow 设置 | 不变 | 应用导入的设置（statusDisplay 采用导入映射；完整 statusDisplay 始终归一化补齐四状态） | 替换为导入设置 |
| 项目 agentGuidance | 不变 | 仅当现有 guidance 为空时写入 | 替换为导入内容（空内容不写入） |
| starter tasks | 新建缺失标题，跳过已存在 | 同左 | 同左（绝不覆盖已有任务） |

**幂等性**：相同配置包与策略重复导入不会重复创建资源（按名称匹配已有资源）；重复 `skip` 导入时 `created=0 / updated=0`，starter tasks 也不会重复创建。

### 3.2 引用解析与特殊规则

- `skills` 先于 `experts` 处理，新创建的 Skill 可被同包的 `experts[].skillRefs` 引用；
- `experts[].skillRefs` 按 Skill 名称解析为 `skillIds`；缺失引用在校验阶段拒绝；
- `triageRules[].expertRef` / `automations[].expertRef` 按 Expert 名称解析为 `expertId`；
- Triage `conditions.projectId` / `actions.projectId` 与 Automation `trigger.filters.projectId` 中的 `@project` 导入时改写到目标项目；
- 若 Automation 引用的 Expert 在目标工作区已停用，导入跳过该自动化绑定的 Expert 并写入警告，不阻断整体导入；
- webhook Automation 不导入 secret（见 §1），warning 为 `Automation「...」为 webhook 触发器，配置包不包含 secret，已跳过导入`。

### 3.3 审计

- `project_config.exported`（Query）
- `project_config.import_preview`（dryRun）
- `project_config.imported`（写入成功）
- `project_config.import_failed`（校验失败 / 未应用）
- detail 记录 `conflictPolicy / dryRun / valid / created / updated / skipped / errors.length`，不写配置正文与敏感内容。

## 4. 权限与安全边界

- 导入仅 Human 工作区 owner / admin；导出需要 `WORKSPACE_READ` 且项目可见（成员、Agent Token 按项目范围过滤）；
- 导出包不包含 webhook secret、模型密钥、账号密码、Agent Token 等凭证；敏感字段名一律拒绝导出 / 导入；
- Expert 字段仍走既有 `createExpert / updateExpert` 校验，模型 / 工具 / 审批策略 / 权限角色沿用现有安全收窄规则；
- 配置写入沿用各资源的既有审计（`skill.* / expert.* / triage_rule.* / automation.* / saved_view.* / project.*` 等）以及本次导入的 `project_config.*` 审计。

## 5. GraphQL / MCP / CLI

### GraphQL

```graphql
query ExportProjectConfig($projectId: ID!) {
  exportProjectConfig(projectId: $projectId) {
    projectId
    schemaVersion
    yaml
    json
    config
  }
}

mutation ImportProjectConfig(
  $projectId: ID!
  $payload: String!
  $dryRun: Boolean
  $conflictPolicy: ConfigConflictPolicy
) {
  importProjectConfig(
    projectId: $projectId
    payload: $payload
    dryRun: $dryRun
    conflictPolicy: $conflictPolicy
  ) {
    valid applied dryRun conflictPolicy created updated skipped
    changes { resource key action reason }
    warnings errors
  }
}
```

### MCP

- `ExportProjectConfig`（`WORKSPACE_READ`）：返回 `config / yaml / json`；Agent Token 仅可导出可见项目；
- `ImportProjectConfig`：仅 Human 会话可用（加入远程 MCP `HUMAN_ONLY_TOOLS`，Agent Token 不暴露），需工作区 owner / admin；
- `mcp/schema.graphql` 与 `server/remoteMcpOperations.generated.ts` 已同步重新生成。

### CLI 脚本

`scripts/project-config.mjs` 通过 GraphQL 导出 / 导入（`WORKING_PLANE_URL` 默认 `http://127.0.0.1:4000/graphql`；认证用 `WORKING_PLANE_COOKIE` 或导出时的 `WORKING_PLANE_AGENT_TOKEN`）：

```bash
# 导出为 YAML（也可 --json 或 --out 文件）
node scripts/project-config.mjs export <projectId> --out workingplane.yaml

# dry-run 预览（不写入）
node scripts/project-config.mjs import <projectId> workingplane.yaml --dry-run --policy merge

# 应用导入（需 Human 会话 Cookie；conflictPolicy: skip | merge | overwrite）
WORKING_PLANE_COOKIE="wp_session=..." node scripts/project-config.mjs import <projectId> workingplane.yaml --policy overwrite
```

## 6. 测试与验收

- 领域测试 `tests/domain/projectConfig.test.ts`：冲突策略归一化、敏感字段扫描（`apiKey / password / token` 拒绝且不误伤 `monthlyTokenBudget` / `credentialPolicy` / `requiresSecret`）、`mergeConfigValues` 深合并语义、starter task 归一化；
- 服务端测试 `tests/server/projectConfig.test.ts`：
  - 导出 YAML 与 JSON 等价、包含项目 / workflow / guidance / SavedView / Triage / Automation / Expert / Skill / 模板，不含 webhook secret、运行时任务、本地 id 引用；webhook Automation 导出为 `requiresSecret: true`；
  - dry-run 不写任何数据；`skip / merge / overwrite` 差异（项目元信息、workflow、guidance、Skill / Expert / SavedView 深合并与覆盖）；重复导入幂等；已有任务在导入后字段与状态保持不变（含 overwrite）；
  - `schemaVersion` / 敏感字段 / 缺失 Skill 引用校验错误；webhook Automation 跳过警告且已有 secret 保留；缺失项目拒绝；
  - GraphQL 导出（成员可读）与导入预览（owner）、成员导入拒绝、审计 `project_config.exported / import_preview` 写入。
- `pnpm check` 与 `pnpm build` 全通过。

## 7. 已知边界

- 密码 / 密钥类字段无配置导出能力：模型密钥、MCP connector credential env 值、Webhook secret 必须由目标环境重新配置；
- webhook Automation 不能通过配置包迁移 secret，导入只跳过（不新建无 secret 的 webhook Automation）；
- Triage / Automation 条件与动作中的非项目内部 id（如状态、标签等简单值）按原样保存；引用型资源使用名称或 `@project`；未导出本地 assignee / milestone / cycle / module / task type id 的 SavedView 筛选；
- 导入不处理删除：配置包中移除的资源不会删除目标工作区已有资源；
- Merge 对项目 workflow 的 statusDisplay 直接采用导入映射（不逐状态与现有映射合并），导入值缺失的状态由 `normalizeStatusDisplayMap` 补默认值；
- 未提供前端配置导入 / 导出 UI（通过 GraphQL / MCP / CLI 使用）。
