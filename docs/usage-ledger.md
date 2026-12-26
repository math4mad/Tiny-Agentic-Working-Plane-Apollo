# 模型调用用量账本（Usage Ledger）

> 状态：已实现（Proposal `9dcf2a8d-781e-4a27-a130-2c83abc6a874` P0 任务 `04384c7e` / `5f8c96a0` / `49a4349c` / `d526faa3` / `2584fd5f`）
> 相关代码：`server/usage.ts`、`server/usageAnalytics.ts`、`server/agent/usageCollector.ts`、`server/agent/runtime.ts`、`server/graphql/schema.ts`、`server/graphql/resolvers.ts`、`src/components/settings/UsageSettings.tsx`

## 1. 定位

用量账本把服务端 Agent Runtime 的每次**模型调用**记录为只读元数据，用于回答：

- 哪个项目 / 任务 / 角色 / 模型 / 供应商调用了多少次模型？
- 消耗了多少 input / output / cache / reasoning token、耗时多久、成功或失败？
- 按可选定价表估算，花了多少钱？哪些调用没有匹配定价或没有返回用量？

它**不是**预算配额或计费系统（预算配额由 P3 提案 `745bd4e5-b219-41b4-b33b-1f5db4b940d0` 单独评估）。它是纯本地（工作区数据目录）、无外部依赖的账本与观测层。

## 2. 数据模型

每条记录为 `<workspace dataDir>/usage-ledger.jsonl` 中的一行 JSON（格式版本 `v: 1`）：

| 字段 | 同义 | 说明 |
| --- | --- | --- |
| `v` | `version` | 账本记录格式版本，当前为 `1` |
| `id` | record id | 账本记录 UUID |
| `workspaceId` | — | 所属工作区 id（数据目录自身已隔离，字段用于审计/导出） |
| `projectId` / `taskId` | — | 关联项目与任务；项目直接对话无任务时 `taskId = null`，无项目为 `null` |
| `runId` | — | 对应 `agentRuns` / `agentRunTrace` 的运行 id |
| `role` / `actorName` | — | Agent 角色与显示名（Task.team 可覆盖） |
| `provider` / `model` | — | 模型引用（如 `opencode-go/deepseek-v4.1-flash`）拆出的 provider 与完整模型标识 |
| `status` | — | `success` / `failed` / `cancelled` |
| `startedAt` / `finishedAt` / `durationMs` | — | 起止时间（ISO UTC）与耗时（毫秒）；成功调用来自 step 事件，失败/取消来自活跃模型流期间的尝试 |
| `inputTokens` / `outputTokens` / `totalTokens` | — | 模型返回的 token 用量；未返回时为 `null` |
| `cacheReadTokens` / `cacheWriteTokens` / `reasoningTokens` | — | 缓存与推理 token（模型/SDK 提供时记录，仅展示，不参与费用计算细节见下） |
| `usageSource` | — | `sdk`（获得了 token 用量）或 `unknown` |
| `pricingStatus` | — | `priced` / `unpriced` / `no_usage` |
| `estimatedCostUsd` / `currency` / `pricingVersion` | — | 费用估算及来源版本；未定价或无用量时 `estimatedCostUsd = null` |
| `errorSummary` | — | 失败/取消错误摘要（脱敏、最多 300 字符） |
| `createdAt` | — | 写入时间 |

**绝不记录**：消息正文、prompt / system prompt、代码、工具输入输出、API Key / Token、请求头。`errorSummary` 会脱敏 `Bearer ...`、`sk-*` / `oc_sk_*` / `wp_agent_*` / `msl_*` 等常见密钥形式并截断。

## 3. 存储与保留

- 路径：`<workspace dataDir>/usage-ledger.jsonl`，例如默认工作区为 `.agentworkingplane/usage-ledger.jsonl`；按工作区数据目录隔离，不同工作区互不可见。
- 写入：通过 `server/storage.ts` 的 `enqueue` 串行队列；正常情况追加一行 JSON（append-only）；遇到超限 / 过期 / 损坏行 compaction 时使用临时文件 + 原子 rename 重写。
- 读取：逐行解析，损坏行跳过不阻塞；旧记录字段缺失时尽量补齐兼容。
- 保留策略环境变量（默认值）：
  - `WORKING_PLANE_USAGE_MAX_RECORDS`：最多保留记录数，默认 `5000`；超出裁剪最旧记录。
  - `WORKING_PLANE_USAGE_RETENTION_DAYS`：按 `startedAt` 保留最近 N 天，默认 `90`。
- 容量基线：单条约 600–900 字节（无正文）；默认 5000 条约 3–4 MB。见 `tests/server/usage.test.ts` 的追加 / 裁剪 / 损坏行 / 隔离用例。

## 4. 定价表与费用估算

- 定价表文件（可选）：`<dataDir>/usage-pricing.json`，或用环境变量 `WORKING_PLANE_USAGE_PRICING_FILE` 指向任意 JSON 文件（优先）。示例见仓库根 `usage-pricing.example.json`。
- 格式：

```json
{
  "version": "example-2026-12",
  "currency": "USD",
  "models": {
    "opencode-go/deepseek-v4.1-flash": {
      "inputPerMillion": 0.27,
      "outputPerMillion": 1.1
    },
    "*": { "inputPerMillion": 0.5, "outputPerMillion": 1.5 }
  }
}
```

- 匹配规则：模型标识精确匹配优先；未命中时使用 `"*"` 通配条目；都没有（或定价表未配置/格式非法）时 `pricingStatus = "unpriced"`、`estimatedCostUsd = null`。
- 计算公式：`estimatedCostUsd = inputTokens / 1e6 * inputPerMillion + outputTokens / 1e6 * outputPerMillion`。
- 说明与边界：
  - `cacheReadTokens` / `cacheWriteTokens` / `reasoningTokens` 单独入账展示，**不重复参与费用计算**（避免与 input token 重复计费；不同提供商口径不同，如需精细缓存计价可在后续扩展）。
  - 这是**估算**而非账单；单价为每 1M token 的美元价，由部署者维护。界面与 CSV 均带 `pricingStatus` / `pricingVersion`。
  - 没有 token 用量的调用（如模型流在返回前失败/取消）记为 `no_usage`，费用为空，不计入 `pricedCalls`。

## 5. 运行时采集（`server/agent/runtime.ts`）

- 每次 `runtimeAgent.stream(...)`（主调用与空输出兜底调用）都传入 `onStepFinish`：
  - 每个完成的模型 step 生成一条 `success` 记录；`response.timestamp` 作为开始时间，回调时刻作为结束时间；
  - token 取自 step 的 `usage`（`inputTokens` / `outputTokens` / `totalTokens` / `cachedInputTokens` / `reasoningTokens`）。
- 失败/取消：仅当异常发生时存在**活跃模型流**（主调用或兜底调用尚未完成）才写入一条 `failed` / `cancelled` 记录（无 token，`usageSource = unknown`），错误摘要脱敏。上下文装配失败等模型调用之前的错误不会伪造账本记录。
- 写入失败只打印警告日志，不影响 Agent 主执行链路与 `agentRun` 状态。
- 记录的 `runId` 与现有 `agentRuns` / `agentRunTrace` / `agentRunEvent` 对齐；在明细中可按 `runId` 对照运行记录，界面「打开任务 / 打开项目」可跳回对应上下文。

## 6. GraphQL API

所有用量查询需要 `TASKS_READ`（Human 工作区成员或授予该 scope 的 Agent Token）。

| Query | 说明 |
| --- | --- |
| `usageSummary(filter: UsageFilterInput)` | `totals` + `byProject` / `byTask` / `byRole` / `byModel` / `byProvider` |
| `usageBreakdown(filter, dimension: UsageDimension!)` | 指定维度分组（`project` / `task` / `role` / `model` / `provider`） |
| `usageSeries(filter)` | 按 UTC 日期聚合趋势点，自动补齐空日 |
| `usageCalls(filter, limit, offset)` | 分页调用明细（按开始时间倒序；`limit` 默认 20、最大 200） |
| `exportUsageCsv(filter)` | 当前筛选视图的 CSV 文本（含公式注入防护与标准转义） |
| `usageMeta` | 定价表版本 / 是否配置 / 币种 / 保留天数 / 最大条数 |

`UsageFilterInput` 字段：`from` / `to`（ISO；优先）、`days`（1–365；未给 from/to 时生效，默认 30 天）、`projectId`、`taskId`、`role`、`provider`、`model`、`status`、`runId`。时间范围最大 366 天；非法时间、倒置范围或非法状态返回 `BAD_USER_INPUT`。

**权限与可见性**：
- 所有查询在当前工作区上下文执行，只能读取当前工作区账本；
- 账本记录若带 `taskId`，必须对应**可见且仍存在**的任务（`canViewTask`）才返回；`private` 任务对其他成员的用量与汇总不可见；已删除任务的历史用量不返回；
- `taskId = null` 的项目对话用量对工作区成员可见；
- 接口不返回任何密钥或正文。

### MCP 工具

`mcp/operations/` 同步新增（`mcp/schema.graphql` 已重新生成）：
`GetUsageSummary`、`GetUsageBreakdown`、`GetUsageSeries`、`ListUsageCalls`、`ExportUsageCsv`、`GetUsageMeta`；均需 `TASKS_READ`。

## 7. 前端视图

入口：**设置 → 用量与成本**（`UsageSettings.tsx`；普通工作区成员即可查看，不限于管理员）。

- 筛选：最近 7 / 30 / 90 天、状态（全部/成功/失败/取消）、角色（全部/plan/coding/test/reviewer/research）。
- 概览卡片：调用次数（成功/失败/取消）、总 Token（输入/输出）、估算费用（已定价/未定价/无用量）、成功率与平均耗时（缓存/推理 token）。
- 每日趋势：纯 CSS 柱状图，悬停显示当日次数、token 与估算费用；无图表库依赖。
- 分维度统计：角色 / 模型 / 项目 / 任务 / 供应商切换表格（最多展示前 20 项，提示可缩小范围或导出 CSV）。
- 调用明细：分页表格（时间、角色/模型、状态与错误摘要、输入/输出 token、耗时、估算费用），支持「打开任务 / 打开项目」跳转；无项目时显示 run 短 id。
- 定价提示：未配置定价表时明确提示放置 `usage-pricing.json` 或设置 `WORKING_PLANE_USAGE_PRICING_FILE`；存在未定价调用时提示补充模型名。
- 导出 CSV：通过 GraphQL 获取文本，前端添加 UTF-8 BOM 并下载 `working-plane-usage-YYYY-MM-DD.csv`。

## 8. 验证

- `pnpm typecheck`、`pnpm lint`、`pnpm test`（`tests/server/usage.test.ts` 覆盖定价/估算、追加与裁剪、损坏行、工作区隔离、筛选、聚合、趋势补齐、CSV 转义与公式注入、step 采集与错误脱敏）、`pnpm check:runtime`、`pnpm build`。
- 详细实现与后续建议见 `.agentworkingplane/Stage/step36-usage-ledger.md`。
