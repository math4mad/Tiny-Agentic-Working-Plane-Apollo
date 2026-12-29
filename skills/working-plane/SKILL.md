---
name: working-plane
description: Operate the Working Plane B/S workspace (task cards, Team roles, projects, memos, submissions, reviews) through Apollo MCP Server tools or the GraphQL endpoint using an Agent API Token.
---

# Working Plane Agent Skill

Working Plane is a Human + Agent collaborative workspace. You interact with it through **Apollo MCP Server** (preferred) or directly through the **GraphQL HTTP endpoint**, using an **Agent API Token** (`wp_agent_...`) provided by a Human user.

## 1. Connection

### Local vs Remote agents
- `127.0.0.1` / `localhost` endpoints below only work for an Agent running on the **same machine** as the Working Plane server.
- A **remote Agent** (another machine over Tailscale / LAN / public URL) must use the Working Plane service's external origin (e.g. `https://<host>.ts.net:8443`, configured by `WORKING_PLANE_PUBLIC_URL` on the server):
  - GraphQL: `https://<external-origin>/graphql`
  - In-app MCP (Streamable HTTP, `ask_*_agent` / `run_team_pipeline`): `https://<external-origin>/agent-mcp`
  - Header for both: `Authorization: Bearer wp_agent_...`
- The Apollo MCP Server (`http://127.0.0.1:8001/mcp`) only listens on the server host by default. Remote Agents either call the remote GraphQL endpoint directly or ask the Human to expose port `8001` with `tailscale serve` and use the resulting HTTPS `/mcp` endpoint.
- Remote Agents cannot read/write server-local paths such as `.agentworkingplane/Stage` or `.agentworkingplane/Research`; use GraphQL `createResearch` / `uploadAttachment(kind: stage|research)` instead.

### MCP (preferred, local Agent)
- Endpoint: `http://127.0.0.1:8001/mcp` (Streamable HTTP), configured by `mcp/apollo-mcp.yaml`.
- The MCP server must be started with `WORKING_PLANE_AGENT_TOKEN` set to your `wp_agent_...` token; your MCP client then connects to the endpoint above.
- Tools become available automatically from `mcp/operations/*.graphql`.

### Direct GraphQL
- Endpoint: `http://127.0.0.1:4000/graphql` (local) or `https://<external-origin>/graphql` (remote)
- Header: `Authorization: Bearer wp_agent_...`
- Example:
  ```bash
  curl -s http://127.0.0.1:4000/graphql \
    -H 'content-type: application/json' \
    -H 'authorization: Bearer wp_agent_...' \
    -d '{"query":"{ workspaceOrg { workspaceId name areas { id name } projects { id name } } }"}'
  ```
- Agent tokens cannot create workspaces or issue/revoke tokens; ask the Human owner for those.

## 2. Token Scope & Workspace Binding

- The token is bound to a single **workspace** (`workspaceId`). All operations only see that workspace's data.
- Scopes (missing scope yields `FORBIDDEN` with `extensions.requiredScope`):
  - `TASKS_READ` — list/get tasks, `taskChanged` subscription, saved views read, `taskAgentSession`
  - `TASKS_WRITE` — create/update/claim/release/delete tasks, saved views CRUD
  - `ACTIVITY_READ` — read memos/submissions/reviews/acceptances and their bodies
  - `ACTIVITY_WRITE` — create/update memo, submission, review, submit task acceptance, delete activity
  - `WORKSPACE_READ` — workspace organization, context map, research, users, project milestones/updates
  - `WORKSPACE_WRITE` — create Area / Project, research reports, milestone/project update CRUD
  - `REPO_READ` — read-only Stage (`.agentworkingplane/Stage/*.md`) / README / Git information

## 3. Core Concepts

- **Area / Project**: `ListWorkspaceOrg` returns `workspaceId`, `name`, `areas`, `projects`. New projects are created with `CreateProject` (optional `areaId`).
- **Task card**: has `id`, `title`, `notes` (context + acceptance criteria), `bucket` (`inbox | today | anytime | someday | pending`), `status` (`open | in_progress | review | completed`; boards map them to To do / In progress / **Review** / Done), `priority` (`high | medium | low`), `dueDate` (`YYYY-MM-DD` or null), `tags`, `projectId`, `parentId` (linked parent / sub-card parent task id or null), `milestoneId`, `delegate` (`{ kind: agent | expert, id, name, modelId }`, 与 Human `assigneeId` 分离), `assigneeId`, `reporterId`, `team`, `blockedBy`, `visibility` (`workspace | private`), `version`, `updatedAt`, `claimedBy`, `blockers`. Linked cards (`parentId`) are grouped as expandable wallet-style stacks on boards / proposals.
- **Team roles**: `team: [{ role, assignee, kind, modelId }]` — typical roles `plan`, `worker`, `reviewer`; `kind` is `human` or `agent`; `modelId` is for agents (free text). A task can be created with its task card and Team config in **one** `CreateTask` call.
- **Visibility**:
  - `workspace` (default): visible to all workspace members.
  - `private`: only visible to reporter / assignee / claimer / `visibleUserIds` / matching Team assignee.
  - Agent-created tasks default to `workspace`; an Agent can only see private tasks it is a participant of (usually avoid private for shared agent work unless explicitly shared).
- **Optimistic concurrency**: tasks have `version`. When calling `UpdateTask`, first `GetTask` and pass `expectedVersion: task.version`. On `任务版本冲突` re-fetch, re-merge, retry.
- **Claiming**: `ClaimTask(id)` claims for the current principal; other principals cannot claim an active claim. Claims expire after 30 minutes of inactivity; `ReleaseTask(id)` releases your own claim. **Claiming an `open` task automatically moves it to `in_progress` (`todo->doing`)** and emits a `task:status-changed` hook event (`reason: "claim"`, `transition: "todo->doing"`). When an Agent claims a task, the server also appends a receipt Submission record (actor / machine / note) to the task activity.
- **Review handoff**: when an Agent finishes work, submit the task for human review by setting `status: review` — use MCP `SubmitTaskForReview(id, expectedVersion)` or `UpdateTask(status: "review")`. The board shows a dedicated **Review** column, and the transition `in_progress -> review` emits `task:status-changed` with `transition: "doing->review"` (`reason: "update"`). **Workflow guardrail**: an Agent entering `review` must already have a Memo or non-empty Submission created after the current attempt started (claim / entering `in_progress`); otherwise the call fails with `EVIDENCE_REQUIRED`. Only a **Human** can complete a task (`review -> completed`); Agent attempts fail with `FORBIDDEN_STATUS_TRANSITION`, and skipping states fails with `INVALID_STATUS_TRANSITION` (`extensions.allowedTargets` lists legal targets).
- **Task status hooks**: subscribe to GraphQL `taskStatusChanged(projectId, from, to, reason)` over WebSocket (e.g. `from: open, to: in_progress, reason: "claim"` for `todo->doing`, or `from: in_progress, to: review` for `doing->review`), or configure server env `WORKING_PLANE_TASK_HOOK_URLS` (comma-separated HTTP endpoints) to receive the same event as a JSON webhook POST (`x-working-plane-event: task:status-changed`).
- **Dependencies**: `blockedBy: [taskId]` is stored; `blockers` is computed dynamically (number of unfinished prerequisites). Complete prerequisites with `UpdateTask` status `completed`.
- **Saved Views（自定义视图）**: 保存筛选/分组/排序/展示配置；`ListSavedViews(projectId?)` + `CreateSavedView` / `UpdateSavedView` / `DeleteSavedView`；`scope: workspace | project`，`isShared` 共享视图对所有成员可见，否则仅 owner；筛选支持 statuses/priorities/buckets/assigneeId/projectId/proposalId/milestoneId/tag/visibility/due/blocked/query；流程排序由服务端领域函数统一计算，前端 URL `f/g/s/layout` 同步。
- **Milestones & Project Updates（里程碑与项目健康）**: `Task.milestoneId` 关联同项目里程碑；`ProjectMilestones(projectId)` 返回每个里程碑实时进度（total/todo/inProgress/review/done/percent）；`CreateMilestone` / `UpdateMilestone`（`expectedVersion`）/ `DeleteMilestone`；`ListProjectUpdates(projectId)` / `CreateProjectUpdate`（`health: on_track | at_risk | off_track` + Markdown `body`）/ `UpdateProjectUpdate` / `DeleteProjectUpdate`。需 `WORKSPACE_READ / WORKSPACE_WRITE`（里程碑、更新写操作）。
- **Task acceptance（独立审查 / 验收）**: Task 字段 `reviewStatus`（`pending | approved | changes_requested`）、`reviewedBy`（Actor）、`reviewedAt`、`reviewCommit` 与任务生命周期 `status` 分离；独立记录 `TaskAcceptance`（`conclusion`、`comment`、`evidence`、`commit`、`reviewer`、`createdAt`）存于 `task-activity.json` 的 `acceptances[]`，不会混入普通评论。仅 `status=review` 的任务可提交：`SubmitTaskAcceptance(input: { taskId, conclusion: "approved" | "changes_requested", comment?, evidence?, commit? })`（需 `TASKS_WRITE + ACTIVITY_WRITE`），提交后更新任务验收字段并自动写入底部时间轴（如「审查通过 · pi-worker · commit 58fe8b5」）。读取用 `GetTaskAcceptances(taskId)` 或 `GetActivity` 的 `acceptances`。普通评论仍用 `CreateReview`。
- **Project cycles（Plane P1-1a）**: 项目级时间盒 Cycle（`<dataDir>/cycles.json`，`id / projectId / title / description / startDate? / endDate? / status(draft|active|completed) / leadId? / version`）；起止日期必须同时填写或同时留空且 start ≤ end；`leadId` 必须是工作区成员；`Task.cycleId`（同项目、最多一个，已完成周期不可分配，任务换项目自动清空）；进度实时派生 `total / todo / inProgress / review / done / percent`（按查看者 `canViewTask` 过滤 private 任务，不存冗余计数）；`completeCycle(id, migrateToCycleId?, expectedVersion?)` 默认保留全部任务在原周期，传 `migrateToCycleId` 时仅把未完成任务迁移到同项目另一个未完成周期（已完成任务保留）；`deleteCycle` 解除任务 cycleId 并递增任务 version；GraphQL `projectCycles(projectId)` / `cycle(id)`（`WORKSPACE_READ` + 项目可见性）、`createCycle` / `updateCycle(expectedVersion)` / `deleteCycle` / `completeCycle`（`WORKSPACE_WRITE` + 项目可见性；审计 `cycle.created/updated/completed/deleted`）；MCP `ProjectCycles / GetCycle / CreateCycle / UpdateCycle / DeleteCycle / CompleteCycle`，Task 相关 MCP 选择集含 `cycleId`。当前无周期管理前端 UI。详见 `docs/cycles.md`。
- **Project modules（Plane P1-1b）**: 项目交付模块 Module（`<dataDir>/modules.json`，`id / projectId / title / description / leadId? / memberIds[] / status(planned|in_progress|paused|completed) / startDate? / targetDate? / version`）；标题项目内唯一（忽略大小写）；负责人与成员必须是工作区成员；起止日期必须同时填写或同时留空且 start ≤ target；`Task.moduleIds`（可多个、同项目校验、任务换项目自动清空、删除模块自动移除）；模块进度实时派生 `total / todo / inProgress / review / done / percent`（按查看者 `canViewTask` 过滤 private 任务，不存冗余计数）；`deleteModule` 从任务 `moduleIds` 移除并递增任务 version；GraphQL `projectModules(projectId)` / `module(id)`（`WORKSPACE_READ` + 项目可见性）、`createModule` / `updateModule(expectedVersion)` / `deleteModule`（`WORKSPACE_WRITE` + 项目可见性；审计 `module.created/updated/deleted`）；MCP `ProjectModules / GetModule / CreateModule / UpdateModule / DeleteModule`，Task 相关 MCP 选择集含 `moduleIds`；SavedView 支持 `filters.cycleId / filters.moduleId`（含 `none`）与 `groupBy: cycle | module`；项目页「模块」页签支持模块 CRUD 状态/进度与任务归属。详见 `docs/modules.md`。
- **Task types & project custom fields（Plane P1-2a）**: 项目级 TaskType（`<dataDir>/task-types.json`，`id / projectId / name(项目内唯一) / icon / color / isDefault(同项目最多一个) / version`）与 ProjectCustomField（`<dataDir>/project-custom-fields.json`，`name(项目内唯一) / type(text|number|date|select|multi_select|boolean|member|url) / options / required / defaultValue / appliesToTypeIds[] / version`）；`Task.typeId`（同项目；create 未传时自动套用项目默认类型）与 `Task.customFields`（JSON 字段 id → 值，旧任务归一化为 `{}`）；默认值回填、必填/类型/成员/URL/选项校验统一在 `createTask / updateTask / batchUpdateTasks` resolver（含 Agent Token）执行，仅触及 `typeId/customFields/projectId` 时完整校验（旧任务只改标题不受新必填字段阻塞）；换项目且未显式传值时清空 typeId/customFields；删除 TaskType 清空任务 typeId 与字段 appliesToTypeIds；删除字段清理任务 customFields 键；GraphQL `projectTaskTypes(projectId)` / `taskType(id)` / `projectCustomFields(projectId)` / `projectCustomField(id)`（`WORKSPACE_READ` + 项目可见性）、`createTaskType` / `updateTaskType(expectedVersion)` / `deleteTaskType` / `createProjectCustomField` / `updateProjectCustomField(expectedVersion)` / `deleteProjectCustomField`（`WORKSPACE_WRITE` + 项目可见性；审计 `task_type.* / custom_field.*`）；MCP `ProjectTaskTypes / GetTaskType / CreateTaskType / UpdateTaskType / DeleteTaskType / ProjectCustomFields / GetProjectCustomField / CreateProjectCustomField / UpdateProjectCustomField / DeleteProjectCustomField`；Task MCP 选择集含 `typeId / customFields`。前端：TaskFormDialog / TaskDetail / TaskRow / 看板动态渲染任务类型与自定义字段（必填前端提示，服务端最终校验），Overview「任务类型、自定义字段与估算」配置区可切换估算系统并管理类型/字段。可选 Estimate（P1-2b）：项目级 `estimateSystem: none|points|categories|time`（存于 Project，默认 `none` 关闭）；`Task.estimate: String?`（不强制填写；空值清空；none 拒绝非空；points 为正数，categories/time 为 ≤40 字符短文本；换项目未显式传值时清空）；create/update/batch/Agent Token 统一校验；GraphQL `updateProjectEstimateSystem(projectId, estimateSystem)`（`WORKSPACE_WRITE`；审计 `project.estimate_system_updated`），`CreateProjectInput.estimateSystem`；MCP `UpdateProjectEstimateSystem`，Task 选择集含 `estimate`。详见 `docs/custom-fields.md`。
- **Reusable Skills（Plane P1-3a）**: 工作区 Skills 库（`<dataDir>/skills.json`，`id / workspaceId / projectId? / name(工作区内唯一) / description / instructions(Markdown) / enabled / version / createdBy / createdAt / updatedAt`）；`projectId=null` 表示工作区级，否则仅对指定项目生效；读取需 `TASKS_READ`（成员与 Agent 可读；Agent `allowedProjectIds` 限制项目专属 Skill），写入需 Human owner/admin 或带 `WORKSPACE_WRITE` 的 Agent（成员与只读 Token 拒绝）；`updateSkill / setSkillEnabled` 支持 `expectedVersion`，启停幂等；审计 `skill.created/updated/enabled/disabled/deleted`（不含 instructions 全文）；`Expert.skillIds[]`（最多 20、同工作区存在、新增绑定必须已启用；已有绑定在更新其他字段时保留；删除 Skill 自动从专家引用移除并递增专家 version）；运行时注入顺序固定为 基础角色 / Expert Job → Skills → Agent guidance → Memory（`composeAgentInstructions`），仅当指定 `expertId` 时按 Expert.skillIds 顺序注入已启用且适用于当前项目的 Skills（`buildSkillPromptSection` 默认预算 12000 字符，超限截断标记 `[truncated]`）；运行记录保存 `skillIds / skillVersions`（不含 instructions 全文）；GraphQL `skills(projectId?)` / `skill(id)` / `createSkill` / `updateSkill` / `setSkillEnabled` / `deleteSkill`，Expert GraphQL `skillIds`；MCP `ListSkills / GetSkill / CreateSkill / UpdateSkill / SetSkillEnabled / DeleteSkill`，Expert MCP 选择集含 `skillIds`。设置页 Skills 管理 UI 留待后续。详见 `docs/skills.md`。
- **Agent activity / Needs Input、trigger & budget（Plane P1-3b）**: `AgentRunEvent` 新增 `activityType(thought|action|response|elicitation|error)`（显式或按 type 推导）与 `message`（≤2000 短消息），持久化事件兼容旧记录推导并保持 `seq/afterSeq` 重放；GraphQL Query `agentRunEvents(runId, afterSeq)`；Mutation `requestAgentInput(runId, prompt)`（仅 running → waiting_input，写 elicitation 事件）、`submitAgentInput(runId, input)`（仅 waiting_input，写 waiting_resumed 事件，旧 run cancelled reason `needs_input_answered`，以 `[Needs Input 回复]` 启动新 run 并 `previousRunId` 关联）；`TaskAgentSession.events` 供任务详情侧边栏活动流展示与 Needs Input 回复续跑；Automation task_event 新增 `comment_mention`（评论 @ 至少一个 Agent）与 `assigned_to_agent`（delegate 非空），事件带 `actorKind`，Agent 触发事件一律跳过（防循环），触发审计 `automation.task_event_triggered`；Expert 与 Agent Token 新增 `monthlyTokenBudget / monthlyCostBudgetUsd` 月度软上限（usage ledger 记录 `expertId / agentId` 归集；≥80% warning、≥100% 暂停新运行抛出 `预算保护`；Inbox kind `agent_budget_alert` 通知 owner/admin；审计 `agent_budget.warning|exceeded`；Agent Token 预算由 `updateAgentTokenBudget` 管理）；MCP connector 新增 `credentialPolicy(none|expert|trigger_user)` 与只保存变量名的 `credentialEnvVar`（不满足策略/env 缺失时跳过工具）。详见 `docs/agent-activity-budgets.md`。
- **Config as code（Plane P1-4）**: 项目配置包 `workingplane.yaml` / JSON（`schemaVersion: 1` / `kind: workingplane.project-config`）包含项目元信息与 estimateSystem、workflow（状态展示映射 / 自动完成规则）、项目 Agent guidance、项目 SavedView（仅可移植筛选）、项目相关 Triage 规则（`@project` 哨兵、Expert 按名称引用）、Automation 定义（webhook secret 不导出，仅 `requiresSecret: true`）、工作区/项目 Skill、全部 Expert（skillRefs 按名称、不含模型密钥）、内置 Task 模板参考与可选 starterTasks；GraphQL `exportProjectConfig(projectId)`（`WORKSPACE_READ` + 项目可见）与 `importProjectConfig(projectId, payload, dryRun, conflictPolicy skip|merge|overwrite)`（仅 Human owner/admin；dry-run 计划预览、schema/敏感字段/引用校验、webhook Automation 跳过并警告、幂等、不修改/删除运行时任务与活动、starter tasks 仅创建缺失标题）；敏感字段（password / secret / token / apiKey 等）显式拒绝导出与导入；MCP `ExportProjectConfig`（`WORKSPACE_READ`）与 `ImportProjectConfig`（仅 Human）；CLI `node scripts/project-config.mjs export|import ...`；审计 `project_config.*`。详见 `docs/project-config.md`。
- **外部 Intake Form（Plane P1-5a）**: 项目级外部表单（`<dataDir>/intake-forms.json`：`projectId / token / title / description / fields[] / enabled / turnstileRequired / version / submitCount`）；公开 `GET /intake/<token>`（HTML 表单或 `?format=json` 脱敏元数据；禁用/无效/轮换/删除统一 404）与 `POST /intake/<token>`（JSON 或 urlencoded；创建 `origin=form` 任务，按项目 `triageEnabled` 与 Triage 规则应用并进入 `pending`；公开响应不返回内部 id）；防滥用：token+IP 限流 429、请求体大小 413、蜜罐字段、可选 Turnstile；Inbox `intake_form_submitted` 通知 owner/admin 与规则指派负责人；GraphQL/MCP `intakeForms / intakeForm / createIntakeForm / updateIntakeForm / deleteIntakeForm / rotateIntakeFormToken`（仅 Human owner/admin；远程 MCP Human-only）；审计 `intake_form.*` 与 `triage.rules_applied`。详见 `docs/intake-forms.md`。
- **Read-only share links（Plane P0-3a）**: 工作区 owner/admin 可为 Project 或 SavedView 创建只读分享链接：`<dataDir>/share-links.json`，字段 `id / workspaceId / resourceKind(project|saved_view) / resourceId / token / expiresAt? / revokedAt? / createdAt / createdBy / lastViewedAt? / viewCount`；token 为 24 字节高熵随机 base64url（32 字符），可轮换（旧 token 立即失效）与撤销（幂等；撤销后不可轮换）；过期 / 撤销 / 非法 token 在公开端点统一 404。GraphQL `shareLinks(resourceKind?, resourceId?)`、`createShareLink(input: { resourceKind, resourceId, expiresAt? })`、`revokeShareLink(id)`、`rotateShareLinkToken(id)`（仅 Human owner/admin；成员 / Agent Token `FORBIDDEN`；`ShareLink.active` 派生）。公开端点 `GET /share/<token>`（无需 Cookie / Token，不经过 GraphQL 鉴权）：默认 HTML（Board/List 简版，`?layout=board|list`），`?format=json|csv|markdown|md`，`HEAD` 支持；仅输出任务标题 / 状态 / 优先级 / 截止日 / 标签 / 里程碑标题 / 负责人显示名，**永不输出** private 任务、notes、Memo/Submission/Review/Acceptance、TaskComment、附件、Agent 运行、用户名 / 邮箱、workspaceId / 内部 id、token 回显；SavedView 先强制排除 private 再应用保存筛选；响应带 `Cache-Control: no-store`、`X-Robots-Tag: noindex, nofollow`、`Referrer-Policy: no-referrer`，HTML 带严格 CSP；按客户端 IP 限流（`WORKING_PLANE_SHARE_RATE_LIMIT_MAX` 默认 60 / `WORKING_PLANE_SHARE_RATE_LIMIT_WINDOW_MS` 默认 60000，429 + Retry-After）；成功 GET 累加 viewCount / lastViewedAt 并写审计 `share_link.viewed`（另有 created / rotated / revoked）。MCP：`ListShareLinks`、`CreateShareLink`、`RevokeShareLink`、`RotateShareLinkToken`。详见 `docs/share-links.md`。
- **Outbound webhooks v2（Plane P0-2）**: 工作区级 Webhook 端点（`<dataDir>/webhook-endpoints.json`）与投递日志（`<dataDir>/webhook-deliveries.json`），仅 Human 工作区 owner/admin 可管理（Agent Token 调用 `webhookEndpoints / createWebhookEndpoint` 等返回 `FORBIDDEN`）。端点字段：`name / url（http/https、无内嵌凭据）/ events[]（dot-notation，如 task.created、task.*、*）/ projectIds[]（空=全部）/ filters（TaskViewFilters 可选）/ enabled / version`；secret（`whsec_...`）仅 `createWebhookEndpoint` 与 `rotateWebhookSecret` 响应返回一次，列表 / 查询 / 审计 / 日志均不包含。事件：`task.created/updated/status_changed/deleted`、`activity.created`、`task_comment.created`、`proposal.*`、`document.*`、`agent_run.completed/failed/cancelled/waiting_*`；envelope `{ event, event_id, delivery_id, occurred_at, workspace_id, previous_attributes, data }`；请求头 `X-WP-Delivery / X-WP-Event / X-WP-Signature`（原始 body 的 HMAC-SHA256 hex）。失败按 `WORKING_PLANE_WEBHOOK_RETRY_DELAYS_MS`（默认 5s/30s/5m/30m，最多 5 次尝试）重试；`webhookDeliveries(endpointId?, limit?, cursor?)` 查看日志（新→旧；状态 pending/success/failed，attempts，lastStatusCode/lastError，nextAttemptAt，completedAt）；`redeliverWebhookDelivery(id)` 创建新记录（新 delivery id、保留 event_id）并立即重试；`testWebhookEndpoint(id)` 发送 `webhook.test`（不写日志）；`filters` 评估失败或事件缺少 `data.task` 时跳过该端点（不默认全投）；`projectIds` 与事件订阅同样过滤；禁用 / 删除端点不排队。旧 `WORKING_PLANE_TASK_HOOK_URLS`（旧格式 `task:status-changed`、无签名）继续兼容；Automation 入站 webhook 不变。详见 `docs/webhooks.md`。
- **Task comments & @mentions（Plane P0）**: 任务级讨论线程 `TaskComment`（`<dataDir>/task-comments.json`，一层回复、软删除清空正文、`expectedVersion` 乐观锁、`limit/cursor` 分页、`Task.commentCount`）；与 Memo / Submission / Review / Acceptance 并存，**不改变任务状态，也不替代进入 review 的 Memo/Submission 证据**。GraphQL `taskComments(taskId, limit?, cursor?)`（`ACTIVITY_READ`）、`createTaskComment(input: { taskId, parentCommentId?, body, mentions? })` / `updateTaskComment(input: { id, body, mentions?, expectedVersion? })` / `deleteTaskComment(id, expectedVersion?)`（`ACTIVITY_WRITE`）；仅评论作者本人或 Human 工作区 owner/admin 可编辑/删除；写入审计 `task_comment.created/updated/deleted`（不含正文）。`@token` + 结构化 `mentions[]` 解析当前工作区 Human（id/username/name）与 Agent（id/name），并经 `canViewTask` 过滤：private 任务 / 非成员 / 不可见 Agent 的提及静默丢弃、不通知、不泄露；持久化 `mentions` 为 canonical id。Human reporter / assignee / 评论者自动订阅任务；评论通知订阅者 `comment_created`，被 @ 者收到 `comment_mention`（高优、排除重复通知）；被 @ 的 Agent **仅生成 Inbox 通知，不自动运行**；Inbox 支持 `filter: { mentionsOnly: true }` / `kind`（Human 会话）与前端「提及我的」Tab；订阅 `taskCommentChanged(taskId)` 实时刷新任务详情「讨论」区。详见 `docs/task-comments.md`。
- **Task delegate & Agent session（任务委派与会话）**: 通过 `CreateTask` / `UpdateTask` 传入 `delegate: { kind: "agent" | "expert", id }`（传 null 取消）；`GetTaskAgentSession(taskId)` 返回 delegate、`state`（idle / active / waiting_input / completed / failed / cancelled）、最近运行列表；`RunDelegatedAgent(taskId, extraInstructions?)` 仅直接运行已委派的专家（需 `TASKS_WRITE + ACTIVITY_WRITE`）；外部 Agent 由订阅方通过服务端环境变量 `WORKING_PLANE_AGENT_SESSION_WEBHOOK_URLS` 接收 `delegate_changed` / `run_state_changed` 出站事件后经 MCP/GraphQL 认领处理。人类负责人 `assigneeId` 与 Agent 委派分离。
- **Inbox 通知（仅 Human 登录用户）**: `Inbox(filter?: { unreadOnly, priority, includeSnoozed })`、`InboxUnreadCount`、`MarkNotificationRead(id, read?)`、`MarkAllNotificationsRead`、`SnoozeNotification(id, until)`、`TaskSubscriptions`、`SubscribeTask(taskId)`、`UnsubscribeTask(taskId)`；`inboxChanged` 订阅实时推送；任务分配、待评审/完成、Memo/Submission/Review、Agent 运行等待审批/输入/失败/完成会触发通知；Agent Token 不操作个人 Inbox。
- **Proposal（提案）**: 把多个任务聚合成一张总卡片（`id`, `projectId`, `title`, `goal`, `status`: `backlog | drafting | active | done | archived`, `parentId`（父提案 / 关联子卡，顶层为 null）, `version`, `uri`）；任务通过 `proposalId` 归属提案，完成度由名下任务实时推导；提案之间可通过 `parentId` 形成可展开的关联卡片堆。读取用 `ListProposals(projectId?)` / `GetProposal(id)`，维护用 `CreateProposal` / `UpdateProposal` / `DeleteProposal`。
- **Stage（阶段报告）**: 阶段报告统一存放在工作区数据目录 `.agentworkingplane/Stage/*.md`（不再使用 `docs/` 或仓库根 `Stage/`；`docs/` 仅用于项目文档）。GraphQL `stages` / `stageBody`（`REPO_READ`）读取这些文件；Stage 页签还会合并 `kind: "stage"` 的 `.md` 项目附件。本机 Agent 编写 Stage 文件时统一写入 `.agentworkingplane/Stage/<name>.md`（服务端 `write_file` 工具允许写入 `.agentworkingplane` 的路径之一，仅接受 `.md`）；远程 Agent 无法访问服务器本地文件，请用 GraphQL `uploadAttachment(projectId, file, kind: stage)` 提交 `.md` 附件。
- **Research（研究报告）**: 两种来源共用同一套稳定标识：项目附件 `kind: "research"`（UploadAttachment / ListAttachments，id 为附件 id）与 `.agentworkingplane/Research/*.md` 报告（目录中的 `.md` 文件即使未登记索引也会被 `researchReports` / `researchBody` 发现；旧索引 `research.json` 继续兼容）。`researchReport(id)` / MCP `GetResearch` 可按 id 读取元数据（`title`, `summary`, `uri`, `bodyUrl`）；`bodyUrl` 非空（Research 附件）时直接请求该地址读取 Markdown 正文，否则调用 `researchBody(id)`。本机 Agent 编写调研报告时统一写入 `.agentworkingplane/Research/<name>.md`（不再写入 `docs/`）；远程 Agent 请用 GraphQL `createResearch` 或 `uploadAttachment(kind: research)` 提交。
- **URI**:
  - Task: `workingplane://workspace/<workspaceId>/task/<taskId>`; activity items have URI suffix `/memo/<id>`, `/submission/<id>`, `/review/<id>`.
  - Proposal: `workingplane://workspace/<workspaceId>/proposal/<proposalId>`; GraphQL `Proposal.uri` / MCP `GetProposal` 返回该 URI；Web 页面链接为 `/projects/<projectId>?tab=proposals&proposal=<proposalId>`。Canonical URI 与 id 不随标题 / 状态修改而变化，可直接在 Human / Agent 之间拷贝引用。
  - Research: `workingplane://workspace/<workspaceId>/research/<researchId>`（Research 附件与旧报告通用；GraphQL `ResearchReport.uri` / `Attachment.researchUri` / MCP `GetResearch` 返回）；Web 页面链接为 `/projects/<projectId>?tab=research&research=<researchId>`。不要使用 `Research/<文件名>` 这类文件路径作为引用。

## 4. MCP Tools

### Read
- `ListWorkspaceOrg` — workspace id/name, areas, projects.
- `ListTasks` — all visible tasks with filters `status`, `bucket`, `view`.
- `GetTask` — single task by `id`.
- `GetActivity` — memos, submissions, reviews for a `taskId`.
- `ListTaskComments(taskId, limit?, cursor?)` — 分页读取任务级讨论评论（时间正序，仅未删除；需 `ACTIVITY_READ` 且任务可见；返回 `comments / totalCount / nextCursor`）。
- `ListWebhookEndpoints` / `GetWebhookEndpoint(id)` / `ListWebhookDeliveries(endpointId?, limit?, cursor?)` — 读取工作区出站 Webhook 端点（secret 脱敏）与投递日志（仅 Human 工作区 owner/admin；Agent Token 返回 `FORBIDDEN`）。
- `ListShareLinks(resourceKind?, resourceId?)` — 列出工作区只读分享链接（含 token 与 viewCount / active；仅 Human 工作区 owner/admin）。
- `ProjectCycles(projectId)` / `GetCycle(id)` — 读取项目周期与实时进度（需 `WORKSPACE_READ` 且项目可见）。
- `ProjectModules(projectId)` / `GetModule(id)` — 读取项目交付模块与实时进度（需 `WORKSPACE_READ` 且项目可见）。
- `ProjectTaskTypes(projectId)` / `GetTaskType(id)` / `ProjectCustomFields(projectId)` / `GetProjectCustomField(id)` — 读取项目任务类型与自定义字段定义（需 `WORKSPACE_READ` 且项目可见）。
- `ListSkills(projectId?)` / `GetSkill(id)` — 读取工作区 Skills（传入 projectId 返回工作区级 + 该项目适用项；需 `TASKS_READ`）。
- `ListAttachments` / `DeleteAttachment` — project attachments list and delete (upload uses GraphQL multipart `uploadAttachment(projectId, file, kind)`; `kind: general | stage | research`). Stage and Research documents are `.md` attachments with `kind: "stage"` / `kind: "research"`; list them with `attachments(projectId, kind)`. Research attachments return a stable `researchUri` (`workingplane://workspace/<workspaceId>/research/<id>`).
- `ListResearchReports` / `GetResearch` — 读取旧 Research 报告列表 / 按 id 读取研究报告元数据（兼容 Research 附件；返回稳定 `uri` 与 `bodyUrl`）。
- `ListExperts` / `GetExpert` / `ListExpertTemplates` — 读取当前工作区可见的持久化专家（Assistant）配置与静态助手市场模板；`RunAgent` / `RunPlanAgent` / `RunTeamPipeline` 的 `input.expertId` 可选用专家配置。
- `ListMemories` / `GetMemory` — 读取当前工作区共享规则与可见专家 Notes（Background / Lessons / Done / 常驻规则，带来源 URI）。
- `GetEntityLinks` / `GetEntityBacklinks` / `ResolveEntity` — 查询实体（Task / Proposal / Activity / Research / Stage / Attachment / Expert / Agent Run 等）的出链、反链与稳定 `workingplane://` URI 解析（不可见 private 端点会被过滤）。
- `RagStatus` / `RagSearch(query, mode?, limit?)` — RAG 知识检索（LightRAG）：读取索引状态 / 在工作区共享知识（Documents / Research / Stage / Memo / Task / Proposal）中检索，返回回答与带 `workingplane://` 引用溯源的 `citations`；LightRAG 不可用时自动回退本地关键词检索（`usedLightRag=false` + `fallbackReason`）；需 `TASKS_READ`。项目受限 Agent Token 只使用本地关键词回退并按其项目范围过滤。
- 站内固定内容 `GET /content` 与 `GET /content/<kind>/<id>`（`kind = task | proposal | research | document | stage | reference`）：返回稳定 Markdown 内容，链接按当前服务器地址动态拼接；使用 Cookie 会话或 `Authorization: Bearer wp_agent_...`（`task` 需 `TASKS_READ`，其余需 `WORKSPACE_READ`）访问。参考资料可在 `ListReferences` 中读取 `snapshot.contentUrl` 与快照状态。
- `CreateMemory` / `RememberMemory` — 受控追加长期记忆：Agent Token 仅可写带来源（`sourceTaskId / sourceRunId / sourceActivityId / sourceUri`）且非常驻的 `background / lesson`；更新 / 删除 / 启停 / 常驻规则仅限 Human。
- `ReadMemoBody` / `ReadReviewBody` — Markdown body by activity `id`.

### Write
- `CreateTask(input: { title, notes?, bucket?, priority?, projectId?, proposalId?, parentId?, milestoneId?, delegate?, dueDate?, tags?, pinned?, team?, assigneeId?, blockedBy?, visibility?, visibleUserIds? })`
- `UpdateTask(input: { id, expectedVersion?, title?, notes?, bucket?, status?, priority?, projectId?, proposalId?, parentId?, milestoneId?, delegate?, dueDate?, tags?, team?, assigneeId?, blockedBy?, visibility?, visibleUserIds? })`
- `ClaimTask(id)` / `ReleaseTask(id)` / `DeleteTask(id)`
- `CreateMemo(input: { taskId, title, body })`
- `CreateSubmission(input: { taskId, hash, machine, note })`
- `CreateReview(input: { taskId, body, kind: "short" | "detail", rating: 1..5 })`
- `SubmitTaskAcceptance(input: { taskId, conclusion: "approved" | "changes_requested", comment?, evidence?, commit? })` / `GetTaskAcceptances(taskId)` — 独立验收记录、任务验收字段与时间轴事件
- `CreateTaskComment(input: { taskId, parentCommentId?, body, mentions? })` / `UpdateTaskComment(input: { id, body, mentions?, expectedVersion? })` / `DeleteTaskComment(id, expectedVersion?)` — 任务讨论评论（需 `ACTIVITY_WRITE`；编辑/删除仅作者或 Human owner/admin；@提及会生成 `comment_mention` 通知，被 @ 的 Agent 当前仅通知不自动运行）
- `CreateWebhookEndpoint(input: { name, url, events, projectIds?, filters?, enabled? })` / `UpdateWebhookEndpoint(input: { id, expectedVersion?, ... })` / `DeleteWebhookEndpoint(id)` / `RotateWebhookSecret(id)` / `TestWebhookEndpoint(id)` / `RedeliverWebhookDelivery(id)` — 出站 Webhook 管理（仅 Human 工作区 owner/admin；`Create`/`Rotate` 响应中的 secret 只返回一次，请妥善保存；`Redeliver` 创建新投递记录并保留原 `event_id`）
- `CreateShareLink(input: { resourceKind: project|saved_view, resourceId, expiresAt? })` / `RevokeShareLink(id)` / `RotateShareLinkToken(id)` — 只读分享链接管理（仅 Human 工作区 owner/admin；公开访问路径 `/share/<token>` 不经过 MCP）
- `CreateCycle(input: { projectId, title, description?, startDate?, endDate?, leadId?, status? })` / `UpdateCycle(input: { id, expectedVersion?, ... })` / `DeleteCycle(id)` / `CompleteCycle(id, migrateToCycleId?, expectedVersion?)` — 项目周期管理（需 `WORKSPACE_WRITE` 且项目可见；完成可选迁移未完成任务）
- `CreateModule(input: { projectId, title, description?, leadId?, memberIds?, status?, startDate?, targetDate? })` / `UpdateModule(input: { id, expectedVersion?, ... })` / `DeleteModule(id)` — 项目交付模块管理（需 `WORKSPACE_WRITE` 且项目可见；`UpdateTask.moduleIds` 设置任务所属模块）
- `CreateTaskType(input: { projectId, name, icon?, color?, isDefault? })` / `UpdateTaskType(input: { id, expectedVersion?, ... })` / `DeleteTaskType(id)` / `CreateProjectCustomField(input: { projectId, name, type, options?, required?, defaultValue?, appliesToTypeIds? })` / `UpdateProjectCustomField(input: { id, expectedVersion?, ... })` / `DeleteProjectCustomField(id)` — 任务类型与自定义字段管理（需 `WORKSPACE_WRITE` 且项目可见；`CreateTask/UpdateTask/BatchUpdateTasks` 的 `typeId/customFields` 统一校验）
- `CreateSkill(input: { name, description?, instructions, projectId?, enabled? })` / `UpdateSkill(input: { id, expectedVersion?, ... })` / `SetSkillEnabled(id, enabled, expectedVersion?)` / `DeleteSkill(id)` — 可复用 Skills 管理（Human owner/admin 或带 `WORKSPACE_WRITE` 的 Agent；删除清理 Expert.skillIds）
- `ExportProjectConfig(projectId)`（`WORKSPACE_READ` + 项目可见） / `ImportProjectConfig(projectId, payload, dryRun?, conflictPolicy?)`（仅 Human owner/admin；`conflictPolicy: skip | merge | overwrite`；不覆盖运行时任务与活动） — 项目配置包 workingplane.yaml / JSON 导出导入
- `ListIntakeForms(projectId?)` / `GetIntakeForm(id)` / `CreateIntakeForm(input)` / `UpdateIntakeForm(input)` / `DeleteIntakeForm(id)` / `RotateIntakeFormToken(id)` — 外部 Intake Form 管理（仅 Human owner/admin；旧 token 轮换/删除后立即失效）
- `DeleteActivity(kind: "memo" | "submission" | "review", id)`
- `CreateArea(name)` / `CreateProject(input: { name, areaId?, description? })`
- `ListSavedViews(projectId?)` / `CreateSavedView` / `UpdateSavedView` / `DeleteSavedView` — 自定义保存视图（需 `TASKS_READ` / `TASKS_WRITE`）
- `ProjectMilestones(projectId)` / `CreateMilestone` / `UpdateMilestone` / `DeleteMilestone` — 里程碑及实时进度（写操作需 `WORKSPACE_WRITE`）
- `ListProjectUpdates(projectId)` / `CreateProjectUpdate` / `UpdateProjectUpdate` / `DeleteProjectUpdate` — 项目健康更新（`WORKSPACE_READ / WORKSPACE_WRITE`）
- `GetTaskAgentSession(taskId)` / `RunDelegatedAgent(input: { taskId, extraInstructions? })` — 任务委派会话与专家运行
- `Inbox` / `InboxUnreadCount` / `MarkNotificationRead` / `MarkAllNotificationsRead` / `SnoozeNotification` / `TaskSubscriptions` / `SubscribeTask` / `UnsubscribeTask` — Human 个人 Inbox 通知中心
- `ListProposals(projectId?)` / `GetProposal(id)` — 读取提案（含稳定 `uri`）
- `CreateProposal(input: { projectId, title, goal?, status?, parentId? })` / `UpdateProposal(input: { id, expectedVersion?, title?, goal?, status?, parentId? })` / `DeleteProposal(id)` — 维护提案；子提案通过 `parentId` 自动关联到父提案；任务归属通过 `UpdateTask(proposalId)` 设置
- `ListResearchReports` / `GetResearch(id)` — 读取旧 Research 报告 / 研究报告元数据（兼容 Research 附件；含稳定 `uri` 与 `bodyUrl`）
- `RagSync(force?)`（GraphQL `ragSync`）— 将工作区共享知识源增量同步到 LightRAG 索引（`force=true` 全量重建）；Agent Token 需 `WORKSPACE_WRITE`，Human 需工作区所有者 / 管理员；写审计 `rag.synced`。
- `ClipReference(id)`（GraphQL `clipReference`）— 抓取参考资料 URL 的网页正文并保存为固定站内 Markdown 快照（`<dataDir>/ReferenceContent/<id>.md`），调用后 `snapshot { status title finalUrl fetchedAt bytes hash error contentUrl }` 可用；需 `WORKSPACE_WRITE`；抓取失败保存 `failed` 状态与 `error`。
- 专家写操作（`CreateExpert` / `UpdateExpert` / `DeleteExpert` / `AddExpertFromTemplate`）仅限 Human 工作区所有者 / 管理员；Agent Token 调用返回 `FORBIDDEN`。

## 5. Recommended Workflow

1. **Orient**: call `ListWorkspaceOrg` then `ListTasks` (and `GetTask` for details). Do not create duplicates; search existing tasks first.
2. **Create work** if asked:
   - `CreateProject` / `CreateArea` if a new project area is needed.
   - `CreateTask` with a clear `title`, `notes` containing context + acceptance criteria + evidence expectations, and `team` roles (`plan`, `worker`, `reviewer`, etc.). Set `projectId`, `priority`, `dueDate`, `blockedBy` as appropriate.
3. **Claim before doing**: call `ClaimTask(id)` for the task you will work on.
4. **Work and record evidence**:
   - `CreateMemo` for research/decisions/context (Markdown).
   - `CreateSubmission` when code/artifact work is done (hash, machine, note).
   - `SubmitTaskForReview({ id, expectedVersion })` (or `UpdateTask({ id, expectedVersion, status: "review" })`) to move `in_progress -> review` and wait for human review; this triggers the `doing->review` hook.
   - `CreateReview` when reviewing (rating 1–5, `detail` for long Markdown).
   - `CreateTaskComment` for task-level discussion / questions / replies (Markdown, `@username` / `@AgentName` mentions); `ListTaskComments` to read the thread. Comments are discussion, not evidence: keep using `CreateMemo` / `CreateSubmission` before submitting for review.
5. **Complete** (after review passes, **Human only**):
   - `GetTask` to obtain latest `version`.
   - Human completes the task via `UpdateTask({ id, expectedVersion, status: "completed" })`; a reviewed task moves `review -> completed` (`review->done`). Agent tokens attempting `completed` receive `FORBIDDEN_STATUS_TRANSITION`.
   - `ReleaseTask(id)` if the claim should not stay.
6. **Errors**:
   - `UNAUTHENTICATED`: token invalid/revoked or missing — ask Human for a valid token.
   - `FORBIDDEN` + `requiredScope`: ask Human to create a token with the missing scope.
   - `任务版本冲突`: re-read task, merge changes, retry with latest `version`.
   - `INVALID_STATUS_TRANSITION` / `FORBIDDEN_STATUS_TRANSITION`: illegal Agent transition or Agent attempting completion; check `extensions.allowedTargets` and follow `open → in_progress → review`; Human performs `completed`.
   - `EVIDENCE_REQUIRED`: entering `review` requires a Memo or non-empty Submission created during the current attempt; check `extensions.missingEvidence`, write evidence, retry.
   - `任务不存在或无权访问`: private task not visible to this Agent; ask Human to add you to `visibleUserIds` or Team.

## 6. Safety

- Never print or commit the Agent Token. Treat it as a secret.
- Only operate within the workspace bound to your token. Do not attempt to access server filesystem paths or workspaces you are not a member of.
- Prefer `CreateMemo` / `CreateSubmission` evidence over silently changing task state; keep task notes concise and actionable.
- Workspace creation, member management, and token management are Human-only operations.
