# Documents 增强：版本 diff / 导出与公开只读分享（Plane P2-1a / P2-1b）

> 来源：Plane P2 评估报告 `research-plane-p2-evaluation.md` §1（P2-1）。
> 范围：在现有 Documents（模板 / 嵌套 / 版本历史 / 评论 / 登录态分享 token / Context Links）之上增加版本 diff 与恢复、Markdown/HTML 导出、公开只读分享页；PDF 不做服务端重依赖（使用浏览器打印），页面统计与 #1 后续可选。

## 1. 版本 diff / 恢复（P2-1a）

- 领域纯函数 `src/domain/documentDiff.ts`：
  - `diffDocumentBodies(fromBody, toBody)`：行级 LCS diff（`equal | added | removed`，含 oldLine/newLine、additions/deletions/unchanged）；超过 3000 行或 500KB 拒绝（大文档降级前缀/后缀整段替换，避免 O(n*m) 内存爆炸）；
  - `formatUnifiedDiff`（可选纯文本 unified diff 输出）；
  - `renderDocumentExportMarkdown` / `renderDocumentExportHtml`：Markdown 导出含标题/标签/版本元信息；HTML 使用白名单简单 Markdown 渲染（标题/列表/引用/代码块/粗体/链接），**所有原始 HTML/脚本先转义**，单文件可离线打开，不依赖 headless Chromium。
- 服务 `server/documents.ts`：
  - `getDocumentVersion(documentId, version)`；
  - `diffDocumentVersions(documentId, fromVersion, toVersion)`；
  - `restoreDocumentVersion(documentId, version, actorId, expectedVersion?)`：以历史快照创建**新版本**（不删除历史，遵循 20 版本保留裁剪与乐观锁）。
- GraphQL：
  - Query `documentDiff(documentId, fromVersion, toVersion): DocumentDiff!`
  - Query `documentExport(documentId, format: markdown|html): DocumentExport!`（返回 filename / contentType / content；写审计 `document.exported`，含 projectId）；
  - Mutation `restoreDocumentVersion(documentId, version, expectedVersion?): Document!`（`WORKSPACE_WRITE` + 项目 `write_project_content`；审计 `document.version_restored`，`restoredFrom=vN; newVersion=vM`；刷新 Context Links 并触发 `document.updated` webhook）。
- 权限：读取 diff / 导出需 `WORKSPACE_READ` + `canViewDocument` + 项目 `view_project`（工作区级文档对 guest 作用域隐藏）；恢复需写权限 + 项目内容写能力；private 文档对无权成员返回 `FORBIDDEN`。
- UI（`DocumentsPanel`）：版本历史每行支持「对比当前」显示行级 diff 高亮（新增绿色 / 删除红色）与「恢复」；顶部新增「导出 Markdown」「导出 HTML」下载。
- MCP：新增 `DocumentDiff`、`DocumentExport`（`WORKSPACE_READ`）与 `RestoreDocumentVersion`（`WORKSPACE_WRITE`）。

## 2. 公开只读分享页（P2-1b）

- 文档新增字段：`publicShareToken`（32 字符高熵 base64url，null 表示未开启/已撤销）、`publicShareCreatedAt / publicShareCreatedBy / publicShareViewCount / publicShareLastViewedAt`；旧文档归一化为 `null / 0`。
- GraphQL Mutation（仅 Human 文档创建者 / 工作区 owner/admin / 项目 admin；`write_project_content` 权限；private 文档拒绝）：
  - `createDocumentPublicLink(documentId): Document!`（幂等：已开启返回现有 token；审计 `document.public_link_created`）
  - `rotateDocumentPublicLink(documentId): Document!`（旧 token 立即失效，计数归零；审计 `document.public_link_rotated`）
  - `revokeDocumentPublicLink(documentId): Document!`（token 清空，旧链接立即 404；审计 `document.public_link_revoked`）
- 公开端点 `GET/HEAD /doc/<token>`（`server/documentShare.ts`，不经过 GraphQL 鉴权）：
  - 默认 HTML（复用安全转义 Markdown 渲染），`?format=json` 返回 `{ title, body, version, updatedAt }`，`?format=markdown|md` 返回 text/markdown；
  - 不输出内部 id / projectId / workspaceId / 评论 / shareToken / 创建者；private 文档即使存在 token 也返回 404；
  - 无效 / 撤销 / 轮换 / 删除后统一 404；格式不支持 400；
  - 响应头 `Cache-Control: no-store`、`X-Robots-Tag: noindex, nofollow`、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`、严格 CSP；
  - 按 `token + IP` 固定窗口限流（默认 60/60s；`WORKING_PLANE_DOC_SHARE_RATE_LIMIT_MAX / WINDOW_MS`），429 + Retry-After；
  - 成功 GET 累加 `publicShareViewCount / publicShareLastViewedAt`（HEAD 不计数）并写审计 `document.public_link_viewed`（detail 仅 format/viewCount，不含 token）。
- UI（DocumentsPanel）：文档创建者/管理员可「开启公开只读页」「复制公开链接」「轮换公开 token」「撤销公开链接」。
- MCP（Human-only）：`CreateDocumentPublicLink / RotateDocumentPublicLink / RevokeDocumentPublicLink`。
- 测试 `tests/server/documentShare.test.ts`：管理权限/幂等/轮换/撤销/审计不含 token；公开 HTML/JSON/Markdown 脱敏与脚本转义、无内部字段、HEAD 不计数、GET 计数与访问审计、404 统一、格式 400、限流 429；private 文档禁止开启且公开端点隐藏。
