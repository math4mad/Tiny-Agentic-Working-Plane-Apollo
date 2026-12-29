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
