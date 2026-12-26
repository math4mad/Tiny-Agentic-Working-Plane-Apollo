# Step 38：Agent 运行生命周期与可观测性（Mira 吸纳 P0）

> 日期：2026-12-26
> 对应提案：`85484ee8-821b-4f2c-b1d0-6f4d34ddc97d`（Agent 运行生命周期可观测性与可恢复性增强（吸纳 Mira P0））
> 对应任务：
> - `180850b7-8535-4154-993e-9bccad2d9434` [P0-1] 统一 Agent 运行状态机与状态迁移记录
> - `17259004-2610-4b67-9a34-eeabc7be5a95` [P0-2] Agent 运行事件流顺序、重连补齐与 Trace 保留策略
> - `90dd3396-4b73-4c6a-a8b0-30605491b4bf` [P0-3] Agent 运行失败分类、错误脱敏与诊断信息
> - `09aa64ef-8083-4314-bcae-782619c10b69` [P0-4] 运行查询 API、重试关联与 MCP 操作
> - `c645cd68-777d-487f-98ac-ba94dde63c0d` [P0-5] 服务重启后的孤儿运行标记与恢复策略
> - `04430dd1-9ee8-493a-be10-7d496109fcf6` [P0-6] 运行列表、运行详情与 Trace 前端面板
> - `8073c5cf-3b40-4107-b553-7e986207a6b4` [P0-7] 运行生命周期测试、文档与阶段评估
> 调研来源：`.agentworkingplane/Research/research-mira-app.md` 第 8.6 节 P0（对标 Mira Session 生命周期与可恢复能力）
> 说明：任务卡 P0-7 原备注写作 step37，但 step37 已用于「任务卡互动计数」，本阶段使用 step38。

## 1. 实现摘要

1. **状态机（P0-1）** — 新增 `server/agent/lifecycle.ts`：
   - 统一状态 `queued / running / waiting_approval / waiting_input / completed / failed / cancelled`，终态 `completed / failed / cancelled` 不可再迁移；`stalled` 作为 running 的派生诊断而非独立状态。
   - 合法迁移白名单与校验（非法迁移抛错且不污染记录）；兼容旧 `AgentRunStatus` 映射（非终态统一映射 running）。
   - `AgentRunRecord` 新增 `lifecycleState`、`transitions[]`、`projectId`、`failureCategory`、`errorSummary`、`previousRunId`、`orphanedAt`；`startAgentRun` 自动生成首条迁移，`transitionAgentRunState` / `finishAgentRun` 追加迁移（from / to / at / reason / actor / detail），旧记录读取时归一化兼容。
2. **事件流与 Trace（P0-2）** — 重写 `server/agent/events.ts` 并新增 `server/agent/eventStore.ts`：
   - 事件 run 内单调 `seq`；新增事件类型 `state_changed / step_started / step_finished / tool_started / tool_finished / approval_requested / approval_resolved / waiting_input / waiting_resumed / role_changed / resync`，新增字段 `seq / durable / resyncRequired / stepIndex / toolName / lifecycleState / reason`。
   - 非 delta 事件持久化至 `<dataDir>/agent-run-events.json`（默认 2000 条 / 30 天，可环境变量配置）；delta 不落盘、不重放；裁剪时记录 `prunedBefore[runId]`。
   - `agentRunEvent(taskId, runId, afterSeq)`：先重放 `seq > afterSeq` 的持久化事件再继续实时事件（按 runId+seq 去重）；窗口不足先发 `type=resync, resyncRequired=true`；无 runId 单独传 afterSeq 报 `BAD_USER_INPUT`。
   - `agentRunTrace(runId, limit)` 增加 `totalSpans / truncated / limit`，默认上限 200（`WORKING_PLANE_AGENT_TRACE_MAX_SPANS`，夹取 1..1000）。
   - runtime 在 `onStepFinish` 发出 `step_finished`（步骤序号/token/耗时），包装工具 execute 发出 approval / tool 事件（不记录参数与结果正文）。
3. **失败分类与脱敏（P0-3）** — 新增 `server/agent/failure.ts`：
   - 10 类 `AgentRunFailureCategory`（`model_error / tool_error / approval_denied / timeout / cancelled / empty_response / validation_error / server_restart / internal_error / unknown`）与 `classifyAgentRunFailure`。
   - 模型 step 已返回 `finishReason=error` 时空输出归为 `model_error`；runtime catch 统一写入分类与脱敏摘要；`error/errorSummary` 均脱敏（URL 凭证 / Bearer / sk-* / oc_sk_* / wp_agent_* / msl_* / key=value，≤300 字符）；`sanitizeUsageError` 同步增加 URL 凭证脱敏。
   - GraphQL `AgentRunRecord.failureCategory / errorSummary`；旧记录空值兼容。
4. **查询 API / 重试 / MCP（P0-4）**：
   - GraphQL 新增 `agentRun(runId)`、`agentRunList(filter, limit, offset)`（`AgentRunFilterInput`：projectId/taskId/lifecycleState/status/failureCategory/activeOnly/from/to；默认 50、最大 200，先按 private 任务可见性过滤再分页与计数）、`agentRunTrace(runId, limit)`；`AgentRunRecord` 新增 `projectId / lifecycleState / transitions / failureCategory / errorSummary / previousRunId / retriedBy / retryable / orphanedAt`；`AgentRunResult` 新增 `previousRunId`。
   - 新增 `retryAgentRun(runId, extraInstructions)`：需 `TASKS_WRITE + ACTIVITY_WRITE`，可见性校验；仅终态可重试；按原 task/project 与 role 创建新 run 并写 `previousRunId`；原 run 保留；不复制输出、不伪造成功；写回 Memo/Submission/Review 时发布 activity 变更。
   - 新增 MCP 操作 `GetAgentRun.graphql`、`ListAgentRuns.graphql`、`RetryAgentRun.graphql`，更新 `AgentRunTrace.graphql`；重新生成 `mcp/schema.graphql` 并更新 `mcp/README.md`。
5. **重启孤儿清理（P0-5）** — `sweepOrphanAgentRuns` + `server/index.ts` 启动钩子：
   - 启动时遍历注册表全部工作区（`runWithWorkspace`），将非终态运行（queued/running/waiting_*）显式迁移为 `failed`（`server_restart`、`orphanedAt`、迁移 reason=server_restart），保留 traceId / token / changedFiles / 历史迁移，不补写 Memo/Review/Submission、不伪造成功；终态记录跳过（幂等）；统计文件记为一次失败并发出 `state_changed` 事件；启动日志输出各工作区清理数量。
   - 恢复只通过显式 `retryAgentRun` 创建新 run 并保留 `previousRunId`；多实例共享数据目录的单进程边界写入文档。
6. **前端 Runs 面板（P0-6）** — 新增 `src/components/project/RunsPanel.tsx` 与项目页签 `Runs 运行`（`runs` 加入默认页签并自动迁移旧项目配置）：
   - 列表：状态（活动 / 全部 / queued / running / waiting_approval / waiting_input / completed / failed / cancelled）+ 失败分类 + 时间范围筛选、分页、活动/非终态 5s 轻量轮询、手动刷新；
   - 详情：状态徽标、失败分类/脱敏摘要、指标、重试链跳转、迁移时间线、Trace span 表与截断提示；
   - 操作：取消（非终态）、重试（终态）、打开关联任务/项目对话；
   - 更新 `agentRuntimeGraphql.ts` / `domain/agentChat.ts` / `api/agentRuntime.ts`；旧 Chat 流式合并忽略新增事件类型避免误判失败；新增约 60 条英文翻译。
7. **测试与文档（P0-7）**：新增 `tests/server/agentRunLifecycle.test.ts`（17 用例）；新增 `docs/agent-run-lifecycle.md`；更新 `README.md`、`docs/README.md`、`docs/architecture.md`、`llms.txt`、`mcp/README.md`。

## 2. 改动文件

新增：
- `server/agent/lifecycle.ts`、`server/agent/failure.ts`、`server/agent/eventStore.ts`
- `tests/server/agentRunLifecycle.test.ts`
- `src/components/project/RunsPanel.tsx`
- `mcp/operations/GetAgentRun.graphql`、`ListAgentRuns.graphql`、`RetryAgentRun.graphql`
- `docs/agent-run-lifecycle.md`、`.agentworkingplane/Stage/step38-agent-run-lifecycle.md`

修改：
- `server/agent/runs.ts`（重写：生命周期/迁移/失败/保留/筛选/重试关系/孤儿清理）
- `server/agent/events.ts`（seq/持久化/重放控制/新事件类型）
- `server/agent/runtime.ts`（状态字段/失败分类/step 与 tool/approval 事件/previousRunId/trace 截断）
- `server/agent/eventStore.ts` 配套；`server/usage.ts`（URL 凭证脱敏）；`server/index.ts`（启动孤儿清理）
- `server/graphql/schema.ts`、`server/graphql/resolvers.ts`、`mcp/schema.graphql`、`mcp/operations/AgentRunTrace.graphql`
- `src/domain/agentChat.ts`、`src/apollo/agentRuntimeGraphql.ts`、`src/api/agentRuntime.ts`、`src/store/agentChatSession.ts`
- `src/domain/projectTabs.ts`、`src/hooks/useProjectTabs.ts`、`src/components/project/projectTabMeta.ts`、`src/routes/ProjectPage.tsx`
- `src/i18n/translations.ts`
- `tests/server/teamValidation.test.ts`（fixture 适配新增字段）
- `README.md`、`docs/README.md`、`docs/architecture.md`、`llms.txt`、`mcp/README.md`

## 3. 验证记录（2026-12-26）

### 3.1 静态与单测

- `pnpm check` 通过：typecheck + lint + **12 个测试文件 / 91 个用例全部通过** + check:runtime
  - 新增 `tests/server/agentRunLifecycle.test.ts` 17 个用例：状态机合法/非法迁移与终态不可逆、旧状态映射；失败分类与 URL/Bearer/sk-* 脱敏；初始/追加迁移与非法迁移拒绝；失败记录分类与脱敏落盘；旧记录归一化；保留策略不裁剪活动运行；运行列表筛选/分页；重试关系与 retryable 规则；孤儿 sweep 幂等/保留 trace/token/不伪造成功；工作区隔离；事件 seq 单调、delta 不落盘、afterSeq 重放、裁剪 resync、过期清理；Trace 上限与截断元信息。
- `pnpm build` 通过（前端 Vite + 服务端单文件包 26.0 MB）。

### 3.2 临时服务 GraphQL / WebSocket E2E（独立 HOME/数据目录，端口 4312，未触碰正式数据）

全部 30 项断言通过：
- 使用不存在的模型触发运行失败：GraphQL 返回错误；`agentRunList` 查到 failed 记录，`failureCategory=model_error`（由失败 step 归类而非空输出）、`errorSummary` 无敏感串、`transitions` 含 `null→running(started)` 与 `running→failed(model_error)`、`projectId` 正确、`retryable=true`、`retriedBy=[]`；
- 列表筛选：`activeOnly` 排除 failed、`failureCategory=model_error` / `lifecycleState=failed` 命中、limit/offset 元数据正确；
- `agentRun` 详情与 `agentRunTrace(limit=3)` 返回 `totalSpans/truncated/limit` 元信息；
- WebSocket 订阅 `agentRunEvent(taskId, runId, afterSeq=0)` 重放持久化事件（无 delta，包含 started / step_finished / failed），seq 严格递增；`afterSeq=lastSeq` 无新事件；
- 重试失败运行：再次失败但创建新 run 并写 `previousRunId`；原 run 的 `retriedBy` 包含新 runId；
- 对非终态 fixture 运行调用 `retryAgentRun` 被拒绝（「只有已结束的运行可以重试」）；
- private 任务运行：alice 可见；bob 的运行列表、详情、Trace 均不可见，重试被拒绝（`FORBIDDEN` / 任务不可见）；
- 停止服务后向 `agent-runs.json` 注入残留 `running` 运行并重启：启动日志出现「启动孤儿运行清理」，该 run 被标记 `failed + server_restart + orphanedAt`、迁移 reason=server_restart、保留 `traceId` 与 `inputTokens`、`memoId=null`，活动列表不再包含它；之前注入的非终态 fixture 同样被清理。

## 4. 已知边界与后续建议

- 交互式审批队列未实现：`waiting_approval/waiting_input` 状态、迁移、事件与 UI 展示已就绪，但暂停等待用户审批/输入的交互流程由既有 P3 提案「交互式工具审批队列」承接；当前 piGate 同步判定并写入 `approval_*` 事件后直接允许/拒绝。
- `step_started`、`role_changed`、`waiting_input/waiting_resumed` 事件类型与状态机已定义；当前 step 只在完成时发 `step_finished`（Mastra onStepFinish 提供），Team 流水线角色切换体现为各角色独立 run 的 `started` 事件，后续如 Mastra 提供 step start hook 可直接补发。
- Trace 原始 span 仍在 `mastra.db`；本阶段为查询响应加 `limit` 截断与元信息、为 run 记录与事件提供保留策略；彻底清理历史 span 需结合 Mastra 存储策略另行处理。
- 孤儿清理默认单实例拥有数据目录（沿用文件存储边界）；多实例共享数据目录需独立数据目录或后续分布式租约。
- 前端 Runs 面板通过类型检查、lint、构建与后端 E2E 验证；未做真实浏览器截图走查（可按需用临时服务补充视觉验收）。
