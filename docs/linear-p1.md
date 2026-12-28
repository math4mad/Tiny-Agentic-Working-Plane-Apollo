# Linear P1 吸纳：Triage / 关系与工作流 / Automations / 命令与搜索 / Guidance & MCP connectors / Insights / Documents / 远程只读 MCP / Review 队列

> 状态：已实现（Linear 调研报告第 5.2 节 P1-1 ~ P1-9；对应 Proposals `f1de39f7` / `81a5196a` / `acfde076` / `434ee4fe` / `0154cff3` / `4a184be9` / `5808f449` / `d503b206` / `c1359360`）

本阶段在保留现有硬门禁（Agent 不能 `completed`、进入 `review` 需要本次执行证据、private 任务可见性、Human 验收）的前提下，吸纳 Linear 的结构化协作能力。

## 1. Triage 分诊与规则（P1-1）

- **任务字段**（`src/domain/task.ts`，旧数据自动归一化）：
  - `origin: manual | agent | form | webhook | import`；Agent Token 创建默认 `agent`，Human 可显式指定 `form` / `import`；
  - `triageState: none | pending | accepted | declined | duplicate | snoozed`、`triageReason`、`duplicateOf`、`triageSnoozedUntil`。
- **项目级开关**：`ProjectWorkflowSettings.triageEnabled`（默认关闭）。开启后，`agent / form / webhook / import` 来源的新任务默认进入 `pending`；`manual` 不进入。
- **规则引擎**（`src/domain/triage.ts` + `server/triage.ts`）：
  - 条件：`origins` / `priorities` / `tags` / `keywords`（标题+备注，大小写不敏感）/ `projectId`；
  - 动作：`assigneeId`、`addTags`、`priority`、`projectId`、`expertId`（解析为启用专家并写入 `delegate`）；
  - 规则按 `order` 顺序合并，标签累加去重；创建任务时命中规则写入审计 `triage.rules_applied`。
- **分诊动作**（GraphQL / MCP）：`acceptTriageTask`、`declineTriageTask(reason 必填)`、`markTriageDuplicate(primaryTaskId)`（同时将 Memo / Submission / Review / Acceptance 迁移到主任务并建立 duplicate 关系）、`snoozeTriageTask(until)`（到期自动回到待分诊）。
- **UI**：项目页签 `+ → Triage 分诊`（队列、接受/拒绝/重复/稍后 1 小时、规则增删、项目 Triage 与父子自动规则开关）。
- **查询**：`triageQueue(projectId)`、`triageRules`；MCP：`ListTriageQueue`、`GetTriageRules`、`AcceptTriageTask` 等。

## 2. 任务关系与工作流细化（P1-2）

- **通用关系**（`src/domain/taskRelations.ts` + `server/taskRelations.ts`，存储 `<dataDir>/task-relations.json`）：
  - 类型 `blocking | blocked_by | related | duplicate`；`Task.relations` 返回出向 + 入向（含 `direction`）；
  - `blocked_by` / `blocking` 自动与 `Task.blockedBy` 双向同步；删除关系同步清理 `blockedBy`；任务删除清理全部关系；
  - `mergeDuplicateTasks(duplicateTaskId, primaryTaskId)`：迁移协作记录到主任务、建立 duplicate 关系、标记重复任务（不删除原始任务）。
- **父子自动完成规则**（`server/workflowSettings.ts`，`project-workflow.json`）：
  - `autoCompleteChildrenOnParentDone` / `autoCompleteParentOnAllChildrenDone` 默认关闭，仅工作区所有者 / 管理员可在项目设置中显式开启；
  - 仅在项目开启对应开关且任务状态成功变为 `completed` 时生效（`pending` 子任务不自动完成）；不改动状态机契约。
- **状态类别映射**（`src/domain/workflowSettings.ts`）：保留 canonical `TaskStatus` 枚举，`TaskStatusCategory` 映射为 `open→todo`、`in_progress→in_progress`、`review→review`、`completed→done`），预留 `backlog / canceled / duplicate` 类别；项目可自定义状态展示名称、颜色与顺序，不改变 API/MCP 契约。
- **GraphQL / MCP**：`taskRelations(taskId)`、`createTaskRelation`、`deleteTaskRelation`、`mergeDuplicateTasks`、`projectWorkflowSettings`、`updateProjectWorkflowSettings`。

## 3. Automations 最小平台化（P1-3）

- **模型**（`src/domain/automation.ts`，存储 `<dataDir>/automations.json`）：
  - 触发器：
    - `schedule`：5 段 cron（分 时 日 月 周）+ IANA 时区，内置纯函数解析与匹配（同分钟去重）；
    - `task_event`：`created | status_changed | assigned`，可带 `projectId / fromStatus / toStatus / priority / tag` 过滤；
    - `webhook`：共享 secret（至少 8 位；读取接口不回显 secret）。
  - 执行：`role`（plan / coding / test / reviewer / research）+ 可选 `expertId` + `instructions`；
  - 能力限制：`allowedTools`、`allowedModels`（仅收窄，不放宽工作区策略）、`approvalPolicy: inherit | deny_high_risk`（拒绝高风险工具 `write_file / run_command / dispatch_cli_agent`）；
  - 版本 `version` 乐观锁；`lastRunAt / lastRunId / lastScheduledFor`。
- **执行与运行历史**：复用 `runAgent` / Expert / AgentRun；运行记录写入 `automationId`，可经 `automationRuns(automationId)` 查看历史；Automation 只写回 Memo / Review / Submission，**不能**将任务置为 `completed`，不绕过 Human 门禁。
- **触发入口**：
  - 进程内定时器：`WORKING_PLANE_AUTOMATION_INTERVAL_MS`（默认 60000ms；`0` 关闭），按工作区调用 `tickAutomations`；多实例部署建议后续队列化；
  - 任务事件：`createTask / updateTask / batchUpdateTasks` resolver 中 best-effort 触发（失败只告警）；
  - 入站 webhook：`POST /automations/:id/webhook`，请求头 `x-automation-secret`，JSON body 作为事件上下文（截断 2000 字符）。
- **权限**：Automation 的创建 / 更新 / 删除 / 手动运行仅工作区所有者 / 管理员（并写审计）；读取需 `WORKSPACE_READ`。
- **UI**：项目页签 `+ → Automations 自动化`（创建 / 启停 / 立即运行 / 运行历史 / 删除）。

## 4. 命令面板、全局搜索与批量操作（P1-4）

- **全局搜索**：`search(query, limit)` / MCP `SearchWorkspace` 扫描任务、提案、文档、Research、专家、Stage、AgentRun；遵守 `canViewTask` / private / 专家可见性 / Agent Token 项目范围；按标题匹配权重排序。
- **命令面板**：全局 `⌘K / Ctrl+K`（`src/components/CommandPalette.tsx`）：视图 / 项目 / 设置跳转命令 + 全局搜索；点击结果跳转任务、提案、文档页签、Research、Runs 或专家设置。
- **批量更新**：`batchUpdateTasks(input)`（最多 100 条；逐条权限与 `expectedVersions` 校验；部分失败不阻断其余；写入审计 `task.batch_update` 与 PubSub）；支持 `status / priority / assigneeId / projectId / proposalId / bucket / tags / addTags / removeTags`。
- **UI**：项目 List 页签多选任务 → 批量状态 / 优先级更新（带版本校验、失败信息展示）。

## 5. Agent guidance 与 MCP connectors（P1-5）

- **Agent guidance**（`src/domain/agentGuidance.ts` + `server/agentGuidance.ts`，`agent-guidance.json`）：
  - 工作区级 + 项目级 Markdown；**项目覆盖工作区**；版本历史最多保留 20 条；`expectedVersion` 乐观锁；仅工作区所有者 / 管理员可写；
  - 运行时注入顺序：基础角色（含 Expert Job）→ Agent guidance → 长期记忆；运行记录保存 `guidanceSource` 与 `guidanceVersion`（不保存全文）。
- **MCP connectors**（`src/domain/mcpConnector.ts` + `server/mcpConnectors.ts` + `server/mcpHttpClient.ts`，`mcp-connectors.json`）：
  - 管理员配置外部 HTTP MCP Server（仅 https；本地允许 `http://127.0.0.1 / localhost`），支持 URL / 说明 / 启用状态 / `allowedTools` 白名单 / `allowedRoles` 角色范围 / `readOnly` / `approvalPolicy`；
  - 运行时按角色加载启用的 connector，按工具白名单与只读 / 审批策略过滤（`annotations.readOnlyHint` 优先，否则按工具名启发式判定）；单 connector 最多 20 个工具、合计 30 个；每次工具调用写审计 `mcp_connector.tool_call`（不含参数与密钥）；
  - 连接失败只记录错误，不阻断主运行；`probeMcpConnector` 可探测远端工具及允许 / 拒绝原因。
- **UI**：设置面板新增 `Agent guidance` 与 `MCP connectors` 分区。

## 6. Insights 只读度量（P1-6）

- **GraphQL / MCP**：`insights(filter: TaskViewFiltersInput)`（复用 SavedView 筛选条件；遵守 private 可见性）。
- **指标**：任务总数 / 各状态计数 / Pending / 完成率、平均 Lead Time（created→completed）、Cycle Time（claimedAt 或 createdAt→completed）、Review Wait（首次 Review→completed）、阻塞数（有 blockedBy）、逾期数、状态 / 优先级分布、按委派者（Agent / Expert / 未委派）与按负责人聚合。
- **UI**：项目页签 `+ → Insights 洞察`（KPI 卡片、状态条形分布、优先级与委派者列表）。

## 7. Documents 知识库（P1-7）

- **模型**（`src/domain/document.ts` + `server/documents.ts`，`documents.json`）：
  - `scope: workspace | project`、`parentId` 嵌套（校验同作用域 / 项目与防环）、模板（blank / spec / meeting / decision / research / retro）、`tags`、`visibility: workspace | private` + `visibleUserIds`；
  - 版本历史：每次更新保存快照（每文档保留最近 20 个版本）；
  - 评论、分享 token（`shareToken`，受登录与文档可见性控制；可轮换使旧 token 失效）；删除文档解除子文档 `parentId`；
  - 集成 Context Links：`workingplane://workspace/<ws>/document/<id>` URI；正文引用自动提取，项目归属产生 `attached_to` 字段边，参与反链查询。
- **GraphQL / MCP**：`documents / document / documentByShareToken / documentVersions / documentTemplates`；`createDocument / updateDocument / deleteDocument / addDocumentComment / rotateDocumentShareToken`。
- **UI**：项目页签 `+ → Documents 文档`（模板新建、文档列表、Markdown 编辑、保存、版本历史、评论、复制分享信息、轮换分享 token、删除）。

## 8. 远程只读 MCP 与作用域 Token（P1-8）

- **远程 MCP 端点**（`server/remoteMcp.ts`，与主服务同源；无状态 Streamable HTTP JSON-RPC）：
  - `POST /mcp`：按 Agent Token scope 过滤工具的远程 MCP（`initialize` / `ping` / `tools/list` / `tools/call`）；
  - `POST /readonly/mcp`（或 `/mcp?readonly=1`）：仅暴露 Query 工具；只读 Token 同样受限制；
  - 工具来源：`mcp/operations/*.graphql` 自动生成 `server/remoteMcpOperations.generated.ts`（新增操作后运行 `node scripts/generate-remote-mcp-operations.mjs`）；输入 JSON Schema 由 GraphQL schema 参数生成；
  - 鉴权：`Authorization: Bearer wp_agent_...` 或 Human Cookie；Inbox / 专家管理等仅 Human 操作不暴露给远程 MCP；OAuth 2.1 动态注册后置。
- **Agent Token 扩展**：
  - `readOnly: true`：自动收窄为只读 scope（`*_READ`），`requirePrincipal` 拒绝任何写 scope，远端 MCP 不暴露 mutation；
  - `allowedProjectIds`：限制任务可见性（`canViewTask`）、任务创建 / 移动、项目校验、`workspaceOrg` 项目列表、提案 / 附件 / References / Retro / Documents / 运行可见性等按项目过滤；
  - GraphQL `Agent` / `CreateAgentTokenInput` 与审计 detail 同步记录。

## 9. Submission 外部代码关联与 Review 队列（P1-9）

- **Submission 字段**（兼容旧数据，缺省为 null）：`prUrl` / `commitUrl`（仅允许 http/https，≤500 字符）、`branch`（≤120，`[A-Za-z0-9._/-]`）；GraphQL 入参 / 输出、MCP `CreateSubmission` 同步；任务协作区展示 PR / commit / branch 链接与标签；`SubmissionDialog` 支持填写。
- **Review 队列**：`reviewQueue(filter: { state, projectId })` / MCP `ListReviewQueue`；派生状态 `pending_human` / `agent_reviewing` / `approved` / `changes_requested`（复用 `status=review`、`reviewStatus`、Activity 与运行中的 reviewer run）；返回最新提交、代码关联、评论数、最近评论与活跃 run；按当前主体可见性过滤。
- **UI**：项目页签 `+ → Review 队列`（状态筛选、打开任务并在右侧展示任务详情、PR / commit / branch 链接；筛选值按项目持久化到 localStorage，刷新不丢失；任务状态 / 验收结果变化时队列自动刷新）。

## 10. 验证

- `tsc -b --pretty false`、`eslint .`、`vitest run`（新增 `tests/domain/linearP1.test.ts`、`tests/server/linearP1Core.test.ts`、`tests/server/linearP1Platform.test.ts`、`tests/server/linearP1RemoteMcp.test.ts`）、`vite build` 与 `esbuild server/index.ts` 全部通过。
- 测试环境说明：`vitest.config.ts` 将 `@graphql-tools/*` 与 `graphql` 设为 inline，避免测试中 CJS/ESM 双实例导致的 graphql realm 冲突。
