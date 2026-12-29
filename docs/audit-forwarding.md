# 审计日志外部转发（Plane P2-6b）

> 来源：Plane P2 评估报告 `research-plane-p2-evaluation.md` §6；依赖 P1-6b 审计过滤/脱敏模型。
> 目标：将工作区审计事件按游标转发到外部 SIEM / Webhook，HMAC-SHA256 签名、脱敏、失败指数退避与 dead-letter；仅 Human owner/admin 配置。

## 1. 配置与存储

- `<dataDir>/audit-forwarders.json`：`AuditForwarder { id, name, url(http/https 无内嵌凭据), enabled, eventPrefixes[], secret(仅服务端；列表/查询不回显), createdAt, createdBy, updatedAt, lastEventId, lastEventAt, consecutiveFailures, nextAttemptAt }`
- 事件前缀过滤：`*` 全部、`task.*` 前缀、否则精确 action。
- `<dataDir>/audit-forward-deliveries.json`：最近投递日志（上限 500），`{ id, forwarderId, at, status(success|failed|dead_letter), eventCount, statusCode, error, lastEventId }`。
- secret：创建时生成 `whf_...` 仅响应返回一次；GraphQL 列表 / 查询只返回 `AuditForwarderView`（无 secret，附 `deadLetter`）。

## 2. GraphQL（仅 Human 工作区 owner/admin）

- Query：`auditForwarders`、`auditForwardDeliveries(forwarderId?, limit?)`
- Mutation：
  - `createAuditForwarder(input: { name, url, eventPrefixes?, enabled? }): AuditForwarderSecretPayload!`（审计 `audit_forwarder.created`，不记录 secret）
  - `updateAuditForwarder(input: { id, name?, url?, eventPrefixes?, enabled? }): AuditForwarder!`（更新配置会重置失败计数 / dead-letter / nextAttemptAt；审计 `audit_forwarder.updated`）
  - `deleteAuditForwarder(id): Boolean!`（审计 `audit_forwarder.deleted`）

## 3. 投递语义（`server/auditForward.ts` + `server/index.ts` 后台 tick）

- 后台定时器默认 30s（`WORKING_PLANE_AUDIT_FORWARD_INTERVAL_MS`，0 关闭），按工作区调用 `tickAuditForwarders`；单实例进程内（多实例需 leader 锁，见已知边界）。
- 每次读取当前工作区审计事件（旧→新），按 `lastEventId` 游标（找不到时按 `lastEventAt` 兜底）只取新事件，过滤前缀，单批最多 100 条。
- 事件经 `redactAuditEvent`（P1-6b）脱敏，body 为 `{ workspaceId, forwarderId, events }`，请求头：
  - `X-WP-Audit-Delivery: <uuid>`
  - `X-WP-Audit-Signature: sha256=<HMAC-SHA256(hex) of raw body using secret>`
  - `X-WP-Audit-Event-Count: <n>`
  - 超时 5s。
- 成功：更新 `lastEventId / lastEventAt`，`consecutiveFailures=0`，投递日志 `success`；失败：递增 `consecutiveFailures`，`nextAttemptAt = now + min(1h, 5s * 2^(n-1))`；连续失败 5 次进入 `dead_letter`（`nextAttemptAt=null`，不再自动尝试，直到更新配置重置）。
- 投递本身不再写审计事件，避免 `*` 转发产生自循环；配置变更审计正常产生并会被后续 tick 转发。
- 指标：后台 tick 计入 `wp_background_tick_ms{task=audit_forward}` 与错误计数。

## 4. 测试

- `tests/server/auditForward.test.ts`：
  - 权限（成员拒绝）、URL 校验、创建返回一次 secret 且列表不回显、审计配置事件；
  - 游标投递：仅匹配前缀的新事件、脱敏（不含 token/password）、HMAC 签名正确、游标推进、第二次仅发新事件、投递日志；
  - 失败退避 / 5 次 dead_letter、更新配置重置恢复、删除、审计事件 `audit_forwarder.created/updated/deleted`。

## 5. 已知边界

- 后台 tick 为单实例进程内定时器；多实例部署需要 leader 锁或外部调度，否则可能重复投递（接收端可按 event id 去重）；
- 转发配置 / 游标 / 投递日志按工作区存储；secret 保存于服务端数据目录（与 Webhook secret 同级别，注意数据目录权限与备份脱敏）；
- 仅支持 HTTP(S) Webhook/SIEM endpoint，不直接实现 Syslog/OTLP；每批最多 100 事件；dead-letter 后需更新配置恢复；
- GraphQL/MCP 暂未增加转发器管理 MCP 工具（Human 会话 GraphQL 管理）。
