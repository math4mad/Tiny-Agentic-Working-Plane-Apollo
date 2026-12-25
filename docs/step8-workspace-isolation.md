# Step 8 报告：按用户的任务可见性 / 工作区隔离

> 日期：2026-12-24
> 顺序优化项 2：在同一个服务端上支持「私有任务」按用户可见，以及多工作区（独立数据目录 + 成员列表）隔离。

## 1. 按用户的任务可见性

### 数据模型

- `Task` 新增：
  - `visibility: 'workspace' | 'private'`（默认 `workspace`，旧数据归一化为 `workspace`）
  - `visibleUserIds: string[]`（`private` 任务额外可见的用户 id 列表）
- GraphQL：新增 `enum TaskVisibility`，`Task.visibility / visibleUserIds`，`CreateTaskInput / UpdateTaskInput` 支持 `visibility / visibleUserIds`。
- 兼容旧数据：`normalizeTask` 补齐默认值；`validateTaskDraft` 与 `makeTask / applyTaskPatch` 同步支持。

### 可见性规则（`server/taskAccess.ts`）

- `visibility = workspace`：工作区成员（Human）与 Agent 均可见。
- `visibility = private`：
  - Human：`reporterId`、`assigneeId`、`claimedBy`、`visibleUserIds` 命中，或任务 Team 中的 `assignee` 与当前用户的 `username / name` 匹配时可见；
  - Agent：`claimedBy`、`visibleUserIds` 命中，或 Team 中 `kind=agent` 的 `assignee` 与 Agent 名称匹配时可见；
  - 其他主体视为无权访问。

### 拦截点

| 位置 | 行为 |
| --- | --- |
| `Query.tasks` | 服务端先执行可见性过滤；不可见任务不出现在列表 |
| `Query.task` | 不可见返回 `null` |
| `Query.activity / memoBody / reviewBody` | 先校验所属任务可见性，否则 `FORBIDDEN`（「任务不存在或无权访问」） |
| `updateTask / claimTask / releaseTask / deleteTask` | 先校验任务可见性，不可见返回 `FORBIDDEN` |
| `createMemo / updateMemo / createSubmission / createReview / deleteActivity` | 校验所属任务可见性 |
| `Subscription.taskChanged` | 同时按 `workspaceId` 与 `canViewTask` 过滤事件（私有任务不会泄露给无权限订阅者） |
| `Subscription.activityChanged` | 按 `workspaceId`、任务可见性与 `taskId` 过滤事件；内部事件携带任务快照用于过滤，但不暴露到 schema |

### 前端

- `TaskFields` fragment 增加 `visibility / visibleUserIds`。
- `TaskDetail` 新增「可见性」下拉（`工作区可见` / `私有（仅参与者）`）；私有任务额外显示「指定可见成员」多选下拉（可追加额外可见用户）。
- 翻译词条补充。

## 2. 多工作区隔离（数据目录 + 成员）

### 架构

- 全局账号：`server/auth.ts` 改为全局账号（用户名全局唯一），不再按单个 workspace 建账号；会话（`~/.agentworking-plane/sessions.json`）同样全局。
- 工作区注册表：`server/workspaces.ts` → `~/.agentworking-plane/workspaces.json`，记录：
  - `id / name / rootDir / dataDir / ownerId / members[] / isDefault / createdAt`。
- 请求级绑定工作区：`server/storage.ts` 引入 `AsyncLocalStorage<WorkspaceRuntime>`：
  - `runWithWorkspace(runtime, fn)` / `activeWorkspace()`；
  - 所有存储路径（tasks / activity / research / contextMap / workspace.json）随当前请求工作区隔离；
  - 默认工作区保持原有行为（根目录 `WORKING_PLANE_ROOT` 或 cwd 或 `~/.agent-working-plane/server.json`），其 `workspaceId` 来自 `.agentworkingplane/workspace.json`。
- 请求解析（`resolveRequestWorkspace`）：
  1. `Authorization: Bearer wp_agent_...` → 通过 Agent Token 所属 `workspaceId` 选择工作区（MCP 调用不需要 Cookie/Header）；
  2. 请求头 `x-working-plane-workspace` 或 Cookie `wp_workspace` → 选择对应工作区；
  3. 未指定或不存在 → 默认工作区。
- 访问控制：
  - Human 会话在 context 中校验是否为当前工作区成员，非成员按未登录处理（`UNAUTHENTICATED`）；
  - 登录 / 注册后自动加入默认工作区（保持旧用户与协作流程兼容），默认工作区第一个用户成为 owner；
  - `createWorkspace` 仅 Human 可调用，创建者成为 owner 与首个成员；数据目录默认 `<默认工作区根目录>/workspaces/<id>`（可传自定义绝对路径）；
  - `addWorkspaceMember(workspaceId, username)` 仅工作区 owner 可按用户名添加成员；
  - `setWorkspaceRoot` 改为 `setCurrentWorkspaceRoot`（仅工作区 owner 可切换当前工作区根目录并持久化默认根目录偏好）；
  - 退出登录同时清除 `wp_session` 与 `wp_workspace` Cookie。
- 实时事件隔离：PubSub 事件携带 `workspaceId`，订阅端只接收当前工作区事件（同时满足任务可见性过滤）。
- Agent 仍按 `workspaceId` 隔离（Agent 记录/Token 归属具体工作区）。

### GraphQL / 前端

- 新增 GraphQL：`Query.myWorkspaces`、`Mutation.createWorkspace(input: CreateWorkspaceInput!)`、`Mutation.addWorkspaceMember(workspaceId, username)`，以及 `WorkspaceSummary` 类型。
- `WorkspaceSettings` 顶部新增「我的工作区」分区（`WorkspacesSection.tsx`）：
  - 列出当前用户可访问工作区（默认标记、rootDir、当前标记）；
  - 一键切换工作区（写 `wp_workspace` 非 HttpOnly Cookie 后刷新页面，HTTP/WS 都会携带）；
  - 新建工作区并自动切换；
  - owner 可见「添加成员」表单。
- 新增 GraphQL 文档 `src/apollo/workspacesGraphql.ts`；`src/shared/workspaceApi.ts` 增加 `WorkspaceSummary` 类型；翻译补充。

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 通过 |
| GraphQL 可见性/工作区集成脚本（16 项断言全部通过） | - 3 个用户注册并自动加入默认工作区，`users` 返回 3 人<br>- 工作区任务、私有任务、指定 `visibleUserIds` 私有任务、Team assignee 匹配私有任务：Bob 只看到工作区 + 可见私有任务；Carol 只看到工作区任务<br>- Carol 读取/更新/读取私有任务活动均被拒（`task=null` / `FORBIDDEN`）<br>- Alice 将私有任务指派给 Bob 后，Bob 可见<br>- Agent Token 只看到 workspace 任务，不泄露私有任务<br>- 创建自定义根目录工作区成功；`myWorkspaces` 按成员过滤（Alice 2 个、Bob 1 个）<br>- 新工作区初始任务为空；新工作区创建任务不影响默认工作区列表（数据目录隔离）<br>- 非成员 Bob 带新工作区 header 访问被拒 `UNAUTHENTICATED`<br>- 所有者 Alice 添加 Bob 后，Bob 可访问新工作区数据；非所有者 Bob 添加成员被拒「只有工作区所有者可以添加成员」<br>- 默认工作区测试任务清理完成 |
| WebSocket 订阅隔离脚本 | 通过：Bob 的 `taskChanged` 不收到 Alice 私有任务事件，只收到工作区任务事件；`activityChanged` 不收到私有任务备忘录事件，只收到可见任务事件；清理完成 |
| Playwright UI（5181） | 通过且无 console error/warning：<br>- Alice 登录 → 创建 `Step8 UI task` → 详情将可见性切为 `Private (participants only)`，出现额外可见成员行<br>- Settings → Workspace 显示多工作区区块 → 创建并切换到 `UI New WS` 后页面刷新且原任务不可见 → 新建 `UI WS task`<br>- 切回默认工作区后 `Step8 UI task` 仍在、`UI WS task` 不在 |
| 清理 | 测试任务/活动、临时 HOME 账号/会话/注册表、新建测试工作区目录、`workspaces/` 目录与后台服务均已清理并停止 |

## 4. 已知边界

1. **默认工作区对所有注册用户自动开放**（保持旧协作流程兼容）；隔离性依赖创建额外工作区并仅邀请指定成员。如需「默认工作区也需邀请」，可后续改为注册不自动加入。
2. **私有任务降级实时缓存**：任务从 `workspace` 改为 `private` 时，无权限用户的 Redux 中可能保留旧副本直到刷新页面（订阅不会推送该降级事件；刷新后服务端不再返回）。后续可推送显式 REMOVED 事件。
3. **订阅建立时固化权限**：可见性/成员关系变更后，既有 WebSocket 订阅不会主动断开或重新过滤历史；新事件在发布时按当前任务可见性过滤，但订阅 context 的成员身份为建立时快照。
4. **成员管理简化**：仅 owner 可按用户名添加成员；未实现移除成员、转让所有权、删除工作区、角色权限；UI 仅当前工作区 owner 可添加成员。
5. **工作区创建目录默认**：`<默认工作区根目录>/workspaces/<id>`，在默认工作区就是项目仓库时会在仓库下产生 `workspaces/` 目录（建议生产部署时设置 `WORKING_PLANE_ROOT` 到专门数据目录）。
6. **账号全局唯一**：用户名全局唯一（跨工作区不能重名），账号不再按工作区隔离。
7. **Agent Token 与工作区**：Token 绑定创建时的工作区；MCP 调用的工作区由 Token 自动解析，无需额外 Header；跨工作区访问需分别在对应工作区创建 Token。
8. **旧数据兼容**：旧版账号记录中的 `workspaceId` 字段被忽略，已有用户首次登录会自动加入默认工作区；旧版 `tasks.json` 任务默认 `visibility=workspace`。

## 5. 下一步（按顺序）

下一项：**多实例部署支持：Redis PubSub**（外部 PubSub 适配 + 多实例实时同步）。待确认后实施。
