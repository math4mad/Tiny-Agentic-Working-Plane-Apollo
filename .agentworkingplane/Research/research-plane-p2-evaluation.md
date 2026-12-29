# Plane P2 阶段任务评估与设计报告

> 依据：`.agentworkingplane/Research/research-plane-app.md` 第 5 节 P2「按业务需求与资源再评估」与 `workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`。
> 评估基线：main @ `3f49a6c`（Plane P0 全部、Plane P1 全部 P1-1 ~ P1-6 已实现并评审）。
> 范围：本报告对应 `Plane 吸纳 P2` 提案（`f16b8f8b-4b16-479e-88cf-49680b91b084`）下 P2-1 ~ P2-8 共 8 张评估/设计任务，**只产出可行性结论、数据模型/接口建议、成本风险与 go/no-go / 终止建议，不改产品代码**；任何实现需 Human 明确批准后另立实现任务。

## 0. 结论总览

| 任务 | 评估对象 | 结论 | 建议下一步 |
| --- | --- | --- | --- |
| P2-1 | Documents 版本 diff/恢复、Md/HTML/PDF 导出、公开只读页、页面统计 | **有条件可行（推荐做小切片）** | 先做「版本 diff/恢复 + Markdown/HTML 导出 + 复用 token 的公开只读页」；PDF 后置（浏览器打印即可）；页面统计做轻量计数 |
| P2-2 | 实时协同编辑（Yjs/CRDT）、Wiki Collections、Synced blocks、页面 Databases | **CRDT 不建议（终止）；Collections 轻量可行；Synced blocks / Databases 后置** | 仅保留轻量 Collection 导航/标签聚合评估；不做 Yjs/CRDT 与块级数据库 |
| P2-3 | Initiative / Release / Customer / Teamspace 实体化 | **Initiative 有条件可行；Release 轻量归集可复用 Submission；Customer/Teamspace 不建议** | 如需战略层，单独立项轻量 Initiative（additive）；Customer 用 Intake Form + Triage 替代；Teamspace 不做 |
| P2-4 | Email/Push 通知与偏好中心 | **有条件可行（SMTP 可选项先行；Web Push 依赖 PWA 后置）** | 先设计/实现默认关闭的 SMTP 通知 + 5 分钟摘要 + 偏好中心（Inbox/Email）；Push 待 PWA 立项后做 |
| P2-5 | SSO/SAML/OIDC/LDAP、自定义角色/GAC、Work item security | **当前不建议立项（终止/保持 backlog）**；OIDC 仅企业需求出现时评估；Work item security 复用现有 private/project roles | 输出威胁模型；不投入 SAML/LDAP/SCIM/GAC |
| P2-6 | 敏感数据扫描（Argus 式）与审计外部转发 | **扫描 MVP 可行（只读正则 + allowlist）；审计转发条件可行（复用 webhook 投递模型）** | 单独立项只读扫描 CLI/GraphQL 预览（脱敏、不落原文）；审计 SIEM 转发用游标 + HMAC + 重试 |
| P2-7 | 存储/架构演进：写锁/队列、存储抽象、指标可观测 | **先观测后迁移（推荐 P0 观测优先）**；直接换 SQLite/Postgres 或引入多服务栈当前不建议 | 先补指标（写队列/慢查询/WS/后台 tick）与压测脚本；达到阈值后再做 SQLite 适配层 |
| P2-8 | Drafts、Copy as prompt 增强、收藏/置顶、快捷键、移动 PWA | **小步可行；PWA 与现有提案去重** | 优先 Copy as prompt 增强 + 本地草稿 + 快捷键帮助；PWA/推送归并到既有《多端 PWA 与自动化调度》提案 |

### 0.1 终止/暂缓请求

- **P2-2 实时协同编辑（Yjs/CRDT）**：建议终止（成本高、与现有 Markdown 文档/版本/JSON 存储模型不匹配，当前没有多人同时编辑同一文档的真实证据）。
- **P2-5 SSO/SAML/OIDC/LDAP/SCIM 与自定义角色 GAC**：建议终止或长期 backlog（自托管单实例定位、无企业客户需求；扩大认证/授权攻击面）。
- **P2-3 Customer / Teamspace 实体化**：建议终止；客户反馈入口由 P1-5a Intake Form + Triage 承接。
- **P2-7 直接引入多服务栈（向量库 / 消息队列 / OpenSearch / MinIO 等五件套）**：明确不建议；先做观测与压测证据。

---

## 1. P2-1 Documents 版本 diff / 导出 / 公开只读页 / 页面分析

### 1.1 现状与证据

- `src/domain/document.ts` / `server/documents.ts`：`Document` 已支持 `scope(workspace|project)`、`parentId` 嵌套（防环、同作用域校验）、模板（blank/spec/meeting/decision/research/retro）、`tags`、`visibility(workspace|private)` + `visibleUserIds`、评论、分享 token（`shareToken`，**当前需登录且具备文档可见权限**）、版本历史（每次更新保存快照，保留最近 20 个版本）、删除解除子文档 `parentId`。
- `docs/linear-p1.md §7`：Documents 已接入 Context Links（`workingplane://workspace/<ws>/document/<id>`）与反链；`GET /content/document/<id>` 已提供固定 Markdown 内容（`server/content.ts`）。
- UI：项目页签 `+ → Documents 文档` 已有列表、Markdown 编辑、保存、版本历史、评论、复制分享信息、轮换 token、删除；**没有版本 diff / 恢复按钮、没有 HTML/PDF 导出、没有公开免登录只读页、没有页面访问/编辑统计**。
- 前台已有 `POST /share/<token>` 的公开只读分享基础设施（`server/share.ts`：高熵 token、撤销/过期、按 IP 限流、no-store/noindex/CSP、脱敏数据构建），可以复用 token/限流/响应头模式。

### 1.2 设计建议（推荐小切片）

**A. 版本 diff / 恢复（推荐先做）**
- 领域纯函数 `src/domain/documentDiff.ts`：基于行级 LCS/Myers 的 unified diff（`type: equal|added|removed`、oldLine/newLine 行号），对 Markdown 前后版本生成 diff（输出 diff 行数组 + 可选 unified 文本）；限制单次 diff 最大行/字符（例如 5000 行 / 200KB）避免大文档阻塞。
- 存储：复用 `DocumentVersion` 已有快照（含 title/body/tags/updatedAt/updatedBy 等）；新增只读 GraphQL `documentDiff(documentId, fromVersion, toVersion)`（或输入版本 id），默认对比当前版本；新增 `restoreDocumentVersion(documentId, versionId, expectedVersion?)`：生成一个新的版本（不删除历史），走正常 `updateDocument` 权限与 Context Links/RAG 重建，审计 `document.version_restored`。
- 权限：沿用 `canViewDocument` + 项目角色 `view_project`（P1-6a）；写入需 `write_project_content` + `WORKSPACE_WRITE`；private document 仅可见者可见。
- UI：Documents 版本列表选中两个版本展示左右/统一 diff，提供「恢复到此版本」（二次确认 + 乐观锁）；不引入第三方 diff 编辑器。

**B. Markdown / HTML 导出（推荐）**
- 复用 `GET /content/document/<id>` 的 Markdown 生成逻辑（可提取纯函数共享），新增 `documentExport(documentId, format: markdown|html)` 或在现有 content 路由加 `?download=1`；HTML 渲染复用已有 Markdown 渲染器（前端同一套 markdown-to-html 或服务端轻渲染），导出响应加 `Content-Disposition`、`X-Content-Type-Options: nosniff`、CSP。
- 权限：登录 + `canViewDocument` + 项目可见；HTML 保持脱敏（不注入原始 HTML/script，转义 Markdown 原文或严格 sanitize）。
- **PDF 后置**：不建议引入 Puppeteer/Chromium 服务端重依赖（镜像与资源成本高）；短期使用浏览器打印/另存 PDF；若未来确需服务端 PDF，单独立项评估 headless 渲染 worker 与字体依赖。

**C. 公开只读页（复用 P0-3 分享模型，推荐）**
- 新增 `DocumentShareLink` 或复用 `share_links.json` 的 token 模式（按文档 id 独立 token，支持撤销/轮换/过期；不复用现有登录态 `shareToken` 语义以免破坏兼容）：
  - `POST /documents/<token>` 公开只读 HTML（`?format=json|markdown` 可选），只输出文档 title/body（按 Markdown 安全渲染）/更新时间/作者显示名（可配置隐藏作者），**不输出** private 子文档、评论、内部可见性字段、workspaceId/projectId、token 回显；private 文档禁止创建公开链接（或仅 owner/admin 显式确认）；
  - 统一 404（无效/撤销/过期）、按 IP 限流、`no-store`/`noindex`/CSP/`Referrer-Policy`、访问计数与 `share_link.viewed` 审计（沿用 `server/share.ts` 风格）；
  - 与现有 `documentByShareToken`（需登录）保持 API 兼容：新增 GraphQL `createDocumentPublicLink / revokeDocumentPublicLink / rotateDocumentPublicLink`（owner/admin 或文档所有者？建议 Human 文档所有者或工作区 owner/admin，审计 `document.public_link_*`）。
- 风险：公开链接会绕过登录，必须默认禁止 private 文档、限制单文档链接数量、支持全局开关与撤销；Markdown 渲染严格 sanitize 防 XSS。

**D. 页面访问 / 编辑统计（低优先）**
- 轻量增量计数：`Document.pageViews / uniqueViewers? / editCount / lastViewedAt`，可在文档索引/单独 `document-analytics.json` 存（不参与版本快照）；读取增加 `documentAnalytics(documentId)`（owner/admin 或文档作者）返回 viewCount / lastViewedAt / editCount /版本数；公开访问计数写审计 `document.viewed`（可按日聚合避免日志爆炸）。
- 不建议在 P2 初期做复杂页面分析/热力图/用户画像；仅保留基础计数。

### 1.3 成本 / 风险 / 建议

- 估时：diff+恢复 ~1–1.5 天（领域测试 + GraphQL + UI）；Markdown/HTML 导出 ~0.5–1 天；公开只读页 ~1–1.5 天（限流/安全测试）；统计 ~0.5 天。总计约 3–4 天（不含 PDF）。
- 风险：公开文档链接 XSS / 私密泄漏 / 大文档 diff 性能；版本保留 20 条需明确恢复是否也受限；Context Links/RAG 在恢复后需刷新索引。
- 建议：**批准小切片（A+B+C 基础，D 可选）**，PDF 不进入本轮。

---

## 2. P2-2 实时协同编辑（Yjs/CRDT）与 Wiki Collections / Synced blocks / Databases

### 2.1 现状

- 文档编辑器是 Markdown 文本（`Document.body` + `updateDocument` 乐观锁 `expectedVersion` + 版本历史），不是块级结构编辑器；每次保存是整篇替换。
- 实时能力已有：`graphql-ws` 订阅 + 进程内 PubSub / Redis PubSub 路径（`server/pubsub.ts`），用于 `taskChanged / activityChanged / inboxChanged / agentRunEvent` 等，**没有 Yjs provider / awareness / binary update 持久化**。
- `Document.parentId` 已提供页面嵌套树；`Document.tags` 可做轻量分组；但没有 Collection 实体/页面数据库（Database view with properties/relations）。
- Context Links + RAG 已覆盖文档正文索引与引用。

### 2.2 评估

| 方向 | 评估 | 结论 |
| --- | --- | --- |
| Yjs / Automerge + WebSocket 实时协同 | 需要引入 CRDT 库、把 textarea 迁到富文本/块编辑器、Yjs 二进制更新持久化（非 JSON）、awareness/presence、离线合并、权限与版本快照冲突处理；多实例需房间路由/Redis 等；现有版本历史（整篇 JSON 快照）与审计/RAG 索引都要重新适配 | **no-go / 终止**：当前无多人同时编辑同一文档的证据，投入产出比低；如未来确有需求，另立独立编辑器改造项目（先做评估 PoC，不在 P2） |
| Wiki Collections 导航 | 可基于现有 `Document.parentId` 树 + `tags` + SavedView 做轻量“合集/目录页”（Collection = 标题 + 文档 id 有序列表/筛选条件），不引入新块模型；可作为 Documents 页签的目录/收藏组 | **条件可行（后置小切片）**：低成本导航增强，等文档数量增长后再做 |
| Synced blocks | 需要块级文档模型（Block AST + 引用同步源 + 权限与更新广播 + 历史/冲突），当前 Markdown 模型不兼容，等价于重做文档编辑器 | **no-go（长期 backlog）** |
| Page Databases | 需要结构化属性 schema、行/视图/筛选/排序/关系，与现有 Task + SavedView 大量重复；任务用 Task/SavedView 即可；页面数据库价值有限 | **no-go / 后置**：复用 SavedView/Task，不为 Pages 引入第二套数据库 |

### 2.3 成本 / 风险 / 建议

- CRDT 估算 1–2 周以上且会触及编辑器/存储/权限/版本/索引全链路；维护成本长期存在。
- 建议：**终止 CRDT、Synced blocks、Page Databases 方向**；保留轻量 Collection 导航为可选后续小任务（不需要 CRDT）。

---

## 3. P2-3 Initiative / Release / Customer / Teamspace 实体化评估

### 3.1 现状与可复用组合

- 现有规划层：`Area → Project → Task`；`Proposal`（任务聚合总卡片，`parentId` 卡片堆，进度实时派生）；`Milestone`（项目内阶段 + 目标日期 + 实时进度）；`Cycle`（P1-1a，项目时间盒，状态 draft/active/completed）；`Module`（P1-1b，项目交付范围）；`Tags` + `SavedView`（筛选/分组/共享视图）；`Submission` 已带 `prUrl / commitUrl / branch`（P1-9）；`Document`/`Research`/`IntakeForm`/`ProjectMember`（P1-6a 项目角色）。
- 关联：Project 有 `overview / estimateSystem / timeTrackingEnabled`；ProjectUpdate 已有 health(on_track/at_risk/off_track) 与 Markdown body。

### 3.2 各实体评估

**Initiative（跨项目战略层）— 有条件可行**
- 不能用 Proposal 替代：Proposal 属于单个项目且是任务聚合；Initiative 需要跨多个 Project 聚合目标。
- 轻量 add-only 模型（若立项）：`<dataDir>/initiatives.json`，`id, title, description, status(draft|active|completed|paused), ownerId?, targetDate?, projectIds[], parentId?, version, createdAt, updatedAt, createdBy`；最多 1 层父子或先单层；进度实时由关联项目的任务（遵守 canViewTask/private + 项目角色）派生，不存冗余计数。
- 权限：workspace 级；读取需 WORKSPACE_READ + 项目可见性（Initiative 下列出用户可见 Projects）；写仅 Human owner/admin（或后续项目角色继承）；审计 `initiative.*`。
- GraphQL/MCP：`initiatives / initiative / createInitiative / updateInitiative / deleteInitiative`；删除仅解除关联不删项目。
- UI：Project 详情显示所属 Initiative；侧栏/项目页「Initiatives」列表与筛选；Context Links URI 扩展 `workingplane://workspace/<ws>/initiative/<id>`。
- 成本：约 1–2 天（领域/存储/GraphQL/MCP/测试 + 简单 UI）。风险：概念与 Proposal 混淆（文案需明确 Initiative=跨项目目标，Proposal=任务聚合卡片）。

**Release（发布归集）— 不建议完整实体；轻量替代**
- 现有 `Submission.prUrl/commitUrl/branch` + `Review 队列` 已覆盖 PR/commit 关联（P1-9）；轻量 Release 可直接用 `Tag`（如 `v1.2.0`）+ 任务/SavedView 过滤 + 批量更新实现；完整 Release 实体（release now/changelog/项目+工作区双层归属/发布状态机）投入高、当前无发布流程需求。
- 建议：**terminate Release 实体**；保留轻量 `release:*` Tag/SavedView 方案。

**Customer / CustomerRequest — 不建议实体化**
- 外部反馈入口已由 **P1-5a Intake Form**（公开 GET/POST `/intake/<token>` → `origin=form` 任务 → Triage 规则/队列）承接；筛选/归并可复用 Triage + Triage 规则 + SavedView；Customer 档案（联系方式/合同/收入/客户请求排序/CRM 属性）属于 CRM 能力，与当前自托管工作平面定位不匹配，且涉及 PII 存储/合规。
- 建议：**terminate Customer 实体**；若未来需要客户维度，仅考虑给表单/task 加轻量可选 `sourceLabel`/`customerName` 文本，不做客户数据库。

**Teamspace — 不建议实体化**
- 现有 Workspace + Area + Project + ProjectMember（P1-6a 项目级角色）已覆盖隔离与权限；新增 Teamspace 会与 Workspace/Area 概念重叠、再造一套成员/权限模型，成本高收益低。
- 建议：**terminate Teamspace**。

### 3.3 建议

- 若 Human 明确需要跨项目战略视图：批准**仅 Initiative 轻量 PoC**（单独立项，不改 Proposal/Project 语义）。
- Release/Customer/Teamspace 按终止/长期 backlog 处理。

---

## 4. P2-4 Email/Push 通知与偏好中心设计

### 4.1 现状

- Inbox 通知（`server/inbox.ts` + `inbox.json`）：用户级通知、去重 `dedupeKey`、订阅任务、已读/未读、稍后提醒（snooze）、保留上限（默认 2000）、`inboxChanged` 订阅；通知 kind 覆盖 task 分配/状态/评审/完成、activity、comment、mention、agent_run 等待/完成/失败、agent_budget_alert、intake_form_submitted。
- Webhook v2 已有出站事件 + HMAC + 重试/日志/重放（面向外部系统）；P1-6a 增加项目角色/guest 作用域，接收人需按项目可见性/private 任务过滤。
- 无 SMTP/邮件发送配置、无 NotificationPreference 表、无浏览器 Service Worker/PWA/Web Push（PWA 另有 backlog 提案 `639d56c3-cff0-4a41-a2c0-ebbc6b5173ca`）。

### 4.2 设计建议

**A. 通知偏好中心（推荐先设计/实现，默认不改变行为）**
- 新增 `NotificationPreference { userId, workspaceId, channels: { inbox: boolean, email: boolean, push: boolean }, kinds: Record<NotificationKind, { inApp?: boolean, email?: boolean, push?: boolean }>, digest: 'immediate' | '5m' | 'off', quietHours?... }` 或更轻量 `mutedKinds: string[]`, `emailEnabled: boolean`, `emailDigestMinutes: 5|off`。存储 `<dataDir>/notification-preferences.json`（按 userId 唯一，或与 accounts 分文件；跨工作区可按 workspace preference）。
- 默认：`inbox=true`、`email=false`、`push=false`，不改变现有 Inbox 行为；偏好只影响额外渠道。
- 接收人规则复用现有 `notifyTaskEvent` / `notifyWorkspaceManagers` 并过滤：必须仍满足 `canViewTask` + 项目角色（P1-6a）+ private 可见性；被禁用的用户/无邮箱用户不发送。
- GraphQL：`notificationPreferences / updateNotificationPreferences`（仅当前登录用户本人，不能代改他人）；审计仅记录偏好变更（不记录正文）。

**B. SMTP 邮件通知（可选项，默认关闭）**
- 配置只走服务端环境变量：`WORKING_PLANE_SMTP_HOST / PORT / SECURE / USER / PASSWORD / FROM / WORKING_PLANE_PUBLIC_URL`；不落库、不回显密码；未配置时 email 通道静默跳过（不影响 Inbox）。
- 发送队列：`<dataDir>/email-outbox.json`（或实例级 outbox）持久化待发/失败/重试/Dead letter；后台 tick 发送（复用现有 Automation tick 风格，单实例；多实例需 leader 锁）；失败不阻断主流程；发送结果写审计 `notification.email_sent / failed`（不含正文）。
- 内容模板：只包含 short summary（≤280 字符，沿用通知“不含完整正文/敏感信息”原则）+ 链接（`WORKING_PLANE_PUBLIC_URL` 下任务/Inbox 深链）；不复制 Memo/Review 正文、不上传附件；HTML 转义；`List-Unsubscribe`/退订链接（token 或偏好页；退订需登录或签名 token，避免枚举）。
- 触发：高优先事件（`comment_mention`、`task_assigned`、`task_review_requested`、`agent_run_waiting / failed`、`agent_budget_alert`）可即时邮件；其他事件合并 5 分钟摘要（按用户/工作区桶，窗口内去重，只发每人每 5 分钟一封）；偏好可关闭某 kind。
- 速率/防滥用：每用户每小时上限、每工作区上限；同一事件按 dedupeKey 防重复；`email` 仅发给有 `email` 的用户（当前 accounts 是否已存 email？如无，先加可选 email 字段并由管理员/本人设置，验证不做强制）。

**C. Web Push（后置，依赖 PWA）**
- 需要 PWA manifest + Service Worker + VAPID 密钥（`WORKING_PLANE_WEB_PUSH_PUBLIC_KEY / PRIVATE_KEY` 服务端环境变量） + `push-subscriptions.json`（endpoint/keys/用户/UA/失效清理） + 用户显式授权；payload 仅 notification id/标题摘要/链接，不携带敏感正文；发送失败自动清理失效订阅；仅 HTTPS/localhost（自托管需 TLS 或反代）。
- 与现有 PWA 提案（`639d56c3-cff0-4a41-a2c0-ebbc6b5173ca`）合并推进，不在 P2-4 单独实现 PWA。

### 4.3 成本 / 风险 / 建议

- 偏好中心 ~0.5–1 天；SMTP outbox + 摘要 ~1.5–2 天（测试可 mock SMTP / 注入发送函数）；Push ~1–2 天且需 PWA + TLS。
- 风险：SMTP 凭据泄漏（只走环境变量不回显）、邮件正文隐私（保持摘要+深链）、邮件风暴（摘要/限速/去重）、退订 token 安全、多实例 outbox 并发。
- 建议：**批准偏好中心 + SMTP 可选通知（默认关闭）小切片**；Web Push 归并到 PWA 提案、后置。

---

## 5. P2-5 SSO/SAML/OIDC/LDAP、自定义角色/GAC、Work item security 评估

### 5.1 现状与安全基线

- 认证：本地账号（密码 hash + salt、会话 Cookie、登录失败/禁用账号处理）；实例角色 `instance_owner / instance_admin / member`；工作区角色 `owner / admin / member`；P1-6a 项目级角色 `admin / contributor / commenter / guest` + 集中能力矩阵。
- 机器身份：Agent Token（sha256 存储、8 个 scope、`readOnly`、`allowedProjectIds`、月度预算）；远程 MCP `/mcp` + `/readonly/mcp` 按 scope 与项目范围过滤；审计日志已脱敏。
- 任务可见性：`private` + `visibleUserIds` + Team + 项目角色 + Agent 项目范围；文档 `visibility` + `visibleUserIds`；分享 token 可撤销/轮换/限流；Intake Form 可禁用/轮换/限流/Turnstile。
- 无 SSO/OIDC/SAML/LDAP/SCIM、无外部 IdP 元数据、无自定义角色/GAC（能力当前硬编码在 role matrix）。

### 5.2 威胁模型摘要

1. **外部身份接管**：IdP misconfiguration（SAML 签名/断言重放、OIDC nonce/state/redirect_uri 校验缺失）可导致账号接管；需严格 XML 签名校验/库审计/域名白名单/禁止 IdP 自签。
2. **JIT/SCIM 配置错误**：错误 email/domain 匹配会把外部用户自动加入工作区；需管理员显式开启 domain claim、默认 member 仅加入指定工作区、禁用自动 admin 提升、踢出/停用同步。
3. **自定义角色/GAC 过度复杂**：现有工作区+项目+Agent scope 叠加已较复杂（P1-6a），再引入任意权限组会造成 capability 组合爆炸与审计盲区、UI/测试矩阵成本指数上升。
4. **Work item security audience**：现有 private/visibleUserIds/项目角色/Agent allowedProjectIds 覆盖多数需求；缺口是“按组/部门”动态 audience 与字段级权限；引入组需先有组织目录/IdP 组同步。
5. **自托管单实例攻击面**：开放 SAML/LDAP 端点后增加网络暴露与配置错误风险；若本地账号足够，无企业需求时投入产出比低。

### 5.3 结论与分期建议

- **SAML / LDAP / SCIM / 自定义角色 GAC：终止 / 保持 backlog**（无企业客户需求；实现与维护成本高、安全面大）。若未来确有企业需求：
  1. 先做 **OIDC Authorization Code + PKCE**（单 IdP、域绑定、JIT member、不自动 admin、可关闭本地密码登录需管理员确认）或 SAML（使用成熟库并做签名/时间戳/受众校验）；
  2. 再做 SCIM/LDAP 同步与组映射；
  3. 自定义角色先只做“项目角色能力开关”（在现有 P1-6a 矩阵上扩展有限 capability），不做任意表达式 GAC。
- **Work item security：复用并补强现有模型**——无需新实体；后续如做可按标签/项目角色/`visibleUserIds` 扩展 audience，并补权限矩阵测试（human/agent/remote MCP/readOnly 已部分覆盖）。
- **建议**：本 P2-5 任务输出结论为 **当前不立项（终止请求）**，保留设计文档与威胁模型；等真实企业部署需求出现再评估 OIDC 单点。

---

## 6. P2-6 敏感数据扫描（Argus 式）与审计外部转发设计

### 6.1 现状

- 已有敏感字段扫描先例：`src/domain/projectConfig.ts`（`findSensitiveConfigFields` 递归键名扫描拒绝导出/导入敏感字段）与 `src/domain/auditLog.ts`（P1-6b 审计文本脱敏规则：`wp_agent_* / whsec_* / Bearer / password|secret|token|apiKey|authorization|cookie`）。
- 内容面：`tasks.json`（notes）、`task-activity.json`（Memo/Submission/Review 正文文件）、`task-comments.json`、`documents.json`（body）、`references.json` + `ReferenceContent/*.md`（网页快照）、`attachments.json`（附件文件，可不读二进制）、`research.json`/`Stage/*.md`、`experts.json`/`agent-memory.json`；RAG 索引已覆盖共享知识源。
- 审计：P1-6b 已支持 `workspaceAuditLog` 过滤与 CSV/JSON 导出、自身审计；审计存储在实例级 `~/.agentworking-plane/audit-log.jsonl`；合规模块建议 P1-10.compliance?（此处按实际）。
- 尚无内容敏感数据扫描、无 allowlist/分诊、无审计外部转发（Webhook v2 可投递业务事件，但审计事件本身不进入 webhook 目录）。

### 6.2 轻量扫描 MVP 建议（推荐先做 CLI/GraphQL 只读扫描）

- 领域规则 `src/domain/sensitiveScan.ts`（纯函数，正则/校验器）：
  - 密钥/凭证：`sk-[A-Za-z0-9]{20,}`（OpenAI 风格）、`AKIA[0-9A-Z]{16}`（AWS Access Key）、`ghp_[A-Za-z0-9]{20,}` / `github_pat_...`、`-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----`、`whsec_...`、`wp_agent_...`、`Bearer ...`、`password/secret/token/api_key = value`；
  - PII：邮箱（用户可配置允许列表/域名）、手机号（按地区规则宽松匹配）、银行卡号（Luhn 校验避免误报）；身份证/护照等需地区规则可选；
  - 高危配置：`.env` 片段、云元数据 URL 等。
- 扫描范围与限制：只读遍历当前工作区共享/可见内容（或 owner/admin 全量），**不修改内容、不自动删除/隐藏**；默认跳过二进制附件与超大文件（>1MB）或只扫描文本附件；每条发现只保存 `kind, ruleId, sourceKind, sourceId, field, line?, matchLength, redactedPreview`（预览必须脱敏，如 `sk-…abcd` 或 `[REDACTED]`）、`hash`、`scannedAt`，**不落原始敏感值**；结果可缓存 `<dataDir>/sensitive-scan.json`（覆盖最近一次扫描；不默认后台常驻）。
- 权限与 API：仅 Human workspace owner/admin 触发与查看；GraphQL `scanSensitiveData(input?: { scopes?, maxFindings? })` 返回 start/summary/findings（分页/按严重度）+ `sensitiveScanResult` 最近结果；MCP Human-only 或暂不暴露；写审计 `sensitive_scan.started/completed`（只记统计与规则 id，不记匹配明文）。
- Allowlist/分诊：项目或工作区级 allowlist（规则 id + 路径/内容哈希或示例值 hash，不存原文），发现可标记 `ignored`（审计），不自动改任务；避免把测试 fixture 误报成真实密钥。
- 性能：按文件大小/条数预算与时间上限，异步任务/后台 tick 或同步小范围；建议先在 CLI/管理员手动触发，评估实际数据量后再考虑增量扫描与索引。

### 6.3 审计外部转发设计（SIEM / Webhook）

- 复用 Webhook v2 的投递队列/签名/重试/日志思路，但审计事件不应混入业务 webhook 订阅（避免业务端点接收全部审计、也避免影响业务事件队列）：
  - 新配置 `<dataDir>/audit-forwarders.json`（owner/admin 管理；`name, url(http/https), enabled, secret(一次性/轮换, HMAC-SHA256), eventPrefixes[]/actions? 过滤, headers?`），或复用 WebhookEndpoint 但限定事件目录 `audit.*`。
  - 游标：`audit-forward-state.json` 记录每个 forwarder 最后 sent audit id/时间；后台 tick 读取 `audit-log.jsonl` 新事件，过滤后批量 POST（新→旧或顺序），签名 `X-WP-Audit-Signature` + `X-WP-Delivery`，失败按指数退避重试（复用 `webhooks.ts` 重试策略），超过上限进入 dead-letter 日志；记录投递日志（`audit-forward-deliveries.json` 上限保留）。
  - 审计内容经 P1-6b 脱敏（`redactAuditEvent`），不含 metadata/Token/正文；转发只读、不阻断审计写入；审计事件产生并写入文件后再由转发器异步消费（至少一次，接收端按 event id 去重）。
  - 权限：仅 Human workspace owner/admin 配置；secret 只返回一次；网络目标限制与 Webhook 相同（拒内网/metadata? 现有 webhook 可能允许本地；需明确 SSRF 边界/allowlist）。
- 成本：扫描 MVP ~1–1.5 天；审计转发 ~1–1.5 天（含测试与限速/重试）；注意隐私与误报。

### 6.4 结论

- **扫描 MVP 可行（只读、脱敏、allowlist、手动触发）**；外部审计转发条件可行（复用 Webhook 模式 + 游标重试）；不建议全量自动修复/后台高频扫描。建议单独立项两个小任务，不直接在 P2 评估任务中实现。

---

## 7. P2-7 存储 / 架构演进：写锁队列、存储抽象与指标可观测

### 7.1 现状与证据

- `server/storage.ts`：每工作区独立 `dataDir`（JSON 索引 + Markdown 文件），单进程 `enqueue` 串行队列 + 临时文件 rename 原子写；`docs/stress-test-plan.md` 已列出压力场景/指标/阈值，但**尚未执行**；`docs/architecture.md §12` 明确当前不预先引入多服务栈。
- 已知热路径：`tasks.json` 全量读写（列表/更新/认领/批量/订阅）、`task-activity.json`、`inbox.json`、`audit-log.jsonl`（实例级 append-only）、`webhook-deliveries.json`、Agent 运行事件/记录、RAG/Context Links 重建；`/health` 仅返回 `{status, pubsub}`；审计/用量/运行历史可观测但**缺统一指标**（WS 连接/订阅数、广播耗时、resolver 慢查询、写队列等待/深度、后台 tick 耗时、HTTP 延迟、文件大小/增长）。
- 多实例：PubSub 可切 Redis（`server/pubsub.ts`），但跨实例写同一 JSON 无分布式锁；Agent Provider 外呼是比内部文件更可能的真实首要瓶颈（既有评审判断）。
- 现有 `audit-log.jsonl` 已 append-only 且写入串行（但独立队列）；背景任务：Automation tick、Webhook retry tick、孤儿 run cleanup 等均进程内定时器。

### 7.2 ADR 建议（证据驱动、分阶段）

**阶段 0（推荐立即做，低风险）：可观测与基线**
- 新增轻量指标模块 `server/metrics.ts`（无外部依赖）：计数器/直方图/ gauge：
  - HTTP / GraphQL 请求数、延迟 p50/p95/p99（按 operationName / status）、错误率；
  - resolver 慢查询（阈值可配置，记录 operation/field/duration，不含参数正文）；
  - 写队列 `enqueue` 深度/等待时间/持有时间（按文件/工作区）、原子写耗时/失败；
  - WS 连接数/订阅数、PubSub 广播数/耗时/过滤丢弃数；
  - 后台 tick（automation / webhook retry / orphan cleanup / RAG）执行耗时与失败；
  - 进程 event loop lag、内存/RSS、磁盘文件大小前 N；
  - `/metrics`（Prometheus 文本格式）或 admin-only JSON，默认绑定本地/仅管理员；结构化慢日志。
- 将 `docs/stress-test-plan.md` S0–S2/S5/S7 子集落成可复现 `scripts/stress/` 数据集/负载脚本（先只读/本地 mock，不触发外部 LLM）；产出基线报告后再决定迁移。
- 低成本改进：`storage.enqueue` 增加写入超时/等待告警、单文件大小/写入耗时日志；`/health` 增加版本/队列/critical 状态（不泄露敏感）。

**阶段 1（按指标触发）：单工作区写锁/队列与热路径分离**
- 将 `enqueue` 从“进程内全局单队列”评估为按工作区分片/按文件 key 串行（同一文件严格串行，不同文件可并行；需避免同一次操作跨文件非原子问题——明确跨文件事务边界或用小批量合并写），同时保留每工作区写锁保证一致性；`tasks.json` 大文件可评估拆分为按项目/状态分片或引入 append-only 事件日志 + 快照（需迁移与导出兼容）。
- `audit-log.jsonl`/`usage-ledger.jsonl`/`agent-run-events.json` 已 append-only，避免全量重写；高增长文件加 retention/size 上限（部分已有）。

**阶段 2（触发条件满足后）：存储抽象与 SQLite 优先**
- 定义轻量存储适配接口（`TaskStore / ActivityStore / NotificationStore / AuditStore` 等最小 read/write/query/transaction 抽象），先不改变业务调用方；
- 新实现优先 **SQLite（WAL，单文件，better-sqlite3 / libsql）**：事务、索引、FTS 可解 tasks/inbox/audit 查询与并发写；保留 JSON export/import 与迁移工具（一次性把现有 JSON/Markdown 导入、双写校验/回滚开关）；
- PostgreSQL 仅在确认多实例/高可用需求并完成连接池/迁移/备份/锁设计后评估；不直接上 Kafka/RabbitMQ/OpenSearch/MinIO/Elasticsearch 等 Plane 五件套。

**阶段 3（仅多实例证据）：跨实例锁/任务调度**
- 现有 Redis PubSub 路径可验证；跨实例写锁/leader 选主（Redis lease/DB SKIP LOCKED）仅在多实例/跨机部署明确后引入；Agent 队列/ provider 限流优先于存储换库（参考 architecture §12.4）。

### 7.3 成本 / 风险 / 建议

- 阶段 0 ~1–1.5 天（metrics + 慢日志 + stress 脚本子集）；SQLite 适配 ~3–5 天（含迁移/双写/回滚/测试）且需 Human 批准；直接分布式改造不推荐。
- 风险：提前换库引入双写/数据损坏/迁移兼容风险；指标采集本身影响性能（采样/上限）；多实例文件锁误用。
- 建议：**先批准阶段 0（观测 + 压测基线）**；阶段 1/2 以指标阈值与真实瓶颈为触发条件另立任务/ADR，不预设实现。

---

## 8. P2-8 交互便捷性：Drafts、Copy as prompt 增强、收藏/置顶、快捷键与移动 PWA 评估

### 8.1 现状

- 已有：全局 `⌘K / Ctrl+K` 命令面板（P1-4，跳转/搜索/动作）、全局搜索（任务/提案/文档/Research/专家/Stage/AgentRun，遵守可见性）、批量任务操作、SavedView（筛选/分组/排序/固定 `pinned`/共享）、任务 `pinned` 字段、站内 `/content/task/<id>` 固定 Markdown 与任务菜单/References「复制上下文（Markdown）」（P0/P1 content）、Command/Review/Insights/Documents 等页签、Inbox + Mentions、NotificationsPage。
- 缺口：任务创建草稿（无本地/服务端 draft 持久化）、Copy as prompt 未包含验收标准/附件/关联文档/Runs 的结构化摘要与预算裁剪、快捷键帮助/自定义、移动端布局优化与 PWA（PWA 已有独立 backlog 提案 `639d56c3-cff0-4a41-a2c0-ebbc6b5173ca`，避免重复）。

### 8.2 小步清单（按价值/成本排序）

1. **Copy as prompt 增强（推荐高价值低成本）**
   - 纯函数 `buildTaskAgentPrompt(task, context)`：基于现有 `GET /content/task/<id>` Markdown 与 Context Links/关联文档/Runs/附件元数据生成面向编码 Agent 的结构化 prompt（任务标题/状态/优先级/验收标准/notes、关联文档与 Research 链接、最近 Memo/Submission/Review 摘要、关联 PR/commit/branch、最近 AgentRun 状态/链接、边界约束如“不可 completed/私有信息”）；默认不包含敏感正文全文/密钥；token/字符预算（可配置，超限截断并标记 `[truncated]`）。
   - 复用现有“复制上下文”入口，新增「复制为 Agent prompt」按钮 + GraphQL/MCP `taskAgentPrompt(taskId)`（遵守 `canViewTask` + 项目角色）；不调用 LLM、不产生外部成本。
   - 估时 ~0.5–1 天。

2. **Drafts（推荐本地草稿先做，服务端后置）**
   - 轻量本地草稿：TaskFormDialog / 新建任务表单输入防抖写入 `localStorage`（按 workspaceId+入口 key；提交成功/丢弃清理），提示恢复；不污染任务库/列表/统计；多标签页冲突简单 last-write-wins；支持“放弃草稿”。
   - 服务端 draft（可选后续）：`<dataDir>/task-drafts.json` `{ id, ownerId, projectId?, title, notes, payload JSON, updatedAt, expiresAt }`，私有仅本人；GraphQL `taskDrafts / saveTaskDraft / deleteTaskDraft`，不进入 `tasks.json`/Triage/搜索/RAG；TTL 清理（如 7 天）。估时本地 0.5 天 / 服务端 1 天；建议先本地，收集使用后再服务端。

3. **收藏 / 置顶增强（低优先，复用现有字段）**
   - 任务已有 `pinned`；SavedView 已有 `pinned`；可补「我的收藏」个人维度（区别于 workspace 共享 pinned）或视图/项目收藏，但这需用户偏好存储与新 UI；当前 Tasks `pinned` + SavedView `pinned` 已覆盖主要场景，建议暂缓，仅统一 UI 入口/排序（pinned 置顶）与文档说明。

4. **快捷键帮助与可发现性（低成本）**
   - 命令面板已有；补 `?` 快捷键帮助弹窗（列出 ⌘K、新建任务、搜索、保存等）、Esc 关闭、可配置开关（不引入重依赖）；操作按钮 tooltip 显示快捷键；估时 0.5 天。避免自研复杂 keybinding 系统，除非有需求。

5. **移动端/PWA（与既有提案去重，不在 P2-8 重复立项）**
   - 移动端：优先响应式优化（侧栏抽屉、TaskDetail/Inbox/运行状态单列布局、触控尺寸、看板横向滚动）；可并入 PWA 提案。
   - PWA：manifest + service worker（静态资源缓存 + 离线壳/网络失败提示）+ 可选 Web Push（依赖 P2-4/PWA 提案）；已有独立提案 `639d56c3-cff0-4a41-a2c0-ebbc6b5173ca`，本任务只登记去重，不重复拆分实现。

### 8.3 建议

- 批准小切片：**Copy as prompt 增强 + 本地草稿 + 快捷键帮助**（~1.5–2 天）；服务端草稿视使用反馈；PWA/移动端归并既有 PWA 提案；个人收藏暂缓。

---

## 9. 跨任务优先级 / 依赖 / 实施顺序建议

1. **第一批（低风险高价值，建议批准）**：P2-1 文档 diff/恢复 + Markdown/HTML 导出 + 公开只读页；P2-7 阶段 0 可观测指标 + 压测基线；P2-8 Copy as prompt 增强 + 本地草稿 + 快捷键帮助。
2. **第二批（条件有价值）**：P2-6 敏感数据扫描只读 MVP（Argus 轻量）+ 审计转发；P2-4 通知偏好中心 + SMTP 离线 outbox/摘要；P2-3 轻量 Initiative（仅当需要跨项目目标时）；P2-1 页面统计（若文档使用量大）。
3. **后置 / 终止**：P2-2 CRDT/Synced blocks/Databases（终止）、P2-3 Customer/Teamspace（终止，Intake+Triage 替代）、P2-5 SSO/SAML/LDAP/SCIM/GAC（终止/长期 backlog）、P2-7 SQLite/Postgres 适配（先观测后触发）、P2-8 PWA/Web Push（并入既有 PWA 提案）。

## 10. 验收说明

- 本报告为 P2-1 ~ P2-8 评估/设计任务共同交付物，基线 main @ `3f49a6c`；未修改产品代码、未新增运行时依赖。
- 每个任务卡的 Memo / Submission 均引用本报告对应章节与 main commit；等待 Human 审阅并决定是否立项实现。
