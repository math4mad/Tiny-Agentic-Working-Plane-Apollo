# 只读分享链接（Project / SavedView，Plane P0-3a）

> 来源：Plane 功能调研报告第 5 节 P0-3（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`）。
> 实现任务：Plane P0-3a。
> 目标：提供最小对外只读发布能力——工作区 owner/admin 可为项目（Project）或保存视图（SavedView）生成高熵 token 分享链接；外部访问 `GET /share/<token>` 获取脱敏只读 HTML / JSON / CSV / Markdown，不经过 GraphQL 鉴权，不暴露私有任务与协作正文。

## 1. 模型与存储

`<workspace dataDir>/share-links.json`：

```json
{
  "links": [
    {
      "id": "uuid",
      "workspaceId": "ws-id",
      "resourceKind": "project | saved_view",
      "resourceId": "project-id 或 saved-view-id",
      "token": "24 字节随机 base64url（32 字符）",
      "expiresAt": "ISO | null",
      "revokedAt": "ISO | null",
      "createdAt": "ISO",
      "createdBy": "userId",
      "lastViewedAt": "ISO | null",
      "viewCount": 0
    }
  ]
}
```

- token：`randomBytes(24).toString('base64url')`（192 bit 熵），合法形态 `/^[A-Za-z0-9_-]{20,96}$/`；
- `expiresAt`：可选；`null` 表示永不过期；非法日期在创建时拒绝；
- 有效性：`revokedAt === null` 且（`expiresAt === null` 或 `expiresAt > now`）；GraphQL `ShareLink.active` 为派生字段；
- 资源校验：`project` 必须存在于工作区项目列表；`saved_view` 必须存在（`savedViews.json`）；
- 所有写入走 `storage.enqueue + writeTextAtomic`，按工作区隔离。

## 2. GraphQL API

### 类型与输入

```graphql
enum ShareLinkResourceKind { project saved_view }

type ShareLink {
  id: ID!
  workspaceId: ID!
  resourceKind: ShareLinkResourceKind!
  resourceId: ID!
  token: String!
  expiresAt: String
  revokedAt: String
  createdAt: String!
  createdBy: ID!
  lastViewedAt: String
  viewCount: Int!
  active: Boolean!
}

input CreateShareLinkInput {
  resourceKind: ShareLinkResourceKind!
  resourceId: ID!
  expiresAt: String
}
```

### 查询 / 变更

- `shareLinks(resourceKind: ShareLinkResourceKind, resourceId: ID): [ShareLink!]!`
  - 返回当前工作区分享链接（新 → 旧），可按资源类型 / 资源 id 过滤；
  - **仅 Human 工作区 owner/admin**（`requireWorkspaceManager`）；成员与 Agent Token 返回 `FORBIDDEN`；
  - 管理端可见 `token`（用于拼接 `/share/<token>` 链接）；token 不出现在审计 detail 中。
- `createShareLink(input: { resourceKind, resourceId, expiresAt? }): ShareLink!`
  - 校验资源存在与过期时间；生成新 token；
  - 审计 `share_link.created`（detail 记录 resourceKind / resourceId / expiresAt，不含 token）。
- `revokeShareLink(id: ID!): ShareLink!`
  - 设置 `revokedAt`（幂等：已撤销返回原记录）；撤销后公开端点立即 404；不可再轮换 token；
  - 审计 `share_link.revoked`。
- `rotateShareLinkToken(id: ID!): ShareLink!`
  - 生成新 token，旧 token 立即失效；已撤销链接返回 `BAD_USER_INPUT`（`分享链接已撤销，无法轮换 token`）；
  - 保留 expiresAt / viewCount / 创建信息；审计 `share_link.rotated`。

### MCP 工具

新增 `ListShareLinks`（归类 `WORKSPACE_READ`）、`CreateShareLink` / `RevokeShareLink` / `RotateShareLinkToken`（归类 `WORKSPACE_WRITE`）；实际 resolver 仍要求 Human 工作区 owner/admin（Agent Token 返回 `FORBIDDEN`）。

## 3. 公开只读端点

路由：`server/index.ts` 在静态资源之前匹配 `GET /share/<token>`，交给 `server/share.ts` 的 `handleShareRequest`；**不读取 Cookie、不读取 Agent Token、不调用 GraphQL 鉴权**。token 是唯一访问凭据。

### 3.1 格式与布局

| 请求 | 返回 |
| --- | --- |
| `GET /share/<token>` | 只读 HTML（默认 `text/html; charset=utf-8`）；项目默认 `board`，保存视图默认使用其 `layout` |
| `?layout=board` / `?layout=list` | 覆盖展示布局：Board（按 4 个状态列展示卡片）或 List（表格） |
| `?format=json` | 脱敏 JSON 数据（`PublicShareData`） |
| `?format=csv` | CSV 附件（`Content-Disposition: attachment`），UTF-8 BOM 无；防 CSV 公式注入（`= + - @` 开头加 `'`） |
| `?format=markdown` / `?format=md` | Markdown 附件 |
| `HEAD /share/<token>` | 返回与 GET 相同响应头与 Content-Length，无响应体；**不累加 viewCount、不写 viewed 审计** |
| 其他方法 | `405` + `Allow: GET, HEAD` |
| 不支持的 `format` | `400` `{ "error": "unsupported_format" }` |

HTML 页面：

- 纯静态 HTML + 内联 CSS（无 JavaScript、无外部资源），支持窄屏；
- 展示资源名称、只读标识、任务数、生成时间、可选有效期、布局切换与导出链接（相对查询链接，不回显 token）；
- Board：`待办 / 进行中 / 待评审 / 已完成` 四列卡片（标题 / 优先级 / 截止日 / 负责人显示名 / 里程碑标题 / 标签）；
- List：表格展示允许字段；
- 所有动态文本经 HTML 转义，防止 XSS。

### 3.2 脱敏字段（允许 / 禁止）

允许输出（`PublicShareTask`）：

```json
{
  "title": "任务标题",
  "status": "open | in_progress | review | completed",
  "priority": "high | medium | low",
  "dueDate": "YYYY-MM-DD | null",
  "tags": ["bug"],
  "milestone": "里程碑标题 | null",
  "assignee": "负责人显示名 | null"
}
```

JSON 顶层：`resourceKind / resourceName / layout / groupBy / generatedAt / expiresAt / taskCount / tasks`。

**永不输出**：

- `private` 任务（即使保存视图筛选条件命中，也在过滤前先排除 `task.visibility !== 'workspace'`）；
- 任务备注（notes）、描述正文、Memo / Submission / Review / TaskAcceptance / TaskComment 正文；
- 附件（文件名 / 内容 / 下载地址）、References、外部链接、上下文链接；
- Agent / Expert / 运行记录 / Token / Secret；
- 内部 id（taskId / milestoneId / workspaceId / projectId / userId 等，里程碑与负责人只输出显示名 / 标题）；
- 成员用户名 / 邮箱（负责人仅显示 `name`，无 name 时回退显示 `username` 作为显示名；不输出账号用户名列表）；
- 分享 token 本身（HTML / JSON / CSV / Markdown 正文与响应头均不回显 token）。

### 3.3 数据范围

- **Project 分享**：该项目中 `visibility === 'workspace'` 的任务，按状态排序；默认 Board 布局，可 `?layout=list`。
- **SavedView 分享**：
  - 先取工作区 `visibility === 'workspace'` 任务（永远排除 private）；
  - 若视图 `scope === 'project'` 则再限定到其 `projectId`；
  - 应用视图保存的 `filters`（复用 `filterTasks`，`today` 取服务器当天）与排序 `sortBy / sortDirection`；
  - 默认布局与分组来自视图 `layout / groupBy`，可用 `?layout=` 覆盖展示布局；
  - 不输出视图的 filters / ownerId / 内部 id。
- 里程碑标题：仅按任务涉及项目读取 `listMilestones(projectId)` 映射标题；不输出里程碑 id / 日期 / 描述。
- 负责人显示名：按 `listUsers()` 映射 `assigneeId -> name || username`；仅返回该显示名。

### 3.4 失效、防枚举与限流

- **统一 404**：token 形态非法、不存在、已撤销、已过期、资源被删除均返回相同 `404` + `{ "error": "not_found" }`，不区分原因、不回显 token；
- **限流**：进程内按客户端 IP（优先 `x-forwarded-for` 第一段，否则 socket remoteAddress）固定窗口计数；默认每 60 秒最多 60 次；超限返回 `429` + `{ "error": "rate_limited" }` + `Retry-After`；
  - `WORKING_PLANE_SHARE_RATE_LIMIT_MAX`（默认 60）
  - `WORKING_PLANE_SHARE_RATE_LIMIT_WINDOW_MS`（默认 60000）
  - 限流先于 token 查询执行，未知 token 枚举同样受限；多实例部署建议在网关 / Redis 统一限流；
- **响应头**（所有公开响应）：
  - `Cache-Control: no-store, max-age=0`
  - `Pragma: no-cache`
  - `X-Robots-Tag: noindex, nofollow`
  - `Referrer-Policy: no-referrer`
  - `X-Content-Type-Options: nosniff`
  - HTML 额外：`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` 与 `X-Frame-Options: DENY`
- **访问计数与审计**：成功 GET 时（HTML / JSON / CSV / Markdown）累加 `viewCount`、更新 `lastViewedAt`，并写审计 `share_link.viewed`（`actor = public-share（system）`，detail 仅 `format=...; layout=...`，不含 token / IP / 正文）；HEAD、404、429 不计数；审计 / 计数失败只告警不影响响应；
- **已归档工作区**：公开端点跳过已归档工作区（其分享链接返回 404）。

## 4. 管理审计汇总

| action | 触发 | detail（不含 token / 正文） |
| --- | --- | --- |
| `share_link.created` | `createShareLink` | `resourceKind=...; resourceId=...; expiresAt=...` |
| `share_link.rotated` | `rotateShareLinkToken` | `resourceKind=...; resourceId=...` |
| `share_link.revoked` | `revokeShareLink` | `resourceKind=...; resourceId=...` |
| `share_link.viewed` | 公开 GET 成功 | `format=...; layout=...` |

## 5. 安全边界与已知限制

- token 是唯一公开访问凭据：链接泄露即等同于只读内容泄露，请通过 `expiresAt` 与 `revokeShareLink` 控制生命周期；
- 公开数据为**工作区可见任务**的展示字段；`private` 任务永不进入公开输出；保存视图也不能扩大可见性；
- 当前没有管理前端 UI（通过 GraphQL / MCP 管理）；后续可在项目设置 / 保存视图菜单中增加「创建只读分享」入口；
- 公开端点限流为单进程内存实现，多实例需网关 / 共享限流；
- 公开 HTML 不做实时刷新，每次访问读取最新数据（每次都会重新计算脱敏视图）；
- 分享不包含任何写入 / 评论 / 投票能力（纯只读）；
- 不记录访问者 IP / UA（仅用于限流 key，不落审计）。

## 6. 验证

- `tests/server/shareLinks.test.ts` 覆盖：
  - GraphQL 创建 / 列表 / 过滤 / 轮换 / 撤销、owner/admin 权限（成员与 Agent Token 拒绝）、非法输入、审计不含 token；
  - 公开端点 HTML（Board / List）、JSON、CSV（含防公式注入）、Markdown、HEAD、方法 / 格式错误；
  - 脱敏断言：private 任务、notes、Memo、评论、用户名、workspaceId、内部 task id、token 均不出现；允许字段集合严格匹配；
  - SavedView 过滤 + 始终排除 private 任务；
  - 过期 404、撤销 404、轮换后旧 token 404 / 新 token 200；
  - 限流 429 + `Retry-After` 与不同客户端 IP 隔离；
  - viewCount / lastViewedAt 累加与 `share_link.viewed` 审计。
- `pnpm check` 与 `pnpm build` 全通过。
