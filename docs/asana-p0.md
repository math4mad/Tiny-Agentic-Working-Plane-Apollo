# Asana P0 吸纳（feature/Asana）

依据 `.agentworkingplane/Research/research-asana-app.md` 第 6.2 节 P0 清单（research-asana-app），在 `feature/Asana` 分支项目按顺序落地。每个 P0 分提案记录，所有能力遵守现有 private / 项目角色 / Agent Token 范围与证据门禁。

## P0-1 Home / My Tasks 个人工作台增强

- **周视图**：`src/domain/views.ts` 新增 `weekRange(iso)`（周一 → 周日）与 `tasksInWeek(tasks, now)`；ViewPage 在「今天 / 计划」视图提供「周视图」开关，仅显示本周到期的活跃任务。
- **最近分配**：`recentlyAssignedTasks(tasks, userId, now, days=7)` 过滤当前登录用户最近 7 天有更新且未完成的任务；ViewPage 提供「最近分配」开关（用户 id 来自 `Me` 查询）。
- **自动分区**：`autoPartitionTasks(tasks, options)` 支持 `due`（最近分配 → 已逾期 → 今天 → 本周 → 以后 → 无日期）、`priority`（高 / 中 / 低）、`customField`（按字段值分组且「未设置」置底）；`SavedViewGroupBy` 增加 `auto`，TaskViewBar 可选「自动分区（到期）」，TaskList / ProjectListPanel 渲染对应分区标题，URL `?g=auto` 与保存视图互通。
- **验收**：`tests/domain/asanaViews.test.ts` 覆盖周范围、周任务、最近分配、到期 / 优先级 / 自定义字段自动分区；`pnpm check` 通过。
