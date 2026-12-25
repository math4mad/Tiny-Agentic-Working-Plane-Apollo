# Step 9 报告：多实例部署支持（Redis PubSub）

> 日期：2026-12-24
> 顺序优化项 3：实时事件 PubSub 抽象为「进程内默认 / Redis 可选」，支持多个服务实例通过 Redis 广播任务与协作记录事件。

## 1. 改动文件

| 文件 | 改动 |
| --- | --- |
| `package.json` | 新增依赖 `ioredis@6.2.0` |
| `server/pubsub.ts` | 重构为驱动抽象：<br>- `createMemoryDriver()`：原进程内 PubSub，单实例默认；<br>- `createRedisDriver(url)`：发布与订阅使用两条 ioredis 连接，订阅按 topic 引用计数 `SUBSCRIBE / UNSUBSCRIBE`，`message` 解析 JSON 后分发本地监听器；<br>- `initPubSub()`：读取 `REDIS_URL`；未设置使用 memory；设置后连接 Redis 并 `PING` 校验，失败直接抛错（fail fast，不静默退化）；<br>- `closePubSub()`：退出时 `quit` 两条连接；<br>- `getPubSubKind()`：启动日志展示当前驱动（`memory` / `redis`）；<br>- `publish / subscribe / filterAsyncIterable` API 保持兼容，业务 resolver 无需修改 |
| `server/index.ts` | 启动顺序：`initStorage → initWorkspaceRegistry → initPubSub`；启动日志输出 `Realtime PubSub: memory\|redis`；优雅退出时调用 `closePubSub()` |

## 2. 使用方式

```bash
# 单实例默认（不设置 REDIS_URL）
pnpm dev:server

# 多实例：共享同一 WORKING_PLANE_ROOT / HOME（或共享私有目录），指向同一个 Redis
REDIS_URL=redis://127.0.0.1:6379 PORT=4000 pnpm dev:server
REDIS_URL=redis://127.0.0.1:6379 PORT=4001 pnpm dev:server
```

- 事件频道：`TASK_CHANGED`、`ACTIVITY_CHANGED`；
- payload 为 JSON，已携带 `workspaceId`，订阅端 resolver 仍按工作区与任务可见性过滤，因此不会跨工作区或泄露私有任务；
- MCP / Agent 仍通过 HTTP 正常工作，不依赖 PubSub。

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 通过 |
| 默认（无 `REDIS_URL`） | 启动日志输出 `Realtime PubSub: memory`，原有单实例行为保持 |
| 多实例 + Redis 联调（本机无 Redis 服务，测试脚本内置轻量 RESP 协议桩：支持 `INFO / PING / SUBSCRIBE / UNSUBSCRIBE / PUBLISH / HELLO` 回退） | 全部通过（6 项断言）：<br>- 实例 A(4010) 与实例 B(4011) 启动均输出 `Realtime PubSub: redis`<br>- 通过 A 注册 alice / bob，B 用 alice 会话 Cookie 查询 `me` 成功（共享认证文件）<br>- B 建立 Alice 的 WebSocket `taskChanged / activityChanged` 订阅<br>- 通过 A 以 bob 身份创建任务 → B 的订阅通过 Redis 收到 `CREATED` 事件<br>- 通过 A 以 alice 身份添加 Memo → B 的订阅通过 Redis 收到 `MEMO_CREATED` 事件<br>- 删除任务后通过 B 查询任务列表为空（共享工作区数据一致） |
| 清理 | 两个测试实例、临时 HOME / 工作区目录、轻量 RESP 测试桩进程与相关临时文件均已清理/停止 |

> 说明：真实生产环境使用标准 Redis（建议 6+/7+）即可；`ioredis` 6 会先尝试 `HELLO 3`，真实 Redis 7 原生支持 RESP3；测试桩通过返回错误让 ioredis 回退 RESP2 完成验证。

## 4. 已知边界

1. **共享存储**：多实例要求共享 `WORKING_PLANE_ROOT`（工作区文件）与 `~/.agentworking-plane/`（账号、会话、工作区注册表、Agent Token）；跨机器部署需将这两个目录放到共享文件系统或后续迁移到数据库。
2. **写并发仍为单进程队列**：`server/storage.ts` 的 `enqueue` 只在单实例进程内串行；多实例同时写同一工作区的 `tasks.json` 仍可能互相覆盖（需要共享锁 / Redis 分布式锁 / 改用数据库才能完全解决）。PubSub 解决的是实时事件跨实例广播。
3. **首次启动共享工作区竞态**：若多个实例同时在一个全新的空 `WORKING_PLANE_ROOT` 上首次启动，可能同时生成不同的 `workspace.json`；多实例部署时应先启动一个实例完成初始化，或预先提供/挂载同一个 `.agentworkingplane/workspace.json`（已验证先启动 A 再启动 B 的流程正常）。
4. **订阅断线重连**：ioredis 自动重连；重连期间的事件不会补发（与 Step 5 的「无事件重放」边界一致）。
5. **Redis 不可用**：启动阶段失败会直接退出；运行期间 publish 失败只记录错误日志，不阻断业务写入。

## 5. 下一步（按顺序）

下一项：**静态部署打包**（生产前端静态托管 + 反向代理/单端口服务 + 构建/启动脚本与文档）。待确认后实施。
