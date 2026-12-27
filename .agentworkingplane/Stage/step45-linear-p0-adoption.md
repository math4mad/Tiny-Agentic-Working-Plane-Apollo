# Step 45：Linear 调研报告 P0 吸纳落地（Saved Views / Inbox / Agent Delegate / Milestones & Project Updates）

> 日期：2026-12-28
> 来源：Research《Linear.app 功能调研报告：与本应用（Working Plane Apollo B/S）的差异及可吸纳建议》（`.agentworkingplane/Research/research-linear-app.md`）
> 任务：`6d05a619-3fa8-4482-906a-5cb7ff2cf322`（按照调研报告创建Proposals）
> 实施分支：`feat/linear-p0-adoption`（worktree 开发，检查通过后合并回 `main`）

## 1. Proposals 与子任务

按调研报告第 5 节创建 17 个 Proposals、47 个子任务（通过 GraphQL `createProposal` / `createTask`）：

- P0（active，本轮实施）：
  - `894fb0c5-8cc5-4037-a672-39ac1492a536` P0-1 自定义保存视图与组合筛选
  - `68761728-467c-4a4d-87cc-acd59f4a8a96` P0-2 Inbox 通知中心与订阅/已读/稍后提醒
  - `916a2967-528a-4c38-aa36-6e828ca0a072` P0-3 任务级 Agent 委派与会话时间线
  - `19d5eaf4-8aa4-48c7-9f0b-b7f7b819e481` P0-4 项目里程碑与健康 Update
- P1（backlog）：Triage 轻量分诊、任务关系/工作流细化、Automations 最小集、命令面板/全局搜索/批量操作、Agent guidance 与 MCP connectors、Insights、Documents 增强、远程只读 MCP、Submission 外部代码关联。
- P2（backlog）：Initiatives/Cycles 评估、Customer Requests/Asks/Triage Intelligence、Releases/Review Agent/云沙箱评估、企业治理增强。
- 与已有 backlog 去重：Automations/PWA 提案注明与既有《多端 PWA 与自动化调度》合并；未重复创建 PWA 提案。

## 2. P0 实施内容

### 2.1 Saved Views（P0-1）
- 领域 `src/domain/savedView.ts`：筛选（状态/优先级/归属桶/负责人/项目/提案/里程碑/标签/可见性/到期/阻塞/查询）、排序、分组、URL 序列化解析、默认状态与归一化纯函数 + 单测。
- 服务端 `server/savedViews.ts`：`<dataDir>/saved-views.json`；共享/个人视图可见性；owner/管理者修改删除；`expectedVersion` 乐观锁；项目/workspace 作用域校验。
- GraphQL：`SavedView` / `TaskViewFilters` / `Create/UpdateSavedViewInput`；`savedViews / savedView / createSavedView / updateSavedView / deleteSavedView`；写操作写审计日志。MCP 同步操作文件与 `mcp/schema.graphql`。
- 前端：`TaskViewBar`（筛选/分组/排序/布局/保存视图/删除共享视图）+ 主视图/项目 Board/List 的 URL `f/g/s/layout` 持久化；`TaskList` 支持自定义分组标题；`TaskViewBar` 懒加载 chunk。
- 任务测试：`tests/domain/savedView.test.ts`、`tests/server/savedViews.test.ts`。

### 2.2 Milestones 与 Project Updates（P0-4）
- 领域 `src/domain/milestone.ts`：Milestone/ProjectUpdate 类型、`milestoneProgress`（纯函数）、`isValidProjectHealth`、`latestProjectHealth` + 单测。
- 服务端 `server/milestones.ts`：`milestones.json` / `project-updates.json`；CRUD、项目存在校验、版本冲突、删除里程碑解除任务关联（保留任务并递增版本）。
- 任务模型：`Task.milestoneId` 字段（`makeTask`/`applyTaskPatch`/`normalizeTask`/校验），创建/更新任务时服务端校验里程碑属于同项目；更换项目时自动清空旧项目里程碑。
- GraphQL/MCP：`projectMilestones / projectUpdates` 查询，`create/update/deleteMilestone`、`create/update/deleteProjectUpdate` 变更；`Milestone.progress` 由任务状态实时派生（遵守任务可见性）。
- 前端：`ProjectMilestonesSection`（增删改 + 实时进度条）、`ProjectUpdatesSection`（健康度 + Markdown 更新发布/列表/删除）嵌入项目 Overview；`TimelinePanel` 改为里程碑时间线；`TaskDetail` / `TaskFormDialog` 增加里程碑选择。
- 任务测试：`tests/domain/milestone.test.ts`、`tests/server/milestones.test.ts`。

### 2.3 Agent 委派与会话时间线（P0-3）
- 任务模型：`Task.delegate`（`kind: agent | expert`、`id`、`name`、`modelId`），与 Human 负责人 `assigneeId` 分离；`CreateTask`/`UpdateTask` 支持 `delegate`（传 null 取消）；服务端校验 Agent 属于当前工作区、专家启用且当前角色可用。
- GraphQL/MCP：`taskAgentSession(taskId)` 聚合 delegate、状态（idle / active / waiting_input / completed / failed / cancelled）、最近运行列表；`runDelegatedAgent(taskId, extraInstructions?)` 仅直接运行已委派专家并复用现有 `runAgent` / Memo/Submission/Review 写回；外部 Agent 返回明确提示由 MCP/GraphQL 认领。
- 出站 webhook：`server/agent/sessionWebhook.ts` + `events.ts`；`WORKING_PLANE_AGENT_SESSION_WEBHOOK_URLS` 配置地址，任务 delegate 变化与 AgentRun 关键状态迁移时 best-effort POST `agent:session` JSON（5s 超时，不阻断主流程，不含密钥/全文）。
- 前端：`TaskAgentPanel` 在任务详情提供委派选择（Agent/专家）、补充指令、委派并运行、会话状态、会话时间线与刷新（5s 轮询）；`src/api/tasks.ts` 自动转换 delegate GraphQL 输入。
- 任务测试：由 E2E 脚本验证 delegate 更新、taskAgentSession、外部 Agent 运行拒绝；类型检查与静态构建通过。

### 2.4 Inbox 通知中心（P0-2）
- 领域 `src/domain/inbox.ts`：Notification / 订阅 / 过滤 / snooze 隐藏 / 未读计数 / 优先级 / 文本截断 + 单测。
- 服务端 `server/inbox.ts`：`<dataDir>/inbox.json`；通知生成（自动参与者 + 显式订阅者；private 任务仅参与者；同 dedupeKey 幂等；排除触发者；仅工作区成员；保留上限 `WORKING_PLANE_INBOX_MAX_NOTIFICATIONS` 默认 2000）；已读/未读/全部已读/Snooze/订阅/退订；PubSub `INBOX_CHANGED`。
- 触发点：任务创建分配、任务更新（分配/状态→待评审/完成/其他）、认领、`createMemo`/`createSubmission`/`createReview`、AgentRun 生命周期进入 waiting_approval/waiting_input/failed/completed（通过 `runs.ts` 钩子）。通知生成失败只记录日志，不阻断主流程。
- GraphQL：`Notification` / `InboxFilterInput` / `InboxChange`；查询 `inbox / inboxUnreadCount / taskSubscriptions`；变更 `markNotificationRead / markAllNotificationsRead / snoozeNotification / subscribeTask / unsubscribeTask`；订阅 `inboxChanged`（仅当前登录用户）；读路径再次按 `canViewTask` 过滤已删除/不可见任务；Human Cookie 会话专属。
- 前端：`InboxNavLink`（Sidebar 未读徽标 + 订阅实时刷新）、`/notifications` 通知中心（全部/未读/高优先级 Tab、标为已读/未读、全部已读、稍后 1h/4h/明天 9:00/取消稍后、点击跳转任务、刷新）；router 新增 `/notifications` 路由与搜索参数类型。
- 任务测试：`tests/server/inbox.test.ts`（参与者/排除触发者/去重/已读/稍后/订阅/private 限制/优先级排序）。

## 3. 验证记录

- `./node_modules/.bin/tsc -b --pretty false`：通过（0 error）。
- `./node_modules/.bin/eslint .`：通过（0 error / 0 warning）。
- `./node_modules/.bin/vitest run`：23 个测试文件、159 个测试全部通过（含新增 savedView/milestone/inbox 测试）。
- `./node_modules/.bin/vite build --base=/`：构建成功；`./node_modules/.bin/esbuild server/index.ts ...` 服务端打包成功。
- 临时隔离服务 E2E（独立 HOME/dataDir，端口 4311，未触碰真实工作区数据）：注册两名用户；SavedView 共享可见/个人不可见/越权更新被拒绝/删除；任务分配 Inbox 通知 + 已读 + 订阅 + Memo 通知 + Snooze；里程碑创建/任务关联/进度查询；ProjectUpdate 创建/列表/删除；Agent Token 创建 + delegate 设置 + taskAgentSession 查询 + 外部 Agent `runDelegatedAgent` 被拒绝；全部断言通过。临时服务与数据已清理。
- `mcp/schema.graphql` 已按新 `server/graphql/schema.ts` 重新生成（91 个 operations，较此前 +22）；`mcp/README.md`、`skills/working-plane/SKILL.md`、`docs/agent-guide.md`、`docs/architecture.md`、`README.md` 已同步。

## 4. 约束与遗留

- P0 子任务执行完成后通过 Working Plane 工作流提交到 `review` 状态（Agent 不能 `completed`，等待 Human 验收）。
- P1/P2 Proposals 及其子任务保持 `backlog` / `open`，未在本轮实施。
- 已知边界沿用既有架构：文件存储单进程 `enqueue` + 原子写，多实例写同一 JSON 仍无分布式锁；Inbox 通知、SavedView 与里程碑更新均为新增独立文件，未改既有数据文件结构（旧数据向后兼容）。
- 新增环境变量：`WORKING_PLANE_INBOX_MAX_NOTIFICATIONS`（默认 2000）、`WORKING_PLANE_AGENT_SESSION_WEBHOOK_URLS`（可选，逗号分隔 HTTP(S) URL）。
