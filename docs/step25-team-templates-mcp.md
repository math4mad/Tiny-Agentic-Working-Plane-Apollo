# Step 25 实现与评估报告：多角色 Team 模板 + MCP 对外服务

> 日期：2026-12-25
> 对应任务：`f22d6c3f-c26b-403c-b65a-5876e5e93863`（Step C）
> 所属 Proposal：`0c43da2c-609d-49a8-b565-5f1939c9d6a6`（服务端 Agent Runtime：Mastra 接入与多角色协作）
> 依据：[research-typescript-ai-agent-frameworks.md](./research-typescript-ai-agent-frameworks.md) / [step23-mastra-plan-poc.md](./step23-mastra-plan-poc.md) / [step24-workspace-tools-cli-forwarding.md](./step24-workspace-tools-cli-forwarding.md)

## 1. 结论

**可行，Step C 验证通过。**

- 角色模板补齐为 **plan / coding / test / reviewer / research**；Task.team 映射生效（`kind=agent` 的 `assignee` 覆盖协作记录 actor 名称，`modelId` 覆盖模型并自动补全 provider）。
- 新增 **Team 流水线**：`runTeamPipeline` mutation 在同一个任务上依次运行 `plan → coding → test → reviewer`，每一步写回 Memo / Submission / Review，后一角色读取前一角色的记录。
- 新增 **Agent MCP Server**（Mastra `@mastra/mcp@2.13.2` 的 `MCPServer`，Streamable HTTP，`/agent-mcp`）：暴露 `ask_plan_agent` / `ask_coding_agent` / `ask_test_agent` / `ask_reviewer_agent` / `ask_research_agent` 与 `run_team_pipeline` 六个工具；复用 Apollo Agent Token / Cookie 会话鉴权、Scope 校验（`TASKS_WRITE` + `ACTIVITY_WRITE`）、任务可见性与工作区隔离。
- 同时保留既有 Apollo MCP Server 通道：`mcp/schema.graphql` 已重新生成，并新增 `AgentRoles / RunAgent / RunPlanAgent / RunTeamPipeline / CancelAgentRun` 操作文件。

## 2. 实现内容

| 文件 | 说明 |
| --- | --- |
| `server/agent/config.ts` | 角色扩展为 `plan / coding / test / reviewer / research`；新增 `outputKind: 'memo' \| 'review'`、`reviewer`（只读工具 + `评分：X/5` 输出规范）、`research`（只读工具 + 调研报告结构）；默认模型与环境变量键（`WORKING_PLANE_AGENT_MODEL_REVIEWER` / `..._RESEARCH`） |
| `server/agent/team.ts` | `resolveAgentForTask(task, role)`：模板 + Task.team 覆盖（agent assignee → actorName；agent modelId → 模型，缺 provider 时补 `WORKING_PLANE_AGENT_DEFAULT_PROVIDER` 或 `deepseek`）；`resolveTeamPipelineRoles(task)` 推导默认流水线顺序；`normalizeTeamModelId` |
| `server/agent/pipeline.ts` | `runTeamPipeline`：按角色顺序循环调用 `runAgent`，任一步失败抛出 `角色 <role> 运行失败：...` |
| `server/agent/runtime.ts` | 使用 `resolveAgentForTask`；reviewer 输出写入 `createReview(kind='detail')` 并解析「评分：X/5」（无法解析回退 3）；`AgentRunResult` 增加 `review`，`memo` 可为 null；其余行为沿用 Step B |
| `server/agent/mcp.ts` | `MCPServer` 单例（`legacy: 'stateless'` 兼容 2025-era 客户端）+ `handleAgentMcpRequest`：解析身份/工作区 → 将 `{ workspaceId, runtime, scopes, access }` 注入 `req.auth[Symbol.for('mastra.mcp.trustedRequestContext')]` → 工具经 `requestContext.get('workingPlane')` 读取；工具内校验 `TASKS_WRITE` + `ACTIVITY_WRITE`、`canViewTask`、`runWithWorkspace`；返回 Markdown 结果（role / model / runId / tokens / memo / submission / review / 正文） |
| `server/index.ts` | 新增 `/agent-mcp` 路由（在 `/graphql` 与静态资源之前），交给 `handleAgentMcpRequest` |
| `server/graphql/schema.ts` | `RunTeamPipelineInput`、`TeamPipelineResult`、`Mutation.runTeamPipeline`；`AgentRunResult.memo` 改为可空并增加 `review: Review`；`RunAgentInput.role` 说明更新 |
| `server/graphql/resolvers.ts` | `runTeamPipeline` 需 `TASKS_WRITE` + `ACTIVITY_WRITE` + 任务可见；按结果发布 `MEMO_CREATED / SUBMISSION_CREATED / REVIEW_CREATED`；`runAgent` 仅在有 memo / submission / review 时发布对应活动事件 |
| `package.json` / `pnpm-lock.yaml` | 新增依赖 `@mastra/mcp@2.13.2` |
| `mcp/schema.graphql` | 按最新 schema 重新生成 |
| `mcp/operations/AgentRoles.graphql`、`RunAgent.graphql`、`RunPlanAgent.graphql`、`RunTeamPipeline.graphql`、`CancelAgentRun.graphql` | 供现有 Apollo MCP Server 暴露 Agent 操作（`mcp/apollo-mcp.yaml` 自动发现） |
| `docs/step25-team-templates-mcp.md` | 本报告 |

## 3. 使用方式

### 3.1 GraphQL（Agent Token 或 Human 会话）

```graphql
mutation {
  runAgent(input: { taskId: "<id>", role: "reviewer", extraInstructions: "可选" }) {
    runId role model text changedFiles
    memo { id title actor { kind name modelId } }
    submission { id hash actor { kind name modelId } }
    review { id rating kind actor { kind name modelId } }
  }
}

mutation {
  runTeamPipeline(input: { taskId: "<id>" }) {
    roles
    runs { role model memo { id } submission { id } review { id rating } }
  }
}
```

- `runTeamPipeline` 省略 `roles` 时：若任务 `team` 含可识别角色，按 `plan → coding → test → reviewer` 顺序筛出；`team` 为空时运行默认四级流水线；`roles` 可显式指定（支持 `research`）。
- Task.team 映射规则：`{ role: "coding", assignee: "team-coder", kind: "agent", modelId: "deepseek-flash" }` → actor `team-coder`、模型 `deepseek/deepseek-flash`（自动补默认 provider `deepseek`）。

### 3.2 Agent MCP Server（Streamable HTTP）

- 端点：`POST http://<host>:<port>/agent-mcp`（Mastra `MCPServer`，`legacy: 'stateless'` 兼容 2025-era MCP 客户端）。
- 鉴权：`Authorization: Bearer wp_agent_...`（Agent Token，按 token 所属工作区绑定）或登录会话 Cookie；缺失 / 无效返回 `401`。
- 工具：
  - `ask_plan_agent` / `ask_coding_agent` / `ask_test_agent` / `ask_reviewer_agent` / `ask_research_agent`（入参 `{ taskId, extraInstructions? }`）；
  - `run_team_pipeline`（入参 `{ taskId, roles?, extraInstructions? }`）。
- 授权：Agent Token 调用任何 Agent 工具需要 `TASKS_WRITE` + `ACTIVITY_WRITE`（缺少时工具调用返回 `FORBIDDEN：Agent Token 缺少权限：<scope>`）；任务必须满足 `canViewTask`（workspace 可见或 token 是参与者），否则 `FORBIDDEN：任务不存在或无权访问`；工作区上下文由 token / 请求头确定，工具内再次 `runWithWorkspace`。
- 使用 Mastra `MCPClient` 连接时工具名前缀为服务端 key：`wp_ask_plan_agent`、`wp_run_team_pipeline` 等。

## 4. 验证记录

### 4.1 构建与类型检查

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build` | 通过；`dist-server/index.mjs` 20.0 MB（较 Step B +1.8 MB，@mastra/mcp）；前端 `dist/assets/*` 不含 `@mastra` / `DEEPSEEK_API_KEY` |
| `mcp/schema.graphql` + operations | 已同步（30 个操作文件） |

### 4.2 端到端（构建产物 `dist-server/index.mjs`，临时端口 4010；`WORKING_PLANE_AGENT_APPROVED_TOOLS=write_file,run_command,dispatch_cli_agent`；模型 `deepseek/deepseek-flash`）

临时 Agent Token：全权限（默认工作区 `310e6364…`）、只读（`TASKS_READ / ACTIVITY_READ / WORKSPACE_READ`）、另一工作区 Test（`22372f6c…`，全权限）；临时任务 2 个（流水线任务 + MCP 任务）测试后全部删除，`.agent-poc-c` 目录清理，`agents.json` 还原，无残留 pi 进程。

| 场景 | 结果 |
| --- | --- |
| `agentRoles` | 返回 5 个角色：plan（tools `[]`）、coding（6 工具）、test（5 工具，无 write_file）、reviewer（3 个只读工具）、research（3 个只读工具） |
| **Team 流水线（Task.team 自定义 assignee / modelId）** | team：`team-planner` / `team-coder`（modelId 写 `deepseek-flash` 验证 provider 补全）/ `team-tester`（modelId null）/ `team-reviewer`。`runTeamPipeline` 返回 `roles = [plan, coding, test, reviewer]`，runs 全部完成：<br>- plan：37.5s，13,804 in / 8,103 out tokens，Memo actor `team-planner`<br>- coding：5.9s，92,565 in / 1,048 out tokens，写入 `.agent-poc-c/metrics.mjs`（内容含 `add` / `multiply`），Memo + Submission actor `team-coder`，hash `sha256:e1811cac…6fb`，模型 `deepseek/deepseek-flash`<br>- test：10.3s，96,598 in / 2,222 out tokens，Memo（`测试报告：…（team-tester）`）含 4 个固定小节，`changedFiles=[]`、无 Submission<br>- reviewer：5.8s，58,784 in / 1,060 out tokens，**Review**（`kind=detail`、`rating=5`、actor `team-reviewer`），`memo=null`，正文含 `评分：5/5` / `## 审查范围` / `## 发现` / `## 结论` |
| 流水线活动记录 | `activity` 读回：3 条 Memo（team-planner / team-coder / team-tester）+ 1 条 Submission（team-coder）+ 1 条 Review（team-reviewer，rating 5） |
| 流水线 WS 订阅 | 各角色均 `started 1 / completed 1`：plan 40 事件、coding 11、test 24、reviewer 16；每个角色 delta 拼接与最终 `text` 完全一致 |
| **MCP 未认证** | `POST /agent-mcp`（initialize，无 Authorization）→ `401` + `UNAUTHENTICATED` 提示 |
| **MCP 工具列表** | Mastra `MCPClient` 连接 `http://127.0.0.1:4010/agent-mcp`：列出 `wp_ask_plan_agent / wp_ask_coding_agent / wp_ask_test_agent / wp_ask_reviewer_agent / wp_ask_research_agent / wp_run_team_pipeline` |
| **MCP 越权 Scope 拒绝** | 只读 Token 调用 `wp_ask_plan_agent` → 抛错 `FORBIDDEN：Agent Token 缺少权限：TASKS_WRITE`（MCP 工具错误结果，未执行 Agent） |
| **MCP 调用角色 Agent** | 全权限 Token 调用 `wp_ask_plan_agent({ taskId })` → 5.6s，14,350 in / 1,084 out tokens；返回 Markdown（role / model / runId / tokens / memo id + 正文）；任务 `activity` 新增 Memo `计划：Step C PoC 临时验证：MCP ask_plan_agent（plan-agent）`，actor `plan-agent / deepseek/deepseek-flash` |
| **多工作区隔离** | Test 工作区 Token 对默认工作区任务调用 GraphQL `runAgent` → `任务不存在或无权访问`；经 MCP `wp_ask_plan_agent` 调用 → `FORBIDDEN：任务不存在或无权访问` |
| **既有 Apollo MCP 通道** | `mcp/operations` 新增 5 个操作文件（AgentRoles / RunAgent / RunPlanAgent / RunTeamPipeline / CancelAgentRun），`mcp/schema.graphql` 同步 |

**首次运行的偶发问题（已记录）**：首次 e2e 中 test 角色在流水线内运行时仅输出 15 字符开场白（「我先检查工作区状态和目标文件。」），工具已执行但最终 `text` 被截短，导致该次检查失败；同脚本第二次运行完整输出测试报告并通过（上述数据为第二次运行）。单独调用 test 角色（探针任务）也能正常输出完整报告（60,904 in / 1,520 out tokens）。判断为模型 / Mastra 多步 stream 偶发提前结束文本，需在后续（Step D 或增强项）加入输出校验与重试（如检查必需小节 / 文本长度，不足则重试一次）或调查 `textStream` 多步聚合行为。

## 5. 评估与风险

| 项 | 评估 |
| --- | --- |
| Team 映射 | 验证通过：`team-planner/team-coder/team-tester/team-reviewer` 正确写入 Memo / Submission / Review；`modelId` 无 provider 自动补 `deepseek/`；`kind=human` 条目不覆盖 actor / 模型 |
| MCP 暴露 | Mastra `MCPServer` 以 `legacy: 'stateless'` 模式挂载 `/agent-mcp`，标准 MCP 客户端（Mastra MCPClient）可连接并调用；鉴权 / 作用域 / 任务可见性 / 工作区隔离均在工具层再次校验；`req.auth` 注入 `Symbol.for('mastra.mcp.trustedRequestContext')` 依赖 Mastra 内部约定（升级 `@mastra/mcp` 时需回归验证） |
| 多用户隔离 | 已验证 Agent Token 级 Scope 拒绝与跨工作区拒绝；Human Cookie 会话走 `resolveContextParts` 同一路径但未单独做 e2e；建议补充 Human 会话 / 私有任务 / 多成员场景测试 |
| 上下文与成本 | 流水线内 coding input 约 92.6k、test 约 96.6k tokens（每步都带完整 Research 截断 + 前序 Memo / Submission）；plan 单次 37.5s 较慢。Step D 需要做上下文裁剪（按任务相关性 / 增量摘要）与耗时优化 |
| 流程稳定性 | 首次运行 test 输出截短（§4.2）；同步 pipeline 任一步失败即整体失败，建议后续增加单步重试 / 输出校验（必需小节 / 最小长度）与异步 run + 订阅驱动 |
| 安全 | 沿用 Step B 的路径守卫、审批（环境变量放行，生产禁止 `*`）、最小子进程环境；MCP 端点对外暴露时需放在网关 / 内网后，加限流、审计与 TLS；Agent Token 明文仅创建时展示 |
| research 角色 | 目前只读工作区资料并输出调研 Memo，未接外部 web 检索、未自动写成 Research 附件（kind=research）；如需要可作为后续增强 |
| 前端 | 尚无 Agent 触发 / 流式 UI 与审批交互页面；当前通过 GraphQL / MCP 驱动 |

## 6. 下一步

等待用户确认本报告后，进入 **Step D：记忆持久化 + 跨重启恢复 + 可观测**（卡片 `f69b76e0-a4b8-4ee5-bf04-8b4cff8c94ac`）。
