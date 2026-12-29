# Asana P1 吸纳（feature/Asana）

依据 `.agentworkingplane/Research/research-asana-app.md` 第 6.2 节 P1 清单，在 P0 tag `asana-p0` 之后按顺序落地。所有能力遵守现有 private / 项目角色 / Agent Token 范围、预算、审计与证据门禁。

## P1-8 Portfolio / Program 只读组合视图

- **领域聚合**：`src/domain/portfolio.ts` 的 `buildPortfolioReport` 输入已按可见性过滤的项目、任务、项目更新、里程碑、工时映射；输出每个项目的健康度（最新 ProjectUpdate）、完成率、活跃/逾期/高优任务数、里程碑达成数、tracked/estimate 分钟与最近更新摘要；按健康度风险优先排序。
- **权限过滤**：`server/portfolio.ts` 先经 `ensureProjectAccess` + 项目可见性（guest/项目角色/Agent `allowedProjectIds`）、任务 `canViewTask`（private 不泄漏）聚合；支持 `initiativeId`（校验 Initiative 可见性与全部关联项目可见，否则拒绝）与 `projectIds` 过滤；工时复用 `trackedMinutesMap()`。
- **GraphQL / MCP**：Query `portfolio(initiativeId, projectIds): PortfolioReport!`（需 `WORKSPACE_READ`）；MCP `Portfolio`。
- **前端**：Sidebar「组合视图」→ `/portfolio`（`src/routes/PortfolioPage.tsx`）展示汇总 KPI、项目卡片、健康度徽标、进度条、里程碑/工时/最近更新与 Initiative 筛选，项目名可跳转项目页。
- **测试**：`tests/server/asanaPortfolio.test.ts` 2 项通过（可见性/private 排除/里程碑/工时聚合/Agent 项目范围；Initiative 过滤与不可见拒绝）；`pnpm typecheck` 通过。

## P1-9 Goals / OKR 轻量实体

- **领域模型**：`src/domain/goal.ts` 定义 Goal（title/description/status(draft|active|paused|completed)/priority/owner/周期/父子/projectIds/milestoneIds/initiativeIds）与 KeyResult（title/current/target/unit）；`keyResultPercent` 归一化 0–100，`computeGoalProgress` 优先 KR 平均，否则按关联项目完成率平均。
- **服务与存储**：`server/goals.ts`（`<dataDir>/goals.json`）：创建/更新（expectedVersion 乐观锁）/删除（子目标解除 parentId）；校验父目标存在与父子循环、周期成对且 start<=end、关联项目存在；删除清理父子引用。
- **GraphQL / MCP**：Query `goals(projectId?)` / `goal(id)`（按项目可见性过滤，guest 无项目关联目标不可见）；Mutation `createGoal / updateGoal / deleteGoal`（仅 Human 工作区 owner/admin，写入 `goal.created/updated/deleted` 审计）。`Goal.progress` 字段解析器按可见任务计算项目完成率（无 KR 时）。MCP `Goals / GetGoal / CreateGoal / UpdateGoal / DeleteGoal`。
- **前端**：Sidebar「Goals / OKR」→ `/goals`（`src/routes/GoalsPage.tsx`）：创建目标/周期/关联项目/Key Results、列表进度条、状态推进与删除。
- **测试**：`tests/server/asanaGoals.test.ts` 2 项通过（KR/目标进度纯函数；创建/更新/版本冲突/父子循环/成员权限/项目过滤/删除/审计）；`pnpm typecheck` 通过。

## P1-10 自定义 Reporting Dashboard

- **领域模型**：`src/domain/dashboard.ts` 定义 6 类图表（column / line / donut / number / burnUp / lollipop）、6 种指标（taskCount / completed / overdue / trackedMinutes / estimateMinutes / completionRate）与分组维度（status / priority / bucket / assignee / project / dueMonth / none）；`buildDashboardData` 对已过滤任务做聚合（completionRate 按分组均值，number 输出 total）。
- **服务与存储**：`server/dashboards.ts`（`<dataDir>/dashboards.json`）：Dashboard CRUD（expectedVersion 乐观锁）、项目/工作区范围；`dashboardData` 按 `canViewTask` + 项目可见性过滤任务并复用 `trackedMinutesMap`；写操作写审计 `dashboard.created/updated/deleted`。
- **GraphQL / MCP**：Query `dashboards(projectId?)`、`dashboard(id)`、`dashboardData(id)`；Mutation `createDashboard/updateDashboard/deleteDashboard`（需 `WORKSPACE_WRITE`）。MCP `Dashboards / GetDashboard / DashboardData / CreateDashboard / UpdateDashboard / DeleteDashboard`。
- **前端**：Sidebar「Dashboards」→ `/dashboards`（`src/routes/DashboardsPage.tsx`）：仪表盘列表/创建/删除、widget 配置（类型/指标/分组）、6 类图表渲染（CSS/SVG）。
- **测试**：`tests/server/asanaDashboards.test.ts` 2 项通过（6 类图数据/指标/分组聚合；GraphQL CRUD、数据聚合、版本冲突、审计）；`pnpm typecheck` 通过。

## P1-11 Approvals 任务类型 + Proofing 批注 MVP

- **Approvals（独立于 TaskAcceptance）**：`src/domain/approval.ts` 定义 `Approval`（taskId/projectId/title/description/status pending|approved|rejected|changes_requested/requestedBy/approverIds/dueDate/decisions[]）与决策记录；`server/approvals.ts`（`<dataDir>/approvals.json`）实现请求与决策；GraphQL `taskApprovals(taskId)`、`approval(id)`、`requestTaskApproval(input)`（需 TASKS_WRITE + write_task）、`decideTaskApproval(id, decision, comment)`（Human；approver 列表为空或包含当前用户或工作区 owner/admin 可决定）；审计 `approval.requested/decided`。
- **Proofing 区域批注**：`ProofingAnnotation`（attachmentId/page/x/y/width/height 归一化 0–1 且不超界/comment/authorId/commentId）；`<dataDir>/attachment-annotations.json`；GraphQL `attachmentAnnotations(attachmentId)`、`createAttachmentAnnotation`（需 ACTIVITY_WRITE + comment_task，校验附件属于任务项目，自动创建 `[Proofing]` 任务评论并返回 commentId）、`updateAttachmentAnnotation`（作者或工作区管理员，expectedVersion 乐观锁）、`deleteAttachmentAnnotation`；审计 `proofing.annotation_created/updated/deleted`。
- **测试**：`tests/server/asanaApprovals.test.ts` 2 项通过（请求/决定/审批人权限/审计；批注越界校验/自动评论/列表/更新版本/删除权限）；`pnpm typecheck` 通过。图片/PDF 首页预览与批注 UI 留待后续前端迭代，当前提供完整 API 能力。

## P1-12 跨项目依赖 + Timeline / Gantt 可视化

- **领域**：`src/domain/timeline.ts` 提供 `taskDateRange`、`buildTimeline`（bars/edges/milestones、今天线、crossProject 标记、blockedByOpen）与 `validateDependencyReschedule`（改期不得早于前置依赖截止日、不得晚于后续依赖任务截止日）。
- **服务与权限**：`server/timeline.ts` 按 `canViewTask` + 项目可见性 / Agent 范围过滤后再构建时间线；`getProjectTimeline(projectId)` 与 `getPortfolioTimeline(projectIds?)`；跨项目 blockedBy 依赖仅当两端任务均可见时出现在 edges/bars。
- **GraphQL / MCP**：Query `projectTimeline(projectId)`、`portfolioTimeline(projectIds?)`；Mutation `rescheduleTimelineTask(taskId, dueDate, expectedVersion?)`（需 TASKS_WRITE + write_task，依赖校验后更新 dueDate 并写审计 `task.timeline_rescheduled`）。MCP `ProjectTimeline / PortfolioTimeline / RescheduleTimelineTask`。
- **前端**：`TimelinePanel` 从里程碑占位升级为甘特视图：任务条按日期范围定位、今天竖线、依赖/逾期/阻塞标识、里程碑标签；任务条支持拖拽到目标日期改期并展示依赖校验错误。
- **测试**：`tests/server/asanaTimeline.test.ts` 2 项通过（跨项目依赖边/容器范围/改期校验；GraphQL 时间线/组合时间线/改期校验与审计）；`pnpm typecheck` 通过。

## P1-13 Tables / Records 轻量结构化记录

- **领域模型**：`src/domain/recordTable.ts`：RecordTable（字段 9 类型：text/textarea/number/date/select/multi_select/boolean/url/task_reference）、RecordRow（values 按字段 id 校验）、字段名唯一/选项校验、CSV 解析与导出记录（首行表头按字段名或 id 匹配、错误定位到行）。
- **服务与存储**：`server/recordTables.ts`（`record-tables.json` + `records.json`）：表 CRUD（expectedVersion 乐观锁，删除表级联清理记录）、记录 CRUD（`task_reference` 校验任务存在）、`importRecordsCsv`（1MB/500 行上限，导入逐行校验并返回 errors）。
- **GraphQL / MCP**：Query `recordTables / recordTable(id) / records(tableId)`；Mutation `createRecordTable / updateRecordTable / deleteRecordTable / createRecord / updateRecord / deleteRecord / importRecordsCsv`（需 WORKSPACE_WRITE；审计 `record_table.* / record.* / record.imported`）。MCP `RecordTables / Records / CreateRecordTable / CreateRecord / UpdateRecord / ImportRecordsCsv`。
- **前端**：Sidebar「Tables / Records」→ `/records`（`src/routes/RecordsPage.tsx`）：创建表与字段、切换表、新增/删除记录（按字段类型渲染输入）、记录表格与 CSV 导入。
- **测试**：`tests/server/asanaRecords.test.ts` 2 项通过（字段类型校验/CSV 解析；GraphQL CRUD/task reference 校验/版本冲突/导入/删除级联/审计）；`pnpm typecheck` 通过。

## P1-14 AI Studio 式 Automations AI 步骤

- **模型**：`src/domain/automation.ts` 新增 `Automation.aiStep { action: classify|route|summarize|draft|check, outputTarget: comment|field|assignee|none, fieldId? }`，`normalizeAutomationAiStep` 校验 action/outputTarget 且 field 目标必须带 fieldId；旧 automation 读取默认 null。
- **执行**：`server/automations.ts` 的 `runAutomation` 在原有 `runAgent` 执行链路后应用 AI 步骤：
  - 生成指令追加对应 action 输出约束（classify 单行标签 / route `route: 用户名` / summarize/draft/check 文本）；
  - `comment`：以 `[AI <action>]` 写入任务评论（createTaskComment，agent 身份）；
  - `field`：校验自定义字段属于任务项目后写入 `Task.customFields`（updateTask）；
  - `assignee`：解析 `route:` 或首行，匹配工作区成员 username/name/id 后改派；
  - 全部复用 runAgent 的 Expert/预算/审批/审计链路；AI 步骤应用结果写审计 `automation.ai_step_applied / ai_step_failed`；Agent 触发事件防循环沿用现有规则。
- **GraphQL / MCP**：Automation 类型/Input 增加 `aiStep`；`CreateAutomation / UpdateAutomation` 支持配置；MCP 自动化操作选择集同步补齐 aiStep。
- **测试**：`tests/server/asanaAiSteps.test.ts` 2 项通过（normalize 校验；comment/field/assignee 三种输出与审计）；`pnpm typecheck` 通过。

## P1-15 AI Meetings / 外部捕获入口

- **领域提取**：`src/domain/meetingCapture.ts` 的 `extractMeetingSuggestions` 确定性解析会议记录/转写：识别 checkbox / TODO / action / 待办 / 下一步 / 请 / 需要 / 负责 / 安排等行动项，剥离列表与 TODO 前缀、解析 `@user` / `负责人:` 为 assigneeHint，按紧急词/可选词推断 high/medium/low，去重并限制最多 20 条。
- **服务与存储**：`server/meetingCaptures.ts`（`meeting-captures.json`）：`createMeetingCapture` 保存转写与建议；`acceptMeetingSuggestions(captureId, suggestionIds?)` 仅对所选未创建建议调用 `createTask`（origin=import、tag meeting、项目范围），记录 acceptedSuggestionIds / createdTaskIds，重复确认幂等返回空 createdTaskIds。
- **GraphQL / MCP**：Query `meetingCaptures(projectId?)` / `meetingCapture(id)`；Mutation `extractMeetingCapture(input)`、`acceptMeetingSuggestions(input)`（TASKS_WRITE + write_task；审计 `meeting.capture_created / meeting.tasks_created`）。MCP `MeetingCaptures / ExtractMeetingCapture / AcceptMeetingSuggestions`。
- **前端**：Sidebar「AI Meetings」→ `/meetings`（`src/routes/MeetingsPage.tsx`）：选择项目、粘贴会议记录、提取建议 → 勾选建议 → 确认创建任务（已接受建议禁用并标记）。
- **测试**：`tests/server/asanaMeetings.test.ts` 2 项通过（action item 提取/优先级/负责人识别；GraphQL 提取、确认创建、幂等与审计）；`pnpm typecheck` 通过。

## P1-16 Recurring Tasks

- **领域模型**：`src/domain/taskRecurrence.ts`：TaskRecurrence（frequency daily|weekly|monthly|cron、cron/timezone、template title/notes/projectId/priority/tags/assigneeId、enabled、nextRunAt/lastRunAt/lastCreatedTaskId）；`FREQUENCY_CRON` 预置 daily/weekly/monthly cron；`computeNextRunAt` 分钟级扫描 366 天；`buildRecurringTaskDraft` 生成 origin=import 任务（dueDate=触发当天）。
- **服务与调度**：`server/taskRecurrences.ts`（`task-recurrences.json`）：CRUD（expectedVersion 乐观锁）、`runTaskRecurrence` 创建立即任务并推进 nextRunAt、`tickTaskRecurrences` 仅触发 enabled 且 nextRunAt<=now 的规则；接入 `server/index.ts` automation tick 循环。
- **GraphQL / MCP**：Query `taskRecurrences(projectId?)`；Mutation `createTaskRecurrence / updateTaskRecurrence / deleteTaskRecurrence / runTaskRecurrence`（TASKS_WRITE + write_task；审计 `task_recurrence.created/updated/deleted/run`）。MCP `TaskRecurrences / CreateTaskRecurrence / UpdateTaskRecurrence / DeleteTaskRecurrence / RunTaskRecurrence`。
- **前端**：Sidebar「Recurring Tasks」→ `/recurring`（`src/routes/RecurringPage.tsx`）：创建规则（项目/标题/频率/cron/时区/标签）、启用停用、立即运行、删除。
- **测试**：`tests/server/asanaRecurring.test.ts` 2 项通过（cron 下次时间/任务草稿；GraphQL 创建/运行/tick/更新/删除/审计）；`pnpm typecheck` 通过。

## P1-17 Rules 触发-条件-动作构建器与规则库

- **领域模型**：`src/domain/rule.ts`：Rule（trigger created/status_changed/assigned 可选 fromStatus/toStatus/priority/tag；conditions statuses/priorities/tags/projectId/query；actions assign/add_tag/remove_tag/comment/set_field/notify）；内置 5 个规则模板（高优自动指派、进入评审自动评论、Bug 自动分诊、完成自动记录总结、分配后整理标签）；纯函数 `ruleTriggerMatches` / `ruleMatchesTask`。
- **服务与执行**：`server/rules.ts`（`rules.json` 保存 rules + 最近 500 条 runs）：规则 CRUD（expectedVersion 乐观锁）与模板创建；`triggerTaskEventRules` 评估启用规则并在匹配后执行动作（更新任务/评论/通知），跳过 `actorKind=agent` 事件防循环；每次执行写入 RuleRun 并写审计 `rule.applied`；resolver 的 task event 触发 hook 同时触发 Automations 与 Rules（best-effort 不阻断主流程）。
- **GraphQL / MCP**：Query `rules(projectId?) / rule(id) / ruleTemplates / ruleRuns(ruleId?, taskId?, limit?)`；Mutation `createRule / createRuleFromTemplate / updateRule / deleteRule`（需 WORKSPACE_WRITE；审计 `rule.created/updated/deleted`）。MCP `Rules / RuleTemplates / RuleRuns / CreateRule / CreateRuleFromTemplate / UpdateRule / DeleteRule`。
- **测试**：`tests/server/asanaRules.test.ts` 2 项通过（触发/条件匹配与模板；GraphQL 创建/执行 assign+tag+comment、防循环跳过 agent 事件、模板创建、运行日志、更新/删除与审计）；`pnpm typecheck` 通过。
