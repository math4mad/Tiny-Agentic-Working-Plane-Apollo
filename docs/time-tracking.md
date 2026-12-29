# 轻量 Time Tracking / Worklog（Plane P1-5b）

> 来源：Plane 功能调研报告 P1-5（外部 Intake 表单 + 轻量 Time Tracking，其中工时部分为 P1-5b）。
> 目标：为项目提供可选的时间记录能力（默认关闭，不强制填写）：手工补录 / 编辑 / 删除 Worklog、每用户每工作区最多一个进行中 Timer、Task `trackedMinutes` 派生聚合、简单报表与 CSV 导出，并保留权限、可见性与审计边界。

## 1. 领域模型与存储

领域纯函数位于 `src/domain/worklog.ts`；持久化位于 `<dataDir>/worklogs.json`：

```json
{
  "worklogs": [
    {
      "id": "...",
      "workspaceId": "...",
      "taskId": "...",
      "userId": "...",
      "startedAt": "2026-03-01T09:00:00.000Z",
      "endedAt": "2026-03-01T10:30:00.000Z",
      "durationMinutes": 90,
      "note": "implemented parser",
      "createdAt": "...",
      "updatedAt": "...",
      "version": 1
    }
  ],
  "timers": [
    {
      "id": "...",
      "workspaceId": "...",
      "userId": "...",
      "taskId": "...",
      "startedAt": "2026-03-01T11:00:00.000Z",
      "note": "deep work"
    }
  ]
}
```

- `Worklog`：`id / workspaceId / taskId / userId / startedAt / endedAt / durationMinutes / note / createdAt / updatedAt / version`；`userId` 为当前 Human 用户或 Agent Token principal id。
- `ActiveTimer`：每用户每工作区最多一个（按 `userId` 唯一），停止时生成 Worklog，取消不生成。
- `Task.trackedMinutes`：由任务关联 Worklog 实时派生（分钟总和），**不写入 `tasks.json`**；任务删除时清理关联 Worklog 与 Timer。
- 时间规则：
  - `startedAt` 必填 ISO 时间；`endedAt` 与 `durationMinutes` 至少提供一个，两者同时提供时必须一致（`durationMinutes 与起止时间不一致`）；
  - 仅提供 `durationMinutes` 时 `endedAt = startedAt + durationMinutes`；
  - 仅提供 `endedAt` 时分钟数按 `ceil((endedAt - startedAt) / 60000)` 计算（最少 1 分钟）；
  - 单条工时 1–10080 分钟（7 天）；`note` ≤1000 字符；
  - Timer 停止时分钟数至少 1，若运行超过 7 天则按 7 天截断；
  - 编辑时间字段时重新计算；`expectedVersion` 乐观锁冲突返回错误。

## 2. 项目开关（默认关闭）

- `ProjectWorkflowSettings.timeTrackingEnabled: Boolean!` 默认 `false`；通过现有 GraphQL `updateProjectWorkflowSettings(input: { projectId, timeTrackingEnabled })`（仅 Human owner/admin）或项目配置包 `importProjectConfig` 的 `project.workflow.timeTrackingEnabled` 开启。
- 未开启时：`createWorklog / updateWorklog / deleteWorklog / startTimer / stopTimer` 返回 `BAD_USER_INPUT`（消息包含「未开启时间记录」）；任务未归属项目时同样拒绝。
- 关闭开关不会删除已有 Worklog：读取列表 / 报表 / CSV 仍可访问可见任务的历史记录。

## 3. GraphQL / MCP

### GraphQL

Query（需 `TASKS_READ`）：

```graphql
query {
  worklogs(filter: { taskId: "…", userId: "…", projectId: "…", from: "2026-03-01", to: "2026-03-01" }) {
    id taskId userId startedAt endedAt durationMinutes note version
  }
  activeTimer { id workspaceId userId taskId startedAt note }
  worklogReport(filter: { projectId: "…" }) {
    totalMinutes worklogCount
    byUser { userId userName totalMinutes worklogCount }
    byTask { taskId taskTitle projectId totalMinutes worklogCount }
    byDay { date totalMinutes worklogCount }
  }
  exportWorklogsCsv(filter: { projectId: "…" })
}
```

Mutation：

- `createWorklog(input: { taskId, startedAt, endedAt?, durationMinutes?, note? })`（`TASKS_WRITE`）
- `updateWorklog(input: { id, expectedVersion?, startedAt?, endedAt?, durationMinutes?, note? })`（`TASKS_WRITE`）
- `deleteWorklog(id)`（`TASKS_WRITE`）
- `startTimer(input: { taskId, note? })` → `ActiveTimer`
- `stopTimer(input: { note? }?)` → `Worklog`
- `cancelTimer: Boolean!`

Task 类型新增 `trackedMinutes: Int!`（所有任务查询 / 写操作返回的 Task 均携带）。

### MCP

- 读：`ListWorklogs`、`ActiveTimer`、`WorklogReport`、`ExportWorklogsCsv`（`TASKS_READ`）；
- 写：`CreateWorklog`、`UpdateWorklog`、`DeleteWorklog`、`StartTimer`、`StopTimer`、`CancelTimer`（`TASKS_WRITE`）；
- Task 相关 MCP 选择集（`CreateTask / UpdateTask / GetTask / ListTasks` 等）包含 `trackedMinutes`；
- `GetProjectWorkflowSettings / UpdateProjectWorkflowSettings` 包含 `timeTrackingEnabled`；
- `mcp/schema.graphql` 与 `server/remoteMcpOperations.generated.ts` 已同步生成。

## 4. 权限、可见性与审计

- **读取**：`TASKS_READ`；结果按任务可见性过滤（`canViewTask`：private 任务工时不会返回给无权成员；Agent Token 受 `allowedProjectIds` 约束）；`activeTimer` 只返回当前主体计时器且任务必须可见。
- **写操作**：`TASKS_WRITE` + 任务可见 + 项目 `timeTrackingEnabled=true`。
- **编辑 / 删除 Worklog**：仅记录本人（`userId === principal.id`）或 Human 工作区 owner/admin；其他成员返回 `FORBIDDEN`（`无权修改/删除他人的工时记录`）。
- **筛选**：`filter` 支持 `taskId / userId / projectId / from / to`；`from` / `to` 支持 `YYYY-MM-DD`（按 UTC 日界，`to` 包含当天）或 ISO 时间；范围最长 366 天，`from > to` 拒绝。
- **CSV 导出**：表头固定 `id,projectId,projectName,taskId,taskTitle,userId,userName,startedAt,endedAt,durationMinutes,note`；防电子表格公式注入（`= + - @ \t \r` 开头的单元格加 `'` 前缀）与标准引号/换行转义。
- **审计**：`worklog.created / updated / deleted / csv_exported / timer_started / timer_stopped / timer_cancelled`（detail 记录 taskId / userId / duration / version / filter，不记录完整备注正文）；`project_workflow.updated` detail 包含 `timeTrackingEnabled`。

## 5. 测试与验证

- 领域测试 `tests/domain/worklog.test.ts`：时间解析 / 推导 / 一致性 / 上限 / 备注限制，存储归一化，筛选（task/user/project/日期范围/非法范围），`sumTrackedMinutes` / `trackedMinutesByTask`，报表聚合与 CSV 转义 / 公式注入防护。
- 服务端测试 `tests/server/worklogs.test.ts`：
  - 默认关闭与 GraphQL `updateProjectWorkflowSettings` 开启 / 审计 / 关闭后拒绝新写入但保留历史读取；
  - 手工艺 Worklog 创建（duration-only / endedAt / agent principal）、`Task.trackedMinutes` 实时派生、筛选、报表、CSV 导出与审计；
  - private 任务工时对其他成员不可见（列表 / 报表 / CSV / 创建均被过滤/拒绝）；
  - 编辑 / 删除权限（成员不可改他人、owner 可改他人、本人可改）、乐观锁冲突；
  - Timer：每用户唯一、重复开始拒绝、不同用户可各自计时、停止生成 Worklog、无计时器停止报错、取消、审计、关闭开关后拒绝开始；
  - 校验错误（缺少时间、结束早于开始、起止与时长不一致、备注过长、任务不存在）与任务删除清理关联工时。
- `pnpm check` 与 `pnpm build` 全通过。

## 6. 已知边界

- 未提供前端计时 / 工时面板 UI（通过 GraphQL / MCP 使用；`Task.trackedMinutes` 可供后续 UI 展示）；
- Timer 在进程内基于服务端 `Date.now()` 计算，不支持离线计时或手动调整进行中计时器的开始时间；
- 工时按任务所属项目筛选；任务换项目后历史工时随任务归入新项目；
- 报表为简单聚合（用户 / 任务 / UTC 日期），未做计费费率、加班倍率或审批流；
- CSV 导出通过 GraphQL 字符串返回；文件下载入口留待后续 UI / 运维脚本封装。
