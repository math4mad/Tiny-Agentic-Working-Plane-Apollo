# TypeScript AI Agent Framework 调研报告

> 日期：2026-12-25
> 对应任务：`ce71d36d-3795-442d-9f87-27db61528edd`（Typescript AI Agent Framework Research）
> 目的：调研是否存在「直接在 Web 端实例化 Agent」的 TypeScript 框架，并对照 Working Plane Apollo 的四项要求评估 Pi Agent / Eve / Strands / Mastra / VoltAgent 及 fast.io 榜单文章。

## 1. 结论摘要

1. **真正能在浏览器里直接实例化并运行 Agent loop 的，只有 Pi（`pi-agent-core` + `pi-web-ui`，配 `streamProxy`）与 Vercel AI SDK（客户端 hooks / 客户端工具，模型调用通常仍走服务端路由）**。其余框架（Eve、Strands、Mastra、VoltAgent）都是 **Node 服务端运行时 + 浏览器作为客户端**，并不在浏览器里跑 Agent。
2. **但对 Working Plane Apollo，不建议追求「浏览器内实例化 Agent」**：要求 2（只处理工作区、转发给本地 CLI Agent）需要 `child_process.spawn` 与文件系统，浏览器做不到；要求 3（对外提供 MCP 服务）天然在服务端；要求 4（模型配置简单）在 B/S 多用户下意味着密钥与模型路由必须留在服务端，不能下发到浏览器。因此正确形态是 **服务端 Agent Runtime + 浏览器只做 UI（Apollo / WebSocket）**；这一形态下「是否有浏览器内框架」不再是瓶颈。
3. **四项要求 + 记忆持久化综合匹配度最高：Mastra，其次 VoltAgent**。
   - Mastra：TypeScript 原生、模型配置最简单（`provider/model` 字符串）、MCP 客户端 + **MCP 服务端**均内建、Memory 体系完整（线程历史 / 工作记忆 / Observational Memory / 多用户线程）、有 server adapter 可挂在 Node 服务上。
   - VoltAgent：同为 TS 原生，**MCP Server（`@voltagent/mcp-server`）+ A2A Server + Hono HTTP 服务** 齐备，supervisor/subAgents 与 Memory 完善，偏可观测平台（VoltOps）。
4. **Pi Agent 的定位不是完整平台，而是最好的「低层内核 + 本地 CLI Agent 执行器 + 浏览器原型」**：
   - `@mariozechner/pi-coding-agent` SDK 提供 `createAgentSession`、`SessionManager`（JSONL 树形会话）、`ResourceLoader`（AGENTS.md / skills / extensions）、按 `cwd` 创建的文件与 bash 工具、`pi --mode rpc` 子进程 RPC 模式，非常适合「把 task 转发给工作区内的本地 CLI Agent」。
   - 但它明确「No MCP / No sub-agents / No plan mode」，MCP 对外服务、角色团队、语义记忆都需要自建或靠扩展。
5. **Eve 适合长时运行的持久化多租户 Agent 平台**（工作流检查点、沙箱、频道、动态能力），但偏 Vercel/Workflow world 部署，MCP 是「连接外部 MCP」而非「内建暴露自身为 MCP Server」，对当前 Apollo 架构偏重。
6. **Strands 是干净的 in-process TypeScript SDK**：MCP 客户端、A2A Server、Sessions/Memory、Box/Shell 沙箱、Harness 都有，无托管控制面；但对外 MCP Server 需要自己包一层，默认模型偏 AWS Bedrock，B/S HTTP 层与鉴权要自己接。
7. **fast.io 文章不是框架**，是 Fastio（托管 MCP / Agent 存储厂商）的编辑内容（2026-05-11），覆盖的是 Vercel AI SDK、Mastra、LangGraph.js、Claude Agent SDK、OpenAI Agents SDK、Google ADK、VoltAgent 七个，**没有覆盖 Eve / Strands / Pi**，且部分数据（npm 下载量等）截至 2026-04 下旬；可作横向参考，不宜作为唯一选型依据。
8. **建议**：终止「浏览器直接实例化 Agent」方向；以 **Apollo Server 作为控制面与数据面**，在 Node 服务端新增 Agent Runtime（首选 **Mastra**，备选 **VoltAgent**；若想最小依赖、复用现有 pi CLI 生态则选 **Pi coding-agent SDK**），先用单角色 PoC 验证，再逐步接入本地 CLI 转发、多角色 Team 与 MCP 暴露。

## 2. 评估口径

### 2.1 任务要求拆解

| 编号 | 原始要求 | 落地含义 |
| --- | --- | --- |
| R1 | 定义各个类型的 Agent（test、coding、plan 等） | 用声明式配置/模板定义角色：system prompt、模型、工具白名单、最大步数、输出结构；支持多角色协作（plan → worker → reviewer / test） |
| R2 | 只处理工作区内的事物，包括转发 task 给本地 CLI Agent | 工具的文件/命令作用域限定在工作区根目录；服务端能 spawn 本地 CLI（`pi` / `claude` / `opencode` 等）并回传流式事件；权限确认 |
| R3 | 可以通过 MCP 或其他形式提供对外服务 | 框架可将 Agent / 工具暴露为 MCP Server（Streamable HTTP / stdio），或至少提供可被外部调用的 HTTP / A2A 服务；本仓库已有 Apollo MCP Server 作为统一入口 |
| R4 | 模型配置简单 | 一个角色一行配置（`provider/model` 或模型对象），多 provider 切换、密钥走环境变量 / 服务端存储 |
| R5 | 实例化 Agent、提供上下文、记忆持久化 | 服务端可创建/恢复 Agent 会话；线程/任务上下文可注入；会话历史与长期记忆可持久化到存储 |
| 核心问题 | 是否有**直接在 Web 端实例化 Agent** 的框架 | 区分「浏览器内运行 Agent loop」与「浏览器作为 UI 调用服务端 Agent」 |

### 2.2 基本信息（截至 2026-12-25 官网/文档核对）

| 框架 | 形态 | 许可 | 运行位置 | 备注 |
| --- | --- | --- | --- | --- |
| Pi Agent（pi-mono） | 库 + CLI | MIT | Node（`pi-agent-core` / `pi-coding-agent`）与浏览器（`pi-agent-core` + `pi-web-ui`） | 极简内核，扩展/技能自组装 |
| Eve（Vercel） | Agent 框架 + CLI | Apache-2.0（v1.27.0） | Node 服务端（Vercel Workflow 或自托管 `eve start`） | 目录即 Agent；持久化执行 |
| Strands（AWS） | SDK + Harness 套件 | Apache-2.0 | Node 进程内（TS SDK v1.30.0，2026-12-23；Harness TS v0.8.0） | 无托管控制面，默认 Bedrock |
| Mastra | TS 框架 + Studio | Apache-2.0（核心） | Node 服务端（Hono 等 server adapter） | Agent + Workflow + Memory + MCP 双向 |
| VoltAgent | TS 框架 + VoltOps | MIT（v2.0.x 文档） | Node 服务端（`@voltagent/server-hono`，默认 3141） | Supervisor 多 Agent + MCP / A2A Server |
| fast.io 文章 | 厂商榜单文章 | — | — | 覆盖 Vercel AI SDK / Mastra / LangGraph.js / Claude Agent SDK / OpenAI Agents SDK / Google ADK / VoltAgent |

## 3. 逐框架分析

### 3.1 Pi Agent（`@mariozechner/pi-agent-core` / `pi-coding-agent` / `pi-web-ui`）

**定位**：状态化 Agent 内核 + 终端 coding harness + 可复用 Web UI 组件三件套，强调「最小核心、按需扩展」，不内建 MCP / sub-agents / plan mode。

**关键事实（官方文档）**：

- `Agent` 构造：`initialState: { systemPrompt, model, thinkingLevel, tools, messages }`，提供 `transformContext` / `convertToLlm` / `streamFn` / `sessionId` / `getApiKey` 等选项；事件包括 `agent_start`、`turn_start`、`message_start/update/end`、`tool_execution_start/update/end`、`agent_end`；支持 `steer()` / `followUp()` 运行中插入消息。
- **浏览器能力**：`streamProxy` 一节明确写明「For browser apps that proxy through a backend」；`pi-web-ui` 提供 `ChatPanel`、`AgentInterface`、Artifacts、JS REPL 工具、附件解析（PDF/DOCX/XLSX/PPTX/图片）、CORS proxy，以及 **IndexedDB 存储**（SettingsStore / ProviderKeysStore / SessionsStore）。可在浏览器直接 `new Agent(...)` 并渲染聊天界面。
- **Coding Agent SDK**：`createAgentSession({ cwd, agentDir, model, tools, customTools, resourceLoader, sessionManager, settingsManager })`；内置 `read / bash / edit / write / grep / find / ls`，并强调自定义 `cwd` 时使用 `createReadTool(cwd)` 等工厂保证路径解析到工作区；`SessionManager` 以 JSONL 树形结构保存会话（create / open / continueRecent / inMemory，无持久化的 `SessionManager.inMemory()`）；`SessionManager.list(cwd)` 按项目列出。
- **本地 CLI 转发**：`runRpcMode(session)` 或直接 `pi --mode rpc`（stdin/stdout JSON-RPC），适合作为子进程被 Apollo 服务端驱动；`pi --mode json` 输出 JSON Lines 事件。
- **资源与上下文**：AGENTS.md / CLAUDE.md 自动加载、`.pi/skills` 与 `.agents/skills`、extensions、prompt templates；`DefaultResourceLoader` 支持 `systemPromptOverride`、`agentsFilesOverride`、`skillsOverride`。
- **模型配置**：`@mariozechner/pi-ai` 的 `getModel('anthropic', 'claude-sonnet-4-20250514')`；内置 Anthropic / OpenAI / Google / Bedrock / Mistral / Groq / Cerebras / xAI / OpenRouter / Vercel AI Gateway 等；`AuthStorage` 支持 API Key / OAuth，`models.json` 自定义 provider。
- **MCP**：coding agent 文档 Philosophy 明确「No MCP. Build CLI tools with READMEs, or build an extension that adds MCP support」；`pi-agent-core` 无内建 MCP 层。对外 MCP 需自行包装（例如用 MCP SDK 或复用本仓库 Apollo MCP Server）。
- **记忆**：会话 JSONL 持久化 + 自动/手动 compaction；没有内建长期语义记忆 / 多用户作用域。

**对照要求**：

| 要求 | 评价 |
| --- | --- |
| R1 多类型 Agent | 中。每个 Agent 用代码配置 system prompt / model / tools 即可定义角色，但没有内建 sub-agent、团队模板、plan mode，需要自己写角色注册表 |
| R2 工作区 + 本地 CLI | 强。`cwd` 工具工厂、JSONL 会话目录、`pi --mode rpc` 子进程模式，是六者中最贴近「工作区内本地 CLI Agent」的 |
| R3 MCP / 对外服务 | 弱。没有内建 MCP Server，只能扩展或外挂；`pi-web-ui` / `streamProxy` 提供的是前端接入路径 |
| R4 模型配置 | 强。`getModel` + AuthStorage + 多 provider；比平台型框架更轻 |
| R5 记忆 | 中。会话树 JSONL 与 compaction 可用；无向量 / 长期记忆 |
| Web 内实例化 | **唯一强满足**（与 AI SDK 并列）：浏览器内 `Agent` + `pi-web-ui` + IndexedDB |

**优点**：轻、可控、可嵌进现有 Node 服务；浏览器端与 CLI 端同内核；MIT；与现有 pi CLI 生态（本仓库 `docs/backlog-resident-pi-agent.md` 已记录）天然衔接。
**风险 / 不足**：平台能力（多租户、MCP Server、记忆、团队编排）几乎都要自建；浏览器端意味着 API Key 暴露在浏览器或依赖代理，且无法 spawn 本地 CLI、无法直接访问工作区文件系统；`pi-web-ui` Known Issues 提到 PersistentStorageDialog 当前损坏。
**适配结论**：适合做「本地 CLI 执行层 / 低层嵌入式 Runtime / 单用户浏览器原型」，不适合单独当多用户 B/S 平台。

### 3.2 Eve（Vercel）

**定位**：开源（Apache-2.0）、文件系统优先的 **后端持久化 Agent 框架**，可部署到 Vercel 或自托管 Node 服务。

**关键事实**：

- 项目结构：`agent/instructions.md`、`agent/agent.ts`、`agent/tools/*.ts`、`agent/skills/*.md`、`agent/channels/*.ts`、`agent/connections/*.ts`、`agent/subagents/*/agent.ts`、`agent/schedules/*.md`、`agent/sandbox/`。
- 执行模型：`session`（可跨天/周）/ `turn`（一次用户消息触发的完整工作）/ `step`（检查点，默认一次模型调用 + 其内联工具调用）。每步 checkpoint，崩溃/重启/重部署后从已完成的 step 恢复；parked work（等待人工审批、OAuth）不占计算，可睡数天后恢复；支持 `turnPolicy: "steer" | "queue"`。
- 两个执行环境：**可信 app runtime**（完整 Node 权限与凭据，跑 agent loop / tools / hooks / connections）与 **隔离 sandbox**（每 session 文件系统与进程、`/workspace`，默认 `bash / read_file / write_file / edit_file` 走 `ctx.getSandbox()`，凭据不进入 sandbox，通过 credential brokering 代理）。
- 角色与动态能力：`subagents/` 声明专家子 Agent（独立 context / session / sandbox / skills / state）；`defineDynamic` 可按 `ctx.session.auth` 的租户属性动态决定 instructions / model / tools / skills / subagents；内置 `software-factory` 等多 Agent 模板（Coder / Reviewer 协作）。
- 记忆：`agent/memory` 槽位，支持 Supermemory、内置 file provider、自定义 provider（实现 recall / capture / tools 契约）；每会话 `defineState` 持久状态。
- 前端：`useEveAgent`（React / Vue / Svelte / Solid hooks）通过 `/eve/v1/*` 与服务端会话通信，支持流式消息、resume（保存 `session` + `events`）、`clientContext`、HITL prompts、`followAgents`。**浏览器不是 Agent 运行时**。
- 服务与集成：频道（Web / Slack / Teams / iMessage / WhatsApp 等）、HTTP `/eve/v1` 路由、ACP 协议、Client SDK；`connections/` 通过 **MCP 客户端 / OpenAPI** 连接外部服务（凭据留在 runtime）。官方 `agents.md` 明确：**eve.dev 本身不是共享 MCP / A2A Server，每个部署的 eve app 暴露自己的 `/eve/v1` 路由**；未提供「Agent 即 MCP Server」内建能力（可用自定义 channel 或外部 Connect 包装）。
- 模型配置：`agent.ts` 里 `model: "openai/gpt-..."` 或 `defineDynamic(...)`，走 AI Gateway / 任意 provider；默认 `modelCallsPerStep` 等可配置；`/model` 可在 TUI 切换。
- 运行要求：Node 24+（手动安装建议 Node 26）；自托管默认 local world（`.eve/.workflow-data`）或 Postgres world；Vercel 上是 Vercel Workflow + Sandbox。

**对照要求**：

| 要求 | 评价 |
| --- | --- |
| R1 多类型 Agent | 强。subagents + skills + dynamic capabilities + software-factory 模板 |
| R2 工作区 + 本地 CLI | 较强。app runtime 有完整 Node 权限，工具可 `spawn` 本地 CLI；sandbox 提供隔离 shell 与 `/workspace`；但没有现成「转发给 pi/claude/opencode」适配器，需要写 tool |
| R3 MCP / 对外服务 | 中。MCP 客户端连接外部服务完善；自身暴露为 MCP Server 非内建（官方明示不是 MCP Server）；HTTP API / ACP / 自定义 channel 可对外 |
| R4 模型配置 | 强。模型字符串一行切换，动态按租户选模型，AI Gateway 做 fallback |
| R5 记忆 | 很强。工作流检查点 + 会话历史 + memory 槽位 + 持久 state + 多租户作用域 |
| Web 内实例化 | 否（仅 `useEveAgent` 前端 hooks 调服务端） |

**优点**：六者中持久化执行、多租户、沙箱隔离与频道能力最完整；适合「软件工厂」式长时任务；Apache-2.0。
**风险 / 不足**：偏重（Workflow world / Postgres / Nitro / sandbox 运维）；自托管部署与升级（v1.27 迭代快，跨版本可能有 stranded session 概念）成本高；与 Apollo Server 融合需要并行 Node 服务；不是浏览器内运行时。
**适配结论**：若 Working Plane 的核心诉求变成「长期运行、崩溃可恢复的多租户 Software Factory」，Eve 是最强候选；若只是工作区内的角色 Agent + MCP 服务，则过重。

### 3.3 Strands（AWS）

**定位**：开源（Apache-2.0）Agent 工具包，Python / TypeScript / Rust 三语言，**进程内运行、无托管控制面**；分 Strands Harness（开箱默认配置）与 Strands Harness SDK（从 loop 自建），另有 Box 沙箱、Shell、Evals、Decider、Stash。

**关键事实**：

- TS SDK：`npm install @strands-agents/sdk zod`；`new Agent({ model?, tools? })`，`await agent.invoke(...)` 返回 `AgentResult`（messages / metrics / traces）；`tool({ name, description, inputSchema: z.object(...), callback })` 定义工具，`fileEditor`、shell 等 vended tools；`printer: false` 可关闭控制台流式输出。
- 模型：默认 Amazon Bedrock（Claude Sonnet 4.6）；`AnthropicModel`、`OpenAIModel`、`GoogleModel`；支持 OpenAI Responses API、Vercel AI SDK 生态的任意 provider 与自定义 provider；本地 Ollama 目前仅 Python SDK。支持 model-routing（有序 fallback、按请求分类等）。
- Harness：一个 import 得到带基准默认值的 Agent；默认 shell/文件工具走 sandbox；subagents、自动加载 Agent Skills、session 持久化、**长期 memory 默认开启**、context/caching、interventions（工具审批：ask/smart、自然语言规则、Cedar policy、SDK handler）、MCP servers 配置、background tasks。
- 状态 / 记忆 / 安全：Session 持久化（`SnapshotSessionManager` 等）、Snapshots（检查点/撤销/分支）、Memory manager（可配置存储后端、自动抽取与召回）、Storage 抽象、Interrupts / HITL、hooks / middleware、结构输出、流式输出（官方有 SSE 流到浏览器指南）。
- 多 Agent：通过工具委派、workflow、Graph、Swarm；**A2A Server** 配置内建（路径挂载、任务存储）。
- MCP：`McpClient` 支持 stdio / Streamable HTTP / SSE、OAuth 与 AWS IAM；`mcp-router` 运行期连接白名单；文档里另有 strands-mcp（给编码助手查文档的 MCP Server）、Shell 的 MCP Server。**「把 Agent 暴露为 MCP Server」不是 SDK 的一等能力**，需自包 MCP Server 或走 Bedrock AgentCore Gateway。
- 沙箱：Strands Box（按 policy 限制文件、程序、网站、凭据；本地或云部署）、Shell（虚拟 shell，可作为库 / MCP Server）。
- 运行：Node 22+；TS SDK 于 2026-04-30 发布 v1.0.0，当前 v1.30.0（2026-12-23）；Harness TS v0.8.0（2026-12-15），仍处 1.0 前版本节奏。

**对照要求**：

| 要求 | 评价 |
| --- | --- |
| R1 多类型 Agent | 强。Agent / tools / multi-agent patterns（tools、workflow、Graph、Swarm）/ subagents / A2A |
| R2 工作区 + 本地 CLI | 较强。进程内 Node 可直接 `spawn` 本地 CLI；fileEditor / shell 工具 + Box 沙箱可限域；默认面向通用 tool use 而非现成 coding CLI 适配 |
| R3 MCP / 对外服务 | 中强。MCP 客户端最完整之一（含 OAuth/IAM/allowlist）；对外有 A2A Server；MCP Server 需自包或 AgentCore Gateway |
| R4 模型配置 | 中强。模型对象显式传给 Agent，provider 覆盖广；默认 AWS Bedrock 带来 AWS 倾向，TypeScript 下 Ollama 暂缺 |
| R5 记忆 | 很强。Sessions / Snapshots / Memory / Storage / ContextManager |
| Web 内实例化 | 否（服务端进程内；浏览器靠 SSE 等） |

**优点**：不绑定托管平台、API 稳定清晰、功能面广而不强推某云；官方文档质量高；生态在快速演进。
**风险 / 不足**：没有内建 HTTP B/S 服务端与 MCP Server 包装；默认 Bedrock 与 AWS 优先（IAM / AgentCore 文档占比高）；TS SDK 与 Harness 版本节奏快，需锁版本与回归；需要自己接 Apollo 鉴权与多用户作用域。
**适配结论**：适合作为「纯库内核」嵌进现有 Apollo Node 服务；若团队偏好 AWS 生态或需要 A2A 则加分。

### 3.4 Mastra

**定位**：TypeScript 原生开源 Agent 框架（Apache-2.0，核心框架），提供 Agents、Workflows、Memory、Workspaces、Observability、Server、Evals；Mastra 1.0 于 2026 年 1 月发布，Mastra Factory 面向 issue → PR 的编码 Agent 编排。

**关键事实**：

- Agent：`new Agent({ id, name, instructions, model: 'openai/gpt-6.2-sol', tools })`，注册进 `new Mastra({ agents })`；`agent.generate()` / `agent.stream()`；结构输出；`mastra.getAgentById()` 获取以共享 storage / logging / registry；**模型配置为 `provider/model` 字符串**，模型路由覆盖 90+ provider，可选 Mastra Gateway；文档明确无需安装 AI SDK provider 包。
- 工具：`createTool({ id, description, inputSchema: z.object(...), outputSchema, execute })`。
- 多 Agent / 工作流：多个 Agent + supervisor / subagents；Workflow `.then / .branch / .parallel`，typed steps，可 suspend 等待人工输入并持久化恢复；Harness 管理长时工作（持久 sessions、plan-and-build 模式、工具审批、subagents、Signals 进度推送）；`Mastra Factory` 是现成的多 Agent 编码流水线范式。
- 记忆：`@mastra/memory` 的 `Memory`（需要 storage adapter，如 `@mastra/libsql`）：message history、Working Memory（结构化跨会话记忆）、Observational Memory（后台 Agent 压缩旧消息并支持 recall）、semantic recall、**multi-user threads**、`scopes`（从服务端 requestContext 推导 `org:` / `resource:` / `thread:` 作用域，客户端不可伪造）；子 Agent 委派时内存自动隔离。
- MCP：**双向一等公民**。`MCPClient`（stdio / Streamable HTTP、OAuth `authenticate()`、`requireToolApproval`、运行时 `toolsets` 按用户凭据加载、安全限制 `allowedHosts`）；`MCPServer` 把 agents / tools / workflows / prompts / resources 暴露出去（Agent 变 `ask_<key>`，Workflow 变 `run_<key>`），挂到 Mastra 后自动服务在 `/api/mcp/:serverId/mcp`（Streamable HTTP），可 `startStdio()` 发布 stdio 包，支持 OAuth 中间件、MCP Apps、MCP events；另有内置 `/api/mcp` 暴露全量。协议版本 `2026-07-28`。
- 服务端：Mastra server（Hono 驱动）+ server adapters，可部署 Node / Vercel / Netlify / Cloudflare 或与 Next.js 等集成；`MastraClient`（`@mastra/client-js`）在浏览器调用服务端；Studio 可视化调试；Agent Builder 可把 Agent 存到服务端由浏览器管理（仍是服务端执行）。
- 可观测 / 评估：Tracing、Metrics、Evals、Datasets、scorers、guardrails。

**对照要求**：

| 要求 | 评价 |
| --- | --- |
| R1 多类型 Agent | 强。Agent 模板、supervisor / subagents、Workflow、动态配置（按 requestContext 换 instructions / model / tools）、Factory 编码角色范式 |
| R2 工作区 + 本地 CLI | 较强。Node 工具可直接 spawn 本地 CLI；有 Workspaces / Harness 概念与沙箱类能力；但「转发给 pi/claude/opencode」仍需写成一个 tool |
| R3 MCP / 对外服务 | **强（六者最佳之一）**。MCPClient + MCPServer，Streamable HTTP + stdio，鉴权 / 审批 / runtime toolsets 齐备 |
| R4 模型配置 | **强**。一行 `provider/model`，90+ provider，可选 Gateway 统一计费/fallback |
| R5 记忆 | 很强。线程历史 + 工作记忆 + Observational + 语义召回 + 多用户线程 + scopes |
| Web 内实例化 | 否（浏览器用 client-js / Studio / Agent Builder，都调服务端） |

**优点**：四项要求几乎逐条命中；TS 类型体验好；文档完整且每页提供 `.md`；社区与 npm 体量大（fast.io 引 300K+ 周下载）；MCP 服务端可直接替代/补充现有 Apollo MCP Server。
**风险 / 不足**：API 面较大、学习曲线高于 Pi；与现有 Apollo Server 并存时多一个框架/服务，需要决定「同进程挂载」还是「独立进程 + Apollo 代理」；Mastra Platform / Mastra Cloud 为付费托管，OAuth / 部分企业能力需查清开源边界；版本迭代快（MCP v2 已有迁移指南）。
**适配结论**：**首选候选**。最适合作为 Apollo 的「服务端 Agent Runtime」，既满足角色定义与记忆，又能直接对外提供 MCP。

### 3.5 VoltAgent

**定位**：TypeScript 原生多 Agent 工程平台（MIT）：`@voltagent/core` 开源框架 + VoltOps 可观测/部署平台；当前文档站标为 v2.0.x。

**关键事实**：

- Agent：`new Agent({ name, instructions, model: 'openai/...', tools })`，工具用 `createTool({ name, description, parameters: z.object(...), execute })`；统一模型字符串或 provider；`VoltAgent({ agents, workflows, mcpServers, server: honoServer({ port: 3141 }), logger })` 作为应用实例。
- 角色与编排：supervisor + `subAgents: [...]`，自动生成 `delegate_task` 工具并传播 parent trace；Workflow Chain API（`andThen / andAgent / andWhen / andAll / andRace / andTap`，Zod 校验、suspend/resume、hooks）；Dynamic Agents（instructions / model / tools 可按用户上下文动态解析）；PlanAgent（实验性）；Workspaces（实验性）；Hooks、guardrails、RAG（retriever、17+ chunker、Chroma/Pinecone/Qdrant）、Voice、多模态、取消、重试回退。
- 记忆：默认 `LibSQLStorage`（SQLite / Turso，本地 `.voltagent/`），另有 `PostgreSQLMemoryAdapter`、`SupabaseMemoryAdapter`，InMemory；支持 working memory、semantic search、managed memory（VoltOps）；以 `userId` + `conversationId` 分段，支持 contextLimit。
- MCP：**双向**。客户端 `MCPConfiguration` / `MCPClient` 支持 stdio / http / sse，附 elicitation 与事件；**`@voltagent/mcp-server` 的 `MCPServer`** 可把 agents / workflows / tools / prompts / resources 暴露给 MCP 客户端，支持 `stdio / http / sse`（Streamable HTTP：`POST /mcp/{serverId}/mcp`，SSE：`/mcp/{serverId}/sse`），可用 `filterAgents / filterWorkflows / filterTools` 过滤，用 `adapters` 转发 prompts / resources，支持 MCP elicitation 桥。
- 对外服务：`@voltagent/server-hono` 内建 REST（`POST /agents/{id}/text|stream|object`、`POST /workflows/{id}/execute`、`GET /agents`、`GET /tools`）+ WebSocket + 鉴权；`@voltagent/a2a-server` 支持 A2A 协议（discovery card、JSON-RPC `message/send|stream`、tasks）；UI 集成 Vercel AI SDK / CopilotKit / Assistant UI。
- 可观测 / 运维：VoltOps（cloud 或 self-hosted）：traces、memory explorer、prompt management、evals、actions & triggers、deployment；Langfuse 集成。
- 浏览器：无浏览器内 Agent 运行时；浏览器通过 REST / UI 集成 / VoltOps Console 访问。
- 文档注意：`voltagent.dev/llms.txt` 的 v1 指南仍展示 `VercelAIProvider` + `openai(...)` 写法，而官网与 v2 文档用 `model: 'openai/...'` 字符串；接入时需锁定版本并以对应版本文档为准。

**对照要求**：

| 要求 | 评价 |
| --- | --- |
| R1 多类型 Agent | 强。supervisor + subAgents、Workflow Chain、Dynamic Agents、guardrails、PlanAgent（实验） |
| R2 工作区 + 本地 CLI | 较强。Node 工具可直接 spawn；有 operation context / Workspaces（实验）；无现成本地 CLI 适配器 |
| R3 MCP / 对外服务 | **强**。独立 MCP Server 包 + Streamable HTTP/SSE/stdio + 过滤 / adapters / elicitation；另有 A2A Server 与 Hono REST |
| R4 模型配置 | 较强。模型字符串 / 多 provider；写法随 v1→v2 有变化 |
| R5 记忆 | 很强。LibSQL/Postgres/Supabase + working memory + semantic search + userId/conversationId |
| Web 内实例化 | 否 |

**优点**：四项要求同样覆盖全面；MCP Server 与 A2A 可同时提供；VoltOps 可观测性强；MIT；Hono server 易挂到现有 Node 进程或独立部署。
**风险 / 不足**：与 Mastra 类似会引入第二套框架/控制台；部分能力（Workspaces、PlanAgent、Agent Builder）仍实验或 soon；v1 资料与 v2 文档并存易踩坑；VoltOps 云为商业产品，自托管能力需核对；社区 / 下载量（fast.io 2026-04 约 151K/周）低于 Mastra。
**适配结论**：**第二候选**；若团队重视可视化 trace / 多 Agent supervisor 与 MCP + A2A 同时对外，VoltAgent 可优先于 Mastra。

### 3.6 fast.io《Best AI Agent Frameworks for TypeScript in 2026》文章

**性质**：Fastio（托管 MCP 与 Agent 存储厂商）的编辑内容（作者 Tom Langridge，2026-05-11 发布），不是开源框架，也**未覆盖 Eve、Strands、Pi**。评估维度：类型安全（Zod）、MCP 兼容（客户端 / 客户端+服务端）、结构化输出、生产就绪度（GitHub stars、npm 周下载）。

**文章数据（截至 2026-04 下旬，原文口径）**：

| 框架 | 类型安全 | MCP 支持（文章口径） | 结构化输出 | 周 npm 下载 | 文章要点 |
| --- | --- | --- | --- | --- | --- |
| Vercel AI SDK | Zod-native | Client | Zod | 12.6M | 流式与 React 集成最强；AI SDK 6 引入 Agent 抽象与 `needsApproval`；25+ provider；Edge runtime；**无内建记忆/持久化** |
| Mastra | Zod-native | Client + Server | Zod | 300K+ | 全栈一体化（agent / memory / workflow / evals / observability）；1.0（2026-01）；90+ provider；Studio；学习曲线较陡 |
| LangGraph.js | Zod via LangChain | Client | Zod | 529K | 图编排、Postgres/Redis checkpoint、time-travel、HITL；样板多、Python 优先 |
| Claude Agent SDK | Zod-compatible | Native | JSON Schema | 128K | Claude Code 的工具/loop/上下文；MCP 一等公民；**锁定 Claude 模型**；Managed Agents 约 $0.08/session-hour |
| OpenAI Agents SDK | Zod-native | Client | Zod | 128K | handoff 转移整段会话；最新特性（sandbox / code mode / subagents）仍 Python-only |
| Google ADK (TS) | TS types | Client | TS types | 5K | Gemini / Vertex 优化，A2A 协议，最新最少验证 |
| VoltAgent | Zod-native | Client（文章未提其 MCP Server 包） | Zod | 151K | 可观测优先、可视化调试 console、RAG、voice、supervisor |

**对本调研的价值与局限**：

- 价值：补充了 Vercel AI SDK（浏览器 UI 层最重要的邻近选项）、LangGraph.js、Claude Agent SDK（本地 CLI Agent 的参照）、OpenAI Agents SDK、Google ADK 的定位；印证「TypeScript-first vs Python port」在类型体验与功能同步上的差异。
- 局限：厂商内容营销（后半篇推销 Fastio 的 MCP 托管存储）；数据时点为 2026 年 4–5 月，部分口径已过时（例如 VoltAgent 现已提供 `@voltagent/mcp-server`；Mastra 现为 300K+ 量级仍在增长）；未涵盖本任务重点的 Eve / Strands / Pi。**不应据此文章直接做最终选型**。

**邻近框架一句话补充**：
- **Vercel AI SDK**：`useChat / useCompletion` + AI SDK 6 Agent 抽象，是「浏览器 UI + 服务端路由」的最佳前端流式层；但无记忆持久化，工具执行在 Edge/Node 仍非本地 CLI/文件系统场景，不能单独承担 R2/R3/R5。
- **Claude Agent SDK**：本地 CLI Agent 转发可直接复用（Claude Code 内核、MCP 原生），但锁定 Claude。[fast.io 文章]
- **LangGraph.js / OpenAI Agents SDK / Google ADK**：分别适合图工作流、OpenAI 多 Agent handoff、Google Cloud + A2A；与本任务 4 项要求的直接匹配度低于 Mastra / VoltAgent。[fast.io 文章]

## 4. 对比矩阵

### 4.1 要求覆盖度（● 强 / ◐ 中 / ○ 弱）

| 框架 | R1 多类型 Agent | R2 工作区 + 本地 CLI 转发 | R3 MCP / 对外服务 | R4 模型配置简单 | R5 上下文 / 记忆持久化 | 浏览器内直接实例化 Agent |
| --- | --- | --- | --- | --- | --- | --- |
| **Pi Agent** | ◐ 需自建角色/团队 | ● `cwd` 工具 + `pi --mode rpc` | ○ 无内建 MCP，需扩展/外挂 | ● `getModel` 多 provider | ◐ JSONL 会话 + compaction | **● `pi-web-ui` + `streamProxy` + IndexedDB** |
| **Eve** | ● subagents + dynamic + templates | ● Node runtime + sandbox shell | ◐ MCP 客户端强；自身非 MCP Server（HTTP `/eve/v1` / ACP） | ● 模型字符串 / AI Gateway | ● Workflow 检查点 + memory 槽位 + state | ○ 仅 `useEveAgent` hooks |
| **Strands** | ● 多 Agent 模式 + A2A | ◐ 进程内 spawn + Box 沙箱 | ◐ MCP 客户端强 + A2A Server；MCP Server 需自包 | ◐ 模型对象，默认 Bedrock 倾向 | ● Sessions / Memory / Snapshots | ○ |
| **Mastra** | ● subagents + workflows + dynamic | ◐ Node spawn + Harness / Workspaces | **● MCPClient + MCPServer（HTTP / stdio / OAuth）** | **● `provider/model` 字符串，90+** | ● 线程 / working / observational / 多用户 | ○ client-js 调服务端 |
| **VoltAgent** | ● supervisor + workflow + dynamic | ◐ Node spawn + 实验性 Workspaces | **● `@voltagent/mcp-server` + A2A + Hono REST** | ● 模型字符串 | ● LibSQL / PG / Supabase + working memory | ○ |
| **Vercel AI SDK**（文章） | ◐ Agent 抽象 | ○ 偏 Edge/Web | ◐ MCP 客户端 | ● | ○ 无内建记忆 | ◐ hooks 在浏览器；工具可客户端；模型调用通常走服务端路由 |

### 4.2 本项目适配度评分（1–5，供选型参考）

| 框架 | R1 | R2 | R3 | R4 | R5 | 多用户 B/S 契合 | 施工成本（越低越好） | 综合 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Mastra** | 5 | 4 | 5 | 5 | 5 | 4 | 中 | **★ 首选** |
| **VoltAgent** | 5 | 4 | 5 | 4 | 5 | 4 | 中 | **第二候选** |
| **Strands** | 5 | 4 | 4 | 4 | 5 | 4 | 中 | 值得 PoC |
| **Pi Agent** | 3 | 5 | 2 | 4 | 4 | 4（作为库） | 低（内核）/ 高（平台自建） | 本地 CLI / 嵌入层 |
| **Eve** | 5 | 4 | 3 | 5 | 5 | 3（需并行部署 Workflow world） | 高 | 长时多租户平台时考虑 |
| **Vercel AI SDK** | 3 | 2 | 3 | 4 | 2 | 3 | 低 | 仅作前端流式层 |

## 5. 「Web 端直接实例化 Agent」的可行性判断

### 5.1 事实区分

- **浏览器内运行 Agent loop**：只有 Pi（`pi-agent-core` + `pi-web-ui`，官方给了浏览器 `streamProxy` 代理写法、IndexedDB 会话存储、CORS proxy、浏览器 JS REPL 与 artifacts 工具）与 Vercel AI SDK（React hooks、AI SDK 6 Agent 抽象、客户端 `needsApproval`）能做到。浏览器端可做的工作受限于：不能 `spawn` 子进程、不能任意读写本机/服务器文件系统、不能安全放置长期 service token。
- **浏览器作为 Agent 前端**：Eve `useEveAgent`、Mastra Client JS / Studio、VoltAgent UI 集成 / VoltOps、Strands SSE 指南、AI SDK `useChat` —— 都是把 Agent loop 放在服务端，浏览器订阅流式输出。这才是多用户 B/S 的常态。

### 5.2 为什么本项目应放弃「浏览器内实例化」

1. **R2 不可达**：转发 task 给本地 CLI Agent（pi / claude / opencode）必须由服务端或桌面端 `spawn`；浏览器无此能力。工作区文件/附件/只读约束也必须由服务端裁决（对应仓库既有附件、Stage、Research 与服务端存储设计）。
2. **R3 不匹配**：对外 MCP 服务需要长驻、可鉴权、有状态的进程；浏览器标签页不是服务宿主。
3. **R4 / 多用户安全冲突**：浏览器内执行意味着模型 Key、OAuth token、工具凭据暴露给客户端（或依赖代理），违背多用户工作区隔离与 Agent Token Scope 的设计；服务端持有密钥才能统一做模型路由、配额与审计。
4. **R1 / R5 落不回系统记录**：Working Plane 的 Task / Team / Memo / Submission / Review / Research 都在 Apollo GraphQL 服务端；Agent 运行在浏览器会让上下文与记忆分散在各用户浏览器（IndexedDB），无法作为工作区共享状态。
5. **Pi 浏览器路径的定位**：适合单用户、本机、个人助手 / 原型（如 `pi-web-ui` 示例与站点扩展 sitegeist）；在多用户 B/S 产品里只能作为「前端会话 UI 的参考」，不应当作运行时。

**结论**：若「Web 端直接实例化」是指把 Agent loop 放进浏览器 —— 技术上可行（Pi / AI SDK），但对 Working Plane Apollo 不可取，建议终止该方向；正确的「Web 化」是 **Agent Runtime 留在 Node 服务端，浏览器通过 Apollo / WebSocket 驱动**。

## 6. 对 Working Plane Apollo 的落地建议

### 6.1 推荐架构（服务端 Agent Runtime + 现有 Apollo 控制面）

```text
Browser (React + Apollo Client)
   │ GraphQL query/mutation + Subscriptions (已有)
   ▼
Apollo Server (Node, server/)  ── 系统记录：Task / Team / Activity / Research / 附件 / 权限
   │  进程内或本机独立模块
   ▼
Agent Runtime（Mastra 首选 / VoltAgent 备选 / Pi SDK 轻量备选）
   ├─ 角色模板：plan / coding(worker) / test / reviewer / research
   ├─ Memory：按 workspaceId + taskId + role 隔离线程与长期记忆
   ├─ Tools：Apollo 工作区工具 + 工作区文件/命令（cwd 锁定）+ 本地 CLI 转发
   ├─ 模型路由：role → provider/model 一处配置，密钥仅存服务端
   └─ 对外：MCPServer（Streamable HTTP，复用现有 Agent Token scope 体系）
本地 CLI（pi --mode rpc / claude / opencode）← 仅由服务端工具 spawn，受工作区与审批约束
```

### 6.2 角色模板建议（复用 Task.team 现有 role 字段）

| 角色 | 上下文输入 | 工具白名单 | 输出 | 模型建议 |
| --- | --- | --- | --- | --- |
| `plan` | Task card、notes、Memo、Research、ContextMap | 只读任务/上下文/附件 + `createMemo` / 更新 task notes（不写代码） | 计划、子任务拆分、验收标准 | 高推理档 |
| `coding` / `worker` | Task + plan + 相关文件 | 工作区文件读写、受控 `bash`、`dispatchCliAgent`、`createSubmission` | 代码改动 + 提交 hash / 说明 | 强编码档 |
| `test` | Task + diff + 验收标准 | 运行测试 / Playwright、读日志、写测试报告 | 测试结果、失败诊断 | 中档 |
| `reviewer` | Task + submission + diff | 只读代码/文档 + `createReview` | 评审正文 + rating（1–5） | 评审专用档 |
| `research` | Task + 工作区上下文 | web 搜索/抓取、附件读取、上传 Research 附件 | Research 报告（kind=research） | 长上下文档 |

> 说明：Working Plane 领域已存在 `team: [{ role, assignee, kind, modelId }]`，角色模板可直接映射为「role → Agent 配置」，Agent 实例按需从 Task.team 解析，无需新造数据模型。

### 6.3 三种实施路线对比

| 路线 | 内容 | 优点 | 缺点 / 风险 | 建议 |
| --- | --- | --- | --- | --- |
| **A. Mastra 作为服务端 Agent Runtime（推荐）** | 同 Node 进程内挂载或本机独立进程；Mastra `Agent` 定义角色，`Memory` 落工作区/本地存储；`MCPServer` 暴露角色；Apollo resolver 调用 Mastra | 覆盖 R1–R5 最全；模型配置一行；MCP 双向；文档与生态成熟 | 引入新框架，需处理 Hono 中间件 / 鉴权与 Apollo 身份映射；学习曲线 | 先做单角色 PoC，验证同进程挂载与鉴权上下文传递 |
| **B. VoltAgent 作为服务端 Agent Runtime（备选）** | 同上，`Agent` + `subAgents` / supervisor + `@voltagent/mcp-server` + Hono server | MCP Server + A2A + 可观测性强；MIT | 部分能力实验性；v1/v2 文档混用；与 Apollo 身份映射同样要自写 | 若强调多 Agent supervisor / trace 可选 |
| **C. Pi coding-agent SDK 作为 Runtime（轻量）** | 服务端 `createAgentSession({ cwd: 工作区根目录, tools: createCodingTools(cwd), sessionManager })`；通过 `pi --mode rpc` 转发任务给本地 pi / 其他 CLI；MCP 沿用现有 Apollo MCP Server；记忆用 JSONL + 自建索引 | 零新框架；与本地 CLI / pi 生态无缝；工作区 `cwd` 约束成熟 | R1/R3/R5 需大量自建（角色表、MCP 包装、长期记忆、长时恢复） | 适合最小 PoC 或「CLI 转发执行器」子模块 |

**CLI 转发的最小实现要点（任何路线都适用）**：
- 服务端工具 `dispatchCliAgent({ agent: 'pi' | 'claude' | 'opencode', task, cwd, mode })`：只允许白名单二进制、`cwd` 必须位于当前工作区根目录内、环境变量做凭据隔离；
- pi 可用 `pi --mode rpc`（JSON-RPC over stdio）或 `--mode json`；流式事件映射为 Apollo subscription 事件 / Memo / Submission；
- 超时、取消（AbortSignal / kill）、最大并发；高风险操作保留 `piGate` 式人工确认（与 `docs/backlog-resident-pi-agent.md` 中权限确认设计一致）；
- 多用户场景建议默认把 CLI 放到容器 / 沙箱（Eve Sandbox 或 Strands Box 思路）运行，仅挂载该工作区目录。

**MCP 对外服务的最小实现要点**：
- 保留现有 Apollo MCP Server（`mcp/apollo-mcp.yaml` + `mcp/operations/*.graphql`，7 个 scope）作为唯一外部入口，避免两套权限面；
- 用 Mastra `MCPServer` 暴露「按角色调用 Agent」的工具（如 `ask_plan_agent` / `ask_reviewer_agent`），由 Apollo 鉴权后透传当前 workspaceId / userId / scopes，或作为内部本机 MCP 端点供 Apollo 调；
- 所有 Agent 写操作仍走 Apollo mutation，自然继承乐观锁 `version`、认领、活动 actor（`actor.kind = agent`、`name`、`modelId`）与审计。

**模型配置建议**：
- 单一 `agent.models.json` 或环境变量映射 `role → provider/model` + 可选 thinking level；浏览器只显示角色与状态，不显示密钥；
- Mastra 用 `provider/model` 字符串（如 `openai/gpt-...`、`anthropic/...`）；Pi 用 `getModel` / `models.json`；Strands 用 model 对象；
- 与 `Task.team[].modelId` 对齐：Task 上显式指定 modelId 时覆盖默认角色模型。

**记忆持久化建议**：
- 线程键：`workspaceId / taskId / role`（必要时加 `agentSessionId`），通过 Mastra Memory `scopes` 或 VoltAgent `userId + conversationId` 绑定服务端身份，禁止客户端伪造；
- 会话事件写回 Apollo：Agent 流式输出 → subscription；关键节点 → Memo / Submission / Review（沿用当前协作记录）；
- 长期记忆先按工作区隔离落本地存储（LibSQL / SQLite 或文件），后续再评估多实例共享（Redis/Postgres，对应 Step 9 的 PubSub 演进）。

### 6.4 分阶段实施建议（每一步完成后评估，经确认再进行下一步）

1. **Step A（PoC，1 个角色）**：服务端接入 Mastra（或先 Pi SDK），实现 `plan` 角色：读取 Task + ContextMap + Research → 输出计划 Memo；验证模型配置、Apollo 上下文与流式订阅；不涉及 CLI。
2. **Step B（工作区工具 + 本地 CLI 转发）**：加入工作区限域文件/命令工具与 `dispatchCliAgent`（先支持 `pi --mode rpc`），加超时/取消/审批；`coding` 角色能产出 Submission。
3. **Step C（多角色 Team + MCP）**：`plan / coding / test / reviewer / research` 模板；接入 Mastra `MCPServer`（或扩展 Apollo MCP operations）；多用户隔离与 scope 透传验证。
4. **Step D（记忆与多实例）**：Memory 落盘 + 跨重启恢复；按需评估 Postgres / Redis；观测（traces / token 成本）。

**如果 Step A 的 PoC 发现 Mastra 与本仓库 Apollo/Hono/TS 构建链集成成本过高，即刻降级到路线 C（Pi SDK）或终止并回报。**

## 7. 待验证事项与风险

| 项 | 说明 | 验证方式 |
| --- | --- | --- |
| Mastra 与 Apollo 同进程挂载 | Mastra 用 Hono server adapter；现有 Apollo 是独立 Node HTTP + WS（端口 4000），需确认挂载方式或旁路进程 | 最小 PoC：启动 Mastra 实例并注册一个 Agent，调 `generate`；再包一层 MCP |
| Mastra 版本 / 开源边界 | Mastra Platform、Gateway、部分企业特性可能需付费或独立部署 | 核对所选版本 `@mastra/core`、`@mastra/mcp`、`@mastra/memory` 的 Apache-2.0 范围 |
| VoltAgent v2 API | 官网 v2.0.x 用模型字符串；llms.txt v1 指南用 provider 对象；MCP server 包版本需匹配 | 锁定具体版本后按其文档跟一次 quickstart |
| Strands TS 细节 | TS SDK v1.30.0 与 Harness TS v0.8.0 仍快速迭代；TS 下 Ollama / 部分 provider 支持与 Python 有差异 | 锁版本阅读 `@strands-agents/sdk` 对应 docs；做最小 provider 验证 |
| Eve 自托管运维 | 需要 Workflow world（local world / Postgres）、Node 24+、sandbox 运行；会话跨版本升级有 stranded 语义 | 仅当决定走长时多租户平台时再做 PoC |
| 浏览器端 Pi | `pi-web-ui` 可跑，但密钥暴露、无法 CLI/文件系统、无服务端审计；Known Issues 含 PersistentStorageDialog | 仅作原型评估，不纳入主架构 |
| MCP 暴露形态 | 现有 Apollo MCP Server（`mcp/apollo-mcp.yaml`）已对外；新增 Mastra MCPServer 时需避免双入口权限不一致 | 设计评审：单一网关 or 内网 agent MCP + Apollo 代理 |
| 本地 CLI 安全 | `spawn` 任意 CLI 有命令注入、路径逃逸、资源滥用风险 | 白名单、cwd 校验、env 隔离、容器沙箱、审批门 |

## 8. 参考来源

- Pi Agent：<https://hochej.github.io/pi-mono/libraries/agent/>、<https://hochej.github.io/pi-mono/libraries/web-ui/>、<https://hochej.github.io/pi-mono/coding-agent/sdk/>、<https://hochej.github.io/pi-mono/coding-agent/overview/>
- Eve：<https://vercel.com/eve>、<https://eve.dev/docs/getting-started>、<https://eve.dev/docs/concepts/execution-model-and-durability>、<https://eve.dev/docs/guides/frontend/overview>、<https://eve.dev/llms.txt>、<https://eve.dev/agents.md>
- Strands：<https://strandsagents.com/docs/user-guide/build-with-ai/>、<https://strandsagents.com/docs/user-guide/sdk/quickstart/typescript/>、<https://strandsagents.com/llms.txt>（含 MCP、Sessions、Memory、A2A、Box/Shell 条目）
- Mastra：<https://mastra.ai>、<https://mastra.ai/docs/agents/overview.md>、<https://mastra.ai/docs/mcp/overview.md>、<https://mastra.ai/docs/memory/overview.md>
- VoltAgent：<https://voltagent.dev>、<https://voltagent.dev/docs/agents/mcp/mcp-server/>、<https://voltagent.dev/llms.txt>
- fast.io 文章：<https://fast.io/resources/best-ai-agent-frameworks-for-typescript-2026/>（2026-05-11，Tom Langridge，Fastio 编辑内容）
- 本项目现状：`docs/backlog-resident-pi-agent.md`、`mcp/README.md`、`skills/working-plane/SKILL.md`、`README.md`

---

*报告日期 2026-12-25；所有版本号 / 下载量 / 功能描述以各官方页面当日内容为准，接入前请再次核对目标版本的文档与许可证边界。*
