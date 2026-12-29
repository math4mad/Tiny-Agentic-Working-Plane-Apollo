# 专家与助手（持久化 Assistant 配置与助手市场模板）

工作区级「专家 / 助手」（Expert / Assistant）把 Agent 的角色配置从一次性请求参数升级为**持久化配置**：名称、头像、职责 Job、基础角色、模型、工具白名单、审批策略、技能提示片段、默认项目 / 工作区、权限与可调用专家。专家配置**只能收窄**内置角色的安全边界，不能放宽模型 allowlist、工具白名单或审批策略；**不保存任何 API Key / Token / 密钥字段**。

## 1. 数据模型

存储位置：`<workspace dataDir>/experts.json`（与当前工作区隔离）：

```json
{
  "version": 1,
  "experts": [
    {
      "id": "uuid",
      "name": "安全研发助手",
      "avatar": "🛠️",
      "description": "…",
      "job": "职责 Job（提示词），叠加在基础角色安全规则之后",
      "baseRole": "coding",
      "model": "opencode-go/deepseek-v4.1-flash",
      "effort": "high",
      "tools": ["read_file", "write_file"],
      "approvalPolicy": "deny_high_risk",
      "skills": ["先读后写"],
      "defaultProjectId": null,
      "defaultWorkdir": null,
      "permissions": { "editRoles": ["owner", "admin"], "useRoles": ["owner", "admin", "member"] },
      "canCallExpertIds": [],
      "enabled": true,
      "templateId": null,
      "createdBy": "user-id",
      "createdAt": "…",
      "updatedAt": "…",
      "version": 1
    }
  ]
}
```

字段说明：

| 字段 | 说明 / 校验 |
| --- | --- |
| `name` | 必填，≤80 字符；同一工作区内忽略大小写唯一 |
| `avatar` / `description` | 头像短标识 ≤16 字符（默认 `🤖`）；简介 ≤500 字符 |
| `job` | 必填，≤8000 字符；仅作为附加职责提示词，不能覆盖安全规则 |
| `baseRole` | `plan` / `coding` / `test` / `reviewer` / `research` 之一 |
| `model` | 可选 `provider/model`；复用 `validateTeamModelId` 校验 provider，并受工作区 Agent 策略 `allowedModels` 约束；null 表示跟随默认 / 工作区策略 |
| `effort` | 可选推理强度元数据（`[A-Za-z0-9_-]{1,32}`），当前仅存储展示 |
| `tools` | 必须是 `baseRole` 内置工具的子集（最多 10 个）；空数组表示不使用工具 |
| `approvalPolicy` | `inherit`（沿用基础角色与工作区策略）或 `deny_high_risk`（运行时从有效工具集中移除 `write_file` / `run_command` / `dispatch_cli_agent`）；不能放宽 |
| `skills` | 最多 20 条、每条 ≤200 字符，仅作为提示片段追加说明，不执行代码 |
| `skillIds` | 绑定的可复用 Skills 库 id 列表（最多 20、同工作区存在、新增绑定须为启用 Skill；运行时按顺序注入，见 `docs/skills.md`） |
| `defaultProjectId` | 可选；必须是当前工作区组织中的项目 |
| `defaultWorkdir` | 可选；必须是当前实例已注册的工作区目录（或当前根目录）；仅存储展示，不扩展文件权限 |
| `permissions` | `editRoles` 至少包含 `owner` 或 `admin`（默认 `owner/admin`）；`useRoles` 非空（默认三者）；角色为 `owner/admin/member` |
| `canCallExpertIds` | 最多 20 个；禁止自引用、不存在目标与任何环；删除专家时自动清理其他专家中的引用并递增其版本 |
| `enabled` | 停用后不可用于新的运行；`owner/admin` 仍可查看和管理 |
| `templateId` | 若由静态模板创建则记录模板 id；模板必须存在 |
| `version` | 乐观锁版本号；更新 / 启停支持 `expectedVersion`，冲突返回 `CONFLICT` |

## 2. 权限与可见性

| 操作 | owner | admin | member | Agent Token |
| --- | --- | --- | --- | --- |
| 列出 / 读取专家 | 全部 | 全部 | 仅启用且 `useRoles` 含 `member` | 全部（需 `TASKS_READ`） |
| 创建 / 模板一键添加 | 可以 | 可以 | 拒绝（`FORBIDDEN`） | 拒绝（Human only） |
| 编辑 / 启停 / 删除 | 按 `editRoles` | 按 `editRoles` | 按 `editRoles`（默认不含 member） | 拒绝（Human only） |
| 运行（Human） | `useRoles` 含 `owner` 且启用 | `useRoles` 含 `admin` 且启用 | `useRoles` 含 `member` 且启用 | — |
| 运行（Agent Token） | — | — | — | 仅要求专家启用，并受 Token scope 与任务可见性约束 |

写操作写入实例审计日志（`~/.agentworking-plane/audit-log.jsonl`）：`expert.created` / `expert.updated` / `expert.enabled` / `expert.disabled` / `expert.deleted`，`targetType=expert`，只记录名称、基础角色、启用状态、模板 id、工具数量与版本，**不写提示词 / Job / 技能全文**。

## 3. 运行时集成

`runAgent` / `runPlanAgent` / `runTeamPipeline` 以及 Chat 均支持可选 `expertId`：

1. 解析基础角色（内置模板 + `Task.team` 覆盖）后，加载专家并校验存在、已启用、`baseRole` 与运行角色一致；
2. `applyExpertToResolvedAgent` 合并：
   - `actorName = expert.name`；
   - `model` 若专家覆盖则使用专家模型（优先级高于 `Task.team`，`EffectivePolicySnapshot.modelSource = 'expert'`；仍受工作区 `allowedModels` 校验）；
   - `tools = base.tools ∩ expert.tools`；`approvalPolicy='deny_high_risk'` 时再移除高风险工具；
   - `instructions = base.instructions` 原样保留，再追加 `## 专家职责（Job）` 与 `## 专家技能 / 提示片段`（明确声明不得覆盖安全规则、工具白名单、审批策略或权限边界）；
   - `maxSteps` / 输出类型等仍由基础角色与工作区策略决定；
3. `AgentRunRecord` 新增可选 `expertId` / `expertName`（旧记录为 `null`），可在 `agentRun` / `agentRunList` / `agentRuns` 中查看；重试运行会沿用原专家（若专家已停用 / 删除则拒绝重试）；
4. `runTeamPipeline` 指定 `expertId` 时角色只能是专家 `baseRole`（`roles` 省略或恰为该角色），否则返回 `BAD_USER_INPUT`。

## 4. GraphQL API

Query：

- `experts: [Expert!]!` — 按当前主体角色过滤可见列表；`Expert.canEdit` / `Expert.canUse` 按当前请求主体计算；
- `expert(id: ID!): Expert` — 不可见返回 `null`；
- `expertTemplates: [ExpertTemplate!]!` — 静态助手市场模板（6 个，内置无网络依赖）；
- `checkExpertModel(model: String!): ExpertModelAvailability!` — 静态检查模型格式、provider 与工作区 `allowedModels`，**不发起真实计费调用**。

Mutation：

- `createExpert(input: CreateExpertInput!): Expert!`
- `updateExpert(input: UpdateExpertInput!): Expert!`（可带 `expectedVersion`）
- `setExpertEnabled(id: ID!, enabled: Boolean!, expectedVersion: Int): Expert!`
- `deleteExpert(id: ID!): Boolean!`（同时清理其他专家 `canCallExpertIds` 中的引用）
- `addExpertFromTemplate(input: AddExpertFromTemplateInput!): Expert!`（可覆盖 name/avatar/description/model/effort/enabled，仍走全部校验）

运行入参新增可选 `expertId`：`RunAgentInput`、`RunPlanAgentInput`、`RunTeamPipelineInput`；`AgentRunRecord` 新增 `expertId` / `expertName`。

## 5. 助手市场模板

静态模板定义在 `server/expertTemplates.ts`（`EXPERT_TEMPLATE_VERSION = '2026-12'`），`GET` 无网络依赖，一键添加后是普通可编辑专家：

| 模板 id | 名称 | 基础角色 | 类别 |
| --- | --- | --- | --- |
| `software-engineer` | 研发工程师 | coding | 研发 |
| `qa-tester` | 测试工程师 | test | 质量 |
| `code-reviewer` | 代码评审专家 | reviewer | 质量 |
| `researcher` | 调研分析师 | research | 研究 |
| `tech-writer` | 文档与运营助手 | research | 运营 |
| `delivery-planner` | 交付规划师 | plan | 规划 |

模板同样遵守工具子集与审批策略边界；`templateId` 不存在时创建 / 添加均拒绝。

## 6. 前端入口

- 设置面板新增工作区分区 **专家与助手**（`src/components/settings/ExpertsSettings.tsx`）：
  - 专家列表（头像 / 名称 / 角色 / 模型 / 工具 / 审批策略 / 权限 / 启停 / 只读标记）；
  - 创建 / 编辑表单（名称、头像、简介、Job、基础角色、模型、effort、工具白名单、审批策略、技能片段、默认项目、默认工作目录、编辑 / 使用角色、可调用其他专家、启用）；
  - 启停、删除确认（提示清理引用）、乐观锁冲突自动刷新并提示；
  - 助手市场模板卡片与一键添加；
  - 模型可用性检查；
  - owner / admin 可编辑；专家级权限不足或 member 只读展示。
- 项目 Chat 会话控制条新增 **专家助手** 选择（`ChatSessionControls.tsx`），会话状态持久化 `expertId`；选择专家时自动对齐其基础角色，发送 `runAgent` / `runTeamPipeline` 时携带 `expertId`。
- 相关文件：`src/domain/expert.ts`、`src/api/experts.ts`、`src/apollo/expertsGraphql.ts`、`src/components/settings/ExpertsSettings.tsx`。

## 7. MCP 操作

`mcp/operations/` 新增：`ListExperts`、`GetExpert`、`ListExpertTemplates`、`CreateExpert`、`UpdateExpert`、`DeleteExpert`、`AddExpertFromTemplate`；`RunAgent` / `RunTeamPipeline` 的 `input` 支持 `expertId`。Agent Token 只能读取专家 / 模板（需 `TASKS_READ`），创建 / 更新 / 删除仅限 Human 工作区所有者 / 管理员。

## 8. 测试与验证

- 单元测试：`tests/server/experts.test.ts`（12 个用例）覆盖存储归一化、CRUD / 乐观锁 / 重名 / 审计脱敏、权限与可见性、模型 allowlist / 工具子集 / 审批 / 技能 / 权限 / 项目 / 目录校验、canCall 自引用与环、删除清理引用、模板校验与添加、模型检查、工作区隔离、运行时合并与 `AgentRunRecord` 字段。
- GraphQL E2E：临时服务验证 owner 创建 / 更新（含版本冲突）/ 启停 / 模板添加 / 删除，member 只读与写拒绝，Agent Token 写拒绝，角色不匹配拒绝，`expertId` 运行时记录 `actorName` / 模型覆盖 / `modelSource='expert'` / `failureCategory='model_error'`。
- 质量门禁：`pnpm check`（typecheck / lint / 13 个测试文件 106 用例 / runtime data check）与 `pnpm build` 通过。

## 9. 边界与后续

- 专家配置只存仓库内工作区数据文件，跨实例并发写仍遵循单进程 `enqueue` 边界。
- `defaultProjectId` / `defaultWorkdir` 仅存储与展示，不自动切换当前运行上下文，也不放宽文件工具限制。
- `effort` 为元数据预留，当前不传给模型参数。
- `canCallExpertIds` 仅保存关系并做环校验，不自动编排子专家调用；长期记忆、自动派活与付费额度不在本阶段范围内。
