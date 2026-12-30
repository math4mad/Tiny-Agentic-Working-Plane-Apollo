# 架构总览

Working Plane（Apollo B/S 重构版）是一个 **Browser/Server** 的多人（Human + Agent）协作工作平面：浏览器端用 Apollo Client 读写 GraphQL 并订阅实时事件；Node 服务端用 Apollo Server 提供 HTTP API 与 WebSocket 订阅，在同一进程内托管前端静态资源与 Mastra Agent Runtime。

> 更直观的流程图解见站点 [工作流页](https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/workflow.html)；部署细节见 [`.agentworkingplane/Stage/deployment.md`](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/deployment.md)。

## 1. 运行时拓扑

```text
Browser (React 19 + TanStack Router + Redux UI state + Apollo Client)
   ├─ POST /graphql          → Apollo Server (queries / mutations)
   ├─ WS   /graphql          → graphql-ws (taskStatusChanged / activityChanged / agentRunEvent / taskEngagementChanged / inboxChanged)
   └─ GET  /*                → dist/ 静态资源（SPA 回退）

Node server（单端口，默认 :4000）
   ├─ Apollo Server + GraphQL Subscriptions（进程内 PubSub 或 Redis PubSub）
   ├─ 文件存储（JSON 索引 + Markdown 正文，按工作区隔离）
   ├─ Mastra Agent Runtime（服务端多角色 Agent：plan / coding / test / reviewer / research）
   └─ POST /agent-mcp        → Mastra MCPServer（把服务端 Agent 角色暴露给外部 MCP 客户端）

External Agent / MCP client（Claude Desktop、Goose、opencode 等）
   ├─ Apollo MCP Server :8001/mcp（mcp/apollo-mcp.yaml + mcp/operations/*.graphql）
   └─ Authorization: Bearer wp_agent_...  → 绑定工作区 + Scope 授权
```

## 2. 目录分工

| 目录 | 职责 |
| --- | --- |
| `server/` | Node B/S 服务：Apollo GraphQL schema/resolvers、graphql-ws、工作区与鉴权、文件存储、Agent Runtime、MCP 路由 |
| `src/` | 前端：React 19 + TanStack Router + Redux UI 状态 + Apollo Client；领域纯函数在 `src/domain/`，GraphQL 文档在 `src/apollo/`，客户端契约在 `src/api/` |
| `mcp/` | Apollo MCP Server 配置（`apollo-mcp.yaml`）、完整 SDL（`schema.graphql`）与操作文件（`operations/*.graphql`） |
| `skills/working-plane/` | 给外部 Agent 的通用 Skill 文件 |
| `site/` | 项目主页与工作流静态页（React + Vite + Tailwind，构建产物 `site/dist` 不入库） |
| `docs/` | 项目文档（本文件、Agent 指南、索引），站点复制为 Markdown 直链 |
| `.agentworkingplane/Stage/`、`Research/` | 阶段报告与调研报告（随仓库提交）；其余运行时数据默认被 `.gitignore` 忽略 |
| `tests/` | Vitest 单元测试（领域纯函数、提案分区等） |

## 3. GraphQL API

服务端 schema 定义在 `server/graphql/schema.ts`，resolver 在 `server/graphql/resolvers.ts`；`mcp/schema.graphql` 是它的 SDL 快照。

- **Query**：`tasks` / `task` / `activity` / `taskComments` / `memoBody` / `reviewBody`、`proposals` / `proposal`、`taskAcceptances`、`savedViews` / `savedView`、`projectMilestones` / `projectUpdates`、`taskAgentSession`、`inbox` / `inboxUnreadCount` / `taskSubscriptions`、`attachments`、`researchReports` / `researchReport` / `researchBody`、`stages` / `stageBody`、`agentRoles` / `agentRuns` / `agentRunTrace`、`experts` / `expert` / `expertTemplates` / `checkExpertModel`、`memories` / `memory`、`entityLinks` / `entityBacklinks` / `resolveEntity`、`ragStatus` / `ragSearch`、`myWorkspaces`、实例治理与审计查询等。
- **Mutation**：任务（`createTask` / `updateTask` / `claimTask` / `releaseTask` / `deleteTask`）、保存视图（`createSavedView` / `updateSavedView` / `deleteSavedView`）、里程碑与项目更新（`createMilestone` / `updateMilestone` / `deleteMilestone` / `createProjectUpdate` / `updateProjectUpdate` / `deleteProjectUpdate`）、Inbox（`markNotificationRead` / `markAllNotificationsRead` / `snoozeNotification` / `subscribeTask` / `unsubscribeTask`）、活动（`createMemo` / `updateMemo` / `createSubmission` / `createReview` / `deleteActivity`）、审查验收（`submitTaskAcceptance`）、提案（`createProposal` / `updateProposal` / `deleteProposal`）、工作区与成员（`createWorkspace` / `addWorkspaceMember` / `updateWorkspaceMemberRole` / `removeWorkspaceMember` / `transferWorkspaceOwnership` / `archiveWorkspace` / `restoreWorkspace`）、项目（`createArea` / `createProject` / `updateProjectOverview`）、Agent（`createAgentToken` / `revokeAgentToken` / `runAgent` / `runPlanAgent` / `runTeamPipeline` / `cancelAgentRun`）、专家（`createExpert` / `updateExpert` / `setExpertEnabled` / `deleteExpert` / `addExpertFromTemplate`）、长期记忆（`createMemory` / `rememberMemory` / `updateMemory` / `setMemoryEnabled` / `deleteMemory`）、链接（`rebuildLinksIndex`）、RAG（`ragSync`）、参考资料（`createReference` / `updateReference` / `deleteReference` / `clipReference`）、附件与 Research（`uploadAttachment` / `deleteAttachment` / `createResearch`）、实例治理（`setUserRole` / `setUserDisabled` / `forceLogoutUser` / `resetUserPassword` / `revokeAgentTokenAsAdmin` / `updateInstanceSettings` / `updateWorkspaceAgentPolicy`）等。
- **Subscription**：`taskStatusChanged`、`activityChanged`（含 `ACCEPTANCE_CREATED`）、`agentRunEvent`、`taskEngagementChanged`、`inboxChanged`。
- 完整类型参考站点 [TypeDoc API](https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/api/index.html)。

## 4. 数据模型

### Task Card

| 字段 | 说明 |
| --- | --- |
| `title` / `notes` | 一句话问题 + Markdown 上下文 / 验收标准，是交给 Agent 的提示词主体 |
| `status` | `open`（待办）→ `in_progress`（进行中）→ `review`（待评审）→ `completed`（已完成） |
| `bucket` | `inbox` / `today` / `anytime` / `someday` / `pending`（提出但暂不执行） |
| `priority` / `dueDate` / `tags` / `pinned` | 优先级、到期日、标签、置顶 |
| `projectId` / `proposalId` | 归属项目与提案（一个任务只归属一张提案） |
| `milestoneId` | 所属项目里程碑（同项目校验；可为 null） |
| `delegate` | 被委派的 Agent 或专家 `{ kind: agent|expert, id, name, modelId }`；与 Human 负责人 `assigneeId` 分离 |
| `reviewStatus` / `reviewedBy` / `reviewedAt` / `reviewCommit` | 独立验收/审查字段：`pending / approved / changes_requested` + 审查者 Actor + 时间 + 关联 commit；仅由 `submitTaskAcceptance` 更新，与任务生命周期 `status` 分离 |
| `team[]` | 多角色配置：`role`、`assignee`、`kind`（`human` / `agent`）、`modelId`；最多 12 个角色 |
| `blockedBy[]` / `blockers` | 前置依赖列表；`blockers` 由服务端动态计算，不落存储 |
| `assigneeId` / `reporterId` | 负责人 / 创建人（User.id，Agent 创建任务时 `reporterId` 为 `null`） |
| `claimedBy` / `claimedAt` | 当前认领人与认领时间（30 分钟未活跃自动释放） |
| `version` | 乐观锁版本号；写操作可传 `expectedVersion` |
| `visibility` / `visibleUserIds` | `workspace`（工作区成员可见）或 `private`（参与者与指定成员可见） |
| `engagement`（派生） | Human 与 Agent 分别统计的点击 / 阅读次数（`humanClicks` / `humanReads` / `agentClicks` / `agentReads`），存于 `<dataDir>/task-engagement.json`，不写入 `tasks.json`、不递增 `version`；界面只显示 `humanClicks` |

### Proposal

- 只保存聚合元数据：`id`、`projectId`、`title`、`goal`、`status`（`backlog / drafting / active / done / archived`）、`version`。
- 完成度由名下任务实时推导（`proposalProgress`：`total / todo / inProgress / review / done / percent`），不重复保存计数。
- Proposals 页面按 **进行中 / 长期 / 所有 task 完成** 三分区展示：任务全部 `completed`（至少 1 个）或状态 `done / archived` → 所有 task 完成；状态 `backlog` → 长期；其余 → 进行中。默认只展开「进行中」，提案卡内任务列表默认折叠；`?tab=proposals&proposal=<id>` 深链自动展开所在分区并定位。
- 删除提案保留名下任务，只解除 `proposalId` 归属。

### Activity

- **Memo**：计划、测试报告、调研、评审说明；长正文 Markdown 落盘，元数据入索引。
- **Submission**：代码/产物提交记录：`hash`、`machine`、`note`。
- **Review**：评论与评审：`rating`（1–5）、`kind`（`short` 内联 / `detail` Markdown 文件）。
- **TaskAcceptance**：独立审查 / 验收记录（`id`、`taskId`、`conclusion: approved | changes_requested`、`comment`、`evidence`、`commit`、`decisionIds`、`reviewer` Actor、`createdAt`），存入 `task-activity.json` 的 `acceptances[]`（旧文件缺失时兼容为空数组 / 空 decisionIds）；不可经 `deleteActivity` 删除，随任务删除清理；`timelineFor` 自动生成时间轴事件（审查通过 / 审查驳回 + 审查者 + commit + 意见）。
- **任务垃圾箱（Task Trash）**：`deleteTask` 改为移入 `<dataDir>/task-trash.json`（保留任务及 Memo / 评论 / KDEC / worklogs 等关联记录），`trash-settings.json` 保存工作区保留天数（1–365，默认 30，到期按 deletedAt + 当前保留天数动态计算）；`restoreTask` 恢复、`purgeTrashTask` 永久删除并级联清理、`trashTasks` 查询时/后台 tick 自动清理到期条目；`/trash` 页面 + 设置 → 工作区 → 垃圾箱；GraphQL/MCP 与审计 `task.trashed / task.restored / task.purged / trash_settings.updated`，详见 [task-trash.md](./task-trash.md)。
- **关键决策证据卡（KDEC）**：`decision-evidence.json` 存储 `KeyDecisionEvidence`（决策 / 声明 + 双类锚点 existence/support + 结构化不确定性 + 验证问题 + Human 裁定），独立于 run 保留并随任务删除级联；GraphQL/MCP `taskDecisionEvidence / runDecisionEvidence / createDecisionEvidence / updateDecisionEvidence`（Human-only 裁定）与 `TaskAcceptance.decisionIds`；运行时事件新增 `exitCode / contentHash`，run 完成后默认后处理提取（不存原始 CoT、失败不阻断 run），前端在 TaskAgentPanel / RunsPanel / TaskAcceptancePanel（Review Packet）展示，详见 [key-decision-evidence.md](./key-decision-evidence.md)。
- **TaskComment**：任务级讨论评论（`id`、`taskId`、`parentCommentId`、`authorId`、`authorKind`、`authorName`、`body`、`mentions`、`version`、`createdAt`、`updatedAt`、`deletedAt`），存入 `task-comments.json`；一层回复、软删除清空正文、`expectedVersion` 乐观锁、游标分页；@提及按工作区成员/Agent 解析并经 `canViewTask` 过滤；不改变任务状态；详见 [task-comments.md](./task-comments.md)。
- 每条记录带 `actor`（`kind: human | agent`、`name`、`modelId`），并可生成稳定的 `workingplane://` URI。

### Expert / Assistant

- 工作区级持久化配置存储在 `<dataDir>/experts.json`：名称、头像、简介、职责 Job、基础角色、模型 / effort、工具白名单、审批策略（`inherit | deny_high_risk`）、技能提示片段、默认项目 / 工作区、权限（`editRoles / useRoles`）、可调用专家关系（禁止自引用与环）、启用状态、模板来源、创建人与版本；**不含任何密钥字段**。
- 安全边界：专家只能收窄基础角色的工具（交集）与审批（移除高风险工具），模型覆盖仍受工作区 `allowedModels` 校验（`modelSource='expert'`）；Job / skills 只追加在基础角色安全 instructions 之后。写操作记录审计但不保存提示词全文。
- 权限：owner/admin 可创建；编辑 / 启停 / 删除按 `editRoles`（默认 owner/admin）；member 列表仅可见启用且 `useRoles` 含 `member` 的专家；Agent Token 只能读取，运行时仅要求专家启用。
- 详见 [专家与助手](./expert-assistants.md)。

### Memory / Notes

- 存储于 `<dataDir>/agent-memory.json`：`scope`（`workspace` 共享 / `expert` 私有 + `expertId`）、`kind`（`background / lesson / done / rule`）、`content`、`enabled`、`alwaysInject`、`provenance`（来源类型 / actor / task / run / activity / 同工作区稳定 URI）、`version`。常驻 `rule` 始终注入；Background / Lessons / Done 按关键词检索或通过只读工具 `read_memory / search_memory` 读取，受预算与 `[truncated]` 标记约束；任务完成自动追加一行幂等 Done（不复制任务正文，可开关）。权限与工作区/专家隔离、private 任务来源可见性过滤与审计见 [长期记忆与规则](./agent-memory.md)。

### 上下文链接与反链

- 全实体稳定 URI（`workingplane://workspace/<ws>/<kind>/<id>`）与 Web 深链映射位于 `src/domain/workingPlaneUri.ts`；Task / Proposal / Activity / Research 现有格式保持兼容。
- 链接模型（`src/domain/link.ts`）支持 `source / derived / relates / blocks / mentions / attached_to`，来源 `content | field`；`server/contextLinks.ts` 从正文与字段派生可重建 `<dataDir>/context-links.json`，写操作后刷新；忽略代码块、外链与跨工作区 URI。
- GraphQL `entityLinks / entityBacklinks / resolveEntity` + `rebuildLinksIndex`（MCP `GetEntityLinks / GetEntityBacklinks / ResolveEntity`）按 `canViewTask` 与专家可见性过滤，不可见端点整条丢弃；目标已删除保留 `dangling` 标记。
- ContextMap 新增 `links` 与每条目 `related`；Agent 上下文注入一跳相关对象（≤20 条 / 4000 字符，private 过滤与截断标记）；前端 `EntityLinksPanel` 挂载于 Task / Proposal / Research / Memo & Review 详情。详见 [上下文链接与反链](./context-links.md)。

### SavedView / Milestone / ProjectUpdate / Inbox

- **审计日志过滤与导出（Plane P1-6b）**：`server/audit.ts` 的 `AuditEvent.projectId`（可空）与筛选（projectId / action / actor / target / 时间范围），`src/domain/auditLog.ts` 负责过滤匹配、脱敏与 CSV/JSON 格式化；`exportAuditLog` 仅 Human owner/admin；读取 / 导出写入 `audit_log.read / exported`，详见 [audit-log.md](./audit-log.md)。
- **项目级角色与访客权限（Plane P1-6a）**：`src/domain/projectAccess.ts` 定义角色与能力矩阵，`server/projectMembers.ts` 存储 `<dataDir>/project-members.json` 并在 context 构建时生成 `ProjectAccessSnapshot` 注入 `GraphQLContext.projectAccess`；`canViewTask`、任务/评论/评审/验收、Document / SavedView / References / Stage / Research 与 Projects 列表按集中权限过滤，详见 [project-roles.md](./project-roles.md)。
- **轻量 Time Tracking / Worklog（Plane P1-5b）**：`src/domain/worklog.ts` 负责时间/筛选/报表/CSV 纯函数，`server/worklogs.ts` 持久化 `<dataDir>/worklogs.json`（Worklog + ActiveTimer）与 CRUD/Timer；`Task.trackedMinutes` 由 resolver 实时派生；项目开关 `timeTrackingEnabled` 默认关闭，详见 [time-tracking.md](./time-tracking.md)。
- **外部 Intake Form（Plane P1-5a）**：`server/intakeForms.ts` 存储管理（`<dataDir>/intake-forms.json`），`src/domain/intakeForm.ts` 负责字段与提交校验，`server/intake.ts` 提供公开 `GET/POST /intake/<token>`（HTML / JSON、限流 / 体积限制 / 蜜罐 / 可选 Turnstile）；提交创建 `origin=form` 任务并复用 Triage 规则与队列，Inbox 新增 `intake_form_submitted`，详见 [intake-forms.md](./intake-forms.md)。
- **配置即代码（Plane P1-4）**：`server/projectConfig.ts` 提供 `exportProjectConfig(projectId)` / `importProjectConfig(projectId, payload, { dryRun, conflictPolicy, actor })`，领域纯函数在 `src/domain/projectConfig.ts`；配置包不经单独文件存储，而是聚合 / 应用现有项目与工作区配置（项目元信息 / workflow / guidance / SavedView / Triage / Automation / Skills / Experts / 模板 / starter tasks）；导入仅 Human owner/admin，不触碰运行时任务与活动，敏感字段拒绝，详见 [project-config.md](./project-config.md)。
- **SavedView**（`<dataDir>/saved-views.json`）：`scope`（`workspace` / `project`）、`projectId`、`name`、`description`、`filters`（statuses / priorities / buckets / assigneeId / projectId / proposalId / milestoneId / tag / visibility / due / blocked / query）、`groupBy`、`sortBy`、`sortDirection`、`layout`、`visibleFields`、`isShared`、`pinned`、`ownerId`、`version`。共享视图对工作区成员可见，个人视图仅 owner 可见；owner 或工作区管理者可改删。前端筛选/分组/排序状态可序列化到 URL（`f/g/s/layout`）分享。
- **Milestone & ProjectUpdate**（`milestones.json` / `project-updates.json`）：Milestone 属于 Project（title/description/targetDate/order/version），进度由 `Task.milestoneId` 任务状态实时派生；ProjectUpdate = `health`（`on_track | at_risk | off_track`）+ Markdown `body` + `author`；删除里程碑会解除任务关联（保留任务、递增任务 version）。
- **Inbox**（`inbox.json`）：`notifications[]`（按 `userId` 隔离；kind/priority/title/summary/taskId/activityId/runId/projectId/actor/readAt/snoozedUntil/dedupeKey）与 `subscriptions[]`（userId/taskId）。任务分配、状态迁移（含待评审 / 完成）、Memo/Submission/Review 创建、任务评论（`comment_created` / `comment_mention`）、AgentRun 进入 waiting_approval/waiting_input/failed/completed 时 best-effort 生成通知；private 任务只通知参与者；同 dedupeKey 幂等；默认保留上限 2000 条（`WORKING_PLANE_INBOX_MAX_NOTIFICATIONS`）。Human 登录用户可通过 `inbox` / `inboxUnreadCount` / `markNotificationRead` / `markAllNotificationsRead` / `snoozeNotification` / `subscribeTask` / `unsubscribeTask` 与 `inboxChanged` 订阅操作；`inbox(filter)` 支持 `mentionsOnly` / `kind`（提及我的视图）。
- **Agent 委派与会话**：`Task.delegate` 选择工作区 Agent 或可运行专家；GraphQL `taskAgentSession(taskId)` 聚合 delegate + `taskAgentSession.state`（idle/active/waiting_input/completed/failed/cancelled）+ 最近 AgentRun 列表；`runDelegatedAgent(taskId, extraInstructions?)` 仅直接运行已委派的专家（外部 Agent 通过 MCP/GraphQL 认领处理）。任务详情显示委派与会话时间线。可选环境变量 `WORKING_PLANE_AGENT_SESSION_WEBHOOK_URLS` 会在委派变化与运行关键状态迁移时出站 POST JSON（best-effort，5s 超时，不阻断主流程）。

### Workspace / Project / Area

- 一个工作区拥有独立的 `rootDir` 与 `dataDir`：默认工作区数据目录为 `<WORKING_PLANE_ROOT>/.agentworkingplane/`；新建工作区由应用管理，位于 `<root>/workspaces/<workspaceId>`。
- 工作区注册表位于服务端私有目录 `~/.agentworking-plane/workspaces.json`，记录 `ownerId`、`admins`、`members`、`isDefault`、`archivedAt` 等；成员角色为 `owner / admin / member`。
- Area 聚合 Project，Project 承载 Overview、README、看板、Proposals、Chat、Stage、Git、Research 等页签（`/projects/<projectId>?tab=...`）。

## 5. 存储与并发

- 存储层在 `server/storage.ts`：每个工作区拥有独立 `dataDir`（默认 `.agentworkingplane/`），主要文件包括 `tasks.json`、`task-activity.json`、`task-comments.json`、`proposals.json`、`projects.json`、`saved-views.json`、`milestones.json`、`cycles.json`、`modules.json`、`task-types.json`、`project-custom-fields.json`、`skills.json`、`project-updates.json`、`webhook-endpoints.json`、`webhook-deliveries.json`、`share-links.json`、`intake-forms.json`、`worklogs.json`、`project-members.json`、`inbox.json`、`context-map.json`、`research.json`、`attachments.json`、`experts.json`、`agent-memory.json`、`context-links.json`、`rag-index.json`（RAG 索引登记：来源 URI ↔ LightRAG `fileSource` / `lightragDocId` / 状态），以及 `Memo/`、`Review/`、`Attachments/`、`Stage/`、`Research/` 目录。RAG 可选配置在 `<dataDir>/rag.json`（不含密钥），LightRAG 地址 / API Key 通过 `LIGHTRAG_BASE_URL` / `LIGHTRAG_API_KEY` 环境变量提供；详见 [rag.md](./rag.md)。
- 写入通过单进程串行队列 `enqueue` + 原子写（临时文件 + rename）避免并发覆盖；多实例部署时跨实例写同一 JSON 尚无分布式锁（见部署文档边界说明）。
- 请求通过 `AsyncLocalStorage` 绑定当前工作区；工作区由 Cookie `wp_workspace`、请求头 `x-working-plane-workspace` 或 Agent Bearer Token 决定，未指定时回退默认工作区。

## 6. 多用户与权限

- **Human**：用户名 + 密码注册/登录，会话为 HTTP-only Cookie（`wp_session`，`SameSite=Lax`）；任务可见性分 `workspace` / `private`；认领 30 分钟超时释放；`expectedVersion` 乐观锁。
- **Agent**：Agent API Token（`wp_agent_<random>`，明文只返回一次，仅保存 SHA-256 哈希，按 `workspaceId` 隔离），`Authorization: Bearer wp_agent_...` 访问；7 个 Scope：`TASKS_READ`、`TASKS_WRITE`、`ACTIVITY_READ`、`ACTIVITY_WRITE`、`WORKSPACE_READ`、`WORKSPACE_WRITE`、`REPO_READ`。越权返回 `FORBIDDEN` + `extensions.requiredScope`。
- **Human 专属**：用户管理、Agent Token 创建/吊销、切换工作区、工作区成员管理。
- **实例治理**：实例级账号角色、禁用与强制下线、注册策略、Agent Token 管理权限、审计日志、跨工作区 Agent Fleet 盘点与应急吊销、工作区 Agent 策略（详见 `server/` 中治理相关模块与 Stage 记录）。

## 7. 实时同步

- 前端用 `GraphQLWsLink` + `graphql-ws` 连接 `WS /graphql`（`graphql-transport-ws`）。
- 服务端 PubSub 默认进程内（单实例）；设置 `REDIS_URL` 后切换为 Redis PubSub，多实例共享事件。
- 订阅事件：任务变化（`taskChanged`）、任务状态变化（`taskStatusChanged`）、活动变化（`activityChanged`）、Agent 运行流式事件（`agentRunEvent`）、任务互动计数（`taskEngagementChanged`）、工作区组织变化（`workspaceOrgChanged`）、Inbox 通知变化（`inboxChanged`，仅当前用户）。
- 任务状态迁移还可通过旧版 `WORKING_PLANE_TASK_HOOK_URLS` 配置外部 HTTP webhook（旧格式、无签名）；新版统一出站 Webhook v2（端点管理 / HMAC-SHA256 签名 / 投递日志 / 重试 / 重放 / 过滤）见 [webhooks.md](./webhooks.md)，由 `server/index.ts` 的进程内定时器按 `WORKING_PLANE_WEBHOOK_RETRY_INTERVAL_MS` 扫描重试。

## 8. Agent Runtime（服务端 Mastra）

- 代码位于 `server/agent/`：`config.ts`（角色模板与模型配置）、`context.ts`（上下文装配）、`runtime.ts`（Mastra 运行）、`pipeline.ts`（Team 流水线）、`team.ts`（`Task.team` 映射）、`mcp.ts`（Mastra MCPServer）、`tools.ts`（工作区限域工具与本地 CLI 转发）。
- 角色：`plan`、`coding`、`test`、`reviewer`、`research`；默认流水线 `plan → coding → test → reviewer`，可按 `Task.team` 或显式 `roles` 指定。
- 写回：plan / test / research → Memo；coding → Memo + 自动汇总的 Submission；reviewer → `detail` Review（解析「评分：X/5」，无法解析回退 3 分）。
- 模型配置集中在服务端：根目录 `config.yml`（或 `config.yaml`，示例见 `config.example.yml`）声明 `providers` / `models` / `defaultModel` / `roles`，支持多模型按角色分配（`plan / coding / test / reviewer / research`）与自定义 OpenAI 兼容端点（`baseUrl` + `apiKeyEnv`）。优先级：`Task.team.modelId` > 角色环境变量 `WORKING_PLANE_AGENT_MODEL_<ROLE>` > 全局 `WORKING_PLANE_AGENT_MODEL` > `roles.<role>` > `defaultModel` > 内置默认模型；旧版 `model-config.txt` 仍兼容。`server/agent/config.ts` 集中声明角色模板与内置默认模型，`server/agent/modelConfig.ts` 负责加载配置并把自定义端点解析为 Mastra 模型配置。**浏览器构建产物不包含模型密钥**，`config.yml` / `config.yaml` / `model-config.txt` 均被 `.gitignore` 忽略，不要提交任何密钥。
- Chat 视图（项目 Chat 页签）通过 GraphQL `agentRoles` / `runAgent` / `runTeamPipeline` / `cancelAgentRun` / `agentRunEvent` / `agentRuns` 驱动，展示流式消息、关联任务卡与 Terminal / Logs；可选专家助手（`expertId`，见 [专家与助手](./expert-assistants.md)）。
- 专家运行时（`server/experts.ts` / `server/agent/expertRuntime.ts`）：`runAgent` / `runPlanAgent` / `runTeamPipeline` 支持可选 `expertId`；在解析基础角色后按专家配置收窄工具 / 审批、追加 Job / skills 提示并覆盖模型（受 allowlist 校验），`AgentRunRecord` 写入 `expertId` / `expertName`；静态模板位于 `server/expertTemplates.ts`。
- 长期记忆（`server/agentMemory.ts`）：运行时在 `expert` 合并之后、创建 Mastra Agent 前收集启用记忆并按任务可见性过滤，将常驻规则与关键词匹配的 Background / Lessons / Done 以预算裁剪后追加到 instructions；新增只读工具 `read_memory / search_memory`；模型无记忆写工具。
- 生命周期与可观测（详见 `docs/agent-run-lifecycle.md`）：`server/agent/lifecycle.ts` 定义统一状态机（queued / running / waiting_approval / waiting_input / completed / failed / cancelled）；`runs.ts` 记录迁移历史 `transitions[]`、失败分类/脱敏摘要、重试关系 `previousRunId` 与 `orphanedAt`；`events.ts` + `eventStore.ts` 为非 delta 事件分配 run 内 `seq` 并持久化到 `agent-run-events.json`，支持 `agentRunEvent(taskId, runId, afterSeq)` / `agentRunEvents(runId, afterSeq)` 重连重放与 `resync` 控制事件；事件带 `activityType(thought|action|response|elicitation|error)` 与 `message`，并通过 `requestAgentInput / submitAgentInput` 支持 Needs Input 等待与回复续跑；`failure.ts` 负责失败分类与脱敏；运行时包装工具 execute 发出 tool/approval/step 事件；服务启动时 `server/index.ts` 对全部已注册工作区执行孤儿运行清理（非终态 → failed + server_restart + orphanedAt）。GraphQL 新增 `agentRun` / `agentRunList` / `agentRunTrace(limit)` / `retryAgentRun`，前端项目页新增「Runs 运行」面板（列表筛选、详情迁移时间线、Trace、取消/重试、打开任务/项目）。

## 9. MCP 通道

| 通道 | 端点 | 说明 |
| --- | --- | --- |
| Apollo MCP Server | `http://127.0.0.1:8001/mcp`（Streamable HTTP） | 独立进程 `apollo-mcp-server-v2.1.0 mcp/apollo-mcp.yaml`；读取 `mcp/operations/*.graphql`，把任务 / 提案 / 活动 / Agent 操作暴露成工具；通过 `WORKING_PLANE_AGENT_TOKEN` 注入 Bearer Token |
| 服务端 Agent MCP（Mastra） | `POST /agent-mcp`（同一 Node 进程） | 工具：`ask_plan_agent`、`ask_coding_agent`、`ask_test_agent`、`ask_reviewer_agent`、`ask_research_agent`、`run_team_pipeline`；需要 `TASKS_WRITE + ACTIVITY_WRITE` 与任务可见性 |

RAG 知识检索（LightRAG）相关 MCP 工具：`RagStatus` / `RagSearch`（需 `TASKS_READ`）、`RagSync`（Human 需工作区所有者/管理员；Agent Token 需 `WORKSPACE_WRITE`）；服务端 Agent 的 `coding / test / reviewer / research` 角色新增只读工具 `search_knowledge`。

站内固定内容（Markdown 上下文拷贝）：`GET /content`（工作区内容索引）与 `GET /content/<kind>/<id>`（`task / proposal / research / document / stage / reference`）返回稳定 Markdown，按当前请求 origin 动态拼接链接并需要 Cookie / Agent Token 鉴权；References 新增 `clipReference`（MCP `ClipReference`）抓取网页正文保存为 `<dataDir>/ReferenceContent/<id>.md` 快照，快照元数据写入 `references.json` 的 `snapshot` 字段（`contentUrl` 为动态地址）。详见 [content.md](./content.md)。

详见 [`mcp/README.md`](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/mcp/README.md) 与 [Agent 接入指南](./agent-guide.md)。

## 10. 部署

- `pnpm build`：`tsc -b && vite build` → `dist/`；esbuild 打包 `server/index.ts` → `dist-server/index.mjs`。
- `pnpm start`：单端口同时托管静态前端、GraphQL HTTP、WebSocket 与 `/health`；默认 `HOST=127.0.0.1`、`PORT=4000`。
- 环境变量：`PORT`、`HOST`、`WORKING_PLANE_ROOT`、`WORKING_PLANE_DATA_DIR`、`WORKING_PLANE_DIST`、`REDIS_URL`、`WORKING_PLANE_TASK_HOOK_URLS`（旧版 task hook）、Webhook v2 相关 `WORKING_PLANE_WEBHOOK_TIMEOUT_MS` / `WORKING_PLANE_WEBHOOK_MAX_CONCURRENT` / `WORKING_PLANE_WEBHOOK_DELIVERY_MAX_RECORDS` / `WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS` / `WORKING_PLANE_WEBHOOK_MAX_ATTEMPTS` / `WORKING_PLANE_WEBHOOK_RETRY_INTERVAL_MS`、只读分享限流 `WORKING_PLANE_SHARE_RATE_LIMIT_MAX` / `WORKING_PLANE_SHARE_RATE_LIMIT_WINDOW_MS`、`WORKING_PLANE_INSTANCE_OWNER`、`WORKING_PLANE_MODEL_CONFIG`、`WORKING_PLANE_AGENT_MODEL`、`WORKING_PLANE_AGENT_MODEL_<ROLE>`、RAG 相关 `WORKING_PLANE_RAG_ENABLED` / `LIGHTRAG_BASE_URL` / `LIGHTRAG_API_KEY` / `WORKING_PLANE_RAG_QUERY_TIMEOUT_MS` 等。
- Docker：多阶段 `Dockerfile`（Node 24 Alpine），需持久化 `/data` 与 `/home/app/.agentworking-plane`，健康检查 `GET /health`。
- 私有数据目录 `~/.agentworking-plane/` 保存账号、会话、工作区注册表、Agent Token 等；多实例部署需共享该目录并设置相同 `REDIS_URL`。

## 11. 已知边界

- 跨实例写同一工作区 JSON 无分布式锁；写入队列为单进程串行。
- `mcp/schema.graphql` 与 `mcp/operations/*.graphql` 为静态文件，schema 变更后需要重新生成并检查。
- Agent Token 绑定单个工作区并按住户授予的 Scope 授权；Token 管理与成员管理为 Human 专属。
- 模型密钥只由服务端读取；`config.yml` / `config.yaml` / `model-config.txt` 已被 `.gitignore` 忽略，Docker / 服务器部署请通过环境变量注入（或挂载未入库的配置文件并用 `WORKING_PLANE_MODEL_CONFIG` 指定路径）。
- 站点生成物 `site/dist`、`docs/api` 不入库；gh-pages 分支由 GitHub Actions 在 push `main` 时自动发布。

## 12. 容量与并发假设（Scale & Concurrency Assumptions）

> 完整测试计划（仅计划，尚未执行）：[docs/stress-test-plan.md](./stress-test-plan.md)。

### 12.1 定位与已验证边界

- 本系统不是电商式高并发场景；真实压力主要来自 **长连接订阅扇出、Agent 突发/重试、后台周期扫描、单进程文件写队列、GraphQL 聚合/列表查询**。
- **最可能的真正首要瓶颈（外部评审判断，待压测验证）**：后端 **Agent 池在批量自动委派执行任务卡时，对外部模型/工具服务商的并发调用链路**——同时具备长延迟、限流、超时、计费、非幂等副作用与重试风暴特征。内部 GraphQL / WS / 文件写队列通常不是最先撑不住的地方。队列能解决背压、并发上限、削峰、重试隔离与故障隔离，但不减少总调用次数，也不能替代幂等、超时与成本治理；相关语义见 §12.4。
- **已验证**：单用户 / 极少数成员（dogfooding，已承载本项目自身 177+ 任务）的日常流程、任务生命周期、评审流转、文档与任务联动。
- **未验证**：多成员权限隔离的真实对抗、多人同时编辑 / 认领的冲突频率、长周期数据量增长下的查询与订阅性能、Agent 异常/重试风暴下的稳定性；**尚未经过多团队生产验证**。

### 12.2 当前运行时假设

| 组件 | 当前假设 / 边界 | 已知风险 |
| --- | --- | --- |
| 实例拓扑 | 默认单实例 Node 进程（单端口同时提供静态前端、GraphQL HTTP、WS 与 `/health`） | 多实例跨实例写同一工作区 JSON 无分布式锁 |
| 数据存储 | 每工作区独立文件存储：JSON 索引 + Markdown 正文；单进程 `enqueue` 串行写 + 原子 rename | 多人并发写时写队列等待/文件增长；大 JSON 全量重写；跨实例共享目录无写锁 |
| 实时同步 | 默认进程内 PubSub；设置 `REDIS_URL` 后可切 Redis PubSub | 订阅过滤在内存中匹配；每客户端一条 WebSocket；重连风暴/事件广播扇出消耗 CPU/内存 |
| Agent 运行 | 服务端 Mastra 运行时 + 外部 Agent（MCP / API Token）；运行事件 `seq` 持久化并支持 `afterSeq` 重放；自动委派批量执行会并发调用外部模型/工具服务商 | **外部 provider 调用链路（首要嫌疑）**：长延迟、429 限流、超时、计费、非幂等副作用、重试放大；排队等待 vs 30 分钟认领租约、结果写回冲突、Inbox/审计/事件文件增长（详见 §12.4） |
| 后台任务 | 同进程定时/周期扫描（认领超时释放、Automations、里程碑/派生、Inbox 等） | 数据量增长后可能全表扫描或与写请求争抢写队列 |
| 可观测性 | `/health`、审计日志、用量账本、Agent Run 事件/记录 | 尚缺 WS 连接/订阅数、广播耗时、resolver 慢查询、写队列等待、后台 tick 耗时等统一指标 |

### 12.3 按证据演进（触发条件，避免过早分布式）

| 触发证据 | 演进方向 |
| --- | --- |
| 需要多实例部署且跨实例订阅送达 | 启用并验证 `REDIS_URL` PubSub；补充实例间一致性边界说明 |
| 并发写导致写队列等待持续升高、冲突/损坏风险或文件过大造成慢写 | 先抽存储适配层，按工作区迁移到 SQLite 或 PostgreSQL（保留导出/备份） |
| 订阅过滤在大量订阅/事件下 CPU 线性恶化 | 按 workspace / 任务 / 项目 / 事件类型建立订阅索引 |
| D2/D3 数据量下列表/聚合查询显著劣化 | 定位 N+1 与全量读取，引入 DataLoader、预聚合/分页 |
| 后台 tick 随数据量变慢或挤占写队列 | 增量扫描（时间戳/游标）或独立任务执行 |
| 外部 provider 429/5xx/超时/重试放大成为主要错误源 | 调度器限流（全局 / 按 provider-model / 按 workspace / 按成员或 Agent 配额）、令牌桶 RPM/TPM 并尊重 `Retry-After`、退避+jitter、错误分类、幂等与租约语义（§12.4） |
| 自动委派批量排队导致误释放/重复认领 | 排队状态与执行租约分离（`queued` / `dispatch_pending`），执行租约独立 lease + 心跳 |
| 单实例 Worker 池无法满足并发/可靠性（多实例、跨机调度或崩溃恢复压力出现） | 先考虑持久化 Job 表/日志 + 单进程 Worker 池；证据充分后再考虑 Redis/BullMQ 或数据库 Job 表（如 Postgres `SKIP LOCKED`） |
| Agent 突发/重试造成 Inbox/审计/事件激增 | 限流、幂等键、去重与保留上限、backpressure |

**原则**：先补齐可观测指标与可复现合成负载基线，再按瓶颈迁移；当前阶段不为了“未来高并发”预先引入消息队列、分片或多写架构。详细场景、指标与执行阶段（S0–S9 / P0–P5）见 [stress-test-plan.md](./stress-test-plan.md)。

### 12.4 后端 Agent 池与外部 Provider 限流/幂等/租约语义（外部评审要点，仅文档化）

> 本节仅记录外部评审提出的措施与术语，供后续独立任务卡设计与评估；**不是实施方案**，本阶段不新增代码、不拆任务、不执行压测。

为什么会成为首要压力源：自动委派批量执行时，每个任务都要与外部模型/工具服务商交互，链路同时具备**长延迟、限流、超时、计费、非幂等副作用、重试风暴**等特征；队列本身只提供背压/并发上限/削峰/重试隔离/故障隔离，不减少总调用次数。

**待评估的最小语义要点**：

1. **自动委派 → 入队**：持久化 Job（应包含 `runId` / `taskId` / `workspaceId` / `agentProfile` / `priority` / `idempotencyKey` / `attempt` / `queuedAt` / `visibilityTimeout` 等要素）；排队期间 Task Card 应体现排队状态（如 `queued` / `dispatch_pending`），**不要直接占用“30 分钟认领超时”的执行租约**，避免排队久了被误释放/重复认领。
2. **调度器 / Worker 池**：同时限制全局并发、按 provider/model 并发、按 workspace 并发、按成员/Agent 配额；令牌桶 / RPM / TPM 限流并尊重 `Retry-After`；退避 + jitter；区分 429、5xx、超时、认证失败、内容/工具失败；单次执行有独立 lease + 心跳续租，取消信号可传播到外部请求。
3. **执行器调用外部服务商**：连接 / 首包 / 总超时；流式中断处理；每次 attempt 有幂等键，避免重复提交活动、重复写结果、重复扣费；失败分流到 `waiting_retry` / `failed` / `dead_letter`，不无限重试。
4. **结果写回工作平面**：幂等提交结果与 Activity；事件批量/受控推送，避免 Worker 池打爆进程内 PubSub 与文件写队列；DLQ + 人工 Triage；保留最后错误与 attempt 轨迹。
5. **避免踩坑**：认领超时只覆盖执行租约（排队时间不触发误释放）；“多实例化模型”不等于无限并发，Agent 池实例数应 ≤ 外部 provider 允许并发，否则 429 只是从入口挪到出口并放大重试；队列持久化不要过早分布式——当前单实例 + `dataDir` 阶段先以持久化 Job 表/日志（SQLite / JSONL / WAL 等）与单进程 Worker 池为候选，多实例/跨机调度/崩溃恢复压力出现后再评估 Redis、BullMQ 或数据库 Job 表（如 Postgres `SKIP LOCKED`）。
6. **降低外部交互次数**（队列只平滑不降本）：会话/上下文复用、批量提交、结果缓存、避免无意义轮询、合并连续任务状态写回。
7. **可观测指标**：队列深度、排队等待 P50/P95、in-flight、每 provider 的 429/5xx 率、重试次数与重试放大、租约过期数、DLQ 大小、端到端延迟拆解（排队 / 模型 / 工具 / 写回）；对应压测计划 S5 的外部 mock provider 故障注入见 [stress-test-plan.md §6.1](./stress-test-plan.md)。
