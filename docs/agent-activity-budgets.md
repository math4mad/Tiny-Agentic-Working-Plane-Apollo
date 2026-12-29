# Agent 活动流 / Needs Input、触发增强与月度预算（Plane P1-3b）

> 来源：Plane 功能调研报告第 5 节 P1-3（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-plane-app`）。
> 实现任务：Plane P1-3b（依赖 P0-1 任务评论 @提及与 P1-3a Skills）。
> 目标：增强 Agent 运行活动流语义与 Needs Input 交互续跑；让 Automation/Agent 支持 `task_comment_mention` 与 `task_assigned_to_agent` 触发并防循环；为 Expert / Agent Token 增加月度 token/费用软上限；为外部 MCP connector 增加最小凭据策略。

## 1. Agent 活动流与 Needs Input

### 1.1 activityType 与 message
- 领域纯函数 `src/domain/agentActivity.ts`：
  - `AgentActivityType = thought | action | response | elicitation | error`；
  - `defaultActivityTypeForEvent(type)` 映射：`started / step_* / role_changed → thought`，`tool_* / approval_resolved / state_changed / resync → action`，`delta / completed / waiting_resumed → response`，`approval_requested / waiting_input → elicitation`，`failed / cancelled → error`；
  - 事件可显式传 `activityType`；未传时自动推导；
  - `message` 为活动流短消息（Needs Input 提示 / 用户回复 / 摘要），trim 后 ≤2000 字符，不保存长正文。
- `AgentRunEvent`（GraphQL / 订阅 / 持久化事件）新增字段：
  - `activityType: AgentActivityType!`
  - `message: String`
- 持久化事件 `agent-run-events.json` 保存 `activityType` / `message`（仍只落盘非 delta 事件）；旧事件读取时按 `type` 自动推导 `activityType`，`message = null`；`seq` / `afterSeq` 重放（订阅或新 Query `agentRunEvents(runId, afterSeq)`）保持原有顺序与 `resync` 语义。

### 1.2 Needs Input 交互
- `requestAgentInput(runId, prompt)`（GraphQL / MCP `RequestAgentInput`）：
  - 仅允许 `running` 状态（`waiting_input` 幂等追加 elicitation 事件，其他状态拒绝）；
  - 生命周期迁移 `running → waiting_input`（reason `needs_input`），写入 `waiting_input` 事件（`activityType=elicitation`、`message=prompt`）；
  - 复用既有 Inbox `agent_run.waiting` 通知与 webhook `agent_run.waiting_input`。
- `submitAgentInput(runId, input)`（GraphQL / MCP `SubmitAgentInput`）：
  - 仅允许 `waiting_input` 状态；写入 `waiting_resumed` 事件（`activityType=response`、`message=input`）；
  - 将旧等待运行置为 `cancelled`（reason `needs_input_answered`），以 `[Needs Input 回复] <input>` 作为补充指令启动**新 run**，`previousRunId` 指向旧 run，返回 `AgentRunResult`；
  - 仍走 `runAgent` 全部安全校验（任务/项目可见性、Expert 可用性、工具白名单、预算保护等）；旧 run 不会伪造成功。
- `TaskAgentSession` 新增 `events: [AgentRunEvent!]!`（最近一次运行的持久化活动流）；任务详情右侧 `TaskAgentPanel`：
  - 展示活动流（activityType 标签：思考 / 动作 / 回复 / 待输入 / 错误，以及 message / reason / toolName / seq）；
  - `state = waiting_input` 时显示 Needs Input 回复框与「回复并继续」按钮，提交后刷新会话时间线；
  - 既有 5s 轮询刷新保留，订阅 `agentRunEvent` 继续支持实时流与 `afterSeq` 重放。
- 权限：读取需 `TASKS_READ` + 可见任务/项目；`requestAgentInput / submitAgentInput` 需 `TASKS_WRITE`（提交回复另需 `ACTIVITY_WRITE`），Agent Token 同样受 Scope 与项目范围限制；写审计 `agent_run.needs_input` / `agent_run.input_submitted`。

## 2. Automation / Agent 触发增强

- `AUTOMATION_TASK_EVENTS` 扩展：
  - `comment_mention`：任务评论 @提及至少一个 Agent（`TaskComment` mentions 解析结果的 `kind=agent` 接收者）时触发；事件上下文包含评论 id / 作者 / 被 @ 的 Agent id / 评论摘要（≤500 字符）；
  - `assigned_to_agent`：任务 `delegate` 变更（创建或更新）为非空 Agent/Expert 时触发；事件上下文包含 `delegate kind:id（name）`。
- 触发点：
  - `createTask`：`delegate !== null` 时触发 `assigned_to_agent`；
  - `updateTask` / `batchUpdateTasks`：`delegate` 变化且新值非空时触发 `assigned_to_agent`；
  - `createTaskComment`：解析出至少一个被 @ 的 Agent 时触发 `comment_mention`。
- **防循环**：事件携带 `actorKind`；`taskEventMatchesAutomation` 对 `actorKind === 'agent'` 直接返回 false（Agent 创建任务 / 更新状态 / 评论 / 委派等事件不会再次触发 Automation/Agent）；Automation 运行本身只写回 Memo / Submission / Review，不修改任务状态触发递归。
- 开关与审计：Automation 既有 `enabled` 开关与 `updateAutomation` 的 `automation.updated` 审计继续生效；新增触发审计 `automation.task_event_triggered`（detail 记录 `event / taskId / actorKind`，不记录评论全文）。
- `comment_mention` 至少要求 `event.comment.mentionedAgentIds` 非空；`assigned_to_agent` 至少要求 `event.task.delegate !== null`（纯函数校验）。

## 3. Expert / Agent 月度预算软上限

### 3.1 字段与用量归集
- Expert 新增：
  - `monthlyTokenBudget: Int`（null 表示不限，非负整数，上限 1e12）
  - `monthlyCostBudgetUsd: Float`（null 表示不限，非负数字，上限 1e9）
  - GraphQL `Expert` / `CreateExpertInput` / `UpdateExpertInput` / MCP Expert 选择集同步；`updateExpert` 支持修改。
- Agent Token 新增：
  - `monthlyTokenBudget: Int`、`monthlyCostBudgetUsd: Float`（同校验；旧 Token 归一化为 null）；
  - `CreateAgentTokenInput` 支持可选预算；新增 GraphQL mutation `updateAgentTokenBudget(id, monthlyTokenBudget?, monthlyCostBudgetUsd?)`（仅工作区所有者 / 管理员；审计 `agent_token.budget_updated`）。
- 用量账本 `usage-ledger.jsonl` 记录新增可选归属字段：
  - `expertId`（使用 Expert 配置运行时的专家 id）；
  - `agentId`（GraphQL `runAgent / runPlanAgent / runTeamPipeline / runDelegatedAgent / retryAgentRun / submitAgentInput` 由 Agent Token 触发时的 Token id）；
  - 旧记录读取时补 null；预算按 UTC 自然月（月初 00:00 到下月月初）从账本聚合 `totalTokens` 与 `estimatedCostUsd`。
- 预算评估纯函数 `src/domain/agentBudget.ts`：
  - 使用率 = max(token 使用 / token 预算, 费用使用 / 费用预算)（仅统计设置了上限的维度）；
  - `>= 100%` → `exceeded`（暂停）；`>= 80%` → `warning`（仅告警）；未设置任何上限 → `ok`。

### 3.2 运行时保护与通知
- `server/agent/budget.ts`：
  - `assertAgentRunBudgetAvailable`：在 `runAgent` 启动前检查 Expert 与触发 Agent Token 的预算；
    - `warning`：不阻断，发送管理员告警；
    - `exceeded`：发送管理员告警并抛出 `预算保护：<Expert/Agent Token> 已达到月度 ... 上限，已暂停新的运行`（不创建模型调用/运行记录）；
  - `notifyAgentBudgetAlertsSafe`：运行成功/失败结束后再次检查（捕获运行期间跨过阈值），仅告警不阻断；
  - 通知：Inbox 新 kind `agent_budget_alert`（high），通过 `notifyWorkspaceManagers` 直接发送给当前工作区 owner + admins（成员不收）；同目标 / 月份 / 级别基于 `dedupeKey` 幂等；
  - 审计：`agent_budget.warning` / `agent_budget.exceeded`（system actor `budget-guard`，detail 仅目标、月份、用量/费用、原因）。
- 注意：预算为软上限保护，不追溯修改历史用量记录；调整预算后立即按新上限重新评估；费用维度依赖账本定价表，未定价调用费用按 0 计入。

## 4. MCP Connector 凭据策略（最小策略）

- `McpConnector` 新增：
  - `credentialPolicy: none | expert | trigger_user`（默认 `none`）；
  - `credentialEnvVar: String | null`：只保存**环境变量名**（合法标识符，≤120），绝不保存或回显密钥值。
- 策略语义（`connectorCredentialDenial` 纯函数 + `createMcpConnectorTools`）：
  - `none`：不要求上下文（保持原行为）；
  - `expert`：仅当本次运行带有 `expertId`（使用 Expert 配置运行）时允许加载该 connector 的工具；
  - `trigger_user`：仅当本次运行由 Human 触发（`triggerUserId` 非空，来自 GraphQL Cookie 会话）时允许；
  - 未满足策略时跳过该 connector 并记录 `errors`（`credential_policy:credential_requires_expert|credential_requires_trigger_user`）；
  - 若设置了 `credentialEnvVar` 但环境变量为空，跳过并记录 `credential_missing:<ENV>`；存在时仅在调用外部 MCP 时附加 `Authorization: Bearer <env value>`，审计 detail 只记录策略/上下文，不记录 token；
  - `runAgent` 将 Expert id、Human 触发用户 id 传入 connector runtime；Automation / Agent Token 触发时 `triggerUserId = null`、Expert id 视配置而定。
- GraphQL / MCP connector 读写包含 `credentialPolicy` / `credentialEnvVar`。

## 5. GraphQL / MCP 摘要

- 新增 GraphQL：
  - Query `agentRunEvents(runId, afterSeq)`
  - Mutation `requestAgentInput(runId, prompt)`, `submitAgentInput(runId, input)`, `updateAgentTokenBudget(id, monthlyTokenBudget, monthlyCostBudgetUsd)`
  - `AgentRunEvent.activityType / message`、`TaskAgentSession.events`、`Expert/Agent` 预算字段
- MCP 新增：`AgentRunEvents`、`RequestAgentInput`、`SubmitAgentInput`（`TASK_READ` / 运行双 scope）、`UpdateAgentTokenBudget`（仅 Human 管理）；Expert / McpConnector 选择集补充新字段。

## 6. 测试与验证

- 领域测试：
  - `tests/domain/agentActivityBudget.test.ts`：activityType 推导/归一化/message 截断；预算校验、UTC 月份窗口、80% / 100% 评估；MCP 凭据策略归一化与上下文判断；
  - `tests/domain/automationTrigger.test.ts`：`comment_mention` / `assigned_to_agent` 匹配、防循环、delegate 要求。
- 服务端测试 `tests/server/agentP1c.test.ts`：
  - 活动流事件 activityType/message 持久化、afterSeq 重放与旧事件推导；
  - requestAgentInput → waiting_input elicitation → submitAgentInput 取消旧 run、记录 waiting_resumed、注入 `[Needs Input 回复]` 并 `previousRunId` 关联；
  - Automation comment_mention / assigned_to_agent 触发、Agent 防循环、`automation.task_event_triggered` 审计；
  - Expert 预算 80% warning 通知 owner/admin、100% runtime 阻断（`runAgent` 抛出预算保护，未进入模型调用）与审计；Agent Token 预算按 `agentId` 归集与阻断；
  - MCP connector credentialPolicy 持久化/非法 env 名拒绝、expert/trigger_user 未满足与 env 缺失跳过。
- `pnpm check` 与 `pnpm build` 全通过。

## 7. 已知边界

- Needs Input 续跑通过「旧 run cancelled + 新 run（previousRunId 关联）」实现，不是在同一进程流中挂起恢复；旧 run 不再继续工具循环。
- 预算仅支持 Expert / Agent Token 两个维度；不支持项目/角色级独立预算，也不自动禁用 Token / Expert；超限仅暂停新运行并通知 owner/admin。
- 费用预算依赖可选的 usage pricing 表；未配置定价时费用为 0，仅 token 预算可可靠生效。
- `trigger_user` 策略目前仅校验“是否由 Human 触发”，不按具体用户切换不同密钥（不保存用户级 secret 映射）；后续可扩展。
- 设置页未新增预算编辑 UI（通过 GraphQL / MCP 配置）；`TaskAgentPanel` 仍以轮询为主，订阅 `agentRunEvent` 保持可用。
