# 任务垃圾箱（Task Trash）

> 对应任务：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/991c4693-ddbc-4094-8c43-674ce2ec0b34`（删除 task card 增加一个垃圾箱模式）
> 实现范围：删除任务改为移入垃圾箱；保留天数可在「设置 → 工作区 → 垃圾箱」配置；支持恢复 / 永久删除 / 到期自动清理；GraphQL / MCP 与 Trash 页面。

## 1. 行为概述

- **软删除**：GraphQL / MCP `deleteTask(id)` 不再立即销毁任务及关联记录，而是把任务从 `tasks.json` 移入 `<workspace dataDir>/task-trash.json`，并记录 `deletedAt` 与 `deletedBy`（当前 Actor）。
- **协作记录保留**：Memo / Submission / Review / TaskComment / TaskAcceptance / KDEC / Worklogs / Relations 在垃圾箱期间不清理；任务从活跃列表（`tasks` / 看板 / 项目页 / 视图 / `getTask` / 搜索等）消失，因为不在 `tasks.json` 中。
- **子任务**：删除父任务时子任务 `parentId` 置空（与旧删除行为一致）；恢复时不自动重新挂靠。
- **恢复**：`restoreTask(id)` 把任务放回 `tasks.json`，保留协作记录；清理失效 `parentId`（父任务不在活跃列表则置空）与 `claimedBy / claimedAt`，`version + 1`；发布 `taskChanged CREATED` 并刷新链接索引。
- **永久删除**：`purgeTrashTask(id)` 从垃圾箱移除并复用 `deleteTask`（硬删除）的级联清理：Activity、任务互动、评论、KDEC、任务关系、worklogs 等。
- **自动清理**：超过保留天数（`deletedAt + retentionDays <= now`）的条目会在 `trashTasks` 查询时、后台自动化 tick 中、或修改保留设置后自动永久清理。
- **重复删除幂等**：已在垃圾箱中的任务再次 `deleteTask` 返回成功且不重复入箱。

## 2. 保留时间设置

- 工作区级设置存储：`<workspace dataDir>/trash-settings.json`：`{ "retentionDays": 30, "updatedAt": "..." }`。
- 默认 **30 天**，允许 **1–365** 天；到期时间按「deletedAt + 当前 retentionDays」动态计算——修改设置对已在垃圾箱中的任务立即生效。
- GraphQL：`trashSettings` 查询（`TASKS_READ`）；`updateTrashSettings(retentionDays: Int!)`（仅 Human 工作区成员；审计 `trash_settings.updated`）。
- UI：设置 → 工作区 → **垃圾箱**（`TrashSettingsSection`）：数字输入 + 7 / 30 / 90 天快捷按钮 + 保存；Member 非管理员也可保存（仅要求 Human 成员）。

## 3. GraphQL / MCP API

| 操作 | 类型 | Scope / 权限 | 说明 |
| --- | --- | --- | --- |
| `trashTasks` | Query | `TASKS_READ` + `canViewTask` 过滤 | 垃圾箱列表（按删除时间倒序；先清理到期条目；返回 `expiresAt` / `retentionDays` / `deletedBy`） |
| `trashSettings` | Query | `TASKS_READ` | 当前工作区保留设置 |
| `deleteTask(id)` | Mutation | `TASKS_WRITE` + `write_task` + 任务可见 | **移入垃圾箱**（软删除）；发布 `task.deleted` / 清理链接索引；审计 `task.trashed` |
| `restoreTask(id)` | Mutation | `TASKS_WRITE` + `write_task` + 任务可见 | 恢复并返回完整 `Task`；审计 `task.restored` |
| `purgeTrashTask(id)` | Mutation | `TASKS_WRITE` + `write_task` + 任务可见 | 永久删除并清理关联记录；审计 `task.purged` |
| `updateTrashSettings(retentionDays)` | Mutation | 仅 Human（`TASKS_WRITE`） | 更新保留天数（1–365）；审计 `trash_settings.updated` |

MCP 操作：

- `ListTrash`（`TASKS_READ`），`GetTrashSettings`（`TASKS_READ`）
- `RestoreTask` / `PurgeTrashTask`（`TASKS_WRITE`）
- `UpdateTrashSettings`（Human-only，Agent 远程 MCP 不暴露）

持久化结构：

- `task-trash.json`：`{ version: 1, entries: [{ task, deletedAt, deletedBy }] }`
- `trash-settings.json`：`{ retentionDays, updatedAt }`

## 4. 前端

- **侧栏「垃圾箱」入口** → `/trash`（`src/routes/TrashPage.tsx`）：显示标题 / 状态 / 优先级 / 项目 / 标签 / 删除时间 / 删除人 / 到期时间与剩余天数；支持刷新、恢复、永久删除（二次确认）。
- **设置 → 工作区 → 垃圾箱**（`src/components/settings/TrashSettingsSection.tsx`）：调整并保存保留天数；变更立即生效。
- 任务详情「删除任务」/ 任务右键菜单删除仍通过 `deleteTask` mutation → 进入垃圾箱；删除后前端从任务列表移除（现有乐观行为）。
- 可见性：`trashTasks` 只返回 `canViewTask(entry.task, context)` 的条目；private 任务仅参与者可见；恢复 / 永久删除同样校验 `canViewTask` 与项目 `write_task` 能力。

## 5. 领域与测试

- 领域：`src/domain/trash.ts`（`normalizeTrashRetentionDays`、`normalizeTrashSettings`、`computeTrashExpiresAt`、`isTrashEntryExpired`、`remainingTrashDays`、`normalizeTrashEntry`、`sortTrashEntries`）。
- 服务端：`server/trash.ts`（存储 / 软删除 / 恢复 / 永久删除 / 到期清理 / 视图映射）；`server/graphql/resolvers.ts` 接线；`server/index.ts` 自动化 tick 调用 `purgeExpiredTrash()`。
- 测试：
  - `tests/domain/trash.test.ts`：保留天数校验、设置回退、到期时间 / 动态过期、条目归一化与排序。
  - `tests/server/trash.test.ts`：软删除 / 幂等 / 子任务解绑 / 协作记录保留 / 恢复 / 永久清理 / private 可见性 / 设置校验与审计 / 到期自动清理。

## 6. 已知边界

- 垃圾箱条目只保留单个 `Task` 快照与删除者；恢复不自动恢复已解绑的子任务关系（子任务仍为独立活跃任务）。
- 回收站按工作区隔离，不支持跨工作区恢复；`emptyTrash` 批量清空暂未提供（可逐条永久删除）。
- 到期清理在查询 / 后台 tick / 设置变更时触发（无独立精确到点的定时器）；后台 tick 默认 60 秒一次。
- 删除 / 恢复 / 永久删除均写审计事件，但不生成 Inbox 通知。
