# Asana P0 吸纳（feature/Asana）

依据 `.agentworkingplane/Research/research-asana-app.md` 第 6.2 节 P0 清单（research-asana-app），在 `feature/Asana` 分支项目按顺序落地。每个 P0 分提案记录，所有能力遵守现有 private / 项目角色 / Agent Token 范围与证据门禁。

## P0-1 Home / My Tasks 个人工作台增强

- **周视图**：`src/domain/views.ts` 新增 `weekRange(iso)`（周一 → 周日）与 `tasksInWeek(tasks, now)`；ViewPage 在「今天 / 计划」视图提供「周视图」开关，仅显示本周到期的活跃任务。
- **最近分配**：`recentlyAssignedTasks(tasks, userId, now, days=7)` 过滤当前登录用户最近 7 天有更新且未完成的任务；ViewPage 提供「最近分配」开关（用户 id 来自 `Me` 查询）。
- **自动分区**：`autoPartitionTasks(tasks, options)` 支持 `due`（最近分配 → 已逾期 → 今天 → 本周 → 以后 → 无日期）、`priority`（高 / 中 / 低）、`customField`（按字段值分组且「未设置」置底）；`SavedViewGroupBy` 增加 `auto`，TaskViewBar 可选「自动分区（到期）」，TaskList / ProjectListPanel 渲染对应分区标题，URL `?g=auto` 与保存视图互通。
- **验收**：`tests/domain/asanaViews.test.ts` 覆盖周范围、周任务、最近分配、到期 / 优先级 / 自定义字段自动分区；`pnpm check` 通过。

## P0-2 可行动 Inbox

- **归档 / 收藏 / 批量清空**：`Notification` 新增 `archivedAt` 与 `bookmarkedAt`（旧 `inbox.json` 读取时自动补 null）；`InboxFilterInput` 新增 `bookmarkedOnly / archivedOnly / includeArchived`，默认隐藏已归档；`archiveNotification`、`bookmarkNotification`、`archiveAllNotifications(onlyRead)` GraphQL mutation 写入审计（`inbox.notification_archived / bookmarked / notifications_archived`），未读数与全部已读忽略归档通知。
- **静默时段**：`NotificationPreference` 新增 `quietHoursStart / quietHoursEnd`（HH:mm，本地时间，支持跨午夜；必须成对设置），`updateNotificationPreferences` 校验并持久化；静默时段内新通知写入 `snoozedUntil = 静默结束时间` 暂缓展示，同时 `enqueueNotificationEmail` 跳过邮件（`tests/server/asanaInbox.test.ts` 覆盖领域函数与 GraphQL）。
- **行内回复与跟进任务**：`replyToNotification(id, body, parentCommentId?)` 复用任务评论链路（`requireTaskCapability(comment_task)`、@提及解析、Inbox 通知、审计 `inbox.notification_replied`、订阅与 webhook）；`createFollowUpTaskFromNotification(id, title?, notes?)` 在通知所属项目创建跟进任务（可见来源任务时挂为子卡，写审计 `inbox.follow_up_created` 并发布任务事件）。
- **前端 NotificationsPage**：新增「收藏 / 已归档」Tab、收藏/归档/恢复、全部归档、行内更新跟进任务标题、行内回复评论、静默时段设置面板；所有写操作只作用于当前用户自己的通知。

## P0-3 Workload / Capacity 轻量视图

- **只读聚合**：`src/domain/workload.ts` 提供容量配置归一化 / 补丁校验、`parseEstimateMinutes`（`2h` / `1.5h` / `1h30m` / `90m`）、`workloadTone`（ok / near / over，80% / 100% 阈值）与 `buildWorkloadReport`（按成员聚合活跃任务、逾期、本周到期、估算分钟与 trackedMinutes，排除 completed；未分配单列）。
- **权限与存储**：`server/workload.ts` 在聚合前逐个任务调用 `canViewTask`（private / 项目角色 / Agent Token `allowedProjectIds`），工时按日期范围过滤；容量保存在 `<dataDir>/workload-capacity.json`（默认周工时 + 成员覆盖），更新写审计 `workload.capacity_updated`。
- **GraphQL / MCP**：Query `workload(from, to, projectId)`、`workloadCapacity`；Mutation `updateWorkloadCapacity`（需 `WORKSPACE_WRITE`；Agent 只读 Token 拒绝）。MCP 操作 `Workload`、`WorkloadCapacity`、`UpdateWorkloadCapacity`。
- **前端**：Sidebar「工作负荷」→ `/workload` 页面（`src/routes/WorkloadPage.tsx`），支持日期范围 / 项目筛选、容量设置、红黄绿超载进度条、按成员展开任务并快速改派 / 改期（复用 `updateTask`）。
- **测试**：`tests/server/asanaWorkload.test.ts` 3 项通过（领域函数、报告聚合、private 可见性 / Agent 范围 / 容量 mutation 与审计）；`pnpm typecheck` 通过。

## P0-4 Project Templates / Workflow Bundles 画廊

- **内置模板**：`src/domain/projectTemplate.ts` 定义 5 个领域模板（`software-delivery` 研发交付 / `marketing-campaign` 营销活动 / `ops-pmo` 运营 PMO / `internal-service` 内部服务请求 / `personal-research` 个人研究），每个模板生成合法的 Project Config 包（workflow、estimateSystem、overview、agentGuidance、Saved Views、项目级 Skill、starter tasks、内置 taskTemplates 引用）。
- **服务与安全导入**：`server/projectTemplates.ts` 提供列表 / 预览（YAML + JSON）/ `createProjectFromTemplate`：先 `createProject` 再复用 `importProjectConfig(conflictPolicy=merge)` 安全应用；仅 Human 工作区 owner/admin 可创建（与 `importProjectConfig` 一致），写入审计 `project.created_from_template` 并刷新链接索引与 workspaceOrg。
- **GraphQL / MCP**：Query `projectTemplates`、`projectTemplate(id)`；Mutation `createProjectFromTemplate`。MCP `ListProjectTemplates`、`GetProjectTemplate`（WORKSPACE_READ）与 `CreateProjectFromTemplate`（Human-only）。
- **前端**：Sidebar「项目模板库」→ `/templates`（`src/routes/ProjectTemplatesPage.tsx`），模板卡片、亮点、YAML 配置预览、项目名/Area/说明输入与一键创建后跳转新项目。
- **测试**：`tests/server/asanaProjectTemplates.test.ts` 2 项通过（5 个模板包合法性；列表/预览/权限/一键创建后 starter tasks、Saved Views、Skill、workflow、guidance 与审计验证）。

## P0-5 Status Update AI 草稿与提醒

- **草稿生成**：`src/domain/projectUpdateDraft.ts` 的 `buildProjectUpdateDraft` 以当前主体可见任务（服务端先经 `canViewTask` 过滤）、里程碑与历史更新做确定性聚合，输出 health（超载逾期 / 阻塞 → `off_track`，有逾期 / 阻塞 / 待评审 → `at_risk`，否则 `on_track`）、Markdown 正文（概览 / 近期完成 / 待评审 / 风险与阻塞 / 进行中 / 待办）与 highlights；不调用外部模型，作为安全降级草稿，可编辑后发布。
- **提醒节奏**：`<dataDir>/project-update-reminders.json` 按项目保存 `enabled / cron / timezone / lastReminderKey`；cron 与时区复用 automation 校验（`isValidCronExpression` / `isValidTimezone`）；后台 automation tick 中调用 `tickProjectUpdateReminders` 发送 Inbox `project_update_reminder` 通知（工作区 owner/admin）并写审计 `project_update.reminder_triggered`，同一分钟只触发一次。
- **GraphQL / MCP**：Query `projectUpdateDraft(projectId)`、`projectUpdateReminder(projectId)`；Mutation `updateProjectUpdateReminder`（`WORKSPACE_WRITE` + 项目可见，审计 `project_update.reminder_updated`）。MCP `GetProjectUpdateDraft`、`GetProjectUpdateReminder`、`UpdateProjectUpdateReminder`。
- **前端**：项目 Overview 的「项目健康更新」区新增「生成草稿」按钮（填入健康度与正文并展示 highlights）及提醒设置行（启用、cron、时区、保存）。
- **测试**：`tests/server/asanaStatusUpdate.test.ts` 2 项通过（草稿构建 / 健康度推断 / 提醒校验；可见性过滤、提醒保存、tick 通知幂等与审计）；`pnpm typecheck` 通过。

## P0-6 Forms 增强

- **条件字段（showIf）**：`IntakeFieldShowIf { fieldKey, operator(equals/not_equals/includes/is_checked/is_not_empty), value }`；领域层校验引用字段存在、禁止自引用与环、嵌套 ≤ 5 层；公开 HTML 渲染 `data-show-if` 并通过 CSP nonce 允许的内联脚本动态显示/隐藏（同时切换 required 与隐藏），服务端校验对隐藏字段跳过必填且不写入答案。
- **确认文案 / 品牌化 / 嵌入**：`IntakeForm` 新增 `confirmationMessage`、`branding { accentColor, backgroundColor, logoText }`（颜色仅接受 `#RGB/#RRGGBB`，文本 ≤ 40 字）与 `embedEnabled`；Form GraphQL 返回 `embedSnippet`（未开启为空），开启时公开页 CSP `frame-ancestors *`，关闭时恢复 `'none'`；公开 JSON 返回 confirmation/branding/showIf（仍不含内部 id/token/统计）。
- **附件上传**：字段类型新增 `file`；公开端点支持 `multipart/form-data`（表单文件上传，HTML 表单自动 `enctype`）与 JSON `{ filename, mimeType, dataBase64 }`；附件经 `saveAttachment` 落盘并归属项目，任务备注自动追加附件 Markdown 链接，审计 detail 记录附件数量；multipart 文件上限 4MB（其余保持原有体积限制）。
- **管理端**：`src/components/project/IntakeFormsManager.tsx` 集成到项目「表单」页签：列出外部表单、公开链接与嵌入片段、提交计数；新建 / 编辑标题、说明、确认文案、品牌化、嵌入/启用开关与字段（含 showIf 与 file 字段）；轮换 token 与删除。
- **测试**：`tests/server/asanaIntakeForms.test.ts` 2 项通过（showIf 图校验 / 品牌化 / 条件必填；GraphQL round-trip、CSP/品牌化/嵌入渲染、JSON base64 与 multipart 附件、嵌入关闭恢复 CSP）；既有 intake/domain 测试通过。

## P0-7 统一 View Switcher 与项目页签收敛

- **页签分组**：`src/domain/projectTabs.ts` 新增 `PROJECT_TAB_GROUPS`（工作 / 协作与知识 / 自动化 / 治理），25 个页签各归属唯一分组；`ProjectTabBar` 的「添加视图」选择器按分组展示，并新增「更多」二级导航下拉按分组列出当前项目已有页签快速切换；原有页签拖拽、增删与 URL `?tab=` 完全兼容。
- **默认主视图收敛**：`DEFAULT_PROJECT_TABS` 收敛为新项目的 5 个主视图（overview / list / board / calendar / timeline）；其余知识、协作与治理页签通过「+ / 更多」按需添加；旧项目已保存的页签配置不丢失（既有迁移逻辑保留）。
- **通用 View Switcher**：`ProjectViewSwitcher` 在项目页签栏右侧提供列表 / 看板 / 日历 / 时间线统一切换（切换复用现有 `switchTab` 与 `?tab=` / `?layout=` 状态）。
- **默认视图与首次引导**：`useProjectDefaultView`（localStorage 按项目保存默认视图与引导已读）、`DefaultViewGuide` 首次无 `?tab=` 进入项目时弹出四选一引导（列表 / 看板 / 日历 / 时间线 + 继续 / 暂不选择）；未传 `?tab=` 的链接回落到用户默认视图，默认视图页签被隐藏时自动补回。
- **测试**：`tests/domain/asanaProjectTabs.test.ts` 校验分组覆盖唯一性、5 个默认主视图与 View Switcher/default view 归一化；`pnpm typecheck` 通过。
