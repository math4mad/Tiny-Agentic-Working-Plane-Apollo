# Step 1 评测与可行性报告：Tiny-Agentic-Working-Plane × Apollo

> 日期：2026-12-24
> 对应 AGENTS.md 步骤 1：结合 www.apollographql.com 内容与 Tiny-Agentic-Working-Plane 给出评测和可行报告。
> 本报告只做评估，不改动任何业务代码；结论供决定是否进入 Step 2（最小实现）。

---

## 1. 背景与目标

| 目标 | 说明 |
| --- | --- |
| 多用户共同使用 | 从单机单用户桌面应用，升级为可多人（Human + Agent）共同访问的 B/S 架构 |
| 一次请求下发任务卡 + 多角色 Team 配置 | 一次请求同时携带 Task Card 与 plan / worker / reviewer 等角色配置 |
| 多 Human 工作任务管理 | 任务分配、协作记录、身份与权限、实时同步 |
| 状态层替换为 Apollo | 用 Apollo Server / Apollo Client 替代当前自定义 RPC + Redux-Saga 服务端状态层 |
| 参考技术点 | Apollo Server、Apollo Client、Apollo Connectors、Apollo MCP Server |

## 2. 现状盘点（源项目 Tiny-Agentic-Working-Plane）

### 2.1 前端

- 技术栈：React 19 + TanStack Router + Vite + Tailwind + shadcn/ui。
- 内部状态：Redux + redux-saga（`src/store/*`）；服务端数据也由 saga 调用 `src/api/*` 写回 Redux 切片。
- 运行环境双路径（`src/lib/backend.ts`）：
  - TinyJS 桌面端：`window.tiny.api.call(method, payload)` 走本地 IPC 调 `backend/api.ts`；
  - 普通浏览器：回退到 `src/server/taskStore.ts` / `activityStore.ts` 的 localStorage 实现。
- 所有后端交互是**扁平 RPC 方法表**（约 30 个 handler）：`tasks:* / activity:* / workspace:* / repo:* / docs:* / agent:* / mcp:status`，契约写在 `src/shared/*Api.ts`。

### 2.2 后端与存储

- `backend/main.ts` 运行在 **txiki.js** 运行时（全局 `tjs.*`、`app.*`），不是 Node.js：
  - 文件读写用 `tjs.readFile / writeFile / makeDir`；
  - 本地 HTTP 服务用 `tjs.serve()`（自定义 MCP 服务器 `backend/mcp.ts`，默认端口 7317，Bearer token，写在数据目录 `mcp.json`）；
  - 常驻 Agent 通过子进程 + MCP 调用同一套任务写入队列。
- 存储是 **工作区纯文件**（`<root>/.agentworkingplane/`）：`workspace.json`、`tasks.json`、`task-activity.json`、`research.json`、`context-map.json`、`Memo/*.md`、`Review/*.md`、`Research/*.md`，设计为随 Git 走、P2P 友好。
- 领域层 `src/domain/*.ts` 是纯 TypeScript（任务校验、视图归类、活动模型等，共约 1000 行），前后端共享。
- 服务层 `backend/tasks.ts` / `backend/activity.ts` / `backend/research.ts` 逻辑较纯，但直接依赖 `backend/storage.ts` 里的全局 `tjs`。
- 现有 `createTask` 返回单个 Task；`Task` 模型没有 team / 角色 / 分配人 / 创建人等字段；没有 User / Session / 鉴权模型；`Actor` 由请求 payload 传入（客户端可任意声明身份）。

### 2.3 现有单用户瓶颈

1. 数据目录只有单份 `workspace.json` 指针，没有工作区/租户隔离。
2. 写入串行队列只在**单进程内**有效，多个服务实例并发写 `tasks.json` 会互相覆盖。
3. 没有服务端身份认证：活动记录中的 actor 是客户端自报。
4. 没有实时推送：页面之间、人与人之间要刷新/轮询才能看到更新（桌面端有 `app.push` 事件通道，但只是进程内 IPC）。
5. TinyJS 桌面端无法直接被浏览器访问；仓库虽然已有浏览器 localStorage 回退，但那是本机假数据，不是多用户服务端。

## 3. Apollo 官方技术点核对

以下内容来自 Apollo 官方文档检索（docs.apollographql.com）：

| 技术 | 官方定位与关键事实 | 与本项目的关系 |
| --- | --- | --- |
| **Apollo Server**（`@apollo/server` + `graphql`） | 开源 GraphQL 服务端；官方 getting started 要求 **Node.js v22.18.0+**、ESM；提供 `expressMiddleware` / `startStandaloneServer`、插件与 `executeOperation` 等 | 直接作为 B/S 架构的服务端 API 层；用 schema 取代扁平 RPC 方法表 |
| **Apollo Client**（`@apollo/client`、`@apollo/client/react`） | React hooks：`useQuery / useMutation / useSubscription / useSuspenseQuery / useFragment`；`InMemoryCache` 归一化缓存；`skipToken` 类型安全跳过；订阅用 `GraphQLWsLink` + `graphql-ws`，也支持 HTTP multipart | 取代 `src/api/*` + redux-saga 的服务端状态部分；天然支持多人页面缓存同步 |
| **Apollo MCP Server** | 把 GraphQL 操作（`.graphql` 操作文件 / 持久化查询 / schema introspection）转成 MCP 工具；支持 stdio 与 Streamable HTTP；复用 GraphQL 端点的鉴权与策略 | 可把新的 GraphQL 能力暴露给外部 Agent，长期可替代/补充现有自定义 MCP |
| **Apollo Connectors / GraphOS Router** | 用于 GraphOS Router 的 `@connect / @source`，把 REST 等非 GraphQL 数据源接入联邦 supergraph | 本项目数据源就是本地文件 + 自有领域服务，没有 REST 数据源和联邦需求，**当前不需要** |
| **Apollo Federation / GraphOS Cloud** | 多子图组合与企业治理 | 单团队单服务，短期不需要；先做单体 GraphQL 即可 |

> 说明：Apollo MCP Server 官方推荐通过 `rover` CLI / 独立二进制运行，本地环境已检测到 `~/.rover/bin/rover`。

## 4. 差距分析（Gap Analysis）

### 4.1 关键发现：Apollo Server 不能跑在 TinyJS 的 txiki.js 后端里

- TinyJS 后端运行在 txiki.js（无 Node 的 `http`、`AsyncLocalStorage` 等 API），而 Apollo Server 官方要求 Node.js v22.18+。
- 因此 **B/S 服务端必须是一个独立的 Node.js 进程**（新增 `server/` 包或独立目录）。
- 现有领域模块 `src/domain/*` 是纯 TS，可直接复用；但 `backend/storage.ts`、`backend/tasks.ts`、`backend/activity.ts` 依赖 `tjs`，需要抽象出 **Storage 适配器**：
  - `NodeFileStorage`（`node:fs/promises`，给 Apollo Server 的 B/S 模式）；
  - `TjsFileStorage`（包装现有 `tjs.*`，给 TinyJS 桌面单机模式）。
- 这是整个方案中**最大的架构改写点**，但不是阻塞点：存储接口很窄（读写 JSON、Markdown、目录、队列），改造成本可控。

### 4.2 两条目标与 GraphQL 的匹配度

| 需求 | GraphQL / Apollo 支持方式 | 需要额外自建的部分 |
| --- | --- | --- |
| 一次请求发送 taskcard + 多角色 team 配置 | 新建 GraphQL Input 类型与单次 mutation，例如 `createTask(input: CreateTaskInput!)`，input 同时含 `team: [TeamRoleInput!]`，一次请求原子写入任务与 Team 配置；返回 Task 连同 team | Team 的数据模型与持久化；多角色后续调度逻辑 |
| 多 Human 工作任务管理 | Request `context` 解析身份；Mutation 的 actor 从 context 取而非 payload；Subscription 推送任务/活动变更；Apollo Client 归一化缓存让多人页面自动更新 | 用户/会话/权限模型、审计、并发控制（乐观锁/版本号）、跨进程 Pub/Sub |
| B/S 架构 | Apollo Server 暴露 HTTP `/graphql`（+ WS 订阅）；浏览器直接使用 Apollo Client；前端静态产物由 Node 服务托管 | 登录鉴权、CORS/CSRF、部署与打包 |
| Agent 操作 | 同一 GraphQL schema 通过 Apollo MCP Server 变成 MCP 工具 | MCP 操作文件与启动方式（见 4.3） |
| 保留桌面端 | 可在迁移期保留 TinyJS 桥 + localStorage 回退 | 双模式契约收敛，避免长期维护两套 API（建议 B/S 为主，桌面端后续作为壳或下线） |

### 4.3 Apollo MCP Server 的现实约束

- 它不能内嵌到 TinyJS 的 txiki.js 后端，必须作为独立进程运行（`rover` 或独立二进制），再请求 GraphQL HTTP 端点。
- 现有项目已经有一套可用的自定义 MCP（`backend/mcp.ts`，端口 7317，含任务 URI 与工具）。
- 建议：**短期保留现有自定义 MCP；B/S 的 GraphQL 端点落地后，再评估用 Apollo MCP Server 作为外部 Agent 的网关**，不作为 Step 2 的最小实现范围。

## 5. 可行性结论（分项评级）

| 项 | 可行性 | 判断 |
| --- | --- | --- |
| F1 GraphQL Schema 建模任务卡 / Team / Activity | **高** | 现有 `src/domain` 类型清晰，易映射为 GraphQL object/input 类型 |
| F2 独立 Node.js Apollo Server 复用领域逻辑 | **中高** | 需要把 `tjs` 存储替换为 fs 适配器；领域规则无需重写 |
| F3 Apollo Client 替换 Redux-Saga 服务端状态 | **中高** | 可渐进迁移：先迁 task 读写一条链路，Redux 保留 UI 本地状态（筛选、弹窗、主题） |
| F4 实时多人同步（Subscriptions） | **中** | 单实例进程内 PubSub 很容易；多实例需要 Redis 等外部依赖，建议第一版单实例 |
| F5 多 Human 身份 / 鉴权 / 权限 | **中** | GraphQL 只提供 context 承载点；用户体系、登录、任务分配与权限必须单独设计，是后续独立步骤 |
| F6 Apollo MCP Server | **中低（非阻塞）** | 需独立进程 + rover 依赖；现有自定义 MCP 可继续用 |
| F7 Apollo Connectors / Federation / GraphOS Cloud | **低价值（当前不需要）** | 没有 REST/多子图场景，先不引入 |
| F8 TinyJS 桌面端与 B/S 双模式并存 | **中** | 迁移期可保留；长期建议以 B/S 为主，避免双份服务端实现 |

**总体结论：可行，建议进入 Step 2 最小实现。** 但有两个明确前提：

1. 不在 txiki.js 后端里尝试跑 Apollo Server，B/S 服务端使用独立 Node.js 进程。
2. Step 2 只做**单实例、文件存储、最小 schema**（任务 + Team 配置 + 基础查询/变更），不一次性做鉴权、订阅、MCP 替换、Connectors。

## 6. 建议架构（目标形态）

```
浏览器 (Apollo Client: useQuery/useMutation/useSubscription)
        │  HTTP /graphql (+ WebSocket 订阅，后续步骤)
        ▼
Node.js B/S 服务
  ├─ Apollo Server (schema, resolvers, context: user/session)
  ├─ 领域服务 (复用 src/domain + backend/tasks|activity 逻辑)
  ├─ Storage 适配器 (NodeFileStorage → <root>/.agentworkingplane/)
  └─ 静态托管前端 dist/
        │
        ▼
Apollo MCP Server（后续可选）→ GraphQL 端点 → 外部 Agent
```

## 7. Step 2 最小实现建议

范围（只做一条可验证的纵切深）：

1. 在新工程中引入独立 Node 服务（Apollo Server 5 + graphql），提供 `/graphql`。
2. 抽出存储适配器的最小实现（先 Node fs 版本，直接读写现有 `.agentworkingplane/` 格式），复用 `src/domain/task.ts`、`validation.ts`、`views.ts`。
3. Schema 最小集：
   - `Task`（现有字段 + `team: [TeamRole!]!`）；
   - `TeamRole { role, assignee, kind(human/agent), modelId }`；
   - `Query.tasks(view, status, bucket)`、`Query.task(id)`；
   - `Mutation.createTask(input)`（一次请求同时写任务卡与 Team 配置）、`updateTask`、`deleteTask`。
4. 前端 Task 列表与新建/更新走 Apollo Client（`useQuery` / `useMutation` + `InMemoryCache` 更新），其余功能暂留现状。
5. 验证标准：typecheck / build 通过；用 curl 或 Apollo Sandbox 执行查询与变更成功；浏览器中新增任务（含 Team 角色）后刷新仍存在，`tasks.json` 格式与旧数据兼容。

不在 Step 2 内：登录鉴权、多用户权限、WebSocket 订阅、并发锁、Apollo MCP Server、Connectors、桌面端改造。

预估工作量：最小纵切约 1–2 个工作日当量，风险集中在存储适配器与旧数据兼容。

## 8. 分步迁移路线（供批准参考）

| 步骤 | 内容 | 验收 |
| --- | --- | --- |
| Step 2 | 上述最小实现：Node Apollo Server + Task/Team schema + Apollo Client 任务链路 | 端到端可创建、读取、更新含 Team 的任务 |
| Step 3 | 扩大 GraphQL 覆盖面：Activity（Memo/Submission/Review）、Workspace、Repo；活动 actor 从 context 解析 | 所有现有页面功能在 B/S 模式可用 |
| Step 4 | 多用户基础：User/Session 鉴权、任务分配与「我的任务」、审计字段、乐观并发控制 | 两个浏览器用户可同时工作且互不覆盖 |
| Step 5 | 实时同步：GraphQL Subscriptions（graphql-ws）+ 进程内 PubSub；单实例部署 | A 用户变更 1 秒内出现在 B 用户页面 |
| Step 6 | Agent 侧：用 Apollo MCP Server（或适配现有 MCP）指向 GraphQL；桌面端去留决策 | Agent 可通过 MCP 读写同一套数据 |

## 9. 主要风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| TinyJS `tjs` API 与 Node 存储语义差异 | 迁移期两套存储不一致 | 先统一 Storage 接口与 JSON/MD 格式，写兼容性测试；以 Node 为唯一真相，桌面端逐步退场 |
| Apollo Client 4 与现有 Redux/Saga 双写冲突 | 同一数据两份缓存不同步 | 明确边界：Apollo 只接服务端数据；Redux 只留 UI 状态；按页面逐条链路替换 |
| 并发写文件丢更新 | 多人同时改任务互相覆盖 | Step 2 单实例串行队列；Step 4 加版本号/乐观锁 |
| 身份伪造（现 `actor` 来自 payload） | 活动记录不可信 | Step 4 在 GraphQL context 中统一解析用户，resolver 忽略客户端自报身份 |
| 引入 Apollo 后包体与依赖增加 | 启动/构建变慢 | 仅按需引入 `@apollo/client`；远离不需要的 Connectors/Federation |
| Apollo MCP Server 依赖 `rover` 独立进程 | 桌面端难以内嵌 | 保留现有 MCP，MCP 替换降级为可选步骤 |

## 10. 待确认事项

1. 是否批准进入 Step 2 最小实现？
2. `Tiny-Agentic-Working-Plane-Apollo` 目前只有 AGENTS.MD 与 docs；Step 2 是否将源项目代码完整复制到本目录作为新工程基线，还是在源目录分支上改造？（建议复制到本目录，保持源项目可回退）
3. 最小实现时是否先以「本地 Node 服务 + 浏览器访问」为准，TinyJS 桌面端暂不接新服务端？（建议是）

> 附注：`docs/B:S非项目管理必选 - DeepSeek.html` 仅为 8.6KB 的 DeepSeek 前端外壳（标题为 "DeepSeek"，正文由脚本动态加载），本地无法读取其中的多用户讨论内容；如该文对多用户模型有特定约定，请重新导出正文或粘贴关键结论。

> 补充：实施 Step 2 前收到 `docs/multiple-user.md`（六字段最小多用户集与 CouchDB 冲突/认领超时/blockers 动态计算约束），已纳入 Step 4 多用户设计约束，详见 [step2-minimal-implementation.md](./step2-minimal-implementation.md) 第 5 节。
