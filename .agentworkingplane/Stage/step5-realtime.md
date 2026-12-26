# Step 5 报告：实时同步（GraphQL Subscriptions）

> 日期：2026-12-24
> 对应路线图 Step 5；范围按确认覆盖「任务列表 + 活动记录」，采用 `graphql-ws` + Apollo Client `GraphQLWsLink` + 服务端进程内 PubSub。

## 1. 服务端改动

| 文件 | 改动 |
| --- | --- |
| `package.json` | 新增依赖：`graphql-ws@6.5.0`、`ws@8.23.4`、`@graphql-tools/schema@11.0.11`；开发依赖 `@types/ws@8.18.2` |
| `server/pubsub.ts`（新增） | 进程内 PubSub：`publish(topic, payload)`、`subscribe<T>(topic)` 异步迭代器、`filterAsyncIterable`（按 taskId 过滤活动事件）；多实例时可替换为 Redis 等实现 |
| `server/context.ts` | 拆出 `resolveContextParts(req)` / `buildContext({req,res})`（HTTP）/ `buildWsContext(req)`（WebSocket 订阅，复用同一 Cookie 会话解析）；`GraphQLContext.req/res` 改为可空（订阅场景为 null） |
| `server/graphql/schema.ts` | 新增 `Subscription.taskChanged: TaskChange!`、`Subscription.activityChanged(taskId: ID): ActivityChange!`，以及 `TaskChangeType / TaskChange / ActivityChangeType / ActivityChange` |
| `server/graphql/resolvers.ts` | - 订阅解析器：`requireUser` 校验登录，`taskChanged` 推送全部任务变更，`activityChanged` 可按 `taskId` 过滤；每个订阅带 `resolve` 返回 payload<br>- 变更发布：`createTask / updateTask / claimTask / releaseTask / deleteTask` 发布 `TASK_CHANGED`（`CREATED / UPDATED / CLAIMED / RELEASED / DELETED`，删除推删除前快照）；`createMemo / updateMemo / createSubmission / createReview / deleteActivity` 发布 `ACTIVITY_CHANGED`（附带该任务最新完整 `TaskActivity`）<br>- 认证类 resolver 增加 `requireHttp`，拒绝通过 WebSocket 执行注册/登录/登出 |
| `server/activity.ts` | `deleteActivity` 返回所属 `taskId`，供删除后发布活动事件 |
| `server/index.ts` | 不再使用 `startStandaloneServer`：自建 `node:http` 服务，POST `/graphql` 通过 `executeHTTPGraphQLRequest` 处理（保留 Cookie / Set-Cookie 语义）；同一 HTTP 服务上挂 `WebSocketServer({ path: '/graphql' })` + `useServer`（graphql-ws，子协议 `graphql-transport-ws`）；退出时依次 dispose WS、关闭 HTTP、停止 Apollo Server |

## 2. 前端改动

| 文件 | 改动 |
| --- | --- |
| `src/apollo/client.ts` | 新增 `GraphQLWsLink(createClient({ url: ws(s)://<host>/graphql, lazy: true }))`；用 `split` 按 `operationType === 'subscription'` 分流：订阅走 WebSocket，query / mutation 走 HTTP |
| `vite.config.ts` | `/graphql` 代理增加 `ws: true`，开发时浏览器 WebSocket 经 Vite 转发到 Node 4000 |
| `src/apollo/tasksGraphql.ts` | 新增 `TASK_CHANGED_SUBSCRIPTION`（复用 `TaskFields` fragment，含多用户与 Team 字段） |
| `src/apollo/activityGraphql.ts` | 新增 `ACTIVITY_CHANGED_SUBSCRIPTION($taskId: ID)`（返回变更后的完整活动记录） |
| `src/hooks/useRealtimeSync.ts`（新增） | 根布局挂载一次：订阅 `taskChanged`，按事件更新 Redux（`taskSynced` / 删除）与 Apollo 缓存（`updateQuery` / `evict`）；`DELETED` 从列表移除并驱逐实体；订阅错误静默，断线由 graphql-ws 重试 |
| `src/components/RootLayout.tsx` | 调用 `useRealtimeSync()` |
| `src/components/activity/TaskActivityPanel.tsx` | 任务详情打开时按 `taskId` 订阅 `activityChanged`，实时派发 `activityActions.loadSucceeded` |
| `src/store/activitySlice.ts` | `submissionWritten` / `reviewWritten` 改为幂等（实时事件可能先于本地 mutation 响应到达，避免重复追加） |

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 通过（仅既有 chunk 体积提示） |
| Node 原生 WebSocket 协议测试（使用 `ws` 客户端 + `graphql-transport-ws` 子协议 + Cookie 头） | 全部通过：<br>- alice 建立登录订阅后，bob `createTask` → 收到 `taskChanged.type=CREATED`，`reporterId=bob`<br>- alice `claimTask` → 收到 `CLAIMED`，`claimedBy=alice`，`version=2`<br>- 订阅带 `taskId` 的 `activityChanged` 后，bob `createMemo` → 收到 `MEMO_CREATED`，活动记录中 memo actor 为 `Bob`<br>- bob `deleteTask` → 收到 `DELETED` 且带删除前快照<br>- 未登录 WebSocket 订阅被拒绝（`请先登录` / `UNAUTHENTICATED`）<br>- 任务数据已清理 |
| Playwright 双浏览器上下文（经 Vite 5178 代理，WebSocket 正常升级） | 全部通过且两侧 console 无 error/warning、无 pageerror：<br>- A(dana) / B(erin) 分别注册并进入应用<br>- A 创建任务「Realtime UI task」→ B 无需刷新实时出现<br>- 双方打开任务详情；A 添加备忘录「Realtime memo」→ B 实时出现<br>- A 认领任务 → B 实时看到认领人为 Dana<br>- B 创建任务「Erin realtime task」→ A 实时出现 |
| 数据清理 | 两个测试任务、Memo 文件、活动索引、ContextMap 条目、临时 HOME 账号/会话均已清理；后台服务已停止 |

## 4. 已知边界

1. **单实例 PubSub**：事件只在当前 Node 进程内分发；多实例部署需要 Redis PubSub / 共享总线。
2. **无事件重放 / 断线补发**：断线期间的变化依赖重连后重新查询（当前页面刷新或重新打开详情可补齐）；未做持久化事件日志。
3. **订阅鉴权时机**：登录态在订阅建立时校验；会话过期后既有 WebSocket 连接不会主动被踢下线（退出登录会整页刷新并关闭连接；后续可加会话失效广播）。
4. **工作区切换是服务端全局的**：所有连接共享同一工作区根目录；多人隔离工作区/租户尚未做（与 Step 4 边界一致）。
5. **无按用户的任务可见性限制**：同一工作区登录成员可看到全部任务，负责人/认领是协作语义而非权限控制。
6. **实时范围**：目前只推送任务与协作记录；Research / Workspace / Repo 元数据变更仍靠页面刷新/重新打开时查询。
7. **WebSocket 会话 Cookie**：浏览器同源自动携带 Cookie；若未来前端与 API 跨域部署，需要单独配置 WS CORS/凭据与 CSRF 策略。

## 5. 下一步建议

路线图剩余项为 Agent 侧（Step 6）：把 GraphQL 能力通过 **Apollo MCP Server** 暴露为 MCP 工具（操作文件 + introspection，Streamable HTTP/stdio），或让现有自定义 MCP（`backend/mcp.ts`）继续保留/适配；同时需要定义 Agent 的 API Token / Service Account（区别于 Human Cookie 会话）。请确认是否进入 Step 6，或先收尾/调整。
