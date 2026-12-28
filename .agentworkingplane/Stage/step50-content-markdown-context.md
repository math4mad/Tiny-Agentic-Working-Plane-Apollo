# Step 50 报告：站内固定内容 `/content` 与 Markdown 上下文拷贝（网页上下文抓取）

> 日期：2026-12-29
> 对应任务：`df7565df-70fd-46eb-b48b-2e6f3bc3db78`（由于是 web 引用可以借鉴 markdown 拷贝工具拷贝上下文）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/df7565df-70fd-46eb-b48b-2e6f3bc3db78`
> 结论：**可实施且已完成最小闭环**——站内固定内容 `/content` + 动态 origin 链接 + References 网页上下文抓取（HTML → Markdown 快照）+ 任务/参考资料「复制上下文（Markdown）」。

## 1. 设计回应任务要求

任务要求「由于是 web 引用，可借鉴 markdown 拷贝工具拷贝上下文；但要实现动态链接 + 固定站内内容，例如 `{127.0.0.1:4000}/content`、`{127.0.0.1:8000}/content`，链接根据服务器当前地址动态拼接」。

- **固定站内内容**：新增服务端 `GET /content` 与 `GET /content/<kind>/<id>`（`task / proposal / research / document / stage / reference`），直接返回固定 Markdown 内容（`text/markdown` + `X-Working-Plane-URI`）；外部网页参考的正文抓取后保存为 `<dataDir>/ReferenceContent/<id>.md`，不会随原网页变化。
- **动态链接**：`src/domain/content.ts` 的 `originFromHeaders` 从当前请求 `X-Forwarded-Proto/Host` 或 `Host`（+ TLS）动态解析 origin；`/content` 响应与 GraphQL `ReferenceSnapshot.contentUrl` 中所有链接按当前服务器地址拼接（本地 4000 / 8000 / Tailscale 域名均可），正文中的 `workingplane://` URI 自动改写为 `<origin>/content/...`。
- **借鉴 markdown 拷贝工具**：`src/domain/markdownClip.ts` 实现纯函数轻量 HTML → Markdown（去噪、正文优先、绝对链接/图片、标题、列表、代码块、引用、实体解码、截断）；`server/referenceClip.ts` 抓取（重定向跟随、超时、大小上限、云元数据地址拦截）并保存失败/成功快照；References 页签新增抓取/重新抓取、复制上下文、打开站内 Markdown 链接；任务右键菜单 / 任务详情新增「复制上下文（Markdown）」。
- **链接与内容权限**：`/content` 复用 Cookie / Agent Token 鉴权、工作区解析、private 任务/文档可见性、`allowedProjectIds` 范围限制。

## 2. 实现清单

| 文件 | 内容 |
| --- | --- |
| `src/domain/markdownClip.ts` | HTML → Markdown 纯函数、标题提取、实体解码、截断规范化 |
| `src/domain/content.ts` | ContentKind、`contentPath` / `contentAbsoluteUrl`、`originFromHeaders`、`rewriteWorkingPlaneLinks` |
| `server/content.ts` | `/content` 索引与实体 Markdown 渲染（任务含 Memo/Review/Submission/Acceptance；提案含关联任务；Research 报告/附件；文档；Stage；参考资料快照）、动态 origin、鉴权与 HTTP 处理 |
| `server/referenceClip.ts` | 参考资料网页抓取与 Markdown 快照保存（成功/失败状态、超时、2MB 上限、重定向限制） |
| `src/shared/referencesApi.ts` / `server/references.ts` | `ReferenceSnapshot` 元数据与 `snapshot` 字段、`ReferenceContent/<id>.md` 存取、URL 变更/删除清理 |
| `server/index.ts` / `vite.config.ts` | 注册 `/content` 路由与开发模式代理 |
| `server/graphql/schema.ts` / `resolvers.ts` | `ReferenceSnapshot` / `contentUrl` 动态字段、`clipReference` mutation（权限/审计 `reference.clipped`） |
| `mcp/operations/*` + `server/remoteMcp.ts` | 新增 `ClipReference`；References 操作返回 `snapshot`；重新生成 `remoteMcpOperations.generated.ts` 与 `mcp/schema.graphql` |
| `src/lib/contentLink.ts` | 客户端动态 URL、读取固定内容 Markdown、复制上下文 |
| `src/components/TaskContextMenu.tsx` / `TaskDetail.tsx` / `hooks/useTaskMenuActions.ts` | 任务「复制上下文（Markdown）」 |
| `src/components/project/ReferencesPanel.tsx` | 抓取/重新抓取上下文、快照状态/错误、复制上下文、打开站内 Markdown |
| `src/apollo/projectViewsGraphql.ts` / `src/api/references.ts` | GraphQL `snapshot` 字段与 `clipReference` API |
| `docs/content.md` + README / llms / mcp README / agent guide / architecture / Skill | 文档与工具说明 |
| `tests/domain/markdownClip.test.ts`、`tests/server/content.test.ts` | 7 + 5 项测试 |

## 3. 验证

- `pnpm typecheck` / `pnpm lint` / `pnpm test` / `pnpm check:runtime` / `pnpm build` 通过（测试数见交付说明）。
- 手动验证（重启后端后）：`GET /content` 返回当前工作区 Markdown 索引且链接为当前请求 origin；`/content/task/<id>` 返回任务上下文；References 抓取本地测试页面生成快照并可通过 `/content/reference/<id>` 读取；GraphQL `clipReference` / `ReferenceSnapshot.contentUrl` 正常。

## 4. 边界与后续

- 轻量 HTML 转换不执行 JS；SPA/登录墙页面可能只抓到壳或失败；后续可支持浏览器侧 DOM 拷贝提交快照。
- 自托管场景允许本机/内网地址抓取（便于引用本地文档服务）；严格多租户可增加私网 SSRF 黑名单。
- `/content` 抓取的网页快照尚未纳入 RAG 索引；可作为下一步将 `reference` 加入共享知识源。
