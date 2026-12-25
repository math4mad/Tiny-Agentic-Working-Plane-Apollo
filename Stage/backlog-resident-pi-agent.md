# 备选方案：B/S 服务端常驻 pi Agent（暂不实施）

> 状态：**已记录，暂不实施**（2026-12-24 用户确认：恢复作为备选方案，记录下来即可）
> 背景：Step 11 按「桌面端 TinyJS 桥退场」移除了常驻 Agent（pi）。浏览器无法直接加载 pi CLI（不能 spawn 进程 / 访问本机文件系统），若未来恢复，必须作为 **Node 服务端内置 Agent** 实现。

## 目标形态

- 在 B/S 的 Node 服务端运行 pi 子进程，页面通过 GraphQL 与 WebSocket 订阅交互；
- 恢复页面常驻 Agent 面板、设置项（模型 / 权限档位 / 状态）与工具权限确认卡片；
- 多用户场景下，Agent 事件必须绑定当前登录 Human 会话与当前工作区。

## 计划改动（待实施时确认）

1. **运行时端口**：将源项目 `Tiny-Agentic-Working-Plane/backend/agentService.ts`、`agentRuntime.ts`、`agentProbe.ts`、`piGate.ts`、`piAgentDir.ts` 迁移为 `server/agent/*`，把 `tjs.spawn / tjs.readFile / app.paths / app.store / app.push` 替换为 `node:child_process`、`node:fs` 与私有数据目录（`~/.agentworking-plane/pi` 或工作区私有目录）。
2. **GraphQL**：
   - Query：`agentInfo`、`agentThreads`
   - Mutation：`agentSend`、`agentSet`、`agentRespond`、`agentStop`、`agentReset`
   - Subscription：`agentEvent`（流式 delta / 工具调用 / 权限请求 / 完成 / 停止）
3. **前端**：恢复 `agentSlice` / `agentSaga` 改为 Apollo Client，重新挂载 `ResidentAgentPanel` / `ResidentAgentLauncher`、设置中的「常驻 Agent」分区（当前设置仅保留 Appearance / Language / Workspace / Agent Connection）。
4. **安全与多用户**（实施前需确认）：
   - 仅已登录 Human 可驱动；Agent 事件按用户/工作区隔离；
   - pi 进程拥有服务器本机文件/命令能力，需保留 `piGate` 权限确认，并限制工作目录在 `WORKING_PLANE_ROOT`；
   - 多用户是「每工作区一个常驻 Agent」还是「每用户一个会话」需先定；
   - 需要 `PI_BIN` / 模型配置，服务器上需安装 pi CLI（当前机器为 `/Users/mac/.local/bin/pi`）。
5. **验收**：页面中可启动/停止常驻 Agent，流式回复通过 WebSocket 到达，权限确认 allow/deny 生效，重启服务后会话指针按策略保留或重置；不影响现有外部 Agent 的 Apollo MCP Server 接入与纯 B/S 启动。

## 当前替代方案（已可用）

- 外部 Agent（pi / Claude / opencode 等）通过 Apollo MCP Server 读取 `mcp/apollo-mcp.yaml` 与 `mcp/operations/*.graphql`，使用 Agent API Token（带 7 个权限 Scope）读写任务与协作记录；
- 或直接以 `Authorization: Bearer wp_agent_...` 调用 `/graphql`。
