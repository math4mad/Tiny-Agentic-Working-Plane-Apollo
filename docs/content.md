# 站内固定内容 `/content` 与 Markdown 上下文拷贝

> 对应任务：`df7565df-70fd-46eb-b48b-2e6f3bc3db78`（由于是 web 引用可以借鉴 markdown 拷贝工具拷贝上下文）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/df7565df-70fd-46eb-b48b-2e6f3bc3db78`

## 1. 解决什么问题

外部 LLM / Agent / 笔记工具需要引用 Working Plane 的内容时，只有 `workingplane://` URI 不够：它们需要一个能直接打开的 **Web 链接**，同时页面内容最好 **固定保存在站内**（而不是只给一个会变化的页面地址）。本项目借鉴浏览器 **Markdown Clipper / Copy as Markdown** 工具的思路：

1. **固定站内内容**：`GET /content` 与 `GET /content/<kind>/<id>` 直接返回稳定的 Markdown 快照（任务卡、提案、Research、文档、阶段总结、参考资料网页上下文）；
2. **动态链接**：返回内容与 GraphQL `contentUrl` 中的链接 **按当前请求的服务器地址动态拼接**——本地 `http://127.0.0.1:4000/content`、`http://127.0.0.1:8000/content`、Tailscale `https://<host>:8443/content` 均可，不写死端口或域名；
3. **网页引用 → 上下文**：References 参考资料支持「抓取上下文」：抓取外部网页 → HTML 转 Markdown → 作为固定站内内容保存到 `<dataDir>/ReferenceContent/<id>.md`，之后通过 `<当前地址>/content/reference/<id>` 稳定读取；
4. **复制上下文（Markdown）**：任务卡右键菜单 / 任务详情复制菜单、References 条目按钮可一键复制完整 Markdown 上下文（含动态站内链接、备注、协作记录 / 网页正文），可直接粘贴给外部 Agent。

## 2. HTTP 路由

| 路由 | 说明 |
| --- | --- |
| `GET /content` | 当前工作区可见内容索引（Markdown）；所有链接按当前请求 origin 动态拼接 |
| `GET /content/<kind>` | 仅某一类内容索引：`task / proposal / research / document / stage / reference` |
| `GET /content/<kind>/<id>` | 单个实体固定 Markdown 内容；`Content-Type: text/markdown; charset=utf-8`、`X-Working-Plane-URI: workingplane://...`；支持 `HEAD` |
| `Content-Disposition` | `inline; filename="<title>.md"`，方便浏览器 / Markdown 工具识别 |

**动态 origin 规则**（`src/domain/content.ts` `originFromHeaders`）：

- 优先 `X-Forwarded-Proto` + `X-Forwarded-Host`（反向代理 / Tailscale Serve）；
- 否则使用 `Host` 头 + 连接协议（TLS 时为 https；否则 http）；
- 主机名做字符白名单校验（防头注入写入 Markdown 链接）；缺省回退 `http://127.0.0.1:${PORT ?? 4000}`。

正文中已有的 `workingplane://workspace/<ws>/<kind>/<id>` 链接会按当前 origin 改写为 `<origin>/content/<kind>/<id>`（`rewriteWorkingPlaneLinks`），保证复制出去的 Markdown 里引用也是可访问的 Web 链接。

### 2.1 鉴权与可见性

- Human 请求：需要有效 Cookie 会话且为当前工作区成员（与附件下载一致）；
- Agent Token：`task` 内容需 `TASKS_READ`；`proposal / research / document / stage / reference` 需 `WORKSPACE_READ`；索引需其一；
- 任务遵循 `canViewTask`（private 任务仅参与者可见）；文档遵循 `canViewDocument` + 项目范围；Agent Token 的 `allowedProjectIds` 会过滤任务 / 文档 / 提案 / 参考资料 / Research 附件；
- 工作区由现有 `resolveRequestWorkspace` 解析（Cookie `wp_workspace` / `x-working-plane-workspace` / Agent Token 绑定 / 默认工作区）；
- 响应头 `Cache-Control: private, no-cache`，不把站内内容写入公共缓存。

## 3. References 网页上下文抓取（Markdown clip）

### 3.1 数据与存储

- 参考资料元数据仍在 `<dataDir>/references.json`，新增可空字段 `snapshot: ReferenceSnapshot | null`：
  - `status`: `ready | failed`
  - `title`: 网页标题（`<title>` / `og:title`，缺失回退资料 `content`）
  - `finalUrl`: 跟随重定向后的最终地址
  - `fetchedAt`、`bytes`、`hash`（快照 SHA-256）、`error`
- 固定站内正文：`<dataDir>/ReferenceContent/<id>.md`（纯 Markdown 正文）；
- 更新资料 URL 时自动清除旧快照与文件；删除资料时一并清理。

### 3.2 抓取流程（`server/referenceClip.ts`）

1. `POST/GraphQL clipReference(id)`（MCP `ClipReference`）或 References 页签「抓取上下文」按钮触发；
2. 服务端 `fetch` 目标 URL（仅 `http://` / `https://`；拒绝 URL 内含账号密码；拒绝 `169.254.169.254` / `metadata.google.internal` 等云元数据地址；允许本机/内网自托管文档地址）；
3. 最多跟随 5 次重定向；超时默认 15s（`WORKING_PLANE_CLIP_TIMEOUT_MS`，1000–120000ms）；响应体上限 2MB；
4. 仅接受 HTML / XHTML / text/* / Markdown（PDF 等二进制返回失败状态并记录原因）；
5. HTML → Markdown 轻量转换（`src/domain/markdownClip.ts`，纯函数、无第三方依赖）：优先 `<article>` / `<main>` 否则 `<body>`；去除 `script/style/nav/footer/aside/form` 等；支持标题、段落、链接（相对 URL 按页面 URL 解析为绝对地址）、图片、粗体 / 斜体 / 删除线、行内代码、代码块、列表、引用、分隔线；解码 HTML 实体；
6. 结果截断到 200,000 字符后保存快照；正文不足 10 字符视为失败（"未能从网页提取到可读正文"）；
7. 失败不抛网络错误：保存 `snapshot.status=failed` 与 `error`，界面显示失败原因并可再次点击重试。

### 3.3 GraphQL / MCP

```graphql
type ReferenceSnapshot {
  status: String!
  title: String
  finalUrl: String
  fetchedAt: String!
  bytes: Int!
  hash: String!
  error: String
  """按当前请求 origin 动态拼接：<origin>/content/reference/<id>"""
  contentUrl: String!
}
type ReferenceEntry {
  # ...原有字段...
  snapshot: ReferenceSnapshot
}
type Mutation {
  clipReference(id: ID!): ReferenceEntry!
}
```

- `clipReference` 需要 `WORKSPACE_WRITE`；项目受限 Agent Token 仅可操作其 `allowedProjectIds` 内的参考资料；写入审计 `reference.clipped`（记录 status / bytes，不记录正文）；
- MCP 操作：新增 `ClipReference.graphql`；`ListReferences / CreateReference / UpdateReference` 返回 `snapshot { ... }`；`server/remoteMcpOperations.generated.ts` 与 `mcp/schema.graphql` 已同步重新生成；`ClipReference` 属于 `WORKSPACE_WRITE` 工具。

## 4. 前端入口

| 位置 | 行为 |
| --- | --- |
| 任务右键菜单 / 任务详情「复制链接」下拉菜单 | 新增「复制上下文（Markdown）」：读取 `/content/task/<id>` 并复制完整 Markdown（任务备注、Memo、Review、Submission、Acceptance + 动态站内链接）；失败时回退本地任务标题 / 链接 / notes |
| References 页签条目操作 | 新增「抓取网页上下文 / 重新抓取网页上下文」按钮（`RefreshCw`，失败显示错误）；新增「复制上下文（Markdown）」按钮（读取 `/content/reference/<id>`）；新增「打开站内固定内容（Markdown）」链接；条目下方显示快照状态 / 大小 / 时间或失败原因 |
| References 原「复制 Markdown 链接」 | 保持复制 `[content](原始 url)`；站内固定上下文使用新按钮 |
| Vite 开发代理 | `vite.config.ts` 新增 `/content` → `http://127.0.0.1:4000`，开发模式（5173）同源可用 |

客户端工具：`src/lib/contentLink.ts`（`contentUrlFor`、`fetchContentMarkdown`、`copyContentContext`）；GraphQL 片段 `src/apollo/projectViewsGraphql.ts` 已包含 `snapshot` 字段。

## 5. 验证

- 领域测试：`tests/domain/markdownClip.test.ts`（实体解码、标题提取、HTML → Markdown 转换、链接解析、动态 origin、`workingplane://` 改写、截断）；
- 服务测试：`tests/server/content.test.ts`（动态 origin 渲染、任务内容 / 活动、索引、private 过滤、Agent 项目范围、HTML 抓取 / 重定向 / text/markdown / 失败状态、URL 变更清理、删除清理、`requestOrigin` 动态地址）；
- 全量：`pnpm check`（typecheck / lint / vitest / runtime check）+ `pnpm build`；
- 手动验证：重启服务后访问 `http://127.0.0.1:4000/content`（登录 Cookie 或 Agent Token）；在 References 添加可访问网页并点击「抓取上下文」→ 打开站内链接 → 复制上下文；也可将服务改到其他端口（如 8000）确认链接随地址变化。

## 6. 边界与后续

- 轻量 HTML 转换不执行 JS，SPA / 登录墙页面可能只能抓到壳内容或失败；后续可参考浏览器 Markdown Clipper 方式支持从浏览器当前页面 DOM 直接提交快照；
- 自托管场景允许抓取本机 / 内网地址，生产多租户部署如需严格 SSRF 防护，建议增加私网地址黑名单配置；
- `/content` 链接中的工作区由当前请求 Cookie / header / Agent Token 决定，多工作区分享链接需确保访问者已切换到对应工作区（或使用 Agent Token）；
- 抓取快照目前未进入 RAG 索引 / 反链索引；可作为后续增强（将 `reference` 来源纳入 `collectSharedRagSources`）。
