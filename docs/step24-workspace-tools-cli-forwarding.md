# Step 24 实现与评估报告：工作区工具 + 本地 CLI 转发（coding / test 角色）

> 日期：2026-12-25
> 对应任务：`2dfa68d1-b325-49b6-b5f4-d904aaa57696`（Step B）
> 所属 Proposal：`0c43da2c-609d-49a8-b565-5f1939c9d6a6`（服务端 Agent Runtime：Mastra 接入与多角色协作）
> 依据：[research-typescript-ai-agent-frameworks.md](./research-typescript-ai-agent-frameworks.md) / [step23-mastra-plan-poc.md](./step23-mastra-plan-poc.md)

## 1. 结论

**可行，Step B 验证通过。** 在 Step A 的 Mastra 服务端 Runtime 上新增：

- **工作区限域工具**（Mastra `createTool` + Zod）：`list_files` / `read_file` / `search_files`（只读）、`write_file` / `run_command` / `dispatch_cli_agent`（需审批）；
- **`coding` 角色**：通过 `write_file` 修改工作区文件 → 运行时自动汇总生成 Submission（hash / machine / note / actor）+ 变更总结 Memo；
- **`test` 角色**：只读工具 + 受控 `run_command` / `dispatch_cli_agent` → 输出测试报告 Memo，不写文件、不生成 Submission；
- **`dispatch_cli_agent`**：服务端 spawn 本地 `pi --mode rpc` 子进程，流式事件映射到 `agentRunEvent` 订阅（`role=cli:pi`），完成后写入「CLI(pi) 执行记录」Memo；
- **安全与取消**：路径逃逸 / 符号链接逃逸 / 受保护目录拒绝、命令白名单 + 无 shell + 最小环境变量、超时与 `AbortSignal` kill、高风险工具默认拒绝的审批门（`WORKING_PLANE_AGENT_APPROVED_TOOLS`）、`cancelAgentRun` mutation 取消运行中的 Agent。

## 2. 实现内容

| 文件 | 说明 |
| --- | --- |
| `server/agent/approval.ts` | Step B 简化版 piGate：`write_file / run_command / dispatch_cli_agent` 默认拒绝；`WORKING_PLANE_AGENT_APPROVED_TOOLS` 逗号列表显式放行（`*` 仅限受信任本地/测试环境）；只读工具始终放行 |
| `server/agent/workspace.ts` | 工作区根目录解析与路径守卫（`resolveWorkspacePath` / `readWorkspaceFile` / `writeWorkspaceFile` / `listWorkspaceFiles` / `searchWorkspaceText`）；受控命令 `runWorkspaceCommand`；本地 CLI `dispatchPiRpc`（pi RPC 协议解析、事件回调、超时 / 取消 / kill） |
| `server/agent/tools.ts` | Mastra 工具工厂 `createAgentTools(ctx)`：6 个工具绑定本次运行的 `taskId / runId / AbortSignal / 文件写入记录`；`dispatch_cli_agent` 负责把 CLI 事件映射为 `agentRunEvent`（`role=cli:pi`）并在成功 / 失败后写入 Memo（actor = `cli:pi / pi-rpc`） |
| `server/agent/config.ts` | 扩展角色注册表为 `plan / coding / test`；新增 `titlePrefix`（`计划：` / `编码执行：` / `测试报告：`）、`coding / test` 提示词与工具白名单、`MODEL_ENV_KEYS`（`WORKING_PLANE_AGENT_MODEL_CODING` / `..._TEST`）；`isAgentRole` |
| `server/agent/context.ts` | 泛化为 `buildAgentContext(task, { extraInstructions, taskDirective })`，按角色追加任务指令；其余上下文装配（任务卡 / 协作记录 / 上下文地图 / Research）与字符预算不变 |
| `server/agent/events.ts` | `AgentRunEventType` 新增 `cancelled` |
| `server/agent/runtime.ts` | 泛化为 `runAgent({ taskId, role, extraInstructions })`；按角色挑选工具创建 Mastra `Agent`；`agent.stream(prompt, { abortSignal })`；coding 角色汇总 `write_file` 写入生成 Submission；`activeRuns` 注册表 + `getAgentRunTaskId / requestCancelAgentRun`；`runPlanAgent` 保留为兼容入口 |
| `server/graphql/schema.ts` | 新增 `RunAgentInput`、`Mutation.runAgent`、`Mutation.cancelAgentRun`、`AgentRunResult.submission / changedFiles`、`AgentRunEventType.cancelled` |
| `server/graphql/resolvers.ts` | `runAgent` 需 `TASKS_WRITE` + `ACTIVITY_WRITE` + 任务可见；完成后发布 `MEMO_CREATED`（有 Submission 时追加 `SUBMISSION_CREATED`）；`cancelAgentRun` 需 `TASKS_WRITE`、校验任务可见后中止运行 |
| `mcp/schema.graphql` | 按 `server/graphql/schema.ts` 重新生成（MCP operations 仍留待 Step C） |
| `docs/step24-workspace-tools-cli-forwarding.md` | 本报告 |

**依赖**：未新增 npm 依赖（沿用 `@mastra/core@1.91.0` + `zod@4.6.7`）。

## 3. 工具与安全边界

### 3.1 工具清单

| 工具 | 角色可用 | 审批 | 行为 |
| --- | --- | --- | --- |
| `list_files` | coding / test | 否 | 列出工作区文件（默认深度 3、最多 200/500 条；跳过 `.agentworkingplane` / `.git` / `node_modules` / `workspaces` / `dist` / `dist-server` 等与符号链接） |
| `read_file` | coding / test | 否 | 读取工作区文本文件（≤ 2MB，默认最多 60,000 字符；可传 `maxChars`） |
| `search_files` | coding / test | 否 | 大小写不敏感子串搜索（单文件 ≤ 512KB、跳过二进制文件、最多 30 条） |
| `write_file` | coding | **是** | 写入工作区文本文件（≤ 200,000 字符；自动创建父目录；记录到 `changedFiles` 用于生成 Submission） |
| `run_command` | coding / test | **是** | 无 shell 执行白名单命令（默认 `node, pnpm, npm, npx, tsx, git`，`WORKING_PLANE_AGENT_ALLOWED_COMMANDS` 可覆盖）；cwd = 工作区根目录；超时默认 30s / 最大 120s；输出上限 20,000 字符；AbortSignal 取消 |
| `dispatch_cli_agent` | coding / test | **是** | 仅 `agent: 'pi'`；spawn `pi --mode rpc --no-session --no-extensions --no-mcp --no-skills --no-prompt-templates --no-context-files --no-approve`（cwd = 工作区根目录）；超时默认 120s / 最大 600s；AbortSignal 时向 pi 发送 `{type:"abort"}` 并 kill；事件推送 `agentRunEvent`（`role=cli:pi`）；完成 / 失败写入 Memo（actor `cli:pi / pi-rpc`） |

### 3.2 安全边界（实现）

- **路径守卫**：所有工具路径必须是相对工作区根目录的路径；绝对路径、`..` 越界、受保护顶层目录（`.agentworkingplane`、`.git`、`node_modules`、`workspaces`）一律拒绝；对目标或其最近已存在祖先做 `realpath` 检查，拒绝符号链接逃逸（读 / 写均验证，写入 mkdir 后再次校验）。
- **子进程环境隔离**：`run_command` 与 `dispatch_cli_agent` 均使用白名单环境（`PATH / HOME / USER / LANG / TMPDIR / SHELL / TERM` 等 + `NODE_ENV=test / CI=1`），**不传递** `DEEPSEEK_API_KEY` 等模型密钥 / Token / 密码；pi CLI 自身认证从 `~/.pi/agent/auth.json` 读取（需要 `HOME`）。
- **审批（piGate 简化版）**：`write_file / run_command / dispatch_cli_agent` 默认拒绝；服务端显式设置 `WORKING_PLANE_AGENT_APPROVED_TOOLS` 才放行（逗号分隔或 `*`）。未批准时工具抛错并引导配置；后续可替换为「pending 审批请求 + Human 审批」交互流。
- **取消**：`cancelAgentRun(runId)` mutation（需 `TASKS_WRITE` + 任务可见）→ `AbortController.abort()` → Mastra `agent.stream(..., { abortSignal })` 中止 + 工具内子进程 kill；运行事件发布 `cancelled`。
- **CLI 白名单**：`WORKING_PLANE_AGENT_CLI_ALLOWLIST` 默认 `pi`；二进制路径可用 `WORKING_PLANE_PI_BIN` 覆盖（默认 `pi`，需在服务端 `PATH` 中或给绝对路径）。
- **输出限制**：命令输出 20k 字符、read_file 60k 字符、搜索 30 条 / 文件 512KB，避免上下文被单次工具调用撑爆。

### 3.3 需要明确的边界（PoC 局限）

1. **不是 OS 级沙箱**：工具运行在服务端主机，路径守卫 + 审批 + 环境变量隔离属于应用层控制；`node` / `pnpm` 等白名单命令本身可以执行仓库脚本或任意 JS。**多用户 / 不可信任务必须把服务端或 CLI 放进容器沙箱**（每工作区一个容器 / 只读根文件系统 / 仅挂载工作区目录 / 网络与资源配额），生产环境禁止 `WORKING_PLANE_AGENT_APPROVED_TOOLS=*`。
2. **pi CLI 自带工具**：`dispatchPiRpc` 未禁用 pi 的 `read/write/edit/bash` 内置工具（cwd 已锁定工作区根目录，但 pi 的 bash 可在 cwd 执行命令）；CLI 产生的文件改动**不计入** coding 角色的自动 Submission（只跟踪 `write_file`），后续可用 `git diff` 或沙箱文件追踪补齐。
3. **审批是配置级而非交互级**：目前无 pending 请求表 / 审批 UI，`WORKING_PLANE_AGENT_APPROVED_TOOLS` 是全局开关（非按任务 / 按工具调用实例）。
4. **无前端触发入口**：`runAgent` / `cancelAgentRun` 目前仅 GraphQL（Agent Token 或 Human 会话），未加入页面按钮与流式 UI。

## 4. 验证记录

### 4.1 构建与类型检查

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build` | 通过；`dist-server/index.mjs` 18.2 MB；前端 `dist/assets/*` 不含 `@mastra` / `DEEPSEEK_API_KEY` |
| `mcp/schema.graphql` | 已重新生成并包含 `runAgent / cancelAgentRun / cancelled` |

### 4.2 直接测试（`tsx` 脚本，25 项全部 PASS）

| 类别 | 结果 |
| --- | --- |
| 路径守卫 | 绝对路径 / `../` / `.agentworkingplane` / `.git` / `node_modules` / `workspaces` 均被拒绝；指向工作区外的符号链接目录的读与写均被拒绝 |
| 文件工具 | 工作区内 `write_file → read_file → list_files → search_files` 正常；列表 / 搜索不包含受保护目录 |
| 命令执行 | `node -e` 在根目录执行成功且 `cwd` = 工作区根目录；`rm` 不在白名单被拒；子进程环境 `key=false,secret=false,nodeEnv=test`（父进程设置的 `DEEPSEEK_API_KEY` 未泄露）；超时 500ms 实测 507ms 返回 `timedOut=true`；AbortSignal 取消实测 302ms 返回 `cancelled=true` |
| 审批 | 未配置时 `write_file` 被拒；设置 `WORKING_PLANE_AGENT_APPROVED_TOOLS=write_file` 后 `write_file` 与只读工具放行、`run_command` 仍拒绝 |
| `dispatchPiRpc` | 真实 pi CLI（`pi 1.11.0`，`--mode rpc --no-session ...`）：prompt `"Reply with exactly: pong"` → 输出 `pong`，事件 `started,delta,completed`，约 2.1s；`timeoutMs=150` 被超时终止并发布 `started,failed`，错误「CLI(pi) 超时（150ms）」；AbortSignal 取消发布 `started,failed`，错误「CLI 任务已取消（AbortSignal）」 |

### 4.3 端到端（构建产物 `dist-server/index.mjs`，临时端口 4010，`WORKING_PLANE_AGENT_APPROVED_TOOLS=write_file,run_command,dispatch_cli_agent`）

模型 `deepseek/deepseek-flash`；临时 Agent Token（测试后还原移除）；临时任务（3 个）测试后全部删除，`.agent-poc-b-e2e` 目录清理，无残留 pi 子进程。

| 场景 | 结果 |
| --- | --- |
| `agentRoles` | 返回 3 个角色：`plan`（tools `[]`）、`coding`（6 个工具）、`test`（5 个工具，无 `write_file`） |
| **coding 角色写文件 → Submission** | 临时任务：要求创建 `.agent-poc-b-e2e/greeting.mjs`（`export const greeting = 'hello-step-b'`）。模型调用 `write_file`；运行 2.3s / input 45,316 / output 258 tokens；文件落盘且内容匹配；`changedFiles = [".agent-poc-b-e2e/greeting.mjs"]`；生成 Memo（`编码执行：…（coding-agent）`，actor `agent/coding-agent/deepseek/deepseek-flash`）与 **Submission**（`hash = sha256:72d2beda…3ca0`，actor `agent/coding-agent`，machine `server-agent / coding-agent / workspace …`）；`activity` 可读回；WS 订阅 4 条事件（started 1 / delta 2 / completed 1），delta 拼接与 `text` 完全一致；text 含 `## 变更内容 / ## 验证结果 / ## 遗留问题` |
| **test 角色测试报告** | 对同一临时任务运行 test 角色：调用 `read_file` + `run_command`（`node --input-type=module -e "import('./.agent-poc-b-e2e/greeting.mjs')…"`）；运行 10.1s / input 80,592 / output 2,194 tokens；生成 Memo（`测试报告：…（test-agent）`，actor `agent/test-agent`）；`changedFiles=[]`、`submission=null`；报告含 `## 测试范围 / ## 执行记录 / ## 结果（通过） / ## 问题与建议` 且包含实际输出 `hello-step-b` |
| **`dispatch_cli_agent` 工具（经 coding Agent 调用 pi RPC）** | coding 角色按指令调用 `dispatch_cli_agent(agent="pi", prompt="Reply with exactly: pong")`；pi CLI 约 2.7s 返回 `pong`；WS 订阅出现 `cli:pi:started / cli:pi:delta / cli:pi:completed`（delta 文本 `pong`）以及 `coding:started / coding:delta / coding:completed`；生成 `CLI(pi) 执行记录：…` Memo（actor `agent/cli:pi/pi-rpc`），正文包含转发 prompt 与 `pong`；coding 最终总结包含 `pong` 且未写文件 |
| **`cancelAgentRun` 端到端取消** | 对持续生成任务发起 `runAgent(role=coding)`，收到 started 后调用 `cancelAgentRun(runId)`：首次返回 `true`、再次返回 `false`；mutation 返回错误「Agent 运行已取消」；WS 事件序列 `started → cancelled` |

## 5. 评估与风险

| 项 | 评估 |
| --- | --- |
| 角色与流程 | coding / test / plan 三角色可用；coding 产出 Memo + Submission，test 产出 Memo 报告；task.team 解析与多角色串联留给 Step C |
| 本地 CLI 兼容性 | 已验证 `pi 1.11.0` 的 `--mode rpc` 协议：`prompt` 命令 → `response success` → `agent_start / turn_start / message_update(text_delta) / agent_end`；所用参数 `--mode rpc --no-session --no-extensions --no-mcp --no-skills --no-prompt-templates --no-context-files --no-approve` 在 `pi --help` 中存在；pi 默认模型来自本机 `~/.pi/agent/settings.json`（opencode-go/deepseek-v4.1-flash），可通过工具 `model` 参数覆盖；部署环境需安装 pi CLI 或配置 `WORKING_PLANE_PI_BIN` |
| 安全 / 沙箱建议 | 当前为应用层守卫 + 审批；多用户上线前必须容器化 / 沙箱化（参考 Eve Sandbox / Strands Box）：仅挂载当前工作区、只读基础镜像、禁网或白名单出网、CPU/内存/磁盘配额、非 root 运行；pi CLI 如需写权限可改为 `--no-builtin-tools` 或只读工具集 |
| 上下文 / 成本 | test 角色单次输入约 80k tokens（上下文包含 12k 字符截断 Research + 上一步 coding Memo / Submission）；后续应按任务相关性裁剪 Research 与历史 Memo，避免随任务活动增长线性膨胀 |
| 取消 / 超时 | GraphQL 取消与工具级 AbortSignal 均验证；同步 mutation 仍等待完整运行结束（同时经 WS 推送），长任务可考虑异步 run + 前端订阅 |
| 模型密钥 | 仍只在服务端 `DEEPSEEK_API_KEY`；子进程环境不传递；前端构建产物无泄露 |
| 建议 | 进入 Step C（多角色 Team 模板 + MCP 对外服务）前确认：① 是否将 `Task.team` 的 role 映射到 plan/coding/test/reviewer/research（reviewer/research 需补角色）；② MCP 暴露方式：Mastra `MCPServer` 独立端口 / 内网，还是由现有 Apollo MCP Server 代理（推荐单一入口 + scope 透传）；③ 后续是否需要前端触发 Agent 运行与流式 UI |

## 6. 下一步

等待用户确认本报告后，进入 **Step C：多角色 Team 模板 + MCP 对外服务**（卡片 `f22d6c3f-c26b-403c-b65a-5876e5e93863`）。
