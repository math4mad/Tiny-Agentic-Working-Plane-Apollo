# 二次调研报告：ONES 全站文档建议在 Working Plane（Apollo B/S 重构版）的适用性评估

> 日期：2026-12-27
> 对应任务：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/79557cc3-4bb0-48ad-9c6d-f80c4e8b0ed1`（基于 tiny-todo 调研报告的二次调研）
> 基础报告：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/8b53296f-35d4-48ac-ab97-0ccdb3adf272`（ONES 全站文档调研：对 Tiny-Todo 的借鉴与扩展）
> 调研对象：当前仓库 `Tiny-Agentic-Working-Plane-Apollo`（HEAD `c6120f2`，2026-12-27；含本地工作区状态：任务工作流硬约束、设置提示词版本管理）
> 调研方法：只读核对基础报告、仓库代码、GraphQL SDL、MCP 操作文件、项目文档与工作区运行数据；不修改产品代码、不重新抓取 ONES 文档
> 目的：把基础报告面向「Tiny-Todo 单机桌面应用」的借鉴建议，按 Apollo 版「B/S 多用户 + 服务端 Agent Runtime + Apollo MCP Server」的真实结构重新评估，给出第二轮优先级与最小落地路径

---

## 1. 结论摘要

1. **基础报告的 11 个机制中，有一部分 Apollo 已经拥有更强或等价的基础**，不需要按 Tiny-Todo 的方式从零建设：
   - 稳定 URI + 正文/字段引用提取 + 反向链接索引 + ContextMap 一跳相关上下文（§4.1 的基础设施）已由 `src/domain/workingPlaneUri.ts`、`src/domain/link.ts`、`server/contextLinks.ts` 实现，并接入 GraphQL / MCP / Agent 上下文 / 前端「引用与反链」面板；缺的是**缺口检查与来源/影响图读模型**。
   - 「专家 / 助手」配置（Job、基础角色、工具白名单、审批策略、模型、技能提示词、权限、版本、审计）已由 `server/experts.ts` + `server/agent/expertRuntime.ts` 实现；长期记忆/规则（workspace / expert、Background / Lessons / Done / rule、来源与预算注入）已由 `server/agentMemory.ts` 实现；不必先做 ONES 式个人 Skills 市场，应先把**工作区 Prompt / Skill 资产版本化 + Expert 技能治理**做扎实。
   - Agent 运行生命周期（7 个状态、迁移历史、`seq` 事件重放、失败分类/脱敏、重试、重启孤儿清理、Trace）已由 `server/agent/lifecycle.ts`、`server/agent/runs.ts`、`server/agent/eventStore.ts` 实现，项目页已有「Runs 运行」面板；这比基础报告里作为未来建议的事件/运行护栏更成熟，**直接复用即可，不要再造一套运行日志**。
   - 模型调用用量账本（`server/usage.ts` + GraphQL/MCP + 设置页）、多用户/多工作区/可见性/审计/Agent Token 7 Scope 均已具备，属于 Apollo 相对 Tiny-Todo 的结构性优势。

2. **第二轮最高优先级仍是基础报告 §4.6「机读可执行动作 + 缺失条件」，而且现在边际成本更低**：刚刚落地的任务工作流硬约束（`src/domain/taskWorkflow.ts`、`server/tasks.ts`：Agent 禁止跳步/自行完成、进入 `review` 需要本次执行证据、`TaskWorkflowError` 返回 `allowedTargets` / `missingEvidence`、迁移写审计）已经有完整规则内核；下一步应把它**前移为读契约**：Task / MCP `GetTask` / UI 直接返回 `allowedActions / unmet / met / missingEvidence`，Agent 不必「先撞错再读 extensions」。这是 P0，且不改变现有门禁语义。

3. **Apollo 的 B/S 多用户形态让基础报告中的「个人/本地」假设需要改写**：
   - 上下文盒（§4.4）应落在项目 Chat 的 `ChatComposer`（已有 Repo/Docs + 关联任务卡 chips）与后端 `buildAgentContext` / `buildProjectChatContext`（已有 12k/条、60k Research、120 条 ContextMap、20 条/4k 一跳相关预算）之间，引入结构化 `scopes`（项目/任务/提案/Research/Stage/记忆/运行），**chips 只是意图，权限与预算仍在服务端**。
   - Skills 生命周期（§4.5）不能照搬「个人 `/` 技能 + 自动触发」；Apollo 已有 Expert Job / skills、提示词版本库、`skills/working-plane/SKILL.md` 与 `llms.txt`。优先做**工作区级提示词/技能资产版本管理和只读路由**，避免 Agent 自建技能成为扩权通道。
   - 事件/自动化（§4.8）应先明确「通知型 Hook」与「写入前硬门禁」的边界：本次任务工作流约束已经在服务端写入层硬拒绝；`taskHooks.ts` 仍是失败不阻断的通知（设计如此）。若要演进到 ONES 式事件/触发器，先补 `eventID` 幂等、重试、dry-run、审计，不要先做可视化规则编辑器。

4. **Apollo 相对基础报告新增的三个关键判断**：
   - **权限隔离是派生读模型的第一约束**：private 任务与工作区隔离已贯穿 `canViewTask` / `contextLinks` / `contextMap` / Agent 上下文 / 用量查询；来源图、Suspect、Live 块、动作读模型都必须复用同一套可见性过滤，否则会在多用户场景产生泄漏，这是比 Tiny-Todo 单机更大的风险。
   - **已有「Prompt 版本管理」试点可推广为文档/Skill 版本管理范式**：设置页 Agent 提示词已从内联字符串迁移为 `src/domain/agentPrompt.ts`（追加式历史 + 元数据 + UI 历史 + 测试）；Research/Stage/Memo 的命名版本、模板与归档可复用同样的「版本元数据 + 内容哈希 + 只追加记录」结构。
   - **Apollo 的 Chat 与 Agent Runtime 是真实执行入口**：任何动作/缺口/上下文建议最终要同时被 UI（TaskDetail / Board / Chat）、GraphQL / MCP、服务端 Agent 三处消费；基础报告建议的「单一纯函数来源」在本项目更应坚持为 `src/domain/*` 纯函数 + server 单一派生 + 三端共用。

5. **明确不做 / 继续不借**：多级 Issue 层级、自定义 Link Type 引擎、可视化工作流/字段/表单设计器、审批流与字段锁定、ONESBI/报表平台、ONES Desk 工单门户、Wiki 富编辑/页面树/公开分享、App Center / iframe 插件 / OAuth 云端授权体系、自动定时技能/后台任务平台。Apollo 应保持「多用户任务协作 + Agent 运行 + 证据/审计/知识沉淀」的核心边界，不做企业研发管理套件。

6. **建议路线图**：
   - **P0（先做，低成本高收益）**：① 动作/门禁读模型（Task/MCP/UI 共用，基于刚落地状态机）；② Agent cookbook 与 `llms.txt` / Agent 提示词同步工作流错误与恢复路径。
   - **P1（下一阶段）**：③ Chat 结构化上下文 chips（复用现有 context 装配与预算）；④ 基于现有 link index 的来源/缺口只读视图；⑤ Research/Stage 的 Live/Snapshot 任务块（权限过滤 + 只读）；⑥ 提示词/Expert 技能资产的版本与审计补全。
   - **P2（按需）**：⑦ Suspect 变更传播 + confirmed hash；⑧ 文档命名版本/模板/归档；⑨ Git 提交 ↔ 任务候选关联；⑩ Project Feature Manifest 单一清单；⑪ 事件信封与触发器护栏（幂等/重试/dry-run/循环上限）。

---

## 2. 当前 Apollo 应用基线（第二轮实测）

### 2.1 架构与多用户能力

| 能力 | 现状（代码/数据锚点） | 与基础报告基线（Tiny-Todo）的差异 |
| --- | --- | --- |
| 架构 | B/S：React 19 + Apollo Client + Redux UI；Node 单端口 Apollo Server + graphql-ws + Mastra Agent Runtime + 静态站点（`server/index.ts`、`docs/architecture.md`） | Tiny-Todo 是本地桌面应用；Apollo 是多人共享服务端，天然存在权限、并发、隔离问题 |
| 多用户 | 账号注册/登录 + HTTP-only Cookie 会话；工作区 `owner/admin/member`；任务 `visibility: workspace/private` + `visibleUserIds`；认领 30 分钟 TTL；`version` 乐观锁 | 基础报告的大多数建议默认单用户；Apollo 需要把可见性过滤作为派生数据的前提 |
| 多工作区 | 工作区注册表 + 每工作区独立数据目录 + 请求级 `runWithWorkspace`；实例级治理、账号禁用、强制下线、审计日志、Agent Fleet 吊销（`server/workspaces.ts`、`server/instance.ts`、`server/audit.ts`） | Tiny-Todo 无多租户；Apollo 的「个人设置/个人技能」语义需改为工作区级/角色级 |
| 实时同步 | 6 个 GraphQL 订阅：`agentRunEvent`、`taskChanged`、`taskStatusChanged`、`activityChanged`、`workspaceOrgChanged`、`taskEngagementChanged`；进程内 PubSub 或 Redis PubSub（`server/pubsub.ts`、schema Subscription） | 基础报告建议的事件护栏可直接复用现有 PubSub/运行事件基础，但仍缺事件幂等与重试 |
| 存储 | 工作区 JSON 索引 + Markdown 文件；单进程 `enqueue` 串行写 + 原子 rename；多实例共享同一 JSON 无分布式锁（`docs/architecture.md` §11） | 文档版本/来源图等新增数据应尽量派生或追加式小体量写入，避免扩大 JSON 全量重写负担 |
| Agent 接入 | Agent Token（7 Scope：`TASKS_READ/WRITE`、`ACTIVITY_READ/WRITE`、`WORKSPACE_READ/WRITE`、`REPO_READ`）；Apollo MCP Server 69 个 `mcp/operations/*.graphql` 操作；服务端 `/agent-mcp` 暴露 6 个角色/流水线工具 | 工具数量已远超「最小」，治理重点不是扩工具，而是**让 Agent 先读到合法动作/缺口**，减少试错与越权尝试 |
| 审计 | 实例审计 `~/.agent-working-plane/audit-log.jsonl`；任务状态迁移新增 `task.status_transition`（from/to/actor/reason/override 元数据）；用量账本 `usage-ledger.jsonl` | Apollo 已有集中审计与用量账本；新增能力应挂到既有审计/运行日志，不另造后台 |

### 2.2 任务、提案与工作流

- **Task**：`title / notes / status(open|in_progress|review|completed) / bucket / priority / projectId / proposalId / dueDate / tags / pinned / team[] / assigneeId / reporterId / version / claimedBy / claimedAt / blockedBy[] / visibility / visibleUserIds / engagement`。
- **Proposal**：`title / goal / status(backlog|drafting|active|done|archived) / version`；进度由名下任务派生，不保存计数（`server/proposals.ts`）。
- **Activity**：Memo / Submission / Review 三类，记录 `actor`（human/agent + modelId）与稳定 URI；长正文落盘 Markdown。
- **工作流硬约束（本次新增基线）**：
  - 纯函数规则在 `src/domain/taskWorkflow.ts`：`AGENT_ALLOWED_TRANSITIONS`、`standardTargetsFrom`、`allowedTargetsForActor`、`decideTaskStatusTransition`、`TaskWorkflowError`（`INVALID_STATUS_TRANSITION` / `FORBIDDEN_STATUS_TRANSITION` / `EVIDENCE_REQUIRED`）。
  - 服务端在 `server/tasks.ts` 的 `updateTask` / `transitionTaskStatus` / `claimTask` 内、同一次 `enqueue` 锁中校验：Agent 不能跳步、不能设 `completed`；`in_progress → review` 必须有本次执行开始（认领/最近进入 `in_progress`）之后创建的 Memo 或非空 Submission；人类标准路径外可 override 并写审计；每次迁移写 `task.status_transition` 审计记录。
  - GraphQL 错误带 `extensions.code`、`extensions.allowedTargets`、`extensions.missingEvidence`。
  - **缺口**：这些规则目前只在**写入失败时**返回，`Task` 读接口没有 `allowedActions` / `unmet` / `met` / `requiredEvidence` 字段；UI 仍可点击全部状态选项/拖拽任意列（Human override 有效，Agent 只能撞错）；MCP `GetTask` 也未暴露动作视图。
- **项目页签**：`src/domain/projectTabs.ts` 定义 18 个可选页签（`overview/board/chat/runs/calendar/forms/proposals/attachments/local/list/pending/archive/timeline/stage/git/research/references/retro`），默认显示 11 个；不是统一能力清单，Tab/GraphQL/MCP 各自注册。
- **任务模板**：`src/domain/taskTemplates.ts` 仅 6 个任务表单模板（blank/feature/bug/incident/tech-review/change-request）；Research / Stage 文档无模板选择。

### 2.3 知识、上下文与 Agent

- **稳定 URI / 链接索引**：`workingplane://workspace/<ws>/<kind>/<id>`，覆盖 Workspace / Area / Project / Proposal / Task / Activity / Research / Stage / Attachment / Expert / AgentRun / Memory；`src/domain/link.ts` 的 6 种链接类型（`source/derived/relates/blocks/mentions/attached_to`）与正文提取（忽略代码块、外链、跨工作区）；`server/contextLinks.ts` 重建 `<dataDir>/context-links.json`，GraphQL `entityLinks/entityBacklinks/resolveEntity` + MCP 三操作；前端 `EntityLinksPanel` 挂 Task/Proposal/Research/Memo/Review。
- **ContextMap 与 Agent 上下文**：`server/agent/context.ts` 装配任务卡、协作记录（单条 ≤12k 字符）、ContextMap（≤120 条）、Research 正文（总 ≤60k 字符）、一跳相关对象（≤20 条 / 4k 字符），并输出 `AgentContextStats`；Project Chat 也走 `buildProjectChatContext`。已有预算与截断机制，是 §4.4 上下文 chips / §4.1 缺口视图的天然挂载点。
- **专家与助手**：`server/experts.ts`、`server/expertTemplates.ts`（版本 `2026-12`）、`server/agent/expertRuntime.ts`；6 个内置模板；专家只能收窄工具/审批/模型，不能放宽；Job/skills 追加在基础角色安全指令之后；`experts.json` 持久化、版本冲突、审计；项目 Chat 已支持 `expertId`。
- **长期记忆与规则**：`server/agentMemory.ts`；`agent-memory.json` 结构化为 workspace / expert 作用域 + rule/background/lesson/done；常驻规则 + 关键词检索注入 + `read_memory/search_memory` 只读工具；任务完成自动追加幂等 Done；权限矩阵与 private 来源过滤已实现。
- **Agent Runtime**：5 个角色（plan/coding/test/reviewer/research，`server/agent/config.ts` 模板版本 `builtin-2026-12`）；工作区限域工具（list/read/search/write file、run_command、dispatch_cli_agent、memory 读取）；审批策略（`server/agent/approval.ts`、`server/agent/policy.ts`）与工作区 Agent 策略（模型 allowlist、每角色审批工具、步数、禁用角色等）；工具白名单与审批可配置。
- **运行生命周期**：`server/agent/lifecycle.ts` 状态机（queued/running/waiting_approval/waiting_input/completed/failed/cancelled），`runs.ts` 迁移历史、失败分类/脱敏、重试关系、孤儿清理；`events.ts` + `eventStore.ts` 运行内 `seq` 与 `agentRunEvent(afterSeq)` 重放；GraphQL `agentRun/agentRunList/agentRunTrace/retryAgentRun/cancelAgentRun` 与项目页 Runs 面板。
- **用量/成本**：`server/usage.ts`、`server/usageAnalytics.ts`；每次模型调用元数据入 `usage-ledger.jsonl`，GraphQL/MCP 查询、CSV 导出、设置页用量与成本视图；不含提示词/正文/密钥。
- **提示词版本管理（本次新增基线）**：`src/domain/agentPrompt.ts` 维护 5 个追加式版本（v1.0.0 → v1.3.0，当前修改者 `opencode-agent`，2026-12-27），`AgentPromptSection.tsx` 展示当前版本与历史，测试 `tests/domain/agentPrompt.test.ts` 锁定元数据/项数/工作流约束文本；`skills/working-plane/SKILL.md` 与 `docs/agent-guide.md` 已同步工作流错误码。
- **文档/知识现状**：Research 报告可为 `.agentworkingplane/Research/*.md` 或附件 `kind=research`（`server/research.ts`、`server/attachments.ts`）；Stage 在 `.agentworkingplane/Stage/*.md`；项目还有 Attachments / References / Retro 等。**没有**文档命名版本、归档语义、Live/Snapshot 块、Markdown 自定义任务表块；Research 正文和 Memo 均可编辑但无版本快照（除 git 历史）。

### 2.4 MCP 与文档入口

- `mcp/operations/` 共 **69** 个操作文件，覆盖任务/协作/Proposal/附件/Research/References/Retro/Experts/Memory/Usage/AgentRuns/EntityLinks/Auth 等；Apollo MCP Server 配置 `mcp/apollo-mcp.yaml` 使用静态 `WORKING_PLANE_AGENT_TOKEN`。
- `POST /agent-mcp`（Mastra MCPServer）暴露 6 个工具：`ask_plan_agent / ask_coding_agent / ask_test_agent / ask_reviewer_agent / ask_research_agent / run_team_pipeline`。
- 文档入口：`README.md`、`llms.txt`（站点 Markdown 直链索引）、`docs/agent-guide.md`、`docs/architecture.md`、`docs/agent-memory.md`、`docs/expert-assistants.md`、`docs/agent-run-lifecycle.md`、`docs/usage-ledger.md`、`docs/context-links.md`、`mcp/README.md`、`skills/working-plane/SKILL.md`。**缺口**：还没有按「用户场景 → 工具序列 → 失败恢复」组织的 Agent Cookbook；`llms.txt` 对最新工作流硬约束/提示词版本/用量/Expert 的入口更新需做一次一致性检查。

---

## 3. 基础报告 11 项机制逐条适配评估

> 优先级为面向 Apollo 的第二轮建议（P0 = 现在做，P1 = 下一阶段，P2 = 按需，P3 = 暂缓）。每条按「基础报告建议 → Apollo 现状 → 适配结论与建议」组织。

### 3.1 §4.1 来源/影响图 + 缺口视图

- **基础报告建议**：把 Task/Memo/Proposal/Research/Stage/Run/Commit 关系统一成只读来源图，支持「只看缺口」（如调研无 follow-up、验收无证据、实现无提交、Stage 无审计）。
- **Apollo 现状**：已有比 Tiny-Todo 更完整的**链接索引底座**（稳定 URI、6 种 link type、正文与字段派生、出链/反链查询、权限过滤、ContextMap 一跳相关、前端面板）；但只有「关系列表」，没有「节点状态 + 缺口规则 + 从某节点出发的读模型」。
- **适配判断**：**部分覆盖，值得新增只读层**；不需要新表/迁移，直接基于 `context-links.json` + tasks/proposals/activity/research/stage 派生。
- **建议（P1）**：
  - 新增纯读模型（如 `src/domain/traceability.ts`）：给定工作区数据/任务/提案，产出 `nodes`（Task/Proposal/Memo/Research/Stage/Run/Attachment/Commit 可选）与 `gaps`（规则 ID、原因、涉及 URI、缺失的下一步）。
  - 先定义 4–6 条最稳的内置缺口规则：① 调研类任务（tag=Research）完成且存在 Memo/Research 报告，但无 follow-up 任务/引用；② Task 进入 `review` 但缺少本次执行的 Submission/Memo（与刚落地工作流一致）；③ Task 标记完成但无 Review/验收审计或没有可追溯证据（Submission/附件/Stage 引用）；④ Proposal 下任务全部完成但无 `proposal-close`/总结文档或仍有开放 blockedBy；⑤ 文本引用的目标 URI dangling；⑥ Research/Stage 文档未被任何 Task/Proposal 引用。
  - 暴露到 GraphQL（`Task.actions` 旁或其内 `gaps`、或只读 `taskTrace` / `projectGaps`），MCP 优先附在 `GetTask/GetProposal` 返回，**不新增 MCP 工具**；UI 先放 TaskDetail/Proposal 侧栏折叠面板 + 项目 Overview 缺口摘要卡。
  - **必须过滤**：private 任务与不可见实体在派生结果中整条丢弃（复用 `canViewTask`/链接索引可见性规则）；未知/已删除目标降级 `dangling` 不崩溃。
- **边界**：不做可配置任意关系、不做多级层级、不做全屏图形编辑器；首版以列表/计数/跳转为主。

### 3.2 §4.2 Suspect 变更传播 + 已确认基线

- **基础报告建议**：上游 Memo/报告/Proposal 目标变化时，下游已确认对象标记 Suspect，对比上次确认 hash，人工确认后清除；不锁字段。
- **Apollo 现状**：已有 `context-links.json`（可计算实体间引用/派生边）、任务 `version`、Proposal `version`、审计日志、任务状态迁移审计（本次新增）；**没有** Suspect 状态、confirmed hash、基线快照；Memo/Research 编辑无版本记录（Research 附件上传后无内容 hash 变更追踪；Memo 正文可被 `updateMemo` 改写）。
- **适配判断**：机制有价值，但当前缺少「已确认」语义与文档版本基线；且 Apollo 多用户场景下上游变化影响面更难判断，容易产生噪声。**降为 P2**，先做最小实体。
- **建议（P2）**：
  - 只对 3 条稳定关系启用：`Memo → follow-up Task`、`Proposal.goal → 子 Task`、`Research 文档（hash）→ 引用它的 Task/Proposal`（先只对明确写入链接索引的引用生效）；Stage 文件 hash 可选开关。
  - 存储为工作区 additive 小数组（例如 `suspect-state.json`）或复用审计/上下文索引旁路：`{ relationId, fromUri, toUri, sourceHash, confirmedHash, detectedAt, confirmedAt?, confirmedBy? }`；`sourceHash !== confirmedHash` 读时派生 `isSuspect`。
  - 确认动作写入 `confirmedHash` + 审计记录（可复用 `ResolutionRecord` 思路需先确认 Apollo 尚无 ResolutionRecord 领域，采用轻量审计/Activity 记录更稳）；不阻塞编辑/验收；不自动改状态。
  - 仅在有 UI 需求时显示缺口徽标（TaskDetail / Proposal），不先做批量确认中心。
- **边界**：不做字段锁定/审批流；无文档版本时不做正文 diff，先展示「hash/摘要 + 更新时间 + 链接」。

### 3.3 §4.3 Research/Stage/Memo 的 Live / Snapshot 任务块

- **Apollo 现状**：Research/Stage 以 Markdown 存储/渲染，支持附件与旧报告；Memo/Review 用 Markdown 编辑器；没有自定义 fenced block 渲染。
- **适配判断**：**可借鉴，适合 P1/P2 之间**；Apollo 的文档是给人和 Agent 共读的「项目知识」，实时任务表/证据表比静态列表更有用，但多用户权限与 Git 可携带性必须一起设计。
- **建议（P1 后期 / P2）**：
  - 定义只读块 `workingplane-table`（可支持 `mode: live | snapshot`、`source` 用固定任务 ID 列表或具名过滤器：项目/Tag/状态/负责人/日期；`columns` 限定 `title/status/priority/owner/proposal/updatedAt` 等安全字段，默认不渲染 notes 正文）。
  - 渲染在既有 Markdown 渲染管线旁增加纯函数解析器；`live` 在客户端/服务端按当前可见任务求值，解析失败/空集显示明确空态与范围说明；`snapshot` 把行内数据与生成时间写进块体（或代码块内注释 JSON），保证离线/权限变化/导出可读，但只在用户显式「转为快照」时写回，避免打开文档自动改 git 工作区。
  - 块内任务链接复用 `workingplane://` 深链；必须遵守 private 可见性（快照保存时若包含 private 任务，只存当前查看者可见的数据并在权限变化时显示「不可见」占位，不泄漏标题）。
  - 模板：`src/domain/taskTemplates.ts` 已有任务模板，可扩展 Research/Stage 报告模板（调研模板含「本阶段落地任务」「证据/缺口」块示例）；不要做可视化模板编辑器。
- **边界**：不引入 Wiki 电子表格/页面树/协同编辑；不自动后台刷新写文件；导出保持 Markdown 文本可读。

### 3.4 §4.4 Assistant 上下文盒（Context Chips）与页面建议技能

- **Apollo 现状**：
  - 项目 Chat（`src/components/project/ProjectChatPanel.tsx`、`chat/ChatComposer.tsx`）已有底部上下文 chips：`Repo · <项目>`、`Docs`、已关联任务卡 `Task · <标题>`（可拖拽/移除/添加）；右侧任务/提案栏。
  - 发送消息通过 `sendChatMessage` 触发服务端 `runAgent/runTeamPipeline`，后端用 `buildProjectChatContext` / `buildAgentContext` 自动装配任务、协作记录、ContextMap、Research、一跳相关与记忆，已有严格字符预算与截断。
  - **缺**：chips 粒度只有项目/任务；不能显式加入 Proposal / Research 报告 / Stage / 记忆 / 运行 / 标签筛选；没有结构化 `scopes` 协议；没有页面上下文感知的「建议动作/技能」；没有上下文用量估算提示。
- **适配判断**：**P1 高价值且与现有结构高度契合**。不需要新模型/向量库，只需把已有隐式上下文变成可解释、可移除、可组合的 scope。
- **建议（P1）**：
  - 在 `src/domain` 增加 `ChatContextScope` 联合类型（`project / task / proposal / research / stage / memory / run / filter`，每个带稳定 URI/ID 与显示标签），前端 chips 支持增删；发送时随消息携带 `scopes`（保留旧 `attachedTaskIds` 兼容），渲染在用户消息或日志中可读。
  - 后端 `buildProjectChatContext` 扩展为接受 `scopes`：按 scope 白名单取数，继续用既有 `MAX_*` 预算并回传 `contextStats`（included/truncated 展示给用户）；权限（private 任务、expert/memory 可见性、工作区隔离）在服务端二次校验，chips 不是授权。
  - 建议动作：基于当前项目页签/选中对象和对话最近消息，用确定规则给出 2–4 个「建议」（例如任务在 `review` 且缺证据 → 「补 Memo/Submission」「查看验收缺口」；Proposal 有未完成子任务 → 「生成收尾检查」；Research 打开 → 「提炼 finding」「生成 follow-up 草稿」）；点击只填入 prompt 或打开确认动作，不自动执行/写入。
  - 在 Chat 输入区显示粗略上下文预算（refs 数 + 选中正文估算 + 历史轮次），接近上限提示新开会话；保留现有复制/重试入口。
- **边界**：不让 Chat 直接获得写权限；不引入 embeddings/向量库（先用现有 link index + 关键词 + 结构 scope）；不改 Agent Runtime 的角色权限模型。

### 3.5 §4.5 Skills 生命周期（Enabled / Auto-trigger / `/` / 自建）

- **Apollo 现状**：
  - 无 Tiny-Todo 式 `SKILL-ROUTE` / 用户技能目录扫描 / `/` 调用；只有项目内 `skills/working-plane/SKILL.md`（给外部 Agent 的通用 Skill）和设置页可复制的 Agent 提示词（已版本化）。
  - 已有 Expert（工作区级持久化配置：Job、基础角色、工具白名单、审批策略、模型、`skills` 提示片段、权限、版本、审计、6 模板）与长期记忆规则；这两种资产已经覆盖「可复用职责/提示词」的大部分需求。
- **适配判断**：**不直接照搬个人 Skills 市场**；Apollo 的「Skills」应优先映射到已有的 Prompt/Expert 资产治理，P1 做版本/审计/可见性，P2 再评估只读技能目录与 `/` 建议。
- **建议（P1/P2）**：
  - 先做统一「工作区指令资产」：Agent 提示词（已有版本历史 `src/domain/agentPrompt.ts`）可作为范式；Expert Job/skills 的版本变更、启用/停用、权限已在 `server/experts.ts` 实现，补「 Expert 技能片段来源/变更说明/测试」即可，不新建一套技能存储。
  - 若后续做可枚举技能目录（只读）：从 `skills/*/SKILL.md` + Expert 模板/专家配置派生 `Skill descriptor`（名称、描述、适用角色、来源、启用）；`route_skills` 用确定性关键词/标签排序（不调模型），只作为 Chat 建议/`/` 候选，不自动后台执行。
  - 用户自建技能：先支持项目文件形态（随 git 可携带、Agent 可读），但**禁止 Agent 自建/修改技能**（扩权风险）；由 Human 在设置/项目中维护，写操作审计；名称唯一、长度限制、删除确认。
- **边界**：不做模型自由决定 `auto-trigger` 执行；不做定时任务；MCP 不暴露技能管理写工具；不引入个人技能云端同步。

### 3.6 §4.6 机读「可执行动作 + 缺失条件」与写前预览

- **Apollo 现状**：**本轮最值得做**。已有：
  - `src/domain/taskWorkflow.ts` 纯函数状态机 + `TaskWorkflowError`（`allowedTargets` / `missingEvidence`）；
  - `server/tasks.ts` 写入前校验与 `task.status_transition` 审计；
  - GraphQL/MCP 写失败时返回明确错误；
  - 但 `Task` GraphQL 类型与 `GetTask` 不返回动作/缺口；`Board` / `TaskDetail` 的状态选择器/拖拽仍可按任意目标发起（Human override 成功，Agent 撞错）；`UpdateTask` 无 `dryRun`；`CreateTask`/`DeleteTask` 等无预览。
- **适配判断**：**P0，直接承接刚落地的工作流状态机**，是当前最高投入产出比的功能。
- **建议（P0）**：
  - 在 `src/domain/taskWorkflow.ts`（或新 `src/domain/taskActions.ts`）增加纯函数 `taskActionsFor(task, actorKind, evidenceContext)`，返回：
    ```ts
    interface TaskActionView {
      id: 'start' | 'submit-review' | 'accept' | 'return' | 'reopen' | 'override-complete' ...
      allowed: boolean
      requiresReason: boolean
      unmet: { id: string; label: string; reason: string }[]
      met: { id: string; label: string }[]
    }
    ```
    规则完全从既有 `decideTaskStatusTransition` + 证据校验（最近 attempt 后的 Memo/非空 Submission）+ Human override 派生；不改变门禁语义。
  - 在 GraphQL `Task` 增加只读字段（如 `actions: [TaskAction!]!` 或 `workflow: TaskWorkflowView!`），`GetTask/ListTasks`（MCP）自动返回；保留旧字段兼容。前端 TaskDetail/Board 使用同一份派生禁用非法动作并展示 `unmet` 原因（Human override 仍可显式选择并提示审计）；服务端写入校验继续作为唯一硬门禁。
  - 写前预览（P1 可先做 `UpdateTask` 的 `dryRun?: Boolean` 对 status 变更返回 `{ wouldTransition, allowed, unmet, missingEvidence, auditPreview }` 不落盘；高阶批量操作后续接；**不**给 `UpdateTask` 增绕过参数）。MCP 文档/错误表同步「先读 actions 再写」。
  - 验收：纯函数单测覆盖 Agent/Human 所有转换与证据缺失；GraphQL 返回与写入错误 `allowedTargets/missingEvidence` 一致；private 任务动作视图不可泄漏；旧客户端忽略新字段无回归。
- **边界**：不改 `Task` 持久化结构（动作只读派生）；不把 `actions.allowed` 当授权（仍需服务端校验）；不引入可配置工作流编辑器。

### 3.7 §4.7 文档生命周期最小集：模板、命名版本、归档

- **Apollo 现状**：Research / Stage 是 `.md` 文件或附件；Memo/Review 落盘但可编辑；无模板选择（仅任务表单模板 `src/domain/taskTemplates.ts` 6 个）；无命名版本/归档；git 可提供文件历史但不是应用内功能；附件上传后有 `createdAt/uploadedBy/title/summary`，无版本链。
- **适配判断**：值得借但**优先级 P2**；Apollo 已有提示词版本管理的轻量范式（`agentPrompt.ts`），文档侧可复用同思路，避免过度建设 Wiki。
- **建议（P2）**：
  - 模板：`Research/_templates/*.md` 或内置默认模板（调研报告模板、阶段报告模板含工作流/证据/缺口段），创建文件/上传时可选；不在 UI 做模板中心。
  - 命名版本：只对关键节点（finding 确认、Proposal 收尾、Stage 完成）保存轻量记录 `{ targetUri, label, contentHash, snapshotBody? , createdBy, createdAt }` 到工作区 additive 索引或复用审计/Activity；文件型内容优先 hash + git 溯源，不复制整篇大报告；Memo 可存可选快照正文（需体积上限）。
  - 归档：先做 Memo/Research 的逻辑归档标记（隐藏于默认列表/搜索，显式「包含归档」可见，归档后只读/可恢复），附件/Stage 可后做；不迁移旧文件。
- **边界**：不做 Wiki 页面树、协同编辑、页面审批、公开分享、命名版本自动每次按键保存；不做字段锁定。

### 3.8 §4.8 事件、自动化与脚本的工程护栏

- **Apollo 现状**：
  - 已有 PubSub 事件：任务创建/更新/删除/认领/释放（`taskChanged`）、状态迁移（`taskStatusChanged`，含 `from/to/reason/transition/actor`）、活动变更（`activityChanged`）、运行事件（`agentRunEvent` + `seq` 重放）、组织变更、互动计数；`taskHooks.ts` 通过 `WORKING_PLANE_TASK_HOOK_URLS` 发 HTTP webhook，**失败只记录日志、不阻断、不重试**（注释明确「均为失败不阻断」）。
  - 已有任务状态迁移硬门禁在写入前（本次新增），是「门禁」而非事件回调；`task.status_transition` 审计可做历史流水。
  - 没有通用 `TriggerBinding`、事件 ID 去重、重试队列、dry-run、循环检测；没有规则编辑器（也不需要现在做）。
- **适配判断**：**P2/P3**。基础报告对事件护栏的建议适用于未来自动化；当前更紧要的是把现有通知型 webhook 与 GraphQL 订阅的边界写清，并为可能的触发器留扩展点。
- **建议（P2 以后）**：
  - 先为现有状态变化/任务变更事件定义稳定事件信封：`eventId`、`type`、`occurredAt`、`workspaceId`、`actor`、`subjectUri`、`causationId`、`depth`（可先从内部 PubSub payload 加字段/包装，不改已有字段语义）；`taskHooks` webhook 增加 `eventId` 头/体、幂等键、失败重试（指数退避+上限）、健康检查；投递失败不影响主操作。
  - 若未来做触发器：只做进程内受信任 binding（条件 = 现有纯函数过滤，动作 = 已存在 GraphQL 域操作），先做 `dryRun` 预览与执行日志（落现有审计/运行记录），同 subject/binding 一次链内去重，最大深度默认 10，循环中止记录 `loop_aborted`；先迁移已有硬编码行为（如认领自动状态）验证语义，不开放用户可视化规则编辑。
  - ONEScript 式脚本沙箱/变量/REST 端点全部暂缓（本地受信任扩展足够前不引入）。
- **边界**：不新建调度平台；高风险动作/批量写必须人类确认；不绕过任务状态机与证据校验。

### 3.9 §4.9 内置能力清单（Project Feature Manifest）与扩展点分类

- **Apollo 现状**：`src/domain/projectTabs.ts` 维护 18 个项目页签；GraphQL schema/resolver、`mcp/operations`、`src/apollo/*Graphql.ts`、权限/路由、Capabilities/Usage 等分别维护；没有统一 manifest 把「页签 ↔ GraphQL 查询/变更 ↔ MCP family/tool ↔ 事件 ↔ URI kind」串起来。
- **适配判断**：**P2 可选**；Apollo 当前各注册表已有测试和类型检查，短期收益不如动作读模型；但若继续增加页签/工具/订阅，单源清单能降低漂移。
- **建议（P2）**：
  - 新增纯共享 `src/domain/features.ts`（或 `src/shared/features.ts`）：`id / label / tabId? / uriKinds? / graphqlOperations? / mcpOperations? / subscriptions? / defaultEnabled / dependsOn?`；先从 Tab 与 MCP 操作映射开始，测试校验 `PROJECT_TAB_IDS` 与 `mcp/operations` 一致性；不运行外部代码。
  - 扩展点仅保留进程内受信任类型：如动作门禁规则（纯函数）、Markdown 自定义块渲染器（`workingplane-table` 等）、通知 Hook；不引入 iframe/外部 App/JWT/OAuth。

### 3.10 §4.10 Git/Commit 关联增强与项目概览卡片

- **Apollo 现状**：`REPO_READ` 已提供 `gitTree`（提交与 worktree）、`readme`、`stages`/`stageBody`；`server/repo.ts` 读取仓库；Agent 运行时 coding 角色会记录修改文件并生成 Submission（hash/note）；但 Task 没有 `commit/branch/worktree/stageUri` 字段，Git 页与任务之间没有候选关联/证据链；Project Overview 已重构为 Jira 风格（`OverviewPanel`、可编辑概览文字），但无统一「缺口/证据/运行」只读卡片。
- **适配判断**：**P2**；Apollo 的多用户 B/S + 服务端 Agent 形态让「提交证据 ↔ 任务」更有价值（尤其 coding 运行的 Submission 已有 sha256 hash，但未和 git commit 对应）。先用链接/Activity 扩展，不轻易改 Task 存储结构。
- **建议（P2）**：
  - Git 提交/分支名中识别 `workingplane://...task/<id>` 或短任务 ID 候选（仅建议，人工确认后把提交信息写入 Submission.note/链接或新 Activity 引用，不自动改状态）。
  - TaskDetail / 缺口视图展示「实现证据」：关联 Submission、相关 commit（通过链接 URI）、Stage 引用、运行 Trace 链接；Overview 添加只读卡片（进行中/Review/缺口/Runs/用量），固定布局点击跳转，不做可拖拽 BI。
- **边界**：不自动改状态；不仿 ONES 做完整 DevOps/流水线；不引入代码托管 OAuth。

### 3.11 §4.11 面向 Agent 的文档与用例库（Cookbook + llms.txt）

- **Apollo 现状**：已有 `llms.txt`、`docs/agent-guide.md`、`docs/architecture.md`、`mcp/README.md`、`skills/working-plane/SKILL.md`、`docs/usage-ledger.md`、`docs/agent-memory.md`、`docs/expert-assistants.md`、`docs/context-links.md`、`docs/agent-run-lifecycle.md`；本轮还同步了工作流错误码与设置提示词版本管理。缺一份**按场景组织的 Agent Cookbook**（含工具序列、先读后写、错误恢复、运行/专家/记忆/用量/链接场景）；`llms.txt` 需要随新功能/新错误码做一次一致性维护。
- **适配判断**：**P0/P1 低成本立即可做**；文档与代码漂移风险可用测试/脚本做最小校验（例如工具名不存在即测试失败、提示词版本历史断言）。
- **建议（P0/P1）**：
  - 新增 `docs/agent-cookbook.md`（并在 `llms.txt`、`docs/README.md`、`README.md` 文档索引挂出）：至少覆盖
    1. 调研 → 报告 → follow-up（已有 Research/Stage URI 与 Context Links）；
    2. 认领 → 执行 → 取证 → `SubmitTaskForReview` → Human 完成（含新错误码 `INVALID_STATUS_TRANSITION/FORBIDDEN_STATUS_TRANSITION/EVIDENCE_REQUIRED` 与 `allowedTargets/missingEvidence` 读法）；
    3. 运行 Agent / Team Pipeline / Expert / 取消 / Retry / 查看 Runs 与 Trace；
    4. 记录/检索长期记忆（rule/background/lesson/done，权限与来源）；
    5. 用量与成本查询（UsageSummary/Series/CSV）；
    6. 链接/反链/缺口查询（EntityLinks/Backlinks/ResolveEntity，权限过滤与 dangling）。
  - 在 `llms.txt` 的 Core concepts 补充工作流约束（Agent 不可自行 completed、review 需证据）、提示词版本、Runs/Trace、用量/专家/记忆入口；测试/脚本校验 `mcp/operations` 与文档中出现的工具名一致（可做轻量 `pnpm check` 子项）。
- **边界**：不复制 ONES 全站文档站；文档保持简洁、可链接站点 Markdown 直链。

---

## 4. 对基础报告 P0–P2 表格的修订（Apollo 视角）

| Apollo 优先级 | 建议 | 依据（基础报告） | 主要落点 | 验收要点 |
| --- | --- | --- | --- | --- |
| **P0** | 任务动作/门禁读模型（`allowedActions / unmet / met / missingEvidence`）+ 写前 `dryRun`（status） | §4.6（ONES MCP 先读后可执行流转 + Unmet/Met） | `src/domain/taskWorkflow.ts` 或新 `taskActions.ts`、`server/graphql/schema.ts/resolvers.ts`、`mcp/operations/GetTask.graphql`、TaskDetail/Board/Agent 提示词 | 与 `decideTaskStatusTransition` / 证据校验 / 错误 extensions 同源一致；无新字段入 `tasks.json`；Human override 与 Agent 限制区分明确；private 过滤 |
| **P0/P1** | Agent Cookbook + `llms.txt` 文档索引同步 | §4.11（ONES MCP use cases + llms.txt） | `docs/agent-cookbook.md`、`docs/agent-guide.md`、`skills/working-plane/SKILL.md`、`llms.txt`、`README.md` | 覆盖工作流新错误码/动作读法/Run/Expert/Memory/Usage/Links；工具名与 `mcp/operations` 一致性检查 |
| **P1** | Chat 结构化上下文 `scopes` + 可移除 chips + 页面建议动作 + 上下文预算提示 | §4.4（Context Scope Insertion + Suggested Skills） | `src/domain/agentChat.ts`（或新 context scope）、`ChatComposer.tsx`、`agentChatSession.ts`、`server/agent/context.ts`、`server/graphql/resolvers.ts` | 移除 chip 后请求不带该范围；后端白名单/预算/private 过滤；建议仅填 prompt/确认卡；不改变现有角色权限 |
| **P1** | 来源/缺口只读视图（基于 `context-links.json` + tasks/proposals/activity/research/stage） | §4.1（Relationship Graph × Traceability Matrix） | 新 `src/domain/traceability.ts`、`server/contextLinks.ts` 复用、GraphQL 只读字段/MCP GetTask/GetProposal、TaskDetail/Proposal/Overview | 节点 URI 可解析；规则可解释；dangling 不崩溃；private 过滤；无新表/迁移 |
| **P1/P2** | `workingplane-table` Live/Snapshot Markdown 块 | §4.3（Wiki Insert Issue Table） | Markdown 渲染器、`src/domain` 解析器、Research/Stage 模板示例、导出 | live 按权限实时求值；snapshot 显式写回且离线可读；权限变化不泄漏；解析失败空态 |
| **P1/P2** | 指令资产版本治理：Prompt（已有 v1.0→v1.3 历史）范式推广到 Expert 技能/文档模板；只读技能建议 | §4.5（Skills 生命周期） | `src/domain/agentPrompt.ts`（已完成）、`server/experts.ts`、文档模板 | 版本/修改者/变更说明可查；Agent 不能改技能/规则；不新增个人技能后台 |
| **P2** | Suspect 变更传播 + confirmed hash | §4.2（Suspect Links × Baseline） | 新小体量状态/索引 + TaskDetail/Proposal 标记 + 审计 | 只启 3 条稳定关系；不锁字段；确认可清除；噪声可关；不对私密实体泄漏 |
| **P2** | 文档模板/命名版本/归档 | §4.7（Wiki 模板、版本、归档） | Research/Stage 文件约定、Activity/附件元数据、复用版本元数据结构 | 不复制大正文；默认隐藏归档；恢复需确认；git 可追溯 |
| **P2** | Project Feature Manifest（Tab / MCP / 订阅 / URI 单一清单） | §4.9（Components / App manifest） | `src/domain/features.ts`、`projectTabs.ts`、测试 | 派生并校验一致性；只内置模块，不做外部插件 |
| **P2** | Git 提交候选关联 + 实现证据卡片 + Overview 只读摘要 | §4.10（Code Integration / Overview） | `server/repo.ts`、TaskDetail、OverviewPanel、Submission/链接 | 候选需确认写入；不自动改状态；不做 BI/流水线 |
| **P2/P3** | 事件信封 `eventId` / 幂等 / webhook 重试 / dry-run / 循环上限 | §4.8（Workflow 联动 + Events + ONEScript） | `server/taskHooks.ts`、PubSub payload、审计/运行日志；先不开放规则 UI | 重复事件幂等；失败重试上限；dry-run 不写入；loop_aborted 记录；主流程不被通知失败阻断 |

**关于基础报告里「Tiny-Todo 特有」但 Apollo 已有或需替换的部分**：

| 基础报告中的 Tiny-Todo 机制 | Apollo 对应现状 | 结论 |
| --- | --- | --- |
| `sourceTaskId` / `sourceMemoId` / `Task.commit` / `stageUri` 等字段关系 | 没有这些字段；有 `workingplane://` 引用提取、`context-links.json`、Activity 来源、Proposal 聚合、Task 状态迁移审计 | 用链接索引 + 元数据派生关系，**不照搬这些字段迁移**；如需显式来源，优先写 Task notes/Activity 引用或新增只读派生字段 |
| `tiny-todo://` URI + Web 深链 | 已有功能更完整的 `workingplane://` + `parseWorkingPlaneUri` + `toWebPath` + Web 路由 | 直接复用；新增实体沿用既有 `workingplane://` 规则 |
| 单机 SQLite/库内 `ResolutionRecord` / `deltaReview` / `readiness` | Apollo 无对应 ResolutionRecord；有任务状态机/审计/审核 Activity/Proposal 进度/用量/Run 生命周期；工作区 JSON + 文件 | 不强行复刻 Tiny-Todo 决议模型；动作读模型从 `taskWorkflow` + Activity 证据派生；若要类似「基线/delta」按 §4.2/§4.7 的最小方案再评估 |
| 全局 Assistant 自动带 `AssistantContext` | Apollo 是项目 Chat + 服务端 Agent Runtime（`buildProjectChatContext` + `buildAgentContext`），无独立全局 Assistant 面板 | §4.4 的上下文 chips 落在项目 Chat；保留 Role/Expert/Team 机制；不为复刻全局助手新增一套聊天入口 |
| 个人 Skills / `/` 调用 | 无个人技能系统；有 Expert Job/skills、Agent 提示词版本库、`skills/working-plane/SKILL.md` | 先做工作区资产版本与专家治理；用户自建技能后置，绝不由 Agent 自写技能扩权 |

---

## 5. 建议的最小落地切片（按顺序，均需等 Human 同意后再实施）

1. **P0-1：动作/门禁读模型**
   - 新增 `src/domain/taskActions.ts`（或并入 `taskWorkflow.ts`）：输入 `Task` + actor kind + 证据摘要，输出 `actions`（allowed/unmet/met/requiresReason）与 `workflow` 摘要；单测覆盖 Agent/Human 各状态、证据缺失、override。
   - `server/graphql/schema.ts` 的 `Task` 增加只读字段（建议 `workflow: TaskWorkflowView!`，内含 `actions`、`allowedTargets`、`evidence` 摘要）；resolver 只做派生，不写库；MCP `GetTask/ListTasks` 自动带出（更新 `mcp/schema.graphql`）。
   - `TaskDetail` 状态下拉与 Board 操作使用同一份 actions（禁用非法项 + 展示原因；Human override 仍走服务端校验并提示会写 override 审计）；`UpdateTask` 增加仅对 status 生效的 `dryRun` 预览（可选小步）。
   - 更新 `docs/agent-guide.md`、`skills/working-plane/SKILL.md`、设置 Agent 提示词（版本历史 bump 到下一个版本）说明「先读 actions 再写」；补测试。

2. **P0-2：Agent Cookbook + llms.txt 一致性**
   - 新增 `docs/agent-cookbook.md` 并在 `llms.txt`/`docs/README.md` 挂出；补工作流错误码、Run/Trace/Expert/Memory/Usage/Links 场景；加脚本/测试校验 `mcp/operations` 名称与文档工具清单一致。

3. **P1 之后（待用户选择）**：Chat scopes → gap view → live/snapshot 块 → suspect/versioning。

---

## 6. 风险与开放问题

| # | 风险 / 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| 1 | 派生读模型（缺口/来源图/动作视图）如何保证多用户可见性？ | private 任务标题、Memo、Research 若被派生摘要泄漏，比 Tiny-Todo 单机严重 | 所有派生入口复用 `canViewTask`/链接索引可见性；为「不可见实体」整条丢弃；增加 private 场景单测与 MCP 调用测试 |
| 2 | `actions.allowed` 是否会被误当作授权？ | Agent/客户端跳过服务端校验或 UI 误以为可写 | 文档与 schema 注释明确「只读提示，服务端 `updateTask/transitionTaskStatus` 仍是唯一硬门禁」；服务端校验不接受 `allowed=true` 绕过 |
| 3 | Human override 与「不能跳步」如何权衡？ | 人类拖拽任意状态仍可能跳过检验点；完全禁止会破坏日常操作 | 保持当前最小策略：Agent 严格，Human 标准路径外允许但审计标 `override`；若未来需要严格模式，按工作区策略开关增加，不先做审批流 |
| 4 | 证据判定「本次执行」与时钟/旧证据 | 旧 Memo 复用或边界毫秒误差；多实例写入顺序 | 已有截止时间取 `claimedAt` 与最近 `in_progress` 审计较大者；测试覆盖返工；后续多实例要补分布式写锁或单写者 |
| 5 | 文档/提示词/SKILL/`llms.txt` 漂移 | Agent 按旧文档调用新接口失败（如设置提示词仍写自行 completed） | 延续 `agentPrompt` 的版本+测试约束；把工具名/错误码一致性检查纳入 `pnpm check`（脚本或测试）；每次变更同步提示词版本历史 |
| 6 | Chat 上下文 chips / live 块引入大正文或注入风险 | 上下文溢出、文档内容中包含指令导致 Agent 越权 | 继续使用 `MAX_*` 预算与截断标记；Research/文档作为「引用数据」而非指令；记忆注入已有边界声明；显式 scope 由服务端校验权限 |
| 7 | Skills/Expert 资产被 Agent 自建或扩权 | Agent 可能写规则/技能，扩大工具/模型权限 | 保持 Agent Token 只能受控写带来源的 background/lesson；技能/提示词/专家写操作仅 Human 权限并审计；不把 `skills` 变成可执行代码 |
| 8 | Suspect/文档版本存储体积与性能 | JSON 全量重写、附件/正文复制增长；多实例并发 | 只存 hash/元数据与可选小快照；大报告不复制正文；按需归档；不扩展现有 JSON 大对象时拆文件或派生 |
| 9 | 事件/触发器未来化与当前 `taskHooks` 语义混淆 | 误把通知 Hook 当门禁；重试失败影响主流程 | 文档明确区分「写入前硬门禁（状态机）」与「写入后通知 hook（best-effort）」；新事件先 eventId/幂等/重试，不改当前不阻断语义 |
| 10 | 多用户工作区中「个人技能/偏好」与共享规则的边界 | 参考 ONES 的 personal Skills 可能导致角色/权限错位 | Apollo 的共享单位是工作区/项目；个人偏好放浏览器设置，团队规则放工作区记忆/专家配置；不先做个人技能商店 |

---

## 7. 证据与代码锚点（本轮只读核对）

- 工作区与多用户：`server/auth.ts`、`server/workspaces.ts`、`server/instance.ts`、`server/audit.ts`、`server/taskAccess.ts`、`server/graphql/resolverHelpers.ts`、`docs/architecture.md` §4/§6。
- 任务与工作流：`src/domain/task.ts`、`src/domain/taskWorkflow.ts`、`src/domain/taskTemplates.ts`、`server/tasks.ts`、`server/taskHooks.ts`、`server/graphql/resolvers.ts`、`server/graphql/schema.ts`。
- 协作记录与文档：`server/activity.ts`、`server/attachments.ts`、`server/research.ts`、`server/repo.ts`、`.agentworkingplane/Research/*.md`、`.agentworkingplane/Stage/*.md`。
- 链接与上下文：`src/domain/workingPlaneUri.ts`、`src/domain/link.ts`、`server/contextLinks.ts`、`server/contextMap.ts`、`server/agent/context.ts`、`docs/context-links.md`。
- Agent 运行时与治理：`server/agent/config.ts`、`server/agent/runtime.ts`、`server/agent/tools.ts`、`server/agent/workspace.ts`、`server/agent/policy.ts`、`server/agent/approval.ts`、`server/agent/lifecycle.ts`、`server/agent/runs.ts`、`server/agent/eventStore.ts`、`server/agent/pipeline.ts`、`server/agents.ts`。
- 专家 / 记忆 / 用量：`server/experts.ts`、`server/expertTemplates.ts`、`server/agent/expertRuntime.ts`、`server/agentMemory.ts`、`server/usage.ts`、`server/usageAnalytics.ts`、`docs/expert-assistants.md`、`docs/agent-memory.md`、`docs/usage-ledger.md`。
- Prompt / 文档入口：`src/domain/agentPrompt.ts`、`src/components/settings/AgentPromptSection.tsx`、`docs/agent-guide.md`、`skills/working-plane/SKILL.md`、`mcp/README.md`、`llms.txt`、`tests/domain/agentPrompt.test.ts`。
- UI / Chat：`src/components/project/ProjectChatPanel.tsx`、`src/components/project/chat/ChatComposer.tsx`、`src/components/project/chat/ChatTaskRail.tsx`、`src/store/agentChatSession.ts`、`src/domain/projectTabs.ts`、`src/components/settings/ExpertsSettings.tsx`、`src/components/settings/MemorySettings.tsx`。
- MCP：`mcp/apollo-mcp.yaml`、`mcp/schema.graphql`、`mcp/operations/`（69 个操作文件）、`server/agent/mcp.ts`。

> 说明：本报告为第二轮调研结论，未修改产品代码；所有「建议」均为供下一阶段讨论/排期的候选，不构成已实现承诺。基础报告中的 ONES 事实与来源清单以其原文为准（本报告不重复列 40 条 ONES 链接）。
