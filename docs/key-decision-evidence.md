# 关键决策证据卡（Key Decision Evidence Card，KDEC）

> 设计依据：Research 报告《Agent 推理关键证据的展现：理论综述与流程卡片整合设计》v2
> （`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/research-agent-key-reasoning-evidence`）。
> 实现范围：KDEC-0 ~ KDEC-4（领域模型 / 存储与 API / 运行时锚点与后处理提取 / 前端流程卡片整合 / Phase 0 离线脚本与文档）。

## 1. 定位与边界

KDEC 是在现有「问题提出（Task Card 提示词）→ Agent action → Human check」流程上增加的**结构化证据层**：

- **不保存原始 chain-of-thought**，也不要求模型输出思考过程；
- **不替代** Memo / Submission / Review / TaskAcceptance，只做决策点的结构化索引与呈现；
- **不改变**任务状态机、Agent 权限门禁与 Human 完成权；KDEC 不参与状态迁移；
- **披露 ≠ 正确性证明**：记录证明作者身份、完整性与可追溯性，不证明结论正确；UI 固定展示该脚注；
- 模型不能自封 `strength` / `verifiedBy`：必须由服务端根据锚点类型赋值。

## 2. 数据模型

领域实现：`src/domain/keyDecision.ts`；存储：`<workspace dataDir>/decision-evidence.json`（`{ version: 1, decisions: KeyDecisionEvidence[] }`）。

核心字段（GraphQL 类型 `KeyDecisionEvidence` 与之一致）：

| 字段 | 说明 |
| --- | --- |
| `id / workspaceId / taskId / runId / role / actorName / modelId` | 实体归属；仅真实任务运行生成（项目 Chat `project:<id>` 跳过） |
| `kind` | `decision / assumption / uncertainty / verification / blocker / constraint` |
| `title / claim` | 一句话决策 / 声明 + 关键理由（≤120 / ≤400 字符） |
| `alternatives[]` | `{ option, rejectedReason }`；**`decision` 必填 1–3 条且不能为空**，缺失自动降级为 `assumption` |
| `evidence[]` | `{ kind, ref, label, excerpt?, contentHash?, semanticLinkConfirmedBy, strength, verifiedBy, observedAt? }` |
| `uncertainty` | `{ source, level, remediable, action, note? }` |
| `impact` | `{ reversibility: easy\|hard\|irreversible, blastRadius: low\|medium\|high, touches[] }` |
| `verification` | `{ question, method?, status: pending\|passed\|failed\|not_applicable, checkedBy?, checkedAt? }` |
| `provenance` | `{ assertedBy: model\|tool\|human, generator, modelId?, promptVersion? }` |
| `crossRoleConfirmations[]` | 下游角色确认 / 冲突记录；**不把前序 `model_asserted` 升级为 `tool_verified`** |
| `surfaced / surfacedReason` | 是否默认呈现（见 §3）；`reason`: `necessity_check / risk_signal / constraint / tradeoff_decision / human_flag / unresolved / low_risk_folded` |
| `humanVerdict / humanNote` | `pending / accepted / needs_more / rejected` + 备注（Human 裁定） |
| `version / createdAt / updatedAt` | 乐观锁版本与时间 |

**数量 / 长度限制**：title ≤ 120、claim ≤ 400、alternatives ≤ 3、evidence ≤ 8、每 run 最多 7 条、excerpt ≤ 400、note ≤ 400、touches ≤ 10。

## 3. 双类锚点与 surfaced 门槛

### 3.1 证据强度（由服务端锚点决定）

- **存在性锚点 `existence`**：对象存在且可解析——事件 seq、变更文件路径、commit / Submission、Memo / Review、可见 URI；证明「对象存在 / 代码里有这段逻辑」，不自动证明「对象支持该结论」。
- **支持性锚点 `support`**：工具输出直接支持声明的事实部分——`run_command` 退出码 0（事件携带 `exitCode`）、`write_file` 成功（事件携带内容 `contentHash`）等；由服务端按锚点类型 + 输出字段映射赋值。
- **核验级别 `verifiedBy`**：`tool_verified / model_asserted / human_confirmed`；模型输入中的 `strength` / `verifiedBy` 被忽略，由服务端重写。
- **语义关联确认 `semanticLinkConfirmedBy`**：`validator / reviewer / human / unconfirmed`；默认 `unconfirmed`。

### 3.2 surfaced 规则（`applyAnchorsAndSurfacing`）

1. `decision` 缺 `alternatives` → 自动降级 `assumption` 且不默认 surfaced；
2. 无任何有效锚点 → 折叠；
3. **事实 / 验证类（`verification` / `blocker`）**：必须至少 1 条 `support` 且 `verifiedBy=tool_verified`（或 `human_confirmed`）锚点；否则折叠，`verification.status` 置 `pending`（原为 `failed` 保留 `failed`）；
4. **权衡型（`decision` / `assumption` / `uncertainty` / `constraint`）**：
   - 有至少 1 条已解析锚点 **且** 语义关联已确认（任一 evidence 的 `semanticLinkConfirmedBy` 为 `validator` / `reviewer` / `human`）→ surfaced；
   - 语义关联未确认时：若 `impact.blastRadius` 或 `uncertainty.level` 为 `medium / high`（或 `action=escalate`）→ **仍 surfaced**，但强制 `surfacedReason=tradeoff_decision`、`uncertainty.action=escalate`，UI 显示「语义关联待确认」；
   - 低影响且未确认 → 折叠（`low_risk_folded`）。

### 3.3 `UncertaintyAction` 与现有语义对照

| 概念 | 归属层 | 现有值 / 机制 | 与 KDEC 的关系 |
| --- | --- | --- | --- |
| `failureCategory` | run 级终态失败分类（`server/agent/failure.ts`） | `model_error / tool_error / approval_denied / timeout / empty_response / validation_error / server_restart / internal_error / unknown` | 只在失败 run 存在；不能与决策级 `UncertaintyAction` 合并 |
| `approval_requested / approval_resolved` | 工具级策略检查（`server/agent/events.ts`） | `policy_check / approval_required`；`approved / denied` | 作为 L1 `approval` 锚点；不表示 `uncertainty.action` |
| `waiting_input` / `requestAgentInput` | 运行交互状态机（`server/agent/events.ts`） | `waiting_input / waiting_resumed` | `action=clarify` 可走 `requestAgentInput`；`action` 不驱动状态机 |
| `verification.status` | KDEC 决策点检查结果 | `pending / passed / failed / not_applicable` | 由工具锚点或 Human / reviewer 更新，不直接映射任务状态 |

`UncertaintyAction`：`answer`（Memo / Review 直接回答）、`clarify`（澄清 / Needs Input）、`retrieve`（`search_knowledge / read_file / ClipReference`）、`tool`（工具验证）、`deliberate`（规划 / 重试 / 交叉评审）、`abstain`（弃权 / 不执行）、`escalate`（Review Packet / Human 裁定）。

## 4. 运行时锚点与默认后处理提取

实现：`server/decisionAnchors.ts`、`server/agent/keyDecisionExtraction.ts`、`server/decisionEvidence.ts`、`server/agent/runtime.ts`。

### 4.1 锚点来源

- 运行级：`run:<runId>`（existence）；
- 事件：`run:<runId>#seq:<seq>`，按 `toolName` 映射 kind；`tool_finished` 的 `run_command`（`exitCode=0` 且无 error）与 `write_file`（无 error）为 `support`，其余为 `existence`；
- 变更文件：`file:<path>`（existence）；
- 产物：`memo:<id>`、`review:<id>`、`submission:<id>`（existence）；
- 文件片段引用 `file:path#Lx-Ly` 可在解析时匹配到 `file:path` 基础锚点；未知事件 seq 不会被宽松匹配。
- `AgentRunEvent` / `DurableAgentRunEvent` 新增可选 `exitCode`（run_command 成功返回解析）与 `contentHash`（write_file 内容 sha256，仅摘要不存正文）。

### 4.2 提取流程（MVP 默认 B：后处理提取）

1. 仅对 `lifecycleState=completed` 且真实 `taskId` 的运行触发（项目 Chat 跳过）；
2. 读取 `AgentRunRecord` + 持久事件 + `Memo` / `Review` / `Submission` 摘要，构建提示词（`buildDecisionLedgerPrompt`：明确不输出 CoT；`decision` 必填 alternatives；只能引用 ANCHORS）；
3. 默认生成器 `defaultDecisionLedgerGenerator` 通过 Mastra `Agent.generate` 做一次最小生成（不接工具、不写 Memo、不创建 run）；测试可注入 `generator`；
4. `parseDecisionLedgerOutput` 容忍代码围栏 / `{ decisions: [] }` / 单对象；
5. 逐项 `createDecisionEvidence`（服务端解析锚点 / 降级 / surfaced / provenance=`decision-ledger-v1`、`promptVersion=kdec-v1`）；单条失败记 issue 不中断；最多 7 条；
6. 幂等：同一 run 已有 KDEC 时跳过；任何失败返回 `status=failed` 不抛出到 run 主流程。

**开关**：环境变量 `WORKING_PLANE_KDEC_EXTRACTION`：`post` / `on`（默认启用后处理）、`off / 0 / false` 关闭；测试环境（`NODE_ENV=test` 或 `VITEST`）默认不自动触发。运行时在 `completed` 事件后异步触发，不等待、不阻断。

> 收尾 `record_decision` 工具（方案 A）本期未启用（作为后续开关保留）；如需外部 Agent 主动写入，可经 GraphQL / MCP `CreateDecisionEvidence`。

## 5. GraphQL / MCP API

Schema：`server/graphql/schema.ts`（`mcp/schema.graphql` 为生成快照）；操作文件：`mcp/operations/*.graphql`。

| 操作 | 类型 | Scope / 权限 | 说明 |
| --- | --- | --- | --- |
| `taskDecisionEvidence(taskId)` | Query | `ACTIVITY_READ` + `canViewTask` | 任务全部 KDEC（time 升序） |
| `runDecisionEvidence(runId)` | Query | `ACTIVITY_READ` + 运行可见 | 某次运行全部 KDEC |
| `createDecisionEvidence(input)` | Mutation | `ACTIVITY_WRITE` + 项目 `write_activity` | 服务端解析锚点 / 校验；外部 MCP Agent 强制 `provenance.generator=mcp:<agentName>`；审计 `key_decision.created` |
| `updateDecisionEvidence(input)` | Mutation | **仅 Human**（`ACTIVITY_WRITE` + `write_activity`） | Human 裁定 / 核验 / surfaced / 语义关联确认；`expectedVersion` 乐观锁，冲突 `CONFLICT`；审计 `key_decision.updated` |
| `submitTaskAcceptance(input.decisionIds?)` | Mutation | `TASKS_WRITE + ACTIVITY_WRITE` + `accept_task` | 可选关联 KDEC（校验属于该任务）；`TaskAcceptance.decisionIds` 持久化 |

MCP 工具：

- `ListDecisionEvidence`（`ACTIVITY_READ`）、`ListRunDecisionEvidence`（`ACTIVITY_READ`）
- `CreateDecisionEvidence`（`ACTIVITY_WRITE`）
- `UpdateDecisionEvidence`（Human-only；Agent Token 远程 MCP 不暴露）

`TaskAcceptance` 新增 `decisionIds: [ID!]!`（旧记录为空数组）。KDEC 随任务删除级联清理（`deleteTask` → `deleteDecisionEvidenceForTask`）；读取与 Trip 过滤复用 `canViewTask` / 项目角色 / Agent 项目范围。

## 6. 前端整合

- **`DecisionEvidenceCard`**（`src/components/DecisionEvidenceCard.tsx`）：kind / title / claim / alternatives / 证据芯片（存在性 / 支持性、核验级别、语义关联待确认）/ uncertainty / impact / verification / Human 裁定按钮 / provenance。
- **`TaskAgentPanel`**：轮询同时读取 `taskDecisionEvidence`；在活动流上方展示 KDEC（默认前 5 条，可展开全部 / 收起）；保留活动流、Needs Input 与 Runs 深链。
- **`RunsPanel`**：右侧详情新增「关键决策证据」区块，按 `runDecisionEvidence` 加载；旧运行空态提示。
- **`TaskAcceptancePanel`**（`task.status=review`）：**Review Packet**：
  - 统计（总条数 / surfaced / 高风险 / 语义关联待确认）；
  - 待验证清单（`verification.status` pending / failed）；
  - 风险排序（`rankKeyDecisionsForReview`）后的 KDEC 卡片，逐卡裁定调用 `updateDecisionEvidence` 就地刷新；
  - 提交验收时把 surfaced 或已裁定的 KDEC id 作为 `decisionIds` 写入 `TaskAcceptance`；
  - 固定脚注：「以上为 Agent 的不确定性披露与待核验问题，记录证明作者身份与完整性，不证明正确性；请基于证据裁定。」
- **Phase 1 不改变 Review 队列排序 / 过滤**；风险排序只在验收面板展示。

客户端：`src/apollo/keyDecisionGraphql.ts`、`src/api/keyDecision.ts`；`src/api/tasks.ts` 的 `submitTaskAcceptance` 支持 `decisionIds`。

## 7. Phase 0 离线回放脚本

`scripts/kdec-phase0.mjs`（只读，不调用模型）：

```bash
node scripts/kdec-phase0.mjs                       # 既有 run 的锚点摘要
node scripts/kdec-phase0.mjs --json                # JSON 摘要
node scripts/kdec-phase0.mjs --ledger ledger.json  # 用领域规则评估候选 KDEC 账本
node scripts/kdec-phase0.mjs --ledger ledger.json --out report.json --json
```

候选账本是 JSON 数组（或 `{ items: [] }` / `{ decisions: [] }`），每项需带 `runId`（可选 `taskId`），字段与 `CreateDecisionEvidenceInput` 相同；输出逐项 `ok / downgraded / surfaced / surfacedReason / issues / riskScore / riskLevel / evidence`。

## 8. 环境变量与限制 / 已知边界

- `WORKING_PLANE_KDEC_EXTRACTION`：`post`（默认）/ `off`（关闭自动后处理提取）。
- `decision-evidence.json` 独立于 `agent-runs.json` 保留（不随 run 90 天 / 200 条裁剪），随任务生命周期存续；大内容只存 URI / 摘要 / hash。
- 产物大小与字段裁剪对齐 Research v2 §4.3；每 run 上限 7 条由存储层校验。
- **Phase 2a**：领域层已实现 `computeKeyDecisionRiskScore` / `rankKeyDecisionsForReview` / `detectCrossRoleConflicts`；UI 风险排序已在 Review Packet 使用；跨角色冲突检测的独立汇总视图与 Review 队列排序开关尚未接入。
- **Phase 2b**：未实现跨角色 KDEC 运行时消费（`pipeline.ts` 上下文装配）；`crossRoleConfirmations` 字段 / 领域支持已预留。
- `exportProjectConfig` 暂不导出 KDEC（避免锚点成为死链接）；`private` 任务遵守可见性；公开分享不包含 KDEC。
- 项目 Chat / 无任务卡运行不生成 KDEC。
- 自动后处理默认生成器依赖服务端模型配置与密钥；无密钥 / 模型失败时提取失败但不影响 run 结果。
- `contentHash` 目前为 write_file 写入内容摘要 + 事件锚点，不是任意文件的实时 hash；后续可扩展文件读取锚点。
- 收尾 `record_decision` 工具（采集方案 A）未启用；`CreateDecisionEvidence` 可供外部 Agent / 人工写入。
