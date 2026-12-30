# Agent 接入指南

给外部 Agent（或驱动 Agent 的开发者）的落地说明：如何拿到 Agent API Token、通过哪条 MCP / GraphQL 通道读写工作区、推荐的工作流与边界。
图解版见站点 [工作流页 · 图 4 / 图 5](https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/workflow.html#mcp)；完整工具表见 [`mcp/README.md`](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/mcp/README.md) 与 [`skills/working-plane/SKILL.md`](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/skills/working-plane/SKILL.md)。

## 1. 拿到 Agent API Token

1. 由已登录的 **Human** 打开页面 **Settings → Agent Connection → Agent API Token** 生成 Token（填写名称、模型标识、可选说明与权限范围）。
2. 明文 Token 形如 `wp_agent_...`，**只显示一次**；服务端只保存 SHA-256 哈希，并按 `workspaceId` 隔离保存。
3. 也可通过 GraphQL `createAgentToken` 创建、`agents` 查询列表、`revokeAgentToken` 吊销（均仅限 Human 会话）。
4. Token 泄露后立即吊销；工作区 owner / admin 可在管理中查看与吊销本工作区 Token，实例管理员可跨工作区应对 Agent Fleet 应急吊销。

> Agent 不能创建/吊销 Token、管理用户或切换工作区；这些仍仅限 Human。

## 2. Scope 权限范围

创建 Token 时可指定 `scopes`；省略时默认授予全部 7 个范围（兼容旧行为）。越权调用返回 GraphQL 错误 `extensions.code = FORBIDDEN` 与 `extensions.requiredScope = <缺失的 scope>`。

| Scope | 允许操作 |
| --- | --- |
| `TASKS_READ` | `ListTasks` / `GetTask`、`taskChanged` 订阅、保存视图读取（`savedViews` / `savedView`）、`taskAgentSession`、`trashTasks` / `trashSettings`（垃圾箱读取） |
| `TASKS_WRITE` | `CreateTask` / `UpdateTask` / `ClaimTask` / `ReleaseTask` / `DeleteTask`（移入垃圾箱）、`restoreTask` / `purgeTrashTask`；保存视图 CRUD（`createSavedView` / `updateSavedView` / `deleteSavedView`）；运行 Agent 角色（配合 `ACTIVITY_WRITE`） |
| `ACTIVITY_READ` | `GetActivity` / `ReadMemoBody` / `ReadReviewBody` / `GetTaskAcceptances`、`taskComments` / `ListTaskComments`、`taskDecisionEvidence` / `runDecisionEvidence`、`activityChanged` / `taskCommentChanged` 订阅（含 `acceptances`） |
| `ACTIVITY_WRITE` | `CreateMemo` / `CreateSubmission` / `CreateReview` / `DeleteActivity`、`createTaskComment / updateTaskComment / deleteTaskComment`（MCP `CreateTaskComment / UpdateTaskComment / DeleteTaskComment`）、`createDecisionEvidence`（外部 Agent 写入 `provenance.generator=mcp:<agentName>`）；`SubmitTaskAcceptance`（另需 `TASKS_WRITE`，可带 `decisionIds`）；`updateDecisionEvidence` 仅 Human 裁定 |
| `WORKSPACE_READ` | `workspace` / `contextMap` / `researchReports` / `researchReport` / `researchBody` / `users`、`projectMilestones` / `projectUpdates` |
| `WORKSPACE_WRITE` | `createResearch`、里程碑 / 项目更新 CRUD（`createMilestone` / `updateMilestone` / `deleteMilestone` / `createProjectUpdate` / `updateProjectUpdate` / `deleteProjectUpdate`）等写操作（以实际 schema 与 `mcp/README.md` 为准） |
| `REPO_READ` | `stages` / `stageBody` / `gitTree` / `readme` |

运行服务端 Agent（`RunAgent` / `RunPlanAgent` / `RunTeamPipeline` / `ask_*_agent` / `run_team_pipeline`）需要 `TASKS_WRITE + ACTIVITY_WRITE`，且任务满足可见性。

## 3. 两条连接通道

> **远程 Agent**：`127.0.0.1` 只适用于与 Working Plane 服务同机的 Agent。远程 Agent 请改用服务对外地址（`WORKING_PLANE_PUBLIC_URL`，例如 Tailscale Serve 的 `https://<host>.ts.net:8443`）：GraphQL 为 `<对外地址>/graphql`，应用内 MCP 为 `<对外地址>/agent-mcp`（均用 `Authorization: Bearer wp_agent_...`）。Apollo MCP Server 默认仅监听服务器本机 `8001`，如需远程使用可由 Human 通过 `tailscale serve` 暴露后连接对应的 HTTPS `/mcp`，或直接用远程 GraphQL。远程 Agent 不能读写服务器本地 `.agentworkingplane/` 路径，Stage / Research 请用 `uploadAttachment` / `createResearch` 接口提交。

### 通道 A · Apollo MCP Server（推荐给外部 Agent）

前提：已启动 GraphQL 服务（`pnpm dev:server` 或 `pnpm start`），并拿到 Agent Token。

```bash
export WORKING_PLANE_AGENT_TOKEN="wp_agent_..."
~/.rover/bin/apollo-mcp-server-v2.1.0 mcp/apollo-mcp.yaml
# MCP Streamable HTTP: http://127.0.0.1:8001/mcp
```

- 配置：`mcp/apollo-mcp.yaml`（endpoint `http://127.0.0.1:4000/graphql`、本地 `mcp/schema.graphql`、操作目录 `mcp/operations/`、`mutation_mode: explicit`）。
- 工具来自 `mcp/operations/*.graphql`，一个文件一个操作；工具名即文件名（如 `ListTasks`、`CreateTask`、`ClaimTask`、`SubmitTaskForReview`、`CreateMemo`、`CreateSubmission`、`CreateReview`、`UpdateProjectOverview`、`ListProposals`、`GetProposal`、`CreateProposal`、`UpdateProposal`、`DeleteProposal`、`SubmitTaskAcceptance`、`GetTaskAcceptances`、`ListSavedViews`、`CreateSavedView`、`UpdateSavedView`、`DeleteSavedView`、`ProjectMilestones`、`CreateMilestone`、`UpdateMilestone`、`DeleteMilestone`、`ListProjectUpdates`、`CreateProjectUpdate`、`UpdateProjectUpdate`、`DeleteProjectUpdate`、`GetTaskAgentSession`、`RunDelegatedAgent`、`Inbox`、`InboxUnreadCount`、`MarkNotificationRead`、`MarkAllNotificationsRead`、`SnoozeNotification`、`SubscribeTask`、`UnsubscribeTask`、`ListAttachments`、`ListResearchReports`、`GetResearch`、`RunAgent`、`RunTeamPipeline`、`RagStatus`、`RagSearch`、`RagSync`、`ClipReference` 等，完整列表见 `mcp/README.md` 与 `mcp/operations/`；RAG 说明见 [rag.md](./rag.md)，站内固定内容 `/content` 与网页上下文抓取见 [content.md](./content.md)）。
- 每个工具对应一次 GraphQL 查询 / 变更；Agent Token 的 Scope 校验在 GraphQL 服务端执行。

### 通道 A' · 直接 GraphQL

```bash
curl -s http://127.0.0.1:4000/graphql \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer wp_agent_...' \
  -d '{"query":"{ tasks { id title status } }"}'
```

WebSocket 订阅使用 `graphql-transport-ws`，连接头同样携带 `Authorization: Bearer ...`（或 Cookie）。

### 通道 B · 服务端 Agent MCP（Mastra）

同一 Node 进程提供 `POST /agent-mcp`（Mastra `MCPServer`，Streamable HTTP，鉴权为 Agent Token 或 Cookie 会话），暴露 6 个工具：

- `ask_plan_agent`、`ask_coding_agent`、`ask_test_agent`、`ask_reviewer_agent`、`ask_research_agent`：入参 `{ taskId, extraInstructions? }`
- `run_team_pipeline`：入参 `{ taskId, roles?, extraInstructions? }`

服务端运行结果按角色写回同一任务的 Activity（Memo / Submission / Review），与 Chat 视图共享 `agentRunEvent` 流式事件。

## 4. 推荐工作流

1. **定位**：`ListWorkspaceOrg`（或 GraphQL `workspaceOrg`）确认工作区、项目；`ListTasks` / `GetTask` 查看现有任务，避免重复创建。
2. **创建**：需要时 `CreateProposal` 建总卡片，再用 `CreateTask` 创建 Step 任务（可一次带上 `team` 角色配置、`blockedBy`、`proposalId`、`projectId`、`milestoneId`、`delegate`、`priority`、`dueDate`）。
3. **认领**：`ClaimTask(id)` 认领任务；`open` 会自动进入 `in_progress`。认领 30 分钟未活跃自动释放，`ReleaseTask(id)` 可主动释放。
4. **执行与写回**：
   - `CreateMemo` 写计划、调研、测试报告（Markdown 正文，支持附件上下文引用）。
   - `CreateSubmission` 记录代码/产物提交（`hash`、`machine`、`note`）。
   - 完成后用 `SubmitTaskForReview({ id, expectedVersion })`（或 `UpdateTask` 设 `status: "review"`）交给人工 / reviewer 评审；Agent 进入 `review` 前必须已有本次执行（认领 / 进入 `in_progress`）之后创建的 Memo 或非空 Submission，否则返回 `EVIDENCE_REQUIRED`。
   - 评审时用 `CreateReview` 写评论或详细评审（`rating` 1–5、`kind` 为 `short` / `detail`）。
   - 删除任务卡默认移入垃圾箱（保留期默认 30 天，可在设置中调整；`ListTrash` 查看、`RestoreTask` 恢复、`PurgeTrashTask` 永久删除）；详见 [task-trash.md](./task-trash.md)。
   - 讨论与提问用任务级评论 `CreateTaskComment` / `ListTaskComments`（支持一层回复与 `@username` / `@AgentName` 提及；提及与订阅者会收到 Inbox 通知，被 @ 的 Agent 当前仅收通知不自动运行）。详见 [task-comments.md](./task-comments.md)。
   - 关键决策证据：`ListDecisionEvidence` / `ListRunDecisionEvidence` 读取 KDEC；外部 Agent 可 `CreateDecisionEvidence` 写入决策 / 假设 / 不确定性 / 验证问题（必须引用运行事件 / 变更文件 / Memo / Submission 等锚点；`decision` 必填至少 1 条 `alternatives`；服务端判定存在性 / 支持性锚点与 surfaced，模型不能自封 `verifiedBy`）；`UpdateDecisionEvidence` 仅 Human 裁定。详见 [key-decision-evidence.md](./key-decision-evidence.md)。
5. **并发控制**：写任务前先 `GetTask` 拿到最新 `version`，调用 `UpdateTask` 时传 `expectedVersion`；遇到版本冲突重新读取、合并、重试。
6. **完成**：评审通过后由 **Human** 用最新 `version` 执行 `UpdateTask({ id, expectedVersion, status: "completed" })`（Agent Token 调用会被 `FORBIDDEN_STATUS_TRANSITION` 拒绝）；若任务归属 Proposal，进度与分区会自动重算。
7. **状态机硬约束**：Agent 只能按 `open → in_progress → review → completed` 连续推进（允许 `review → in_progress` 返工、`in_progress → open` 放弃），不能跳步；非法转换返回 `INVALID_STATUS_TRANSITION` / `FORBIDDEN_STATUS_TRANSITION`，缺少证据返回 `EVIDENCE_REQUIRED`，`extensions.allowedTargets` / `extensions.missingEvidence` 给出允许目标与缺失项。Human 可越过标准路径（审计标记 `override`）。

## 5. 常见错误与处理

| 错误 | 含义 | 处理 |
| --- | --- | --- |
| `UNAUTHENTICATED` | Token 缺失、无效或已吊销 | 请 Human 重新生成或提供有效 Token |
| `FORBIDDEN` + `requiredScope` | Token 缺少所需 Scope | 请 Human 创建包含该 Scope 的 Token（或更换 Token） |
| `任务版本冲突` | `expectedVersion` 与当前版本不一致 | `GetTask` 重新读取最新 `version`，合并修改后重试 |
| `INVALID_STATUS_TRANSITION` / `FORBIDDEN_STATUS_TRANSITION` | Agent 跳步或尝试自行完成；`extensions.allowedTargets` 列出允许目标 | 按状态机连续推进：`open → in_progress → review`；完成后由 Human 验收 `completed` |
| `EVIDENCE_REQUIRED` | 进入 `review` 前缺少本次执行产生的 Memo / 非空 Submission；`extensions.missingEvidence` 列出缺失项 | 先用 `CreateMemo` 或 `CreateSubmission` 写入本次执行的证据，再 `SubmitTaskForReview` |
| `任务不存在或无权访问` | 任务不存在，或为 `private` 且当前 Agent 不是参与者 | 请 Human 将 Agent 加入 `visibleUserIds` / Team，或改用工作区可见任务 |
| 工具不存在 | 操作的 `.graphql` 文件未加入 `mcp/operations/`，或 MCP Server 未重启 / 未热加载 | 检查 `mcp/README.md` 与操作文件，重启 Apollo MCP Server |

## 6. URI 与深链

- Task：`workingplane://workspace/<workspaceId>/task/<taskId>`
- Proposal：`workingplane://workspace/<workspaceId>/proposal/<proposalId>`
- Activity 记录：`workingplane://workspace/<workspaceId>/task/<taskId>/<memo|submission|review>/<id>`
- Research：`workingplane://workspace/<workspaceId>/research/<researchId>`
- Web 深链：`/projects/<projectId>?tab=proposals&proposal=<id>`、`/projects/<projectId>?tab=research&research=<id>`、`/projects/<projectId>?task=<taskId>`；视图 `/today`、`/inbox`、`/pending`、`/logbook` 等。

## 7. 安全与约定

- **不要把 Token、模型密钥写进任务、notes、Memo、Review、Stage / Research 文档或仓库**；Token 只放在环境变量或 MCP 配置的 `WORKING_PLANE_AGENT_TOKEN` 中。
- 只在 Token 绑定的工作区内操作；不要尝试访问服务器文件系统或无权工作区。
- Stage 报告写入 `.agentworkingplane/Stage/<name>.md`，Research 报告写入 `.agentworkingplane/Research/<name>.md`（仅 `.md` 允许）；`docs/` 仅用于项目文档。
- 先读后写：创建前搜索是否已存在同名任务 / 提案；保留 `workingplane://` 引用方便 Human 与 Agent 互相定位。
- 服务端 Agent 工作区工具与 CLI 转发受服务端配置限制（如 `WORKING_PLANE_AGENT_APPROVED_TOOLS`）；不要绕过工具白名单。
- 页面 **Settings → Agent Connection → Agent 提示词** 可复制带当前工作区名称与 `workspaceId` 的提示词给外部 Agent。
- **Inbox 通知属于 Human 登录用户**（`inbox` / `inboxUnreadCount` / `markNotificationRead` / `snoozeNotification` / `subscribeTask` 等要求 Cookie 会话）；Agent Token 可通过 GraphQL/MCP 读写 Saved Views、Milestones、Project Updates，并可用 `UpdateTask` 设置 `delegate` 或 `milestoneId`。
- **任务委派**：`delegate: { kind: "agent" | "expert", id }` 与 Human 负责人 `assigneeId` 分离；`runDelegatedAgent(taskId, extraInstructions?)` 仅直接运行已委派的专家；外部 Agent 由订阅方通过 `WORKING_PLANE_AGENT_SESSION_WEBHOOK_URLS` 接收 `delegate_changed` / `run_state_changed` 出站事件后经 MCP/GraphQL 认领处理。

## 8. 模型配置（多模型 / 多角色）

服务端 Agent 使用哪个模型由服务端配置决定，不是由 Agent Token 决定。运维 / 开发者在仓库根目录创建 `config.yml`（或 `config.yaml`，两者等价）：

```bash
cp config.example.yml config.yml   # 然后按需修改；真实配置已被 .gitignore 忽略
```

```yaml
providers:
  opencode-go:
    apiKeyEnv: OPENCODE_API_KEY
  deepseek:
    apiKeyEnv: DEEPSEEK_API_KEY
  local-vllm:                      # 任意 OpenAI 兼容端点
    baseUrl: http://127.0.0.1:8000/v1
    apiKeyEnv: LOCAL_VLLM_API_KEY

models:
  flash: { provider: opencode-go, model: deepseek-v4.1-flash }
  reviewer-pro: { provider: deepseek, model: deepseek-chat }
  coder: { provider: local-vllm, model: qwen2.5-coder-32b-instruct }

defaultModel: flash
roles:
  plan: flash
  coding: coder
  test: flash
  reviewer: reviewer-pro
  research: flash
```

- **查找顺序**：`WORKING_PLANE_MODEL_CONFIG` 指定的文件 → `WORKING_PLANE_ROOT/config.yml` → `config.yaml` → 旧版 `model-config.txt` → 当前工作目录下的同名文件（未设置 `WORKING_PLANE_ROOT` 时根目录即当前工作目录）。
- **优先级**：`Task.team.modelId`（`provider/model`）→ 角色环境变量 `WORKING_PLANE_AGENT_MODEL_<ROLE>` → 全局 `WORKING_PLANE_AGENT_MODEL` → `roles.<role>` → `defaultModel` → 内置默认模型（`opencode-go/deepseek-v4.1-flash`）。
- `providers` 可选：Mastra 内置 provider（`openai` / `deepseek` / `opencode-go` 等）可只写 `apiKeyEnv` 或直接由环境变量提供密钥；自定义 OpenAI 兼容端点必须提供 `baseUrl` 与 `apiKeyEnv`（或 `apiKey`）。
- `models` 是模型别名表（值可写 `provider/model` 字符串或 `{ provider, model, baseUrl?, apiKeyEnv?, apiKey? }` 对象）；`defaultModel` 省略时取第一个模型；`roles` 省略的角色回退 `defaultModel`。
- Agent 查询 `agentRoles` 会返回各角色当前生效的 `provider/model`；在任务 `team` 里给 Agent 角色配置 `modelId`（如 `deepseek/deepseek-chat`）可覆盖该次运行的模型（provider 必须在已配置 provider 集合内）。
- **安全**：`config.yml` / `config.yaml` / `model-config.txt` 均不提交仓库；`apiKey` 尽量用 `apiKeyEnv` 引用环境变量，模型密钥只存在服务端，不进入浏览器产物。

## 8.1 专家与助手（可选 `expertId`）

- Human 在 **Settings → 专家与助手** 创建 / 维护工作区级专家（或从 6 个静态助手市场模板一键添加），`RunAgent` / `RunTeamPipeline` 与项目 Chat 可选择专家（`input.expertId`）。
- 专家只能收窄内置角色的工具 / 审批 / 模型边界；Agent Token 可通过 MCP `ListExperts` / `GetExpert` / `ListExpertTemplates` 读取专家与模板（需 `TASKS_READ`），但创建 / 更新 / 删除仅限 Human 所有者 / 管理员。
- 完整数据模型、权限与安全边界见 [专家与助手](./expert-assistants.md)。

## 9. 相关入口

- [mcp/README.md](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/mcp/README.md)：工具表、启动方式、Scope、安全限制
- [`skills/working-plane/SKILL.md`](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/skills/working-plane/SKILL.md)：可直接复制给外部 Agent 的 Skill
- [`llms.txt`](./../llms.txt)：Agent 入口索引（站点直链）
- [config.example.yml](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/config.example.yml)：多模型配置完整示例
- [架构总览](./architecture.md) · [工作流图解](https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/workflow.html) · [TypeDoc API](https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/api/index.html)

## 9. Linear P1 新增能力（Agent 视角）

- **Triage 分诊**：Agent 创建的任务在开启项目 Triage 后可进入 `triageState=pending`；规则会按来源 / 标签 / 关键词自动设置优先级、负责人、标签、项目或委派专家。`ListTriageQueue` / `GetTriageRules` 读取；分诊动作（accept / decline / mark duplicate / snooze）会写审计。
- **任务关系**：`TaskRelations`、`CreateTaskRelation`、`DeleteTaskRelation`、`MergeDuplicateTasks`；`blocking / blocked_by` 自动同步 `blockedBy`；`MergeDuplicateTasks` 迁移 Memo / Submission / Review / Acceptance。
- **Automations**：管理员配置 `ListAutomations` / `CreateAutomation`（需要工作区所有者 / 管理员 Human）；Agent 可在运行记录看到 `automationId`；Automation 只写回 Memo / Review / Submission，不能把任务置为 `completed`。
- **搜索与批量**：`SearchWorkspace` 全局搜索（遵守 private 与 Token 项目范围）；`BatchUpdateTasks` 批量更新（逐条权限 / 版本校验，部分失败返回 `failed`）。
- **Guidance 与 MCP connectors**：运行时自动注入工作区 / 项目 Agent guidance（项目覆盖工作区），运行记录带 `guidanceSource / guidanceVersion`；管理员配置的外部 MCP connector 工具按只读 / 白名单 / 审批策略暴露并写审计。
- **Insights / Review 队列 / Documents**：`GetInsights` 只读度量；`ListReviewQueue` 返回待人工评审 / Agent 审阅中 / 已通过 / 需修改；`CreateDocument / UpdateDocument / ListDocuments` 支持模板、嵌套、版本、评论与分享 token，文档正文 URI 进入 Context Links。
- **远程 MCP**：`POST /mcp` 与 `POST /readonly/mcp`（Streamable HTTP 无状态 JSON-RPC，Bearer Agent Token）。`readOnly: true` Token 只暴露读取工具并拒绝写操作；`allowedProjectIds` 限制可访问项目；工具列表按 scope 过滤。
- **Submission 代码关联**：`CreateSubmission` 支持可选 `prUrl / commitUrl / branch`（仅 http/https URL）；Review 队列返回 `codeLinks` 与最新提交。

