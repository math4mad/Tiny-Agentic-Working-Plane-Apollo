# Step 14 报告：认领任务自动进入进行中 + 状态变化钩子

> 日期：2026-12-25
> 对应任务：`31301649-8247-4be6-bb14-1ffc7d80dc71`（认领任务提供 进行中 hooks）

## 1. 行为变更

- `ClaimTask` 认领处于待办（`open`，即 todo）的任务时，**自动把任务状态置为 `in_progress`（doing）**，并递增 `version`；认领响应与后续 `taskChanged` / `taskStatusChanged` 均携带最新状态。
- 认领已完成（`completed`）或已在进行中（`in_progress`）的任务不改变原状态；同一认领人重复认领已是 `in_progress` 的任务保持幂等（不递增版本、不重复发事件）。
- 任务状态变化钩子事件统一为 `task:status-changed`，包含：
  - `from` / `to`（`open | in_progress | completed`）
  - `transition` 语义迁移名：`todo->doing` / `doing->done` / `doing->todo` / `todo->done` / `done->todo` / `done->doing`
  - `reason`：`claim`（认领自动迁移）或 `update`（显式 `UpdateTask` 修改状态）
  - `task` 快照、`taskId`、`projectId`、`actor { id, kind, name }`、`at`
- `UpdateTask` 修改任务状态时同样发出钩子事件（`reason: "update"`）；普通字段更新不触发。

## 2. 钩子接入方式

### 2.1 GraphQL Subscription（前端 / 外部 GraphQL 客户端）

```graphql
subscription {
  taskStatusChanged(projectId: "project-working-plane", from: open, to: in_progress, reason: "claim") {
    taskId
    projectId
    from
    to
    transition
    reason
    actorKind
    actorName
    at
    task { id status claimedBy version }
  }
}
```

- 鉴权：Cookie 会话或 Agent Bearer Token，需 `TASKS_READ` scope；按工作区与任务可见性过滤。
- 过滤参数均可省略：`projectId / from / to / reason`。

### 2.2 前端 React Hook

`src/hooks/useTaskStatusChange.ts`：

- `useTaskStatusChange(filter, onEvent)`：通用状态迁移订阅；
- `useTodoToDoingHook(onEvent, { projectId })`：只监听认领触发的 `todo->doing`（`from: open, to: in_progress, reason: claim`）。

### 2.3 服务进程内钩子

`server/taskHooks.ts`：

- `registerTaskStatusHook(listener)`：监听所有状态变化，返回取消注册函数；
- `registerTodoToDoingHook(listener)`：只监听 `todo->doing`；
- `emitTaskStatusChange(...)`：发布事件（PubSub + 进程内监听器 + 外部 webhook）。

### 2.4 外部 HTTP Webhook

设置环境变量 `WORKING_PLANE_TASK_HOOK_URLS`（逗号分隔的 `http(s)://` 地址）后，每次状态变化向每个地址发送：

```http
POST <url>
Content-Type: application/json
X-Working-Plane-Event: task:status-changed

{ "event": "task:status-changed", "transition": "todo->doing", "reason": "claim", "taskId": "...", "from": "open", "to": "in_progress", "task": { ... }, "actor": { "id": "...", "kind": "agent", "name": "pi-workder" }, "at": "..." }
```

- 单个地址超时 5 秒；投递失败仅记录日志，不影响认领 / 更新结果。
- 多实例部署时建议配合 `REDIS_URL`，使 GraphQL 订阅可跨实例广播（HTTP webhook 由处理写请求的实例直接投递）。

## 3. 改动清单

| 文件 | 改动 |
| --- | --- |
| `server/tasks.ts` | `claimTask` 对 `open` 任务自动设置 `status: 'in_progress'`；同认领人重复认领幂等 |
| `server/taskHooks.ts`（新增） | 状态迁移名映射、PubSub 主题 `TASK_STATUS_CHANGED`、进程内 hooks、`WORKING_PLANE_TASK_HOOK_URLS` webhook 投递 |
| `server/graphql/schema.ts` | 新增 `TaskStatusChange` 类型与 `Subscription.taskStatusChanged(projectId, from, to, reason)` |
| `server/graphql/resolvers.ts` | `claimTask` / `updateTask` 在状态变化时调用 `emitTaskStatusChange`；新增 `taskStatusChanged` 订阅 resolver（工作区 + 可见性 + 过滤） |
| `src/apollo/tasksGraphql.ts` | 新增 `TASK_STATUS_CHANGED_SUBSCRIPTION` |
| `src/hooks/useTaskStatusChange.ts`（新增） | `useTaskStatusChange` / `useTodoToDoingHook` |
| `mcp/operations/ClaimTask.graphql` | 返回字段补充 `status / completedAt / projectId / bucket / priority / team`，Agent 可直接看到认领后的 `in_progress` |
| `mcp/schema.graphql` | 重新生成，含 `TaskStatusChange` / `taskStatusChanged` |
| `skills/working-plane/SKILL.md` | 记录认领自动 `todo->doing` 与钩子接入方式 |
| `docs/deployment.md` | 环境变量表补充 `WORKING_PLANE_TASK_HOOK_URLS` |

## 4. 验证记录

- `pnpm typecheck` 通过；`pnpm build` 通过（Web + 服务端 bundle）。
- MCP / GraphQL 端到端（经 Vite 5173 + Agent Token）：
  - `CreateTask` 新建任务为 `open`；`ClaimTask` 后返回 `status: in_progress`、`version: 2`、`claimedBy` 为 Agent；WebSocket 订阅 `taskStatusChanged(projectId, from: open, to: in_progress, reason: "claim")` 收到事件：`transition: "todo->doing"`、`reason: "claim"`、`actorKind: "agent"`、`actorName: "pi-workder"`、`task.status: "in_progress"`；
  - 同一 Agent 重复 `ClaimTask` 返回相同版本与 `in_progress`，不重复发事件；
  - `UpdateTask` 将任务改为 `completed` 成功；删除临时任务并确认列表无残留。
- 进程内钩子 + Webhook 投递脚本（临时接收端 `127.0.0.1:4977`）：
  - `emitTaskStatusChange(open -> in_progress, claim)` → 通用 hook 收到 1 次、`registerTodoToDoingHook` 收到 1 次；接收端收到 POST，头 `x-working-plane-event: task:status-changed`，体含 `event/transition/reason/actor`；
  - `emitTaskStatusChange(in_progress -> completed, update)` → 通用 hook 收到第 2 次，`todo->doing` hook 不再触发；接收端收到 `transition: "doing->done"`、`reason: "update"`。
- 测试任务与临时脚本均已清理。
