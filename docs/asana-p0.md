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
