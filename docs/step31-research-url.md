# Step 31 实现与评估：Research 研究报告稳定、可拷贝的 URL

> 日期：2026-12-25
> 对应任务：`0081cf40-02ef-4a72-8be1-12f9355b8bc4`（Research 报告需要可靠URL 链接）
> 关联文档：[step30-proposal-url.md](./step30-proposal-url.md) / [step27-chat-view.md](./step27-chat-view.md)

## 1. 结论

**已完成，与 Proposals 采用同一套稳定链接方案。** 统一覆盖两类研究报告：项目附件 `kind=research`（id 为附件 id）与旧 `.agentworkingplane/Research` 报告（`research.json` 中的 id）：

| 形态 | 格式 | 用途 |
| --- | --- | --- |
| Research 稳定 URI | `workingplane://workspace/<workspaceId>/research/<researchId>` | Human ↔ Agent / Agent ↔ Agent 引用；与 Task / Proposal URI 同协议，context-map 此前已使用该形式 |
| 浏览器页面 URL | `/projects/<projectId>?tab=research&research=<researchId>`（完整 URL 按当前 origin 生成） | 浏览器打开、拷贝分享；打开后自动进入 Research 页签并打开对应报告正文 |
| Markdown 链接 | `[报告标题](workingplane://workspace/<workspaceId>/research/<researchId>)` | 写入任务备注 / 对话 / 文档 |

- 旧实现中 Research 正文弹层使用 `Research/<文件名>` 作为 URI / 复制内容（文件路径，重命名或迁移后容易失效），现已改为稳定 URI；
- 设置页的「研究报告」列表与 context-map 也统一使用同一 URI 生成函数；
- 修改标题 / 文件名 / 摘要后 URI 不变；删除报告后旧链接会显示「链接中的研究报告不存在或已被删除」并可关闭。

## 2. 实现内容

### 2.1 领域与链接工具

| 文件 | 说明 |
| --- | --- |
| `src/domain/research.ts` | 新增 `researchUri(workspaceId, researchId)`、`parseResearchUri(uri)`（客户端 / 服务端共用） |
| `src/lib/researchLink.ts` | 新增 `researchMarkdownLink`、`researchWebPath`、`researchWebUrl`（按当前 `window.location.origin` 生成完整页面 URL） |
| `server/contextMap.ts` | 复用 `src/domain/research.ts` 的 `researchUri`，去掉重复的局部实现 |

### 2.2 服务端 GraphQL / MCP / Skill

| 文件 | 说明 |
| --- | --- |
| `server/graphql/schema.ts` | `ResearchReport` 新增 `uri: String!`、`bodyUrl: String`；`Query` 新增 `researchReport(id: ID!): ResearchReport`；`Attachment` 新增 `researchUri: String`（仅 `kind=research` 非空） |
| `server/graphql/resolvers.ts` | `ResearchReport.uri` / `Attachment.researchUri` 由 `context.workspaceId + id` 推导；`researchReport(id)` 兼容旧 Research 报告与 Research 附件（附件映射 `file`、`bodyUrl=/attachments/<id>`）；不存在返回 null；权限沿用 `WORKSPACE_READ` |
| `server/research.ts` | 新增 `getResearch(id)` 供 `researchReport(id)` 查询旧报告 |
| `mcp/schema.graphql` | 按最新 schema 重新生成 |
| `mcp/operations/GetResearch.graphql`、`ListResearchReports.graphql` | 新增 MCP 操作（返回稳定 `uri` 与 `bodyUrl`）；`ListAttachments.graphql` 补充 `researchUri` |
| `mcp/README.md` | 工具表新增 `ListResearchReports` / `GetResearch`，注明 `researchUri`、`bodyUrl` 用法与 Scope |
| `skills/working-plane/SKILL.md` | 补充 Research 概念、稳定 URI / Web 链接格式、`researchReport(id)` / `researchBody(id)` / `bodyUrl` 读取方式，明确不要使用 `Research/<文件名>` 这类文件路径 |
| `src/components/settings/AgentPromptSection.tsx` | 复制的 Agent 提示词新增第 9 条 Research 稳定 URI 使用说明 |

### 2.3 前端 UI 与路由

| 文件 | 说明 |
| --- | --- |
| `src/router.tsx` | 项目路由 search 新增 `research?: string`（`/projects/<projectId>?tab=research&research=<id>`） |
| `src/components/project/ResearchLinkMenu.tsx` | 每条研究报告新增复制菜单：**复制页面链接**、**复制 Markdown 链接**、**复制 Research URI** |
| `src/components/project/ResearchPanel.tsx` | 点击报告 / 深链写入 URL 并打开 `BodyDialog`；正文弹层 `uri` 改为稳定 Research URI（复制 URI 即稳定链接）；选中的报告行高亮；深链报告不存在时提示并可关闭；保留上传 / 删除 / 搜索 / 排序 / 排序切换 |
| `src/routes/ProjectPage.tsx` | 支持 `search.research` 深链：强制进入 Research 页签（若被隐藏则自动补回）；`onSelectResearch` 同步 URL；打开后自动打开报告正文 |
| `src/components/settings/WorkspaceSettings.tsx` | 研究报告列表 / 正文弹层统一使用 `researchUri(workspaceId, id)`，不再使用文件路径 fallback |
| `src/apollo/workspaceGraphql.ts`、`attachmentGraphql.ts`、`src/shared/workspaceApi.ts`、`attachmentApi.ts` | 查询字段补充 `uri` / `bodyUrl` / `researchUri` |
| `src/i18n/translations.ts` | 新增复制菜单与未找到报告的英文文案 |

## 3. 验证记录

以现有 Research 附件 `bc343ce6-d58e-4356-9cb1-292a1eeb8689` 为例：

- 页面链接：`https://m1pro-32-512.tailb66df7.ts.net:8443/projects/project-working-plane?tab=research&research=bc343ce6-d58e-4356-9cb1-292a1eeb8689`
- 稳定 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/bc343ce6-d58e-4356-9cb1-292a1eeb8689`

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build`（web + server） | 通过；前端 + `dist-server/index.mjs` 更新 |
| MCP 操作校验 | `graphql.validate` 校验 `mcp/operations` 全部 35 个操作（含新增 `GetResearch` / `ListResearchReports` 与 `researchUri` 字段）→ 全部通过；`workspaceGraphql` / `attachmentGraphql` / `proposalGraphql` 客户端文档校验通过 |
| GraphQL 三链路（dev 4000 / 生产 4100 / Tailscale HTTPS 8443） | `researchReport(id)` 返回 `uri = workingplane://workspace/310e6364-.../research/bc343ce6-...`、`bodyUrl = /attachments/bc343ce6-...`；`attachments(kind: research)` 返回同一 `researchUri`；不存在的 id 返回 `null` |
| 正文读取 | 经 Tailscale HTTPS 请求 `bodyUrl`（携带 Cookie）→ `200`，返回 29,625 字节 Markdown 正文 |
| 浏览器深链 | `GET .../projects/project-working-plane?tab=research&research=bc343ce6-...` → `200`，返回 Working Plane 页面 |
| 稳定 URI 解析 | `researchUri` / `parseResearchUri` 往返一致，任务 / 提案等非 Research URI 解析返回 `null` |
| 服务状态 | dev server（4000）与远程生产服务（4100）已重启并加载新代码；Tailscale Serve 8443 正常 |
| 浏览器交互实测 | 本次环境未连接浏览器，未做真实点击复制 / 深链自动打开弹层的截图验证；请刷新浏览器确认 |

## 4. 评估与风险

| 项 | 评估 |
| --- | --- |
| 稳定性 | URI / URL 只包含 workspaceId / projectId / researchId，与标题、文件名、摘要、删除后重传无关；旧 `Research/<文件名>` 引用不再生成 |
| 输入输出兼容 | 旧 `research.json` 与附件索引无需迁移；`researchReports` 仍只返回旧 Research 报告（向后兼容），`researchReport(id)` 统一兼容两类来源；`researchBody(id)` 仍用于旧报告，附件正文通过 `bodyUrl` 获取 |
| Human-Agent / Agent-Agent | Agent 可通过 `ResearchReport.uri` / `Attachment.researchUri` / MCP `GetResearch` 解析 id 获取元数据与正文地址；Skill 与提示词已说明引用方式；Markdown 链接可粘贴到对话 / 备注 |
| 深链体验 | `?tab=research&research=<id>` 自动进入 Research 页签、自动打开正文弹层；若报告被删除显示提示；若用户隐藏 Research 页签会自动补回 |
| 页面链接 origin | 复制页面链接使用当前访问 origin（本地 Vite / 远程 Tailscale HTTPS 各自正确）；跨机器引用建议使用 `workingplane://` URI 或远程站点 origin |
| 权限 | `researchReport(id)` / `attachments(kind: research)` 需 `WORKSPACE_READ` 且绑定当前工作区；跨工作区不可见；附件正文仍由 `/attachments/:id` 做 Cookie / Agent Token 鉴权 |

## 5. 下一步

请刷新浏览器（本地 `http://127.0.0.1:5173/` 或远程 `https://m1pro-32-512.tailb66df7.ts.net:8443/`），在项目 **Research** 页签：
1. 点击报告行的复制菜单，分别检查「复制页面链接」「复制 Markdown 链接」「复制 Research URI」；
2. 直接打开复制出的页面链接，确认自动进入 Research 页签并打开该报告正文，弹层中 URI 为 `workingplane://.../research/<id>`；
3. 确认后告诉我，我再提交并推送代码。
