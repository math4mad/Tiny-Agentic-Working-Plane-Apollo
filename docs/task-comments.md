# 任务讨论与 @提及（Task Comments，Plane P0）

> 来源：Plane 功能调研报告第 5 节 P0-1（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`）。
> 实现任务：Plane P0-1a / P0-1b / P0-1c。
> 目标：在不改变任务状态机与 Human 终审门禁的前提下，补上任务级讨论线程、@提及、订阅者通知、Inbox「提及我的」与实时讨论区。

## 1. 与 Memo / Submission / Review / Acceptance 的边界

任务详情里现在并存五种记录，语义不同，互不替代：

| 类型 | 存储 | 用途 | 谁可以写 | 是否改变任务状态 |
| --- | --- | --- | --- | --- |
| **TaskComment（讨论）** | `<dataDir>/task-comments.json` | 任务级讨论线程：提问、补充上下文、@同事/Agent、简短回复；支持编辑/软删除/一层回复 | Human 工作区成员（通过任务可见性校验）或具有 `ACTIVITY_WRITE` 的 Agent Token | 否 |
| **Memo（备忘录）** | `task-activity.json` + `Memo/<id>.md` | 计划、调研结论、决策等长文档；Agent plan/research 角色写回 | Human / Agent（`ACTIVITY_WRITE`） | 否 |
| **Submission（提交记录）** | `task-activity.json` | 交付证据：hash / machine / note，可选 PR / commit / branch 链接；进入 `review` 前的证据来源之一 | Human / Agent（`ACTIVITY_WRITE`） | 否（状态转变另由 `UpdateTask` / `ClaimTask` 完成） |
| **Review（评分评论）** | `task-activity.json`（short 内联 / detail 正文文件） | 评审意见：1–5 分 + 简短/详细评论 | Human / Agent（`ACTIVITY_WRITE`） | 否 |
| **TaskAcceptance（验收）** | `task-activity.json` 的 `acceptances[]` | 独立验收结论：approved / changes_requested + 意见 + 证据 + commit；仅 `status=review` 可提交，写入 `reviewStatus / reviewedBy / reviewedAt / reviewCommit` | Human / Agent（`TASKS_WRITE + ACTIVITY_WRITE`） | 否（但影响验收字段；完成仍由 Human 执行） |

设计原则：

- **评论只是讨论**：不触发 `EVIDENCE_REQUIRED` 的证据计数、不改变任务 `status`、不替代 Review / Acceptance；
- **保留硬门禁**：Agent 仍不能把任务设为 `completed`，进入 `review` 仍需要本轮 Memo 或非空 Submission；
- **被 @ 的 Agent 当前仅生成 Inbox 通知**，不自动触发 Agent 运行；`comment_mention` 自动触发 Agent 留到 P1-3b（`task_comment_mention` 触发器）。

## 2. 数据模型与存储

文件：`<workspace dataDir>/task-comments.json`

```json
{
  "comments": [
    {
      "id": "uuid",
      "taskId": "task-uuid",
      "parentCommentId": null,
      "authorId": "user-or-agent-id",
      "authorKind": "human | agent",
      "authorName": "Alice",
      "body": "Markdown 正文；软删除后为空字符串",
      "mentions": ["canonical-user-id-or-agent-id"],
      "version": 1,
      "createdAt": "ISO",
      "updatedAt": "ISO",
      "deletedAt": null
    }
  ]
}
```

实现约束（`src/domain/taskComment.ts`、`server/taskComments.ts`）：

- **一层线程**：`parentCommentId` 只能指向同一任务的根评论；回复不能再被回复；父评论已删除或跨任务会被拒绝；
- **正文**：Markdown，上限 20,000 字符；`mentions` 上限 50 个、单个标识 ≤100 字符；
- **分页**：`taskComments(taskId, limit, cursor)` 按 `createdAt` 正序返回未删除评论，默认 100 / 最大 500，base64url offset 游标；返回 `totalCount` 与 `nextCursor`；
- **乐观锁**：`updateTaskComment` / `deleteTaskComment` 支持 `expectedVersion`，版本冲突返回 `评论版本冲突，请刷新后重试`；
- **软删除**：`deleteTaskComment` 不物理删除记录，而是清空 `body` 与 `mentions`、写入 `deletedAt`、`version + 1`；列表 / 计数 / 后续回复均视为不存在；
- **保留上限**：单工作区 10,000 条评论上限；
- **任务删除联动**：`deleteTask` 同时调用 `deleteTaskCommentsForTask` 清理该任务全部评论（含已软删除记录）；
- **写入串行化**：所有写入走 `storage.enqueue + writeTextAtomic`，按工作区 dataDir 隔离。

## 3. GraphQL API

Schema 定义在 `server/graphql/schema.ts`，快照同步在 `mcp/schema.graphql`。

### 字段与类型

- `Task.commentCount: Int!`：未删除评论数量（派生，不改变 `Task.version` / `updatedAt`）；
- `TaskComment`：`id / taskId / parentCommentId / authorId / authorKind / authorName / body / mentions / version / createdAt / updatedAt / deletedAt`；
- `TaskCommentPage`：`comments / totalCount / nextCursor`；
- `TaskCommentChange`：`type (CREATED | UPDATED | DELETED) / taskId / comment / at`。

### 查询 / 变更 / 订阅

```graphql
query TaskComments($taskId: ID!, $limit: Int, $cursor: String) {
  taskComments(taskId: $taskId, limit: $limit, cursor: $cursor) {
    comments { id taskId parentCommentId authorId authorKind authorName body mentions version createdAt updatedAt deletedAt }
    totalCount
    nextCursor
  }
}

mutation CreateTaskComment($input: CreateTaskCommentInput!) {
  createTaskComment(input: $input) { id taskId parentCommentId body mentions version }
}

mutation UpdateTaskComment($input: UpdateTaskCommentInput!) {
  updateTaskComment(input: $input) { id body mentions version }
}

mutation DeleteTaskComment($id: ID!, $expectedVersion: Int) {
  deleteTaskComment(id: $id, expectedVersion: $expectedVersion)
}

subscription TaskCommentChanged($taskId: ID) {
  taskCommentChanged(taskId: $taskId) { type taskId at comment { id body mentions version deletedAt } }
}
```

输入：

- `CreateTaskCommentInput { taskId, parentCommentId?, body, mentions? }`
- `UpdateTaskCommentInput { id, body, mentions?, expectedVersion? }`（`body` 为必填；`mentions` 省略时按新正文重新解析）

### 权限与 Scope

| 操作 | 权限 | 说明 |
| --- | --- | --- |
| `taskComments` / `taskCommentChanged` | `ACTIVITY_READ` | 任务可见性校验（`requireVisibleTask` / `canViewTask`）；private 任务仅参与者；Agent Token 受 `allowedProjectIds` 与只读限制 |
| `createTaskComment` | `ACTIVITY_WRITE` | 需要任务可见；Agent 作者记为 `authorKind=agent` |
| `updateTaskComment` / `deleteTaskComment` | `ACTIVITY_WRITE` | 仅评论作者本人，或 Human 工作区 owner / admin；其他成员（非作者）返回 `FORBIDDEN` |
| 只读 Agent Token | 写操作拒绝 | 返回 `FORBIDDEN` + `requiredScope: ACTIVITY_WRITE` |

评论写操作**不要求** `TASKS_WRITE`，不会改动任务 `status / version`。

## 4. @提及、订阅者与通知

### 4.1 @提及解析

实现：`server/taskCommentMentions.ts` + `extractTaskCommentMentionTokens`（`src/domain/taskComment.ts`）。

- 来源合并：
  1. 结构化 `mentions[]`（前端选择器提交的 id / username / name）；
  2. 正文中的 `@token`（支持中英文、字母数字、`_`、`.`、`-`；排除邮箱 `foo@bar.com`）。
- 解析范围：
  - Human：**当前工作区成员**的 `id / username / name`（大小写不敏感）；
  - Agent：当前工作区 Agent 的 `id / name`。
- 可见性过滤：
  - Human 必须通过 `canViewTask(task, { user })`；
  - Agent 必须通过 `canViewTask(task, { agent })`（包含 `allowedProjectIds` 限制）；
  - private 任务中不可见成员、非工作区成员、未知 token **静默丢弃**，不写入 `mentions`、不生成通知；不返回错误，避免通过提及探测不可见用户或任务。
- 持久化：`mentions` 存规范化的稳定 id（Human `userId` / Agent `agentId`）；前端根据工作区成员/Agent 列表映射为 `@username` / `@Name` 高亮。
- 编辑：更新评论时按新正文 + 入参结构化 `mentions` 重新解析并覆盖旧值。

### 4.2 自动订阅

- **创建任务**：`createTask` 自动订阅 Human reporter 与 assignee（仅工作区成员）；
- **负责人变更**：`updateTask` 中 assignee 改变时自动订阅新 assignee；
- **评论者**：Human 发表评论后自动订阅该任务；
- 复用既有 `subscribeTask / unsubscribeTask / taskSubscriptions` 与 Inbox 存储（`inbox.json` 的 `subscriptions[]`）；失败只告警不影响主流程。

### 4.3 通知规则（`server/inbox.ts`）

新增通知类型：`comment_created`（normal）、`comment_mention`（high）。

| 事件 | 接收者 | 规则 |
| --- | --- | --- |
| 评论中 @提及 | 被解析且可见的 Human / Agent | `notifyTaskEvent` 显式 `recipientUserIds`；`kind=comment_mention`，priority `high`，标题「在评论中提及了你：<任务标题>」，摘要为裁剪后的评论正文（≤280 字）；`dedupeKey=task_comment:mention:<commentId>` |
| 新评论 | 任务自动参与者（reporter / assignee / claimedBy / visibleUserIds / Team Human 成员）+ 显式订阅者 | `kind=comment_created`，标题「新评论：<任务标题>」，摘要裁剪正文；排除触发者与已 @提及的接收者（避免同一评论重复通知）；private 任务遵循订阅者仅参与者可见规则；`dedupeKey=task_comment:subscriber:<commentId>` |

补充：

- **Agent 被 @**：仅生成一条 `userId=agentId` 的 Inbox 通知记录，不自动创建 AgentRun；当前 Human Inbox 不展示 Agent 的通知，作为后续 P1-3b 自动触发 / Agent Inbox 的接入点；
- 通知写入与 `inboxChanged` 发布为 best-effort，失败不阻断评论写入；
- 通知不复制完整评论正文（`clipNotificationText` 裁剪），不包含密钥/Token。

### 4.4 Inbox 过滤与「提及我的」

- `InboxFilterInput` 新增：
  - `mentionsOnly: Boolean`：仅看 `kind=comment_mention`；
  - `kind: NotificationKind`：按通知类型过滤；
- 前端通知中心（`/inbox`）新增「提及我的」Tab（调用 `inbox(filter: { mentionsOnly: true })`），并展示 `新评论` / `@提及` 标签；
- 不破坏原有 `unreadOnly / priority / includeSnoozed` 行为与未读计数（未读数仍按当前用户所有未读可见通知统计）。

## 5. 实时订阅与前端讨论区

- PubSub：`TASK_COMMENT_CHANGED`（`server/graphql/resolverHelpers.ts`）；评论创建 / 更新 / 软删除后发布 `{ workspaceId, type, taskId, comment, task, at }`；
- GraphQL 订阅 `taskCommentChanged(taskId?)`：需要 `ACTIVITY_READ`；服务端按工作区与 `canViewTask(payload.task, context)` 过滤，private 任务不会向不可见订阅者推送；`taskId` 可选过滤单个任务；
- 前端 `TaskCommentsPanel`（嵌入 `TaskActivityPanel` 顶部「讨论」区）：
  - 评论列表（根评论 + 一层回复）、发表 / 回复 / 编辑 / 删除（仅作者显示操作入口，服务端仍强制校验）；
  - Markdown 渲染（`MarkdownView` 复用）与 @提及高亮（`highlightMentions` → `splitMentionHighlights` 纯函数）；
  - `@` 选择器：输入 `@` 后在光标处弹出工作区成员 / Agent 建议列表，选中后插入 `@username` / `@AgentName` 并以结构化 `mentions[]` 提交；服务端负责最终可见性校验；
  - 分页「加载更多」与 `taskCommentChanged` 订阅实时刷新；
  - 空状态、错误提示、中英文文案完整（`src/i18n/translations.ts`）。

## 6. MCP 工具

新增 4 个操作文件（`mcp/operations/`）并同步生成远程 MCP 清单：

| MCP 工具 | 类型 | 所需 Scope | 说明 |
| --- | --- | --- | --- |
| `ListTaskComments` | Query | `ACTIVITY_READ` | 分页读取任务评论（`taskId`, `limit?`, `cursor?`） |
| `CreateTaskComment` | Mutation | `ACTIVITY_WRITE` | 新建评论 / 回复（`input: { taskId, parentCommentId?, body, mentions? }`） |
| `UpdateTaskComment` | Mutation | `ACTIVITY_WRITE` | 更新评论（`input: { id, body, mentions?, expectedVersion? }`） |
| `DeleteTaskComment` | Mutation | `ACTIVITY_WRITE` | 软删除评论（`id`, `expectedVersion?`） |

远程 MCP `POST /mcp` 按 Agent Token scope 暴露这些工具；`/readonly/mcp` 仅暴露 `ListTaskComments` 等 Query；Inbox 过滤/通知查询仍仅 Human 会话可用。

## 7. 隐私、审计与安全

- **访问控制**：评论读取与写入都先执行任务可见性校验（`private` 任务仅 reporter / assignee / claimer / `visibleUserIds` / Team Human 匹配者 / 可见 Agent）；Agent Token 额外受 `allowedProjectIds`、只读、scope 限制；
- **@提及不泄露**：不可见 / 非成员 / 不存在 token 不持久化、不通知、不报错；private 任务被提到但不可见的成员不会收到通知；
- **编辑 / 删除权限**：只有评论作者本人，或 Human 工作区 owner / admin；Agent 只能编辑 / 删除自己作为作者（`authorKind=agent` 且 id 匹配）的评论；管理员操作他人评论也会审计；
- **软删除**：删除即清空正文与 mentions，避免已删除内容继续被读取或搜索；记录仍保留作者/时间/版本供审计；
- **审计动作**（`appendAuditEvent`，不写正文全文）：
  - `task_comment.created`：`taskId / parent / mentions`（id 列表）；
  - `task_comment.updated`：`taskId / version / mentions`；
  - `task_comment.deleted`：`taskId`。
- **无密钥**：评论、通知与审计均不包含 API Key / Token / 模型密钥。

## 8. 可复盘的验证

- 领域测试：`tests/domain/taskComment.test.ts`、`tests/domain/taskCommentUi.test.ts`（正文/mentions 归一化、token 提取、Inbox filter、@查询检测、提及高亮切分）；
- 服务端测试：
  - `tests/server/taskComments.test.ts`：线程校验、分页、乐观锁、软删除、任务删除清理、GraphQL 权限矩阵（作者 / 其他成员 / owner / private / Agent 只读 / 项目范围 / 审计）；
  - `tests/server/taskCommentMentions.test.ts`：@解析规范、订阅去重、private / 非成员 / 未知 token 不泄露、Agent 仅通知与项目范围、显式订阅者通知、GraphQL Inbox 过滤；
- 全量验证：`pnpm check`（typecheck + eslint + vitest + runtime data check）与 `pnpm build`（web + server bundle）通过。

## 9. 已知边界与后续

- 被 @ 的 Agent 仅生成通知，不自动运行（自动触发与防循环留到 P1-3b）；
- 评论暂不参与 Context Links 提取 / RAG 同步 / 全局搜索（P0 保持轻量；后续如需再接入）；
- 评论正文暂不支持附件、reaction、审核/隐藏与引用回复高亮；
- 仅支持一层回复，不支持无限嵌套；
- 多实例部署下评论写入仍受当前 JSON 文件 + 单进程 enqueue 的架构边界约束（与任务/活动存储一致）。
