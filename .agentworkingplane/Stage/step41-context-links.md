# Step 41：上下文链接、引用与反链体系（稳定 URI 图）

> 日期：2026-12-26
> 对应提案：`e886069c-770e-4bb3-8300-9b5f5f2398d5`（上下文链接、引用与反链体系（稳定 URI 图）（吸纳 Mira P1））
> 对应任务：
> - `3806543c-e941-4aa1-9b93-a871459a703f` [P1-1] 统一实体稳定 URI、规范化解析与 Web 深链映射
> - `88c56787-8e9b-4ae3-a33b-9a68c9aa1b4e` [P1-2] 引用模型、正文/字段自动提取与工作区级链接索引
> - `e733e42b-9718-4176-8ed1-db5b84ea2481` [P1-3] GraphQL / MCP 出链、反链与实体引用查询（权限过滤 + 悬空提示）
> - `ad355a27-8773-47a4-af75-f5c4c649d9df` [P1-4] ContextMap 升级与 Agent 上下文一跳相关对象（预算可控）
> - `bb29b0a0-b9c7-4667-9a80-08db4519f8be` [P1-5] 前端引用卡片、反链面板、复制 URI 与深链跳转
> - `1f8593db-1a12-4b42-914e-3a23f4a73ca8` [P1-6] 删除/评审/私有权限下的悬空链接治理、索引重建与安全测试
> - `1f21f700-263e-42d3-ba7c-71e5a2e6acc7` [P1-7] 链接体系测试、文档、临时服务 E2E 与阶段评估
> 调研来源：`.agentworkingplane/Research/research-mira-app.md` 第 5.3 节链接/地址体系与第 8.6 节 P1。

## 1. 实现摘要

1. **统一实体 URI / Web 深链（P1-1）**：`src/domain/workingPlaneUri.ts`
   - 为 Workspace / Area / Project / Proposal / Task / Activity（memo|submission|review）/ Research / Stage / Attachment / Expert / AgentRun / Memory 提供稳定 builder、解析、规范化、同工作区校验与纯函数 `toWebPath`；
   - 兼容现有 `workingplane://` 与 `?task=` / `?tab=proposals&proposal=` / `?tab=research&research=` 深链；拒绝外链 / query / hash / 非法编码 / 超长 / 未知 kind；
   - GraphQL 新增 `uri` 计算字段：WorkspaceInfo / Area / Project / Task / StageFile / Attachment / Expert / AgentRunRecord / MemoryEntry（Proposal / ResearchReport 已有）。
2. **引用模型与链接索引（P1-2）**：`src/domain/link.ts` + `server/contextLinks.ts`
   - 6 种链接类型 `source / derived / relates / blocks / mentions / attached_to`；`origin=content|field`；
   - 正文提取 `extractWorkingPlaneUris`：忽略 fenced code / inline code / http(s) 外链 / 跨工作区 URI，支持 Markdown 链接，去重保序并附 excerpt；
   - 提取范围：Task notes、Memo/Review 正文、Submission note、Proposal goal、Project overview、Research 正文（旧报告 + research 附件）、Stage 文档/附件、文本附件、Expert Job/skills、Memory 正文；字段派生：Task↔Project/Proposal/blockedBy、Activity→Task、Proposal→Project、Project→Area、Attachment→Project、Expert canCall、Memory→来源；
   - 工作区级索引 `<dataDir>/context-links.json`（可重建、幂等、损坏归一化、不迁移既有 JSON 格式）；写操作 resolver 后 `refreshLinksIndexSafe` 刷新。
3. **GraphQL / MCP 查询与权限（P1-3）**：
   - Query `entityLinks(uri|kind+id, linkType)`、`entityBacklinks(...)`、`resolveEntity(uri)`；Mutation `rebuildLinksIndex`（owner/admin）；
   - 类型 `LinkEntity { uri kind id title summary exists dangling webPath }`、`EntityLink { id fromUri toUri linkType origin excerpt source target }`；
   - 按 `canViewTask` 与专家可见性过滤：不可见端点整条链接丢弃（不返回标题 / 摘要 / excerpt / 关系本身）；跨工作区 URI 返回 `BAD_USER_INPUT`；已删除目标保留边并标记 `exists=false dangling=true`；`contextMap` 查询同步过滤 private 条目 / 相关项 / links；
   - MCP 新增 `GetEntityLinks`、`GetEntityBacklinks`、`ResolveEntity`，重新生成 `mcp/schema.graphql`。
4. **ContextMap 与 Agent 上下文（P1-4）**：
   - `ContextMap` 新增 `links: ContextLink[]`，`ContextEntry` 新增 `related: [{ uri, linkType, direction }]`；`rebuildContextMap` 基于链接索引派生；
   - `buildAgentContext` / `buildProjectChatContext` 注入 `## 相关对象（一跳链接）`：按当前任务/项目 URI 取一跳出链/反链，过滤 private 任务与其活动、memory/run、跨工作区 / dangling；最多 20 条 / 4000 字符，超限标记 `相关对象已截断` 并更新 `stats.relatedCount / relatedIncluded / truncated`；无链接时不输出该区段保持旧行为。
5. **前端引用/反链面板（P1-5）**：
   - 新增 `src/apollo/linksGraphql.ts`、`src/api/links.ts`、`src/components/links/EntityLinksPanel.tsx`；
   - 展示出链/反链计数、展开列表（实体类型 / 链接类型 / 来源 / 标题 / 悬空徽标 / excerpt / 稳定 URI / 复制 URI / 站内深链跳转）；
   - 挂载：TaskDetail（任务卡下方）、Proposal 卡片（选中）、Research 详情弹层、Memo/Review 详情弹层（`BodyDialog` 新增 `extra` 区域）；新增英文 i18n 条目。
6. **悬空/删除治理与安全（P1-6）**：
   - 删除/更新相关 mutation 后刷新索引：删除源对象清出边，删除目标保留指向它的正文引用为 dangling；`resolveEntity` 对已删目标返回 null；已删目标反链查询返回空；
   - private 任务可见性动态过滤（GraphQL 链接查询、ContextMap、Agent 上下文均实时按当前主体/任务可见性过滤，不缓存越权）；
   - 损坏索引归一化 + 重建幂等；owner/admin 可手动重建；Agent Token 需 `TASKS_READ`。
7. **测试 / 文档（P1-7）**：新增 `tests/server/contextLinks.test.ts`（7 用例覆盖 URI、提取、索引、ContextMap/Agent、删除/悬空/损坏）；新增 `docs/context-links.md`；更新 docs/README、llms.txt、README、architecture、mcp/README、skills；临时服务 GraphQL E2E 验证（见第 3 节）。

## 2. 改动文件

新增：
- `src/domain/workingPlaneUri.ts`、`src/domain/link.ts`
- `server/contextLinks.ts`
- `src/apollo/linksGraphql.ts`、`src/api/links.ts`、`src/components/links/EntityLinksPanel.tsx`
- `mcp/operations/GetEntityLinks.graphql`、`GetEntityBacklinks.graphql`、`ResolveEntity.graphql`
- `tests/server/contextLinks.test.ts`
- `docs/context-links.md`、`.agentworkingplane/Stage/step41-context-links.md`

修改：
- `src/shared/workspaceApi.ts`、`server/contextMap.ts`、`server/agent/context.ts`
- `server/graphql/schema.ts`、`server/graphql/resolvers.ts`（URI 字段、链接查询/重建、写后索引刷新、ContextMap 过滤）
- `mcp/schema.graphql`、`mcp/README.md`
- `src/components/activity/BodyDialog.tsx`、`src/components/activity/TaskActivityPanel.tsx`、`src/components/TaskDetail.tsx`、`src/components/project/ProposalsPanel.tsx`、`src/components/project/ResearchPanel.tsx`、`src/i18n/translations.ts`
- `README.md`、`docs/README.md`、`docs/architecture.md`、`llms.txt`、`skills/working-plane/SKILL.md`

## 3. 验证记录

- `pnpm check`：typecheck / lint / vitest（15 个测试文件 / 126 用例，新增 `contextLinks.test.ts` 7 用例）/ check:runtime 通过。
- `pnpm build`：前端 Vite 与服务端 esbuild 通过。
- 临时服务 GraphQL E2E（独立 HOME / WORKING_PLANE_ROOT，port 4315，已清理）通过：
  - Task notes / Proposal goal / Memo / Research 中的链接自动提取，字段边（attached_to / blocks）正确，代码块与跨工作区 URI 被忽略；
  - `entityLinks` / `entityBacklinks`、`linkType` 过滤、`kind+id` 查询、`resolveEntity`、`webPath` 深链正常；
  - `contextMap` 返回 `links` 与 `entries[].related`；
  - member 可读可见链接但 `rebuildLinksIndex` 返回 FORBIDDEN；
  - private 任务：public 来源引用 private 目标时，member 查询出链不包含该链接、private 目标反链为空、contextMap 不含 private 条目/关系；
  - Agent Token 带 `TASKS_READ` 可读，缺 scope 返回 FORBIDDEN；跨工作区 URI 查询返回 BAD_USER_INPUT；
  - 删除目标后出链保留为 dangling（exists=false / dangling=true / title=null），`resolveEntity` 返回 null；删除来源后边被清理；owner 重建返回 19 条链接；
  - 正式服务重启加载新 schema 与健康检查通过。

## 4. 阶段评估与边界

- 可行性：基于现有 URI / ContextMap / Agent 上下文与文件存储派生索引，无外部依赖、无向量库、不迁移存储格式；权限过滤与悬空治理可测试，**结论：可行且已完成**。
- 已知边界：
  - 链接提取只识别 `workingplane://` 受控 URI，忽略代码块；普通 http(s) 外链不作为内部链接也不抓取；
  - Web 深链依赖 projectId 等元数据，Area / Expert / Memory 等无独立路由实体返回 null 并展示 URI；
  - 索引为工作区 `context-links.json` 派生索引，单进程 `enqueue` 写边界；
  - Agent 上下文只注入一跳关系（不做多跳图遍历）；不做全文向量检索；不把聊天改成追加日志。
- 后续建议：可扩展多跳查询、Stage 独立深链与 Markdown 预览自动链接点击（另立提案）。
