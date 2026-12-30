# Working Plane（Apollo B/S 重构版）

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)

> **项目状态：原型 / 早期阶段** —— 本项目已用于自身开发流程（dogfooding，已承载 177+ 任务），但尚未经过多团队生产验证；功能、GraphQL API、数据格式与部署方式可能随时调整，尚未经过生产级安全、性能与大规模验证，请勿直接用于关键生产环境。

基于 **Apollo Server + Apollo Client + GraphQL Subscriptions** 的多人（Human + Agent）协作工作平面，使用 Task Card 作为任务与上下文交接单元。

## 特性

- **GraphQL API**：Task / Team 角色配置、Activity（Memo / Submission / Review）、Workspace / ContextMap / Research、Stage / README / Git 信息、项目 References 参考资料与 Retro 复盘沉淀（`<dataDir>/references.json` / `retro.json`）
- **项目视图扩展**：`References 参考资料` 页签记录外部网页 / 书籍 / 工具链接（内容、分类、标签、阅读状态、备注）；`Retro 复盘沉淀` 页签记录踩坑教训 / 最佳实践 / 关键决策 / Human-Agent 协作经验与可复用规则
- **多用户协作**：用户名 + 密码 + HTTP-only Cookie 会话；任务可见性（工作区 / 私有）；负责人、认领（30 分钟超时释放）、乐观锁 `version`、动态阻塞数 `blockers`
- **多工作区隔离**：独立数据目录与成员列表；owner 管理成员；页面内切换工作区
- **实时同步**：Apollo Client `GraphQLWsLink` + `graphql-ws`；支持进程内 PubSub（单实例）或 Redis PubSub（多实例）
- **Agent 接入**：Agent API Token（7 个权限 Scope）、Apollo MCP Server 操作文件（任务 / 提案 / 协作记录 / Research / 用量账本等，见 `mcp/README.md`）
- **用量与成本**：模型调用用量账本（仅元数据，不含正文/密钥）、可选定价表估算费用、`usageSummary / usageBreakdown / usageSeries / usageCalls / exportUsageCsv` 查询与「设置 → 用量与成本」视图
- **Task Card 互动计数**：Human / Agent 分别记录点击与阅读次数（`<dataDir>/task-engagement.json`，不改任务 version）；界面只显示 Human 点击次数；`taskEngagementChanged` 订阅实时刷新
- **Agent 运行生命周期**：统一状态机与迁移记录、`seq` 事件流与 `runId + afterSeq` 重连重放、失败分类与错误脱敏、运行列表/详情/Trace/重试 API、重启孤儿运行显式标记（`server_restart`，不伪造成功）、项目页「Runs 运行」面板
- **专家与助手**：工作区级持久化 Assistant 配置（`<dataDir>/experts.json`，只收窄基础角色工具 / 审批 / 模型 allowlist）、owner/admin 编辑与 member 只读、审计、6 个静态助手市场模板、模型静态检查；`runAgent / runPlanAgent / runTeamPipeline` 与 Chat 支持可选 `expertId` 并在运行记录中保留 `expertId / expertName`；入口在「设置 → 专家与助手」
- **长期记忆与规则**：工作区共享 / 专家私有 Notes（`<dataDir>/agent-memory.json`：Background / Lessons / Done / 常驻规则），带来源 URI、启停与预算注入（`read_memory / search_memory` + 关键词检索）、任务完成自动追加 Done、权限矩阵与 GraphQL/MCP；入口在「设置 → 记忆与规则」与专家卡片「笔记」
- **上下文链接与反链**：全实体稳定 `workingplane://` URI 与 Web 深链；自动提取 Task notes / Memo / Review / Research / Stage / Proposal / Expert / Memory 与字段引用到可重建 `<dataDir>/context-links.json`；出链/反链 GraphQL/MCP 查询（private 权限过滤 + 悬空提示）、ContextMap 关系与 Agent 一跳相关上下文；Task / Proposal / Research / Memo & Review 详情展示「引用与反链」面板
- **自定义保存视图（Saved Views）**：保存筛选/分组/排序/展示配置为项目或个人/共享视图（GraphQL `savedViews` / `createSavedView` / `updateSavedView` / `deleteSavedView` + MCP），过滤状态进 URL 可分享；内置筛选/分组/排序纯函数（`src/domain/savedView.ts`）。
- **项目里程碑与健康更新**：项目 Milestones（任务 `milestoneId` 关联、实时进度）与 Project Updates（健康度 `on_track / at_risk / off_track` + Markdown）；GraphQL/MCP 全覆盖，项目 Overview 与 Timeline 展示。
- **Inbox 通知中心**：Human 用户级通知（任务分配 / 状态 / 待评审 / 新协作记录 / Agent 运行等待或失败），支持订阅任务、已读/未读、稍后提醒与 `inboxChanged` 实时订阅；`<dataDir>/inbox.json`，用户与 private 任务可见性隔离。
- **任务级 Agent 委派与会话时间线**：Task `delegate`（工作区 Agent 或专家，与 Human 负责人 `assigneeId` 分离）、`taskAgentSession`、`runDelegatedAgent`（委派专家运行）、任务详情会话面板；可选 `WORKING_PLANE_AGENT_SESSION_WEBHOOK_URLS` 出站 webhook。
- **Linear P1 吸纳**：轻量 Triage（来源 / 规则 / 接受·拒绝·重复·稍后）、通用任务关系与父子自动完成规则（默认关闭，项目设置显式启用）、Automations（cron / 任务事件 / webhook + AgentRun 运行历史）、⌘K 命令面板与全局搜索、批量更新任务、Agent guidance（工作区 / 项目覆盖 + 版本历史）、MCP connectors 白名单、Insights 度量、Documents 知识库（模板 / 嵌套 / 版本 / 评论 / 分享 token / 反链）、远程 MCP `/mcp` 与 `/readonly/mcp`（scope 过滤 / 只读 Token / 项目范围 Token）、Submission 的 PR / commit / branch 链接与 Review 队列。详见 [docs/linear-p1.md](./docs/linear-p1.md)。
- **独立审查 / 验收结构**：Task 增加 `reviewStatus`（pending / approved / changes_requested）、`reviewedBy`、`reviewedAt`、`reviewCommit`；独立 `TaskAcceptance` 记录（结论 / 审查意见 / 检查项证据 / commit）与普通评论分离；`submitTaskAcceptance` 提交后自动写入任务时间轴（如「审查通过 · pi-worker · commit 58fe8b5」），任务详情新增「审查 / 验收」区块；GraphQL `taskAcceptances` / MCP `SubmitTaskAcceptance` / `GetTaskAcceptances`。
- **任务讨论与 @提及（Plane P0）**：任务级评论线程（`TaskComment`，`<dataDir>/task-comments.json`，一层回复、软删除、乐观锁、游标分页）与 Memo / Submission / Review / Acceptance 并存且不改变任务状态机；正文 `@token` 与结构化 `mentions[]` 解析工作区成员 / Agent（private 与不可见者静默丢弃）；评论者 / 创建者 / 负责人自动订阅，`comment_created` / `comment_mention` 通知与 Inbox「提及我的」隔离；`taskCommentChanged` 订阅、任务详情「讨论」区（Markdown 渲染、@选择器、提及高亮、回复/编辑/删除）；GraphQL `taskComments / createTaskComment / updateTaskComment / deleteTaskComment`、MCP `ListTaskComments / CreateTaskComment / UpdateTaskComment / DeleteTaskComment`；被 @ 的 Agent 当前仅通知不自动运行。详见 [docs/task-comments.md](./docs/task-comments.md)。
- **RAG 知识检索（LightRAG）**：将工作区共享知识源（Documents / Research / Stage / Memo / Task / Proposal；排除 private 内容）增量同步到外部 LightRAG Server，提供 `ragStatus / ragSearch / ragSync` GraphQL、MCP 工具 `RagStatus / RagSearch / RagSync`、Agent 只读工具 `search_knowledge` 与项目页「知识检索」页签；引用映射回稳定 `workingplane://` URI，不可用时回退本地关键词检索。详见 [docs/rag.md](./docs/rag.md)
- **Markdown 轻量块级信息呈现（infographic blocks）**：`MarkdownView` 识别围栏代码块 info string `stats / cards / callout / progress`，渲染统计卡、信息卡、高亮提示与进度条；纯函数解析（`src/domain/markdownInfographic.ts`），零新依赖、语义令牌 + `lucide-react` 图标、无 raw HTML，格式错误或未知类型回退普通代码块，覆盖所有复用 `MarkdownView` 的展示面。详见 [docs/markdown-infographic.md](./docs/markdown-infographic.md)。
- **站内固定内容 `/content` 与 Markdown 上下文拷贝**：`GET /content` 与 `/content/<kind>/<id>` 提供任务 / 提案 / Research / 文档 / Stage / 参考资料的固定 Markdown 内容，链接按当前服务器地址（Host / 反向代理头）动态拼接；References 支持抓取网页上下文为站内 Markdown 快照（HTML → Markdown，失败可重试，`clipReference` / MCP `ClipReference`）；任务菜单与 References 支持「复制上下文（Markdown）」。详见 [docs/content.md](./docs/content.md)
- **出站 Webhook v2（Plane P0-2）**：工作区级 Webhook 端点（`<dataDir>/webhook-endpoints.json`，owner/admin 管理，secret 仅创建 / 轮换返回一次）；dot-notation 事件订阅（`task.* / activity.created / task_comment.created / proposal.* / document.* / agent_run.*`，支持 `prefix.*` 与 `*`）、`projectIds` 与可选 `TaskViewFilters` 过滤（评估失败跳过不默认全投）；标准 payload envelope + `X-WP-Delivery / X-WP-Event / X-WP-Signature`（HMAC-SHA256 hex）；投递日志 `<dataDir>/webhook-deliveries.json`、指数退避重试（默认 5s/30s/5m/30m）、禁用端点不排队、手动重放（新 delivery id 保留 event_id）；兼容旧 `WORKING_PLANE_TASK_HOOK_URLS`；GraphQL/MCP `webhookEndpoints / webhookDeliveries / create / update / delete / rotate / test / redeliver`。详见 [docs/webhooks.md](./docs/webhooks.md)。
- **项目周期 Cycle（Plane P1-1a）**：项目级时间盒（`<dataDir>/cycles.json`，`title / description / startDate / endDate / status(draft|active|completed) / leadId / version`，日期必须同时填写或留空且 start ≤ end，负责人须为工作区成员）；`Task.cycleId`（同项目、最多一个，已完成周期不可分配，更换项目自动清空）；进度由任务实时派生（`total / todo / inProgress / review / done / percent`，并按查看者任务可见性过滤 private 任务）；`completeCycle(id, migrateToCycleId?)` 可保留或迁移未完成任务到同项目未完成周期；删除周期自动解除任务关联；GraphQL/MCP `projectCycles / cycle / createCycle / updateCycle / deleteCycle / completeCycle` 与 `cycle.created/updated/completed/deleted` 审计。详见 [docs/cycles.md](./docs/cycles.md)。
- **项目交付模块 Module（Plane P1-1b）**：项目级交付范围（`<dataDir>/modules.json`，`title` 项目内唯一、`description / leadId / memberIds[] / status(planned|in_progress|paused|completed) / startDate / targetDate / version`，日期必须同时填写或留空且 start ≤ target，负责人与成员须为工作区成员）；`Task.moduleIds`（可多个、同项目校验、换项目自动清空、删除模块自动移除关联）；模块进度由任务实时派生并按查看者可见性过滤 private 任务；GraphQL/MCP `projectModules / module / createModule / updateModule / deleteModule` 与 `module.created/updated/deleted` 审计；项目页「模块」页签管理模块与任务归属；SavedView 支持 `cycleId / moduleId` 筛选与 `cycle / module` 分组。详见 [docs/modules.md](./docs/modules.md)。
- **任务类型、项目自定义字段与可选估算（Plane P1-2a/b）**：项目级任务类型（`<dataDir>/task-types.json`：`name` 项目内唯一、`icon / color / isDefault`（同项目最多一个默认）/ `version`）与自定义字段定义（`<dataDir>/project-custom-fields.json`：`name` 唯一、`type(text|number|date|select|multi_select|boolean|member|url) / options / required / defaultValue / appliesToTypeIds[] / version`）；`Task.typeId`（同项目，创建未指定时自动套用默认类型）与 `Task.customFields`（`JSON` 字段 id → 值，旧任务兼容 `{}`）；默认值回填、必填与类型/成员/URL/选项校验统一在 `createTask / updateTask / batchUpdateTasks` resolver（含 Agent Token）执行，只改标题等不阻塞旧任务；删除类型/字段自动清理任务引用；GraphQL/MCP `projectTaskTypes / taskType / projectCustomFields / projectCustomField / createTaskType / updateTaskType / deleteTaskType / createProjectCustomField / updateProjectCustomField / deleteProjectCustomField` 与 `task_type.* / custom_field.*` 审计；前端 TaskFormDialog / TaskDetail / TaskRow / 看板动态渲染任务类型与自定义字段，Overview 提供任务类型、字段与估算配置区；可选 Estimate（项目级 `estimateSystem: none|points|categories|time`，默认 `none` 关闭；`Task.estimate: String?`，不强制填写；`updateProjectEstimateSystem` 与 `project.estimate_system_updated` 审计）。详情见 [docs/custom-fields.md](./docs/custom-fields.md)。
- **可复用 Skills 库与 Expert 绑定（Plane P1-3a）**：工作区级 Skills（`<dataDir>/skills.json`：`workspaceId / projectId?(工作区级或项目专属) / name` 工作区内唯一、`description / instructions(Markdown) / enabled / version / createdBy`）；Human owner/admin 或带 `WORKSPACE_WRITE` 的 Agent Token 可写（成员与只读 Token 只读），乐观锁与 `skill.created/updated/enabled/disabled/deleted` 审计（不写 instructions 全文）；`Expert.skillIds[]`（最多 20、同工作区存在、新增绑定仅允许已启用 Skill；删除 Skill 自动清理引用）；运行时注入顺序固定为基础角色 / Expert Job → Skills → Agent guidance → Memory，按 Expert 顺序过滤禁用 / 跨项目 Skill，默认 12000 字符预算并截断标记；运行记录保存 `skillIds / skillVersions`（不存全文）；GraphQL/MCP `skills / skill / createSkill / updateSkill / setSkillEnabled / deleteSkill` 与 Expert 选择集 `skillIds`；设置页 Skills 管理 UI 留待后续 UI 任务。详见 [docs/skills.md](./docs/skills.md)。
- **Agent 活动流 / Needs Input、触发增强与月度预算（Plane P1-3b）**：`AgentRunEvent` 新增 `activityType(thought|action|response|elicitation|error)` 与 `message`，持久化事件支持 `afterSeq` 重放且兼容旧记录推导；新 GraphQL `agentRunEvents(runId, afterSeq)` / `requestAgentInput(runId, prompt)` / `submitAgentInput(runId, input)`（`TaskAgentSession.events` + 任务详情侧边栏活动流与 Needs Input 回复续跑：旧 run cancelled + 新 run `previousRunId` 关联，仍走 runAgent 全部安全校验）；Automation task_event 新增 `comment_mention`（评论 @Agent）与 `assigned_to_agent`（delegate 变化），事件携带 `actorKind`，Agent 触发事件不再触发 Agent（防循环），审计 `automation.task_event_triggered`；Expert 与 Agent Token 支持 `monthlyTokenBudget / monthlyCostBudgetUsd` 月度软上限（usage ledger 新增 `expertId / agentId` 归集，80% 告警、100% 暂停新运行，Inbox `agent_budget_alert` 通知 owner/admin，审计 `agent_budget.warning / exceeded`）；MCP connector 新增最小 `credentialPolicy(none|expert|trigger_user)` 与只保存变量名的 `credentialEnvVar`。详见 [docs/agent-activity-budgets.md](./docs/agent-activity-budgets.md)。
- **配置即代码：项目配置包 YAML / JSON 导出导入（Plane P1-4）**：定义 `workingplane.yaml` / JSON 配置包（`schemaVersion` / `kind`、项目元信息与 Estimate、workflow 状态展示映射、项目 Agent guidance、项目 SavedView、项目相关 Triage 规则、Automation 定义（不含 webhook secret）、Expert / Skill 配置（不含模型密钥）、内置 Task 模板参考、可选 starterTasks）；GraphQL `exportProjectConfig(projectId)`（`WORKSPACE_READ` + 项目可见，审计 `project_config.exported`）与 `importProjectConfig(projectId, payload, dryRun, conflictPolicy skip|merge|overwrite)`（仅 Human owner/admin；dry-run 预览、schema/引用/敏感字段校验、webhook Automation 跳过警告；不修改/删除已有任务与活动，starter tasks 仅创建缺失标题）；敏感字段（password / secret / token / apiKey 等）显式拒绝导出与导入；MCP `ExportProjectConfig`（`WORKSPACE_READ`）与 `ImportProjectConfig`（仅 Human）；CLI `scripts/project-config.mjs` 通过 GraphQL 导出/导入；审计 `project_config.exported / import_preview / imported / import_failed`。详见 [docs/project-config.md](./docs/project-config.md)。
- **外部 Intake Form 与 Triage 联动（Plane P1-5a）**：工作区 owner/admin 管理项目级外部表单（`<dataDir>/intake-forms.json`：`projectId / token / title / description / fields[] / enabled / turnstileRequired / version / submitCount`）；公开端点 `GET /intake/<token>`（HTML 表单或 `?format=json` 脱敏元数据，禁用 / 无效 / 轮换未命中统一 404）与 `POST /intake/<token>`（JSON 或 urlencoded；创建 `origin=form` 任务，按项目 `triageEnabled` 与 Triage 规则进入待分诊队列 / 应用负责人标签优先级，不泄露内部 id）；防滥用：按 token+IP 限流 429、请求体 64KB 限制 413、蜜罐字段、可选 Cloudflare Turnstile；Inbox `intake_form_submitted` 通知 owner/admin 与规则指派的 Human 负责人；GraphQL/MCP `intakeForms / intakeForm / createIntakeForm / updateIntakeForm / deleteIntakeForm / rotateIntakeFormToken`（仅 Human owner/admin；MCP Human-only）与 `intake_form.* / triage.rules_applied` 审计。详见 [docs/intake-forms.md](./docs/intake-forms.md)。
- **轻量 Time Tracking / Worklog（Plane P1-5b）**：项目级开关 `ProjectWorkflowSettings.timeTrackingEnabled`（默认关闭，owner/admin 通过 `updateProjectWorkflowSettings` 或配置包开启）；`<dataDir>/worklogs.json` 存 `Worklog`（`taskId / userId / startedAt / endedAt / durationMinutes / note / version`）与 `ActiveTimer`（每用户每工作区最多一个）；`Task.trackedMinutes` 由 Worklog 实时派生（不写任务本体，任务删除清理工时）；手工补录 / 编辑（乐观锁）/ 删除、Timer `startTimer / stopTimer / cancelTimer`、`worklogs(filter) / activeTimer / worklogReport(filter) / exportWorklogsCsv(filter)`；可见性按 `canViewTask` 过滤（private 任务工时隔离），编辑/删除仅本人或 Human owner/admin；CSV 防公式注入；MCP `ListWorklogs / ActiveTimer / WorklogReport / ExportWorklogsCsv / CreateWorklog / UpdateWorklog / DeleteWorklog / StartTimer / StopTimer / CancelTimer` 与 `worklog.*` 审计。详见 [docs/time-tracking.md](./docs/time-tracking.md)。
- **项目级角色与访客权限（Plane P1-6a）**：`<dataDir>/project-members.json` 项目成员角色（`admin / contributor / commenter / guest`，工作区 owner/admin 自动继承；未登记项目成员的工作区 member 按既有行为兼容回退）；集中领域权限 `src/domain/projectAccess.ts` 与能力矩阵，覆盖 `canViewTask`、任务写 / 评论 / Memo / Submission / Review / 验收、SavedView / Document / Research / Stage / References / Attachments / Proposals / Projects 列表过滤与写入；guest 仅访问被邀请项目（`workspaceOrg` / `tasks` / 文档 / 引用 / 视图过滤，Stage/Research 工作区内容拒绝）；commenter 仅查看 + 评论；Agent Token scope 与 `allowedProjectIds` 叠加；GraphQL/MCP `projectMembers / setProjectMember / removeProjectMember`（owner/admin 或项目 admin，Human-only）与 `project_member.added/updated/removed` 审计。详见 [docs/project-roles.md](./docs/project-roles.md)。
- **审计日志项目维度过滤与导出（Plane P1-6b）**：`AuditEvent` 新增可空 `projectId`（显式 / `metadata.projectId` / `targetType=project` 自动推导，兼容旧日志为 null）；`workspaceAuditLog / instanceAuditLog` 支持 `projectId / action（支持末尾 * 通配）/ actor（id 或名称）/ targetType / targetId / from / to`（YYYY-MM-DD UTC 日界或 ISO）过滤；新增 `exportAuditLog(format: csv|json, filter)`（仅 Human 工作区 owner/admin；全量最多 10000 条、CSV 防公式注入、JSON 不含 metadata、Token/secret/password/Bearer/Cookie 脱敏）；读取 / 导出本身写入 `audit_log.read / audit_log.exported` 审计；GraphQL 读取同样脱敏；MCP `WorkspaceAuditLog / ExportAuditLog`（Human-only）。详见 [docs/audit-log.md](./docs/audit-log.md)。
- **Documents 增强：版本 diff/恢复、Markdown/HTML 导出与公开只读页（Plane P2-1）**：`documentDiff`（行级 LCS，上限 3000 行/500KB）、`restoreDocumentVersion`（以历史快照创建新版本，乐观锁，审计 `document.version_restored`）、`documentExport(markdown|html)`（安全 HTML 转义、`document.exported` 审计）；文档级公开只读 token（`publicShareToken` / `publicShareViewCount`）与 `createDocumentPublicLink / rotateDocumentPublicLink / revokeDocumentPublicLink`（仅 Human 文档创建者/管理员；private 文档拒绝）；公开 `GET /doc/<token>`（HTML/JSON/Markdown，脱敏、脚本转义、404 统一、限流 429、CSP/no-store/noindex、访问计数与 `document.public_link_viewed` 审计）；DocumentsPanel 版本 diff/恢复/导出与公开链接按钮；MCP 同步。详见 [docs/documents-advanced.md](./docs/documents-advanced.md)。
- **阶段 0 指标可观测与压测基线（Plane P2-7a）**：`server/metrics.ts` 进程内 counter/gauge/histogram（HTTP、GraphQL operation、resolver 耗时/慢 resolver、写队列深度/等待/执行、PubSub 发布/订阅、WS 连接、后台 tick、event loop lag/内存）；`GET /metrics` Prometheus 文本（默认仅回环或 `WORKING_PLANE_METRICS_TOKEN`）；`storage.enqueue` / `pubsub` / 后台 tick 埋点；`scripts/stress/seed-workspace.mjs` 合成数据集与 `http-baseline.mjs` 只读压测基线脚本（`pnpm stress:seed` / `pnpm stress:baseline`）。详见 [docs/observability-metrics.md](./docs/observability-metrics.md)。
- **交互便捷性（Plane P2-8a）**：`taskAgentPrompt(taskId, maxChars)`（GraphQL/MCP，结构化任务上下文含关联文档/最近 Memo/Submission/Acceptance/Runs 与 Working Rules，默认 8000 字符预算截断，遵守可见性/private）；TaskDetail「复制为 Agent prompt」；TaskForm 新建任务本地草稿（localStorage 防抖恢复/放弃/提交清理，不写入服务端）；`?` 快捷键帮助弹层（⌘K / ⌘, / ⌘Enter / Esc）。详见 [docs/interaction-convenience.md](./docs/interaction-convenience.md)。
- **敏感数据只读扫描 MVP（Plane P2-6a）**：`src/domain/sensitiveScan.ts` 规则（Agent/Webhook Token、sk-/AWS/GitHub、PEM 私钥、Bearer、凭证赋值、邮箱/手机/Luhn 银行卡）；`server/sensitiveScan.ts` 只读扫描任务/评论/文档/引用/记忆/Memo/Review，仅保存脱敏预览与哈希（不落原文）；allowlist（规则 id / 值哈希）；GraphQL `sensitiveScanResult / sensitiveScanRules / sensitiveScanAllowlist / scanSensitiveData / updateSensitiveScanAllowlist`（仅 Human owner/admin）；审计 `sensitive_scan.completed / allowlist_updated`。详见 [docs/sensitive-data-scan.md](./docs/sensitive-data-scan.md)。
- **审计日志外部转发（Plane P2-6b）**：`audit-forwarders.json` / `audit-forward-deliveries.json` 按工作区保存转发配置与投递日志；eventPrefixes（`*` / `task.*` / 精确）；游标 `lastEventId` 仅转发新事件；脱敏后 HMAC-SHA256 签名批量 POST（`X-WP-Audit-Signature / Delivery / Event-Count`）；失败指数退避 5 次后 dead-letter，更新配置重置；GraphQL `auditForwarders / auditForwardDeliveries / createAuditForwarder / updateAuditForwarder / deleteAuditForwarder`（仅 Human owner/admin，secret 仅创建返回一次，审计 `audit_forwarder.*`）；后台 tick 计入指标。详见 [docs/audit-forwarding.md](./docs/audit-forwarding.md)。
- **通知偏好中心与 SMTP 邮件摘要通知（Plane P2-4a）**：`notification-preferences.json` 按用户保存 `emailEnabled / emailAddress / digestMinutes(0–60) / mutedKinds`（默认 email 关闭）；Inbox 通知 best-effort 入队 `email-outbox.json`，后台 tick 按用户聚合摘要（仅标题/摘要+`/notifications` 链接，不含正文/敏感信息）；SMTP 仅环境变量配置（`WORKING_PLANE_SMTP_HOST/PORT/SECURE/USER/PASSWORD/FROM`，支持 TLS/STARTTLS+AUTH LOGIN），失败指数退避、5 次失败、未配置标记 `smtp_not_configured`；GraphQL `notificationPreferences / updateNotificationPreferences`（仅本人，审计不记邮箱）。详见 [docs/notification-email.md](./docs/notification-email.md)。
- **轻量 Initiative（Plane P2-3a）**：`<dataDir>/initiatives.json` 跨项目目标（title/description/status(draft|active|paused|completed)/priority/ownerId/targetDate/projectIds/parentId/version）；additive，不改 Proposal/Project 语义；GraphQL/MCP `initiatives / initiative / createInitiative / updateInitiative / deleteInitiative`（写操作仅 Human owner/admin；读取按项目可见性过滤；删除解除子项 parentId 不删项目）；审计 `initiative.created/updated/deleted`。详见 [docs/initiatives.md](./docs/initiatives.md)。
- **只读分享链接（Plane P0-3a）**：工作区 owner/admin 可为 Project 或 SavedView 创建高熵 token 分享链接（`<dataDir>/share-links.json`，可设过期时间、轮换 token、撤销立即失效）；`GET /share/<token>` 不经过 GraphQL 鉴权，返回脱敏只读 HTML（Board / List 简版）、JSON、CSV（防公式注入）、Markdown 导出；仅输出任务标题 / 状态 / 优先级 / 截止日 / 标签 / 里程碑标题 / 负责人显示名，永不包含 private 任务、notes、Memo/Review/评论/附件/Agent 运行/用户名/workspaceId/token 回显；无效 / 过期 / 撤销统一 404，响应 `no-store` + `noindex` + CSP，按 IP 限流（429 + Retry-After），访问计数与 `share_link.viewed` 审计；GraphQL/MCP `shareLinks / createShareLink / revokeShareLink / rotateShareLinkToken`。详见 [docs/share-links.md](./docs/share-links.md)。
- **本地 CLI daemon（MVP）**：`wp_daemon_...` Token + 本地 Runtime 注册/心跳；`pi` / `opencode` 使用本机自身登录配置；项目绑定 Git 仓库后在独立 `git worktree` 执行任务，流式事件回传任务详情，自动 commit/尽力 push 并写入 Memo/Submission、推进 review；设置 → 本地 Runtime 管理 Token / Runtime / 仓库绑定。详见 [docs/local-cli-daemon.md](./docs/local-cli-daemon.md)。
- **部署**：单端口托管前端静态文件 + GraphQL HTTP + WebSocket；提供 Dockerfile 与部署文档

## 快速开始（开发）

```bash
pnpm install
cp config.example.yml config.yml   # 可选：多模型配置（也可命名为 config.yaml）
pnpm dev:server      # GraphQL + WS: http://127.0.0.1:4000/graphql
pnpm dev             # 前端: http://127.0.0.1:5173
```

首次打开页面在登录页注册账号（自动加入默认工作区）。

## 模型配置（多模型 / 多角色）

服务端 Agent 的模型通过根目录 `config.yml`（或 `config.yaml`）配置，推荐从示例复制后修改：`cp config.example.yml config.yml`。`config.yml`、`config.yaml` 与旧版 `model-config.txt` 均已被 `.gitignore` 忽略，**不要提交真实密钥**；API Key 优先用 `apiKeyEnv` 引用环境变量。

```yaml
providers:
  opencode-go:
    apiKeyEnv: OPENCODE_API_KEY
  deepseek:
    apiKeyEnv: DEEPSEEK_API_KEY
  # 任意 OpenAI 兼容端点（本机 vLLM / Ollama / 网关）
  local-vllm:
    baseUrl: http://127.0.0.1:8000/v1
    apiKeyEnv: LOCAL_VLLM_API_KEY

models:
  flash:
    provider: opencode-go
    model: deepseek-v4.1-flash
  reviewer-pro:
    provider: deepseek
    model: deepseek-chat
  coder:
    provider: local-vllm
    model: qwen2.5-coder-32b-instruct

defaultModel: flash
roles:
  plan: flash
  coding: coder
  test: flash
  reviewer: reviewer-pro
  research: flash
```

- **查找顺序**：`WORKING_PLANE_MODEL_CONFIG` 指定的文件 → `WORKING_PLANE_ROOT/config.yml` → `config.yaml` → `model-config.txt`（旧版兼容）→ 当前工作目录下的同名文件；未设置 `WORKING_PLANE_ROOT` 时根目录即当前工作目录。
- **模型优先级**：`Task.team.modelId` 覆盖 → `WORKING_PLANE_AGENT_MODEL_<ROLE>`（如 `WORKING_PLANE_AGENT_MODEL_CODING`）→ 全局 `WORKING_PLANE_AGENT_MODEL` → `roles.<role>` → `defaultModel` → 内置默认模型（`opencode-go/deepseek-v4.1-flash`）。
- **providers（可选）**：Mastra 内置 provider（`openai`、`deepseek`、`opencode-go` 等）可只写 `apiKeyEnv` 或直接由环境变量提供密钥；自定义 OpenAI 兼容端点需 `baseUrl` + `apiKeyEnv`（或 `apiKey`）。
- **models**：模型别名表，值可写 `provider/model` 字符串或 `{ provider, model, baseUrl?, apiKeyEnv?, apiKey? }`；`defaultModel` 省略时取 `models` 中第一个，`roles` 省略的角色使用 `defaultModel`。
- 不写配置文件时使用内置默认模型（`opencode-go/deepseek-v4.1-flash`，需要 `OPENCODE_API_KEY`）；旧的 `model-config.txt` 仍兼容。完整示例见 [`config.example.yml`](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/config.example.yml)，Agent 侧说明见 [`docs/agent-guide.md`](./docs/agent-guide.md)。

## 生产构建与运行

```bash
pnpm build           # dist/（前端）+ dist-server/index.mjs（服务端包）
pnpm start           # 单端口 http://127.0.0.1:4000/ （可用 HOST/PORT 覆盖）
```

- 环境变量：`PORT`、`HOST`、`WORKING_PLANE_ROOT`、`WORKING_PLANE_DATA_DIR`、`WORKING_PLANE_DIST`、`REDIS_URL`、`WORKING_PLANE_PUBLIC_URL`（服务对外访问地址，如 Tailscale Serve 的 `https://<host>.ts.net:8443`；用于在 Agent 提示词中生成远程 Agent 的 GraphQL / MCP 接入路径，未配置时远程地址显示占位提示）
- 数据目录隔离：默认数据目录为 `<WORKING_PLANE_ROOT>/.agentworkingplane`；可设置 `WORKING_PLANE_DATA_DIR=/absolute/path`（或在 `~/.agentworking-plane/server.json` 写入 `{"dataDir":"/absolute/path"}`）将运行数据放到仓库外。切换后如需保留现有任务 / 附件 / Stage / Research 数据，可将原 `.agentworkingplane/` 内容复制到新的数据目录。
- 健康检查：`GET /health`
- 部署说明（Docker / Nginx / 多实例）：[`.agentworkingplane/Stage/deployment.md`](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/deployment.md)

## 桌面 APP（TinyJS 壳，可选）

`app/` 目录提供基于 [TinyJS](https://tinyjs.app)（`tinyjs.json` + txiki.js backend + 原生 WebView 窗口，验证版本 `tinyjs v0.76.1`）的远程 URL 桌面壳，取代此前的 Neutralinojs 方案（Step 42 保留为历史记录）。首次打开在本地启动页输入（或确认默认的）Tailscale 链接和端口，由 backend `probe` 探测可达性、保存地址后跳转远程 Working Plane 服务端页面；再次打开自动读取已保存地址连接，地址或端口不可达时回到启动页重新填写。`tinyjs.json` 的 `api` 门禁仅对本地启动页 `file://*` 放行，远程页面被禁止调用 backend API；前端与服务端零改动，数据与多用户协作仍在服务端。

```bash
curl -fsSL https://tinyjs.app/install | sh   # 安装 TinyJS CLI（v0.76.1 验证）
cd app
pnpm run dev                      # = tinyjs dev：启动页输入/确认服务端地址后进入独立窗口
pnpm run build                    # = tinyjs build：dist/Working Plane.app + dist/working-plane + dist/frontend
pnpm run build:universal          # 可选：Apple Silicon + Intel 通用 .app
pnpm run build:dmg                # 可选：同时生成 .dmg
pnpm run doctor                   # 环境自检（只读）
```

- 非离线应用：需要能访问所配置的服务端（Tailscale / 内网 / 公网 HTTPS）；打包产物运行时不依赖 Node.js。
- **绑定本地 CLI daemon**：`pnpm run dev/build` 会用 Bun 编译 `executables/working-plane-daemon` sidecar；App 启动时自动拉起 daemon（Token 来自系统钥匙串或 `~/.workingplane-daemon/config.json`，启动页可填 Token/开关自动启动），退出时停止；详见 `app/README.md` 与 `docs/local-cli-daemon.md`。
- 默认服务端地址配置在 `app/src/backend/main.js` 的 `DEFAULT_SERVER_URL`；用户修改后的地址保存在 TinyJS 应用存储（`store.json` 的 `workingPlaneServerUrl`，macOS 路径 `~/Library/Application Support/app.workingplane.desktop/store.json`），删除该文件可重置为首次打开状态。
- 文件操作等外部能力依赖系统 WebView：Windows WebView2 支持 File System Access API；macOS WKWebView / Linux WebKitGTK 自动回退为只读快照（`webkitdirectory` / 拖拽）；需要完整 Chromium 文件能力时使用浏览器访问 Web 端（桌面壳不再提供 Neutralino 的 `chrome` 模式）。
- 详细说明见 [`app/README.md`](./app/README.md)；实现与验证记录见 [Step 44](./.agentworkingplane/Stage/step44-tinyjs-desktop-shell.md)。
- 注意：app 的 `.build/` 与 `dist/` 已由 `app/.gitignore` 忽略，不随仓库提交。

## Apollo MCP Server（Agent）

```bash
# 在页面 Settings → Agent Connection → Agent API Token 生成 Token
WORKING_PLANE_AGENT_TOKEN="wp_agent_..." \
  ~/.rover/bin/apollo-mcp-server-v2.1.0 mcp/apollo-mcp.yaml
# MCP Streamable HTTP: http://127.0.0.1:8001/mcp
```

详见 [mcp/README.md](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/mcp/README.md) 与 Agent Skill 文件 [skills/working-plane/SKILL.md](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/skills/working-plane/SKILL.md)。
Settings → Agent Connection 的「Agent 提示词」也可以直接复制带当前工作区信息的提示词给其他 Agent；配置 `WORKING_PLANE_PUBLIC_URL` 后，提示词会同时列出远程 Agent 的 GraphQL（`<public-url>/graphql`）与应用内 MCP（`<public-url>/agent-mcp`）路径。

## 文档索引

- [llms.txt](./llms.txt)：Agent 入口索引（核心概念、工作流、MCP、站点 Markdown 直链）
- [项目文档索引](./docs/README.md) · [架构总览](./docs/architecture.md) · [本地 CLI daemon](./docs/local-cli-daemon.md) · [Agent 接入指南](./docs/agent-guide.md) · [任务讨论与 @提及](./docs/task-comments.md) · [出站 Webhook v2](./docs/webhooks.md) · [只读分享链接](./docs/share-links.md) · [项目周期 Cycle](./docs/cycles.md) · [项目交付模块 Module](./docs/modules.md) · [项目分支与回滚（阶段 1–4 已实现）](./docs/project-branches.md) · [任务类型与自定义字段](./docs/custom-fields.md) · [可复用 Skills 库](./docs/skills.md) · [Agent 活动流 / 预算](./docs/agent-activity-budgets.md) · [配置即代码](./docs/project-config.md) · [外部 Intake Form](./docs/intake-forms.md) · [Time Tracking](./docs/time-tracking.md) · [项目级角色与访客](./docs/project-roles.md) · [审计日志过滤与导出](./docs/audit-log.md) · [Documents 增强](./docs/documents-advanced.md) · [指标可观测与压测基线](./docs/observability-metrics.md) · [交互便捷性](./docs/interaction-convenience.md) · [敏感数据扫描](./docs/sensitive-data-scan.md) · [审计外部转发](./docs/audit-forwarding.md) · [通知偏好与邮件](./docs/notification-email.md) · [Initiative](./docs/initiatives.md) · [专家与助手](./docs/expert-assistants.md) · [长期记忆与规则](./docs/agent-memory.md) · [上下文链接与反链](./docs/context-links.md) · [RAG 知识检索（LightRAG）](./docs/rag.md) · [站内固定内容 `/content` 与上下文拷贝](./docs/content.md) · [压力测试计划](./docs/stress-test-plan.md) · [Linear P1 吸纳](./docs/linear-p1.md)
- [工作流图解（站点静态页）](https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/workflow.html)
- [Step 1：可行性评测报告](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step1-feasibility-report.md)
- [Step 2：最小实现（Task/Team + Apollo）](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step2-minimal-implementation.md)
- [Step 3：Activity / Workspace / Repo + actor context](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step3-graphql-coverage.md)
- [Step 4：多用户基础（Cookie 会话 / 六字段 / 乐观锁 / 认领）](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step4-multi-user.md)
- [Step 5：实时同步（Subscriptions）](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step5-realtime.md)
- [Step 6：Agent API Token + Apollo MCP Server](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step6-agent-mcp.md)
- [Step 7：Agent 权限 Scope](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step7-agent-scopes.md)
- [Step 8：任务可见性 / 多工作区隔离](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step8-workspace-isolation.md)
- [Step 9：多实例 Redis PubSub](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step9-redis-pubsub.md)
- [Step 10：静态部署与打包](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step10-deployment.md)
- [Step 11：桌面端 TinyJS 桥退场](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step11-tinyjs-retirement.md)
- [Step 12：Area / Project 迁移到服务端 GraphQL](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step12-projects-graphql.md)
- [Step 13：按 Jira 模式收敛工作区模型](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step13-jira-workspace-model.md)
- [Step 42：Neutralinojs 桌面壳（Web 端直接打包 APP，历史方案）](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step42-neutralino-desktop-shell.md)
- [Step 43：API 文档自动化改进（PR 校验 / 服务端 API 覆盖 / 告警清零）](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step43-api-docs-automation.md)
- [Step 44：桌面壳迁移至 TinyJS（替换 Neutralinojs）](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/step44-tinyjs-desktop-shell.md)
- [调研：Web 端直接打包为桌面 APP 可行性报告（Neutralinojs 方向）](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Research/research-web-app-packaging-neutralino.md)
- [备选方案（暂不实施）：服务端常驻 pi Agent](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/backlog-resident-pi-agent.md)
- [部署指南](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/deployment.md)

## 项目主页（GitHub Pages）

项目主页源码在 [`site/`](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/tree/main/site)，线上地址：<https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/>（工作流图解：<https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/workflow.html>，Agent 索引：<https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/llms.txt>）。站点使用 React 19 + Vite + Tailwind CSS，资源走相对路径以兼容 GitHub Pages 子路径；构建时先运行 TypeDoc 从 `src/` 与 `server/` 生成 `docs/api`，再复制到 `site/dist/api`，同时把 `llms.txt`、`README.md`、`app/README.md` 与 `docs/*.md` 发布为稳定 Markdown 直链并写入 `.nojekyll`。`site/dist` 与 `docs/api` 均为生成物，不入库。

```bash
pnpm site:dev        # 本地开发主页: http://localhost:5180
pnpm site:typecheck  # 站点 TypeScript 检查
pnpm site:build      # TypeDoc + 站点类型检查 + Vite 构建 → site/dist
pnpm site:preview    # 本地预览构建产物: http://localhost:4180
```

站点发布在 `gh-pages` 分支，由该分支根目录提供页面（Settings → Pages → Source: Deploy from a branch → `gh-pages` / `(root)`）。`push main`（改动 `site/**`、`README.md`、`app/README.md`、`llms.txt`、`docs/**/*.md`、`src/**`、`server/**`、TypeDoc / tsconfig 配置或依赖等路径时）或手动触发 `.github/workflows/pages.yml`（Actions → Deploy project site to GitHub Pages → Run workflow）会自动运行 `pnpm site:build`，再用 `peaceiris/actions-gh-pages@v4` 把 `site/dist` 强制 orphan 推送到 `gh-pages` 分支；不需要配置任何额外密钥，使用仓库默认的 `GITHUB_TOKEN`。PR 阶段由 `.github/workflows/docs-check.yml` 对相关路径执行同一 `pnpm site:build` 校验（只校验、不部署），避免注释 / TypeDoc 配置问题在合并后才暴露。

## 许可证

本项目采用 [Apache License 2.0](./LICENSE) 开源许可证。

- 许可证全文：[LICENSE](./LICENSE)
- 版权与归属声明：[NOTICE](./NOTICE)（Tiny-Agentic-Working-Plane-Apollo，Copyright 2026 math4mad）
- 版权归属：项目代码为作者独立构思与创作，不依赖公司或集体资源；Copyright 2026 math4mad。
- 第三方依赖声明：[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)（由 `node scripts/generate-third-party-notices.mjs` 生成，覆盖生产依赖）；分发时请保留本项目的 `LICENSE`、`NOTICE` 与第三方声明文件。
- 依赖许可证扫描记录与兼容性结论：[docs/license-compliance.md](./docs/license-compliance.md)

## 目录结构

```
server/            Node B/S 服务（Apollo Server / graphql-ws / 存储 / 鉴权 / 工作区）
src/               前端（React 19 + TanStack Router + Redux UI 状态 + Apollo Client）
site/              项目主页（React + Vite + Tailwind 落地页，构建产物 site/dist 不入库）
app/               TinyJS 桌面壳工程（远程 URL 独立窗口；.build/ 与 dist/ 不入库）
mcp/               Apollo MCP Server 配置、schema 与 GraphQL 操作文件
config.example.yml 多模型配置示例（复制为 config.yml / config.yaml；真实配置文件已被 .gitignore 忽略）
.agentworkingplane/Stage/  Stage 阶段报告（统一存放，Agent 写入路径）
.agentworkingplane/Research/  Research 调研报告（统一存放，Agent 写入路径）
docs/              项目文档（预留，入口 docs/README.md；不再存放 Stage / Research 报告）
dist/              前端构建产物（pnpm build:web）
dist-server/       服务端单文件包（pnpm build:server）
```

> `.agentworkingplane/` 下的运行时数据（任务、活动、附件、Memo、Review、索引与 context-map 等）默认被 `.gitignore` 忽略，本地保留、不随仓库提交；仅 `Stage/` 与 `Research/` 报告目录纳入版本管理。
