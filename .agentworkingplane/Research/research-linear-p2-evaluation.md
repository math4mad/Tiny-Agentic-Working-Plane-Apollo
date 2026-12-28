# Linear P2 阶段任务评估与设计报告

> 依据：`.agentworkingplane/Research/research-linear-app.md` 第 5.3 节（P2：按业务需求与资源再评估）。
> 评估基准：main @ `33feb86`（已完成 P0 全部、P1 全部及 Review 队列 / Inbox 修复）。
> 范围：本报告只做设计评估、成本 / 风险判断与继续 / 终止建议，不改产品代码（符合 AGENTS.md「每步先评估、不可行即提出终止请求」）。P2-1b 等条件实现任务需 Human 明确同意后再实施。

## 0. 结论总览

| 任务 | 评估对象 | 建议 | 下一步 |
| --- | --- | --- | --- |
| P2-1a | Initiative / Cycle 数据模型与可行性 | **有条件可行**：Initiative 轻量实体可行；Cycle 需先补 estimate / 时间盒语义，当前不建议做 | 如同意，仅对 Initiative 立项最小 PoC（P2-1b 范围收窄） |
| P2-1b | 试点实现与测试 | 待 P2-1a 结论与 Human 批准；当前不实施 | 等 Human 选择 Initiative 最小切片 |
| P2-2a | Customer / CustomerRequest 与外部 intake | **外部 intake 可行（Webhook / 公开表单 → Triage）**；Customer 实体后置，先做轻量外部 `source` + 路由规则 | 如同意，单独立项「外部 intake 最小切片」 |
| P2-2b | Triage Intelligence 建议与成本/隐私 | **不建议当前做 LLM 自动建议**（成本、误报、private 数据面、审计复杂度）；建议终止 / 长期 backlog，先做确定性关键词规则与重复提醒 | 终止请求：不进入 PoC |
| P2-3a | 自托管沙箱与 Review 队列可行性 | **终止云沙箱 / Workbench 方向**；保留现有本地 worktree + 审批（piGate）+ 人工 Review 队列 | 关闭该评估方向，已有 backlog 继续独立评估 |
| P2-3b | 轻量 PR 关联与 Release 归集设计 | PR 关联已由 P1-9 覆盖（Submission `prUrl/commitUrl/branch` + Review 队列）；完整 Release 实体**不建议**，可后置为轻量 branch/release 标签过滤 | 终止 Release 归集实现；保留 P1-9 最小实现 |
| P2-4a | 审计日志查询 UI/导出与 Webhook 订阅管理设计 | **条件可行**：审计查询已有 GraphQL + 设置页；补导出 CSV / 订阅管理有价值但企业需求未明确 | 先只做最小审计导出设计确认，Webhook 管理后置 |
| P2-4b | OAuth apps / SSO / SCIM 可行性 | **不建议立项**：无企业客户需求、扩大安全面、与自托管单实例定位不匹配；现有 Agent Token / 远程 MCP scope / readOnly 已覆盖主要集成场景 | 终止请求 / 保持 backlog |

---

## 1. P2-1 Initiative / Cycle（P2-1a 设计评估）

### 1.1 现状与证据

- 规划层现状：`Area → Project → Task`（`server/workspaceOrg.ts`、`.agentworkingplane/projects.json`）；`Proposal` 是任务聚合总卡片（`src/domain/proposal.ts`，`proposalId` 归属，`parentId` 支持提案卡片堆，进度由任务实时派生），**不应修改 Proposal 语义去承载战略层**。
- 已有 `Milestone`（项目内阶段 + targetDate + 实时进度）和 `ProjectUpdate` 健康度（`src/domain/milestone.ts`、`server/milestones.ts`、Project Overview/Timeline）。
- `Task` 无 `estimate` 字段，无时间盒（start/end/cooldown）概念；无 Team 实体，只有 Workspace / Area / Project / Proposal。
- 现有统计能力：`Insights`（`src/domain/insights.ts`）已有 lead/cycle time、完成率等，但创建/完成时间只到 task 级别，无可用于 sprint 容量估算的估算值。

### 1.2 Initiative 设计评估

**建议**：可做一个独立、加性、低耦合的 `Initiative` 实体，挂多个 Project，**不改 Proposal 语义**。

- 数据模型（`initiatives.json`，独立文件，additive）：
  - `id, title, description, status(proposed|planned|active|completed|canceled), priority, ownerId, targetDate, projectIds[], parentId?, version, createdAt, updatedAt, createdBy`
  - 不做多 Team / 多父倡议（Linear 最多 5 层 / 多父）——先最多 1 层父倡议，或直接单层；`projectIds` 可多对多。
  - 健康度可复用 ProjectUpdate / 手工状态，不在 Initiative 冗余存进度；进度由关联项目任务实时派生或展示项目列表。
- 权限：workspace 级实体，所有成员可读，owner/admin 可写（与 Proposal/SavedView 一致）；`private` 任务不进入派生统计。
- GraphQL/MCP：`initiatives / initiative / createInitiative / updateInitiative / deleteInitiative`，scope 复用 `WORKSPACE_READ/WRITE`；MCP operations 同步生成。
- UI：项目页或侧栏「Initiatives」视图（列表 + 状态/优先级/负责人筛选、关联 Projects、目标日期），Project 详情显示所属 Initiative；`Context Links` 支持 `workingplane://workspace/<id>/initiative/<id>`（需扩展 URI kind）。
- 成本：中低（领域纯函数 + 存储 ~1 文件 + GraphQL + 一个只读/CRUD 面板 + 测试），不影响任务状态机与 Agent 门禁。
- 风险：与 Proposal 概念混淆（需文案明确：Proposal=任务聚合卡片，Initiative=战略目标集合）；多对多删除/归档级联要定义清楚（删除 Initiative 只解除关联，不删 Project）。

### 1.3 Cycle 设计评估

**建议：当前终止 / 暂不实施 Cycles。** 原因：

- 本应用无 Team 实体、无 `estimate`、无迭代节奏与历史速度，需要新增 capacity/rollover/cooldown/时区/自动创建下一 Cycle/未完成滚动等一整套状态机；会与现有 `Task.bucket` / `list` / `board` / `SaveView` 过滤产生大量耦合。
- 增加估点字段与 Cycle 归属会改变任务表单、SavedView 过滤维度、Insights 指标口径、MCP schema 与 Agent 提示词，投入产出比低；当前任务卡数量与团队规模尚未证明需要时间盒。
- 如未来需要，建议先做 **Project 级轻量迭代标签**（`cycleId?` + 起止日期 + 自动 rollover 仅为视图过滤），不做 Team 级容量预测与自动排期。先决条件：`Task.estimate`、SavedView 支持 cycle 过滤、Insights 按 cycle 聚合至少三项落地并有真实使用数据。

### 1.4 P2-1b 建议

- 若 Human 同意，P2-1b 只做 **Initiative 最小实现**（领域 + 存储 + GraphQL/MCP + 基础列表 UI + 测试/文档），Cycle 不进入实施。
- 估时：领域/存储/GraphQL/MCP ~0.5–1 天，UI + i18n + 测试/文档 ~1 天；不改现有任务 schema（仅 additive URI kind / 导航入口）。

---

## 2. P2-2 Customer Requests / 外部入口 / Triage Intelligence

### 2.1 P2-2a Customer / CustomerRequest 与外部 intake 设计评估

**现状**：P1 已有任务 `origin`（`manual|agent|form|webhook|import`）、`triageState`（`pending|accepted|declined|duplicate|snoozed`）、Triage Rules（关键词/标签/来源 → 负责人/标签/优先级/项目/专家）、Triage 面板与 GraphQL/MCP（`server/triage.ts`、`src/domain/triage.ts`）。`createTask` 仍只接受已认证 Human/Agent；Forms 面板是登录后项目内表单；Automations 的 inbound webhook 只触发 Agent 运行，不创建 Task。无 Customer 实体、无匿名公开入口、无邮件接入。

**外部 intake 评估（可行）**：

- 最小切片：**只读/受限 Webhook 入站创建 Triage Task**，复用现有 `origin: 'webhook'|'form'` + `triageEnabled` + `triageRules`，不新增 Customer 实体。
  - 新增每工作区/项目 `intakeWebhook` 配置（secret 哈希存储、启用开关、默认项目、默认标签/优先级、rate limit），或复用 Automation webhook secret 机制；HTTP `POST /intake/<token>`，只接受 JSON `{title, body, email?, source?}`，长度/字段校验；不受 Agent Token 权限约束但仅能创建进入 Triage 的任务，不能读数据。
  - 公开表单：可复用现在的 Forms 模板配置 + 无登录分享 token，渲染只写表单 → 创建 `origin:'form'` 任务到 Triage；需要防滥用（captcha/速率限制/字段白名单），先不做匿名自由评论/附件以免存储滥用。
  - 邮件：依赖 SMTP/IMAP 或第三方 inbound email 服务，且多租户地址/反垃圾/附件扫描成本高 → **不建议**早期实现；如需要，先通过 Webhook 接 Zapier/Make/邮件网关。
- **Customer / CustomerRequest 实体（后置）**：
  - 如果未来多客户反馈场景成立：`Customer`（workspace 级：id, name, domains[], tier/status, custom fields, createdBy）与 `CustomerRequest`（customerId, taskId, title/body, source, createdBy）；通过 Context Links 关联 Task/Project；权限与 private 任务参与者校验必须一致，不允许通过 Customer 反向泄漏 private 任务标题。
  - 当前单用户/内部协作场景无客户数据，先建实体只会增加 UI/迁移/权限维护成本；建议等有外部反馈来源和 ≥ 真实客户数后再设计。
- **建议**：P2-2a 结论为「外部 Webhook / 公开表单 → Triage 可行且可小切片；Customer 实体与邮件入口暂时终止/后置」。若 Human 同意，另立实现任务（不在本 P2 评估任务中直接改代码）。

### 2.2 P2-2b Triage Intelligence 建议与成本/隐私评估

**现状**：已有确定性 `triageRules`（关键词、标签、来源、优先级、项目等）与 `ContextMap/ContextLinks`（`server/contextMap.ts`、`server/contextLinks.ts`；`server/agent/context.ts` 对 private 任务有显式过滤），已有服务端 Mastra Agent + usage ledger（可记录 token/费用），但当前 Triage 面板无 LLM 建议、无向量索引、无相似任务去重检测。

**方案**：Triage Intelligence 可提供字段建议（project/priority/tags/assignee/expert）与相似/重复任务建议，人工确认后应用；可选自动应用低风险字段。

**成本 / 隐私 / 风险**：

- 每个新任务都调用 LLM（标题 + 正文 + 可见上下文）成本随 intake 量线性增长；需要模型预算、超时、批量/异步队列与失败降级（Triage 可用性不能被模型阻塞）；usage ledger 可计量但需新增每任务建议成本上限与配额。
- private 任务绝不能进入共享 ContextMap / 其他用户索引；跨任务相似检索需要按当前主体权限过滤候选，否则会通过相似建议泄漏 private 标题/内容；需要独立审计与「建议来源」记录。
- 误报 / 漏报会导致错误分诊或错误合并（duplicate 会迁移 Activity）——自动应用风险高，只能先人工确认；而当前工作区任务量小、规则足够，使用价值未验证。
- 需要先补评估集（历史任务回放、准确率/成本基准）和可关闭开关、按工作区策略允许模型。

**建议**：**当前终止 LLM Triage Intelligence PoC，保持 backlog（长期）**。替代方案：先用 100% 确定性规则 + 轻量相似标题检测（本地 token/Jaccard，不调用模型、不出工作区）验证需求；等外部 intake 上线且 Triage 队列日均量达到阈值后再重新评估。

---

## 3. P2-3 自托管沙箱 / Review 队列 / Releases

### 3.1 P2-3a 自托管沙箱与 Review 队列可行性报告

**现状**：

- Agent 工具 `write_file`（路径限制工作区、禁止 `.agentworkingplane`/`.git`/`node_modules`/`workspaces`，仅允许 Stage/Research `.md` 例外）、`run_command`（白名单命令、无 shell、超时、不继承模型密钥）与 `dispatch_cli_agent`（pi RPC）；高风险工具统一由 piGate `WORKING_PLANE_AGENT_APPROVED_TOOLS` + 工作区策略双重放行（`server/agent/approval.ts`、`server/agent/tools.ts`）；执行发生在服务器本机工作区目录。
- 已有 `git worktree` 并行开发实践（P1 阶段实际使用独立 worktree + 分支 + 合并），但**不是自动沙箱**：同一 OS 用户进程、共享网络/文件系统视图；`run_command` 白名单仍可执行 `node`/`pnpm` 脚本，理论上可读用户可读的任意主机文件（工具描述的工作区根目录限制不等于 OS 隔离）。
- Review 队列（P1-9）：`status=review` + `reviewStatus` + Submission 的 `prUrl/commitUrl/branch` 展示、pending_human/agent_reviewing/approved/changes_requested 派生、人工验收；已覆盖轻量人工 Review 工作流。
- 已有 backlog 提案《按工作区 Agent 沙箱与资源隔离》（`6e6f3137…`）已覆盖该方向，不应重复立项。

**威胁模型**：恶意/被提示注入的 Agent 写入宿主机文件或越权读 `.env`/SSH key/其他工作区数据；`run_command` 通过 `node -e`/依赖脚本逃逸白名单；资源耗尽（CPU/内存/磁盘/子进程）；外联泄漏数据；并发任务相互污染。当前 piGate 是**审批门禁而非隔离原语**，不能当沙箱。

**隔离原语与成本**：

- 完整方案需要容器/微虚拟机（Linux: bubblewrap/nsjail/Firecracker/Docker rootless，macOS: Seatbelt sandbox-exec 或容器虚拟机）+ 每任务独立挂载/只读基础镜像 + cgroup 资源限制 + 默认断网/出站 allowlist + 审批桥接 + 镜像供应链扫描；跨 macOS/Linux 开发与自托管部署一致性成本高，且与当前「服务端直接操作工作区根目录、单进程 JSON 文件存储」架构冲突。
- 轻量中间方案：保留 worktree + 只读挂载/路径 allowlist + 更严格命令白名单（禁止 `node -e`/任意脚本？）仍不是安全边界，只降低误操作风险。

**与 Review 队列衔接**：云沙箱（Workbench/云端 IDE/自动 PR Diff Review）属于重资产，与自托管定位不一致；现有「本地 worktree + 审批 + 人工 Review 队列 + Submission 链接」已能支撑 Human-Agent 协作闭环。

**建议（终止请求）**：**终止 Self-hosted Sandbox / Workbench / 云 Review Agent 方向**；不进入实现。安全上先把「piGate 是审批不是隔离」写入文档/提示词，保持显式 `WORKING_PLANE_AGENT_APPROVED_TOOLS` 默认拒绝（当前已经是默认拒绝）；若未来有强隔离需求，由已有 backlog 提案单独按 OS 平台评估（优先 Docker/容器而非自研沙箱）。

### 3.2 P2-3b 轻量 PR 关联与 Release 归集设计

**现状**：Submission 已有 `prUrl` / `commitUrl` / `branch` 字段（http/https URL 校验、branch 字符校验），TaskActivity 展示链接，ReviewQueuePanel 展示最近代码关联（`src/domain/reviewQueue.ts`、`server/reviewQueue.ts`、`SubmissionDialog.tsx`）。没有 Release 实体、没有 GitHub/GitLab 集成、没有自动 PR 同步。

**评估**：

- **轻量 PR 关联**：已由 P1-9 完成最小版本（手工填写 PR / commit / branch URL 并在 Review 队列汇总），满足「不接 GitHub API、不存 diff」的定位；无需再建 Repository/PR 同步表（需要 OAuth App/Webhook、速率限制与私有仓库权限，成本高）。
- **Release 归集**：完整 Release 需要 Release pipeline、环境、自动规则（路径/标签/PR 合并事件）、CI/CD 集成（Linear Business 级重能力）；本应用无 CI/CD 接入与 Git 托管权限，且 Release 实体与任务/Submission 关系复杂（一个任务多个 Release、跨项目）、UI/查询成本高。可考虑的轻量替代：在 Submission 已有 `branch`/`commit` 基础上增加可选自由文本 `releaseTag`（或在任务标签/SavedView 过滤），即可按发布批次筛选任务；不新建 Release 实体、不做自动流水线。
- **建议**：**终止完整 Release 归集实现**；PR 关联维持 P1-9 现状（不重复建设）；如未来有明确发布管理需求，先做 `Task/Submission.releaseTag` 字符串过滤的极小切片（单独提案）。

---

## 4. P2-4 企业治理：审计日志 / Webhook 管理 / OAuth / SSO-SCIM

### 4.1 P2-4a 审计日志查询 UI/导出与 Webhook 订阅管理设计

**现状**：

- 审计：`~/.agentworking-plane/audit-log.jsonl`（append-only，独立队列，`server/audit.ts`），记录 actor/action/target/workspaceId/detail/metadata；已有 GraphQL `instanceAuditLog`（实例管理员）与 `workspaceAuditLog`（工作区 owner/admin），Settings 实例管理台 / 工作区 Agent 管理页已有分页列表与 action 过滤（`InstanceAdminSection.tsx`、`WorkspaceAgentAdminSection.tsx`）；没有导出 CSV/JSON、没有全文/时间范围/actor 过滤 UI、没有 SIEM 推送。
- Webhook：出站任务状态 hook `WORKING_PLANE_TASK_HOOK_URLS`、Agent session webhook `WORKING_PLANE_AGENT_SESSION_WEBHOOK_URLS` 都是环境变量配置；Automations 支持入站 webhook（secret）和任务事件触发；没有工作区级出站订阅管理表/UI/签名/重试/死信/多事件类型；P1 MCP connectors 是外部 MCP 工具调用，不是事件订阅。
- 权限：审计日志含实例级（跨工作区）与工作区级，UI 已按角色隔离；`audit-log.jsonl` 无 token/密钥（代码 clip/不写入）。

**设计评估（最小增量）**：

1. **审计日志查询/导出（可行，中低工作量）**：
   - 已有查询扩展：`from/to` 时间范围、`actorId/actorKind`、`workspaceId`（按权限）、`limit` 上限；导出 `exportAuditCsv(filter)`（仅 owner/admin，流式/按页最多 N 条，CSV 转义，不导出 metadata 敏感字段）。
   - 实例管理台「审计日志」加时间/actor 过滤 + 导出按钮；工作区设置复用同组件显示本工作区审计。
   - 成本低，风险主要是导出文件大小与权限校验；不改存储格式。
2. **Webhook 订阅管理（建议后置）**：
   - 若做：新增 `webhookSubscriptions.json`（id, workspaceId, url(https/本地开发 http), events[], secret（哈希或加密存储，读取不回显）, enabled, timeout/retry, createdBy, lastDeliveryAt/lastError），投递复用现有 `taskHooks` / `sessionWebhook` 出站并加 HMAC 签名、重试/退避、审计。工作区 owner/admin 配置，URL SSRF 校验（禁止内网/元数据地址，允许显式 localhost dev?）。
   - 涉及安全面（SSRF、签名、重试队列、多实例重复投递）较大；当前需求未明确，且可用环境变量满足内部自用 → **建议后置/仅保留设计**。

**建议**：P2-4a 结论为「审计查询增强 + CSV 导出可做最小切片；Webhook 订阅管理后置」；待 Human 决定是否立项审计导出（估时 ~1 天）与 Webhook 管理（估时 ~2–3 天，需安全评审）。

### 4.2 P2-4b OAuth apps / SSO / SCIM 可行性评估

**现状**：认证为用户名 + 密码（scrypt）+ HTTP-only Cookie 会话（`server/auth.ts`）；实例角色 instance_owner/instance_admin/member + 工作区角色 owner/admin/member；已有 Agent API Token（7 Scope、工作区绑定、可吊销、P1 增加 `readOnly` / `allowedProjectIds`）、远程 MCP `/mcp` 与 `/readonly/mcp`（无状态 JSON-RPC，按 Token Scope/只读过滤）、实例管理台/Fleet/审计；无 OAuth 2.1 授权服务器/动态客户端注册、无 SAML/SSO、无 SCIM、无 OAuth application 平台。

**评估**：

- OAuth apps / OIDC IdP / SAML / SCIM 都是企业采购驱动的重安全能力：需要 PKCE/授权码/refresh token/token 轮换、客户端注册与同意页、管理员审批、作用域与租户隔离；SAML 需要签名/证书/元数据/断网故障处理；SCIM 需要用户/组 Provisioning/Deprovisioning 与幂等；当前仓库无企业客户需求与运维支持能力。
- 现有 Agent Token + 远程 MCP readOnly/allowedProjectIds + GraphQL Cookie 会话已覆盖内部自动化与 Agent 接入；自托管单实例定位下，SSO/SCIM 可由反向代理（如 oauth2-proxy / Tailscale）承担，不必内置。
- **建议（终止请求）**：**不建议立项 OAuth apps / SSO / SCIM**，保持 backlog 关闭；仅当出现明确企业客户合同需求时单独立项，不在当前路线图投入。

---

## 5. 后续执行建议（需 Human 批准）

1. **P2-1a / P2-1b**：批准后仅做 Initiative 最小实体 + UI/GraphQL/MCP/测试（Cycle 不做）。
2. **P2-2a**：批准后单独立项「外部 Webhook / 公开表单 → Triage 最小切片」，Customer 实体与邮件暂不做。
3. **P2-2b / P2-3a / P2-3b(Release) / P2-4b**：建议按终止请求关闭对应评估方向，不投入实现。
4. **P2-4a**：如同意，先立项最小「审计日志时间/actor 过滤 + CSV 导出」，Webhook 订阅管理后置。
