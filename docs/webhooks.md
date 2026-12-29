# 出站 Webhook v2（端点 / 签名投递 / 投递日志 / 重试 / 重放）

> 来源：Plane 功能调研报告第 5 节 P0-2（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`）。
> 实现任务：Plane P0-2a（端点 / 事件模型 / HMAC-SHA256 签名投递）与 P0-2b（投递日志 / 重试 / 重放 / 过滤 / 旧 task hook 兼容）。

## 1. 能力概览

- 工作区级出站 Webhook 端点（`webhook-endpoints.json`），仅 Human 工作区 owner / admin 可管理；
- dot-notation 事件订阅（如 `task.created`），支持精确事件、`prefix.*`（如 `task.*`）与 `*`；
- 标准 payload envelope：`event / event_id / delivery_id / occurred_at / workspace_id / previous_attributes / data`；
- Node fetch POST，请求头携带 `X-WP-Delivery / X-WP-Event / X-WP-Signature`（原始 body 的 HMAC-SHA256 hex）；
- 超时 + 全局并发信号量；失败只告警，不阻断任务 / 协作 / Agent 主流程；
- 投递日志（`webhook-deliveries.json`，保留上限可配置），支持 pending 重试（指数退避）、失败耗尽标记、手动重放、游标分页查询；
- 事件过滤：事件订阅 + `projectIds` + 可选 `TaskViewFilters`（状态 / 优先级 / 标签 / 负责人 / 截止日 / 搜索等），评估失败或事件缺少 `task` 时跳过该端点（不默认全投）；
- 兼容旧版 `WORKING_PLANE_TASK_HOOK_URLS`（旧格式 `task:status-changed` 继续投递）；Automation 入站 webhook 不变。

## 2. 数据模型与存储

均位于 `<workspace dataDir>/`，按工作区隔离，写入走 `storage.enqueue + writeTextAtomic`。

### 2.1 端点：`webhook-endpoints.json`

```json
{
  "endpoints": [
    {
      "id": "uuid",
      "workspaceId": "ws-id",
      "name": "Task notifier",
      "url": "https://example.com/hooks/working-plane",
      "secret": "whsec_<48 hex>（仅存储内部；GraphQL 永不返回）",
      "events": ["task.created", "task.*"],
      "projectIds": ["project-id"],
      "filters": { "statuses": ["open"], "priorities": ["high"], "tag": "bug" },
      "enabled": true,
      "createdAt": "ISO",
      "updatedAt": "ISO",
      "createdBy": "userId",
      "version": 1
    }
  ]
}
```

规则（`src/domain/webhook.ts`）：

- **name**：必填，≤120 字符；
- **url**：仅 `http` / `https`，≤2000 字符，禁止内嵌账号 / 密码；当前允许 localhost / 内网地址（便于本地开发与测试，生产部署请自行做出口访问控制）；
- **events**：至少 1 个、最多 50 个；接受精确事件、`prefix.*` 或 `*`；未知事件返回 `不支持的 Webhook 事件：...`；
- **projectIds**：空数组 = 所有项目；非空时仅投递这些项目的事件，且每个 id 必须存在于当前工作区项目列表；
- **filters**：可选，复用 SavedView 的 `TaskViewFilters`（`statuses / priorities / buckets / assigneeId / projectId / proposalId / milestoneId / tag / visibility / due / blocked / query`）；归一化后为空则为 `null`；
- **secret**：`whsec_` + 24 字节随机 hex（48 hex 字符），仅创建与轮换响应返回一次，列表 / 查询 / 更新 / 审计 / 日志均不包含；
- **version**：更新 / 轮换 secret 递增；`updateWebhookEndpoint(expectedVersion)` 乐观锁冲突返回版本冲突错误。

### 2.2 投递日志：`webhook-deliveries.json`

```json
{
  "deliveries": [
    {
      "id": "delivery-id / delivery_id（同一记录重试保持稳定）",
      "endpointId": "endpoint-uuid",
      "eventId": "event-uuid（同一次事件跨端点 / 重试 / 重放稳定，用于接收端去重）",
      "event": "task.created",
      "status": "pending | success | failed",
      "attempts": 2,
      "lastStatusCode": 200,
      "lastError": null,
      "nextAttemptAt": "ISO | null",
      "createdAt": "ISO",
      "completedAt": "ISO | null",
      "payload": {
        "data": { "...": "事件 data" },
        "previousAttributes": { "...": "仅变更字段的变更前值" },
        "occurredAt": "ISO"
      }
    }
  ]
}
```

- `payload` 为内部重放载荷，**不暴露到 GraphQL**（`toWebhookDeliveryView` 移除）；
- 保留上限：`WORKING_PLANE_WEBHOOK_DELIVERY_MAX_RECORDS`（默认 2000），超出时按 `createdAt` 保留最新记录；
- 状态语义：
  - `pending`：等待下一次重试（`nextAttemptAt` 非空）；首次投递进行中时也短暂处于 `pending`；
  - `success`：最近一次尝试成功（`completedAt` 写入）；
  - `failed`：重试耗尽（`attempts >= maxAttempts`）或端点被禁用 / 删除 / 载荷缺失，不再自动重试（`completedAt` 写入，`nextAttemptAt = null`）。

## 3. 事件目录与 payload

### 3.1 已接线事件（dot-notation）

| 事件 | 触发位置 | `data` 主要字段 | `previous_attributes` |
| --- | --- | --- | --- |
| `task.created` | `createTask` resolver | `task`, `actor` | `{}` |
| `task.updated` | `updateTask` / `claimTask` / `releaseTask` resolver | `task`, `actor` | 变化字段的旧值（`diffWebhookAttributes`） |
| `task.status_changed` | 状态变更 resolve（update / claim） | `task`, `from`, `to`, `reason`, `actor` | `{ status: <旧状态> }` |
| `task.deleted` | `deleteTask` resolver | `task`（删除前快照）, `actor` | `{}` |
| `activity.created` | `createMemo` / `createSubmission` / `createReview` | `task`, `activityKind`, `activity`, `actor` | `{}` |
| `task_comment.created` | `createTaskComment` resolver | `task`, `comment`, `actor` | `{}` |
| `proposal.created` / `updated` / `deleted` | Proposal CRUD resolver | `proposal`, `actor` | updated 时变更字段旧值 |
| `document.created` / `updated` / `deleted` | Document CRUD resolver | `document`, `actor` | updated 时变更字段旧值 |
| `agent_run.completed` / `failed` / `cancelled` / `waiting_approval` / `waiting_input` | `notifyAgentRunLifecycleSafe`（生命周期迁移时） | `task`, `run: { runId, taskId, role, lifecycleState, actorName }` | `{}` |

通配订阅前缀：`task.*`、`activity.*`、`task_comment.*`、`proposal.*`、`document.*`、`agent_run.*`，以及全局 `*`。

### 3.2 Envelope 与请求头

```json
{
  "event": "task.created",
  "event_id": "event-uuid",
  "delivery_id": "delivery-uuid",
  "occurred_at": "2026-12-29T04:00:00.000Z",
  "workspace_id": "ws-id",
  "previous_attributes": {},
  "data": { "task": { "...": "..." }, "actor": { "id": "u1", "kind": "human", "name": "Alice" } }
}
```

请求头：

| Header | 说明 |
| --- | --- |
| `Content-Type` | `application/json` |
| `User-Agent` | `Working-Plane-Webhook/2` |
| `X-WP-Delivery` | 当前投递记录 id（同一条记录自动重试保持一致；手动重放生成新 delivery id） |
| `X-WP-Event` | 事件名（如 `task.created`；测试事件为 `webhook.test`） |
| `X-WP-Signature` | 对**原始请求体字节**的 HMAC-SHA256 hex（小写） |

### 3.3 接收端验签示例（Node.js）

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

function verify(secret, rawBody, signatureHeader) {
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(signatureHeader, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

// Express: 必须使用原始 body（不是 JSON.parse 后再 JSON.stringify 的结果）
app.post('/hooks/working-plane', express.raw({ type: 'application/json' }), (req, res) => {
  const rawBody = req.body.toString('utf8')
  const signature = req.header('x-wp-signature') ?? ''
  if (!verify(process.env.WEBHOOK_SECRET, rawBody, signature)) return res.status(401).end()
  const event = JSON.parse(rawBody)
  // 推荐按 event.event_id 做幂等去重
  res.status(200).json({ received: true })
})
```

## 4. 过滤规则

端点匹配顺序（`matchingEndpoints`，异常一律跳过不默认全投）：

1. `enabled === true`（禁用端点不创建投递记录、不排队）；
2. 事件订阅命中（精确 / `prefix.*` / `*`）；
3. `projectIds`：为空放行，非空要求事件 `projectId` 命中；
4. `filters`：为空放行；非空时要求 `data.task` 存在且通过 `filterTasks([task], filters)`（复用 SavedView 纯函数；`query` 匹配标题 / 备注 / 标签，`due` 以服务端今天计算）。事件缺少 `task`（如 `document.created` / `proposal.created`）或 filter 评估异常时**跳过该端点**。

## 5. 投递、重试与重放

### 5.1 首次投递

`emitWebhookEvent`（resolver 使用后台 `emitWebhookEventSafe`）：
1. 按过滤规则找出匹配端点；
2. 共享同一 `event_id` 与 `occurred_at`，为每个端点创建独立投递记录（`id = delivery_id`）并追加到日志；
3. 并发发送（全局信号量限制并发，默认 8，`WORKING_PLANE_WEBHOOK_MAX_CONCURRENT`；超时默认 5s，`WORKING_PLANE_WEBHOOK_TIMEOUT_MS`）；
4. 记录结果：成功 → `success`；失败且未达最大尝试次数 → `pending` + `nextAttemptAt = now + 退避延迟`；失败且达到上限 → `failed`。

### 5.2 指数退避重试

- 默认退避：`5000, 30000, 300000, 1800000` ms（5s / 30s / 5m / 30m），共最多 5 次尝试（首次 + 4 次重试）；
- 可配置：`WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS`（逗号分隔毫秒）与 `WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS`；
- 过期延迟取数组最后一项；`attempts` 达到 `maxAttempts` 后标记 `failed` 并写 `completedAt`；
- 重试时保持 `id`（`delivery_id`）、`event_id`、`occurred_at`、原始 `data` / `previous_attributes` 不变，使用端点**当前** secret 重新签名（若期间轮换过 secret，旧 secret 不能验证，新 secret 可以）；
- 服务端定时器在 `server/index.ts` 启动，默认每 5 秒扫描所有工作区到期 `pending` 记录（`WORKING_PLANE_WEBHOOK_RETRY_INTERVAL_MS`，设为 0 可关闭）；也可由测试 / 外部调用 `tickWebhookRetries(now)` 手动推进；
- 端点禁用 / 删除后：到期记录不再发请求，直接标记 `failed`（`lastError` 为 `Webhook endpoint 已禁用` / `Webhook endpoint 不存在或已删除`）；
- 同一进程内用 `inFlightDeliveryIds` 防止同记录并发重试；多实例部署时建议单实例调度或后续队列化。

### 5.3 手动重放

`redeliverWebhookDelivery(id)`（GraphQL / MCP）：

- 读取原投递记录，要求端点存在且 `enabled`（否则返回 `BAD_USER_INPUT`：`Webhook endpoint 不存在或已禁用`）；
- 创建**新的投递记录**：新 `id`（新 `delivery_id`）、相同 `event_id` / `event` / 原始载荷、`attempts = 0`、`createdAt = now`；立即执行一次投递并按上述规则更新状态；
- 手动重放绕过事件订阅 / 项目 / 任务筛选（目标就是重发到原端点），但仍校验端点启用状态；
- 写审计 `webhook.delivery_redelivered`（`targetType=webhook_delivery`，detail 含 source/new delivery id、endpoint、event、status；不含 secret）。

### 5.4 旧版 task hook 兼容

- `WORKING_PLANE_TASK_HOOK_URLS` 仍由 `server/taskHooks.ts` 按旧格式投递：
  - 请求头 `x-working-plane-event: task:status-changed`；
  - body 为 `{ workspaceId, event, taskId, projectId, from, to, transition, reason, task, actor, at }`；
  - 无签名、非 v2 envelope、不写投递日志、失败仅日志；
- 新的 v2 端点应订阅 `task.status_changed` 获得带签名 / 重试 / 日志的事件；
- Automation 入站 webhook（`POST /automations/:id/webhook` + `x-automation-secret`）保持原有行为不变。

## 6. GraphQL API

### 类型

```graphql
type WebhookEndpoint {
  id: ID!
  workspaceId: ID!
  name: String!
  url: String!
  events: [String!]!
  projectIds: [ID!]!
  filters: TaskViewFilters
  enabled: Boolean!
  createdAt: String!
  updatedAt: String!
  createdBy: ID!
  version: Int!
}
type WebhookEndpointSecretPayload { endpoint: WebhookEndpoint! secret: String! }
type WebhookTestResult { ok: Boolean! statusCode: Int error: String deliveryId: ID! eventId: ID! event: String! durationMs: Int! testedAt: String! }
enum WebhookDeliveryStatus { pending success failed }
type WebhookDelivery {
  id: ID! endpointId: ID! eventId: ID! event: String! status: WebhookDeliveryStatus!
  attempts: Int! lastStatusCode: Int lastError: String nextAttemptAt: String createdAt: String! completedAt: String
}
type WebhookDeliveryPage { deliveries: [WebhookDelivery!]! totalCount: Int! nextCursor: String }
```

### Query / Mutation

- `webhookEndpoints: [WebhookEndpoint!]!`（secret 脱敏）
- `webhookEndpoint(id: ID!): WebhookEndpoint`
- `webhookDeliveries(endpointId: ID, limit: Int, cursor: String): WebhookDeliveryPage!`（新 → 旧，默认 50 / 最大 200，base64url offset 游标；可按端点过滤）
- `createWebhookEndpoint(input: { name, url, events, projectIds?, filters?, enabled? }): WebhookEndpointSecretPayload!`（明文 secret 仅本次返回）
- `updateWebhookEndpoint(input: { id, expectedVersion?, name?, url?, events?, projectIds?, filters?, enabled? }): WebhookEndpoint!`
- `deleteWebhookEndpoint(id: ID!): Boolean!`
- `rotateWebhookSecret(id: ID!): WebhookEndpointSecretPayload!`（新 secret 仅本次返回，旧 secret 立即失效）
- `testWebhookEndpoint(id: ID!): WebhookTestResult!`（直接发送 `webhook.test`，忽略订阅 / 项目 / 任务过滤，不写投递日志）
- `redeliverWebhookDelivery(id: ID!): WebhookDelivery!`

### 权限与审计

- 所有 query / mutation 仅 **Human 工作区所有者 / 管理员**（`requireWorkspaceManager` / `requireWorkspaceManagerAudit`）；成员与 Agent Token 返回 `FORBIDDEN`；
- 审计动作（`appendAuditEvent`，不含 secret / 不写请求体）：
  - `webhook.created` / `webhook.updated` / `webhook.deleted` / `webhook.secret_rotated` / `webhook.tested` / `webhook.delivery_redelivered`；
  - detail 仅包含名称、events、项目范围、启用状态、版本、测试结果 / delivery id 等元数据。

### MCP 工具（remote MCP scope 过滤；实际 resolver 仍要求 Human owner/admin）

- Query：`ListWebhookEndpoints` / `GetWebhookEndpoint` / `ListWebhookDeliveries`（scope 归类 `WORKSPACE_READ`）
- Mutation：`CreateWebhookEndpoint` / `UpdateWebhookEndpoint` / `DeleteWebhookEndpoint` / `RotateWebhookSecret` / `TestWebhookEndpoint` / `RedeliverWebhookDelivery`（scope 归类 `WORKSPACE_WRITE`）

## 7. 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `WORKING_PLANE_WEBHOOK_TIMEOUT_MS` | `5000` | 单次 HTTP 投递超时 |
| `WORKING_PLANE_WEBHOOK_MAX_CONCURRENT` | `8` | 全局同时进行的投递数量上限 |
| `WORKING_PLANE_WEBHOOK_DELIVERY_MAX_RECORDS` | `2000` | 投递日志保留上限（超出保留最新） |
| `WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS` | `5000,30000,300000,1800000` | 失败后的重试延迟序列（毫秒，逗号分隔） |
| `WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS` | 延迟序列长度 + 1（默认 5） | 单条投递最大尝试次数（含首次） |
| `WORKING_PLANE_WEBHOOK_RETRY_INTERVAL_MS` | `5000` | 重试调度器扫描间隔（0 关闭） |
| `WORKING_PLANE_TASK_HOOK_URLS` | 空 | 旧版 task status hook（旧格式、无签名） |

## 8. 安全与已知边界

- secret 仅以明文保存在工作区数据目录（签名必须使用原文），请保护 `<dataDir>` 文件权限；泄露后立即 `rotateWebhookSecret`；
- 当前 URL 仅校验 http/https 与无内嵌凭据，未做私网 / SSRF 出口限制；生产环境请结合网络出口策略 / 反向代理白名单控制可订阅地址；
- 投递日志包含事件 `data` 原载荷（与工作区数据相同敏感级别），会随工作区数据目录持久化；`GraphQL` 投递日志不返回内部 payload；
- 重试调度器为**单实例进程内定时器**（与 Automations 一致）；多实例部署需 leader 锁 / 外部队列，否则可能重复重试（接收端可用 `event_id` 去重）；
- 测试事件 `webhook.test` 不写入投递日志；仅在手动重放时写入新记录；
- 当前无 Web UI 管理面板（通过 GraphQL / MCP 管理）；后续可在设置页补充。

## 9. 验证

- 领域测试：`tests/domain/webhook.test.ts`（事件校验 / 通配匹配 / URL / 脱敏 / TaskViewFilters 过滤失败跳过 / 投递记录归一化与视图脱敏）；
- 服务端测试：`tests/server/webhooks.test.ts`：
  - P0-2a：端点 CRUD / 一次性 secret / 权限 / 审计不含 secret / 签名校验 / 事件与项目过滤 / 测试端点 / 失败与超时 / 并发限制 / 任务与活动事件接线；
  - P0-2b：投递日志持久化与分页 / 保留上限 / 重试指数退避与 `event_id` 去重 / 重试耗尽 / 禁用端点不排队 / 手动重放（新 delivery id + 同 event_id + 审计 + 禁用拒绝）/ TaskViewFilters 过滤与缺失 task 跳过 / 旧 `WORKING_PLANE_TASK_HOOK_URLS` 回归；
- `pnpm check`（typecheck + eslint + vitest + runtime data check）与 `pnpm build` 通过。
