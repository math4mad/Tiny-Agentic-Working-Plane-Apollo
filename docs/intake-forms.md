# 外部 Intake Form：token / 公开提交端点与 Triage 联动（Plane P1-5a）

> 来源：Plane 功能调研报告 P1-5（外部 Intake 表单 + 轻量 Time Tracking，其中表单部分为 P1-5a）。
> 目标：为非成员提供一个可分享的外部表单入口，提交后自动创建 `origin=form` 任务，并按项目 `triageEnabled` 与 Triage 规则进入待分诊队列；管理端仅工作区 owner/admin 可见，公开端点不泄露内部字段与 id。

## 1. 领域模型

领域纯函数位于 `src/domain/intakeForm.ts`；持久化位于 `<dataDir>/intake-forms.json`（`{ forms: IntakeForm[] }`）。

`IntakeForm` 字段：

- `id / workspaceId / projectId / token`（token 为 24 字节随机 base64url，32 字符）
- `title`（1–120 字符，单行归一化）、`description`（≤2000 字符）
- `fields: IntakeFormField[]`（最多 30 个，`key` 唯一且不区分大小写唯一；保留字 `title / notes / website / fields` 禁止使用）：
  - `key`（`^[a-zA-Z][a-zA-Z0-9_-]{0,39}$`）、`label`（≤80）、`type`、`required`、`placeholder`（≤120 / null）、`options[]`（select 必填，1–50 项、每项 ≤100）、`maxLength`
  - `type`: `text`（默认 200） / `textarea`（2000） / `email`（254） / `select`（100） / `checkbox`（0） / `number`（40）；非 checkbox 可自定义 `maxLength`（1–5000）
- `enabled`（禁用时公开端点统一 404）、`turnstileRequired`（可选 Cloudflare Turnstile）
- `createdAt / createdBy / updatedAt / version / submitCount / lastSubmittedAt`（提交计数，不改变配置 version）

## 2. GraphQL / MCP 管理端

- Query：
  - `intakeForms(projectId: ID): [IntakeForm!]!`
  - `intakeForm(id: ID!): IntakeForm`
- Mutation：
  - `createIntakeForm(input: CreateIntakeFormInput!)`
  - `updateIntakeForm(input: UpdateIntakeFormInput!)`（支持 `expectedVersion` 乐观锁；可改项目 / 标题 / 说明 / 字段 / enabled / turnstileRequired）
  - `deleteIntakeForm(id: ID!): Boolean!`
  - `rotateIntakeFormToken(id: ID!): IntakeForm!`（旧 token 立即失效，version+1）
- 权限：所有管理操作仅 **Human 工作区 owner/admin**；成员与 Agent Token 返回 `FORBIDDEN`。
- 审计：`intake_form.created / updated / token_rotated / deleted / submitted`；管理审计不记录 token 明文。
- MCP：`ListIntakeForms / GetIntakeForm`（`WORKSPACE_READ`）与 `CreateIntakeForm / UpdateIntakeForm / DeleteIntakeForm / RotateIntakeFormToken`（`WORKSPACE_WRITE`）；远程 MCP 将其列为 Human-only 工具（Agent Token 不暴露）。`mcp/schema.graphql` 与 `server/remoteMcpOperations.generated.ts` 已同步生成。

## 3. 公开端点（不经过 GraphQL 鉴权）

路由位于 `server/index.ts` → `server/intake.ts`，路径 `/intake/<token>`（POST 也支持 `/intake/<token>/submit`）。

### GET `/intake/<token>`

- 默认返回 HTML 表单（`Cache-Control: no-store`、`X-Robots-Tag: noindex, nofollow`、`Referrer-Policy: no-referrer`、严格 CSP）；
- `?format=json` 或 `Accept: application/json` 返回 JSON 元数据：
  ```json
  {
    "title": "Bug Intake",
    "description": "Report a bug",
    "fields": [{ "key": "email", "label": "邮箱", "type": "email", "required": true, "placeholder": "you@example.com", "options": [], "maxLength": 254 }],
    "turnstileRequired": false,
    "turnstile": { "required": false, "siteKey": null }
  }
  ```
- **隐私**：公开数据不包含 `id / workspaceId / projectId / token / createdBy / createdAt / submitCount` 等内部字段；不返回内部任务 id；
- 无效 / 禁用 / 轮换后 / 删除后的 token 统一返回 404（不泄露 token 状态）；
- Turnstile 开启时 HTML 引入 Cloudflare Turnstile 脚本与组件（`WORKING_PLANE_TURNSTILE_SITE_KEY`）；CSP 放行 `challenges.cloudflare.com`。

### POST `/intake/<token>`

支持两种请求体：

1. `Content-Type: application/json`：
   ```json
   {
     "title": "Login bug",
     "notes": "Steps attached",
     "fields": { "email": "reporter@example.com", "severity": "high", "consent": true },
     "turnstileToken": "optional-token"
   }
   ```
2. `Content-Type: application/x-www-form-urlencoded`（HTML 表单）：`title / notes / field_<key> / website（蜜罐） / cf-turnstile-response`；提交成功返回 HTML 成功页，JSON 提交返回 JSON。

校验（纯函数 `validateIntakeSubmission`）：

- 顶层 `title` 必填（1–140，与任务标题上限一致）；`notes` 可选（≤4000）；
- `fields` 只允许表单已定义的 key，未知字段返回 `validation_failed`；按字段定义校验必填 / 类型 / 长度 / 下拉选项 / 邮箱格式 / 数字；
- 复选框接受 boolean / `true|false|1|0|on|off|yes|no`；
- 蜜罐 `website` 非空返回 400 `spam_detected`；
- 组合后的任务备注包含表单标题、提交人备注与字段列表，总长度 ≤10000（超出返回 `notes_too_long`）；备注不包含 `projectId / workspaceId` 等内部字段。

提交成功行为（在目标工作区上下文中执行）：

1. 通过 `createTask(..., { origin: 'form' })` 创建任务：`origin=form`、`reporterId=null`、`visibility=workspace`、`projectId=目标项目`；
2. 自动应用 Triage 规则（关键词可匹配标题与组合备注，如命中 `keywords` / `origins: ['form']` 规则，会应用负责人 / 优先级 / 标签 / 专家等动作并写审计 `triage.rules_applied`）；
3. 若目标项目 `triageEnabled=true`，任务进入 `triageState=pending`（待分诊队列）；否则 `triageState=none` 直接创建；
4. 累加表单 `submitCount` 与 `lastSubmittedAt`；写审计 `intake_form.submitted`（detail 记录 taskId / projectId / triageState / matchedRules，不记录 token 与字段正文）；
5. Inbox：新增通知 kind `intake_form_submitted`，通知工作区 owner/admin；若规则指派了 Human 负责人，同时通知负责人（同一任务按 `dedupeKey` 幂等）；
6. 公开响应只返回 `{ "ok": true, "message": "提交成功" }`（或 HTML 成功页），不返回任务 id / 项目 id 等内部信息。

### 防滥用与限制

- **限流**：按 `token + 客户端 IP`（`X-Forwarded-For` 首段或 socket 地址）固定窗口限流，默认 30 次 / 60s；环境变量 `WORKING_PLANE_INTAKE_RATE_LIMIT_MAX` / `WORKING_PLANE_INTAKE_RATE_LIMIT_WINDOW_MS`；超限返回 429 + `Retry-After`。进程内限流，多实例部署建议使用共享存储或网关限流。
- **请求体大小**：默认 64KB（`WORKING_PLANE_INTAKE_MAX_BODY_BYTES`），超限返回 413 `payload_too_large`。
- **蜜罐字段**：HTML 表单包含隐藏 `website` 字段，填写则拒绝。
- **可选 Turnstile**：表单设置 `turnstileRequired: true` 时需要 `WORKING_PLANE_TURNSTILE_SECRET_KEY` 配置，提交时带 `turnstileToken` / `cf-turnstile-response` 服务端调用 Cloudflare `siteverify`；未配置返回 503 `turnstile_unavailable`，校验失败返回 400 `turnstile_failed`。公开元数据通过 `WORKING_PLANE_TURNSTILE_SITE_KEY` 下发 site key。

## 4. 错误码

| HTTP | error | 说明 |
| --- | --- | --- |
| 400 | `invalid_submission` | 请求体不是合法 JSON / 对象 |
| 400 | `validation_failed` | 字段校验失败（公开响应仅返回首条 `message`；领域纯函数返回 `fieldErrors` 供内部使用） |
| 400 | `spam_detected` | 蜜罐字段非空 |
| 400 | `turnstile_failed` | Turnstile 校验失败 |
| 404 | `not_found` | token 无效 / 表单禁用 / 已轮换 / 已删除，响应一致 |
| 405 | `method_not_allowed` | 非 GET/HEAD/POST |
| 413 | `payload_too_large` | 请求体超过大小限制 |
| 429 | `rate_limited` | 触发限流（含 `Retry-After`） |
| 503 | `turnstile_unavailable` | 表单要求 Turnstile 但服务端未配置 secret |

## 5. 权限与安全边界

- 公开端点不读取 Cookie / Agent Token，仅凭高熵 token 查找目标工作区中的 enabled 表单（跨工作区查找只使用服务端工作区注册表）；
- 公开 GET / POST 不暴露内部 id（workspace / project / form id / task id）与内部统计；错误响应不区分“表单禁用”与“token 不存在”；
- 公开提交创建任务不绕过任务校验（标题 / 项目 / 可见性）；任务可见性固定为 workspace（外部提交者不可见 private 任务）；
- 管理端 token 仅 owner/admin 可见；轮换 / 删除立即让旧 token 失效；表单禁用立即返回 404；
- 所有审计 / Inbox 摘要只保存必要元数据，不复制长字段正文或 token。

## 6. 测试与验证

- 领域测试 `tests/domain/intakeForm.test.ts`：字段定义归一化 / 保留字 / 重复 key / select 选项校验、表单标题与 token、公开数据脱敏、提交校验（必填 / 邮箱 / 数字 / 选项 / 长度 / 未知字段 / 蜜罐）与任务备注组合、存储归一化。
- 服务端测试 `tests/server/intakeForms.test.ts`：
  - GraphQL 管理：成员 / Agent 拒绝；创建 / 列表 / 更新（乐观锁）/ 轮换 token / 删除；校验错误；审计写入且不含 token 明文；
  - 公开 GET JSON / HTML：内部字段不泄露、CSP / no-store / noindex 响应头；
  - 公开 POST JSON 与 urlencoded：创建 `origin=form` 任务、`triageEnabled` 时 `pending`、Triage 规则命中（负责人 / 标签 / 优先级 / 审计 `triage.rules_applied`）、备注包含字段答案且不含内部 id、`submitCount` 累加、Inbox 通知 owner 与规则指派负责人、公开响应不返回内部 id；
  - `triageEnabled=false` 时直接创建 `triageState=none`；禁用 / 轮换 / 删除后 404 且错误文本一致；
  - 限流 429 + `Retry-After`、请求体 413、Turnstile 未配置 503 / 校验失败 400 / 成功 200（mock fetch）、HTML Turnstile 渲染；
  - 直接调用服务校验项目存在与成员不可见。
- `pnpm check` 与 `pnpm build` 全通过。

## 7. 已知边界

- 公开提交不保存独立 Submission 列表 / 原始字段快照；所有字段写入任务备注，任务通过 Triage 队列管理与接受 / 拒绝 / 重复 / 稍后（复用既有 Triage 动作）；
- 不提供前端管理 UI（通过 GraphQL / MCP / API 管理；公开表单自带 HTML 页面）；
- 限流与 Turnstile 为进程内 / 单服务实现；多实例部署时建议把限流移到网关或共享存储；
- 不发送邮件通知（Email intake 属于 P2）；Inbox 仅通知工作区 owner/admin 与规则指派的 Human 负责人；
- 表单字段不包含文件上传 / 富文本；字段 key 与 `title / notes` 为固定顶层字段分离，提交者不能覆盖任务内部字段。
