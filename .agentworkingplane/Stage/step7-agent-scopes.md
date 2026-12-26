# Step 7 报告：Agent 权限 Scope

> 日期：2026-12-24
> 顺序优化项 1：为 Agent API Token 增加细粒度权限范围（scope），替代原先 Token 拥有工作区全部数据权限的行为。

## 1. 权限范围设计

| Scope | 允许的操作 |
| --- | --- |
| `TASKS_READ` | `Query.tasks / task`、订阅 `taskChanged` |
| `TASKS_WRITE` | `createTask / updateTask / claimTask / releaseTask / deleteTask` |
| `ACTIVITY_READ` | `Query.activity / memoBody / reviewBody`、订阅 `activityChanged` |
| `ACTIVITY_WRITE` | `createMemo / updateMemo / createSubmission / createReview / deleteActivity` |
| `WORKSPACE_READ` | `Query.workspace / contextMap / researchReports / researchBody / users` |
| `WORKSPACE_WRITE` | `createResearch` |
| `REPO_READ` | `Query.stages / stageBody / gitTree / readme` |

规则：

- Human 登录会话不受 scope 限制；
- Agent Token 每次访问受保护字段时由 `requirePrincipal(context, scope)` 检查，缺少权限返回 GraphQL 错误：
  - `message`: `Agent Token 缺少权限：<SCOPE>`
  - `extensions.code`: `FORBIDDEN`
  - `extensions.requiredScope`: 所需 scope
- 创建 Token 时 `scopes` 省略 → 默认授予全部 7 个 scope（兼容 Step 6 行为）；显式传入但不能为空（`至少选择一个权限范围`），非法/重复值自动过滤去重；
- 旧版本 Agent 记录没有 `scopes` 字段时按「全部权限」处理（兼容已有 Token）；
- 仅 Human 可管理 Token（`agents / createAgentToken / revokeAgentToken` 仍走 `requireUser`），Agent Token 不能创建/吊销 Token 或切换工作区。

## 2. 改动文件

| 文件 | 改动 |
| --- | --- |
| `server/agents.ts` | 新增 `AGENT_SCOPES` / `AgentScope`；`PublicAgent` 与 `AgentRecord` 增加 `scopes`；`createAgentToken` 接收并校验 scopes；旧记录兼容全量 scopes |
| `server/context.ts` | context 中 `agent` 携带 `scopes`（`PublicAgent` 更新） |
| `server/graphql/schema.ts` | 新增 `enum AgentScope`；`Agent.scopes: [AgentScope!]!`；`CreateAgentTokenInput.scopes: [AgentScope!]` |
| `server/graphql/resolvers.ts` | `requirePrincipal(context, scope?)` 增加 scope 校验与 `FORBIDDEN` 错误；为全部 Query / Mutation / Subscription 按表映射所需 scope；`createAgentToken` 入参支持 `scopes` |
| `src/apollo/agentsGraphql.ts` | `AgentFields` fragment 增加 `scopes` |
| `src/components/settings/AgentTokensSection.tsx` | 创建表单增加 7 个权限范围复选框（默认全选），未选时提示；提交携带 `scopes`；Agent 列表显示已授予的 scope 行 |
| `src/i18n/translations.ts` | 新增「权限范围」「至少选择一个权限范围」英文翻译 |
| `mcp/schema.graphql` | 重新生成，包含 `AgentScope`、`Agent.scopes`、`CreateAgentTokenInput.scopes` |
| `mcp/README.md` | 更新权限范围说明 |

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 通过 |
| GraphQL Scope 集成脚本（16 项断言全部通过） | - 创建 `Reader` Token（`TASKS_READ, ACTIVITY_READ`）→ 返回 scopes 正确；可 `tasks` 与 `activity` 查询；`createTask` 被拒 `FORBIDDEN / requiredScope=TASKS_WRITE`；`createMemo` 被拒 `ACTIVITY_WRITE`；`workspace` 被拒 `WORKSPACE_READ`；`stages` 被拒 `REPO_READ`<br>- 创建 `Writer` Token（`TASKS_WRITE, ACTIVITY_WRITE, WORKSPACE_READ, REPO_READ`）→ `createTask` 成功；`createMemo` 成功且 actor 为 agent；因无 `TASKS_READ`，`tasks` 查询被拒；`workspace` 与 `stages` 可读；`createResearch` 被拒 `WORKSPACE_WRITE`<br>- 省略 `scopes` 的 Token 默认 7 个 scope，可读 tasks + workspace<br>- `scopes: []` 被拒「至少选择一个权限范围」<br>- 任务与活动清理完成 |
| Apollo MCP Server 端到端（受限 Token） | 使用 `Reader` Token 启动 MCP：`ListTasks` 工具调用成功（只读）；`CreateTask` 工具调用返回错误文本 `Agent Token 缺少权限：TASKS_WRITE`（`FORBIDDEN`），证明 MCP 链路继承 GraphQL scope 校验 |
| Playwright UI（5180） | 7 个 scope 复选框渲染正常；取消勾选 `TASKS_WRITE` 后创建 `Scoped UI Agent`：一次性 Token 显示、列表 scopes 行为 `TASKS_READ · ACTIVITY_READ · ACTIVITY_WRITE · WORKSPACE_READ · WORKSPACE_WRITE · REPO_READ`（不含 `TASKS_WRITE`）；点击 Revoke 成功；无 console 错误/警告 |
| 清理 | 测试任务/活动、临时 HOME 账号与 Token、后台 GraphQL/Vite/MCP 服务均已清理并停止 |

## 4. 已知边界

1. Scope 只控制 Agent Token 的 API 能力边界；**工作区与任务可见性仍是全员共享**（下一步顺序优化项：按用户的任务可见性 / 工作区隔离）。
2. MCP 工具本身未按 scope 隐藏：受限 Agent 能 `tools/list` 看到全部工具，但调用越权工具会收到 GraphQL `FORBIDDEN` 错误；如需在工具列表层面裁剪，需为每个 Token 启动独立 MCP 配置或使用支持按请求过滤的 MCP 网关。
3. Token 创建时默认全选 scope（兼容旧行为）；建议按最小权限手动取消不需要的写权限。
4. 审计记录（Actor）不包含 scope 信息，只记录 Agent 名称与模型标识。

## 5. 下一步（按顺序）

下一项：**按用户的任务可见性 / 工作区隔离**。待确认后实施。
