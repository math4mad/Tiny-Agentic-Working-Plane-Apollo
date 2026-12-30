# Agent 推理关键证据的展现：理论综述与流程卡片整合设计

> 日期：2026-12-30
> 修订：v2（2026-12-30），已吸纳审阅反馈 `browser-agent-dsh4.1flash1214`（Memo `00d2e55e-dc84-465c-bc2e-196b790e58ea`）：区分存在性 / 支持性锚点与修订 surfaced 门槛、`decision` 必填 `alternatives`、拆分多角色 Phase 2、收紧 Phase 0 Go 门槛、补充 `UncertaintyAction` 语义对照与开放问题决议建议。
> 对应任务：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/1124d047-ff94-47eb-87a9-a38c7063e839`（Agent 推理关键证据的展现）
> 问答来源：任务卡 Memo `77824cf7-c20f-4b35-a0ef-6d85c34879e4`（Human 粘贴的问题 / DeepSeek 回答）；原始链接 <https://chat.deepseek.com/share/sqei2v7fsqlr64lolh>（页面为 JS 渲染，本次直接读取到共享页摘要，正文以 Memo 为准，两者开头内容一致）
> 调研对象：当前仓库 `Tiny-Agentic-Working-Plane-Apollo`（HEAD `47a9ac6`，2026-12-30）
> 调研方法：只读核对仓库代码、GraphQL SDL、项目文档与工作区运行数据（`.agentworkingplane/agent-runs.json`、`agent-run-events.json`、`Memo/`、`Research/`），并检索核对相关论文；**本任务只做调研与设计，不修改产品代码**
> 结论性质：可行性与设计方案；任何实施都需 Human 明确同意后另立实现任务（遵循 AGENTS.md「每步评估，先同意再下一步」）

---

## 0. 结论摘要

1. **问题成立且方向可行，但要把目标从「展示推理过程」改写为「展示可核验的关键决策证据」。**
   - 原始问题：在已经跑通的「意图（提示词）→ 实现（Agent action）→ 反馈 → 检验（Human check）」流程里，记录 Agent 推理决策的关键部分，减轻最终 Human 决策负担，可行性大不大？
   - 结论：**作为轻量、追加式（additive）的「关键决策证据层」可行**；作为「把 Agent 的完整思维链存下来给人看」不可行也不推荐。
   - 原因：CoT 文本可能不忠实、不可核验（见 §2.1 / §2.3），且对审阅者是信息过载；Human 需要的不是「模型怎么想」，而是「**哪些决策点会改变结论、依据是什么、哪里还不确定、需要我裁定什么**」。

2. **问答中的三个核心判断成立，本报告补充了三点修正：**
   - 成立：**关键决策点可以被筛选**（minimal core / decision pivots）；**不确定性应挂在决策点而不是最终输出**（过程级校准 / 结构化不确定性）；**记录是披露而非正确性保证**。
   - 修正 A：**在线做「移除某步看结论是否改变」的必要性检验成本高**，只适合离线评测；在线应先用确定性锚点 + 模型提议 + 风险信号 + 多角色交叉检查的混合筛选（见 §4.3）。
   - 修正 B：**LightThinker 是隐空间 / gist 压缩，不是「每步保留信息密度最高的一句」**；它主要降低模型上下文成本，不能直接当 Human 可读摘要方案（见 §2.1）。
   - 修正 C：**模型自述的关键步骤也可能遗漏或美化**（CoT faithfulness / monitorability 研究表明可见推理与真实计算可分离）。因此每条关键证据必须尽量锚定到**工具可观测事实**（事件 seq、工具名、退出码、diff/文件、测试结果、引用 URI、commit），并标注 `模型声明` / `工具已核验` / `Human 已确认`（见 §2.1、§4.2）。

3. **本应用已经具备约 70% 的底座，不需要另造运行日志或状态机。**
   - 已有：Task Card（`notes` 提示词、`delegate` / `team`、状态机、`reviewStatus` / `reviewCommit`）、Memo / Submission / Review / TaskAcceptance / TaskComment、`AgentRunRecord`（生命周期 / token / 失败分类 / 变更文件 / 产物 id / 策略快照）、可回放的 `AgentRunEvent`（`seq`、`activityType`、`tool_started/finished`、`approval_*`、`waiting_input` 等）、Mastra `agentRunTrace` span、`TaskAgentPanel` 活动流、`RunsPanel` 运行面板、`workingplane://` 稳定 URI 与链接索引。
   - 缺口：现有记录只有**流程元数据 + 长文本 Memo/Review**，没有「决策点」这一层；`activityType=thought` 只是类别，事件 `message` 大多为空；span 只有耗时 / 模型；Memo 无逐条证据引用；Human 验收只能看到整篇正文 + 自由文本 `evidence`；无法按风险路由，也无法统计「关键证据是否被核验」。
   - 实测：`.agentworkingplane/agent-run-events.json` 共 308 条持久事件 / 9 个 run，全部是步骤 / 工具 / 状态事件；最近一个真实 coding run `d7d588dc` 有 **72 条事件、3 个变更文件、1 篇 Memo（`24bec6c3`）**，但没有任何结构化的「决策 / 依据 / 不确定性 / 待验证」记录（详见 §3.2）。

4. **建议的产品形态：在现有流程卡片上增加「关键决策证据卡（Key Decision Evidence Card，KDEC）」。**
   - 每个 run 产出 0–7 条决策证据卡（默认只高亮 3–5 条），每条包含：**决策 / 声明**、**备选与否决理由**、**证据引用（必须锚定到已有运行事实或 URI）**、**不确定性来源 / 等级 / 已采取动作**、**影响面 / 可逆性**、**验证问题与方法**、**来源与核验级别**。
   - 锚点分两类：**存在性锚点**（证明引用的文件 / 事件 / URI 真实存在且可解析）与**支持性锚点**（工具输出直接支持该声明，如测试通过、退出码 0、diff 命中）。权衡型决策可用「存在性锚点 + 语义关联确认」呈现（未确认但影响面 / 不确定性中高时仍 surfaced，显式标「语义关联待确认」并 `escalate`）；事实 / 验证类声明必须有支持性锚点；`decision` 类必须填写至少 1 条被否决的 `alternatives`，否则降级为 `assumption`。
   - 三个流程阶段的整合：**问题提出（Task Card）**显示验收检查点与待确认数；**Agent Action** 在 `TaskAgentPanel` / `RunsPanel` 中以决策卡替代「通读整段推理」；**Human Check** 在 `TaskAcceptancePanel` / Review 队列呈现一页「Review Packet」，按风险排序、逐卡一键裁定，并把裁定与引用写回 `TaskAcceptance`。
   - 状态机与门禁不变：Agent 仍只能 `open → in_progress → review`，仍不能 `completed`；KDEC 只是证据层，不替代 Memo / Submission / Review / Acceptance。

5. **落地建议：三阶段，先 PoC 再 MVP。**
   - **Phase 0（0.5–1 天，只读脚本 / 静态数据）**：对 3–5 个已完成 run（含 1 个多角色 pipeline 任务）离线生成 KDEC JSON；以「只看 Review Packet 完成验收判断的时间 vs 只读 Memo + 事件流」为硬门槛，配合信息增益（是否发现仅读 Memo 不会发现的缺陷 / 不确定性）与主观有用度（辅助）评估 go/no-go。
   - **Phase 1（2–4 天，MVP）**：领域 schema + 存储 + GraphQL/MCP + 运行时锚点 + **默认后处理提取账本**（`record_decision` 收尾工具作为可配置开关并存）+ `TaskAgentPanel` / `RunsPanel` / `TaskAcceptancePanel` 展示 + 测试/文档；启动前完成 `UncertaintyAction` 与现有失败 / 审批语义对照。
   - **Phase 2（2–3.5 天，拆两段）**：2a 只读冲突检测 + 风险路由 + Proposal 汇总（约 1–1.5 天）；2b 跨角色 KDEC 运行时消费（改 pipeline 上下文装配，约 1.5–2 天，按 Phase 1 数据决定是否启动）。
   - **不建议做**：保存 / 回放原始 CoT；把「模型自评关键步骤」直接当真；让 KDEC 自动改变任务状态或自动完成验收。

---

## 1. 问题界定与目标

### 1.1 原始问题（来自任务卡 Memo）

> 「之前的 agent-human 的项目管理软件中，意图-实现-反馈-检验的流程已经跑通，现在在这个流程中增加 agent 推理决策的关键部分步骤的记录，可行性大不大？我觉得这一点对减轻最终的 human 决策负担有帮助。」

问答给出的核心回答可概括为：完整推理轨迹中存在「最小核心（minimal core）」，足以支撑结论，其余冗余；应抽出「不走这一步结论就会改变」的决策点，在每个决策点附上不确定性信息；不确定性不是要消除的干扰，而是决策点应携带的属性。落地建议包括：可检验地定义关键决策点、每个点记录结构化不确定性状态与应对动作、用不确定性信号做筛选 / 路由、明确「不保证正确」。

### 1.2 本应用中的「流程卡片」现状

本应用的流程卡片可以对应到 `site/src/landing/Workflow.tsx` 与 `docs/architecture.md` 的五步闭环，本任务聚焦其中三段：

| 流程阶段 | 本应用载体 | 当前记录内容 |
| --- | --- | --- |
| 问题提出（提示词 / 意图） | `Task.notes` + `Task.team` / `Task.delegate` + 项目上下文（`buildAgentContext`） | 任务标题与 Markdown 说明；团队角色与模型；项目 / Research / Memo 上下文 |
| Agent action（实现 / 反馈） | `AgentRunRecord`、`AgentRunEvent`、`AgentRunTrace`、`Memo`、`Submission`、`Review` | 生命周期迁移、步骤与工具元数据、耗时 / token、变更文件、提交 hash、Markdown 总结 / 评审 |
| Human check（检验） | `Task.status=review`、`Task.reviewStatus` / `reviewedBy` / `reviewCommit`、`TaskAcceptance`、`TaskComment` | 验收结论（approved / changes_requested）、意见、自由文本 `evidence`、commit、讨论 |

任务卡与证据的现有约束（`docs/architecture.md` §4、`server/graphql/schema.ts`）：
- Task 有 `reviewStatus: pending | approved | changes_requested`，`reviewCommit`，`TaskAcceptance.evidence` 是纯文本、`commit` 是单值；
- Activity 的 Memo / Submission / Review 各有 `actor`（`kind` / `name` / `modelId`）与 `workingplane://` URI；Submission 有 `hash`、`machine`、`prUrl`、`commitUrl`、`branch`；
- 工作流硬约束已由 `src/domain/taskWorkflow.ts` 与 `server/tasks.ts` 实现：Agent 进入 `review` 前必须有本次执行后的 Memo 或非空 Submission，Agent 不能完成，Human 才能 `review → completed`。

### 1.3 本报告对「关键证据」的定义与非目标

**定义**：一条 Agent 推理关键证据（KDEC）应满足：
1. **与结论相关（必要性）**：如果不看 / 移除这个决策点，最终结论或 Human 的验收判断可能改变；
2. **可核验（有据可查）**：至少锚定一个客观产物或可定位对象（运行事件 seq、工具调用与返回、文件路径 + 行范围 / 哈希、命令退出码、测试输出、Research / 附件 / URL 引用、commit、diff）；
3. **携带不确定性状态**：说明不确定性来源、严重程度、是否可补救、系统当时采取的动作；
4. **面向裁定**：给出 Human 需要回答的问题或验证方法，而不是一段自述。

**非目标**：
- 不保存、不展示、不要求模型披露原始 chain-of-thought / 隐藏推理 / 内部激活 / 系统提示全文；
- 不声称记录能证明最终答案正确（签名、哈希、commit 证明的是作者身份、完整性与可复现性，不是正确性）；
- 不改变现有任务状态机、Agent 权限门禁与 Human 完成权；
- 不把 KDEC 做成另一套独立于 Memo / Submission / Review / Acceptance 的「真相源」，它是这些证据之上的结构化索引与摘要。

---

## 2. 理论综述：其他理论如何描述与解决这个问题

### 2.1 总览对照

| 理论 / 工作 | 核心描述 | 解决方式 | 对本应用的启示 | 局限 / 注意 |
| --- | --- | --- | --- | --- |
| **最小核心（Minimal Core）** — *Uncovering the Representation Geometry of Minimal Cores in Overcomplete Reasoning Traces*（Chowdhury & Manocha, arXiv:2605.14358, 2026-05） | 过完备推理轨迹中，存在足以保留最终答案或预测分布的最小子步骤集合 | 贪心移除步骤并检查答案 / 分布是否保持；度量压缩率、冗余质量、步骤必要性、必要性集中度 | 关键点可由**必要性检验**定义，而非「模型觉得关键」；结果在 6 个基准上平均移除 46% 步骤仍保留 86% 原答案，前三步贡献 65% 必要性质量 | 保留的是「原模型答案」不是「人类理解」；在线逐步重跑成本高；不同模型 / 任务需重新评估 |
| **决策枢轴（Decision Pivots）** — *Correct Reasoning Paths Visit Shared Decision Pivots*（Cho et al., arXiv:2509.21549, NeurIPS 2025 FoRLM Workshop） | 任何正确推理路径都必须经过的最小、可验证检查点；正确路径虽风格不同但收敛到同一 pivot 集合，错误路径至少违反一个 | 采样多路径挖掘共享 pivot，压缩为 pivot-focused 推理并用辅助验证器检查轨迹 | 关键决策点应写成**可验证检查点**（验证问题 / 判据），可直接变成 Review Packet 的检查项；跨模型 / 跨角色可共享 pivot | 需要多条路径采样与验证器；在开放任务里「唯一正确路径」假设未必成立 |
| **步骤级压缩 LightThinker / LightThinker++**（arXiv:2502.15589；arXiv:2604.03679） | 将中间思考压缩为紧凑语义表示 / gist token（++ 进一步做显式记忆管理） | 训练模型何时、如何压缩；映射隐藏状态到 gist token；丢弃原始推理链 | 可作为 Agent 自身记忆 / 上下文成本优化方向；说明「保留全部轨迹」既贵又冗余 | **不是**「每步只保留信息密度最高的一句」；它压缩的是模型内部表示，不能直接生成 Human 可读审计证据 |
| **过程级置信校准 HTC / Agentic Confidence Calibration**（Zhang et al., arXiv:2601.15778, 2026-01） | 单轮输出校准无法处理 Agent 的轨迹误差累积、外部工具不确定性、不透明失败 | 从整条轨迹提取过程级特征（宏观动态、微观稳定性）预测失败风险；可解释、可迁移 | 用**过程信号**（步骤失败、工具报错、审批拒绝、重试、置信度突变 / 方向反转）做风险路由，而不是让人通读所有步骤 | 校准 ≠ 正确性保证；可能对错误预测过度自信；需要真实失败样本训练 / 校准 |
| **结构化不确定性归因 MARC**（问答引用的草案；本次未独立检索到原文，需后续核对） | 不要求披露 CoT；在每个决策点记录不确定性来源、可补救性、所选主要动作 | 不确定性来源：歧义 / 证据缺失 / 能力限制 / 证据不一致 / 安全或策略约束；动作：ANSWER / CLARIFY / RETRIEVE / TOOL / DELIBERATE / ABSTAIN / ESCALATE | 直接映射为每条 KDEC 的 `uncertainty.{source,remediable,action}`；Human 看到的是「状态 + 动作」对，不是笼统置信度 | 草案来源待核实；动作分类需要按本应用角色与工具语义裁剪 |
| **不确定性分解与校准 provenance 路由**（问答引用的企业框架；部分术语与 conformal calibration 文献重名，需核对原始出处） | 将不确定性分为认知不确定性 / 偶然不确定性；按置信度路由：跳过验证、强制审查、升级专家 | 把不确定性翻译成「是否需要 Human、介入能改变什么」 | 支持按风险分级：低风险可折叠 / 免打扰，高风险强制审查 / 升级；不应只依赖单一置信分数 | 同上；需要校准集与反馈闭环，否则路由可能失真；要防过度升级 |
| **CoT 忠实性 / 可监控性批判** — *Chain-of-Thought Oversight Requires Separate Evidence for Faithfulness and Monitorability*（arXiv:2611.01620）；*Understanding Unfaithful CoT through the Think-Say Gap*（arXiv:2612.42162）；*Cited but Not Consulted*（arXiv:2610.12361） | 可见推理文本不等于真实计算：可遗漏、可美化、可「引用了却未真正依赖」；可见性、机制忠实性、可定位性、可监控性是不同属性，一个证据不能证明其他属性 | 提出证据链 / licensing 报告规范；用反事实干预、内部信号或检测器评估忠实性；分别报告各属性 | **不能把模型自述当关键证据的唯一来源**；必须区分「模型声明」与「工具观测」；引用来源要能打开核对，不能只看它写了引用 | 检测与训练仍不完美；Human 审阅也不可能逐条验证，需要抽样与结构化摘要配合 |
| **结构化解释 / 论证图** — *Glassbox: Argument Maps for Interpretable, Inspectable, and Interactive LLM Reasoning*（arXiv:2611.38626）；*Structural Chain-of-Thought*（arXiv:2610.15107） | 把自由推理变成带类型的「声明—关系—证据」论证图或可执行计算图，允许 Human 质询 / 修改节点 | 论证图节点 + 支持 / 反驳关系；辅助评判 ensemble 评估并可回修；数值 / 逻辑图可确定性执行 | 直接支持 KDEC 的形态：少量声明 / 决策节点 + 证据引用 + 关系（支持 / 反驳 / 依赖）+ Human 可质询 | 需要额外生成与校验；图结构若太复杂会增加阅读负担，应限制节点数与深度 |
| **人机协作中的升级 / 选择性复核**（问答提及 Microsoft HITL 经验：评估多个信号避免过度升级；也是 HCI / 选择性预测的通用原则） | 人工审查注意力是稀缺资源；过度升级会让审阅者不堪重负 | 多信号组合、阈值 / 分级路由、只在能改变结论的地方介入；记录 Human 反馈校准信号 | Review 队列按风险排序，而非全量要求细读；KDEC 默认只展开被标记的卡片；要监控「误升级率 / 忽略率」 | 阈值与权重需要试点数据；不能让模型单一置信度决定是否升级 |
| **来源、完整性与审计**（本应用已有稳定 URI、hash、commit、审计日志；问答强调签名不证明正确性） | 证明「谁在何时提交了什么、是否被改动」是审计问题，不是正确性证明 | 不可变引用 + 哈希 + actor / 时间 + 稳定 URI；验收记录区分断言与核验 | 每条证据引用固定到 runId / eventSeq / 文件 hash / URI；`TaskAcceptance` 记录 Human 裁定与当时的证据快照 | 哈希 / 签名只覆盖完整性；不保证语义正确；证据引用要能处理文件后续被改的情况（快照或 hash 校验） |

### 2.2 综合框架：三层关键证据模型

把上述理论落到本应用，建议把「关键证据」拆成三层：

```text
L3 不确定性与路由    source / level / remediable / action / impact / reversibility
L2 决策点语义        decision / claim / alternatives / assumptions / verification question
L1 可验证事实锚点    event seq / tool / exit code / diff+hunk / test output / citation URI / commit / approval
```

- **L1 是地基**：没有 L1 的 L2/L3 只是一段自述，不进入默认展开的「关键证据」；模型可以提 L2，但引用必须指向 L1。
- **L2 是压缩**：只保留必要性高 / 会改变结论的决策点；给出备选与否决理由，便于 Human 做对比判断。
- **L3 是路由与披露**：让 Human 知道「为什么要我看这条、我看了能改变什么、系统已经做了什么」，并让 Review 队列按风险排序。
- **选择原则**：必要性（移除后结论 / 验收判断是否改变）→ 可核验性（是否有 L1 锚点）→ 影响面（可逆性、爆炸半径）→ 不确定性（来源与等级）→ 人类角色相关性。在线无法真做反事实移除时，用验证问题 / 测试 / 约束检查与跨角色差异作为必要性代理（见 §4.3）。

### 2.3 一个重要的边界：不是要保存更多 CoT，而是要保存更少但更硬的东西

- 研究结论一：完整轨迹大量冗余（minimal core 平均可移除 46% 步骤仍保留 86% 答案），因此「全部展示给 Human」既无必要也有害。
- 研究结论二：CoT 可能不忠实（think-say gap、引用未真正参与决策、可见性与忠实性 / 可监控性不是一回事），因此「展示更多推理文本」不等于「更可信」。
- 研究结论三：结构化不确定性 + 可验证检查点 + 风险路由（MARC 类状态—动作对、HTC 类过程信号、decision pivots 类检查点）比笼统置信度更能减少 Human 决策负担。
- 因此本应用的路线应是：**保留现有 Memo / Review / Submission 作为人类可读叙述；在其上增加少量、可核验、带不确定性状态的 KDEC；不保存原始 CoT。**

---

## 3. 本应用现状基线与缺口（只读实测）

### 3.1 现有流程卡片能力矩阵

| 环节 | 已有字段 / 组件 / 代码 | 已解决 | 缺口 |
| --- | --- | --- | --- |
| 提示词 / 意图 | `Task.notes`、`Task.team`、`Task.delegate`、`buildAgentContext`（`server/agent/context.ts`） | 有明确提示词与上下文装配统计（promptChars / 截断等） | 无结构化「验收要点 / 关键验证问题」；验收标准埋在自由文本 notes |
| 运行元数据 | `AgentRunRecord`（`server/agent/runs.ts`）：`lifecycleState`、`transitions`、`failureCategory`、`errorSummary`、`traceId` / `spanId`、token、`changedFiles`、`memoId/submissionId/reviewId`、`policySnapshot`、`skillVersions`、`expertId` | 生命周期、成本、失败分类、重试链、策略版本完整 | 没有决策 / 声明 / 不确定性字段；run 保留策略默认 200 条 / 90 天，不适合作为长期证据唯一存储 |
| 运行事件 | `AgentRunEvent`（`server/agent/events.ts`）：`seq`、`type`、`activityType`、`message`（≤2000）、`toolName`、`stepIndex`、`durationMs`、`error`、`reason`、可回放 | 可实时订阅 / 重放；工具开始结束、审批、等待输入、状态迁移可观测；持久化非 delta 事件 | 事件**不记录参数 / 结果正文**；`message` 大多数为空；`activityType=thought` 只是 `started/step_*` 的类别，没有内容；没有「这个工具调用支持了什么判断」 |
| Trace | `agentRunTrace` / `AgentTraceSpan`（`mcp/schema.graphql` ~1719）：`spanId`、`parentSpanId`、`name`、`spanType`、`startedAt`、`durationMs`、`model`、`provider` | 能看到模型 / 工具 span 耗时 | 无 span 输入 / 输出摘要、无证据锚点；`RunsPanel` 只渲染表格 |
| 产出物 | `Memo`（标题 + Markdown 正文 + 摘要）、`Review`（评分 1–5 + 正文）、`Submission`（`hash`、`machine`、`note`、`prUrl`、`commitUrl`、`branch`） | 产物可读、可引用、有稳定 `workingplane://` URI；coding 角色写文件自动生成 Submission | Memo 是整篇自由文本；无逐条声明与证据引用；Review 只有整篇评分；无法确认某条结论对应哪个工具 / 文件 / 行 |
| Human 检查 | `Task.reviewStatus`、`reviewedBy`、`reviewedAt`、`reviewCommit`；`TaskAcceptance`（`conclusion`、`comment`、`evidence`、`commit`、`reviewer`）；`TaskAcceptancePanel` | 验收与普通评论分离、可审计、自动进时间轴；状态机限制 Agent 不能自完成 | `evidence` 是自由文本；无逐决策点的「接受 / 需补充 / 驳回」；无风险排序或待验证清单；审阅者需自己从 Memo + trace 里找关键点 |
| Agent 角色与提示词 | `server/agent/config.ts` 五角色提示词（plan / coding / test / reviewer / research） | 角色分工清晰；有工具白名单与输出类型 | 角色提示词明确要求「不输出思考过程」——这是对的；但目前也没有要求输出「决策 + 证据引用 + 不确定性」的结构化账本 |
| 多角色 Team | `server/agent/pipeline.ts`：按 `Task.team` 或默认 plan → coding → test → reviewer 依次执行，每角色独立 run，后一角色能读前一角色产物 | 已支持多角色流水线 | 角色间没有 pivot / 决策的对齐与冲突呈现；Reviewer 仍需自行发现 plan 假设与实现差异 |
| 链接 / 引用 | `EntityLinks` / `EntityBacklinks` / `ContextMap` / `contextLinks` / 稳定 URI / `ClipReference` / Research 附件 / Attachments | 已有可引用的统一标识与可见性过滤 | KDEC 可直接复用这些 URI 做证据引用；目前没有把「结论 → 引用」结构化 |

### 3.2 运行数据的实际观察（2026-12-30 只读快照）

- `.agentworkingplane/agent-run-events.json`：308 条持久事件，分布在 9 个 run；事件类型统计为 `tool_started 94 / tool_finished 94 / step_finished 69 / approval_requested 12 / approval_resolved 12 / started 9 / state_changed 9 / completed 7 / failed 2`。没有任何 `message` 记录（样本中 `activityType` / `message` 字段旧数据缺省或为空）。
- `.agentworkingplane/agent-runs.json`：23 条运行记录；最新 coding run `d7d588dc`：
  - 72 条事件（`started` → 34 次工具相关事件 / 13 个 step_finished → `state_changed completed` → `completed`）；
  - `changedFiles`: `src/components/project/RunsPanel.tsx`、`src/components/task-detail/TaskAgentPanel.tsx`、`src/router.tsx`；
  - 产出 Memo `24bec6c3`，内容为「变更内容 / 验证结果 / 遗留问题」三段 Markdown（包含 `pnpm check` 退出码 0、184 个测试通过等有价值结论），但没有结构化引用（例如「184 个测试通过」对应哪条 `run_command` 事件 seq 50 / 51，`write_file` 对应哪条事件）。
  - 结论：**当前系统已经为 KDEC 提供了足够的事实锚点（事件 seq、工具名、耗时、错误、变更文件、Submission hash、Memo / Review id），缺的是把「决策点 → 锚点」的结构化层做出来，并通过校验 / UI 呈现。**

### 3.3 缺口清单

1. **没有决策点实体**：Memo 是叙述性长文；事件是机器步骤流；两者之间没有「关键决策」这一层。
2. **没有逐条证据引用**：`Submission` 只引用整篇 `memoId`；`TaskAcceptance.evidence` 是自由文本；文件 / 测试 / 引用与结论之间没有可解析的引用关系。
3. **没有不确定性归因**：只有 run 级失败分类（`failureCategory`）和错误摘要；成功 run 内部的「不确定但继续 / 已补救 / 需 Human 判断」完全不可见。
4. **没有筛选与路由**：所有内容都以同等权重展示；Human 必须自己判断哪条关键、哪条可略过；无法按风险排 Review 队列。
5. **没有贡献级别标注**：无法区分「模型自己声称」「工具观测到」「Human 已确认」；对 CoT 不可靠性没有产品级防御。
6. **多角色没有 pivot 对照**：plan / coding / test / reviewer 各自输出独立产物；假设变更、冲突、未被验证的决策不会自动浮出。
7. **可核验性弱**：`Memo` 中的数字 / 结论 / 文件路径没有与事件 / hash 绑定，事后难以确认是否过期或被改写。

---

## 4. 整合方案：关键决策证据卡（KDEC）

### 4.1 设计原则

1. **证据优先于叙述**：默认展示的是 KDEC，不是 CoT；叙述仍保留在 Memo / Review 中作为补充。
2. **锚定强于自述**：每条 surfaced 卡片至少 1 个 L1 锚点；但区分「存在性锚点」（证明引用的对象存在且可解析）与「支持性锚点」（工具输出直接支持该声明）。权衡型决策可用存在性锚点 + 语义关联确认呈现；事实性 / 验证性声明必须有支持性锚点。模型提议但引不到锚点的内容只能作为 `assumption` / `unresolved` 显示，不能伪装成事实。
3. **少而关键**：每次 run 最多生成 0–7 条，默认高亮 3–5 条；其余折叠；Human 可手动「标为关键」提升。
4. **不确定性即内容**：卡片必须带 `uncertainty`（来源 / 等级 / 是否可补救 / 已采取动作）与 `impact`（可逆性 / 影响面），而不是一个无解释的 confidence。
5. **披露而非保证**：页面固定语义「这是不确定性披露与待裁定问题，不是正确性证明」；核验状态分 `tool_verified / model_asserted / human_confirmed`。
6. **追加式、不破坏现有契约**：不改变 Task 状态机、Agent 权限、Memo / Submission / Review 的现有语义；所有新 API 为可选字段 / 新查询。
7. **权限与隐私沿用现有模型**：KDEC 及其引用受 `canViewTask` / 私有任务 / 项目角色 / Agent scope 约束；不保存原始 CoT、密钥、提示词全文；引用大正文时存 URI + hash + 短摘录。

### 4.2 数据模型（建议）

核心实体 `KeyDecisionEvidence`（简称 KDEC），领域纯函数放在 `src/domain/keyDecision.ts`，存储按工作区文件 `decision-evidence.json`（或挂入 `task-activity.json` 的追加数组，权衡见 §4.2）：

```ts
export type DecisionKind = 'decision' | 'assumption' | 'uncertainty' | 'verification' | 'blocker'
export type UncertaintySource =
  | 'evidence_missing' | 'ambiguity' | 'capability_limit'
  | 'conflicting_evidence' | 'policy_constraint' | 'unknown'
export type UncertaintyAction =
  | 'answer' | 'clarify' | 'retrieve' | 'tool' | 'deliberate' | 'abstain' | 'escalate'
export type VerificationLevel = 'tool_verified' | 'model_asserted' | 'human_confirmed'
/** 存在性锚点证明对象真实存在；支持性锚点指工具输出直接支持该声明 */
export type EvidenceStrength = 'existence' | 'support'
export type EvidenceRefKind =
  | 'event' | 'file_change' | 'file_slice' | 'command' | 'test_result'
  | 'approval' | 'citation' | 'commit' | 'task_field' | 'research' | 'attachment' | 'human_input'

export interface EvidenceRef {
  kind: EvidenceRefKind
  /** 稳定定位：如 "run:<runId>#seq:50"、"file:src/router.tsx#L1-L20"、"commit:47a9ac6"、
   *  "workingplane://workspace/.../research/<id>"、"attachment:<id>" */
  ref: string
  label: string
  /** 可选内容 / 观测摘要（短，脱敏） */
  excerpt?: string
  /** 文件 / 输出内容的哈希，用于检测后续变更 */
  contentHash?: string
  /** 该引用由谁确认：工具观测 / 模型声明 / Human 确认 */
  verifiedBy: VerificationLevel
  /** 由服务端按锚点类型赋值：存在性 / 支持性 */
  strength: EvidenceStrength
  /** 权衡型决策的「claim 与锚点语义关联」确认状态：已由校验器 / 其他角色 / Human 确认，或显式待确认 */
  semanticLinkConfirmedBy?: 'validator' | 'reviewer' | 'human' | 'unconfirmed'
  observedAt?: string
}

export interface KeyDecisionEvidence {
  id: string
  workspaceId: string
  taskId: string
  runId: string
  role: string
  actorName: string
  modelId: string | null
  /** 关联的运行事件序号范围（可选，便于回溯） */
  seqStart?: number
  seqEnd?: number

  kind: DecisionKind
  /** 一句话决策 / 声明 / 问题（≤120 字） */
  title: string
  /** 决策内容与关键理由（≤400 字，模型声明；避免长文） */
  claim: string
  /** 备选方案与否决理由（decision 类必填 1–3 条；缺少则降级为 assumption） */
  alternatives: Array<{ option: string; rejectedReason: string }>

  /** 证据引用；surfaced=true 需满足 §4.3 的双类锚点 / 语义关联条件 */
  evidence: EvidenceRef[]
  /** 结构化不确定性状态 */
  uncertainty: {
    source: UncertaintySource
    level: 'low' | 'medium' | 'high'
    remediable: boolean
    /** 系统已采取 / 建议采取的动作 */
    action: UncertaintyAction
    note?: string
  }
  /** 影响面：帮助 Human 决定是否细看 */
  impact: {
    reversibility: 'easy' | 'hard' | 'irreversible'
    blastRadius: 'low' | 'medium' | 'high'
    touches: string[]
  }
  /** 可验证检查点：Human 或 reviewer 可以直接回答 */
  verification: {
    question: string
    method?: string
    status: 'pending' | 'passed' | 'failed' | 'not_applicable'
    checkedBy?: 'tool' | 'human' | 'reviewer'
    checkedAt?: string
  }

  /** 生成来源与防伪造标识 */
  provenance: {
    assertedBy: 'model' | 'tool' | 'human'
    generator: string          // 如 "decision-ledger-v1" / "runtime:<role>" / "tool:record_decision" / "mcp:<agentName>" / "human"
    modelId?: string | null
    promptVersion?: string
  }
  /** 下游角色对前序 KDEC 的确认 / 冲突；仅作语义关联记录，不把 model_asserted 升级为 tool_verified */
  crossRoleConfirmations?: Array<{ role: string; runId: string; verdict: 'confirmed' | 'conflicted'; note?: string }>
  /** 是否默认呈现 */
  surfaced: boolean
  surfacedReason?: 'necessity_check' | 'risk_signal' | 'constraint' | 'tradeoff_decision' | 'human_flag' | 'unresolved' | 'low_risk_folded'
  /** Human 裁定（Review Packet 中逐卡填写） */
  humanVerdict: 'pending' | 'accepted' | 'needs_more' | 'rejected'
  humanNote?: string
  version: number
  createdAt: string
  updatedAt: string
}
```

**MVP 可裁剪字段**：先落 `id / taskId / runId / role / kind / title / claim / alternatives / evidence(ref, label, kind, strength, verifiedBy, semanticLinkConfirmedBy?) / uncertainty(source, level, action) / impact(reversibility, blastRadius) / verification(question, status) / provenance / surfaced / humanVerdict`。其余字段可后加，避免首版过重；但 `decision` 必填 `alternatives` 与双类锚点 / 语义关联规则不可裁剪。

**GraphQL 建议（additive）**：
- Query：`taskDecisionEvidence(taskId)`（按风险 / 时间排序）、`runDecisionEvidence(runId)`、或并入 `TaskAgentSession.latestDecisions`；`Task` 派生字段 `pendingDecisionCount` / `decisionRiskSummary` 可选。
- Mutation：`createDecisionEvidence(input)`（Agent / 运行时调用，需 `ACTIVITY_WRITE` + 任务可见）、`updateDecisionEvidence(id, expectedVersion)`（Human 裁定 / 字段修正）、`submitTaskAcceptance(input)` 可选新增 `decisionIds: [ID!]`（把裁定关联进验收记录，不破坏现有调用）。
- MCP：新增 `ListDecisionEvidence` / `CreateDecisionEvidence` / `UpdateDecisionEvidence`（复用 TASKS / ACTIVITY scope 与 `allowedProjectIds`）。

**存储位置权衡**：
- 放 `agent-runs.json` 内：读写简单、与 run 绑定，但 run 保留策略（默认 200 条 / 90 天）会连带删除长期验收证据；不可取。
- 独立 `decision-evidence.json`（按工作区）：与 `task-comments.json` / `task-activity.json` 同模式，随任务删除级联清理；保留期与任务一致；引用大内容只存 URI + hash，避免复制 Markdown。推荐此方案。
- 不要在 `Memo` 正文里塞 JSON 作为唯一真相：Memo 是可编辑的长文，不适合做机器可校验 / 可查询的结构化证据；可以同时生成一份「决策证据附录」到 Memo 便于外发，但存储与校验以独立实体为准。
- 未来若 `exportProjectConfig` 导出 KDEC，必须同时导出引用锚点的解析信息（或保证导出后引用仍可解析），否则导出的 KDEC 会变成死链接；在该条件满足前不把 KDEC 纳入配置导出。

### 4.3 采集与生成流程（不依赖原始 CoT）

```text
Task.notes + 上下文 + team/delegate
        │
        ▼
Agent run（现有 runtime：工具调用 / 事件 / 变更文件 / 审批 / 引用）
        │  ── 运行时自动收集 L1 锚点（event seq、tool、exit code、diff hash、citation URI、commit…）
        ▼
收尾阶段：结构化「决策账本」生成（同一最终步骤工具调用 或 轻量后处理调用）
        │  ── 模型只填 L2/L3：decision / claim / alternatives / uncertainty / verification / 引用已有锚点
        ▼
校验 + 筛选（服务端确定性规则）
        │  ── 丢弃无法解析的引用、限制数量、按风险排序、标记 surfaced
        ▼
KDEC 入库 → UI（TaskAgentPanel / RunsPanel / TaskAcceptancePanel）→ Human 裁定 → 写回 TaskAcceptance
```

**步骤说明**：

1. **运行时收集 L1 锚点（确定性）**：复用并扩展现有事件：
   - `tool_started / tool_finished` 已有 `seq`、`toolName`、耗时、错误摘要；补充 `toolCallId`（配对请求与结果）、可选 `inputDigest` / `outputDigest`（哈希，不存敏感正文）、`exitCode`（`run_command`）、`filePath` / `contentHash` / 行范围（`write_file` / `read_file`）；
   - 现有 `changedFiles`、`Submission.hash`、`Memo.id`、`Review.id`、`approval_requested / approval_resolved`、`policySnapshot`、`skillVersions` 均可变成锚点；
   - `search_knowledge` / `read_file` / `ClipReference` 等检索类工具：记录 citation URI / 文件路径 + hash；
   - 运行时维护一个本次 run 的 `anchors[]`（仅在内存 / 事件中，不落敏感正文），供生成时引用与校验。

2. **生成决策账本（L2 / L3）**：两种实现；**MVP 默认 B（后处理提取），A 作为开关并存，Phase 0 两者都试 2–3 个 run 后再决定是否调整默认值**：
   - **A. 收尾工具调用（可选开关）**：给 Agent 增加一个受控只读 / 写入工具 `record_decision(...)`，提示词只在角色指令最后追加一段「完成输出后，用 1–7 条 `record_decision` 记录关键决策，必须引用本次 run 的锚点；不输出思考过程」。优势是模型在上下文内还记得自己做了什么；缺点是改 runtime 工具集与 token 成本分布，失败风险可能影响运行。
   - **B. 后处理提取（MVP 默认）**：run 结束后用同模型或轻量模型读 `task.notes + Memo/Review 摘要 + anchors 列表 + 变更文件摘要`，输出 JSON 决策账本。优点是不改 runtime 工具集和 token 成本分布、失败不阻断 run、可读完整事件流 + Memo，信息更全且 Phase 0 对比数据可直接复用；缺点是额外调用 / 延迟。
   - **不要把「请模型列出关键步骤」当唯一来源**：模型提议是必要的（理解语义），但引用与验证状态必须由运行时 / 校验器决定。

3. **提示词模板（示意，禁止要求输出 CoT）**：
   ```text
   你在本次任务中的最终产物已写入 Memo / Submission / Review。
   现在请仅基于本次运行已发生的事实锚点，输出一个 JSON 数组（1–7 项，不要输出数组外文字）：
   每项字段：kind(decision|assumption|uncertainty|verification|blocker)、title(≤120字)、
   claim(≤400字，说明决定了什么/结论是什么)、alternatives[]、evidence[](只能引用给定 anchor id，
   并说明该锚点是 existence 还是 support；事务/事实性声明须给 support)、
   uncertainty{source,level,remediable,action,note}、impact{reversibility,blastRadius,touches}、
   verification{question,method,status}。
   decision 类必须填写至少 1 条被否决的 alternatives（选项 + 否决理由），否则请标成 assumption。
   不要编造未在 anchors 中出现的文件/命令/引用；不确定时使用 uncertainty.source=unknown 或 evidence_missing；
   若某判断只是你的推断，标记 verifiedBy=model_asserted，不要标成 tool_verified。
   ```
   - 若模型返回的引用无法在 anchor 列表解析，直接丢弃该引用；`surfaced` 候选须按步骤 4 的双类锚点 / 语义关联规则判定；若 `decision` 缺少 `alternatives`，降级为 `assumption`，不进入默认 Review Packet。

4. **校验规则（服务端纯函数，建议 `src/domain/keyDecision.ts`）**：
   - `title <= 120`、`claim <= 400`、`alternatives <= 3`、`evidence` 最多 8 条、每次 run 最多 7 条（可配置）；
   - `evidence.ref` 必须匹配本次 run 的 anchor 或已存在且当前主体可见的 `workingplane://` / 文件 / commit；解析失败 → 丢弃并记审计（不阻断 run）；
   - **双类锚点由服务端判定，模型不能自封**：
     - 存在性锚点 `strength=existence`：引用对象存在且可解析（事件 seq、文件路径 + `contentHash`、commit / Submission hash、可见 URI）；证实「对象存在 / 代码里有这段逻辑」，不自动证实「该对象支持这个结论」；
     - 支持性锚点 `strength=support`：工具输出直接支持该声明的事实部分（如 `run_command` exitCode=0 支持「检查通过」、`write_file` 的 `contentHash` / diff hunk 支持「已写入该改动」、测试结果 / 引用原文匹配支持相应断言）；由服务端按 anchor 类型 + 输出字段映射赋值；模型文本中声明一律标 `model_asserted`；
   - **`decision` 必填 `alternatives`（1–3 条有效选项 + 否决理由）**：缺失或空选项 → 自动降级为 `assumption`（防「单向叙述式表演」）；被强制约束导致没有可行备选时，不逼模型编造备选，改用 `assumption` / `constraint` / `blocker` 并在 `uncertainty.note` 写明约束；
   - **`surfaced=true` 门槛（区分决策类型）**：
     - `kind=decision` / `assumption` 等权衡型：至少 1 条已解析的**存在性**（或更强）锚点 + 有效 `alternatives`；`evidence[].semanticLinkConfirmedBy` 优先由 `validator`（轻量校验器核对 claim 引用的符号 / 路径 / 值是否确实出现在该锚点中）或 `reviewer` / `human` 确认；**若语义关联尚未确认，为避免误折叠关键权衡，当 `impact.blastRadius` 或 `uncertainty.level` 为中 / 高时仍可 `surfaced=true`**，但必须显式标 `semanticLinkConfirmedBy='unconfirmed'`、`surfacedReason='tradeoff_decision'`、`uncertainty.action='escalate'`，UI 显示「语义关联待确认」徽标；低影响且未确认时才折叠，Human 可手动提升；
     - `kind=verification` / `blocker` 及任何「测试通过 / 退出码 / 文件已改 / 引用存在」类事实声明：必须有至少 1 条 `strength=support` 且 `verifiedBy=tool_verified` 的锚点；否则强制 `surfaced=false` 并标 `verification.status=pending`；
   - 高风险标记（见 §4.4）可提升排序，但不能绕过引用与语义关联校验。

5. **多角色 Team 的扩展（分两段实现，见 §5.2 Phase 2）**：
   - `plan` 输出计划中的关键假设 = `assumption` 卡片；`coding` 的实现选择 = `decision`；`test` 的验证结果 = `verification`；`reviewer` 的评审结论 = `verification` + 可能的新不确定性；
   - **2a 只读汇总 / 冲突检测（先做）**：按 `Task.team` 把各 run 的 KDEC 汇总到同一 task 视图，比对 plan 假设 vs coding 实际实现、reviewer 的 `verification.status=failed`；冲突自动生成高亮 `uncertainty` 卡并在 Review Packet 置顶。该段不需要改 pipeline 运行逻辑；
   - **2b 运行时消费（条件启动，复杂度更高）**：让后一角色在运行时读取前一角色 KDEC 作为结构化上下文，需要修改 `server/agent/pipeline.ts` / 上下文装配；必须明确核验级别：若前一角色 KDEC 是 `model_asserted`，后一角色的确认只记录为 `crossRoleConfirmations[{role, runId, verdict, note}]`，**不能把 `verifiedBy` 升级为 `tool_verified`**，除非后一角色产生了新的支持性锚点；
   - 是否启动 2b 取决于 Phase 1 试点是否证明跨角色消费能减少漏检 / 返工；未证明则只保留只读冲突检测。

6. **`UncertaintyAction` 与现有 `failureCategory` / approval / 运行状态语义对照（Phase 1 前置）**：

| 概念 | 归属层 | 现有值 / 机制 | 与 KDEC 的关系 |
| --- | --- | --- | --- |
| `failureCategory` | run 级终态失败分类（`server/agent/failure.ts` / `runs.ts`） | `model_error` / `tool_error` / `approval_denied` / `timeout` / `empty_response` / `validation_error` / `server_restart` / `internal_error` / `unknown` | 只在 run 失败时存在；不能与决策级 `UncertaintyAction` 合并，成功 run 的决策点也可以有不确定性 |
| `approval_requested` / `approval_resolved` | 工具级策略检查（`server/agent/events.ts`） | `policy_check` / `approval_required`；`approved` / `denied` | 作为 L1 `approval` 锚点；`uncertainty.action` 不表示工具是否被批准，只表示该决策点已采取 / 建议的应对动作 |
| `waiting_input` / `requestAgentInput` / `submitAgentInput` | 运行交互状态机 | `waiting_input` / `waiting_resumed`、旧 run cancelled + 新 run | `action=clarify` 可通过 `requestAgentInput` 实现；`action` 是语义标签，不驱动运行状态机，也不替代现有 Needs Input 流程 |
| `verification.status` | KDEC 决策点的检查结果 | `pending / passed / failed / not_applicable` | 由工具锚点（exit code / 测试结果）或 Human / reviewer 确认，不直接映射为任务状态 |

`UncertaintyAction` 语义裁剪（仅作决策点标签，与现有机制松耦合）：
- `answer` → 在 Memo / Review 中直接给出结论 / 口径；
- `clarify` → 需要 Human / 用户澄清（可走 TaskComment 或 `requestAgentInput`）；
- `retrieve` → 使用 `search_knowledge` / `read_file` / `ClipReference` 等检索；
- `tool` → 通过工具调用验证 / 执行；
- `deliberate` → 规划、重试、换模型 / 角色交叉评审；
- `abstain` → 明确不执行 / 拒绝该方向并说明；
- `escalate` → 交由 reviewer / Human 裁定（对应 `Task.reviewStatus` 与 Review Packet）。

**要求**：Phase 1 把枚举写进 schema 前，先在 `docs/key-decision-evidence.md` 产出与 `failureCategory` / approval / Needs Input 的对照表与单测，避免出现两套并行动作概念；若发现语义重叠，优先复用现有枚举 / 机制而非新增。

### 4.4 风险评分与 Review 路由（建议规则，先规则后校准）

初版不训练模型，用确定性规则合成风险分（0–100 或低 / 中 / 高），用于排序与默认是否展开：

| 信号 | 例子 | 建议权重方向 |
| --- | --- | --- |
| 不确定性等级 | `high` / `medium` / `low` | 高 |
| 不确定性来源 | `conflicting_evidence`、`policy_constraint`、`evidence_missing` | 高（`unknown` 中） |
| 是否可补救 | `remediable=false` 且 `action=escalate/abstain` | 高 |
| 验证状态 | `verification.status=failed` / `pending` 且涉及高风险 | 高 |
| 影响面 / 可逆性 | `irreversible` 或 `blastRadius=high` | 高 |
| 过程信号（HTC 类） | 步骤失败 / 工具报错重试 / 审批被拒 / token 预算告警 / 跨角色冲突 | 中–高 |
| 证据完整度 | 某 surfaced 决策点缺少 L1 引用 | 高（应提升为待补充） |
| 人类显式标记 | Human 在 UI 标记「这条很关键 / 我不确定」 | 最高（提升） |

规则：
- 默认 Review Packet 按风险分排序，只展开高风险与所有 `verification.status=pending/failed` 的卡；
- 低风险卡折叠为「已自动检查 / 低风险决策（N）」；Human 可一键展开；
- 记录 Human 的 `accepted / needs_more / rejected` 与是否展开，用于后续校准阈值，避免过度升级（误报过多会直接退化为新的信息噪音）；
- 不把模型自报 `confidence` 作为主要权重（校准研究提示可能过度自信）。

### 4.5 在流程卡片中的呈现（UI 整合）

#### A. 问题提出（Task Card / Prompt）

- Task 表单新增可选的「验收检查点」区块（`notes` 仍保留为提示词正文；检查点可作为结构化列表存 `Task` 新可选字段或从上次 KDEC 的 `verification.question` 回填，MVP 可只读展示不新增表单字段）。
- Task Card 头部 / 时间线顶部增加轻量状态条：`关键决策 3 · 高不确定性 1 · 待验证 2`（派生自 KDEC，按可见性过滤）。
- 提示词本身不强制改变；仅在任务 notes 或模板中可选提供「验收要点」模板。

#### B. Agent Action（TaskAgentPanel 活动流 + RunsPanel）

- `TaskAgentPanel` 当前按 `events` 展示活动流（activityType 标签：思考 / 动作 / 回复 / 待输入 / 错误）。改为两层：
  1. 顶部「关键决策证据」卡片区（来自本次 / 最近 run 的 KDEC）；每张卡：`kind` 徽标、`title`、`claim`、`uncertainty` 徽标（如 `证据缺失 · 高 · 已 RETRIEVE`）、`impact` 标签（如 `可逆 / 影响高`）、证据 chips（点击跳转文件 / event seq / Research URI）、`verification.question`、`verifiedBy` 标签；
  2. 下方保留完整活动流与事件（折叠，默认未展开），用于排障与深挖；不再把整篇 Memo 作为唯一入口。
- 卡片上的证据 chip 深链：
  - `run:<runId>#seq:50` → 项目页 Runs 面板定位到该 run 并高亮对应事件；
  - `file:path#Lx-Ly` → 代码 / 文件查看（如已有本地文件预览组件）；
  - `workingplane://...` → 现有 Research / 附件 / 任务详情解析；
  - `commit:sha` / Submission → 现有 commit / PR 链接组件。
- `RunsPanel` 右侧详情新增「关键决策」小节 / 页签（与生命周期时间线、Trace 并列）；Trace 表保留，但增加从 KDEC 一键跳到对应 span / event seq 的能力；旧 run 无 KDEC 时显示空态「该运行尚未生成关键决策证据」。
- 示意（文字线框）：

```text
┌─ 关键决策证据（本次运行 3 条 · 高不确定性 1）───────┐
│ [决策] 为会话时间线增加 Runs 深链（权衡型 · 重要度高）│
│ 选择 ?tab=runs&run=<runId>，未新增独立路由            │
│ 备选: 新增独立 /runs 路由（否决: 现有路由协议已支持）  │
│ 依据: [存在性: file:src/router.tsx#validateSearch]     │
│       [支持性: 事件 seq 50 pnpm check exit 0]         │
│ 语义关联: 已由 validator / reviewer 确认              │
│ 不确定性: 低（选择依据含模型推断）· 可逆 · 建议确认    │
│ Human: [接受] [需补充] [驳回]                         │
│ ────────────────────────────────────────────────  │
│ [假设] 现有 useSearch 可复用，无需改路由协议 (中)     │
│ 依据: [存在性: file:src/router.tsx#L...] [模型声明]    │
│ 语义关联: 待确认（已 surfaced，标「语义关联待确认」）  │
│ 不确定性: 歧义 · 中 · 可补救 · ESCALATE · HUMAN 检查  │
│ 验证: 深链在首次直达时能否正确选中 run？ [待验证]      │
└─────────────────────────────────────────────────────┘
```

#### C. Human Check（TaskAcceptancePanel / Review 队列）

- `TaskAcceptancePanel` 顶部显示「Review Packet」：
  1. **变更摘要（工具核验）**：变更文件列表、commit / Submission hash、测试 / 检查结果（来自 `verification` + anchor，不靠模型复述）；
  2. **待裁定关键决策（KDEC 卡片）**：按风险排序，逐卡按钮 `接受 / 需补充 / 驳回` + 简评；对应 `humanVerdict` 写回 KDEC；
  3. **未解决不确定项**：`action=escalate/abstain` 或 `verification.status=pending` 置顶提醒；
  4. **固定脚注**：「以上为 Agent 的不确定性披露与待核验问题，记录证明作者身份与完整性，不证明正确性；请基于证据裁定。」并区分 `工具已核验` / `模型声明` / `Human 已确认` 标签样式。
- 提交 `TaskAcceptance` 时：
  - 保留现有 `conclusion / comment / evidence / commit`；
  - 新增可选 `decisionIds`（或把逐卡裁定摘要进 `evidence`），服务端校验这些 KDEC 属于该任务且当前 Human 可见；
  - 支持一键把「需补充 / 驳回」卡片转成 `TaskComment` 或返工说明，不自动改任务状态（仍需 Human 或后续流程显式操作）。
- Review 队列（`ReviewQueuePanel` / 现有 reviewStatus 派生）：**Phase 1 只在任务验收页展示，不改变现有队列排序 / 过滤语义**；Phase 2 再以可开关方式把卡片风险摘要作为排序 / 过滤信号之一；仅作为提示，不自动通过 / 自动打回。

#### D. Proposal / 项目概览（可选，Phase 2）

- Proposal / Project Overview 汇总名下任务的高风险未决 KDEC 数量与链接；不作为完成度派生字段（完成度仍由任务状态实时推导，避免污染现有语义）。

### 4.6 与现有 Memo / Submission / Review / Acceptance 的关系

| 现有对象 | 是否替代 | 关系 |
| --- | --- | --- |
| Memo | 否 | KDEC 引用 Memo id；可在 Memo 末尾追加「关键决策摘要」附录（自动生成、只读），但 Memo 仍是叙述正文 |
| Submission | 否 | KDEC 的 `file_change` / `commit` / `test_result` 锚点可直接引用 Submission hash / changedFiles / 文件 path；不改变 Submission 模型 |
| Review | 否 | Reviewer 的 `verification` / 冲突可作为 KDEC 来源；Review 正文保留，评分仍由现有逻辑解析 |
| TaskAcceptance | 否（扩展） | 从自由文本 `evidence` 升级为「自由文本 + 逐卡裁定引用」；KDEC 提供可点击、可追溯的结构化证据 |
| AgentRunEvent | 否 | KDEC 通过 `seqStart/seqEnd` / `evidence.ref` 反向引用事件；事件流仍是底层事实，不塞入长文本 |
| AgentRunTrace | 否 | Trace 保持诊断用途（耗时 / 模型 / span）；KDEC 可选引用 span，不替代 trace |

---

## 5. 可行性与分阶段落地

### 5.1 可行性评估

| 维度 | 判断 | 依据 / 成本 |
| --- | --- | --- |
| 技术可行性 | **高** | 已有事件 seq、工具事件、变更文件、Submission hash、Memo/Review/Acceptance、GraphQL/MCP、稳定 URI、权限过滤与审阅 UI；新增主要是纯函数 schema / 存储 / 一个收尾工具或后处理调用 / 两个面板改造 |
| 理论可行性 | **中高** | minimal core / pivots / 过程校准 / 不确定性归因都有研究支持；但「在线自动挑关键点」无即用成熟算法，需要规则 + 评估迭代 |
| 用户价值 | **高（待验证）** | 直接针对 Human 最终决策负担；可先以「审阅时间、遗漏缺陷、主观有用度」验证 |
| 成本 | **可控** | Phase 0 0.5–1 天；Phase 1 2–4 天；Phase 2 约 2–3.5 天（拆 2a/2b，按数据决定，1 名熟悉仓库的工程师估）；每次 run 额外 1 次结构化输出或收尾工具调用（约 1–3k tokens 量级，可开关；MVP 默认后处理提取） |
| 风险 | **中** | 证据引用伪造 / 模型选择性自述 / 过度升级 / 增加 UI 噪音；均可用锚点校验、折叠 + 风险路由、Human 反馈与评估门槛缓解 |
| 结论 | **建议先做 Phase 0 PoC；通过门槛后再申请 Phase 1 MVP** | 本任务不改代码；若 Human 同意进入实现，建议另立（或复用）实现任务卡并遵循工作流门禁 |

### 5.2 分阶段路线

#### Phase 0：离线 PoC（0.5–1 天，低风险）

- 写一个只读脚本（临时 / `scripts` 外或草稿）读取 4 个对象（`d7d588dc` + 1 个 research run + 1 个 failed/重试 run + 1 个多角色 pipeline 任务）的 Memo / events / changedFiles / Submission；
- **先加入审阅反馈的两条规则再跑**（否则 PoC 数据会被「折叠真正重要的权衡决策」与「表演性条目」污染）：
  1. `decision` 类必须至少 1 条被否决的 `alternatives`，否则降级 `assumption`；
  2. 双类锚点 + 语义关联门槛：权衡型决策用「存在性锚点 + validator / reviewer / human 确认语义关联」（未确认但影响面 / 不确定性中高时仍 surfaced，显式标「语义关联待确认」并 `escalate`），事实 / 验证类声明必须有支持性锚点（§4.3 校验规则）；
- 用 LLM（或手工）按两套采集方式（A 收尾工具 / B 后处理提取）对比生成 KDEC JSON，套用 §4.3 校验规则；
- 输出对比：引用可解析率、需要多少条卡片、审阅时间、信息增益、多角色任务中 plan 假设 vs coding 实际实现差异是否被 KDEC 捕捉到；
- **Go 条件（硬指标为主）**：
  1. surfaced 卡片 100% 有有效锚点，`decision` 均有 `alternatives`；事实 / 验证类声明 100% 有支持性锚点；权衡型决策的语义关联确认状态明确（已确认，或显式 `unconfirmed` + `escalate` 展示）——不得静默把未确认决策当成已核验；
  2. **「仅看 Review Packet 完成验收判断」的时间 ≤ 基线（直接读 Memo + 事件流）**，且不增加错误接受 / 漏检；
  3. **信息增益**：至少 1 个样本中发现仅读 Memo 不会明显发现的缺陷 / 不确定性（记录具体条目）；
  4. 主观有用度（1–5，目标均值 ≥ 4）与误报负担作为**辅助指标**，不替代硬指标。
- **No-go / 调整**：若模型提议大多引不到锚点、审阅时间未下降或审阅者觉得多余，则退化为「仅结构化验证清单 + 现有 Memo」（见 §5.3），不做 KDEC 实体。

#### Phase 1：MVP（2–4 天，需 Human 同意后另立任务）

0. **前置（半天内）**：完成 `UncertaintyAction` 与现有 `failureCategory` / approval / Needs Input 语义对照（§4.3 第 6 点）并写入 `docs/key-decision-evidence.md`，再定 schema 枚举，避免两套并行动作概念；
1. 领域层：`src/domain/keyDecision.ts`（类型、校验、双类锚点 / 语义关联规则、`decision` 必填 `alternatives`、风险评分初版、证据引用解析与排序）+ 单测；
2. 存储：`server/decisionEvidence.ts`（`decision-evidence.json` 读写、按 task / run 查询、删除任务级联、与 `enqueue` 串行写）；
3. GraphQL / MCP：查询 / 创建 / Human 更新裁定；`TaskAcceptance` 可选 `decisionIds`；更新 `mcp/schema.graphql` 与 operations；外部 MCP 写入的 `provenance.generator` 标 `mcp:<agentName>`，不参与状态迁移；
4. 运行时：事件锚点补充（`toolCallId` / `exitCode` / `contentHash` 等，非敏感字段） + **默认后处理提取**（`record_decision` 收尾工具作为开关并存）；角色提示词追加决策账本指令（不要求 CoT）；提取失败不阻断 run；
5. UI：`TaskAgentPanel` 关键决策卡 + 折叠活动流；`RunsPanel` 决策证据与深链；`TaskAcceptancePanel` Review Packet + 逐卡裁定；**Phase 1 不改变 Review 队列排序**；
6. 测试 / 文档 / i18n：领域单测（含 `decision` 缺 alternatives 降级、权衡型存在性锚点、事实类支持性锚点、语义关联确认）、服务端 round-trip、private 可见性测试、`docs/key-decision-evidence.md`、`pnpm check` / `pnpm build` 通过；
7. 验收标准：真实 run 生成 1–7 条卡片；所有 surfaced 引用可解析且双类锚点 / `verifiedBy` 正确；`decision` 均有 `alternatives`；Human 可在任务评审页完成逐卡裁定并写入 Acceptance；旧 run / 旧客户端完全兼容。

#### Phase 2：路由与多角色（2–3.5 天，按 Phase 1 数据决定，拆两段）

- **Phase 2a（约 1–1.5 天，只读聚合 / 低耦合，先做）**：
  - 风险评估权重校准（基于 Human 裁定与「是否展开」数据）；
  - Proposal / Project Overview 未决高风险汇总；
  - **跨角色 KDEC 冲突检测（只读汇总视图）**：比对 plan 假设 vs coding 实际实现、reviewer `verification.status=failed` 等，高亮冲突卡；
  - Review 队列按风险排序 / 过滤以**可开关**方式启用（默认关闭；Phase 1 仅展示）。
- **Phase 2b（约 1.5–2 天，条件启动，复杂度较高）**：
  - **跨角色 KDEC 运行时消费**：让后一角色在运行时读取前一角色 KDEC 作为结构化上下文，需要改 `server/agent/pipeline.ts` 与上下文装配；
  - 明确核验级别：前一角色 `model_asserted` 的 KDEC 被后一角色确认时，只写 `crossRoleConfirmations`，**不升级为 `tool_verified`**（除非有新的支持性锚点）；
  - 仅当 Phase 1 / 2a 试点证明跨角色消费能减少漏检 / 返工才启动；否则只保留 2a 只读冲突检测。
- MCP 外部 Agent 读写 KDEC 的提示词 / Skill 文档更新（含 `provenance.generator=mcp:<agentName>`）。

### 5.3 明确不做 / 停止条件 / 退化方案

- 不做：保存或展示原始 CoT / 隐藏提示 / 模型内部激活；让 KDEC 自动改变任务状态或自动通过验收；把模型自评的「关键步骤」直接当真；为了「完整」而把全部事件 / 全部 Memo 结构化（工程量与噪音都不可接受）。
- 若 Phase 0 或 Phase 1 试点发现：审阅者认为卡片只是重复 Memo、漏检真实缺陷、或额外 token / 延迟成本超过收益 → 停止 / 收敛，不继续投入 Phase 2；Phase 2b 未获数据支持则不启动。
- **退化方案（审阅反馈采纳）**：不是「保留 Memo 完全不动」，而是降级为**「仅结构化验证清单」**——从 Memo / Review 提取 `verification.question` 的待验证问题清单（不带决策语义、备选方案与不确定性归因），作为 Review Packet 的轻量附件展示；实现成本极低，即使 KDEC 完整形态不成立，「减轻 Human 决策负担」仍有部分落点，现有 Memo 与工作流保持不变。

---

## 6. 风险与缓解

| # | 风险 | 具体表现 | 缓解设计 |
| --- | --- | --- | --- |
| 1 | 模型自述不忠实 / 美化 | 关键决策账本漏掉真实原因，或把猜测说成已核验 | 引用必须解析到运行时锚点；双类锚点（存在性 / 支持性）与 `verifiedBy` 只能由服务端按锚点类型赋值；模型文本标 `model_asserted`；权衡型决策需语义关联由 validator / reviewer / human 确认；真实 Memo 仍保留、Human 可展开事件流核对 |
| 2 | 引用伪造 / 过期 | 模型编造文件路径、行号、commit、Research URI | 服务端校验引用白名单（本次 run anchors / 可见 URI）；存 `contentHash` 检测后续变更；无法解析直接丢弃并审计 |
| 3 | 选择性呈现（只挑对自己有利的证据） | 卡片只列支持结论的证据，隐藏反例 | `decision` 类**强制至少 1 条被否决的 `alternatives`**（缺失则降级 `assumption`）；字段要求 `uncertainty.note`；reviewer / test 角色独立生成 verification；可抽样要求 Human 展开完整事件流；评估「漏检率」 |
| 4 | 过度升级 / 信息过载 | 每张卡都标高风险，审阅者重新回到逐条阅读 | 规则初版严格限制 surfaced 数量（3–5）；低风险折叠；以 Human 反馈校准阈值；监控误升级率与忽略率 |
| 5 | 成本 / 延迟 | 额外 LLM 调用或收尾工具增加 token 与运行时间 | 优先同一收尾步骤 / 工具调用；后处理提取可配置开关与模型分级；按 run 类型采样（简单任务跳过） |
| 6 | 隐私与权限泄漏 | 证据引用把 private 任务 / 敏感文件内容暴露给无权成员或外部 Agent | 复用 `canViewTask` / 项目角色 / Agent scope 过滤；引用仅存 URI + hash + 短摘录；不存密钥 / 提示词全文 / CoT；private 任务不进入共享摘要 |
| 7 | 存储与保留期 | KDEC 与事件 / run 保留策略不一致导致证据缺失 | KDEC 独立按任务生命周期保留（不随 run 90 天裁剪）；大内容只存引用；任务删除级联清理 |
| 8 | Human 责任扩散 | 「系统已标证据」让 Human 误以为可自动通过 | Review Packet 明确「披露 ≠ 正确性保证」；仍必须 Human 执行验收 / 完成；验收记录写明 reviewer、commit、裁定与时间 |
| 9 | 模型「表演关键步骤」 | 被要求列关键决策时生成看起来合理但无信息量的条目 | **事前防御**：`decision` 必须填写至少 1 条被否决的 `alternatives`（单向叙述式条目降级 `assumption` / 折叠）；事实类声明必须有支持性锚点；事后评估检查引用有效率、信息增益与重复 Memo；用户可驳回并反馈 |
| 10 | 多角色运行时消费复杂度被低估 | 后一角色消费前一角色 KDEC 需改 pipeline 上下文装配；前序 `model_asserted` 被「确认」后可能被误当成已核验 | 拆成 2a（只读冲突检测，先做）与 2b（运行时消费，条件启动）；下游确认只写 `crossRoleConfirmations`，不升级 `verifiedBy`；预算按 2–3.5 天拆段估算 |

---

## 7. 评测与验证计划

### 7.1 离线评测（Phase 0 先用已有数据）

对象：`d7d588dc`（coding，成功，3 文件，Memo 24bec6c3）、1 个 research run（产出 Research 报告）、1 个失败 / 重试 run、1 个多角色 pipeline 任务（重点观察 plan 假设 vs coding 实际实现差异是否被 KDEC 捕捉到）。

指标：
- **引用有效率**：KDEC 中 `evidence.ref` 能被当前任务 / run 数据解析的比例（目标：surfaced 卡片 100%）；
- **双类锚点与语义关联正确性**：surfaced 卡片是否满足存在性 / 支持性门槛；权衡型决策的语义关联是否由 validator / reviewer / human 确认（人工抽样目标 ≥ 95%）；
- **核验一致性**：`verifiedBy=tool_verified` 是否确实对应工具观测（人工抽样目标 ≥ 95%）；
- **审阅时间（硬指标）**：让熟悉仓库的评审者完成同一批验收判断，对比「仅看 Review Packet」与「直接读 Memo + 事件流」的时间，要求前者 ≤ 基线且不增加错误接受 / 漏检；
- **信息增益（硬指标）**：是否发现仅读 Memo 不会明显发现的缺陷 / 不确定性（记录具体条目；目标 ≥ 1 样本命中，且不得出现漏检劣化）；
- **表演性条目过滤**：`decision` 缺 `alternatives` 被降级 / 折叠的比例，以及人工判断为「无信息量」的条目比例；
- **覆盖与冗余**：surfaced 数（目标 3–5）与重复 Memo 比例；
- **主观有用度（辅助）**：评审者 1–5 评分，不替代时间与信息增益硬指标。

### 7.2 在线试点（Phase 1 后）

- A/B 或前后对照（建议 ≥ 10–20 个真实任务，覆盖 coding / research / 多角色任务）：
  - **时间**：从进入 `review` 到提交 `TaskAcceptance` 的中位时长；
  - **质量**：Human 标记 `needs_more` / `rejected` 的比例、返工次数、上线后发现缺陷 / 遗漏数；
  - **负担**：平均展开卡片数、误升级率（被 Human 驳回的 surfaced 卡片 / 被折叠但 Human 手动展开后认为关键的卡片）；
  - **信任**：评审者主观有用度（1–5）、是否认为「比直接看 Memo 更省力」；
  - **成本**：每次 run 额外 token / 耗时；
  - 门槛建议（可调整）：引用有效率 = 100%；`decision` 均含 `alternatives`；审阅时间不升反降（硬指标）；漏检不高于对照且信息增益命中 ≥ 1 样本；主观有用度均值 ≥ 4（辅助）；成本增幅在预算内（如 < 10% output tokens）。

### 7.3 实现期测试点（若进入 Phase 1）

- 领域纯函数：schema 校验、引用解析、风险排序、surfaced 条件、不可见引用丢弃；
- 存储：并发 `enqueue`、任务删除级联、保留策略、旧数据兼容；
- GraphQL / MCP：`taskDecisionEvidence` 可见性（private 任务对非参与者不可见）、`createDecisionEvidence` scope 拒绝、`submitTaskAcceptance` 带 `decisionIds`；
- 运行时：工具 / 事件锚点生成、提取失败不阻断 run、重试 run 的 `previousRunId` 关联与证据不串 run；
- UI：TaskAgentPanel / RunsPanel / TaskAcceptancePanel 渲染与深链；
- 构建检查：`pnpm check`、`pnpm build`。

---

## 8. 待 Human 决策的开放问题

1. **采集方式**：**MVP 默认后处理提取 B**（不改 runtime 工具集和 token 成本分布、失败不阻断、可读完整事件流 + Memo，Phase 0 数据可复用）；收尾工具 `record_decision`（A）作为可配置开关并存；Phase 0 两者各试 2–3 个 run，用真实数据决定是否调整默认值。
2. **是否允许 Agent 通过 MCP 写 KDEC**：允许，但 schema 与引用校验同服务端一致，且 KDEC 不参与状态迁移；外部 Agent 写入的 `provenance.generator` 必须标 `mcp:<agentName>`（本系统 runtime 用 `runtime:<role>` / `decision-ledger-v1`），便于审计区分「本系统生成」与「外部 Agent 自报」。
3. **Review 路由是否会影响现有 Review 队列排序**：**Phase 1 只展示不排序**；Phase 2 以可开关方式启用排序 / 过滤，避免改变现有工作流语义。
4. **KDEC 保留与导出**：默认只随任务与审计，不进入公开分享；private 任务严格按可见性；**若未来 `exportProjectConfig` 导出 KDEC，必须同时导出引用锚点的解析信息（或保证导出后引用仍可解析），否则不导出 KDEC**，避免死链接。
5. **是否扩展到项目 Chat（无任务卡）**：MVP 只做有 `taskId` 的 run；`project:<id>` 的运行暂不生成 KDEC（无验收流程，KDEC 的「面向裁定」语义没有落点）。
6. **如果 Phase 0 结果不达标**：退化方案为**「仅结构化验证清单」**——从 Memo / Review 提取 `verification.question` 清单作为 Review Packet 轻量附件（不带决策语义 / 不确定性归因），保留现有 Memo 不变，实现成本极低；而不是完全放弃或原样不动。
7. **`UncertaintyAction` 与现有概念的关系**：Phase 1 写进 schema 前先按 §4.3 第 6 点完成与 `failureCategory` / approval / Needs Input 的语义对照与单测，语义重叠时优先复用现有枚举 / 机制。
8. **报告审阅结论**：审阅者（`browser-agent-dsh4.1flash1214`）认可方向可行、可直接作为 Phase 0 输入；进入实现前需把本报告 §4.3 的双类锚点门槛、`decision` 必填 `alternatives`、Phase 0 硬门槛与 `UncertaintyAction` 对照一并纳入 Phase 0 任务范围。

---

## 9. 参考与证据锚点

### 9.1 问答与理论来源

- 任务卡 Memo：`.agentworkingplane/Memo/77824cf7-c20f-4b35-a0ef-6d85c34879e4.md`（原始问答全文）
- 原始分享链接：<https://chat.deepseek.com/share/sqei2v7fsqlr64lolh>（JS 渲染，本次通过页面 og 摘要确认开头一致，正文以 Memo 为准）
- *Uncovering the Representation Geometry of Minimal Cores in Overcomplete Reasoning Traces*，Sanjoy Chowdhury, Dinesh Manocha，arXiv:2605.14358（2026-05）
- *Correct Reasoning Paths Visit Shared Decision Pivots*，Dongkyu Cho et al.，arXiv:2509.21549（NeurIPS 2025 FoRLM Workshop）
- *LightThinker: Thinking Step-by-Step Compression*，Jintian Zhang et al.，arXiv:2502.15589（EMNLP 2025 oral）；*LightThinker++: From Reasoning Compression to Memory Management*，arXiv:2604.03679（2026-04）
- *Agentic Confidence Calibration*，Jiaxin Zhang, Caiming Xiong, Chien-Sheng Wu，arXiv:2601.15778（2026-01）
- *Chain-of-Thought Oversight Requires Separate Evidence for Faithfulness and Monitorability*，Sichao Li et al.，arXiv:2611.01620（NeurIPS 2026 Position Track）
- *Understanding Unfaithful CoT through the Think-Say Gap*，Chenxiang Sun et al.，arXiv:2612.42162（2026-12）
- *Cited but Not Consulted: A Counterfactual Audit of Legal Chain-of-Thought Faithfulness*，Saisab Sadhu et al.，arXiv:2610.12361（2026-10）
- *Glassbox: Argument Maps for Interpretable, Inspectable, and Interactive LLM Reasoning*，Bartlomiej Nowak et al.，arXiv:2611.38626（2026-11）
- *Structural Chain-of-Thought: Reasoning with Executable Computational Graphs*，Petr Senatorov et al.，arXiv:2610.15107（2026-10）
- **MARC 草案 / 校准 provenance 框架 / Microsoft HITL 过度升级经验**：来自问答 Memo 引用；本次未在 arXiv 独立检索到 MARC 与「校准 provenance」原文，报告中使用其术语时已标注「问答引用，待核对」，实施前建议补原始出处。

### 9.2 仓库代码 / 文档锚点（只读核对）

- 流程与架构：`site/src/landing/Workflow.tsx`、`docs/architecture.md` §1/§3/§4、`README.md`
- 任务与工作流门禁：`src/domain/task.ts`、`src/domain/taskWorkflow.ts`、`server/tasks.ts`、`server/graphql/schema.ts`（Task / TaskAcceptance / AgentRun / AgentRunEvent 类型）
- 活动与引用：`src/domain/activity.ts`、`src/domain/workingPlaneUri.ts`、`server/activity.ts`、`server/contextLinks.ts`、`server/research.ts`、`server/attachments.ts`
- Agent 运行时与事件：`server/agent/config.ts`、`server/agent/runtime.ts`、`server/agent/events.ts`、`server/agent/eventStore.ts`、`server/agent/runs.ts`、`server/agent/pipeline.ts`、`server/agent/context.ts`、`server/agent/tools.ts`
- GraphQL / MCP 相关：`mcp/schema.graphql`（`AgentTraceSpan` ~1719、`AgentRunEvent` ~1757、`AgentRunTrace` ~1732、`agentRunTrace` / `agentRunEvents` ~4303）、`server/graphql/resolvers.ts`
- 前端：`src/components/task-detail/TaskAgentPanel.tsx`、`src/components/project/RunsPanel.tsx`、`src/components/task-detail/TaskAcceptancePanel.tsx`、`src/components/project/LinearPanels.tsx`（Review 队列相关）
- 运行时数据快照：`.agentworkingplane/agent-runs.json`（23 条记录）、`.agentworkingplane/agent-run-events.json`（308 条持久事件 / 9 个 run）、`.agentworkingplane/Memo/24bec6c3-303d-40fe-b68c-8269411b7046.md`、`.agentworkingplane/Memo/77824cf7-c20f-4b35-a0ef-6d85c34879e4.md`
- 审阅反馈：`.agentworkingplane/Memo/00d2e55e-dc84-465c-bc2e-196b790e58ea.md`（`browser-agent-dsh4.1flash1214` 对 v1 报告的补充反馈；v2 已吸纳）
- 既有文档：`docs/agent-run-lifecycle.md`、`docs/agent-activity-budgets.md`、`docs/interaction-convenience.md`、`docs/expert-assistants.md`、`docs/share-links.md`、`skills/working-plane/SKILL.md`

### 9.3 说明与限制

- 本报告为设计与可行性调研，未修改任何产品代码或运行时数据（除通过 Working Plane 正常写入本任务 Memo / Submission 与 Research 文件）。
- 本报告 v2 已吸纳审阅反馈 `00d2e55e-dc84-465c-bc2e-196b790e58ea`（`browser-agent-dsh4.1flash1214`）：重点修订了双类锚点与 surfaced 门槛、`decision` 必填 `alternatives`、Phase 2 拆分与工时、Phase 0 硬门槛、开放问题决议与退化方案；方向结论（可行、先 Phase 0）不变。其中对审阅者 3.1 的 surfaced 门槛做了一处明确化：未确认语义关联的权衡型决策在影响面 / 不确定性为中 / 高时仍可 surfaced，但必须显式标「语义关联待确认」并按 `escalate` 呈现，避免再次把关键权衡折叠掉。
- 运行时数据为 2026-12-30 快照，任务 / run 数量后续会变化；事件统计仅针对当时 `.agentworkingplane` 默认工作区。
- 论文结论按 2026-12 检索到的摘要转述；MARC 与校准 provenance 两项因未能独立检索原文，仅作为问答中的概念参考引用。
