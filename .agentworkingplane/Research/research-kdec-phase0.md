# KDEC Phase 0 离线回放结果摘要

> 日期：2026-12-30
> 对应任务：KDEC-4（Phase 0 离线回放脚本、文档与全量验证）
> 设计依据：`.agentworkingplane/Research/research-agent-key-reasoning-evidence.md`（v2）
> 脚本：`scripts/kdec-phase0.mjs`（只读；不调用模型、不写运行时数据）

## 1. 默认锚点摘要（2026-12-30 快照）

```stats
20 | 有事件的真实任务运行数
308 | 持久运行事件数
347 | 可解析锚点总数
3 | support 锚点（write_file 成功事件）
```

- 支持性锚点当前仅来自成功 `write_file` 事件；`run_command` 需 `exitCode=0` 才会被标为 support（KDEC-2 已在事件中持久化 `exitCode` / `contentHash`；历史事件无该字段时保守为 existence）。
- 所有运行锚点均包含 `run:<runId>`、`file:<changed path>`、`memo/review/submission:<id>` 与逐事件 `run:<runId>#seq:<n>`，可供 KDEC 引用；未知事件 seq 不会被模糊匹配。
- 运行中仍有 9 个左右旧 run 因无 `changedFiles` / 无工具事件只有少量 existence 锚点；KDEC 对这类运行只会产出可引用锚点的决策，不会编造引用。

## 2. 候选账本演示校验（无模型调用）

使用 2 条手工候选（同一真实 coding run `d7d588dc`，引用 `file:src/router.tsx`）：

```bash
node scripts/kdec-phase0.mjs --ledger demo-ledger.json
```

结果示例：

```text
KDEC Phase 0 账本评估：2 项（有效 2，surfaced 1，高风险 2）
- [0] decision · 复用现有路由协议提供 Runs 深链 · surfaced=true(tradeoff_decision) · risk=62/high
  issues: semantic_link_unconfirmed_flagged
  evidence: file:src/router.tsx(existence/tool_verified)
- [1] assumption · 缺少备选的决策 · surfaced=false · risk=67/high · downgraded
  issues: decision_missing_alternatives_downgraded
  evidence: file:src/router.tsx(existence/tool_verified)
```

- 无 `alternatives` 的 `decision` 已被降级为 `assumption` 且不默认 surfaced；
- 未确认语义关联但影响面 / 不确定性为 medium 的权衡型决策被显式标为 `tradeoff_decision` + `escalate`；
- 证据 `strength` / `verifiedBy` 由服务端锚点决定（`existence / tool_verified`）。

## 3. 下一步

- Phase 1 已在同批 KDEC-0 ~ KDEC-3 落地（领域、存储/API、运行时提取、UI）。
- 真实模型候选账本可在配置好模型密钥后，通过运行一次 Agent 或调用 `CreateDecisionEvidence` / 后续启用的收尾工具生成；当前自动后处理默认启用（`NODE_ENV=test` 时跳过，生产/开发默认 post）。
- Phase 2a 只读冲突汇总视图 / Review 队列排序开关与 Phase 2b 跨角色运行时消费仍按计划留待后续任务。
