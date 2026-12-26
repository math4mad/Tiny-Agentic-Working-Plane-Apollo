# Step 4 报告：多用户基础（Cookie 会话 + 六字段 + 乐观锁 + 认领 + 动态阻塞数）

> 日期：2026-12-24
> 对应路线图 Step 4；鉴权方式按确认选择「用户名 + 密码 + HTTP-only Cookie 会话」。

## 1. 鉴权与会话（`server/auth.ts`、`server/context.ts`）

| 项 | 实现 |
| --- | --- |
| 账号存储 | 服务端私有目录 `~/.agentworking-plane/accounts.json`（不随工作区 Git 提交）；按 `workspaceId` 隔离成员 |
| 密码 | `node:crypto` scrypt + 每用户随机盐（16 字节），`timingSafeEqual` 校验 |
| 会话 | 登录/注册生成随机 token，仅存 SHA-256 哈希；写入 `~/.agentworking-plane/sessions.json`，有效期 7 天 |
| Cookie | `wp_session=<token>; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`；退出时 `Max-Age=0` 并删除服务端会话 |
| GraphQL context | `buildContext({ req, res })` 解析 Cookie → `user: PublicUser \| null`，并派生 `actor = { kind:'human', name: user.name\|\|user.username, modelId:null }`；不再信任客户端自报的 `x-working-plane-actor` |
| 未登录访问 | 除 `me / register / login / logout` 外的 Query / Mutation 通过 `requireUser` 返回 `UNAUTHENTICATED`（“请先登录”） |
| 新增 GraphQL | `Query.me`、`Query.users`；`Mutation.register / login / logout`；`AuthPayload { user }` |

## 2. 任务多用户字段（`src/domain/task.ts`、`server/tasks.ts`）

| 字段 | 行为 |
| --- | --- |
| `assigneeId` | 负责人（User.id）；可在创建时或更新时指定，传 `null` 取消分配 |
| `reporterId` | 创建人；`createTask` 从 GraphQL context 的登录用户写入，不可由客户端伪造；更新保持原值 |
| `version` | 从 1 开始，每次成功更新/认领/释放递增；`UpdateTaskInput.expectedVersion` 不一致时拒绝并返回“任务版本冲突：当前版本为 N，请刷新后重试” |
| `updatedAt` | 每次更新刷新 ISO 时间；旧数据回退为 `createdAt` |
| `claimedBy` / `claimedAt` | 新增 `claimTask(id)` / `releaseTask(id)`：已有效认领时他人认领被拒绝；只有认领人可释放；认领 30 分钟无活跃后（`CLAIM_TTL_MS`）读路径惰性视为已释放，允许他人接管 |
| `blockedBy` / `blockers` | `blockedBy` 存前置任务 id（输入字段）；**`blockers` 不落存储**，由 `blockerCount` 在查询时动态计算（前置任务未完成且仍存在的数量），完成前置任务后自动归零 |

兼容性：`normalizeTask` 为旧 `tasks.json` 补齐全部新字段（`version=1`、`updatedAt=createdAt`、空认领、空依赖等），无需迁移脚本。

`docs/multiple-user.md` 三条结论的落实：
1. `version` 不冒充 CouchDB `_rev`：当前是 Node 文件存储，冲突检测直接基于 `version` 做乐观锁；若后续切换 PouchDB/CouchDB 复制，冲突检测交给 `_rev`，`version` 仅保留业务语义。
2. `claimedBy` 配套 `claimedAt` 与 30 分钟超时释放（读路径惰性清理，不产生僵尸任务）。
3. `blockers` 不存储，查询时动态计算，避免跨文档维护脏数据。

## 3. 前端改动

| 文件 | 说明 |
| --- | --- |
| `src/apollo/authGraphql.ts`（新增） | `Me / Users` 查询与 `Register / Login / Logout` mutation |
| `src/components/AuthGate.tsx`（新增） | 未登录显示登录/注册卡片；登录成功 `clearStore` + 重取 `me` 后进入应用；HTTP-only Cookie 由浏览器自动携带 |
| `src/components/UserMenu.tsx`（新增） | 侧栏显示当前用户与退出按钮；退出调用 `logout`、清空 Apollo 缓存并刷新页面 |
| `src/main.tsx` | `AuthGate` 包裹路由 |
| `src/components/Sidebar.tsx` | 底部接入 `UserMenu` |
| `src/apollo/tasksGraphql.ts` | Task fragment 增加 `assigneeId / reporterId / version / updatedAt / claimedBy / claimedAt / blockedBy / blockers`；新增 `claimTask / releaseTask` |
| `src/api/tasks.ts` | 更新时读取 Apollo 缓存中的 `version` 并发送 `expectedVersion`；新增 `claimTask / releaseTask` 并同步缓存 |
| `src/store/todoSlice.ts` | 新增 `taskSynced`（认领/释放后写回实体） |
| `src/components/TaskDetail.tsx` | 新增「负责人」下拉（来自 `users`）、「认领」状态与认领/释放按钮、上报人 / `v{version}` / 阻塞数信息行 |
| `src/i18n/translations.ts` | 补充登录、用户、负责人、认领等英文翻译 |

## 4. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 通过 |
| Node 鉴权/多用户集成脚本（27 项断言） | 全部通过：未登录被拒 `UNAUTHENTICATED`；注册 alice/bob + HttpOnly Set-Cookie；重复用户名被拒；`me`；错误密码被拒；`users` 列表；`createTask` 的 `reporterId=alice`、`version=1`、`blockers=0`；bob 以 `expectedVersion=1` 更新成功升到 v2；alice 用旧版本更新被拒“任务版本冲突”；指派 bob 后 `reporterId` 保持 alice；alice 认领成功；bob 认领冲突；bob 释放被拒（只有认领人）；把 `claimedAt` 改为 31 分钟前后读取到 `claimedBy=null`，bob 成功接管；bob 释放自己的认领；blocker 任务完成前 `blockers=1`、完成后动态变为 0；Memo/Review 的 actor 来自会话（Alice Chen / bob）；logout 清除 Cookie 并使旧 Cookie 失效；删除任务清理协作记录；任务清空 |
| Playwright 无头浏览器（5177，临时 HOME 隔离账号） | 无 console error/warning、无 pageerror：未登录进入登录页 → 注册 carol/Carol Wu 成功 → 侧栏显示 Carol Wu → 创建任务 “Step4 UI task” → 任务详情显示 Unassigned / Unclaimed / Claim task → 认领后显示 Carol Wu + Release task → 负责人下拉列出 Alice Chen / bob / Carol Wu，选择自己后指派成功 → 刷新后认领与负责人仍保持 → 退出登录回到登录页 → 用 carol 重新登录后任务、负责人仍在 |
| 数据清理 | 测试任务、Memo/Review 文件、ContextMap 条目与临时 HOME 账号/会话已清理；后台服务已停止 |

## 5. 已知边界

1. **开放注册**：任何能访问服务的人都可以注册；暂未实现邀请码、管理员、RBAC 角色。
2. **会话存储为单文件**：单服务实例可用；多实例部署需要外部会话存储/粘性会话。
3. **CSRF**：依赖 `SameSite=Lax`；若未来跨站部署需补充 CSRF Token / Origin 校验。
4. **账号与会话私有存储**：位于 `~/.agentworking-plane/`；多实例/多机部署时需集中式数据库。
5. **Agent 身份尚未建模**：当前仅 Human 登录；Agent 调用 API/MCP 需要后续的 API Token / Service Account（可作为 Step 6 与 Apollo MCP Server 一起设计）。活动弹层里的 ActorFields 选择器目前仍显示，但服务端以登录会话为准（后续可移除或改为只读）。
6. **实时同步仍缺失**：跨浏览器需要刷新或重查，留待 Step 5 Subscriptions。
7. **`blockers` 查询成本**：每个 `Task.blockers` 解析会读取一次任务集合（小规模可用）；后续可做上下文批量加载。
8. **登录没有限流/验证码/找回密码**，仅适合内网或开发阶段。

## 6. 下一步（待批准）

Step 5 建议：实时同步（GraphQL Subscriptions：Apollo Client `GraphQLWsLink` + `graphql-ws`，Apollo Server `graphql-ws` 集成或独立 WS 服务 + 进程内 PubSub），在任务/活动变更时推送给同一工作区的在线用户（仍按已登录会话鉴权），验收为两个浏览器会话中 A 的修改在 B 页面数秒内出现。

请确认是否进入 Step 5，或先调整本步范围。
