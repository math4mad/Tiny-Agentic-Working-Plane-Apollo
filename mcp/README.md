# Apollo MCP Server（Agent 接入）

把 Working Plane 的 GraphQL 操作暴露成 MCP 工具，供外部 Agent（Claude Desktop、Goose、opencode 等）调用。

## 1. 启动前提

1. 启动 B/S GraphQL 服务：

   ```bash
   pnpm dev:server   # http://127.0.0.1:4000/graphql
   ```

2. 由已登录的 Human 用户在页面 **Settings → Agent Connection → Agent API Token** 生成 Token（明文只显示一次），
   或通过 GraphQL 创建：

   ```bash
   curl -s http://127.0.0.1:4000/graphql \
     -H 'content-type: application/json' \
     -H "cookie: wp_session=<你的会话 Cookie>" \
     -d '{"query":"mutation { createAgentToken(input: { name: \"pi-worker\", modelId: \"deepseek-v4\" }) { token agent { id name } } }"}'
   ```

## 2. 启动 Apollo MCP Server

本机已安装 `~/.rover/bin/apollo-mcp-server-v2.1.0`。在项目根目录执行：

```bash
export WORKING_PLANE_AGENT_TOKEN="wp_agent_..."
~/.rover/bin/apollo-mcp-server-v2.1.0 mcp/apollo-mcp.yaml
```

- MCP 端点：`http://127.0.0.1:8001/mcp`（Streamable HTTP）
- 配置文件：[apollo-mcp.yaml](./apollo-mcp.yaml)
- Schema：[schema.graphql](./schema.graphql)（由 `server/graphql/schema.ts` 生成；schema 变更后需重新生成）
- 操作文件：[operations/](./operations) 下的 `.graphql` 文件，一个文件一个操作

重新生成 schema：

```bash
./node_modules/.bin/tsx -e "import { makeExecutableSchema } from '@graphql-tools/schema'; import { printSchema } from 'graphql'; import { typeDefs } from './server/graphql/schema'; console.log(printSchema(makeExecutableSchema({ typeDefs })))" > mcp/schema.graphql
```

## 3. 已暴露的 MCP 工具

| 工具名 | 类型 | 说明 |
| --- | --- | --- |
| `ListTasks` | Query | 按 `status / bucket / view` 列出任务（含 Team、版本、认领、阻塞数与 `engagement` 互动计数） |
| `GetTask` | Query | 按 id 读取单个任务（含 `engagement`；Agent 每次调用会自动记一次 Agent 点击 + 一次 Agent 阅读） |
| `ListTrash` | Query | 读取垃圾箱（任务卡摘要 / deletedAt / expiresAt / deletedBy；需 `TASKS_READ` + 可见性） |
| `GetTrashSettings` | Query | 读取工作区垃圾箱保留设置（需 `TASKS_READ`） |
| `GetActivity` | Query | 读取任务的备忘录 / 提交 / 评论 |
| `ListTaskComments` | Query | 分页读取任务级讨论评论（`taskId / limit / cursor`；时间正序、仅未删除；需 `ACTIVITY_READ`） |
| `ReadMemoBody` | Query | 读取备忘录 Markdown 正文 |
| `ReadReviewBody` | Query | 读取评论正文 |
| `CreateTask` | Mutation | 创建任务卡（可一次携带 Team 角色配置、依赖 `blockedBy`） |
| `UpdateTask` | Mutation | 更新任务（支持 `expectedVersion` 乐观锁） |
| `ClaimTask` / `ReleaseTask` | Mutation | 认领 / 释放任务（30 分钟超时自动释放；认领 open 任务自动进入 in_progress，触发 todo->doing 钩子） |
| `SubmitTaskForReview` | Mutation | Agent 完成工作后将任务置为 `review` 等待人工评审（in_progress -> review，触发 doing->review 钩子） |
| `UpdateProjectOverview` | Mutation | 更新项目 Overview 概览文字（Markdown） |
| `ListSavedViews` | Query | 列出当前主体可见的保存视图（共享视图 + 自己的个人视图；可按 `projectId` 过滤；需 `TASKS_READ`） |
| `CreateSavedView` / `UpdateSavedView` / `DeleteSavedView` | Mutation | 维护自定义保存视图（筛选/分组/排序/展示/共享/置顶；更新支持 `expectedVersion`；需 `TASKS_WRITE`） |
| `ProjectMilestones` | Query | 列出项目里程碑及其实时进度（`total / todo / inProgress / review / done / percent`；需 `WORKSPACE_READ`） |
| `CreateMilestone` / `UpdateMilestone` / `DeleteMilestone` | Mutation | 里程碑 CRUD；删除时解除任务 `milestoneId`（需 `WORKSPACE_WRITE`） |
| `ProjectCycles` / `GetCycle` | Query | 项目周期（Cycle）列表 / 单个周期（含实时进度 `total / todo / inProgress / review / done / percent`；需 `WORKSPACE_READ` 且项目可见） |
| `CreateCycle` / `UpdateCycle` / `DeleteCycle` / `CompleteCycle` | Mutation | 周期 CRUD / 完成（支持 `expectedVersion`；`CompleteCycle` 可选 `migrateToCycleId` 迁移未完成任务；删除解除任务 `cycleId`；需 `WORKSPACE_WRITE`） |
| `ProjectModules` / `GetModule` | Query | 项目交付模块（Module）列表 / 单个模块（含实时进度 `total / todo / inProgress / review / done / percent`；需 `WORKSPACE_READ` 且项目可见） |
| `CreateModule` / `UpdateModule` / `DeleteModule` | Mutation | 模块 CRUD（支持 `expectedVersion`；删除从任务 `moduleIds` 移除；需 `WORKSPACE_WRITE`） |
| `ProjectTaskTypes` / `GetTaskType` | Query | 项目任务类型（TaskType）列表 / 单个类型（需 `WORKSPACE_READ` 且项目可见） |
| `CreateTaskType` / `UpdateTaskType` / `DeleteTaskType` | Mutation | 任务类型 CRUD（支持 `expectedVersion`；删除清空任务 `typeId` 与字段引用；需 `WORKSPACE_WRITE`） |
| `ProjectCustomFields` / `GetProjectCustomField` | Query | 项目自定义字段定义列表 / 单个字段（需 `WORKSPACE_READ` 且项目可见） |
| `CreateProjectCustomField` / `UpdateProjectCustomField` / `DeleteProjectCustomField` | Mutation | 自定义字段定义 CRUD（支持 `expectedVersion`；删除清理任务 `customFields` 键；需 `WORKSPACE_WRITE`） |
| `UpdateProjectEstimateSystem` | Mutation | 设置项目级可选 Estimate 估算系统（`none` 关闭 / `points` / `categories` / `time`；需 `WORKSPACE_WRITE`；审计 `project.estimate_system_updated`） |
| `ListSkills` / `GetSkill` | Query | 工作区 Skills 库列表（可传 `projectId` 过滤工作区级 + 该项目适用项）/ 单个 Skill（需 `TASKS_READ`；Agent `allowedProjectIds` 限制项目专属 Skill） |
| `AgentRunEvents` | Query | 读取一次运行的持久化活动流事件（`activityType / message / seq`；支持 `afterSeq` 增量重放；需 `TASKS_READ` 且任务/项目可见） |
| `RequestAgentInput` / `SubmitAgentInput` | Mutation | Needs Input：`RequestAgentInput` 将运行中 Agent 置 waiting_input 并写 elicitation 提示；`SubmitAgentInput` 记录回复并续跑（旧 run cancelled + 新 run previousRunId 关联；需 `TASKS_WRITE` + `ACTIVITY_WRITE`） |
| `UpdateAgentTokenBudget` | Mutation | 设置 Agent Token 月度 token/费用软上限（仅 Human 工作区 owner/admin；审计 `agent_token.budget_updated`） |
| `CreateSkill` / `UpdateSkill` / `SetSkillEnabled` / `DeleteSkill` | Mutation | Skills CRUD / 启停（支持 `expectedVersion`；Human owner/admin 或带 `WORKSPACE_WRITE` 的 Agent Token；删除清理 `Expert.skillIds`；审计 `skill.*` 不含 instructions 全文） |
| `ListProjectUpdates` / `CreateProjectUpdate` / `UpdateProjectUpdate` / `DeleteProjectUpdate` | Query / Mutation | 项目健康更新：`health: on_track | at_risk | off_track` + Markdown 正文（读需 `WORKSPACE_READ`，写需 `WORKSPACE_WRITE`） |
| `GetTaskAgentSession` | Query | 读取任务级 Agent 会话摘要：delegate、状态（idle / active / waiting_input / completed / failed / cancelled）、最近运行列表（需 `TASKS_READ`） |
| `RunDelegatedAgent` | Mutation | 运行任务当前被委派的专家（`input: { taskId, extraInstructions? }`；外部 Agent 由委派 webhook/MCP 认领；需 `TASKS_WRITE + ACTIVITY_WRITE`） |
| `ListWebhookEndpoints` / `GetWebhookEndpoint` / `ListWebhookDeliveries` | Query | 读取工作区出站 Webhook 端点（secret 脱敏）与投递日志（新→旧、`endpointId/limit/cursor` 分页；仅 Human 工作区 owner/admin） |
| `CreateWebhookEndpoint` / `UpdateWebhookEndpoint` / `DeleteWebhookEndpoint` / `RotateWebhookSecret` / `TestWebhookEndpoint` / `RedeliverWebhookDelivery` | Mutation | 出站 Webhook 端点管理、轮换 secret（新 secret 仅返回一次）、发送 `webhook.test`、手动重放投递记录（新 delivery id 保留 event_id）；仅 Human 工作区 owner/admin |
| `ListShareLinks` | Query | 列出工作区只读分享链接（可按 `resourceKind/resourceId` 过滤，含 token / viewCount / active；仅 Human 工作区 owner/admin） |
| `CreateShareLink` / `RevokeShareLink` / `RotateShareLinkToken` | Mutation | 为 Project / SavedView 创建只读分享链接（可设 `expiresAt`）、撤销（立即 404）、轮换 token（旧 token 立即失效）；仅 Human 工作区 owner/admin |
| `Inbox` / `InboxUnreadCount` / `TaskSubscriptions` | Query | 当前 Human 用户的 Inbox 通知（全部/未读/高优、snooze 隐藏）、未读数量与订阅任务列表（需 Cookie 登录） |
| `MarkNotificationRead` / `MarkAllNotificationsRead` / `SnoozeNotification` / `SubscribeTask` / `UnsubscribeTask` | Mutation | 标记已读/未读、全部已读、稍后提醒、订阅/退订任务（需 Cookie 登录） |
| `ListProposals` | Query | 列出提案（可按 `projectId` 过滤；返回稳定 `uri`） |
| `GetProposal` | Query | 按 id 读取单个提案（含 `uri`：`workingplane://workspace/<workspaceId>/proposal/<proposalId>`） |
| `CreateProposal` / `UpdateProposal` / `DeleteProposal` | Mutation | 新建 / 更新 / 删除提案（删除时保留任务并解除归属） |
| `DeleteTask` | Mutation | 删除任务并联动清理协作记录 |
| `RestoreTask` | Mutation | 从垃圾箱恢复任务（保留关联协作记录；需 `TASKS_WRITE` + 任务可见） |
| `PurgeTrashTask` | Mutation | 永久删除垃圾箱中的任务并清理关联记录（需 `TASKS_WRITE` + 任务可见） |
| `UpdateTrashSettings` | Mutation | 更新垃圾箱保留天数（1–365；仅 Human 成员，Agent 远程 MCP 不暴露） |
| `CreateMemo` | Mutation | 添加备忘录 |
| `CreateSubmission` | Mutation | 记录提交（hash / machine / note） |
| `CreateReview` | Mutation | 添加评论 |
| `CreateTaskComment` / `UpdateTaskComment` / `DeleteTaskComment` | Mutation | 任务讨论评论写操作（一层回复、Markdown、`mentions[]`；编辑/删除仅作者或 Human owner/admin；需 `ACTIVITY_WRITE`；@提及生成 `comment_mention` 通知） |
| `SubmitTaskAcceptance` | Mutation | 提交独立审查/验收记录（`conclusion: approved | changes_requested`、`comment?`、`evidence?`、`commit?`）；仅 `status=review` 任务可提交；更新任务 `reviewStatus / reviewedBy / reviewedAt / reviewCommit` 并写入 `acceptances[]` 与时间轴（需 `TASKS_WRITE + ACTIVITY_WRITE`） |
| `GetTaskAcceptances` | Query | 读取任务的审查/验收记录（需 `ACTIVITY_READ` 且任务可见） |
| `ListDecisionEvidence` / `ListRunDecisionEvidence` | Query | 读取任务 / 运行的关键决策证据卡 KDEC（需 `ACTIVITY_READ` + 可见性） |
| `CreateDecisionEvidence` | Mutation | 新建 KDEC（需 `ACTIVITY_WRITE` + 项目 `write_activity`；外部 Agent 强制 `provenance.generator=mcp:<agentName>`；服务端校验双类锚点与 surfaced，`decision` 必填 `alternatives`） |
| `UpdateDecisionEvidence` | Mutation | Human 裁定 / 核验 / 语义关联确认 KDEC（仅 Human，`expectedVersion` 乐观锁；Agent 不在远程 MCP 暴露） |

| `DeleteActivity` | Mutation | 删除一条协作记录 |
| `ListAttachments` | Query | 列出项目附件（可按 `projectId`、`kind: general/stage/research` 过滤），返回 kind / title / summary / URL / downloadUrl / researchUri / Markdown 片段 |
| `DeleteAttachment` | Mutation | 删除项目附件并清理磁盘文件 |
| `ListReferences` | Query | 列出项目参考资料（外部网页 / 书籍 / 工具链接，含分类、标签、状态与备注；可按 `projectId` 过滤） |
| `CreateReference` / `UpdateReference` / `DeleteReference` | Mutation | 新建 / 更新 / 删除项目参考资料（需 `WORKSPACE_WRITE`） |
| `ListRetroEntries` | Query | 列出项目复盘沉淀（踩坑教训 / 最佳实践 / 关键决策 / Human-Agent 协作，含背景、根因、结论与关联；可按 `projectId` 过滤） |
| `CreateRetroEntry` / `UpdateRetroEntry` / `DeleteRetroEntry` | Mutation | 新建 / 更新 / 删除复盘沉淀条目（需 `WORKSPACE_WRITE`） |
| `ListResearchReports` | Query | 列出旧 Research 报告（含稳定 `uri` 与 `bodyUrl`） |
| `GetResearch` | Query | 按 id 读取研究报告元数据（兼容 Research 附件与旧 Research 报告；返回 `uri`、`bodyUrl`：Research 附件用 `bodyUrl` 取正文，旧 Research 报告用 `researchBody(id)` 取正文） |
| `GetUsageSummary` | Query | 模型调用用量汇总与五维分组（`filter` 支持 from/to/days/projectId/taskId/role/provider/model/status/runId） |
| `GetUsageBreakdown` | Query | 按指定维度（`project` / `task` / `role` / `model` / `provider`）聚合用量 |
| `GetUsageSeries` | Query | 按 UTC 日期聚合用量趋势（补齐空日） |
| `ListUsageCalls` | Query | 分页列出模型调用明细（新→旧；limit 默认 20、最大 200） |
| `ExportUsageCsv` | Query | 导出当前筛选条件的用量明细 CSV 文本 |
| `GetUsageMeta` | Query | 用量账本与定价表元信息（版本 / 是否配置 / 币种 / 保留策略） |
| `AgentRuns` / `GetAgentRun` / `ListAgentRuns` | Query | 读取 Agent 运行记录 / 单次运行详情（生命周期状态、迁移历史、失败分类与脱敏摘要、重试关系）/ 按项目、任务、生命周期、失败分类、活动项、时间范围筛选并分页的运行列表 |
| `AgentRunTrace` | Query | 读取运行 Trace（span 树，带 `limit` 上限与 `totalSpans` / `truncated` / `limit` 元信息；默认 200，最大 1000） |
| `RunAgent` / `RunPlanAgent` / `RunTeamPipeline` / `CancelAgentRun` | Mutation | 触发单角色 / Team Agent 运行与取消运行（需对应写权限 Scope）；`RunAgent` / `RunPlanAgent` / `RunTeamPipeline` 的 `input` 支持可选 `expertId` 使用工作区专家配置 |
| `RetryAgentRun` | Mutation | 重试已结束的运行：创建新 run 并记录 `previousRunId` 关联；原 run 保留；仅终态运行可重试（需 `TASKS_WRITE + ACTIVITY_WRITE`）；原运行使用专家时沿用专家配置 |
| `ListExperts` / `GetExpert` | Query | 读取当前工作区可见的专家（Assistant）配置；`Expert` 含 `canEdit / canUse` 计算字段（需 `TASKS_READ`；member 仅可见已启用且允许 member 使用的专家） |
| `ListExpertTemplates` | Query | 列出 6 个静态助手市场模板（内置无网络依赖；需 `TASKS_READ`） |
| `CreateExpert` / `UpdateExpert` / `DeleteExpert` / `AddExpertFromTemplate` | Mutation | 专家 CRUD 与模板一键添加；**仅 Human 工作区所有者 / 管理员**可调用（Agent Token 调用返回 `FORBIDDEN`）；`UpdateExpert` 支持 `expectedVersion` 乐观锁，版本冲突返回 `CONFLICT` |
| `ListMemories` / `GetMemory` | Query | 读取当前主体可见的长期记忆 / 规则（工作区共享 + 可见专家 Notes；遵守 private 任务来源可见性；需 `TASKS_READ`） |
| `CreateMemory` / `RememberMemory` | Mutation | 创建 / 「记住」长期记忆（需 `TASKS_WRITE`）；Human 按作用域权限（工作区 owner/admin；专家 `editRoles`）；Agent Token 仅可创建带来源且非常驻的 `background / lesson`（`sourceTaskId / sourceRunId / sourceActivityId / sourceUri` 至少一项） |
| `UpdateMemory` / `SetMemoryEnabled` / `DeleteMemory` | Mutation | 修改 / 启停 / 删除记忆；**仅 Human**（按作用域权限，`expectedVersion` 乐观锁，冲突返回 `CONFLICT`）；Agent Token 调用返回 `FORBIDDEN` |
| `GetEntityLinks` / `GetEntityBacklinks` / `ResolveEntity` | Query | 查询实体的出链 / 反链与 URI 解析（参数 `uri` 或 `kind + id`，`linkType` 可选）；需 `TASKS_READ`；按当前主体可见性过滤（private 任务端点整条省略），跨工作区 URI 返回 `BAD_USER_INPUT`，已删除目标带 `dangling=true` |
| `RagStatus` / `RagSearch` | Query | RAG 知识检索（LightRAG）：读取索引状态 / 检索工作区共享知识（Documents / Research / Stage / Memo / Task / Proposal），返回回答与 `workingplane://` 引用溯源；LightRAG 不可用时自动回退本地关键词检索（`usedLightRag=false` / `fallbackReason`）；需 `TASKS_READ` |
| `ClipReference` | Mutation | 抓取参考资料 URL 的网页正文并保存为固定站内 Markdown 快照（轻量 HTML → Markdown，失败时 `snapshot.status=failed` 并记录 `error`）；返回 `snapshot { status title finalUrl fetchedAt bytes hash error contentUrl }`（`contentUrl` 按当前请求 origin 动态拼接为 `<origin>/content/reference/<id>`）；需 `WORKSPACE_WRITE`（项目受限 Token 仅可操作范围内资料） |
| `RagSync` | Mutation | 将工作区共享知识源增量同步到 LightRAG 索引（`force=true` 重建）；Human 仅工作区所有者 / 管理员，Agent Token 需 `WORKSPACE_WRITE`；写审计 `rag.synced` |

> 附件上传使用 GraphQL multipart request（浏览器端 `UploadHttpLink` → `uploadAttachment` mutation，需 `Apollo-Require-Preflight` 头）；二进制 `Upload` 变量不适合作为 MCP JSON 工具参数，因此 MCP 仅暴露列表与删除。

Agent 通过 Token 访问时，活动记录的 `actor.kind = agent`、`actor.name = Agent 名称`、`actor.modelId = 模型标识`；`reporterId` 为 `null`（不是 Human User）。

## 4. 权限范围（Scope）

创建 Token 时可指定 `scopes`；省略时默认授予全部 7 个范围（兼容旧行为）。可用范围：

| Scope | 允许操作 |
| --- | --- |
| `TASKS_READ` | `ListTasks / GetTask / ListTrash / GetTrashSettings`、`taskChanged` 订阅、`ListSavedViews`、`GetTaskAgentSession`、`agentRoles / agentRuns / agentRun / agentRunList / agentRunTrace`、`agentRunEvent` 订阅（含 `runId + afterSeq` 重放）、`experts / expert / expertTemplates / checkExpertModel`、`memories / memory`、`entityLinks / entityBacklinks / resolveEntity`、`usageSummary / usageBreakdown / usageSeries / usageCalls / exportUsageCsv / usageMeta`、`ragStatus / ragSearch`（MCP `RagStatus / RagSearch`） |
| `TASKS_WRITE` | `CreateTask / UpdateTask / ClaimTask / ReleaseTask / DeleteTask / RestoreTask / PurgeTrashTask`、`CreateSavedView / UpdateSavedView / DeleteSavedView`、`RunDelegatedAgent`、`cancelAgentRun` / `retryAgentRun`（另需 `ACTIVITY_WRITE`）、受控 `CreateMemory / RememberMemory`（仅带来源的非常驻 lesson/background；更新/删除/规则需 Human） |
| `ACTIVITY_READ` | `GetActivity / ReadMemoBody / ReadReviewBody / GetTaskAcceptances / ListTaskComments / ListDecisionEvidence / ListRunDecisionEvidence`、`activityChanged` / `taskCommentChanged` 订阅（含 `acceptances`） |
| `ACTIVITY_WRITE` | `CreateMemo / CreateSubmission / CreateReview / DeleteActivity / CreateTaskComment / UpdateTaskComment / DeleteTaskComment / CreateDecisionEvidence`、`SubmitTaskAcceptance`（另需 `TASKS_WRITE`，支持 `decisionIds`）；`UpdateDecisionEvidence` 仅 Human |
| `WORKSPACE_READ` | `workspace / contextMap / researchReports / researchReport / researchBody / users / attachments / referenceEntries / retroEntries / proposals / ProjectMilestones / ListProjectUpdates / stages / gitTree / readme` |
| `WORKSPACE_WRITE` | `createResearch / uploadAttachment / deleteAttachment / createReference / updateReference / deleteReference / createRetroEntry / updateRetroEntry / deleteRetroEntry / CreateMilestone / UpdateMilestone / DeleteMilestone / CreateProjectUpdate / UpdateProjectUpdate / DeleteProjectUpdate` |
| `REPO_READ` | `stages / stageBody / gitTree / readme` |

越权调用返回 GraphQL 错误 `extensions.code = FORBIDDEN`、`extensions.requiredScope = <缺失的 scope>`；MCP 工具调用会返回包含该错误文本的结果。

## 5. 给其他 Agent 的 Skill / 提示词

- 通用 Skill 文件：[../skills/working-plane/SKILL.md](../skills/working-plane/SKILL.md)（可复制到 Agent 的 skills 目录）
- 页面内可复制提示词：**Settings → Agent Connection → Agent 提示词**（自动带上当前工作区名称与 `workspaceId`）

## 6. 安全与限制

- Token 仅以 SHA-256 哈希保存在 `~/.agentworking-plane/agents.json`，按工作区 `workspaceId` 隔离；可在页面或 `revokeAgentToken` mutation 中吊销。
- Token 按住户授予的 scope 限定 API 能力；旧版本无 `scopes` 字段的 Agent 记录按全部范围处理。不要泄露 Token，泄露后立即吊销。
- Agent Token 不能管理用户 / Token / 切换工作区 / 管理专家配置（这些仍仅限 Human 会话）；专家配置只能收窄模型 allowlist、工具白名单与审批策略，不保存任何密钥。
- 专家 CRUD 写操作仅限 Human 工作区所有者 / 管理员，并写入实例审计日志（不记录 Job / 技能全文）；运行时 `expertId` 运行记录会保存 `expertId / expertName`，重试时沿用专家。
- 当前使用静态 Header 注入 Token（`WORKING_PLANE_AGENT_TOKEN`）；如改为多租户/每客户端透传，可将 `headers.Authorization` 改为 `forward_headers: [authorization]` 并使用 MCP 客户端提供的凭据。

## 7. Linear P1 新增工具与远程 MCP 端点

新增操作文件（由 `mcp/operations/*.graphql` 暴露为 Apollo MCP 工具，已同步重新生成 `mcp/schema.graphql` 与 `server/remoteMcpOperations.generated.ts`）：

- Triage：`ListTriageQueue`、`GetTriageRules`、`CreateTriageRule`、`UpdateTriageRule`、`DeleteTriageRule`、`AcceptTriageTask`、`DeclineTriageTask`、`MarkTriageDuplicate`、`SnoozeTriageTask`
- 关系与工作流：`TaskRelations`、`CreateTaskRelation`、`DeleteTaskRelation`、`MergeDuplicateTasks`、`GetProjectWorkflowSettings`、`UpdateProjectWorkflowSettings`
- Automations：`ListAutomations`、`GetAutomation`、`ListAutomationRuns`、`CreateAutomation`、`UpdateAutomation`、`DeleteAutomation`、`RunAutomation`
- 搜索与批量：`SearchWorkspace`、`BatchUpdateTasks`
- Guidance / Connectors：`GetAgentGuidance`、`UpdateAgentGuidance`、`ListMcpConnectors`、`GetMcpConnector`、`ProbeMcpConnector`、`CreateMcpConnector`、`UpdateMcpConnector`、`DeleteMcpConnector`
- Insights / Review 队列：`GetInsights`、`ListReviewQueue`
- Documents：`ListDocuments`、`GetDocument`、`GetDocumentByShareToken`、`ListDocumentVersions`、`DocumentTemplates`、`CreateDocument`、`UpdateDocument`、`DeleteDocument`、`AddDocumentComment`、`RotateDocumentShareToken`
- Task comments（Plane P0）：`ListTaskComments`（`ACTIVITY_READ`）、`CreateTaskComment`、`UpdateTaskComment`、`DeleteTaskComment`（`ACTIVITY_WRITE`）；@提及与可见性规则、订阅者通知与 Inbox `mentionsOnly` 过滤（Inbox 仅 Human 会话）详见 `docs/task-comments.md`
- Outbound webhooks v2（Plane P0-2）：`ListWebhookEndpoints`、`GetWebhookEndpoint`、`ListWebhookDeliveries`（`WORKSPACE_READ`）；`CreateWebhookEndpoint`、`UpdateWebhookEndpoint`、`DeleteWebhookEndpoint`、`RotateWebhookSecret`、`TestWebhookEndpoint`、`RedeliverWebhookDelivery`（`WORKSPACE_WRITE`）；实际 resolver 仅 Human 工作区 owner/admin 可用（Agent Token 返回 `FORBIDDEN`）；事件 / 签名 / 投递日志 / 重试 / 过滤详见 `docs/webhooks.md`
- Read-only share links（Plane P0-3a）：`ListShareLinks`（`WORKSPACE_READ`）；`CreateShareLink`、`RevokeShareLink`、`RotateShareLinkToken`（`WORKSPACE_WRITE`）；实际 resolver 仅 Human 工作区 owner/admin 可用；公开访问 `GET /share/<token>` 不经过 MCP / GraphQL 鉴权；详见 `docs/share-links.md`
- Project cycles（Plane P1-1a）：`ProjectCycles`、`GetCycle`（`WORKSPACE_READ`）；`CreateCycle`、`UpdateCycle`、`DeleteCycle`、`CompleteCycle`（`WORKSPACE_WRITE`）；`CreateTask / UpdateTask / GetTask / ListTasks` 选择集包含 `cycleId`；详见 `docs/cycles.md`
- Project modules（Plane P1-1b）：`ProjectModules`、`GetModule`（`WORKSPACE_READ`）；`CreateModule`、`UpdateModule`、`DeleteModule`（`WORKSPACE_WRITE`）；`CreateTask / UpdateTask / GetTask / ListTasks` 选择集包含 `moduleIds`；`ListSavedViews` 含 `filters.cycleId / filters.moduleId`；详见 `docs/modules.md`
- Agent activity / triggers / budgets（Plane P1-3b）：`AgentRunEvents`、`RequestAgentInput`、`SubmitAgentInput`（活动流 activityType/message、Needs Input 续跑）；`ListExperts / GetExpert / CreateExpert / UpdateExpert` 选择集含 `monthlyTokenBudget / monthlyCostBudgetUsd`；`ListMcpConnectors / GetMcpConnector / CreateMcpConnector / UpdateMcpConnector` 含 `credentialPolicy / credentialEnvVar`；`UpdateAgentTokenBudget`（仅 Human 管理）；详见 `docs/agent-activity-budgets.md`
- 审计日志过滤与导出（Plane P1-6b）：`WorkspaceAuditLog`、`ExportAuditLog`（均为 Human-only；实际 resolver 要求工作区 owner/admin 或实例管理员；支持 projectId / action / actor / target / 时间范围；导出脱敏）；详见 `docs/audit-log.md`
- 项目级角色（Plane P1-6a）：`ProjectMembers`（`WORKSPACE_READ`）；`SetProjectMember`、`RemoveProjectMember`（`WORKSPACE_WRITE`）；均为 Human-only（工作区 owner/admin 或项目 admin）；详见 `docs/project-roles.md`
- 轻量 Time Tracking / Worklog（Plane P1-5b）：`ListWorklogs`、`ActiveTimer`、`WorklogReport`、`ExportWorklogsCsv`（`TASKS_READ`）；`CreateWorklog`、`UpdateWorklog`、`DeleteWorklog`、`StartTimer`、`StopTimer`、`CancelTimer`（`TASKS_WRITE`）；Task 选择集含 `trackedMinutes`；`GetProjectWorkflowSettings / UpdateProjectWorkflowSettings` 含 `timeTrackingEnabled`；详见 `docs/time-tracking.md`
- 外部 Intake Form（Plane P1-5a）：`ListIntakeForms`、`GetIntakeForm`（`WORKSPACE_READ`）；`CreateIntakeForm`、`UpdateIntakeForm`、`DeleteIntakeForm`、`RotateIntakeFormToken`（`WORKSPACE_WRITE`）；均为 Human-only（远程 MCP `HUMAN_ONLY_TOOLS`，实际 resolver 仅工作区 owner/admin）；公开 `GET/POST /intake/<token>` 不经过 MCP / GraphQL 鉴权；详见 `docs/intake-forms.md`
- 配置即代码（Plane P1-4）：`ExportProjectConfig`（`WORKSPACE_READ` + 项目可见）返回 `config / yaml / json`；`ImportProjectConfig` 仅 Human 会话（远程 MCP `HUMAN_ONLY_TOOLS`，工作区 owner/admin）支持 `dryRun` 与 `conflictPolicy(skip|merge|overwrite)`；敏感字段拒绝、webhook secret 不导出；详见 `docs/project-config.md`
- Reusable Skills（Plane P1-3a）：`ListSkills`、`GetSkill`（`TASKS_READ`）；`CreateSkill`、`UpdateSkill`、`SetSkillEnabled`、`DeleteSkill`（`WORKSPACE_WRITE` 或 Human owner/admin）；`ListExperts / GetExpert / CreateExpert / UpdateExpert / AddExpertFromTemplate` 选择集含 `skillIds`；运行时按 基础角色/Expert Job → Skills → guidance → Memory 注入，运行记录保存 `skillIds/skillVersions`；详见 `docs/skills.md`
- Task types & project custom fields（Plane P1-2a/b）：`ProjectTaskTypes`、`GetTaskType`、`ProjectCustomFields`、`GetProjectCustomField`（`WORKSPACE_READ`）；`CreateTaskType`、`UpdateTaskType`、`DeleteTaskType`、`CreateProjectCustomField`、`UpdateProjectCustomField`、`DeleteProjectCustomField`、`UpdateProjectEstimateSystem`（`WORKSPACE_WRITE`）；`CreateTask / UpdateTask / GetTask / ListTasks` 选择集包含 `typeId`、`customFields`、`estimate`；`BatchUpdateTasks` 输入支持 `typeId/customFields/estimate`；`ListWorkspaceOrg` 项目选择集含 `estimateSystem`；详见 `docs/custom-fields.md`
- RAG（LightRAG）：`RagStatus`、`RagSearch`、`RagSync`（`ragStatus / ragSearch` 需 `TASKS_READ`；`RagSync`/`ragSync` 写操作：Human 需工作区所有者/管理员，Agent Token 需 `WORKSPACE_WRITE`；详见 `docs/rag.md`）

**远程 MCP 端点**（与主服务同源，由 `server/remoteMcp.ts` 提供，无需本地 Apollo MCP Server）：

- `POST /mcp`：Streamable HTTP 无状态 JSON-RPC（`initialize` / `notifications/initialized` / `ping` / `tools/list` / `tools/call`）；鉴权 `Authorization: Bearer wp_agent_...`（或 Human Cookie）。
- `POST /readonly/mcp`（或 `/mcp?readonly=1`）：仅暴露 Query 工具（只读端点）。
- 工具按 Token scope 过滤；`readOnly: true` Token 仅暴露读取工具且拒绝写操作；`allowedProjectIds` 限制任务 / 项目 / 提案 / 文档等访问范围。
- Inbox / 专家管理 / 记忆删除等仅 Human 操作不会暴露给远程 MCP；OAuth 2.1 暂未实现。
- 重新生成远程操作清单：新增或修改 `mcp/operations/*.graphql` 后运行 `node scripts/generate-remote-mcp-operations.mjs`。

- 项目分支与回滚（阶段 1–4）：读取 `ListProjectBranches`、`ListProjectRevisions`、`ListMergeRequests`、`GetMergeRequest`、`GetMergeDiff`、`ListMergeRecords`、`ListRollbackRecords`、`CompareBranchProjectConfig`（`WORKSPACE_READ`）；写入 `CreateProjectBranch`、`AbandonProjectBranch`、`CreateMergeRequest`、`RefreshMergeRequest`、`ResolveMergeConflict`、`UpdateMergeSelection`、`ReopenProjectBranch`、`RebaseProjectBranch`（`WORKSPACE_WRITE`）；Human-only 远程隐藏：`ApproveMergeRequest`、`RejectMergeRequest`、`MergeProjectBranch`、`RollbackProjectMerge`、`RestoreProjectSnapshot`、`MergeBranchProjectConfig`（resolver 同样强制 Human 项目 admin/owner 门禁）；详见 `docs/project-branches.md`
权限补充：`SearchWorkspace / GetInsights / ListReviewQueue / ListTriageQueue / TaskRelations` 等读取需 `TASKS_READ`；`GetTriageRules / GetProjectWorkflowSettings / ListAutomations / AgentGuidance / McpConnectors / Documents` 读取需 `WORKSPACE_READ`；Triage 动作、关系、批量更新需 `TASKS_WRITE`；文档 / Automation / 规则 / guidance / connector 写操作由 resolver 校验工作区所有者 / 管理员（或对应写 scope）并写审计。

