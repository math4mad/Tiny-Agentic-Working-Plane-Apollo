# Step 6 报告：Agent 接入（Agent API Token + Apollo MCP Server）

> 日期：2026-12-24
> 对应路线图 Step 6；按确认采用「Apollo MCP Server + GraphQL 操作文件」方案。

## 1. Agent API Token / Service Account

| 文件 | 改动 |
| --- | --- |
| `server/agents.ts`（新增） | Agent 记录存储于 `~/.agentworking-plane/agents.json`（按 workspaceId 隔离）；Token 格式 `wp_agent_<random>`，仅保存 SHA-256 哈希；提供 `createAgentToken / listAgents / revokeAgentToken / resolveAgentToken` |
| `server/context.ts` | 认证主体扩展为 Human（Cookie 会话）或 Agent（`Authorization: Bearer wp_agent_...`）；两者互斥；Agent 的 `actor = { kind:'agent', name, modelId }`；无效 Bearer Token 不会回退到 Cookie |
| `server/graphql/schema.ts` | 新增 `Agent`、`AgentTokenPayload`、`CreateAgentTokenInput`；`Query.agents`、`Mutation.createAgentToken`（明文 token 仅返回一次）、`Mutation.revokeAgentToken`；`AgentTokenPayload` 描述避免模板字符串反引号问题 |
| `server/graphql/resolvers.ts` | 数据查询/变更改为 `requirePrincipal`（Human 或 Agent 均可）；`users` 允许双方读取；Token 管理、切换工作区仍 `requireUser`（仅 Human）；`createTask` 的 `reporterId` 仅 Human 会话写入，Agent 创建时为 `null`；`claimTask/releaseTask` 使用当前 principal id；活动 actor 自动为 Agent |
| `src/apollo/agentsGraphql.ts`（新增） | `Agents` 查询、`CreateAgentToken` / `RevokeAgentToken` mutation |
| `src/components/settings/AgentTokensSection.tsx`（新增） | 设置 → Agent Connection 下的 Token 管理：创建（名称 / 模型标识 / 说明）、一次性明文展示与复制、列表、吊销 |
| `src/components/settings/AgentSettings.tsx` | 挂载 `AgentTokensSection` |
| `src/i18n/translations.ts` | 补充 Agent Token 管理相关英文翻译 |

## 2. Apollo MCP Server 与操作文件

| 路径 | 说明 |
| --- | --- |
| `mcp/apollo-mcp.yaml` | Apollo MCP Server v2.1.0 配置：`endpoint: http://127.0.0.1:4000/graphql`、`transport: streamable_http` 端口 `8001`、本地 `schema.graphql`、操作目录 `operations/`、`Authorization: Bearer ${env.WORKING_PLANE_AGENT_TOKEN}`、`overrides.mutation_mode: explicit` |
| `mcp/schema.graphql`（生成） | 来自 `server/graphql/schema.ts` 的完整 SDL（474 行） |
| `mcp/operations/*.graphql`（14 个） | `ListTasks / GetTask / GetActivity / ReadMemoBody / ReadReviewBody / CreateTask / UpdateTask / ClaimTask / ReleaseTask / DeleteTask / CreateMemo / CreateSubmission / CreateReview / DeleteActivity` |
| `mcp/README.md` | 启动步骤、工具清单、schema 重新生成命令与安全限制 |

启动方式（本机已有 `~/.rover/bin/apollo-mcp-server-v2.1.0`）：

```bash
pnpm dev:server
WORKING_PLANE_AGENT_TOKEN="wp_agent_..." ~/.rover/bin/apollo-mcp-server-v2.1.0 mcp/apollo-mcp.yaml
# MCP Streamable HTTP: http://127.0.0.1:8001/mcp
```

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 通过 |
| GraphQL Agent Token 流程（Node 脚本） | 通过：Human 注册；`createAgentToken` 返回 `wp_agent_...` + Agent 信息；Agent Token 可查询任务；Agent 调 `createAgentToken` 被拒（`请先登录`）；无效/已吊销 Token 查询返回 `UNAUTHENTICATED`；`revokeAgentToken` 成功后旧 Token 失效 |
| Apollo MCP Server 启动 | v2.1.0 成功加载 14 个工具并监听 `http://127.0.0.1:8001/mcp` |
| MCP Streamable HTTP 协议端到端（initialize → notifications/initialized → tools/list → tools/call） | 通过：`tools/list` 包含全部 14 个工具；`CreateTask` 通过 MCP 创建「MCP task」（含 Team: worker/pi/agent/mcp-model-1）成功，返回完整任务；`CreateMemo` 通过 MCP 写入「MCP memo」成功；Human 查询到任务 `reporterId=null`，活动 actor 为 `{ kind:'agent', name:'MCP Agent', modelId:'mcp-model-1' }`；`ListTasks` 能看到该任务；`DeleteTask` 删除成功且任务列表清空 |
| Playwright UI（5179） | 设置 → Agent Connection → Agent API Token：填写 `UI Agent / ui-model` → 生成后页面显示 `wp_agent_...` 明文与 Agent 列表；点击 Revoke 后 `~/.agentworking-plane/agents.json` 中该 Agent 被移除；无 console 错误/警告 |
| 清理 | 测试任务、Memo 文件、ContextMap、临时 HOME 账号/Token 已清理；后台 GraphQL / Vite / MCP 服务均已停止 |

## 4. 已知边界

1. **Agent 权限粒度**：Agent Token 拥有当前工作区完整数据读写权限（任务 / 活动 / Workspace 查询 / Repo 只读），没有按工具、项目或任务范围的 scope；Human 专属操作（Token 管理、切工作区）已隔离。
2. **Agent 创建任务的 reporterId**：Task 的 `reporterId` 为 `User.id` 类型语义，Agent 创建时暂记为 `null`；如需区分创建 Agent，可后续新增 `reporterAgentId` 或在 Task 上使用统一 Principal 类型。活动记录已准确记录 Agent actor。
3. **MCP 操作文件需与 schema 同步**：`mcp/schema.graphql` 与 `mcp/operations/*.graphql` 为静态文件；schema 变更后需重新生成/检查（README 提供生成命令）。
4. **MCP 配置使用环境变量注入 Token**：适合本机单 Agent；多租户/每客户端凭据透传可改为 `forward_headers` + MCP 客户端自己的 `Authorization`（尚未实现/测试）。
5. **Apollo MCP Server 版本**：本机为 v2.1.0（Rover 1.0.1 无 `rover mcp` 子命令）；配置语法与新版文档存在差异（v2.1.0 的 `operations.paths` 为列表，而非 `path`），启动命令已按本机版本给出。
6. **连接级会话**：MCP 服务与 GraphQL 服务需同时运行；GraphQL 服务重启后 MCP 工具调用会自动使用同一 Token 访问新端点，无需重启 MCP。

## 5. 总览

至此路线图 Step 1–6 全部完成：

- **Step 1**：可行性评测（[step1-feasibility-report.md](./step1-feasibility-report.md)）
- **Step 2**：最小实现 Task/Team + Apollo Server/Client（[step2-minimal-implementation.md](./step2-minimal-implementation.md)）
- **Step 3**：Activity / Workspace / Repo GraphQL 覆盖 + actor context（[step3-graphql-coverage.md](./step3-graphql-coverage.md)）
- **Step 4**：Cookie 会话多用户、六字段、乐观锁、认领超时、动态 blockers（[step4-multi-user.md](./step4-multi-user.md)）
- **Step 5**：GraphQL Subscriptions 实时同步（[step5-realtime.md](./step5-realtime.md)）
- **Step 6**：Agent API Token + Apollo MCP Server 工具化（本文档）

后续可选优化：Agent 权限 scope、按用户的任务可见性/工作区隔离、Redis PubSub 多实例、Persisted Queries、Apollo Connectors（接入外部 REST 数据源）、桌面端 TinyJS 桥下线与部署打包（前端静态托管 + 反向代理）。
