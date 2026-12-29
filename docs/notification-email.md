# 通知偏好中心与 SMTP 邮件摘要通知（Plane P2-4a）

> 来源：Plane P2 评估报告 `research-plane-p2-evaluation.md` §4；默认关闭，不影响现有 Inbox 行为。

## 1. 通知偏好（`src/domain/notificationPreference.ts` + `server/notificationEmail.ts`）

- `<dataDir>/notification-preferences.json` 按 userId 保存：
  - `emailEnabled: boolean`（默认 false）
  - `emailAddress: string | null`（用户本人设置，校验格式并小写归一化；未设置不发信）
  - `digestMinutes: 0–60`（默认 5；0=即时，>0=聚合摘要延迟）
  - `mutedKinds: string[]`（静音指定通知 kind，如 `comment_created`）
  - `updatedAt`
- GraphQL：Query `notificationPreferences` / Mutation `updateNotificationPreferences(input)`，仅当前登录 Human 本人可读写；审计 `notification_preferences.updated`（不记录邮箱地址）。

## 2. 邮件 outbox 与发送

- Inbox 通知创建（`notifyTaskEvent` / `notifyWorkspaceManagers`）后 best-effort 检查偏好，若开启且未静音则写入 `<dataDir>/email-outbox.json`（上限 500）：`{ id, userId, to, kind, title, summary, taskId, createdAt, scheduledAt, status, attempts, nextAttemptAt, sentAt, lastError }`。
- 后台定时器默认 30s（`WORKING_PLANE_EMAIL_OUTBOX_INTERVAL_MS`，0 关闭），按工作区调用 `flushEmailOutbox()`；同一用户同批到期消息聚合为一封（多个通知 → `Working Plane 通知摘要（N 条）`）。
- 正文只包含通知标题 / 摘要（Inbox 已截断 ≤280 字符）与 `${WORKING_PLANE_PUBLIC_URL}/notifications` 链接，不含任务正文或敏感数据；`List-Unsubscribe` 头保留。
- SMTP 配置仅从环境变量读取（不落库/不回显）：`WORKING_PLANE_SMTP_HOST` / `PORT`（默认 587）/ `SECURE`（1/true 或 465）/ `USER` / `PASSWORD` / `FROM`（默认 `working-plane@localhost`）；支持直接 TLS 或 STARTTLS + AUTH LOGIN；未配置时消息标记 `failed`（`smtp_not_configured`），不影响 Inbox。
- 失败重试：attempts+1，指数退避（60s・2^(n-1)，上限 1h），5 次后 `failed`；成功标记 `sent` + `sentAt`。
- 指标：后台 tick 计入 `wp_background_tick_ms{task=email_outbox}`。

## 3. 测试

- `tests/server/notificationEmail.test.ts`：
  - 偏好默认关闭、每用户独立、邮箱/间隔校验、GraphQL 读写与审计不含邮箱；
  - 入队/5 分钟聚合摘要、同用户多条合并、静音 kind 不入队、未到期不发送、mock sender 发送成功并检查正文摘要/链接；
  - 发送失败保留 pending + 退避 + lastError；无 SMTP 配置标记 failed；`readSmtpConfigFromEnv` 与 `buildNotificationEmailBody` 纯函数。

## 4. 已知边界

- 未实现 Web Push（依赖 PWA/Service Worker，归并既有 PWA 提案）；未实现复杂 HTML 模板/打开追踪/退订 token 路由（偏好中心由用户登录后管理）；
- 仅摘要 + 深链，不发送 Memo/Review 正文；SMTP 为最小内置客户端，未覆盖 OAuth2/批量 SMTP API；
- 多实例部署时 outbox 后台 tick 需 leader 锁或外部调度（否则可能重复发送，按 message id 去重可后续补）。
