# 可复用 Skills 库与 Expert 绑定（Plane P1-3a）

> 来源：Plane 功能调研报告第 5 节 P1-3（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`）。
> 实现任务：Plane P1-3a。
> 目标：把 Expert / Agent guidance 中重复的流程规则沉淀为可复用的 Skill 实体；Expert 通过 `skillIds[]` 绑定多个同工作区已启用 Skill；运行时按「基础角色 / Expert Job → Skills → Agent guidance → Memory」注入；运行记录只保存 `skillIds / skillVersions`，不保存 instructions 全文。

## 1. 领域模型与存储

`<workspace dataDir>/skills.json`：

```json
{
  "version": 1,
  "skills": [
    {
      "id": "uuid",
      "workspaceId": "workspace-id",
      "projectId": "project-id | null",
      "name": "Idea Refine",
      "description": "refine ideas",
      "instructions": "## Step 1\n...",
      "enabled": true,
      "version": 1,
      "createdBy": "userId | agentId",
      "createdAt": "ISO",
      "updatedAt": "ISO"
    }
  ]
}
```

规则（`src/domain/skill.ts`、`server/skills.ts`）：

- **归属**：Skill 归属工作区；`projectId = null` 为工作区级（适用于所有项目），否则仅对指定项目生效；项目必须存在于当前工作区；
- **名称**：必填，≤80 字符，同一工作区唯一（忽略大小写与首尾空白）；
- **描述**：可选，≤500 字符；
- **指令**：必填 Markdown，≤20000 字符；
- **启用**：`enabled` 默认 true；启用/停用幂等（相同状态不递增版本）；
- **版本**：每次更新 / 启停递增；`updateSkill` / `setSkillEnabled` 支持 `expectedVersion` 乐观锁，冲突返回 `Skill 版本冲突：当前版本为 N，请刷新后重试`；
- **删除**：删除 `skills.json` 中记录，并由 `deleteSkill` resolver 调用 `removeSkillFromExperts` 清理所有 `Expert.skillIds` 引用（递增专家 version）；写入均经 `storage.enqueue + writeTextAtomic`，按工作区隔离。

## 2. 权限与审计

- **读取**：工作区成员（Human）或带 `TASKS_READ` 的 Agent Token；
  - `skills(projectId)` 传入项目时只返回**工作区级 + 该项目适用的全部 Skills**（含禁用项，由调用方过滤）；不传返回工作区全部 Skills；
  - `skill(id)` 存在时返回；Agent Token `allowedProjectIds` 不包含 Skill 所属项目时返回 `null`；查询某项目 Skills 受 `requireVisibleProject` 限制；
- **写入**：Human 工作区 `owner / admin`，或带 `WORKSPACE_WRITE` 的 Agent Token（只读 Token 自动拒绝）；Human `member` 只读，写操作返回 `FORBIDDEN`；
- **审计**：`skill.created / skill.updated / skill.enabled / skill.disabled / skill.deleted`，detail 仅记录 `name / projectId / enabled / version`，**不写 instructions 全文**。

## 3. GraphQL API

```graphql
type Skill {
  id: ID!
  workspaceId: ID!
  projectId: ID
  name: String!
  description: String!
  instructions: String!
  enabled: Boolean!
  version: Int!
  createdBy: String!
  createdAt: String!
  updatedAt: String!
}

input CreateSkillInput {
  name: String!
  description: String
  instructions: String!
  projectId: ID
  enabled: Boolean
}

input UpdateSkillInput {
  id: ID!
  name: String
  description: String
  instructions: String
  projectId: ID
  enabled: Boolean
  expectedVersion: Int
}
```

Query / Mutation：

- `skills(projectId: ID): [Skill!]!`
- `skill(id: ID!): Skill`
- `createSkill(input)` / `updateSkill(input: { id, ..., expectedVersion? })`
- `setSkillEnabled(id, enabled, expectedVersion?)`
- `deleteSkill(id): Boolean!`（清理 Expert 引用）

## 4. Expert 绑定

- `Expert.skillIds: [ID!]!`；`CreateExpertInput.skillIds` / `UpdateExpertInput.skillIds`；
- 校验（`validateExpertSkillIds`）：
  - 最多 20 个、去重、去空；
  - 每个 id 必须是当前工作区存在的 Skill；
  - **新增绑定**必须是已启用 Skill（已停用 Skill 报错 `Skill ... 已停用，不能绑定到专家`）；
  - 更新专家时若保留既有绑定，允许其指向已停用的 Skill（避免因 Skill 停用导致专家其他字段无法编辑），运行时自动跳过禁用项；
- 旧 Expert 记录缺少 `skillIds` 时归一化为 `[]`；`Expert.skills`（旧提示片段）保留原有语义，不迁移。

## 5. 运行时注入与运行记录

- 注入顺序由纯函数 `composeAgentInstructions` 固定：**基础角色（含 Expert Job / 旧 skills 片段）→ Skills → Agent guidance → Memory**；
- Skills 来源：`resolveExpertSkillsForRun(expert, projectId)`：
  - 仅当本次运行指定了 `expertId` 且 Expert 绑定 `skillIds` 时注入；
  - 按 `Expert.skillIds` 顺序，跳过缺失 / 已禁用 / 非当前项目专用的 Skill；
  - `buildSkillPromptSection` 生成 `## Skills（可复用指令库）` 区段，包含安全声明（不得覆盖基础角色安全规则 / 工具白名单 / 审批策略 / 权限边界），默认总预算 12000 字符，超出截断并标记 `[truncated]`；
- 运行记录（`AgentRunRecord`，`<dataDir>/agent-runs.json`）新增：
  - `skillIds: [ID!]`（按注入顺序）；
  - `skillVersions: [AgentRunSkillVersion!]`（`{ skillId, name, version }`）；
  - **不保存 instructions 全文**；旧记录读取时归一化为空数组；
- `runAgent`、`runTeamPipeline` 等经 `expertId` 的路径自动生效；未指定 Expert 的运行不注入 Skills。

## 6. MCP 工具

- Read（归类 `TASKS_READ`）：`ListSkills(projectId?)`、`GetSkill(id)`
- Write（归类 `WORKSPACE_WRITE`）：`CreateSkill`、`UpdateSkill`、`SetSkillEnabled`、`DeleteSkill`
- Expert 相关 operation（`ListExperts / GetExpert / CreateExpert / UpdateExpert / AddExpertFromTemplate`）选择集增加 `skillIds`；
- 远程 MCP 中 Skill 写操作需要带 `WORKSPACE_WRITE` 的 Agent Token（只读 Token 拒绝）；Human 成员只读。

## 7. 与其他功能的关系

- **Expert / Agent Runtime**：Expert Job 与旧 `skills` 提示片段继续由 `applyExpertToResolvedAgent` 追加在基础角色后；Skill 库由运行时在其后、guidance 之前注入；
- **Agent guidance / Memory**：顺序固定为 Skills → guidance → memory，互不覆盖安全边界；
- **Automations / Delegated Agent**：经 `expertId` 运行时自动带出绑定 Skills；
- **Context links**：暂未为 Skill 增加 `workingplane://` URI / 链接索引（后续按需扩展）；
- **配置即代码（P1-4）**：后续可将 Skills 导出到 `workingplane.yaml`（不含密钥）。

## 8. 已知边界与后续

- 本轮聚焦模型 / CRUD / 运行时注入 / Expert 绑定 / GraphQL / MCP / 测试与文档；**设置页 Skills 管理 UI 留待 P1-3b 或后续 UI 任务**；
- Skill 仅支持纯 Markdown 指令，不执行代码、不附带脚本或外部资源文件；不支持个人级 Skill / 版本历史正文（仅版本号递增）；
- 同名 Skill 不允许存在于同一工作区（即使分属不同项目）；
- 未实现 Slash command 直接调用 Skill。

## 9. 验证

- 领域测试：`tests/domain/skill.test.ts`（记录归一化、id 去重、`buildSkillPromptSection` 顺序 / 安全声明 / 预算截断、版本引用）；
- 服务端测试：`tests/server/skills.test.ts`：
  - Skill CRUD / 唯一名 / 校验 / 乐观锁 / 启停幂等 / 删除 / 审计不含 instructions；
  - 权限：owner/admin 可写、member 只读、Agent `TASKS_READ` 可读 / `WORKSPACE_WRITE` 可写 / 只读 Token 拒绝 / `allowedProjectIds` 限制；
  - Expert 绑定：同工作区存在性、新增绑定仅允许启用 Skill、已有绑定保留、删除 Skill 清理引用并递增 version；
  - 运行时：`resolveExpertSkillsForRun` 按 Expert 顺序并过滤禁用 / 跨项目，`composeAgentInstructions` 顺序 基础角色 → Skills → guidance → Memory；
  - 运行记录归一化 `skillIds / skillVersions`，且不包含 instructions 全文；
- `pnpm check` 与 `pnpm build` 全通过。
