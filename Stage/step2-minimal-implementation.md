# Step 2 最小实现报告：独立 Node Apollo Server + Task/Team + Apollo Client

> 日期：2026-12-24
> 对应 AGENTS.md 步骤 2：最小实现（需等待确认后再进入 Step 3）。

## 1. 完成内容

### 1.1 工程基线

- 将源项目 `Tiny-Agentic-Working-Plane` 的代码复制到本目录（排除 `node_modules`、`dist`、`.git`、`.DS_Store`、`.agentworkingplane`、`docs`、`AGENTS.MD`；保留原有 Apollo 目录的 `AGENTS.MD` 与 `docs/`）。
- 新增依赖：`@apollo/server@6.0.1`、`graphql@17.1.0`、`@apollo/client@4.3.12`、`rxjs@7.8.2`；开发依赖 `tsx@4.23.16`。
- `pnpm-workspace.yaml` 声明 `onlyBuiltDependencies`（`esbuild`、`@apollo/protobufjs`），已通过 `pnpm approve-builds --all` 放行构建脚本。

### 1.2 领域模型：Task + Team

| 文件 | 改动 |
| --- | --- |
| `src/domain/team.ts`（新增） | `TeamRole { role, assignee, kind, modelId }`、`TeamRoleDraft`、`validateTeam`、`normalizeTeam`；限制角色数 ≤12、role 去重、assignee 必填、kind 为 `human/agent` |
| `src/domain/task.ts` | `Task.team`、`TaskDraft.team?`、`TaskPatch.team?`；`makeTask / applyTaskPatch / normalizeTask` 支持 Team 并兼容旧数据（缺省 `[]`） |
| `src/domain/validation.ts` | `validateTaskDraft` 校验并规范化 Team，新增 `team` 字段错误 |

### 1.3 B/S 服务端（独立 Node 进程）

> 关键约束：源后端运行在 txiki.js（`tjs.*`），无法承载 Apollo Server（要求 Node.js），因此 B/S 服务端为独立 Node 进程。

| 文件 | 职责 |
| --- | --- |
| `server/storage.ts` | Node `fs/promises` 存储适配器：读写 `<WORKING_PLANE_ROOT>/.agentworkingplane/tasks.json`；初始化 `workspace.json`；单进程串行队列 + 临时文件原子写入 |
| `server/tasks.ts` | 复用 `src/domain` 的任务服务（列表/视图过滤/创建/更新/删除/校验），抽自 `backend/tasks.ts` |
| `server/graphql/schema.ts` | GraphQL SDL：`Task`、`TeamRole`、`ActorKind/TaskBucket/TaskStatus/TaskPriority`、`CreateTaskInput`（一次请求同时携带任务卡与 `team`）、`UpdateTaskInput`、`Query.tasks/task`、`Mutation.createTask/updateTask/deleteTask` |
| `server/graphql/resolvers.ts` | 将 GraphQL 参数映射到任务服务 |
| `server/index.ts` | `startStandaloneServer` 监听 `127.0.0.1:${PORT:-4000}`，启动日志输出服务地址与数据目录 |

- 环境变量：`PORT`（默认 4000）、`WORKING_PLANE_ROOT`（默认当前工作目录）。
- 数据文件与桌面端旧格式兼容；旧任务无 `team` 字段时自动归一化为 `[]`。

### 1.4 前端 Apollo Client

| 文件 | 改动 |
| --- | --- |
| `src/apollo/client.ts`（新增） | `ApolloClient` + `InMemoryCache` + `HttpLink({ uri: '/graphql' })` |
| `src/apollo/tasksGraphql.ts`（新增） | `Tasks` 查询、`CreateTask` / `UpdateTask` / `DeleteTask` mutation 与 `TaskFields` fragment |
| `src/api/tasks.ts` | 任务 API 从 `callBackend` / localStorage 切换为 Apollo Client 的 `query` / `mutate`；变更后用 `cache.updateQuery` 同步任务列表缓存并驱逐已删除实体 |
| `src/main.tsx` | 最外层包 `ApolloProvider`（Redux 仍承载界面状态与任务视图） |
| `vite.config.ts` | 开发代理 `/graphql` → `http://127.0.0.1:4000` |
| `src/components/task-detail/TaskTeamField.tsx`（新增） | 任务详情里的 Team 配置：展示角色 / 执行者 / 类型 / modelId，支持添加（plan / worker / reviewer 或自定义）与移除 |
| `src/components/TaskDetail.tsx` | 在标签下方接入「协作团队」字段 |
| `src/i18n/translations.ts` | 补充 Team 相关中文 key 的英文翻译 |

### 1.5 配置与脚本

- `package.json`：新增 `dev:server`（`tsx server/index.ts`）。
- `tsconfig.server.json`（新增）并加入 `tsconfig.json` references；`pnpm typecheck` 同时检查服务端。

## 2. 运行方式

```bash
# 终端 1：GraphQL 服务（127.0.0.1:4000）
pnpm dev:server

# 终端 2：前端开发服务器（默认 127.0.0.1:5173，经 Vite 代理访问 /graphql）
pnpm dev
```

> 本机 5173 端口此前已被其他进程占用，本次验证使用 `5175`；`pnpm dev` 脚本默认仍是 5173。

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`（app/node/backend/server 四个工程） | 通过 |
| `pnpm build` | 通过（仅有 chunk > 500kB 提示） |
| curl `query { tasks }` | 返回 `{"data":{"tasks":[]}}` |
| curl `createTask`（一次请求含 title/bucket/dueDate/tags + 3 个 Team 角色：plan/worker(agent)/reviewer） | 成功，返回完整任务与 3 个角色 |
| curl `updateTask`（status=in_progress + 替换 team） | 成功，`completedAt` 逻辑正确 |
| curl 重复 role 的 `createTask` | 被拒绝：`Team 角色重复：worker` |
| curl `deleteTask` 后检查 `.agentworkingplane/tasks.json` | 返回 `[]` |
| Playwright 无头浏览器：页面加载 | 无 console error / pageerror |
| Playwright：通过页面快速添加创建任务「Step2 verify」 | 成功，写入 `tasks.json` |
| Playwright：打开任务详情 → 添加 Team 角色 `reviewer / Bob` → 刷新页面 | 任务与 Team 角色仍在，且详情显示正确 |
| Playwright：删除测试任务 | 成功，文件恢复 `[]` |

验证后测试数据已清理，后台进程已停止。

## 4. 已知边界与说明

1. **Redux/Saga 仍在**：为控制 Step 2 范围，任务 API 仍由 `todoSaga` 调用，但底层已切到 Apollo Client（`client.query/mutate` + cache 同步）；界面状态与任务视图仍由 Redux 承载。`useQuery/useMutation` 可直接在后续迁移中替换 saga 链路。
2. **其它模块未迁移**：Activity（Memo/Submission/Review）、Workspace、Repo、Agent 等仍走原有 `callBackend` + 浏览器 localStorage 回退，尚未接入 GraphQL。
3. **仅单实例单用户**：没有登录鉴权、任务分配、并发版本号、WebSocket 订阅；这些按路线图在 Step 4/5 处理。
4. **桌面端未接入新服务端**：按约定 Step 2 以 B/S 为准；TinyJS 桌面端保留原样，暂不连接 Node GraphQL 服务。
5. **Apollo MCP Server / Connectors**：未启用（非 Step 2 范围）。

## 5. 关于 `docs/multiple-user.md` 的纳入

用户提供的多用户字段笔记（`assigneeId / reporterId / version / updatedAt / claimedBy / blockers`）已阅读，其结论作为 **Step 4 多用户设计约束** 记录：

- 若未来使用 PouchDB/CouchDB 复制，冲突检测以 `_rev` 为准，`version` 不承担乐观锁职责；
- `claimedBy` 必须配套超时释放（建议补 `claimedAt`）；
- `blockers` 优先查询时动态计算，避免跨文档维护脏数据。
- Step 2 未引入这六个字段，避免在无身份体系时产生语义不完整的字段；Step 4 落地时再一并加入 Task schema 与迁移逻辑。

## 6. 下一步（待批准）

Step 3 建议范围：把 Activity（Memo / Submission / Review）、Workspace、Repo 等只读/协作接口继续映射到 GraphQL，并让 `actor` 从 GraphQL context 解析（目前仍是 payload 自报）；或将 Step 2 的 saga 链路替换为 `useQuery/useMutation`。请确认优先级后再执行。
