# Step 39：持久化专家（Assistant）配置与助手市场模板（吸纳 Mira P1）

> 日期：2026-12-26
> 对应提案：`a1c71c4c-7436-4628-af53-fcd07c1d6216`（持久化专家（Assistant）配置与助手市场模板（吸纳 Mira P1））
> 对应任务：
> - `23234282-781c-440f-9f48-0bd7a9055b20` [P1-1] 数据模型 / 存储 / CRUD
> - `3c4208b5-bdb6-445d-b761-a17c4d2bce26` [P1-2] 校验 / 权限 / 安全 / 审计
> - `cda3b7f4-83dd-47b6-840e-2d98ca709769` [P1-3] GraphQL / MCP
> - `de930894-8d8c-4317-9522-50952d76b8c8` [P1-4] 静态模板库
> - `01831ed3-298a-4676-b20a-ad9573fecc2b` [P1-5] 运行时 expertId
> - `f22d0e18-3c61-4f0f-a96d-df6a49f55342` [P1-6] 前端入口 / 模板市场 / 模型检查
> - `92c9dc5b-7328-401e-945f-e0bf80ffda2e` [P1-7] 测试 / 文档 / 阶段评估
> 调研来源：`.agentworkingplane/Research/research-mira-app.md` P1（对标 Mira Assistant 持久化配置与模板思想）

## 1. 实现摘要

1. **数据模型 / 存储 / CRUD（P1-1）** — 新增 `src/domain/expert.ts` 与 `server/experts.ts`：
   - 工作区隔离存储 `<dataDir>/experts.json`（`{ version: 1, experts: [] }`），读写经 `storage.enqueue` + 原子写；
   - `Expert` 字段：`name / avatar / description / job / baseRole / model / effort / tools / approvalPolicy / skills / defaultProjectId / defaultWorkdir / permissions { editRoles, useRoles } / canCallExpertIds / enabled / templateId / createdBy / createdAt / updatedAt / version`；**不含任何密钥字段**；
   - `createExpert / updateExpert / setExpertEnabled / deleteExpert / readAllExperts`、`normalizeExpertRecord` 兼容旧/损坏字段；
   - 重名（忽略大小写）拒绝；更新 / 启停支持 `expectedVersion` 乐观锁；相同启停状态不递增版本；删除专家时同步清理其他专家 `canCallExpertIds` 中的引用并递增其版本。
2. **校验 / 权限 / 安全 / 审计（P1-2）**：
   - 模型复用 `validateTeamModelId` 且受工作区 Agent 策略 `allowedModels` 约束；工具必须是 `baseRole` 内置工具子集；`approvalPolicy` 仅 `inherit | deny_high_risk`；skills 数量/长度归一化；`defaultProjectId` 必须是工作区项目；`defaultWorkdir` 必须是已注册工作区目录或根目录；`permissions.editRoles` 必须包含 `owner` 或 `admin`、`useRoles` 非空；`canCallExpertIds` 禁止自引用 / 不存在目标 / 任何环；`templateId` 必须存在；
   - 权限：创建仅 owner/admin；编辑 / 启停 / 删除按 `editRoles`（默认 owner/admin）；列表 owner/admin 看全部、member 仅看已启用且 `useRoles` 含 member；运行时 Human 需 `useRoles` 含当前角色且启用，Agent Token 仅要求启用；
   - 审计：`expert.created / updated / enabled / disabled / deleted` 写入实例审计日志（只含名称 / 角色 / 启用 / 模板 / 工具数量 / 版本，**不写 Job / 技能全文**）。
3. **GraphQL / MCP（P1-3）**：
   - Query：`experts`、`expert(id)`、`expertTemplates`、`checkExpertModel(model)`；`Expert` 增加 `canEdit / canUse` 计算字段；
   - Mutation：`createExpert`、`updateExpert`、`setExpertEnabled`、`deleteExpert`、`addExpertFromTemplate`；错误映射 `FORBIDDEN / CONFLICT / BAD_USER_INPUT`；
   - `RunAgentInput / RunPlanAgentInput / RunTeamPipelineInput` 新增可选 `expertId`；`AgentRunRecord` 新增 `expertId / expertName`；`modelSource` 文档补充 `expert`；
   - MCP 新增操作：`ListExperts`、`GetExpert`、`ListExpertTemplates`、`CreateExpert`、`UpdateExpert`、`DeleteExpert`、`AddExpertFromTemplate`；重新生成 `mcp/schema.graphql`，更新 `mcp/README.md`。Agent Token 只能读取专家/模板，写操作返回 `FORBIDDEN`。
4. **静态模板库（P1-4）** — 新增 `server/expertTemplates.ts`（`EXPERT_TEMPLATE_VERSION='2026-12'`），内置 6 个只读无网络模板：`software-engineer / qa-tester / code-reviewer / researcher / tech-writer / delivery-planner`；均遵守工具子集与审批边界；`addExpertFromTemplate` 支持覆盖名称/头像/描述/模型/effort/enabled（仍走全部校验）。
5. **运行时 `expertId`（P1-5）**：
   - 新增 `server/agent/expertRuntime.ts`：`applyExpertToResolvedAgent` 以基础角色为安全基线，`actorName=expert.name`、`model` 专家覆盖（优先级高于 `Task.team`）、`tools = base ∩ expert`、`deny_high_risk` 再移除高风险工具、`instructions` 保留基础安全规则后追加 Job / skills；
   - `server/agent/policy.ts` `modelSource` 新增 `'expert'`，专家模型仍受工作区 allowlist 校验；
   - `runtime.ts` 的 `runAgent` / `runPlanAgent` 与 `pipeline.ts` 的 `runTeamPipeline` 支持 `expertId`：校验专家存在/启用/`baseRole` 匹配；`runTeamPipeline` 指定专家时角色只能是专家 `baseRole`；运行记录写入 `expertId / expertName`；`retryAgentRun` 沿用原专家；
   - Chat 会话状态新增 `expertId`（本地持久化），发送 `runAgent / runTeamPipeline` 时携带专家；控制条新增「专家助手」选择并自动对齐基础角色。
6. **前端入口 / 模板市场 / 模型检查（P1-6）**：
   - 设置面板新增工作区分区 **专家与助手**（`src/store/uiSlice.ts`、`registry.ts`、`SettingsPanel.tsx`、`ExpertsSettings.tsx`）；`src/apollo/expertsGraphql.ts`、`src/api/experts.ts`；
   - 列表 / 创建 / 编辑 / 启停 / 删除 / 权限与可调用专家配置；member 只读；乐观锁冲突刷新并提示；
   - 助手市场模板卡片一键添加；模型可用性静态检查；新增英文 i18n 条目。
7. **测试 / 文档 / 阶段评估（P1-7）**：
   - 新增 `tests/server/experts.test.ts`（12 用例）；全套 `pnpm check`：13 个测试文件 / 106 用例通过，`pnpm build` 通过；
   - 临时服务 GraphQL E2E 验证 owner CRUD + 版本冲突 + 启停 + 模板添加/删除、member 只读与写拒绝、Agent Token 写拒绝、角色不匹配拒绝、`expertId` 运行记录（`actorName / model / modelSource='expert' / failureCategory='model_error'`）；
   - 新增 `docs/expert-assistants.md`，更新 `docs/README.md`、`docs/architecture.md`、`docs/agent-guide.md`、`llms.txt`、`README.md`、`mcp/README.md`。

## 2. 改动文件

新增：
- `src/domain/expert.ts`
- `server/experts.ts`、`server/expertTemplates.ts`、`server/agent/expertRuntime.ts`
- `src/apollo/expertsGraphql.ts`、`src/api/experts.ts`、`src/components/settings/ExpertsSettings.tsx`
- `mcp/operations/ListExperts.graphql`、`GetExpert.graphql`、`ListExpertTemplates.graphql`、`CreateExpert.graphql`、`UpdateExpert.graphql`、`DeleteExpert.graphql`、`AddExpertFromTemplate.graphql`
- `tests/server/experts.test.ts`
- `docs/expert-assistants.md`、`.agentworkingplane/Stage/step39-expert-assistants.md`

修改：
- `server/agent/runtime.ts`（`expertId` 加载/校验/合并/记录）
- `server/agent/pipeline.ts`（`expertId` 角色约束与透传）
- `server/agent/policy.ts`（`modelSource='expert'`）
- `server/agent/team.ts`、`server/agent/runs.ts`（`expertModelOverride` / `expertId` / `expertName`）
- `server/graphql/schema.ts`、`server/graphql/resolvers.ts`、`mcp/schema.graphql`
- `src/store/uiSlice.ts`、`src/components/settings/registry.ts`、`SettingsPanel.tsx`
- `src/domain/agentChat.ts`、`src/store/agentChatSession.ts`、`src/store/agentChatPersistence.ts`、`src/api/agentRuntime.ts`、`src/components/project/chat/ChatSessionControls.tsx`
- `src/i18n/translations.ts`
- `README.md`、`docs/README.md`、`docs/architecture.md`、`docs/agent-guide.md`、`llms.txt`、`mcp/README.md`

## 3. 验证记录

- `pnpm check`：
  - `tsc -b` 通过；
  - `eslint .` 通过；
  - `vitest run`：13 个测试文件、106 个用例全部通过（新增 `tests/server/experts.test.ts` 12 个用例）；
  - `check:runtime` 通过（45 allowed report files tracked）。
- `pnpm build`：前端 Vite build 与服务端 esbuild bundle 通过。
- 临时服务 E2E（port 4313，独立 HOME/WORKING_PLANE_ROOT，已清理）：
  - 6 个静态模板返回；`checkExpertModel` 可用/不可用判定正确；
  - 非法工具被拒；owner 创建/更新（`expectedVersion` 冲突返回 `CONFLICT`）/启停/模板添加/删除成功；
  - member 列表只读、写操作 `FORBIDDEN`、停用专家对 member 不可见；
  - Agent Token 列表可读、写操作 `FORBIDDEN`；
  - `expertId` 角色不匹配返回 `BAD_USER_INPUT`；匹配运行生成记录：`expertId/expertName`、`actorName=专家名称`、`model` 为专家模型、`modelSource='expert'`、`failureCategory='model_error'`；
  - 删除后引用清理与列表刷新正确。
- 形式服务重启与健康检查：见 `:4000` 服务日志（`/health` 正常）。

## 4. 阶段评估与边界

- 可行性 / 安全性：方案在现有 B/S GraphQL 架构与会话鉴权上平滑落地，未引入外部依赖或付费调用；专家配置通过交集与 allowlist 实现「只收窄不放宽」，无密钥存储，权限与审计边界清晰，**结论：可行且已完成**。
- 边界：
  - `effort` 仅作为元数据存储展示，未传给模型参数；
  - `defaultProjectId` / `defaultWorkdir` 仅存储与展示，不自动切换运行上下文或放宽文件工具限制；
  - `canCallExpertIds` 仅保存关系与环校验，不自动编排子专家调用；
  - 专家配置存于工作区数据文件，跨实例并发写仍受单进程 `enqueue` 边界约束；
  - 长期记忆、自动派活与付费额度不在本提案范围。
