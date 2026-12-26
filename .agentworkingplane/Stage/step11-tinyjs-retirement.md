# Step 11 报告：桌面端 TinyJS 桥退场

> 日期：2026-12-24
> 顺序优化项 5（最后一项）：移除前端 TinyJS 桌面桥、localStorage 服务端回退与旧 `backend/` 目录，统一为 B/S GraphQL 架构。

## 1. 已移除的旧桌面端内容

| 路径 | 说明 |
| --- | --- |
| `backend/`（整个目录） | 旧 TinyJS/txiki.js 后端（`api.ts`、`main.ts`、`storage.ts`、`mcp.ts`、`agentService.ts` 等） |
| `tinyjs.json` | TinyJS 桌面壳清单 |
| `tsconfig.backend.json` | 旧后端 TypeScript 工程（已从 `tsconfig.json` references 移除） |
| `scripts/backend-smoke.mjs` | 旧后端 smoke 脚本（`smoke:backend` npm script 已移除） |
| `src/lib/backend.ts` | `window.tiny.api` 桥与事件订阅桥 |
| `src/types/tiny.d.ts` | TinyJS 注入的全局类型声明 |
| `src/server/taskStore.ts` / `src/server/activityStore.ts`（`src/server/`） | 浏览器 localStorage 服务端回退实现 |
| `src/api/agent.ts`、`src/api/mcp.ts`、`src/api/docs.ts` | 桌面端 Agent / MCP 状态 / 文档服务桥接 API |
| `src/shared/agent.ts`、`src/shared/docsApi.ts` | 旧桌面契约 |
| `src/shared/taskApi.ts` 中 `TASK_API`、`McpStatus`、`McpToolSummary` | 旧 RPC 方法名与桌面 MCP 状态类型（保留 `TaskListQuery` 等仍被服务端使用的契约） |
| `src/hooks/useAgentRuntime.ts`、`src/hooks/useDocsInfo.ts` | 桌面端常驻 Agent 事件订阅与文档服务 Hook |
| `src/store/agentSlice.ts`、`src/store/agentSaga.ts` | 常驻 Agent（pi）状态与 saga（已从 `store/index.ts` 移除） |
| `src/components/AgentStatus.tsx`、`src/components/agent/*` | 桌面端 MCP 状态与常驻 Agent 面板（Launcher / Panel / MessageItem） |
| `src/components/settings/ResidentAgentSettings.tsx`、`DocsSettings.tsx` | 桌面端常驻 Agent 与 API 文档设置页 |
| `src/components/project/ApiDocsPanel.tsx`、`ProjectChatPanel.tsx`、`src/components/project/chat/*` | 桌面端 API 文档页签与项目 Chat 页签及其子组件 |

## 2. 前端与配置调整

| 文件 | 改动 |
| --- | --- |
| `src/components/RootLayout.tsx` | 移除 `useAgentRuntime`、`ResidentAgentPanel` 与 `⌘J` 常驻 Agent 快捷键；保留外观、实时同步与 `⌘,` 设置快捷键 |
| `src/components/Sidebar.tsx` | 移除 `AgentStatus`、`ResidentAgentLauncher`；保留 `UserMenu` 与设置入口 |
| `src/store/index.ts` | 移除 `agent` reducer 与 `agentSaga`；保留 todo/activity/workspace/ui |
| `src/store/uiSlice.ts` | `SettingsSectionId` 收敛为 `appearance \| language \| workspace \| agent` |
| `src/components/settings/registry.ts` | 移除「常驻 Agent」「API 文档」分区；「Agent 连接」提示更新为「Agent API Token 与权限范围」 |
| `src/components/settings/SettingsPanel.tsx` | 移除 ResidentAgentSettings / DocsSettings 渲染分支 |
| `src/components/settings/AgentSettings.tsx` | 精简为只渲染 `AgentTokensSection`（B/S 的 Agent 接入入口） |
| `src/components/settings/SettingsShared.tsx` | 移除 `host: 桌面端` 作用域 |
| `src/components/TaskContextMenu.tsx`、`src/hooks/useTaskMenuActions.ts` | 移除「让 pi 开始做这张卡」动作与 Agent 派发 |
| `src/domain/projectTabs.ts`、`src/components/project/projectTabMeta.ts` | 移除 `chat` 与 `docs` 页签；旧 localStorage 中已保存的非法页签会被 `normalizeProjectTabs` 自动过滤 |
| `src/routes/ProjectPage.tsx` | 移除 Chat / API Docs 页签渲染与相关 import；保留 Overview / Board / List / Pending / Archive / Timeline / Stage / Git / Research |
| `src/components/settings/WorkspaceSettings.tsx`、`GitTreePanel.tsx`、`ProjectPanels.tsx` | 移除「仅桌面端可用」占位提示与 `localStorage` 浏览器预览文案，改为通用读取失败提示 |
| `src/api/workspace.ts`、`server/storage.ts`、`src/shared/taskApi.ts`、`server/tasks.ts` | 更新残留的桌面端/旧 backend 注释为 B/S 说明 |
| `src/i18n/translations.ts` | 补充新提示词条；保留历史未使用词条（不影响运行） |

> 保留的 `localStorage` 仅用于**客户端 UI 偏好**（主题/语言/字节模式、项目页签顺序、Area/Project、笔记编辑模式等），不再存在“服务端数据的 localStorage 回退路径”。

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| 残留引用检查 | `src/server`、`src/lib/backend`、`types/tiny`、`backend/`、`tinyjs` 等引用已从源码与配置中移除；仅历史文档、注释与未使用 i18n 词条中保留说明文字 |
| `pnpm typecheck` | 通过（app / node / server 三个 TypeScript 工程） |
| `pnpm build` | 通过；前端 `dist/` 与服务端 `dist-server/index.mjs`（约 2.5MB）正常产出 |
| 生产模式启动（`pnpm start`，端口 4021，临时 HOME / WORKING_PLANE_ROOT） | 启动正常：`Realtime PubSub: memory`、静态托管 `dist/` |
| Playwright 生产端到端（4021） | 通过且无 console error/warning：<br>- 注册 zed 进入应用；页面无 `Desktop only / Agent Connection Desktop only / Resident Agent` 等桌面端元素<br>- 设置导航仅剩 `Appearance / Language / Workspace / Agent Connection`<br>- Agent Connection 页面显示 Agent API Token 管理区<br>- 创建任务 `Post-retire task` 成功<br>- 侧栏进入项目页 `Tiny-Agentic-Working-Plane`，页面不再出现 `Chat 对话 / API 文档` 页签，Board 正常 |
| 清理 | 测试用临时 HOME / 工作区目录与服务进程已清理停止 |

## 4. 已知边界

1. **功能退场是有意的**：常驻 Agent（pi 子进程）、桌面端本地 MCP 状态面板、项目 Chat 页签、API Docs 页面不再提供；Agent 能力统一通过 **Agent API Token + Apollo MCP Server**（见 `mcp/`）接入。
2. **历史文档与 i18n**：`docs/step1`–`step10`、原始 `Stage/` 文档与部分未使用的 i18n 词条仍保留历史 TinyJS 描述，不影响 B/S 运行；如需可后续清理。
3. **TypeDoc 脚本保留**：`pnpm docs` 仍可生成 `docs/api`，但不再有桌面端静态文档服务页面入口。
4. **旧桌面工程不可用**：移除 `backend/`、`tinyjs.json` 后无法再构建 TinyJS 桌面壳；如需回退请参考原 `Tiny-Agentic-Working-Plane` 源项目。
5. **本地 UI 状态仍用 localStorage**：主题/页签顺序/项目组织等不是服务端数据；多人共享的 Area/Project 尚未迁移到 GraphQL（不在本次清理范围）。

## 5. 总结

顺序优化项 1–5 全部完成：

| 项 | 内容 | 报告 |
| --- | --- | --- |
| 1 | Agent 权限 Scope | [step7-agent-scopes.md](./step7-agent-scopes.md) |
| 2 | 任务可见性 / 多工作区隔离 | [step8-workspace-isolation.md](./step8-workspace-isolation.md) |
| 3 | 多实例 Redis PubSub | [step9-redis-pubsub.md](./step9-redis-pubsub.md) |
| 4 | 静态部署打包 | [step10-deployment.md](./step10-deployment.md) |
| 5 | 桌面端 TinyJS 桥退场 | 本文档 |

项目现在是一个纯 B/S Apollo 架构：前端 React + Apollo Client，后端 Node Apollo Server + graphql-ws + Redis 可选 PubSub，统一通过 GraphQL 提供 Human Cookie 会话与 Agent Bearer Token 两类认证，支持任务可见性、多工作区隔离、实时同步与 Apollo MCP Server Agent 接入。
