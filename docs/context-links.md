# 上下文链接、引用与反链体系（稳定 URI 图）

在现有层级外键（Project → Task → Activity → Research/Attachment）之上，为工作区内实体提供**稳定可寻址 URI**、**显式引用关系**、**通用反链查询**与**一跳相关上下文**。

## 1. 稳定实体 URI 与 Web 深链

共享纯函数模块：`src/domain/workingPlaneUri.ts`（不访问网络、不执行脚本、不抓取外链）。

| 实体 | 稳定 URI 格式 | Web 深链（需上下文元数据） |
| --- | --- | --- |
| Workspace | `workingplane://workspace/<workspaceId>` | `/` |
| Area | `workingplane://workspace/<ws>/area/<id>` | 无独立路由（返回 `null`，展示 URI） |
| Project | `workingplane://workspace/<ws>/project/<id>`（branch 项目：`.../project/<mainId>/branch/<branchId>`） | `/projects/<id>`（branch 使用 branchProjectId） |
| Proposal | `workingplane://workspace/<ws>/proposal/<id>` | `/projects/<projectId>?tab=proposals&proposal=<id>` |
| Task | `workingplane://workspace/<ws>/task/<id>`（branch 任务：`.../project/<mainId>/branch/<branchId>/task/<taskId>`） | `/projects/<projectId>?task=<id>&tab=board` |
| Activity | `workingplane://workspace/<ws>/task/<taskId>/<memo\|submission\|review>/<id>` | `/projects/<projectId>?task=<taskId>&tab=board&activity=<id>` |
| Research | `workingplane://workspace/<ws>/research/<id>`（旧报告与 research 附件通用） | `/projects/<projectId>?tab=research&research=<id>` |
| Stage | `workingplane://workspace/<ws>/stage/<encodeURIComponent(name)>` | 附件场景由项目页 `?tab=stage` 承接；仓库文档无独立路由 |
| Attachment | `workingplane://workspace/<ws>/attachment/<id>` | `/projects/<projectId>?tab=attachments` |
| Expert | `workingplane://workspace/<ws>/expert/<id>` | 无独立路由（在设置 → 专家与助手中查看） |
| AgentRun | `workingplane://workspace/<ws>/run/<runId>` | `/projects/<projectId>?tab=runs&run=<runId>`（需 projectId） |
| Memory | `workingplane://workspace/<ws>/memory/<id>` | 无独立路由（在设置 → 记忆与规则中查看） |

- 兼容性：Task / Proposal / Activity / Research 的 URI 与现有 `workingplane://` 及 `?task=` / `?tab=proposals&proposal=` / `?tab=research&research=` 深链完全一致；旧 URI 无需迁移。
- 解析：`parseWorkingPlaneUri(raw)` 返回 `{ workspaceId, kind, id, taskId?, activityKind? }`；`normalizeWorkingPlaneUri(raw)` 去空白、统一编码；拒绝非 `workingplane://workspace/`、query/hash、超长（>600）、控制字符、未知 kind、缺失字段。
- 跨工作区：`isUriInWorkspace(uri, workspaceId)`；解析/查询跨工作区 URI 返回 `BAD_USER_INPUT`，索引构建时忽略。
- `toWebPath(uri, { projectId, taskId })` 为纯函数；缺少必要元数据（例如仅凭 task id 无法确定项目）时返回 `null`，界面降级展示 URI，不猜测路由。
- GraphQL 新增计算字段：`WorkspaceInfo.uri`、`Area.uri`、`Project.uri`、`Task.uri`、`Proposal.uri`（已有）、`ResearchReport.uri`（已有）、`StageFile.uri`、`Attachment.uri`、`Expert.uri`、`AgentRunRecord.uri`、`MemoryEntry.uri`。

## 2. 引用模型与工作区链接索引

领域模块：`src/domain/link.ts`；服务模块：`server/contextLinks.ts`。

链接类型（`EntityLinkType`）：

| 类型 | 语义 | 来源 |
| --- | --- | --- |
| `source` | 来源（如记忆来自某任务） | 字段 |
| `derived` | 派生 / 产出 | 预留 |
| `relates` | 相关（如专家可调用其他专家） | 字段 |
| `blocks` | 阻塞 / 依赖（`Task.blockedBy`：源任务 → 前置任务） | 字段 |
| `mentions` | 正文提及 | 正文提取 |
| `attached_to` | 附属于（Task→Project/Proposal、Activity→Task、Proposal→Project、Project→Area、Attachment→Project、Memory→来源） | 字段 |

每条边：`{ fromUri, fromType, fromId, toUri, toType, toId, linkType, origin: 'content' | 'field', excerpt }`。

### 2.1 正文提取规则

`extractWorkingPlaneUris(text)`：

- 只识别 `workingplane://workspace/...`；普通 `http(s)://` 不视为内部链接，也不抓取；
- 忽略 Markdown fenced code block（``` / ~~~）与行内代码 `` `...` `` 中的示例 URI；代码块外 Markdown 链接 `[标题](workingplane://...)` 会被识别；
- 仅使用 ASCII URI 字符集，尾随 `. , ; : ! ? ，。；：！？、` 会裁剪；去重保序，附上下文 `excerpt`（≤180 字符）；
- 提取位置：Task notes、Memo 正文、Review 正文、Submission note、Proposal goal、Project overview、Research 正文（旧报告与 research 附件）、Stage `.md`（仓库文档与 stage 附件）、文本附件（`text/*` / JSON，≤1MB）、Expert Job/skills、Memory 正文；
- 字段派生：上述 Task/Proposal/Project/Activity/Attachment/Expert/Memory 关系；跨工作区 URI 忽略。

### 2.2 索引存储与刷新

- 存储：`<workspace dataDir>/context-links.json`：`{ version: 1, generatedAt, links: EntityLink[] }`；损坏/缺失归一化为空；不改变现有 `tasks.json` / `task-activity.json` 等格式。
- `rebuildLinksIndex()` 由当前数据完整重建（串行 `enqueue` + 原子写），结果确定且幂等（忽略 `generatedAt`）。
- 写操作后 resolver 调用 `refreshLinksIndexSafe()` 刷新（失败只告警不影响主操作）：Task 创建/更新/删除/认领（含 Done 记忆）、Memo/Submission/Review 创建更新删除、Proposal 创建更新删除、Project 创建与 Overview 更新、Research 创建、Attachment 上传删除、Expert 创建更新删除（含模板添加）、Memory 创建/记住/更新/删除。
- 也可通过 GraphQL Mutation `rebuildLinksIndex: Int!`（仅工作区 owner/admin）手动重建，返回链接数。

### 2.3 删除与悬空（dangling）

- 删除源对象（Task / Activity / Proposal / Attachment / Expert / Memory 等）后重建：其出边被清理（不在索引中），`entityBacklinks` / ContextMap / Agent 上下文不再出现；
- 其他对象正文中仍指向已删除目标的引用边保留在索引中，查询层解析目标时返回 `exists=false, dangling=true, title=null, summary=null, webPath=null`；`resolveEntity(uri)` 返回 `null`；
- 已删目标的详情查询（`entityLinks` / `entityBacklinks` 请求已不存在实体）返回空列表，不泄露标题；
- 正文变更后索引随写操作刷新，不缓存越权结果。

## 3. 权限与可见性过滤

所有链接查询（`entityLinks` / `entityBacklinks` / `resolveEntity`）需要 `TASKS_READ`（Human 工作区成员或 Agent Token 对应 scope）。

- 请求 URI 跨工作区 / 非法 → `BAD_USER_INPUT`；
- 请求实体为 private 任务且当前主体不可见 → 返回空列表 / `null`（不泄露存在性）；
- 出链：目标实体当前主体不可见（如 private 任务、不可见专家、其所属活动）→ **整条链接丢弃**，不返回标题 / 摘要 / excerpt / URI；目标不存在（同工作区）→ 保留并标记 dangling；
- 反链：来源实体不可见 → 整条链接丢弃；来源已删除 → 不返回；
- Agent Token 与 Human 遵守相同 `canViewTask` 规则（Agent 仅 claimedBy / visibleUserIds / Team assignee 命中可见 private 任务）；
- `contextMap` 查询：过滤不可见 private 任务条目、相关条目、`links` 中任一不可见端点；`entries[].related` 同步过滤；
- 审计：索引重建属于派生数据的幂等操作，不修改任务/活动存储。

## 4. GraphQL API

Query：

- `entityLinks(uri: String, kind: String, id: ID, linkType: EntityLinkType): [EntityLink!]!`
- `entityBacklinks(uri: String, kind: String, id: ID, linkType: EntityLinkType): [EntityLink!]!`
- `resolveEntity(uri: String!): LinkEntity`（含 `projectBranch`）

Mutation：

- `rebuildLinksIndex: Int!`（owner/admin）

类型：

- `LinkEntity { uri kind id title summary exists dangling webPath projectBranch }`
- `ProjectBranchInfo { projectId mainProjectId branchId name slug status gitBranch }`：仅当实体属于/本身是 branch 项目时返回；main 项目实体为 `null`（`projectId/branchId` 为分支项目 id，`mainProjectId` 为主线项目 id，`gitBranch` 与分支同名，供 Agent 对齐 git 工作区）。覆盖 `resolveEntity` 与 `entityLinks/entityBacklinks` 的 `source/target`；实体包括 branch project、branch task、branch task activity 及同项目 proposal/attachment/research/document/run。
- `EntityLink { id fromUri toUri linkType origin excerpt source target }`

示例：

```graphql
query Links {
  entityLinks(uri: "workingplane://workspace/<ws>/task/<taskId>") {
    linkType
    origin
    excerpt
    target { uri kind title exists dangling webPath }
  }
  entityBacklinks(kind: "task", id: "<taskId>") {
    fromUri
    source { title exists }
    linkType
  }
}
```

`EntityLinkType` 枚举值：`source / derived / relates / blocks / mentions / attached_to`；`EntityLinkOrigin`：`content / field`。

## 5. ContextMap 与 Agent 上下文

### ContextMap（`server/contextMap.ts`）

- `ContextMap` 新增 `links: ContextLink[]`（`fromUri / toUri / linkType / origin / excerpt`）；
- 每条 `ContextEntry` 可带 `related: [{ uri, linkType, direction: 'outgoing' | 'incoming' }]`（一跳出链 / 反链，来自链接索引）；
- 原有 entries 摘要逻辑兼容；旧 `context-map.json` 读取/重建兼容（缺省 `links / related` 视为空）。

### Agent 上下文（`server/agent/context.ts`）

- `buildAgentContext(task)` 以当前任务 URI 为种子，`buildProjectChatContext(project)` 以项目 URI 为种子，从链接索引收集一跳出链 / 反链对象，生成 `## 相关对象（一跳链接）` 区段：每行 `- [linkType/出链|反链] 标题（稳定 URI）`；
- 过滤规则：private 任务与其活动只在当前任务自身运行时可见（不会注入到其他任务或项目对话）；`memory / run` 类型相关对象不注入；跨工作区忽略；不存在 / dangling 目标跳过；
- 预算：最多 `MAX_RELATED_ITEMS = 20` 条、`MAX_RELATED_CHARS = 4000` 字符；超限追加 `…（相关对象已截断，共 N 条…）` 并置 `stats.truncated=true`；`stats.relatedCount` / `stats.relatedIncluded` 记录数量；
- 无链接 / 旧数据时不输出该区段，保持旧上下文行为。

## 6. 前端入口

- `src/apollo/linksGraphql.ts`、`src/api/links.ts`、`src/components/links/EntityLinksPanel.tsx`；
- 面板展示「引用与反链」计数，展开后分「出链 / 反链」列表：实体类型徽标、链接类型、来源（正文/字段）、标题、悬空标记、excerpt、稳定 URI、复制 URI 按钮；有 `webPath` 时可点击站内跳转，无路由时展示 URI；
- 挂载位置：
  - 任务详情（Task notes 下方）；
  - 提案卡片（选中状态）；
  - Research 详情弹层（`BodyDialog` 附加区）；
  - Memo / Review 详情弹层（`BodyDialog` 附加区）；
- 服务端已做权限过滤，前端不展示未授权实体；空/加载/错误状态；新增英文 i18n 条目。

## 7. MCP 操作

新增：`GetEntityLinks.graphql`、`GetEntityBacklinks.graphql`、`ResolveEntity.graphql`；`mcp/schema.graphql` 已重新生成。读取需要 `TASKS_READ`；`rebuildLinksIndex` 为 Human owner/admin GraphQL mutation（不在 MCP 常用最小集，可按需扩展）。

## 8. 与 Mira 链接/引用的差异

- 不把聊天改成追加式事件日志，不引入 `room#seq` 会话地址体系；
- 不做全文向量检索；链接提取基于受控 URI 与关键词/字段派生；
- 不抓取外链 / 不执行外部内容；附件仅读取有限大小的文本内容；
- 不迁移既有存储格式；索引是可由现有数据重建的派生文件。

## 9. 已知边界

- Web 深链依赖 `projectId` 等元数据；Workspace / Area / Expert / Memory 等无独立路由实体返回 `null` 并展示 URI；Stage 仓库文档通过 URI/Context 引用，项目页深链仅定位 Stage 页签；
- 正文提取忽略代码块，适合引用文档而非代码示例；
- 反向链接仅覆盖工作区数据 Dir 中的对象；跨工作区链接按设计拒绝；
- 索引重建在单进程 `enqueue` 中执行；多实例部署仍遵循现有单进程写边界；
- Agent 上下文仅注入一跳关系（不做多跳图遍历）。
