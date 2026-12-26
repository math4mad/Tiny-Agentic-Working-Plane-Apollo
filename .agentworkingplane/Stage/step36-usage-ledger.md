# Step 36：模型调用用量账本与成本可观测性（Mira 吸纳 P0）

> 日期：2026-12-26
> 对应提案：`9dcf2a8d-781e-4a27-a130-2c83abc6a874`（Agent 模型调用账本与成本可观测性（吸纳 Mira P0））
> 对应任务：
> - `04384c7e-b44d-404c-a234-bd5dee0739fa` [P0-1] 模型调用账本数据模型与持久化
> - `5f8c96a0-5628-4381-a70a-d4b2af09cd18` [P0-2] Mastra Runtime 模型调用采集埋点与 runId 关联
> - `49a4349c-b400-4a39-8042-4b27f9613079` [P0-3] 用量 GraphQL 查询、聚合与 CSV 导出
> - `d526faa3-a803-4f84-80cc-b65176a48b43` [P0-4] 用量与成本前端视图（项目/设置页）
> - `2584fd5f-afee-4bd1-8224-5ee02614482c` [P0-5] 用量账本测试、定价口径文档与隐私/保留策略
> 调研来源：`.agentworkingplane/Research/research-mira-app.md`（Mira Usage / traffic ledger 借鉴，第 8.6 节 P0）

## 1. 实现摘要

- **账本存储（P0-1）**：新增 `server/usage.ts`，实现 `ModelUsageRecord`（`v: 1`）与 `<workspace dataDir>/usage-ledger.jsonl` 追加式 JSONL 账本；`enqueue` 串行写入，超限/过期时原子重写裁剪；损坏行跳过；保留策略支持 `WORKING_PLANE_USAGE_MAX_RECORDS`（默认 5000）与 `WORKING_PLANE_USAGE_RETENTION_DAYS`（默认 90）；按工作区 `dataDir` 隔离。定价表从 `<dataDir>/usage-pricing.json` 或 `WORKING_PLANE_USAGE_PRICING_FILE` 加载，精确/`*` 通配匹配；只记元数据（无提示词/正文/密钥）。
- **运行时采集（P0-2）**：新增 `server/agent/usageCollector.ts`，在 `server/agent/runtime.ts` 的 `runtimeAgent.stream(...)`（主调用 + 空输出兜底调用）中挂 `onStepFinish`，每个模型 step 写一条 `success`（或 `finishReason=error` 时的 `failed`）记录，提取 `inputTokens/outputTokens/totalTokens/cachedInputTokens/reasoningTokens` 与响应时间戳；失败/取消若发生在活跃模型流期间写一条无 token 的 `failed`/`cancelled` 记录并脱敏错误摘要；写入失败只告警不影响主运行；记录带 `runId` 可对照 `agentRuns/agentRunTrace`。
- **GraphQL 与导出（P0-3）**：`server/graphql/schema.ts` 新增 `UsageRecord / UsageBucket / UsageBreakdownRow / UsageSummary / UsageSeries / UsageCallPage / UsageMeta`、`UsageFilterInput`、`UsageDimension` 等；`resolvers.ts` 新增 `usageSummary`、`usageBreakdown`、`usageSeries`、`usageCalls`、`exportUsageCsv`、`usageMeta`，均需 `TASKS_READ`，按工作区隔离并过滤 `private`/已删除任务的账本记录；CSV 带公式注入防护与标准转义；新增 6 个 MCP 操作文件并重新生成 `mcp/schema.graphql`。
- **前端视图（P0-4）**：新增设置分区「用量与成本」（`UsageSettings.tsx`，`SettingsSectionId` 增加 `'usage'`，`registry.ts` / `SettingsPanel.tsx` 注册）；支持时间范围/状态/角色筛选、概览卡片、纯 CSS 每日趋势柱状图、五维分组切换（角色/模型/项目/任务/供应商）、分页调用明细与「打开任务 / 打开项目」跳转、CSV 导出（带 UTF-8 BOM）、定价表未配置/未定价提示；新增 ~60 条 i18n 英文翻译。
- **测试与文档（P0-5）**：新增 `tests/server/usage.test.ts`（20 个用例）；新增 `docs/usage-ledger.md`、`usage-pricing.example.json`；更新 `README.md`、`docs/README.md`、`llms.txt`、`mcp/README.md`。

## 2. 改动文件

新增：
- `server/usage.ts`（账本/定价/筛选/保留）
- `server/usageAnalytics.ts`（汇总/分组/趋势/CSV 纯函数）
- `server/agent/usageCollector.ts`（step 事件提取与失败入参）
- `tests/server/usage.test.ts`
- `src/apollo/usageGraphql.ts`、`src/api/usage.ts`、`src/components/settings/UsageSettings.tsx`
- `docs/usage-ledger.md`、`usage-pricing.example.json`
- `mcp/operations/GetUsageSummary.graphql`、`GetUsageBreakdown.graphql`、`GetUsageSeries.graphql`、`ListUsageCalls.graphql`、`ExportUsageCsv.graphql`、`GetUsageMeta.graphql`
- `.agentworkingplane/Stage/step36-usage-ledger.md`（本文）

修改：
- `server/agent/runtime.ts`（onStepFinish 采集 + 活跃流失败/取消记录）
- `server/graphql/schema.ts`、`server/graphql/resolvers.ts`、`mcp/schema.graphql`
- `src/store/uiSlice.ts`、`src/components/settings/registry.ts`、`src/components/settings/SettingsPanel.tsx`
- `src/i18n/translations.ts`
- `README.md`、`docs/README.md`、`llms.txt`、`mcp/README.md`

## 3. 设计口径与边界

- **费用口径**：`estimatedCostUsd = inputTokens/1e6*inputPerMillion + outputTokens/1e6*outputPerMillion`；cache/reasoning token 单独入账展示、不重复计费；无 token 用量 `no_usage`、未匹配定价 `unpriced`，均不伪造费用；定价表由部署者维护，版本写入每条记录。
- **隐私边界**：记录字段白名单，不含消息正文、提示词、代码、工具输出、密钥；`sanitizeUsageError` 折叠空白并脱敏 `Bearer ...`、`sk-*`、`oc_sk_*`、`wp_agent_*`、`msl_*` 与 `api_key=...` 形式，截断 300 字符；CSV 对 `= + - @` 开头单元格加 `'` 前缀防止公式注入。
- **可见性**：带 `taskId` 的记录只有在任务仍存在且 `canViewTask` 为真时返回；否则在汇总、分组、趋势、明细、CSV 中统一过滤；`taskId = null` 的项目对话用量对工作区成员可见；所有查询需 `TASKS_READ`。
- **单实例/多实例边界**：与现有工作区 JSON 存储一致，账本写入共享单进程 `storage.enqueue`；多实例共享同一数据目录尚无跨进程文件锁（沿用仓库已知边界）；运行时失败不阻断主流程。
- **非目标**：不做预算配额/超限拦截（归属 P3 提案 `745bd4e5-...` 的「成本预算与配额」任务）；不做计费/支付；不做缓存 token 差异化计价（留待后续扩展）。

## 4. 验证记录（2026-12-26）

### 4.1 静态与单测

- `pnpm check`（typecheck + lint + vitest + check:runtime）通过：10 个测试文件 / 66 个用例全部通过；`tests/server/usage.test.ts` 20 个用例覆盖：
  - 定价解析与精确/通配/未定价/无用量估算；
  - JSONL 写入、损坏行跳过、最大条数裁剪、按天过期裁剪、工作区隔离、元数据、错误脱敏与非法记录拒绝；
  - 时间范围解析与非法参数（from/天数/倒置/超 366 天/非法状态）；
  - 汇总、五维分组、按日趋势补齐、按条件筛选、CSV 表头/转义/公式注入防护；
  - onStepFinish 事件提取（含 `finishReason=error` 记为 failed）、失败/取消记录与错误脱敏、provider 解析。
- `pnpm build` 通过（前端 Vite + 服务端单文件包 25.9 MB）。

### 4.2 临时服务端 GraphQL 端到端（独立 `HOME`/`WORKING_PLANE_ROOT` 与临时端口 4310，未触碰正式数据）

- 注册 alice（instance_owner）与 bob（member），创建项目、public 任务与 private 任务；向临时账本写入 3 条种子记录（public / private / 项目对话）后验证：
  - alice 汇总 3 次调用、费用 2.32、按项目/任务/角色分组与标签正确；
  - bob（非参与者）汇总仅 2 次、费用 0.82；按任务分组不含 private 任务；按 `taskId=private` 过滤返回 0 条；CSV 不含 private 标题、含 public 与「项目对话」；分页、趋势补齐 3 天、`dimension: model` 分组、`usageMeta` 均正确；
  - 未登录请求返回 `UNAUTHENTICATED`；`days: 0` 返回 `BAD_USER_INPUT`；bob 可正常读取（工作区成员）。
- **真实模型调用（onStepFinish 采集验证）**：alice 对 public 任务调用 `runAgent(role: plan)`（模型 `opencode-go/deepseek-v4.1-flash`），返回 `runId=dfa57616-...`，`inputTokens=3337 outputTokens=2117`；账本按 runId 查到 **2 条逐步记录**（工具步骤 1937/1595 + 最终步骤 1400/522，合计与 run 结果一致），`projectId`/`taskId`/`role=plan`/`pricingStatus=priced`/estimatedCostUsd 非零，验证了一次 run 内多步模型调用分别入账与费用估算。
- **失败路径**：用不存在的模型 `opencode-go/definitely-not-a-model-xyz` 触发 `finishReason=error`（主调用 + 兜底调用），agentRun 状态 failed；账本记录 2 条 `status=failed`、`pricingStatus=no_usage`、`errorSummary=模型调用返回错误（finishReason: error）`，未伪造 token/费用。
- 临时服务与临时目录已清理；正式服务（:4000）已重启加载新 schema，前端构建产物已更新（:5173 由 Vite 提供最新源码/HMR）。

### 4.3 容量基线

- 临时账本 9 条记录共 6889 字节，平均约 765 字节/条（无正文）；默认上限 5000 条约 3.7–4 MB。

## 5. 已知边界与后续建议

- UI 已通过类型检查与构建；未在真实浏览器逐项截图验收（可按需用临时服务浏览器走查空态/数据态/导出弹窗）。
- 缓存 token 目前仅展示不参与计价；如需精细成本可按 `cacheReadPerMillion` / `cacheWritePerMillion` 扩展公式与定价表校验（字段已在定价结构中预留）。
- 未做预算配额/告警/超限拦截，建议在 P3「成本预算与配额」提案中复用本账本与 `usageSummary` 聚合。
- 多实例共享数据目录仍受现有文件存储边界限制；后续如需水平扩展可将账本迁到共享数据库或按实例聚合。
- `usageCalls` 明细上限 200/页；CSV 导出上限为当前保留策略内全部可见记录（默认 ≤5000 条），如需更大导出应在后续加分页/流式接口。
