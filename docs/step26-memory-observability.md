# Step 26 实现与评估报告：记忆持久化 + 跨重启恢复 + 可观测

> 日期：2026-12-25
> 对应任务：`f69b76e0-a4b8-4ee5-bf04-8b4cff8c94ac`（Step D）
> 所属 Proposal：`0c43da2c-609d-49a8-b565-5f1939c9d6a6`（服务端 Agent Runtime：Mastra 接入与多角色协作）
> 依据：[research-typescript-ai-agent-frameworks.md](./research-typescript-ai-agent-frameworks.md) / [step23-mastra-plan-poc.md](./step23-mastra-plan-poc.md) / [step24-workspace-tools-cli-forwarding.md](./step24-workspace-tools-cli-forwarding.md) / [step25-team-templates-mcp.md](./step25-team-templates-mcp.md)

## 1. 结论

**可行，Step D 验证通过（Proposal 四步全部完成）。**

- **Memory**：接入 `@mastra/memory@1.45.0` + `@mastra/libsql@1.35.1` 本地 libSQL 存储（`<workspace dataDir>/mastra.db`），消息历史保留最近 8 条 + **thread 级 working memory**；线程键 = `workspace:<workspaceId>/task:<taskId>/role:<role>`，资源键 = `workspace:<workspaceId>`；每个工作区独立 SQLite 文件。
- **跨重启恢复**：服务重启后同一任务 + 角色的线程从磁盘恢复，Agent 能召回重启前保存的暗号（`ALPHA-731`）；不同任务 / 不同角色 / 不同工作区均不串扰。
- **可观测**：接入 `@mastra/observability@1.25.3` + `MastraStorageExporter`（span 树落 `mastra.db`）；每次运行另写 `<workspace dataDir>/agent-runs.json`（token / 耗时 / traceId / spanId / 记忆键 / 产出 id / 状态，最多保留 200 条）；新增 GraphQL `agentRuns(taskId, limit)` 与 `agentRunTrace(runId)` 查询。
- **稳定性修复**：为每个角色增加 `maxSteps`（plan 4 / coding 12 / test 10 / reviewer 6 / research 6）并收紧 research 提示词（上下文已含资料，最多调用 1 次只读工具），解决首次运行时模型因工具循环触达默认 5 步上限、未输出最终文本的问题。

## 2. 实现内容

| 文件 | 说明 |
| --- | --- |
| `server/agent/mastraRuntime.ts` | `getWorkspaceMastra(dataDir)` 按数据目录缓存：`LibSQLStore(file:<dataDir>/mastra.db)` + `Memory({ lastMessages: 8, workingMemory: { enabled: true, scope: 'thread', template } })` + `Observability({ exporters: [MastraStorageExporter({ maxBatchWaitMs: 500 })] })` + `Mastra({ agents: {}, storage, observability })`；`agentMemoryKeys(workspaceId, taskId, role)` 生成 resourceId / threadId |
| `server/agent/runs.ts` | Agent 运行记录持久化：`agent-runs.json`（`startAgentRun / finishAgentRun / getAgentRunRecord / listAgentRunRecords`，`MAX_AGENT_RUN_RECORDS = 200`）；记录字段含 status / startedAt / endedAt / durationMs / inputTokens / outputTokens / totalTokens / traceId / spanId / resourceId / threadId / changedFiles / error / memoId / submissionId / reviewId |
| `server/agent/runtime.ts` | 每次运行：`startAgentRun` → 取出工作区 Mastra runtime → Agent 绑定 `memory` 并注册 `mastra.addAgent(agent, '<role>:<runId>')` → `runtimeAgent.stream(prompt, { abortSignal, memory: { resource, thread }, maxSteps: role.maxSteps })` → 捕获 `stream.traceId / spanId / usage` → 写回 Memo / Submission / Review → `finishAgentRun` + `mastra.observability.flush()`；失败 / 取消同样落记录并 flush；finally `removeAgent`；新增 `getAgentRunTrace(runId)`（flush 后从 observability store `getTrace` 读取 span 摘要） |
| `server/agent/config.ts` | 角色模板新增 `maxSteps`；research 提示词增加「上下文已含资料、最多调用 1 次只读工具后必须输出完整报告」；各角色默认模型 / titlePrefix 沿用 Step C |
| `server/graphql/schema.ts` | 新增 `AgentRunStatus`、`AgentRunRecord`、`AgentTraceSpan`、`AgentRunTrace` 类型；`Query.agentRuns(taskId, limit)`、`Query.agentRunTrace(runId)` |
| `server/graphql/resolvers.ts` | `agentRuns` 需 `TASKS_READ`，按任务可见性过滤（无 taskId 时逐条校验任务可见性）；`agentRunTrace` 需 `TASKS_READ` + 运行所属任务可见 |
| `package.json` / `pnpm-lock.yaml` | 新增 `@mastra/memory@1.45.0`、`@mastra/libsql@1.35.1`、`@mastra/observability@1.25.3`、`@libsql/client@0.18.0`（直接依赖，修复构建产物中 `@mastra/libsql` 动态 `require('@libsql/client')` 的解析） |
| `Dockerfile` | runtime 阶段新增 `COPY --from=build /app/node_modules ./node_modules`（`@libsql/client` 含原生 sqlite 绑定，不能只靠单文件 bundle；镜像体积会增加） |
| `mcp/schema.graphql` / `mcp/operations/AgentRuns.graphql`、`AgentRunTrace.graphql` | 重新生成 schema 并新增 2 个 Apollo MCP 操作（累计 32 个操作文件） |
| `docs/step26-memory-observability.md` | 本报告 |

## 3. 存储与记忆设计

### 3.1 布局（按工作区隔离）

```
<workspace dataDir>/          # 默认工作区 = <repo>/.agentworkingplane
  mastra.db                   # libSQL：mastra_messages / mastra_threads / mastra_thread_state / mastra_ai_spans 等
  agent-runs.json             # 最近 200 条运行记录（token / 耗时 / traceId / 记忆键 / 产出 id）
```

- 工作区 A / B 使用不同 `dataDir` → 不同 SQLite 文件，互不可见；`agentRuns` / `agentRunTrace` 也在当前工作区上下文内查询。
- 消息历史：`lastMessages: 8`（每线程最近 8 条消息随请求回放）。
- Working memory：**thread 级**（`scope: 'thread'`），模板为「已确认事实 / 约束与偏好 / 待决事项」，由 Mastra 的 `updateWorkingMemory` 工具在模型认为需要时更新；按「任务 + 角色」隔离。
  - 实测发现：resource 级（工作区共享）working memory 会把任务 A 的暗号带到任务 B 与不同角色线程，违反「不同任务 / 角色不串扰」；因此改为 thread 级。若未来需要跨任务长期记忆，应作为显式的「工作区共享记忆」单独设计（并接受其跨任务可见语义）。
- 记忆键：
  - `resourceId = workspace:<workspaceId>`
  - `threadId = workspace:<workspaceId>/task:<taskId>/role:<role>`

### 3.2 可观测

- **Mastra Observability**：`Observability` + `MastraStorageExporter` 把每次运行的 span 树写入 `mastra.db`；`stream.traceId / spanId` 记录到运行记录；`agentRunTrace(runId)` 先 flush 再从 observability store `getTrace({ traceId })` 读取并返回 span 摘要（spanId / parentSpanId / name / spanType / startedAt / endedAt / durationMs / model / provider）。
- **实测 span 类型**（一次 research 运行，21 个 span）：`agent_run`、`model_generation`、`model_step`、`model_inference`、`model_chunk`、`tool_call`、`memory_operation`（`memory: recall` / `memory: save`）、`processor_run`（working-memory / memory-input-filter / provider-history-compat）。
- **运行记录**：`agentRuns(taskId?, limit?)` 返回 `runId / taskId / workspaceId / role / actorName / model / status / startedAt / endedAt / durationMs / inputTokens / outputTokens / totalTokens / traceId / spanId / resourceId / threadId / changedFiles / error / memoId / submissionId / reviewId`。
- 关键业务事件仍写回 Apollo：`agentRunEvent` 订阅（started / delta / completed / failed / cancelled）+ Memo / Submission / Review。

## 4. 验证记录

### 4.1 构建与类型检查

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build` | 通过；`dist-server/index.mjs` 25.8 MB（Step C 20.0 MB，+5.8 MB：memory / libsql / observability）；前端 `dist/assets/*` 不含 `@mastra` / `DEEPSEEK_API_KEY` |
| 构建产物运行 | 首次失败：`Cannot find module '@libsql/client'`（@mastra/libsql 动态 require）；添加直接依赖 `@libsql/client@0.18.0` 后通过；本地 `pnpm start` / `node dist-server/index.mjs` 在仓库内可用（依赖 `node_modules` 中的原生绑定），Dockerfile 已补充复制 `node_modules` |
| `mcp/schema.graphql` + operations | 已同步（32 个操作文件，新增 AgentRuns / AgentRunTrace） |

### 4.2 端到端（构建产物 `dist-server/index.mjs`，临时端口 4010，模型 `deepseek/deepseek-flash`）

临时 Agent Token：默认工作区全权限 + Test 工作区全权限；临时任务 A / B 测试后全部删除，`agents.json` 还原；测试产生的 `mastra.db` 与 `agent-runs.json` 在验证后清理（首次运行自动重建）。

| 步骤 | 结果 |
| --- | --- |
| **Run 1（task A / research）**：`请记住暗号 ALPHA-731，只保存在记忆中，绝对不要在报告正文中出现……` | 完成：14.3s，31,104 in / 2,812 out tokens；Memo `0fd4b89e…`；输出与 Memo 正文均**不含** `ALPHA-731`（保证后续召回只能来自 Memory） |
| **Run 2（task B / research，跨任务隔离）**：询问上一轮暗号 | 完成：13.9s，31,482 in / 2,576 out tokens；输出不含 `ALPHA-731` |
| **Run 3（task A / plan，跨角色隔离）**：询问上一轮暗号 | 完成：6.1s，35,373 in / 1,282 out tokens；输出 `UNKNOWN`，不含 `ALPHA-731` |
| **agentRuns 记录** | `agentRuns(taskId=A)` 返回 Run1 / Run3，`agentRuns(taskId=B)` 返回 Run2；记录含 `status=completed`、`durationMs>0`、`inputTokens/outputTokens/totalTokens`（total = in + out）、`traceId`、`spanId`、`memoId`；`resourceId = workspace:310e6364…`，`threadId` 分别为 `workspace:…/task:<A>/role:research`、`…/task:<B>/role:research`、`…/task:<A>/role:plan`（角色 / 任务互不相同，resource 相同） |
| **agentRunTrace（Run 1）** | `traceId=0d1be3c9…`（与运行记录一致），21 个 span；`spanTypes` 含 `agent_run / model_generation / model_step / model_inference / model_chunk / tool_call / memory_operation / processor_run`；包含 `memory_operation` / `tool_call`（working memory 更新） |
| **服务重启** | 停止临时服务进程 → 重新启动同一 `dist-server`（`mastra.db` 保留在默认工作区 dataDir）→ `/health` 正常 |
| **Run 4（重启后，task A / research）**：询问上一轮暗号 | 完成：10.3s，70,159 in / 2,067 out tokens；输出 **`ALPHA-731`**（召回成功）；`agentRuns(taskId=A)` 新记录 `threadId` 与 Run 1 相同、`traceId` 不同、token / 耗时齐全 |
| **跨工作区隔离** | Test 工作区 Token 查询 `agentRuns(limit: 10)` 返回 `[]`；查询 `agentRunTrace(runId=Run1)` 返回 `null` |

**首次尝试的问题（已修复并记录）**：首次运行 research 角色抛出「research Agent 未返回任何内容」；trace 显示模型连续调用只读工具（`list_files` / `search_files` 等）触及默认 `maxSteps = 5` 上限，未产出最终文本。修复：角色配置增加 `maxSteps`（research 6 等）并收紧 research 提示词（已含资料，最多 1 次只读工具后必须输出报告）；重跑通过。该问题也解释了 Step C 首次运行 test 角色文本被截短的偶发情况（工具循环步数 / 输出不完整），`maxSteps` 配置与后续输出校验可继续增强。

## 5. 评估与风险

| 项 | 评估 |
| --- | --- |
| 记忆召回 / 隔离 | 通过：同任务+角色重启后可召回；不同任务 / 角色 / 工作区无串扰；working memory 为 thread 级，resource 仅作工作区隔离标识 |
| 上下文 / 成本 | 消息历史回放会显著增加输入 token（Run 4 输入 70k，约为 Run 1 的 2.3 倍，因为上一轮完整上下文 Prompt + 报告被回放）；当前每次仍全量注入任务上下文 + Research 截断正文。建议后续：把 `lastMessages` 降到 2–4、按相关性裁剪 Research / 历史 Memo、或采用 Observational Memory / 增量摘要 |
| 存储选型 | 本地 libSQL（每工作区一个 `mastra.db`）适合单机 / 单实例；不需要额外服务；但 `@libsql/client` 含原生绑定，不能仅靠单文件 `dist-server` 部署（Dockerfile 已复制 `node_modules`，镜像变大；或用远程 Turso） |
| 清理 / 保留策略 | `agent-runs.json` 已限制 200 条（裁剪最旧）；`mastra.db` 的线程 / 消息 / spans 目前**无自动清理**；建议按保留期（如 30 天）清理旧线程与旧 spans，或按任务删除时清理对应 `threadId`（`Memory.deleteThread` / 定时 SQL 维护），并关注 WAL 文件增长 |
| 多实例迁移 | 本地 SQLite 文件不能跨进程 / 跨节点共享：单节点可继续使用；多实例部署时把 `LibSQLStore` 切到远程 Turso（`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`）或 Postgres（`@mastra/pg`），同时沿用现有 `REDIS_URL` PubSub 广播 agentRunEvent / activityChanged 事件；每个实例需共享同一工作区数据库 |
| 可观测 | `agentRuns` 提供 token / 耗时 / traceId / 状态；`agentRunTrace` 提供 span 树；未存费用估算与前端面板；按 runId 可定位失败原因 |
| 稳定性 | 已增加 maxSteps 与更严格的 research 提示词；仍建议在运行时加入输出校验（必需小节 / 最小长度）与单次重试，降低模型偶发提前结束的风险 |
| 部署注意 | Docker runtime 需 `node_modules`（已更新 Dockerfile）；镜像大小增加约 500MB（build 阶段依赖一并复制，后续可改为 `pnpm prune --prod` 或基于远程 libSQL / Postgres 去掉本地原生依赖） |

## 6. Proposal 收尾

- Proposal `0c43da2c-609d-49a8-b565-5f1939c9d6a6` 的 Step A / B / C 已 completed，Step D 已提交 review。
- 待用户评审通过后：将 Step D 置为 completed、Proposal 状态置为 done，并按需进入后续增强（前端 Agent 面板 / 审批交互 / 上下文裁剪 / 远程 libSQL 多实例）。
