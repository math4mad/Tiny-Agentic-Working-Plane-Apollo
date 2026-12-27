# Agent 运行生命周期与可观测性（Agent Run Lifecycle）

> 状态：已实现（Proposal `85484ee8-821b-4f2c-b1d0-6f4d34ddc97d` 的 P0-1 ~ P0-7）
> 相关代码：`server/agent/lifecycle.ts`、`server/agent/failure.ts`、`server/agent/runs.ts`、`server/agent/eventStore.ts`、`server/agent/events.ts`、`server/agent/runtime.ts`、`server/index.ts`、`server/graphql/schema.ts`、`server/graphql/resolvers.ts`、`src/components/project/RunsPanel.tsx`

## 1. 统一运行生命周期状态机

### 1.1 状态

| 状态 | 含义 | 兼容旧 `AgentRunStatus` |
| --- | --- | --- |
| `queued` | 已创建、尚未开始执行 | `running` |
| `running` | 正在执行（含模型调用 / 工具 / 上下文装配） | `running` |
| `waiting_approval` | 等待工具/操作审批 | `running` |
| `waiting_input` | 等待人工输入或补充 | `running` |
| `completed` | 成功结束（终态） | `completed` |
| `failed` | 失败结束（终态） | `failed` |
| `cancelled` | 被取消（终态） | `cancelled` |

- **终态**：`completed / failed / cancelled`，进入后不可再迁移（非法迁移抛错且不污染记录）。
- **stalled**：不设独立状态，作为 `running` 的派生诊断（由最近活动时间 / 等待状态推导，避免两套真相）。
- 旧 `status` 字段保留用于 GraphQL/MCP 兼容；非终态（queued / waiting_*）统一映射为 `running`，精确状态通过 `lifecycleState` 暴露。

### 1.2 合法迁移表

| from \ to | queued | running | waiting_approval | waiting_input | completed | failed | cancelled |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **queued** | — | ✅ | ❌ | ❌ | ❌ | ✅ | ✅ |
| **running** | ❌ | — | ✅ | ✅ | ✅ | ✅ | ✅ |
| **waiting_approval** | ❌ | ✅ | — | ❌ | ❌ | ✅ | ✅ |
| **waiting_input** | ❌ | ✅ | ❌ | — | ❌ | ✅ | ✅ |
| **completed** | ❌ | ❌ | ❌ | ❌ | — | ❌ | ❌ |
| **failed** | ❌ | ❌ | ❌ | ❌ | ❌ | — | ❌ |
| **cancelled** | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | — |

> 当前交互式审批队列尚未实现（由 P3 提案承接），因此 `waiting_approval / waiting_input` 先提供状态机、迁移 API、事件类型与 UI 展示能力；现有同步审批策略（piGate）直接产生批准/拒绝，不进入等待态。`stalled` 诊断与真人打开面板可复用同一状态机扩展。

### 1.3 迁移记录

每条记录包含 `transitions: AgentRunTransition[]`（按时间追加）：

```json
{
  "from": "running",
  "to": "failed",
  "at": "2026-12-26T12:00:01.000Z",
  "reason": "model_error",
  "actor": "system",
  "detail": null
}
```

- `from` 初始为 `null`；首条迁移由 `startAgentRun` 自动生成（`created` 或 `started`）。
- `reason` 为机器可读原因码：`started`、`completed`、`failed`、`cancelled`、`model_error`、`tool_error`、`approval_denied`、`timeout`、`empty_response`、`validation_error`、`server_restart`、`internal_error` 等。
- `actor`：`system` / `agent` / `user`。
- 旧 `agent-runs.json` 记录（无 `lifecycleState / transitions / failureCategory` 等字段）读取时自动归一化：`lifecycleState` 由旧 `status` 映射，缺失迁移补一条 `legacy_record`，不修改历史文件本身。

## 2. 运行记录（`agent-runs.json`）

存储：`<workspace dataDir>/agent-runs.json`（每工作区独立；写入经 `storage.enqueue` 串行并原子写）。

在原字段基础上新增：

| 字段 | 说明 |
| --- | --- |
| `projectId` | 归属项目 id（任务运行取 `task.projectId`；项目对话取 `project.id`；旧记录为 null） |
| `lifecycleState` | 统一生命周期状态（见上） |
| `transitions` | 状态迁移历史 |
| `failureCategory` | 失败分类（成功/进行中为 null） |
| `errorSummary` | 脱敏后的短错误摘要（≤300 字符） |
| `error` | 兼容旧字段，同样经过脱敏 |
| `previousRunId` | 若本次运行由重试创建，指向原 `runId` |
| `orphanedAt` | 服务重启时被标记为孤儿运行的时间 |

- **重试关系**：`previousRunId` 写入新运行；查询 `retriedBy` 由服务端扫描 `previousRunId === runId` 的终态/任意运行升序返回。
- **保留策略**（环境变量）：
  - `WORKING_PLANE_AGENT_RUN_MAX_RECORDS`：默认 `200`；超上限只裁剪最旧**终态**记录，**绝不裁剪进行中的运行**。
  - `WORKING_PLANE_AGENT_RUN_RETENTION_DAYS`：默认 `90`；仅清理早于该天数的终态记录。
- 统计文件 `agent-stats.json` 仍然只在首次进入终态时累加一次（包含孤儿清理标记的失败）。

## 3. 事件流、重连补齐与保留

### 3.1 事件类型与序号

`AgentRunEvent` 在原有 `started / delta / completed / failed / cancelled` 之上新增：

`state_changed`、`step_started`、`step_finished`、`tool_started`、`tool_finished`、`approval_requested`、`approval_resolved`、`waiting_input`、`waiting_resumed`、`role_changed`、`resync`。

新增字段：

| 字段 | 说明 |
| --- | --- |
| `seq` | 同一个 run 内单调递增事件序号（从 1 开始；跨重启由持久化事件续接） |
| `durable` | 是否已持久化（非 delta 事件为 true） |
| `resyncRequired` | 重连窗口不足时为 true（此时 `type = resync`，客户端应拉取快照） |
| `stepIndex` / `toolName` / `lifecycleState` / `reason` | 对应事件的附加元信息 |

运行时自动发出的事件：
- `started`（运行开始）、`delta`（文本增量，合批 ~100 字符）、`completed / failed / cancelled`（兼容旧 Chat 流式消息）；
- `state_changed`（每次合法的生命周期迁移，带 `lifecycleState` 与 `reason`）；
- `step_finished`（每个模型 step 完成，带 `stepIndex`、`durationMs`、token、`reason=success|failed`）；
- `tool_started / tool_finished`（工具 execute 包装，带 `toolName`、`durationMs`、脱敏 `error`；不记录参数/结果正文）；
- `approval_requested / approval_resolved`（当前策略同步判定：`policy_check` → `approved / denied`；未来交互式审批队列可复用）。
- `role_changed` / `waiting_*` / `step_started` 类型已定义供扩展；Team 流水线每个角色是独立 run（各自的 `started` 事件即可观测角色切换）。

### 3.2 持久化与重放

- 持久化文件：`<workspace dataDir>/agent-run-events.json`：
  `{ "version": 1, "events": [DurableAgentRunEvent...], "prunedBefore": { "<runId>": seq } }`
- **只持久化非 delta 事件**（状态/步骤/工具/审批/错误等）；`delta` 文本仍实时推送但不落盘、不重放，避免膨胀与重连风暴。
- 追加时裁剪：按 `WORKING_PLANE_AGENT_RUN_EVENT_MAX_RECORDS`（默认 `2000`）与 `WORKING_PLANE_AGENT_RUN_EVENT_RETENTION_DAYS`（默认 `30`）；被裁剪事件的最大 seq 记入 `prunedBefore[runId]`。
- **重连订阅语义**：

  ```graphql
  subscription {
    agentRunEvent(taskId: "task-id", runId: "run-id", afterSeq: 12) {
      runId type seq durable resyncRequired stepIndex toolName lifecycleState reason createdAt
    }
  }
  ```

  - 不传 `runId/afterSeq`：保持旧行为，只接收后续实时事件（Chat 页使用）。
  - 传 `runId + afterSeq`：先重放该 run 序号 `> afterSeq` 的持久化事件（不包含 delta），再继续实时事件；实时与重放按 `runId + seq` 去重。
  - 若 `afterSeq < prunedBefore[runId]`：先发一条 `type=resync, resyncRequired=true` 控制事件（`reason=event_history_window_exceeded`），客户端应获取运行快照/列表而不是假定补齐；不静默漏事件。
  - 仅 `afterSeq` 而无 `runId` 返回 `BAD_USER_INPUT`。
  - 订阅仍需 `TASKS_READ` 且目标任务/项目对当前主体可见；`private` 任务事件不会推送。

### 3.3 Trace 查询截断与保留

- `agentRunTrace(runId: ID!, limit: Int)`：返回 `spans`、`totalSpans`、`truncated`、`limit`。
  - `limit` 默认由 `WORKING_PLANE_AGENT_TRACE_MAX_SPANS` 决定（默认 `200`，硬夹取 `1..1000`）；超过上限截断并标记 `truncated=true`，避免超大 trace 响应。
- 实际 span 保存在 `<dataDir>/mastra.db`（Mastra Observability）；运行记录与事件按各自保留策略清理，清理后 `agentRunTrace` 对已删除 run 返回 `null`，对保留的 run 最多返回上述上限 span。

## 4. 失败分类与错误脱敏

### 4.1 失败分类（`AgentFailureCategory`）

`model_error`、`tool_error`、`approval_denied`、`timeout`、`cancelled`、`empty_response`、`validation_error`、`server_restart`、`internal_error`、`unknown`。

分类逻辑（`classifyAgentRunFailure`）：
- 取消（`AbortSignal` / abort/cancel/取消）→ `cancelled`；
- 审批拒绝（含「需要人工审批 / piGate / approval / denied」）→ `approval_denied`；
- 超时 / `ETIMEDOUT` → `timeout`；
- 「未返回任何内容」等 → `empty_response`；若同一次 run 中模型 step 已返回 `finishReason=error`，归类为 `model_error`；
- 上游 LLM / HTTP 4xx·5xx / rate limit / provider / API key / 模型错误 → `model_error`；
- 工具 / `run_command` / `write_file` / `dispatch_cli` 执行失败 → `tool_error`；
- 缺少任务/项目/未知角色/非法参数 → `validation_error`；
- 重启孤儿（由清理流程直接设置）→ `server_restart`；
- 其它异常 → `internal_error`；空消息 → `unknown`。

### 4.2 错误脱敏

- `sanitizeAgentError` 复用并扩展 `sanitizeUsageError`：
  - URL 内嵌凭证：`scheme://user:pass@host` → `scheme://[redacted]@host`；
  - `Bearer <token>`、`sk-*` / `oc_sk_*` / `wp_agent_*` / `msl_*`、`api_key|token|password|secret = ...` → `[redacted]`；
  - 折叠空白、截断到 300 字符。
- `agent-runs.json` 中的 `error` 与 `errorSummary` 均保存脱敏摘要；GraphQL 错误诊断与事件 `error` 使用脱敏内容；不保存正文、提示词与密钥。
- `usage-ledger.jsonl` 的错误摘要同样受益于 URL 凭证脱敏。

## 5. GraphQL / MCP API

### 5.1 查询与订阅

- `agentRuns(taskId, limit)`：旧查询保留（返回完整新字段）。
- `agentRun(runId)`：单 run 详情（生命周期、迁移、失败分类/摘要、重试关系、orphanedAt）；不可见或不存在返回 `null`。
- `agentRunList(filter, limit, offset)`：分页运行列表；`AgentRunFilterInput` 支持 `projectId / taskId / lifecycleState / status / failureCategory / activeOnly / from / to`；`limit` 默认 50、最大 200；按开始时间倒序；先按 `private` 任务可见性过滤再分页/计数。
- `agentRunTrace(runId, limit)`：Trace（见上）。
- `agentRunEvent(taskId, runId, afterSeq)`：支持重放/重连控制的订阅（见上）。
- `usage*`（另见 `docs/usage-ledger.md`）依赖 `usage-ledger.jsonl`，本提案未改动其契约。

**权限与可见性**：均需 `TASKS_READ`；记录按当前工作区隔离；`taskId` 为真实任务时需任务仍存在且 `canViewTask` 为真；项目对话 `project:<id>` 需项目仍在组织内。`private` 任务的运行记录不会出现在其他成员的列表、详情、Trace、重试响应中。

### 5.2 重试

```graphql
mutation {
  retryAgentRun(runId: "原 runId", extraInstructions: "可选补充指令") {
    runId
    previousRunId
    role
    text
  }
}
```

- 需要 `TASKS_WRITE + ACTIVITY_WRITE`；目标运行必须可见。
- 仅终态 run 可重试（queued/running/waiting_* 拒绝：`只有已结束的运行可以重试（当前状态：…）`）。
- 根据原 run 的 `taskId / projectId / role` 创建**新 runId**，记录 `previousRunId`；原 run 保留；不复制原输出、不伪造成功；新 run 复用当前角色模板与工作区策略校验。
- `AgentRunRecord.retryable` 与 `retriedBy` 便于 UI 展示重试链。
- `AgentRunResult.previousRunId` 返回本次重试的原 runId。

### 5.3 MCP 工具

新增操作文件：`GetAgentRun.graphql`、`ListAgentRuns.graphql`、`RetryAgentRun.graphql`；并更新 `AgentRunTrace.graphql`（含截断元信息）。`mcp/schema.graphql` 已重新生成；`mcp/README.md` 更新工具表与 Scope 说明。

## 6. 启动孤儿运行清理（Server Restart Recovery）

- 服务启动时（`server/index.ts`，`initPubSub` 之后）枚举注册表中的全部工作区，在每个工作区上下文内执行 `sweepOrphanAgentRuns()`：
  - 扫描 `agent-runs.json` 中所有**非终态**记录（`queued / running / waiting_approval / waiting_input`）；
  - 显式标记为：`lifecycleState = failed`、`status = failed`、`failureCategory = server_restart`、`orphanedAt = now`、`error/errorSummary = "服务重启，运行被中断（孤儿运行）"`，追加迁移 `当前状态 → failed`（`reason=server_restart`）；
  - 保留原 `startedAt / traceId / 已有 token / 已有 changedFiles` 与历史迁移；不伪造 `completed/success`、不补写 token、不生成 Memo/Review/Submission；
  - 统计文件将孤儿运行记为失败；发布 `state_changed` 事件（落盘可回放）；
  - **幂等**：终态记录跳过，重复启动不会重复标记；
  - 当前进程新启动的 run 不会被本次 sweep 误标记。
- **恢复策略**：只提供显式重试入口（`retryAgentRun` 基于原 run 创建新 run 并记录 `previousRunId`），不自动重启/自动伪造成功。UI「Runs 运行」面板对孤儿运行展示 `server_restart` 与重试按钮。
- **多实例边界**：孤儿清理与现有文件存储一致，假设单进程/单实例拥有数据目录；多实例共享同一数据目录时可能把另一实例正在运行的 run 误判为孤儿——生产多实例部署需配合独立数据目录或后续分布式租约（当前文档明确边界，不静默破坏）。
- 启动日志会输出每个工作区标记的孤儿数量。

## 7. 前端「Runs 运行」面板

项目页新增可配置页签 **Runs 运行**（默认加入新项目并自动迁移到已有项目；`src/components/project/RunsPanel.tsx`）：

- **列表**：按状态筛选（活动运行 / 全部 / 排队中 / 运行中 / 等待审批 / 等待输入 / 已完成 / 失败 / 已取消）、失败分类筛选、时间范围（不限 / 24h / 7d / 30d）、分页（每页 25）；显示角色、模型、任务/项目对话、耗时、失败摘要与重试/孤儿标记。
- **详情**：生命周期状态徽标、失败分类与脱敏错误摘要、开始/结束/耗时/Token 指标、重试关系（点击原运行/重试运行跳转）、状态迁移时间线（from→to、时间、原因、详情）、Trace span 表格与截断提示（`已截断：显示前 N / 共 M 个 span`）。
- **操作**：取消运行（非终态）、重试（`retryable=true` 的终态运行，调用 `retryAgentRun` 并自动选中新 run）、打开关联任务/项目对话。
- **刷新**：手动刷新 + 存在活动/非终态运行时每 5 秒轻量轮询；只展示元数据，不展示密钥与正文。
- 空状态、错误态、加载态与窄屏滚动均有处理；新增文案已补英文翻译。

## 8. 环境变量与配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `WORKING_PLANE_AGENT_RUN_MAX_RECORDS` | `200` | `agent-runs.json` 最大记录数（仅裁剪最旧终态） |
| `WORKING_PLANE_AGENT_RUN_RETENTION_DAYS` | `90` | 终态运行记录保留天数 |
| `WORKING_PLANE_AGENT_RUN_EVENT_MAX_RECORDS` | `2000` | 持久化运行事件最大条数 |
| `WORKING_PLANE_AGENT_RUN_EVENT_RETENTION_DAYS` | `30` | 持久化运行事件保留天数 |
| `WORKING_PLANE_AGENT_TRACE_MAX_SPANS` | `200` | `agentRunTrace` 默认 span 上限（硬上限 1000） |

## 9. 已知边界与后续

- **交互式审批队列**：`waiting_approval / waiting_input` 状态、迁移、事件与 UI 展示已就绪，但实际暂停等待审批/输入的交互流程仍属 P3 提案「交互式工具审批队列」；当前 piGate 同步判定并直接产生 `approval_denied` 失败或批准继续。
- **会话队列 / steer / fork / worktree**：不属于本提案（P2「并行执行体验」）；本提案只提供运行生命周期、事件、查询、重试与孤儿恢复基础。
- **多实例**：孤儿清理与运行/事件文件写入仍为单实例文件语义；共享数据目录多实例部署需独立数据目录或后续分布式锁/租约。
- **Trace 原始存储**：span 仍保存在 Mastra `mastra.db`，本提案对 `agentRunTrace` 做响应上限与截断元信息，并按 run/事件记录策略清理索引；若需要彻底清理 `mastra.db` 内的历史 span，需结合 Mastra 存储清理策略另行处理。
- **delta 不重放**：重连补齐只覆盖非 delta 状态/步骤/工具/审批事件；正在流式生成中的文本增量不重放，断线后 UI 应以消息/运行结果快照为准。
