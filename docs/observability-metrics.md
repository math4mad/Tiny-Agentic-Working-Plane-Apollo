# 阶段 0：指标可观测与压测基线（Plane P2-7a）

> 来源：Plane P2 评估报告 `research-plane-p2-evaluation.md` §7 阶段 0。
> 目标：在引入 SQLite/Postgres 或多实例存储改造前，先补齐低成本进程内指标、慢查询日志与可复现压测基线脚本；不改变现有业务默认行为，不新增外部依赖。

## 1. 轻量指标模块 `server/metrics.ts`

无外部依赖的 counter / gauge / histogram 内存聚合（不记录请求正文/参数；每个指标最多 500 组标签，避免基数爆炸；进程重启清零）：

| 指标 | 类型 | 说明 |
| --- | --- | --- |
| `wp_http_requests_total{method,route,status}` | counter | HTTP 请求数（路由归一化：`/graphql`、`/doc/:token`、`/assets/*` 等） |
| `wp_http_request_duration_ms` | histogram | HTTP 请求耗时（桶 1ms–10s） |
| `wp_http_errors_total{method,route,status}` | counter | HTTP 5xx |
| `wp_graphql_operations_total{operation}` | counter | GraphQL 操作次数（匿名归 `anonymous`） |
| `wp_graphql_resolver_duration_ms{type,field}` | histogram | 每个 resolver 字段耗时（Apollo `willResolveField` 插件） |
| `wp_graphql_slow_resolvers_total{type,field}` | counter | 超过 `WORKING_PLANE_SLOW_RESOLVER_MS`（默认 200ms）的慢 resolver，并输出结构化 `[metrics] slow resolver ...` 日志 |
| `wp_write_queue_depth` | gauge | 文件写队列当前排队数 |
| `wp_write_queue_wait_ms` / `wp_write_queue_exec_ms` | histogram | `storage.enqueue` 排队等待 / 执行耗时 |
| `wp_write_queue_errors_total` | counter | 写队列任务失败数 |
| `wp_pubsub_published_total{topic}` / `wp_pubsub_publish_ms{topic}` | counter / histogram | PubSub 广播数量 / 耗时 |
| `wp_pubsub_subscribers{topic}` | gauge | 当前订阅迭代器数量 |
| `wp_ws_connections` | gauge | WebSocket 连接数 |
| `wp_background_tick_ms{task}` / `wp_background_tick_errors_total{task}` | histogram / counter | Automation / Webhook retry 后台 tick 耗时与错误 |
| `wp_event_loop_lag_ms` / `wp_process_memory_rss_bytes` / `wp_process_heap_used_bytes` / `wp_process_uptime_seconds` | gauge | 每 5s 采样（`WORKING_PLANE_METRICS_INTERVAL_MS` 可调） |

## 2. `/metrics` 端点

- `GET /metrics`（或 `HEAD`）输出 Prometheus 文本格式（`text/plain; version=0.0.4`，`Cache-Control: no-store`）；
- 访问控制：
  - 配置 `WORKING_PLANE_METRICS_TOKEN` 时：必须提供 `x-wp-metrics-token: <token>` 或 `Authorization: Bearer <token>`；
  - 未配置 token 时：仅允许本机回环地址（`127.0.0.1` / `::1` / `::ffff:127.0.0.1`），其他地址返回 403；
- 不输出业务数据/正文，只输出聚合指标。

## 3. 慢 resolver / 写队列 / 后台 tick 埋点

- Apollo 插件统计每个字段耗时；慢 resolver 日志仅包含 `Type.field durationMs thresholdMs`，不含参数或返回正文；
- `server/storage.ts` 的 `enqueue` 每次任务记录排队等待时间、执行时间、错误与当前队列深度；
- `server/pubsub.ts` 记录发布次数/耗时与订阅者数；
- `server/index.ts` 记录 HTTP 请求、WS 连接、Automation/Webhook 后台 tick 与事件循环延迟/内存；
- `/health` 保持原样（`{ status: 'ok', pubsub }`），不破坏现有探测。

## 4. 压测基线脚本（`scripts/stress/`）

- `pnpm stress:seed -- --root <隔离目录> --tasks 200 --docs 20 --members 5`
  - 使用 `node --import tsx scripts/stress/seed-workspace.mjs` 在隔离目录创建独立工作区（`initWorkspaceData` + 合成项目 / 任务 / 文档），不调用任何外部模型 / LightRAG / 网络；
  - 输出 `workspaceId / projectId / createdTasks / createdDocs / durationMs` JSON。
- `WORKING_PLANE_AGENT_TOKEN=wp_agent_... pnpm stress:baseline -- --url http://127.0.0.1:4000/graphql --requests 50 --concurrency 5`
  - 并发发送只读 GraphQL 查询（默认 `{ tasks { id title status priority } }`），输出 `errors / errorRate / totalMs / rps / latencyMs(p50,p95,p99,max)` JSON；
  - Token 只从环境变量读取，不打印；不触发外部副作用。
- 压测前请按 `docs/stress-test-plan.md` 确认隔离工作区、mock 外部依赖、记录数据集版本与指标基线。

## 5. 测试

- `tests/server/metrics.test.ts`：counter/gauge/histogram 聚合与 Prometheus 输出、慢 resolver 日志与慢计数、`storage.enqueue` 队列指标（等待/执行/错误/深度归零）、PubSub 订阅/发布指标。

## 6. 已知边界

- 指标仅进程内聚合（多实例各自独立，重启清零）；持久化/集中观测（Prometheus 抓取/OTel）需后续部署层接入；
- 阶段 0 不改变存储后端；SQLite/Postgres 适配层、按工作区写锁/路由与多服务栈评估按 P2-7 报告的指标阈值触发条件另行立项；
- 压测脚本仅提供数据集生成与只读负载基线；完整 S0–S9 场景（含 Agent mock provider 故障注入）仍按 `docs/stress-test-plan.md` 后续推进。
