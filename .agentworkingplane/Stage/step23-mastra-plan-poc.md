# Step 23 实现与评估报告：Mastra 服务端 Agent Runtime 接入 + plan 单角色 PoC

> 日期：2026-12-25
> 对应任务：`3c2c103f-d7e3-41ae-8163-73ff7b310b95`（Step A：Mastra 服务端 Agent Runtime 接入 + plan 单角色 PoC）
> 所属 Proposal：`0c43da2c-609d-49a8-b565-5f1939c9d6a6`（服务端 Agent Runtime：Mastra 接入与多角色协作）
> 依据：[research-typescript-ai-agent-frameworks.md](./research-typescript-ai-agent-frameworks.md)（路线 A）

## 1. 结论

**可行，Step A PoC 通过。** Mastra（`@mastra/core@1.91.0`）已作为 Node 服务端 Agent Runtime 接入现有 Apollo Server 进程，不新增旁路服务：

- `plan` 角色在服务端运行：装配任务卡 + 协作记录 + 上下文地图 + Research 文档（含附件正文）作为上下文 → 流式调用模型 → 将计划写入 Memo；
- 通过 Apollo GraphQL 暴露 `agentRoles` 查询、`runPlanAgent` mutation 与 `agentRunEvent` 订阅，流式事件复用现有 PubSub 与 `graphql-ws`；
- 模型配置集中在 `server/agent/config.ts`（`role → provider/model`），API Key 只由 Mastra 模型路由读服务端环境变量（`DEEPSEEK_API_KEY`），浏览器端构建产物不含 Mastra 或任何密钥；
- 构建链兼容：`pnpm typecheck`、`pnpm build` 通过，`dist-server/index.mjs`（18.2 MB）在**无 `node_modules`、工作目录位于仓库之外**的环境下也能启动并完整跑通一次 plan 运行。

## 2. 实现内容

| 文件 | 说明 |
| --- | --- |
| `server/agent/config.ts` | 角色模板与模型配置单一声明：`AGENT_ROLES.plan`（提示词 / 工具白名单 `[]` / 输出 Memo）、`DEFAULT_AGENT_MODELS.plan = 'deepseek/deepseek-flash'`、`MODEL_ENV_KEYS`（`WORKING_PLANE_AGENT_MODEL_PLAN` 可覆盖）、`getAgentRole / resolveAgentModel / listAgentRoleInfos` |
| `server/agent/context.ts` | `buildPlanContext(task)`：读取任务卡、任务协作记录（Memo 正文 / Submission / Review 正文）、上下文地图（`rebuildContextMap`）、项目说明与概览、Research 附件（`kind=research` 正文经鉴权附件存储读取）；单条 / 总量字符预算与截断标记、上下文统计 |
| `server/agent/events.ts` | Agent 运行事件 `AGENT_RUN_EVENT`（started / delta / completed / failed），复用 `server/pubsub.ts`（内存或 Redis） |
| `server/agent/runtime.ts` | 懒加载并缓存 Mastra `Agent` + `Mastra` 实例；`runPlanAgent`：`agent.stream()` 读取 `textStream`，按约 100 字符合并 delta 发布（避免逐 token 刷屏），读取 usage，写入 Memo（actor = `agent / plan-agent / 模型`），失败发布 failed 事件 |
| `server/graphql/schema.ts` | 新增 `AgentRoleInfo`、`RunPlanAgentInput`、`AgentRunResult`、`AgentRunEventType`、`AgentRunEvent`；`Query.agentRoles`、`Mutation.runPlanAgent`、`Subscription.agentRunEvent` |
| `server/graphql/resolvers.ts` | 权限与可见性：`agentRoles` 需 `TASKS_READ`；`runPlanAgent` 需 `TASKS_WRITE` + `ACTIVITY_WRITE` 且任务可见；`agentRunEvent` 订阅需 `TASKS_READ` 且订阅时任务可见，按 workspaceId + taskId 过滤；运行完成后复用 `publishActivityChange('MEMO_CREATED', taskId)` 推送协作记录变更 |
| `package.json` / `pnpm-lock.yaml` | 新增依赖 `@mastra/core@1.91.0`、`zod@4.6.7`；`build:server` 的 esbuild banner 将 `createRequire` 别名改为 `__wpCreateRequire`（修复与 Mastra 打包产物内 `import { createRequire } from "module"` 的重复声明，见 §4.1） |
| `mcp/schema.graphql` | 按 `server/graphql/schema.ts` 重新生成，已包含 Agent 相关类型与字段（`mcp/operations` 暂未新增，MCP 暴露属 Step C） |
| `docs/step23-mastra-plan-poc.md` | 本报告 |

**未做（按卡片边界）**：未接工作区工具 / 本地 CLI 转发（Step B）、未做多角色 Team / MCP Server（Step C）、未接 Memory 持久化（Step D）、未加前端 UI（当前经 GraphQL mutation 触发）。

## 3. 使用方式（Step A 形态）

1. 服务端设置模型密钥后启动（例如）：

   ```bash
   DEEPSEEK_API_KEY=sk-... pnpm dev:server
   # 或构建后：
   DEEPSEEK_API_KEY=sk-... pnpm start
   ```

   默认模型 `deepseek/deepseek-flash`；切换模型只需改 `server/agent/config.ts` 的 `DEFAULT_AGENT_MODELS.plan`，或设 `WORKING_PLANE_AGENT_MODEL_PLAN=provider/model`（对应 provider 的环境变量由 Mastra 模型路由读取）。

2. 用 Agent Token（需 `TASKS_READ` / `TASKS_WRITE` / `ACTIVITY_WRITE` / `WORKSPACE_READ` 等）或 Human 会话调用：

   ```graphql
   query { agentRoles { role name model tools } }

   mutation {
     runPlanAgent(input: { taskId: "<任务 id>", extraInstructions: "可选补充指令" }) {
       runId role model durationMs inputTokens outputTokens
       text
       memo { id title actor { kind name modelId } }
     }
   }

   subscription {
     agentRunEvent(taskId: "<任务 id>") {
       runId type model delta error inputTokens outputTokens durationMs createdAt
     }
   }
   ```

3. 运行结果：计划正文写入该任务的 Memo，标题为 `计划：<任务标题>（plan-agent）`，`actor = { kind: "agent", name: "plan-agent", modelId: "<模型>" }`。

## 4. 验证记录

### 4.1 构建与类型检查

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（tsc -b 无错误） |
| `pnpm build`（web + server） | 通过；`dist-server/index.mjs` 18.2 MB；前端 `dist/assets/*` 不含 `@mastra` 或 `DEEPSEEK_API_KEY` |
| dev 入口（`node --import tsx server/index.ts`，临时端口 4012） | 启动成功，`/health` 200 |
| esbuild banner 冲突 | 首次构建后运行 `node dist-server/index.mjs` 报 `SyntaxError: Identifier 'createRequire' has already been declared`（banner 与 Mastra bundle 内 `import { createRequire } from "module"` 冲突）；将 banner 改为 `import { createRequire as __wpCreateRequire } ...` 后解决 |

### 4.2 端到端（构建产物 `dist-server/index.mjs`，临时端口 4010，真实工作区数据）

环境：`DEEPSEEK_API_KEY` 取自本机 pi 配置（仅注入测试进程环境，未写入仓库），临时 Agent Token（全 Scope 的 `mastra-plan-tester` 与只读 `mastra-plan-readonly`，测试后从 `agents.json` 还原移除）。

| 验证项 | 结果 |
| --- | --- |
| `agentRoles` | 返回 `[{ role: "plan", name: "plan-agent", model: "deepseek/deepseek-flash", tools: [] }]` |
| 只读 Token 调用 `runPlanAgent` | 被拒绝：`FORBIDDEN`，`requiredScope: "TASKS_WRITE"` |
| 对真实任务运行（目标：Step B 卡片 `2dfa68d1-b325-49b6-b5f4-d904aaa57696`，含 notes / team / Research 上下文） | 成功：`durationMs ≈ 22.8s`，input 17,582 tokens / output 5,046 tokens，正文 5,905 字符，输出含 `## 目标与范围 / ## 现状与约束 / ## 实施步骤 / ## 验证方式 / ## 待确认事项` |
| 生成 Memo | 写入成功：`id = e5e8f97e-781e-48cc-bb66-bd69fa3c775d`，标题 `计划：Step B：工作区工具 + 本地 CLI 转发（coding / test 角色）（plan-agent）`，`actor = agent / plan-agent / deepseek/deepseek-flash`；`activity` 可读回，`memoBody` 与 `runPlanAgent.text` 完全一致 |
| GraphQL Subscription（WebSocket，Bearer Agent Token） | 收到 61 条事件：`started` 1、`delta` 59、`completed` 1、`failed` 0；拼接 delta 与最终 `text` 完全一致；completed 事件带 `durationMs / inputTokens / outputTokens` |
| delta 合并效果 | 首轮未合并时一次 7,337 字符输出产生 3,907 条 delta；改为约 100 字符批合并后 5,905 字符输出仅 59 条 delta（订阅/Redis 压力显著降低） |
| 失败路径 / 可见性 | 通过 `requireVisibleTask` 复用现有任务可见性校验（未单独构造私有任务用例） |
| 清理 | 第一轮重复 Memo 已通过 `deleteActivity` 删除，仅保留最新一条计划 Memo 作为真实任务上的证据；临时 Agent 记录已移除 |

### 4.3 独立部署模拟（无 `node_modules`）

将 `dist-server/index.mjs` 复制到仓库外临时目录（`/private/.../T/opencode/standalone-wp`，上级目录无 `node_modules`），以 `WORKING_PLANE_ROOT=<repo>`、`WORKING_PLANE_DIST=<repo>/dist` 启动临时端口 4013：

- `/health` 200；`agentRoles` 正常；
- 新建一个临时任务运行 `runPlanAgent` 成功（15.6s，input 13,310 / output 2,814 tokens，4,017 字符，actor 为 `agent/plan-agent`），随后删除该临时任务清理活动；
- 说明 Mastra 打包代码里 `createRequire(...).resolve('@mastra/core/package.json')` 的兜底（`catch` 回退 `process.cwd()`）未阻断运行，**当前 Dockerfile 只复制 `dist` / `dist-server` / `package.json` 的部署方式可用于 Step A**。

## 5. 评估与风险

| 项 | 评估 |
| --- | --- |
| Mastra 与现有 Apollo/tsx/esbuild 兼容性 | 同进程直接可用，无需旁路进程；tsx dev 与 esbuild 单文件 bundle 均通过；唯一坑是 esbuild banner 命名冲突（已修复）与 bundle 体积增至 18.2 MB（原约 2.5 MB，可接受；后续可考虑 externalize `@mastra/*` 并随包安装 `node_modules`） |
| 模型配置 | 单处声明（角色默认模型 + 环境变量覆盖）；Mastra 模型路由按 `provider/model` 读取对应环境变量；已验证 `deepseek/deepseek-flash`（1M 上下文，stream + usage 正常） |
| 上下文质量与成本 | 本次输入约 13k–17.5k tokens（含截断后的 Research 报告）；`context.ts` 已有单条 12k 字符、Research 总量 60k 字符、上下文地图 120 条预算；后续任务 Memo 增多时需关注输入膨胀，可考虑按相关性筛选 Research、增量摘要 |
| 性能 | 单次 plan 运行 15–38 秒（模型生成占绝大部分）；mutation 为同步等待完成（同时经 WS 流式推送），后续如有前端交互可改为异步 run + 订阅驱动 |
| 运行环境注意 | 当前常驻的 `127.0.0.1:4000` dev server 启动时未设 `DEEPSEEK_API_KEY`，需重启并注入密钥后 `runPlanAgent` 才可调用（`agentRoles` 可正常查询）；`graphql-ws` 订阅需在 WebSocket 升级请求头携带 `Authorization: Bearer` 或 Cookie |
| 安全 | 浏览器端不接收任何模型密钥；Agent 生成写入的 Memo actor 固定为 `plan-agent` + 模型名；运行权限沿用 Agent Scope（`TASKS_WRITE` + `ACTIVITY_WRITE`）与任务可见性；尚无工具调用 / CLI 执行面 |
| 建议 | 进入 Step B（工作区工具 + 本地 CLI 转发）前，确认：① 是否沿用 `deepseek/deepseek-flash` 作为角色默认模型；② Step B 的工作区工具清单与 CLI 白名单（先 `pi`）；③ 是否需要为 `runPlanAgent` 增加前端触发入口（当前仅 GraphQL） |

## 6. 下一步

等待用户确认本报告后，按 Proposal 卡片顺序进入 **Step B：工作区工具 + 本地 CLI 转发（coding / test 角色）**（卡片 `2dfa68d1-b325-49b6-b5f4-d904aaa57696`；已有一份 plan Agent 生成的实施计划 Memo 可参考）。
