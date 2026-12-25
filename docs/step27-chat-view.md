# Step 27 实现与评估：Project Chat View（服务端 Agent Runtime 接入）

> 日期：2026-12-25
> 对应任务：`68279a03-4d6b-42e4-8933-80bc458ee82e`（根据 服务端 Agent Runtime：Mastra 接入与多角色协作（Research 落地）实施 chat View）
> 依据：[step23-mastra-plan-poc.md](./step23-mastra-plan-poc.md) / [step24-workspace-tools-cli-forwarding.md](./step24-workspace-tools-cli-forwarding.md) / [step25-team-templates-mcp.md](./step25-team-templates-mcp.md) / [step26-memory-observability.md](./step26-memory-observability.md)

## 1. 结论

**可行，Chat View 已实现。** 在 Project 页签中新增 **Chat 对话** 页（默认可见，已有项目通过一次性迁移自动补上），界面参照 Tiny-Agentic-Working-Plane 的 ProjectChatPanel：

- 中间：聊天消息流（用户右对齐气泡、Agent 左对齐 Markdown 气泡、运行元信息）、拖拽投放输入区、Terminal / Logs 面板；
- 右侧：Proposals / Tasks 任务卡栏（可拖拽 / 点击 + 关联、展开 Problem / Context / Deliverables & Acceptance 浮层、聚合进度条）；
- 运行时：完全走已有服务端 Mastra Agent Runtime GraphQL 接口（`agentRoles` / `runAgent` / `runTeamPipeline` / `cancelAgentRun` / `agentRunEvent` / `agentRuns`），浏览器不接触任何模型密钥。
- 模型配置：服务端启动时读取工作区 `model-config.txt`（已被 `.gitignore` 忽略），自动解析出 `opencode-go/deepseek-v4.1-flash` 并把 `OPENCODE_API_KEY` 写入服务端进程环境变量；默认模型与默认 provider 已切换为 `opencode-go/deepseek-v4.1-flash` / `opencode-go`。

## 2. 交互与数据流

1. **关联任务卡**：从右侧任务卡拖入输入区，或点击任务卡上的 `+`；关联后立即读取该任务的 `agentRuns` 最近 12 条记录与 Memo / Review 正文，作为历史 Agent 消息展示（按 `runId` 去重）。
2. **选择运行方式**：顶部角色下拉框列出服务端 `agentRoles`（plan / coding / test / reviewer / research，含模型、描述与工具白名单），以及 **Team 流水线**（`runTeamPipeline`，按 Task.team 或默认 `plan → coding → test → reviewer` 依次运行）。
3. **发送消息**：先建立 `agentRunEvent(taskId)` WebSocket 订阅，再调用 `runAgent` / `runTeamPipeline`（`extraInstructions` 为消息正文）。`started` 创建 Agent 气泡，`delta` 流式追加正文并更新状态文案，`completed / failed / cancelled` 收敛状态；mutation 返回后补齐最终正文、token、耗时与写回的 Memo / Submission / Review id。
4. **多任务卡**：一次消息关联多张任务卡时，按顺序逐张运行（每张任务卡一条 Agent 回复，结果分别写回各自任务协作记录）。
5. **停止**：运行中显示停止按钮；收到 `started` 事件后记录 `runId`，调用 `cancelAgentRun` 触发服务端 AbortSignal，事件与 mutation 失败均按已取消收敛。
6. **会话保持**：会话状态按 `workspaceId:projectId` 存放在模块级外部 store（`useSyncExternalStore` 订阅），切换页签不会中断运行或丢失流式输出；消息、日志、关联任务卡同时缓存到 localStorage，刷新页面后保留用户提问，并用 `agentRuns` 补齐服务端历史。

## 3. 实现文件

| 文件 | 说明 |
| --- | --- |
| `src/apollo/agentRuntimeGraphql.ts` | GraphQL 文档：`AgentRoles` 查询、`AgentRuns` 查询、`RunAgent` / `RunTeamPipeline` / `CancelAgentRun` mutation、`AgentRunEvent` subscription |
| `src/domain/agentChat.ts` | 领域类型（角色 / 运行记录 / 事件 / 结果 / 消息 / 日志）与纯函数（耗时、token、日期时间格式化，消息排序） |
| `src/api/agentRuntime.ts` | 客户端契约层：封装 Apollo Client 查询 / mutation / 取消运行 |
| `src/store/agentChatSession.ts` | 会话仓库：发送队列、订阅管理、流式合并、取消、历史加载、去重、localStorage 持久化 |
| `src/components/project/ProjectChatPanel.tsx` | Chat 页主面板：头部角色选择与状态、消息列表、空状态与快捷提问、错误提示、输入区、终端面板、右侧任务栏、底部状态栏 |
| `src/components/project/chat/ChatComposer.tsx` | 输入投放区：拖拽任务卡、Repo / Docs / 任务卡标签、发送与停止 |
| `src/components/project/chat/ChatTaskRail.tsx` | 右侧任务 / 提案栏：分支与模型状态条、Proposals / Tasks 标签、可拖拽任务卡、聚合进度 |
| `src/components/project/chat/ChatTaskPopover.tsx` | 展开浮层：问题 Problem / 上下文 Context / 待完成内容 Deliverables & Acceptance + 添加到对话 |
| `src/components/project/chat/ChatMessageItem.tsx` | 消息气泡：用户提问 + 关联任务卡标签；Agent Markdown 正文、流式光标、失败 / 取消 / 完成状态与元信息 |
| `src/components/project/chat/ChatTerminalPanel.tsx` | Terminal / Logs 面板：运行日志、折叠 / 复制、自动滚动 |
| `src/domain/projectTabs.ts`、`src/components/project/projectTabMeta.ts`、`src/hooks/useProjectTabs.ts` | 新增 `chat` 页签（默认显示、一次性迁移、图标与说明） |
| `src/routes/ProjectPage.tsx` | 挂载 `ProjectChatPanel`（传入项目、Area 名、项目任务、提案与切换看板回调） |
| `src/i18n/translations.ts` | 新增 Chat 页英文文案 |
| `server/agent/modelConfig.ts` | 模型配置加载：解析 `model-config.txt`（人类可读格式 / dotenv 风格），从 curl 示例提取 base URL 与 Key 环境变量名，通过 `/models` 解析展示名 → 模型 id，仅写入服务端环境变量并输出不含密钥的摘要 |
| `server/agent/config.ts` | 默认模型切换为 `opencode-go/deepseek-v4.1-flash`；新增全局 `WORKING_PLANE_AGENT_MODEL` 与 `model-config.txt` 解析结果的优先级（显式覆盖 > 角色环境变量 > 全局环境变量 > 文件 > 内置默认） |
| `server/agent/team.ts` | Task.team.modelId 省略 provider 时的默认 provider 改为 `opencode-go`（可由 `WORKING_PLANE_AGENT_DEFAULT_PROVIDER` 或模型配置覆盖） |
| `server/index.ts` | 启动时 `await initModelConfig()`，并打印不含密钥的模型配置摘要 |
| `.gitignore` | 忽略 `model-config.txt` / `model-config.local.txt`，避免 API Key 进入版本库 |
| `docs/step27-chat-view.md` | 本报告 |

**未改 GraphQL schema / 存储结构**：直接复用 Step A–D 已提供的 Agent GraphQL API；未新增模型密钥下发接口。

### 3.1 模型配置（model-config.txt）

- 查找顺序：`WORKING_PLANE_MODEL_CONFIG` → `WORKING_PLANE_ROOT/model-config.txt` → `process.cwd()/model-config.txt`；
- 当前仓库的 `model-config.txt` 写法（人类可读）会被解析为：base URL `https://opencode.ai/inference/go/openai/v1` → Mastra 内置 provider `opencode-go`；Key 写入 `OPENCODE_API_KEY`；`model: DeepSeek V4.1 Flash 1214` 通过 `${baseUrl}/models` 匹配 `name` 得到 id `deepseek-v4.1-flash`；
- 也支持 dotenv 风格：`OPENCODE_API_KEY=...`、`WORKING_PLANE_AGENT_MODEL=opencode-go/deepseek-v4.1-flash`；
- 环境变量（`OPENCODE_API_KEY` / `WORKING_PLANE_AGENT_MODEL` / `WORKING_PLANE_AGENT_MODEL_<ROLE>`）优先级高于文件；
- 注意：`model-config.txt` 仅本机使用，不随仓库提交；部署到 Docker / 服务器时请通过环境变量注入 `OPENCODE_API_KEY`。

## 4. 验证记录

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（tsc -b 无错误） |
| `pnpm build`（web + server） | 通过；前端产物正常生成，服务端 bundle 不变（25.8 MB） |
| GraphQL 文档校验 | 用 `graphql.validate` 对 `server/graphql/schema.ts` 校验 6 个新文档：`AGENT_ROLES_QUERY`、`AGENT_RUNS_QUERY`、`RUN_AGENT_MUTATION`、`RUN_TEAM_PIPELINE_MUTATION`、`CANCEL_AGENT_RUN_MUTATION`、`AGENT_RUN_EVENT_SUBSCRIPTION` 全部通过 |
| 模型配置加载 | `initModelConfig()` 解析 `model-config.txt`：`source=file`、`model=opencode-go/deepseek-v4.1-flash`、`apiKeyEnv=OPENCODE_API_KEY`；5 个角色 `agentRoles` 均返回 `opencode-go/deepseek-v4.1-flash` |
| 端到端真实运行（重启后的 `127.0.0.1:4000` dev server；临时登录会话 + 临时任务，测试后已删除任务、还原 `sessions.json`、清理 `mastra.db*` / `agent-runs.json` 并重建上下文地图） | `runAgent(role=plan)` 完成：40.8s，`model=opencode-go/deepseek-v4.1-flash`，input 31,424 / output 3,832 tokens，正文 3,805 字符；GraphQL WS（Cookie 鉴权）收到 `started 1 / delta 36 / completed 1`，delta 拼接与 `result.text` 完全一致，completed 带 durationMs/inputTokens/outputTokens；`agentRuns(taskId)` 返回 completed 记录，`memoBody` 与 `result.text` 完全一致 |
| 浏览器实测 | 本次环境未连接 OpenCode 浏览器（`tabs.list` 返回 `No browser is attached`），未做真实浏览器截图 / 点击验证；服务端模型配置、真实 Agent 运行与流式订阅已通过 GraphQL/WS 端到端验证 |

## 5. 评估与风险

| 项 | 评估 |
| --- | --- |
| 服务端依赖 | 服务端启动时读取 `model-config.txt` 或环境变量注入模型 Key；已用 `opencode-go/deepseek-v4.1-flash` 完成真实运行验证。若在无 `model-config.txt` 且未设 `OPENCODE_API_KEY` 的环境启动，Chat 会正常返回并展示服务端失败信息，界面侧已有错误收敛与日志；模型 Key 不进入前端产物 / 日志 |
| 模型切换 | 修改 `model-config.txt` 或设置 `WORKING_PLANE_AGENT_MODEL` / `WORKING_PLANE_AGENT_MODEL_<ROLE>` 后重启服务端即可；`/models` 解析失败时回退内置默认 `opencode-go/deepseek-v4.1-flash` 并输出警告（不含 Key） |
| 多任务卡发送 | 按任务串行运行，保持一次一条消息的简洁语义；Team 流水线单次可能运行多个角色（最长约 1–2 分钟），界面支持停止（取消当前运行） |
| 历史重建 | 服务端 `agentRuns` 不保存用户提问的 `extraInstructions`，因此跨浏览器 / 清缓存后的历史只显示 Agent 产出；本机 localStorage 缓存保留完整对话（用户提问 + Agent 回复 + 日志），刷新页面不丢失 |
| 流式稳定性 | 依靠 `started/delta/completed` 事件 + mutation 最终结果双重兜底：即使订阅缺失，也会在 mutation 返回后显示完整回复；订阅连接前预留 180ms 注册等待 |
| 并发运行 | 同一任务 / 浏览器单会话运行中禁止重复发送；其他用户或标签页对同一任务发起的运行事件如果被当前订阅收到，会以独立 runId 显示 |
| 权限 / 多用户 | 复用 Human Cookie 会话的 `TASKS_READ / TASKS_WRITE / ACTIVITY_WRITE` 校验与任务可见性；结果 activityChanged 订阅会同步到任务协作记录（TaskDetail / 任务活动流） |
| 上下文成本 | 每次运行仍由服务端注入完整任务上下文与记忆回放，多任务卡会逐张增加调用；与前序步骤风险一致 |
| 后续增强 | 可在输入区显示审批 / 工具调用事件（当前订阅仅提供文本 delta 生命周期）、把 pending 运行记录在刷新后自动重连、为 Team 流水线增加自定义角色勾选 |

## 6. 下一步

等待用户在有登录会话的浏览器中验收 Chat View（建议用 plan 角色对一张任务卡发送一句简短指令），确认后再进入后续增强（审批交互、上下文裁剪、远程 libSQL 多实例等）。
