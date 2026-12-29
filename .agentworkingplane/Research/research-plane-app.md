# Plane 功能调研报告：与本应用（Working Plane Apollo B/S）的差异及可吸纳建议

> 日期：2026-12-29
> 对应任务：`e6921838-9a54-4f81-8c86-5df95e1496d7`（调研 plane 的功能）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/e6921838-9a54-4f81-8c86-5df95e1496d7`
> 调研对象：Plane（<https://plane.so>），产品文档 <https://docs.plane.so>、开发者文档 <https://developers.plane.so>、定价页 <https://plane.so/pricing>
> 调研方式：读取官方 `llms.txt` 索引并抓取核心页面的官方 Markdown 版本（`docs.plane.so/<path>.md`、`developers.plane.so/<path>.md`）+ 产品/定价页；只读公开文档，未登录 Plane Cloud 工作区、未创建任何 Plane 数据、未使用或记录任何密钥
> 说明：本报告对比的「本应用」以当前仓库 `main`（含已落地的 Linear P1 吸纳项：Triage、任务关系、Automations、全局搜索/命令面板、batchUpdateTasks、Documents、MCP connectors、远程只读 MCP、Review 队列、Saved Views、Milestones/Project Updates、Inbox 等）为准；不修改产品代码

---

## 1. 结论摘要

1. **Plane 是「Agentic work infrastructure / AI 原生项目与知识管理平台」**，不只是看板工具。官网把产品归纳为 **Work（项目与工作项）+ Wiki（知识库）+ Plane AI** 三块，加上 **Intake（工作入口）+ Automations/Runner（流程自动化）+ 开发者平台**；面向团队（含 Human 与 AI Agent）提供从需求收集、规划、执行、评审到知识沉淀的完整闭环。
2. **Plane 的核心对象模型分层清晰**：Workspace → Project → Work item（带项目前缀编号如 `WEB-142`），横向挂载 **State（5 个状态组）→ Work item type / Custom properties → Cycle（时间盒）→ Module（交付模块）→ View / Layout → Page / Wiki → Milestone / Initiative / Release / Customer → Intake → Triage → Teamspace**；每项目可按 feature 开关裁剪功能，支持 Work item 类型级自定义属性与公式。
3. **Plane 的商业/开源分版是「代码库分版 + 许可证解锁套餐」**：
   - **Community Edition**：AGPL v3.0 开源，能力等于 Cloud Free；
   - **Commercial Edition**：闭源，内嵌 12 个免费席位，Pro/Business/Enterprise Grid 用许可证解锁；
   - **Airgapped Edition**：仅 Enterprise Grid，面向完全隔离网络。
   - Cloud/自托管套餐：Free（12 用户）、Pro（$8/月/席，年付 $6）、Business（$15/月/席，年付 $13）、Enterprise Grid（定制）；AI credits 500/1000/席/月（Cloud），自托管 BYOK。
4. **Plane 的工作项能力比本应用当前 Task Card 更「可配置」**：状态按 Backlog/Unstarted/Started/Completed/Cancelled 5 组归类并可自定义命名；Work item types + 文本/数字/下拉/布尔/日期/成员/评分/滑块/公式等自定义属性；必填属性；父/子工作项（可跨项目）、阻塞/被阻塞/关联/重复关系、时间线依赖；模板、重复工作项、批量操作、时间跟踪/Worklog、估算均按项目 feature 开关。
5. **Plane 的「流程治理」比本应用更产品化但更偏付费套餐**：Business 支持每项目单条默认 Workflow；Enterprise Grid 再加多 Workflow（按 work item type）、**Approval flow（审批流）**、transition conditions、Workspace Governance（工作区级统一管理状态/类型/属性/工作流/自动化）。本应用的 `open → in_progress → review → completed` 状态机与「证据门禁 + Human 验收」更严格、更贴合 Agent 交付，Plane 的「可配置状态类别 + 审批节点 + 条件」可作为扩展思路。
6. **Plane 的自动化与 AI Agent 形成完整分层**：
   - **Automations**：默认自动化（自动归档、自动关闭、到期提醒）+ 自定义规则（trigger → condition → action）；Business 项目级，Enterprise Grid 支持工作区级、webhook/run script 动作、定时/Cron 触发；**Plane Runner** 用 JavaScript/TypeScript 写脚本、Functions 库、PQL 自定义函数，沙箱内调用 Plane SDK。
   - **Plane AI**：Ask / Build / Autopilot 三种自主级别；可查询、生成图表、创建工作项、页面内校对/改写、重复检测、标签预测；有 Skills、Memory、MCP connectors、用量/credits。
   - **Agents**：Pro 起的工作区级 AI Agent，可 @提及、被指派、按工作项事件或固定/Cron 计划触发；有独立 bot 身份、项目范围、Web 访问白名单、Connector 工具白名单与凭据策略、**Skill** 复用、月度 credit 上限、**Sessions**（Created / In Progress / Needs Input / Completed / Stopping / Stopped / Failed / Stale）、thought/action/response/elicitation/error 活动流与侧边栏回放。
   - **第三方 Agent 平台**：OAuth App 开启 App Mentions 即可安装成 bot 用户，Plane 通过 **AgentRun + AgentRunActivity + Webhook + Signals（continue/stop/auth_request/select）** 与 Agent 双向交互，有完整 run 生命周期与状态。
7. **Plane 的开发者平台成熟度高**：REST **API v2**（`/api/v2/`，`X-Api-Key` 个人 Token 全权限 / OAuth 2.0 细粒度 Scope / OAuth Bridge、offset+cursor 分页、过滤/排序/稀疏字段/expand、仅 PATCH、RFC 9457 problem+json 错误码、限流 `429 + Retry-After`）；**Webhooks v2**（点号事件名、`X-Plane-Signature` HMAC-SHA256、`delivery_id/event_id/previous_attributes`、PQL 过滤、重试）；官方 Node/Python SDK；**MCP Server 30 个工具 / 207 个 action**（托管 OAuth、访问令牌、本地 stdio 同面）；**Plane Compose** 以 YAML 做 Project-as-Code（`clone/pull/push/diff/validate/schema sync`）。
8. **Plane 的知识协作与界面体验明显领先**：Pages 分项目页 / Workspace Wiki（Collections）/ Teamspace 页；支持嵌套、实时协作/多人光标、离线编辑、页面评论与内联评论、Synced blocks、版本历史对比/恢复、发布公开链接、导出 PDF/Word/Markdown、页面分析、Databases 区块（Enterprise Grid）、Microsoft Office 文件在线编辑；全局 **Power K 命令面板 + 搜索**、Drafts、Stickies、Home 小组件、项目发布为公开看板、移动端/桌面端。
9. **Plane 的权限/安全/治理体系比本应用重**：Workspace Owner/Admin/Member/Guest + Project Admin/Contributor/Commenter/Guest；Enterprise Grid 自定义角色与权限组、条件授权（creator/lead）、Work item security audiences、SSO/SAML/OIDC/LDAP/IdP 组同步、审计日志（含 API/导出，读取本身也记账）、Argus 敏感数据/PII 扫描；本应用目前偏「实例 + 工作区 + 私有任务 + Agent Token Scope」的轻量治理。
10. **与本应用的根本差异**：
    - Plane = 成熟商业化的「通用项目管理 + Wiki + AI Agent 工作平台」，强在**对象模型完整度、可配置字段/工作流、视图与知识协作体验、API/Webhook/MCP/Compose 开发者生态、企业治理与套餐商业化**；
    - 本应用 = 自托管 B/S、Apollo GraphQL 驱动的「**Human + Agent 协作平面**」，强在 **Task Card 一次下发多角色 Team、Memo/Submission/Review 证据闭环、Agent 不能 completed 的硬门禁、Proposal 聚合、Research/Stage/References/Retro 知识沉淀、Expert/Memory/Context Links/RAG、AgentRun Trace、Agent Token Scope / 项目范围 / 只读 MCP、多工作区隔离与成本账本**。
11. **当前应用已吸收 Linear P1 后，最值得继续借鉴 Plane 的不是「重造 Jira」，而是补齐六类协作基础设施**（仅建议，待 Human 同意）：
    - **P0**：① **任务级讨论/评论 + @提及 + 订阅者**（当前只有 Memo/Submission/Review/Acceptance 与 Document 评论，缺通用任务评论线程），并与 Inbox/Context Links/Agent 触发衔接；② **Webhook 投递协议升级**（HMAC 签名、`event_id/delivery_id` 去重、`previous_attributes`、失败重试/投递日志）；③ **项目级/工作区级公开只读视图或看板发布 + 导出**（对外同步进展的最小闭环）。
    - **P1**：④ **Cycle（时间盒迭代）与 Module（交付模块）**（已有 Milestone/Project Update/SavedView/Insights，可补齐团队节奏与范围分组）；⑤ **Work item 类型/自定义属性/必填校验/估算/时间跟踪** 的轻量版（避免把所有字段堆进 Task Card，可只对项目开启）；⑥ **可复用 Skills 库 + Agent 触发增强**（把 Expert/guidance 沉淀为可挂载 Skill；补充「评论提及触发 Agent」「Scheduled/事件触发 + 会话 Needs Input 恢复」体验）；⑦ **Workspace/Project Template + 声明式 YAML（Plane Compose 式）导入导出**（配置即代码、团队模板、Agent/工作流可复制）；⑧ **Intake 外部表单/邮件入口**（当前有内部 Triage + webhook，缺面向非成员的公共表单）；⑨ **项目级角色 + 访客/Commenter + 审计日志查询/导出**。
    - **P2**：⑩ 真实时协同编辑/在线评论（当前 Documents 是版本化 Markdown，非 CRDT 实时协作）；⑪ Wiki Collections / Synced blocks / 页面 Databases / 页面分析；⑫ 移动端/PWA、Stickies、Drafts、收藏；⑬ SSO/SAML/OIDC/LDAP、自定义角色/GAC、Work item security、敏感数据扫描；⑭ Releases / Customers / Initiatives / Teamspaces 等更重规划层；⑮ 从 JSON 文件迁移到数据库/队列（Plane 架构参考，但不宜直接照搬其多服务复杂度）。

---

## 2. 调研方法与信息源

### 2.1 实际读取的官方文档

通过 `docs.plane.so/llms.txt`、`developers.plane.so/llms.txt` 获取目录后，以 `.md` 直链批量抓取并核对（缓存于本地临时目录，未改动仓库外任何业务数据）：

- **产品**：`introduction/core-concepts`、`introduction/home`、`workspaces/overview`、`core-concepts/issues/states`、`work-items/work-item-properties`、`work-items/work-item-details`、`work-items/create-and-manage-work-items`、`work-items/custom-relations`、`core-concepts/cycles`、`core-concepts/modules`、`core-concepts/views`、`core-concepts/issues/layouts`、`core-concepts/issues/plane-query-language`、`core-concepts/issues/estimates`、`core-concepts/issues/time-tracking`、`core-concepts/issues/bulk-ops`、`core-concepts/issues/timeline-dependency`、`core-concepts/projects/overview`、`core-concepts/projects/project-overview`、`core-concepts/projects/initiatives`、`core-concepts/projects/recurring-work-items`、`core-concepts/intake`、`intake/overview`、`intake/intake-forms`、`customers`、`projects/milestones`、`releases`、`teamspaces`、`pages/overview`、`pages/wiki`、`pages/editor`、`pages/databases`、`pages/collaboration`、`pages/version-history`、`workflows-and-approvals/workflows`、`automations/overview`、`automations/custom-automations`、`automations/plane-runner`、`ai/plane-ai`、`ai/agents/overview`、`ai/agents/agents-create`、`ai/agents/agent-triggers`、`ai/agents/agent-access`、`ai/agents/agent-sessions`、`ai/mcp-connectors`、`ai/mcp-server`、`communication-and-collaboration/comments-and-activity`、`communication-and-collaboration/notifications`、`communication-and-collaboration/inbox`、`core-concepts/analytics`、`dashboards`、`roles-and-permissions/overview`、`roles-and-permissions/member-roles`、`templates/work-item-templates`、`templates/project-templates`、`core-concepts/drafts`、`core-concepts/power-k`、`core-concepts/stickies`、`workspaces-and-users/search-workspace`、`workspaces-and-users/audit-logs`、`workspaces/trash`、`core-concepts/export`
- **开发者**：`api-reference/v2/introduction`、`api-reference/v2/authentication`、`api-reference/v2/pagination`、`api-reference/v2/filtering-and-ordering`、`api-reference/v2/errors`、`api-reference/v2/migrating-from-v1`、`dev-tools/intro-webhooks`、`dev-tools/mcp-server`、`dev-tools/mcp-server-tools`、`dev-tools/agents/overview`、`dev-tools/agents/building-an-agent`、`dev-tools/agents/signals-content-payload`、`dev-tools/build-plane-app/overview`、`dev-tools/build-plane-app/create-oauth-application`、`dev-tools/build-plane-app/choose-token-flow`、`dev-tools/build-plane-app/webhooks`、`dev-tools/build-plane-app/oauth-scopes`、`dev-tools/plane-compose`、`dev-tools/plane-compose/project-files`、`dev-tools/plane-compose/sync-projects`、`dev-tools/plane-compose/workspace`、`dev-tools/openapi-specification`、`self-hosting/self-hosting-101`、`self-hosting/editions-and-versions`、`self-hosting/plane-architecture`、`self-hosting/methods/overview`
- **商业/页面**：<https://plane.so>、<https://plane.so/pricing>（2026-12-29 页面内容）

### 2.2 本应用核对依据

- `README.md`（功能清单、部署、Agent、用量账本、Linear P1 吸纳记录）
- `docs/linear-p1.md`（Triage/关系与工作流/Automations/搜索与命令面板/Guidance & MCP connectors/Insights/Documents/远程只读 MCP/Review 队列的实际落地）
- `mcp/schema.graphql`（当前 GraphQL 类型与字段：Task、SavedView、TriageRule、Automation、Document、AgentRun、Expert、Memory、Milestone、ProjectUpdate 等）
- `.agentworkingplane/Research/research-linear-app.md`（对标上下文，但注意本报告不重复其已落地 P0/P1 建议）

### 2.3 局限

1. **未登录 Plane Cloud / 未连接 Plane 实例**：没有实际点击 UI 或调用 Plane API；所有结论来自官方产品文档、开发者文档与定价页，付费套餐/企业版能力按文档与定价表描述，未做实测。
2. Plane 迭代较快（文档页面显示 2026-12 仍在更新，如 Workflows、PQL functions、Agents、Plane Compose v0.5.2），部分功能标注 Pro/Business/Enterprise Grid/self-hosted 配置门槛，实际可用性以具体实例版本与计划为准。
3. 本应用为原型/早期阶段，代码与文档持续演进；本报告对比基于当前仓库状态，未逐一运行 UI 验证所有已存在功能，仅对 GraphQL schema/docs 做只读核对。
4. 本次为调研任务，**未修改任何产品代码/数据**，只在 Research 目录写入本报告并完成任务卡状态流转。

---

## 3. Plane 功能全景

### 3.1 定位、产品矩阵与版本

Plane 官网定位为 **"Project management and knowledge management for teams and agents"** / "agentic work infrastructure: a shared system for projects, knowledge, and work intake, where people and supported AI agents can act with context, ownership, permissions, and history visible."

| 维度 | 事实（文档/定价页） |
| --- | --- |
| 三大产品块 | **Work**（项目/工作项/周期/模块/视图/分析）、**Wiki**（知识库 Pages/Collections）、**Plane AI**（助手 + AI Agents + Memory + Skills + MCP connectors） |
| 交付形态 | Plane Cloud（多租户托管）；Self-hosted **Community**（AGPL v3.0，能力=Cloud Free）；Self-hosted **Commercial**（闭源，内置 12 免费席位，可许可证升级 Pro/Business/Enterprise Grid）；**Airgapped**（仅 Enterprise Grid，100 席起，离线许可证） |
| 套餐与价格 | Free $0（12 用户，Projects/Work Items/Cycles/Modules/Views/Intake/Estimates/Project Pages）；Pro $8/月/席（年付 $6，500 AI credits/席/月，Wiki、Time Tracking、Templates、Dashboards、Initiatives、Teamspaces、Integrations、Guests）；Business $15/月/席（年付 $13，1000 credits，Project Templates、Recurring Work Items、Intake Forms/Email、Nested Pages、Single Workflow、Customers、Advanced Widgets）；Enterprise Grid 定制（多 Workflow + Approvals、GAC/custom roles、LDAP、API 审计日志、Work item security 等） |
| 认证/合规 | Cloud 与自托管宣称 ISO 27001、SOC 2 Type II、HIPAA、GDPR；提供 SSO/SAML/OIDC、LDAP（Enterprise）、IdP 组同步、审计日志、PII 扫描 Argus |
| 客户端 | Web；iOS/Android；macOS/Windows/Linux 桌面端 |

### 3.2 对象模型与信息架构

```text
Workspace（组织/客户隔离，slug ≤48 字符）
├── Projects（public/private，项目标识符 ≤10 字符，如 WEB-142）
│   ├── Work items（核心工作单元，可嵌套子工作项、关系、依赖、附件、评论、Activity）
│   ├── Cycles（项目内时间盒，可并行/自动排期/手动推进）
│   ├── Modules（项目内交付模块：lead/members/日期/状态/进度）
│   ├── Views（保存的过滤/分组/排序/展示配置，项目级）
│   ├── Pages（项目文档/规格/会议纪要）
│   ├── Intake（收件箱：in-app / Forms / Email）
│   └── Milestones（项目里程碑，可接入 Timeline）
├── Teamspaces（跨项目汇聚团队工作：成员/lead/关联项目/团队视图/页面）
├── Workspace Views（跨项目视图：All / Assigned / Created / Subscribed）
├── Wiki（工作区页面，按 Collections 组织）
├── Initiatives（跨项目目标聚合，可挂项目/工作项/标签/负责人/日期）
├── Releases（工作区级/项目级发布：tag、lead、label、work items、changelog）
├── Customers（客户档案 + Customer Requests，关联工作项）
├── Dashboards / Analytics
└── 工作区治理：States/Work item types/Properties/Workflows/Automations/Templates/Integrations/Webhooks/API/审计
```

关键规则（文档）：

- **Workspace**：所有项目/工作项的顶层容器；URL slug ≤48 字符；成员角色 workspace Owner / Admin（Business+）/ Member / Guest（Guest 数量受套餐限制）。
- **Project**：Public（工作区内非 guest 可加入）/ Private（仅邀请加入）；创建者即 Project Admin；可归档/恢复/删除；可按项目开关 Cycles/Modules/Views/Pages/Intake/Time Tracking/Milestones 等功能；支持 Project Templates（Business+）与发布为公开看板（Publish projects）。
- **Work item**：项目内编号 `IDENTIFIER-N`；有 Title（≤255）、Description（富文本，保留版本历史）、Type、State、Priority（Urgent/High/Medium/Low/None）、Assignees（可多个）、Labels、Start/Due date、Estimate、Parent（可跨项目）、Cycle（最多 1 个）、Modules（可多个）、Milestone、Releases、Customers、Tracked time；系统只读字段 ID/Created by/Created on/Updated on/Completed on。
- **State**：5 个 state group（Backlog / Unstarted / Started / Completed / Cancelled），默认状态 Backlog/Todo/In Progress/Done/Cancelled；行为由 group 驱动（只有 Completed 组算完成，进度/燃尽/分析按 group 归类）；State 名称、颜色、顺序可自定义；状态可在 Workspace Governance 下统一管理。
- **Work item types & custom properties**（Pro+）：类型决定可见自定义属性；属性类型含 Text、Number、Dropdown、Boolean、Date、Member picker、Release picker、Rich text、URL、Rating、Slider、Formula、External dropdown；可设必填/默认值/只读。
- **Pages**：项目页、Workspace Wiki、Teamspace 页三类归属，可移动但有权限限制；支持嵌套、收藏、归档、模板、导入、搜索。
- **Views**：Workspace Views 内置 All/Assigned/Created/Subscribed 且不可删除；Project Views 对所有项目成员可见；Teamspace Views 汇聚关联项目；布局含 List/Board/Calendar/Table/Timeline（5 种）。

### 3.3 工作项执行与协作

- **列表/看板/日历/表格/时间线 5 种布局**：List 支持分组与父子层级、手动排序；Board 支持泳道/子分组、跨项目按 state group 拖拽（Enterprise Grid）；Calendar 按截止日展示月/周；Table 支持单元格键盘导航与批量编辑；Timeline 即甘特图，可拖拽起止日期、展示依赖、日期冲突红色连线（Pro+ 依赖）。
- **过滤与 PQL**：可视化过滤 + **Plane Query Language（PQL，Pro+）**，支持字段/操作符/AND-OR/内置函数/排序/limit；PQL 支持 AI 用自然语言生成；PQL 函数可由 Plane Runner 脚本扩展（Workspace Admin 配置，带缓存 TTL、参数上限、执行限制）。
- **保存视图**：可保存过滤/分组/展示选项；项目内共享，Workspace Views 跨项目；定价显示 Public/Private Views 属 Pro+；支持发布视图（Publish Views）。
- **工作项详情**：描述、属性、父子工作项、关系（Relates to/Duplicate of/Blocked by/Blocking）、依赖、附件、链接、评论、Activity、投票（Votes）、订阅、Copy branch name、Copy as prompt（给 AI 编码工具）、版本历史。
- **评论与 Activity**：评论为富文本、一层线程回复、@提及、emoji reaction、可编辑/删除/审核隐藏；Activity 为系统写入不可变事件流；Subscribers 自动订阅（创建者/指派者/评论者等）与项目级自动订阅；通知分 Inbox / Email（5 分钟聚合）/ Push，可在 Profile Settings 细粒度开关邮件通知。
- **Inbox**：All / Mentions 两个 tab 各自未读数；支持已读/未读、Archive、Snooze、Mark all read、搜索、按 Connection（Assigned/Created/Subscribed）、来源成员、Priority、State group、Assignee、Projects、Work item type 过滤；支持按时间/优先级/未读排序；Full Screen/Compact 两种打开方式。
- **其他**：Bulk update（批量状态/优先级/负责人/日期等，Pro+）；Drafts（私有草稿）；Recurring work items（按日/周/月/年/自定义计划在项目时区创建，Business+）；Work item templates；Estimate（points/categories/time，Pro+ 高级估算）；Time tracking（计时器 + 手动 Worklog + 工时报表，Pro+ Historical Worklogs，Business+ Approvals）；Trash（默认 60 天可恢复）；Archive（自动归档/自动关闭默认自动化）。
- **Power K 与搜索**：`⌘K / Ctrl+K` 命令面板，按当前打开对象提供上下文动作，可搜索工作项（标题/编号/项目标识符）、Cycles、Modules、Views、Pages、Projects、Workspaces、Epics、Teamspaces、Initiatives 与设置页；`/` 聚焦搜索；高级搜索需 OpenSearch，支持按类型 tab 过滤（Projects/Work items/Cycles/Modules/Views/Pages/Teamspaces/Comments）。
- **Stickies / Home**：个人便签；Home 可配置小组件（最近工作、常用链接等）。

### 3.4 规划层：Cycles / Modules / Milestones / Initiatives / Releases / Customers

| 对象 | 归属 | 核心能力 |
| --- | --- | --- |
| **Cycles** | Project | 起止日期时间盒（无日期为 draft）；默认按日期自动 active/upcoming/completed；支持 Parallel cycles（Enterprise Grid 同期多个）、Auto-schedule cycles（Business+）、Manual cycle advancement（Pro+ 手动开始/完成）；完成时未完成工作项可留在周期或转移到下个周期；完成后冻结用于分析；周期进度/燃尽/速度图 |
| **Modules** | Project | 交付模块：Title（项目内唯一）、描述、起止日期、状态、Lead、Members；可添加新建或已有工作项；独立进度与时间线 |
| **Milestones** | Project | 里程碑：标题、描述、目标日期；关联工作项；到期日晚于里程碑目标日会提示；支持 Timeline 展示；Pro+ 开启 |
| **Initiatives** | Workspace | 聚合多个项目/工作项围绕同一目标；有状态、负责人、日期、标签、描述、Progress by state；下钻项目/工作项进度与最新更新；Pro+ |
| **Releases** | Workspace + Project | 发布：名称、描述、目标日期、Lead、Tag（版本号如 v4.4.0）、Labels、关联工作项；支持 Release now、Changelog；Business+ |
| **Project Updates** | Project | Overview 发布 On track / At risk / Off track 状态更新 + 评论/reaction |
| **Customers** | Workspace | 客户档案（默认属性：名称/描述/邮箱/网站/员工数/行业/Stage/Contract status/Revenue + 自定义属性）；Customer Requests 关联工作项并排序优先级；Business+ |

### 3.5 工作流与审批（Workflows & Approvals）

- **Business**：Project Settings → Workflows，每个项目一条默认 workflow，覆盖所有工作项；定义包含哪些状态、哪些状态允许新建工作项、默认状态；为状态间添加 **Transition flow**（move to / by / with conditions）；只能有一个默认 workflow。
- **Enterprise Grid**：支持 **多个 workflow（按 work item type 区分）**、**Approval flow**（配置 on approve/on reject 目标状态、审批人 by、条件 with）；可在项目级管理或启用 Workspace Governance 后统一在工作区级管理；支持 Transition conditions（如 before/after 条件）。
- **Workflow 与权限/API 联动**：v2 API 错误码含 `workflow_transition_denied`；没有权限或不符合规则的迁移会被拒绝。

### 3.6 自动化：默认规则、Custom Automations 与 Plane Runner

- **默认自动化**（每个项目内置）：Auto-archive closed work items（1/3/6/9/12 月或自定义）；Auto-close stale work items（按不活跃时长切到指定关闭状态）；Auto-reminders（Business+，到期前 N 天给 assignee/subscribers 各发一次）。
- **自定义自动化**（Business+）：`trigger → conditions（AND/OR 组）→ actions（按序执行）`。
  - Trigger：Work item created / updated、State changed、Assignee changed、Comment created、Scheduled（Daily/Weekly/Monthly 或 5 段 Cron，时区）以及 Webhook 等；
  - Conditions：State、Type、Label、Priority、Assignees、Created by 等；
  - Actions：Change property、Add comment、Add link、Delete work item、Archive work item、Send webhook、Run script（Enterprise Grid 额外支持工作区级自动化与跨项目范围）。
- **Plane Runner**（Enterprise Grid 功能，文档标注 Role: Workspace Admin）：用 JavaScript/TypeScript 写自动化脚本或可复用 **Functions**（HTTP/Notifications/Data/Utils/Custom 分类），全局 `Plane` SDK 可读写工作项/状态/标签等；支持 **PQL function scripts**（给 PQL 增加自定义函数，可访问 Workspace Secrets）；提供 Test 运行（`trigger_type: "test"`）、执行记录、安全沙箱与执行限制。
- 自动化有 enable/disable、最近运行、平均耗时、owner、运行历史，避免静默失效。

### 3.7 Plane AI 与 Agents

**Plane AI（Pro+）**：

- 嵌入产品的 AI 层：右侧 AI 助手 / 全页 AI 视图；可按项目/工作区聚焦、`@` 提及具体工作项/页面/项目/成员、Web 搜索、MCP connectors、Skills、Memory、多模型切换、语音输入、附件。
- **三种模式**：
  - **Ask**：只读问答与信息检索；
  - **Build**：生成创建/更新计划，先展示 action cards，人工确认后执行（可编辑/取消单个动作）；
  - **Autopilot**：跳过确认直接执行，事后留记录（适合低风险明确指令）。
- 能理解工作区数据（工作项/项目/周期/模块/成员/页面/评论），生成图表（柱/饼/线/堆叠柱）、周期指标、创建/更新工作项、处理页面内容（草稿/改写/选中文本润色/AI blocks）、重复检测、标签预测、把回答转成页面、编辑/重发消息反馈等。
- 有月度 AI credits 用量与上限（Cloud 按席位 500/1000，Agents 用工作区共享池；自托管 BYOK 且文档称 20x credits）。

**工作区原生 Agents（Pro+）**：

| 组成 | 说明 |
| --- | --- |
| 身份 | 每个 Agent 有名称、`@handle`（全局唯一）、头像色、描述；在成员列表「Agents and apps」显示；评论署名 Agent；可被 @提及、被指派；不可当项目/模块/Initiative/Release/Teamspace Lead |
| Instructions | 必填，定义职责、边界、输出格式；可由 Plane AI 代写草稿 |
| Triggers | ① Agent mentioned in work item comment；② Agent assigned to work item；③ Plane events：Work item created/updated、State changed、Assignee changed、Comment added（可加 Projects/Type/State Group/Assignees/Priority/Label/Start/Due 过滤，支持 PQL）；④ Schedule：固定 Daily/Weekly/Monthly 或 Cron。事件触发忽略 Agent 自己造成的变更，避免互相回复死循环；Agent 引起的 @/指派仍可触发 |
| Scope & Access | 项目访问（Selected/All，加入 bot 用户为项目成员）；Web access 开关 + Trusted URLs 域名白名单；Connectors（MCP）按工具勾选启用；凭据策略：Each person's own accounts（默认）/One account for everyone；事件/定时运行固定用创建者凭据 |
| Skills | 工作区/个人/Plane 内置 Skill，附加到 Agent instructions；个人 Skill 仅在本人触发的运行生效 |
| Advanced | 月度 credit 上限（必填，默认 1,000/20,000）；额度从工作区 Agent 池扣除；超出上限运行失败 |
| Sessions | 一次运行一个 session；挂在 Agent 详情 Sessions tab 或工作项侧边栏；状态 Created/In Progress/Needs Input/Completed/Stopping/Stopped/Failed/Stale；展示思考/动作/响应，可展开回放；支持停止；回复评论或侧栏继续同一 session（failed 需在评论线程重启）；Chat 会话私有且不计入统计 |
| Statistics | Total invocations、Cumulative success rate、Avg. credits used |
| 生命周期 | Active/Inactive 切换（停用后停止触发、移除 bot 项目成员、暂停后台任务，对话禁用；恢复后还原）；删除永久不可恢复 |

**第三方 Agent / 开发者 Agent 平台**：

- 在 Plane 创建 **OAuth Application** 并勾选 **Enable App Mentions**，安装后获得 bot user；用户可在评论 @ 它，Plane 创建 **AgentRun** 并 webhook 通知 Agent；Agent 通过 SDK/API 回写 **AgentRunActivity**：
  - 类型：`prompt`（用户消息）、`thought`（内部思考，ephemeral）、`action`（工具调用，ephemeral）、`response`（最终回复，生成评论）、`elicitation`（请求用户输入）、`error`；
  - Signals：`continue`（默认）、`stop`（取消）、`auth_request`（需要外部鉴权）、`select`（给选项）；
  - AgentRun 状态：`created / in_progress / awaiting / completed / stopping / stopped / failed / stale`（5 分钟无更新为 stale）；支持 activity 与 run 查询、stop、重试等。
- Agent 安装不计入计费席位。

**Plane AI Memory / Skills / MCP connectors**：

- **Memory**：跨对话记住用户偏好与工作区/项目/Agent 上下文，可查看/编辑；
- **Skills**：保存可复用指令，在聊天中以 slash command 运行，也可挂到 Agents；
- **MCP connectors**：把 GitHub、Sentry、Granola 等外部 MCP 服务连接给 Plane AI / Agents，按工具粒度授权，凭据按用户/创建者策略使用；
- **Plane MCP Server**（反向：让外部 AI 工具操作 Plane）：见 3.8。

### 3.8 开发者平台与 API

#### REST API v2（当前版本，v1 仍保留）

| 维度 | v2 事实 |
| --- | --- |
| Base URL | Cloud `https://api.plane.so`；自托管为实例 URL；路径前缀 `/api/v2/`，**结尾必须带斜杠**（如 `/api/v2/users/me/`） |
| 认证 | ① `X-Api-Key` 个人访问令牌（Profile Settings → Personal Access Tokens，可设过期），**等同用户全部权限**，不受 OAuth scope 限制；② OAuth 2.0 Authorization Code（`/auth/o/authorize/`、`/auth/o/token/`），`Authorization: Bearer`，**细粒度 scope**（`projects.work_items:read` 等 + 全局 `read/write`），缺 scope fail-closed；③ OAuth Bridge：直接接受 Entra ID/Okta 等 IdP 令牌（管理员配置，按邮箱匹配用户，等同全权限） |
| 认证排错 | `GET /api/v2/users/me/` 无需 workspace/project，可区分认证 vs 权限/租户问题 |
| 分页 | 默认 **offset**（`per_page` 50 默认/最大 200，`offset` 最大 10000，`count=false` 可省 COUNT；envelope `data/next/previous/total_count/pagination.style`）；可选 **cursor**（`?paginate=cursor`，`next_cursor/has_more`，无 COUNT，适合深遍历/导出） |
| 过滤/排序 | 精确 `name=value`；成员 `name__in=a,b`；空值 `name__isnull=true`；范围 `name__gte/__lte`；关系过滤用 `*_id`；`search` 全文；`order_by` 语义排序；过滤在授权后执行，不扩大权限 |
| 稀疏字段/展开 | `?fields=` 只返回指定字段（未知字段 400）；`?expand=` 在保留 `*_id` 同时附加展开对象（各资源有自己的 allowlist，未知 400） |
| 写语义 | **只有 `PATCH`**（无 PUT，PUT 返回 405）；PATCH 为局部更新，缺省=不改，显式 `null`=清空；写请求只收 Identifier（不接受嵌套对象）；审计字段只读 |
| 错误模型 | `application/problem+json`，固定 `type` / `code` / `detail`，校验错误额外 `errors[]`（field/code/message）；分支应判 `code`，`type` 为 13 类兜底；跨租户返回 404 不泄露存在性；`DELETE` 204 空 body；冲突/受保护状态 409；限流 429 `rate_limited` + `Retry-After`；按 token class 分桶限流 |
| 机器可读 schema | 实时 OpenAPI：`GET /api/v2/schema/`；官方 Node SDK `@makeplane/plane-node-sdk`、Python SDK `plane-sdk` |
| 覆盖资源 | Projects、Work items（含 by-identifier、comments、links、attachments、relations、activities、worklogs、types/properties/values）、Cycles、Modules、Milestones、Initiatives、Releases、Customers（含 properties/requests/work items）、Pages/Wiki、States、Labels、Intake、Templates、Teamspaces、Members/Invitations、Workspace features、Webhooks、Stickies、User 等 |

#### Webhooks v2

- **工作区级**配置（Owner/Admin），不能按项目单独配置；订阅事件按资源分组；支持对 work item 事件做 **Basic/PQL 过滤**（`type_id/state_group/assignee_id/label_id/project_id/priority/start_date/target_date`；过滤表达式 `=`、`in [...]` 等；过滤失败则跳过投递，不会默认“全部投递”）。
- **v2 payload**：dot-notation 事件名（如 `workitem.created`）；字段含 `delivery_id`（每次投递尝试唯一，匹配 `X-Plane-Delivery`）、`event_id`（触发事件稳定 ID，可去重）、`previous_attributes`（updated 事件变更前值 / deleted 完整记录）、headers `X-Plane-Event`、`X-Plane-Signature`（HMAC-SHA256 hex，使用 webhook secret 对原始 body 签名）、`X-Plane-Delivery`。
- 创建时 secret 通过 CSV 下载（仅一次），可重新生成（旧 key 立即失效）；可 disable（不排队、不补投）或 delete；v1 webhook 已 deprecated，只继续投递但无 v2 字段。

#### OAuth App / Agent streaming

- Plane App 支持 **Bot Token Flow** 与 **User Token Flow**；OAuth scopes 按资源细粒度（projects、wiki、customers、initiatives、workspace、agent runs 等）；Agent App 通过 `Enable App Mentions` + Agent Run scopes 获得 @ 提及与 AgentRunActivity 能力。
- AgentRun 有完整生命周期、活动类型、信号、外部链接、错误元数据与状态查询 API，供第三方 Agent 实时输出 thought/action/response/elicitation/error。

#### Plane MCP Server

- 官方 MCP Server：**30 个 tool、207 个 action**（按资源分组：work item、types/properties/estimates、planning、releases、projects/workspace、templates、customers、query 等），`get_pql_reference` 为无 action 的特殊工具；参数校验由各 tool action 声明生成，空/弃用名称保留 169 个 alias。
- 传输：托管 `https://mcp.plane.so/http/mcp`（OAuth 自动流程或访问令牌）、本地 stdio、旧 SSE；同一套工具面。
- 权限模型：MCP Server **以用户身份行事**，workspace/project role 对每次读写生效；一个连接绑定一个工作区；需要时可在客户端断开或吊销 PAT/Workspace token；不消耗 Plane AI credits（由 MCP 客户端模型计费）。
- 文档还给出 Claude/ChatGPT/Cursor/VS Code/Codex/Windsurf/Zed/Antigravity 等客户端配置示例。

#### Plane Compose（Projects-as-Code）

- Plane Compose **v0.5.2**：把项目 schema（features、work item types、states、workflows、labels、members、templates）与 work（work items、cycles、modules、milestones、pages）存为 YAML；通过 `plane` CLI 对 Plane 工作区做 validate / diff / push / pull / clone / schema import/sync/upgrade；本地 `.plane/state.json` 维护名称↔远端 ID 映射（gitignore）；支持多项目、`.planeignore`、CI 节流与退出码；另有 workspace 级配置（work item types/initiatives/releases/relations/webhooks/automations）管理命令。
- 属于“配置即代码 / 可复制团队工作方式”的开发者体验，对 Agent 生成和版本化项目配置非常友好。

#### 集成 / 导入导出 / 发布

- **原生集成**：GitHub（Cloud/Enterprise）、GitLab（Cloud/自管）、Bitbucket、Slack、Microsoft Teams、Sentry、Draw.io；**Claude / Cursor 集成**允许从工作项把编码任务交给 AI Agent 并回写 PR；**Plane Connect** 把外部 REST/PostgreSQL 数据映射为只读工作项属性或外部下拉；OAuth Bridge；大量 Marketplace 应用。
- **导入**：Jira、Linear、Asana、ClickUp、CSV、Confluence、Notion（后两者 Business+）；支持工作区成员 CSV 导入。
- **导出**：工作项 CSV/Excel/JSON（可带过滤条件、ZIP 打包、导出历史：Queued/Completed/Expired）；页面 PDF/Word/Markdown（含嵌套页）。
- **发布**：Page 公开链接发布；Project 发布为 public board（可选布局、允许评论/reaction/投票，可取消发布）；Published page 有举报入口。

### 3.9 知识管理：Pages / Wiki 细节

- **三类归属**：Project pages / Workspace Wiki（需开启，Pro+）/ Teamspace pages；页面可移动但有权限限制（private/shared 页面不能移入 teamspace）。
- **组织**：Wiki Collections（public/private，可按成员授权 View/Comment/Edit）、嵌套页面（Business+）、Page Labels（工作区级）、收藏、复制、归档、回收站（60 天）。
- **编辑器**：富文本块编辑器、Slash 菜单、@提及人与工作项、Synced blocks（源块更新同步副本，可 unsync）、工作项嵌入（Work item embeds）、Draw.io 图表、Microsoft Office 文件桌面端直编回写、AI blocks/选中文本改写（Business+）。
- **协作**：多人实时编辑、彩色光标/头像、离线编辑重连同步；页面级评论 + 内联选中文本评论（Business+），线程回复、resolve/reopen、emoji reaction、复制文本/链接、编辑删除；订阅页面接收邮件变更提醒。
- **版本**：按人每次编辑会话自动存版本（不手动保存），可对比两版本、只读查看、恢复到旧版（恢复本身生成新版本）；恢复需可编辑且页面未锁定/归档。
- **数据库区块**（Enterprise Grid）：页面内嵌表格数据库，带类型列（文本/数字/日期/单选/多选/URL/Email 等）、过滤、排序、计算，可 CSV 导入、导出 CSV/XLSX。
- **发布/导出**：公开分享链接、PDF/Word/Markdown 导出（含嵌套）。页面分析（Pro+）：查看量、查看/编辑人、Wiki 集合使用情况。
- **模板**：Page Templates（workspace/project）、Page Analytics、Library（浏览集合/最近/收藏/共享/私人页面）。

### 3.10 平台能力：Analytics / Dashboards / 通知 / 搜索 / 治理

- **Analytics（多层级）**：Workspace / Project / Cycle / Module 级；Overview KPI（用户/管理员/访客、项目数、工作项数、活跃周期、Intake 统计）；Projects 分析（on-track/off-track/at-risk、生命周期分布、成员/工作项/周期/模块/页面数、Intake 列，可 CSV 导出）；工作项/周期/成员/前沿分析；自定义 **Dashboards**（widget 由「对哪些工作项，按 X 分组，计算 Y 指标」定义，可配置图表类型/过滤；Public/Private（Private 属 Business+）；widget 网格拖动缩放）。
- **搜索**：Power K 命令面板 + 顶栏搜索；高级搜索（需 OpenSearch，按类型 tab 含 Comments）；搜索范围按权限过滤、权限不足内容不出现；搜索结果可直达设置。
- **通知**：Inbox（All/Mentions、Archive/Snooze/搜索/过滤/排序/Full vs Compact）、Email（默认也发，5 分钟批量聚合、Profile 可开关各类事件）、Push（移动端）；订阅者机制自动（创建者、assignee、评论者）与项目级自动订阅；可静音/管理订阅。
- **治理与安全**：
  - RBAC 系统角色：Workspace Owner/Admin/Member/Guest；Project Admin/Contributor/Commenter/Guest；Teamspace 成员继承项目 Contributor；
  - **GAC（Enterprise Grid）**：Permission groups（权限组）+ Custom roles（可组合权限组）+ 条件授权（Creator / Lead 等条件）；
  - **Workspace Governance**（Enterprise Grid）：集中管理工作区级 States/Workflows/Work item types/Custom properties/Automations，项目消费并受限；启用为单向迁移；
  - **Work item security**（Enterprise Grid）：按角色/成员创建 audience，绑定到 work item type 或单个工作项，限制敏感工作项可见；
  - **Audit logs**：工作区/项目级审计，按时间倒序、过滤、导出；覆盖认证、成员、权限、工作区设置、Webhook、安全、Wiki collection 等事件，读取/导出审计日志本身也记审计；
  - **Argus 敏感数据扫描**：扫描工作项/评论/页面等中的凭据/PII/金融/政府证件，支持扫描、分诊、调整检测器与 allow list；
  - **认证**：邮箱/密码、Google/GitHub OAuth、SAML/OIDC（Business+）、LDAP（Enterprise）、IdP 组同步（自动同步 workspace role/project membership/private collection 访问）、会话过期控制、OAuth Bridge；
  - 自助托管 God Mode / 实例管理、Instance announcements、审计、参数配置。
- **Recycle/Trash**：删除的工作项/页面进 Trash，默认 60 天内可恢复或永久删除；Archived 工作项仍可搜索访问但不在活跃列表。Drafts 私有。

### 3.11 自托管架构（参考）

官方 architecture 图显示典型分区：

- **前端**：`/web`、`/space`（公开页/分享）、`/admin`；
- **API server**：API、Worker、Beat worker、Migrator；
- **Supporting services**：Real-time collab、Integrations + Importers（silo）、Plane embeds、Intake、Monitoring；
- **基础设施依赖**：PostgreSQL、MinIO（S3 兼容对象存储）、OpenSearch（高级搜索）、Redis、RabbitMQ；
- 部署方式：Docker Compose、Kubernetes（Helm）、Podman Quadlets、All-in-One 单容器（评估/POC 用，不推荐生产）、Airgapped Docker/K8s；支持外接 RDS/Cloud SQL/S3、外部反向代理、SMTP、OpenTelemetry、Plane Doctor/健康检查/备份恢复/升级迁移等运维文档；支持 Prime CLI 安装/配置/升级/备份/监控。

---

## 4. 与本应用（Working Plane Apollo B/S）的对照

### 4.1 定位差异一句话

- **Plane**：AI 原生、面向广泛团队的项目管理 + 知识库 + Agent 平台；强在**成熟产品化的对象模型、可配置工作项类型/字段/工作流、5 种视图与 PQL、Pages/Wiki 实时协作、完整 REST API v2/Webhooks/MCP/Compose 与商业治理**。
- **本应用 Working Plane**：自托管 B/S、Apollo GraphQL + Subscriptions 的 **Human + Agent 协作工作平面**；以 Task Card（含多角色 Team 配置）为交接单元，以 Memo/Submission/Review/Acceptance 证据闭环 + Human 终审门禁 + Research/Stage/References/Retro 知识沉淀 + Expert/Memory/Context Links/RAG + AgentRun Trace/Token Scope 治理为特色。

### 4.2 总览对比表（基于当前仓库能力）

| 维度 | Plane | 本应用 Working Plane（当前） | 判断 |
| --- | --- | --- | --- |
| 形态/部署 | Cloud + self-hosted（AGPL Community / 闭源 Commercial / Airgapped）+ K8s/多服务；移动/桌面端 | 单端口 Node（Apollo Server + 静态前端 + WS）、Docker；TinyJS 桌面壳；Redis PubSub 多实例；移动端/PWA 尚未 | 本应用胜在轻量自托管、数据自主；Plane 胜在运维体系与客户端成熟度 |
| 组织层级 | Workspace → Project → Work item；Teamspace、Cycle、Module、Milestone、Initiative、Release、Customer；Project 可 public/private、发布公开板 | Workspace → Area → Project → Task；Proposal 聚合（parentId 卡片堆）；Milestone 已补齐；无 Cycle/Module/Teamspace/Initiative/Release/Customer；项目发布暂无 | Plane 规划层更全；本应用提案/卡片堆更轻量、贴合 Agent 任务簇 |
| 工作项/任务核心 | Work item 编号 `WEB-142`；多 assignee、多 labels、起止日期、多父/子、多模块、1 cycle、关系/依赖、评论、附件、投票、版本历史、Draft、Trash；固定属性 + 自定义属性（类型/必填/公式） | Task Card：title/notes/status/bucket/priority/project/proposal/parent/milestone/delegate/assignee/reporter/team[]/dueDate/tags/pinned/blockedBy/visibility/visibleUserIds/origin/triage*/relations/reviewStatus/reviewedBy/reviewedAt/reviewCommit/engagement/uri；无通用评论线程、无自定义字段/类型、无多 assignee | Plane 字段模型更可配置；本应用 Task Card 内嵌 team[] 与 delegate、验收字段、互动计数是差异化；**缺任务评论/@提及** 是明显缺口 |
| 状态与工作流 | 5 个 state group + 可自定义状态名/颜色/顺序；Business 单默认 workflow；Enterprise Grid 多 workflow + Approval flow + 条件 + Workspace Governance | canonical 4 状态 `open → in_progress → review → completed`，硬门禁（Agent 不能 completed，进 review 必须有本轮 Memo/Submission，Human 验收）；项目可自定义状态展示名/颜色/顺序与 category 映射（预留 backlog/canceled/duplicate）；父子自动完成规则默认关闭，可项目开启 | 本应用门禁更严格、Agent 交付更安全；Plane 的工作流可配置性/审批节点/可视化更强（P1/P2 可借鉴“审批/条件”而非放开硬门禁） |
| 视图/布局/筛选 | 5 布局（List/Board/Calendar/Table/Timeline）+ Project/Workspace/Teamspace Views + 共享/私有视图 + 可视化过滤 + PQL + AI 过滤 + Display options + 发布视图 | Saved Views（scope workspace/project、filters/groupBy status/priority/bucket/assignee/project/proposal/milestone、sortBy、list/board layout、visibleFields、shared/pinned、版本）；项目 Board/List/Calendar/Timeline 等页签；Insights 只读度量 | 本应用已有 Saved View + 分组/排序/共享；Plane 的 Table 布局、PQL 文本查询、跨项目 Workspace View、视图发布可借鉴（P1/P2） |
| 规划/进展 | Cycles/Modules/Milestones/Initiatives/Releases/Customers/Project Updates/Dashboards/Analytics | Milestones（项目里程碑进度）、Project Updates（健康度）、Proposal（目标/状态/进度派生）、Insights（Lead/Cycle/Review Wait/阻塞/逾期等）、usage ledger；无 Cycles/Modules/Initiatives/Releases/Customers | 本应用 Milestone/Update/Insights 已有；**Cycle 时间盒 + Module 交付范围** 最值得补（P1），其余按业务需要 |
| 知识/文档 | Pages（Project/Wiki/Teamspace）+ Collections + 嵌套 + 实时协作/离线 + 页面/内联评论 + Synced blocks + 版本对比恢复 + 公开页 + 导出 PDF/DOCX/MD + Databases（Enterprise）+ 页面分析 + Office 编辑 | Documents（workspace/project、parentId 嵌套、模板、版本快照 20 版、评论、shareToken、Context Links）；Research/Stage 文件；References + 页面快照；Retro；Memo/Review 正文；RAG（LightRAG + 本地回退） | 本应用文档结构/反链/RAG/研究沉淀有特色；Plane 在实时协同、内联评论、集合/Wiki 导航、发布/导出、数据库区块上更成熟 |
| 收件/分诊 | Intake（in-app/Forms/Email）+ Triage 状态 + 责任归集；Customers/Requests | Triage 队列 + 规则引擎（origins/priorities/tags/keywords/project → assignee/tags/priority/project/expert）、accept/decline/duplicate/snooze；origin 支持 agent/form/webhook/import；无公共表单/邮件入口、无 Customer 实体 | 本应用内部 Triage 已可比 Plane 的收件分诊；缺外部表单/邮件入口（P1）与客户档案（P2） |
| 自动化 | 默认自动化 + Custom automations（Business 项目级；Enterprise 工作区级/定时/webhook/run script）+ Plane Runner JS/TS、Functions、PQL functions、执行测试/历史 | Automations（schedule cron、task_event created/status_changed/assigned、webhook secret；role/expert/instructions；allowedTools/allowedModels/approvalPolicy；版本/运行历史复用 AgentRun；只写 Memo/Review/Submission 不能 completed）；task status hook 出站 | 本应用 Automation 已落地且保留 Human 门禁；可借鉴 Plane 的**执行测试/运行可观测/脚本复用/PQL 式过滤**，不必引入任意脚本放宽门禁 |
| AI 助手/Agents | Plane AI Ask/Build/Autopilot + Skills/Memory/MCP connectors + 原生 Agents（mention/assign/event/schedule + Sessions 侧边栏 + Needs Input + 凭据策略 + credit 上限）+ 第三方 AgentRun/Activity/Signals | Expert/Assistant（workspace 级配置：baseRole/model/tools 白名单/approval/skills/权限/模板/审计）、Mastra 角色运行时 + Team 流水线、AgentRun 生命周期/事件流 seq 重放/失败分类/重试/审批、task delegate + taskAgentSession + runDelegatedAgent、Agent guidance（workspace/project 覆盖 + 版本）、Memory（Notes/来源 URI/预算）、MCP connectors（allowlist/readOnly/审批）、Chat、远程 MCP | 本应用在 Agent 治理/专家/记忆/证据闭环更深；Plane 在 **Sessions 可读性（Needs Input/活动流侧边栏）**、**Skills 复用**、**Agent 凭据按触发人/创建者策略**、**credit/token 上限**、**评论 @ 触发** 上更产品化 |
| 开发者 API | REST API v2（X-Api-Key/OAuth2 细粒度 Scope/OAuth Bridge；offset+cursor；过滤/排序/稀疏字段/expand；PATCH-only；RFC 9457；限流）；Webhooks v2（HMAC、event_id、previous_attributes、PQL 过滤、重试）；SDK；MCP Server 30 tools/207 actions；Plane Compose YAML；OpenAPI | GraphQL（Apollo Server，SDL 全量，Subscriptions 实时）；Agent API Token 7 Scope + readOnly + allowedProjectIds；Apollo MCP Server（operations 自动生成）；远程 MCP `/mcp` 与 `/readonly/mcp`（scope 过滤）；task status webhook（出站）；Audit 文件；本地 CLI/脚本；无 REST/PATCH 语义、无 OAuth apps、无 Compose YAML、无 Webhook v2 协议 | 本应用 GraphQL/实时/MCP 已有并更贴近自身 Agent 流；Plane 的 **Webhook 投递协议/重试**、**Compose 式 YAML 配置即代码**、**OpenAPI/多语言 SDK 思路**、**MCP 工具分组/action 面收敛** 可借鉴 |
| 权限/治理 | Workspace Owner/Admin/Member/Guest；Project Admin/Contributor/Commenter/Guest；Teamspace 继承；Enterprise GAC 自定义角色/权限组/条件授权；Work item security audience；审计日志（含 API/导出）；Argus PII；SSO/SAML/OIDC/LDAP/组同步 | 实例级 instance_owner/instance_admin/member；工作区角色 owner/admin/member；private task + visibleUserIds；Agent Token Scope/只读/项目范围；审计日志（`audit-log` + 查询/导出 GraphQL）；Fleet 实例管理/吊销/禁用/注册策略/模型策略；无项目级角色/访客/Commenter、无 SSO/SCIM/OAuth apps、无 PII 扫描 | 本应用自托管控制面/Agent 治理更贴自身定位；**项目级角色 + 访客/Commenter + 审计导出** 是多 Human 扩展的合理下一步（P1），SSO/GAC/PII 按客户需求（P2） |
| 观测/成本 | Analytics/Dashboards/usage/credits 池与上限；OTel/Plane Doctor/健康检查；审计 | usage ledger/定价估算/CSV/按模型角色统计；AgentRun Trace/事件重放/Runs 面板；insights KPI；Instance/Fleet/审计 | 本应用 usage 透明度与 Agent Trace 是优势；可补**按 Agent/Expert/项目预算上限与告警**、**运维健康/OTel 指标**（P1/P2） |
| 数据存储/实时 | Postgres + Redis + MinIO + RabbitMQ + OpenSearch；实时广播；多服务可水平扩展 | 每工作区 JSON + Markdown 文件、串行 enqueue 原子写；进程内/Redis PubSub；GraphQL Subscriptions；多实例同时写 JSON 缺分布式锁（已知边界） | Plane 架构可借鉴“队列/对象存储/索引分离”思路；但本应用不应为对齐 Plane 直接引入 5 个基础设施组件，适合按压力逐步演进 |
| 交互体验 | 5 布局、Power K、快捷键、Drafts、Stickies、Home widgets、Copy as prompt/branch、项目发布、移动端/桌面端 | React 19 + TanStack Router + Redux UI + Apollo Client；Board/List/Forms/Calendar/Proposals/Chat、⌘K 命令面板、全局搜索、Inbox、批量更新、Review 队列、Saved Views、Documents、Runs/Intents 等 | 本应用交互已较丰富；可低成本借鉴 **Drafts、Copy as prompt（Agent 交接）、收藏/置顶、移动 PWA**（P1/P2） |

### 4.3 相同点（已有共同语言）

- 都以 **workspace → project → work item/task** 为主干，都有 assignee/priority/status/dueDate/labels/parent/依赖、评论/活动历史、归档/删除、搜索、通知;
- 都支持 **Human + Agent 协作**：可委派/触发 Agent、保存 Agent/专家配置、有运行记录/审批/用量、提供 MCP 与外部 Agent 接入；
- 都具备 **知识沉淀 + 检索**：Plane Pages/Wiki/Memory/Plane AI；本应用 Documents/Research/Stage/References/Retro/Memo/Review/RAG/Context Links；
- 都有 **保存视图/筛选/度量**：Plane Views/Analytics/Dashboards；本应用 Saved Views/Insights/usage 页；
- 都在做 **自动化**：Plane Default/Custom Automations/Runner；本应用 Automations（schedule/task_event/webhook）+ AgentRun；
- 都有 **多用户治理**：角色、私有可见性、审计、Token/Scope 或 OAuth Scope；
- 都支持 **自托管** 与 **开放 API**（Plane REST/Webhooks/MCP；本应用 GraphQL/WebSocket/MCP）。

### 4.4 本应用已有的差异化优势（对标时不要丢掉）

1. **Task Card + Team 多角色一次下发**：`team[]` 在主卡上声明角色/执行者/kind/modelId，贴合「一次请求发送 taskcard 和多角色任务 team 配置」的核心设计，Plane 无等价内嵌多角色 Team 声明（只有 assignee 列表 + 独立 Agent 配置/触发）。
2. **证据闭环与 Human 终审硬门禁**：Memo/Submission/Review + 独立 TaskAcceptance（conclusion/comment/evidence/commit/reviewer）+ `reviewStatus`；Agent 只能 `open→in_progress→review`，不能 `completed`，进入 review 前必须有本轮证据；状态机错误码明确。Plane 的 workflow/approval 更可配置，但没有这种面向 Agent 交付的**强制证据**模型。
3. **Proposal 聚合卡片堆与 Context Links 图谱**：Proposal 聚合任务实时派生进度 + parentId 关联；全实体稳定 `workingplane://` URI、自动出链/反链、private 过滤、ContextMap 一跳注入；Plane 的 Initiatives 只聚合项目/工作项，没有本应用式稳定 URI 反链图谱。
4. **研究型知识沉淀**：Research / Stage / References（含网页快照）/ Retro 专门化；Plane Pages 偏通用协作文档，没有本应用按“调研-阶段-参考-复盘”组织的工位。
5. **Expert + Memory + Agent guidance 治理深度**：持久化专家配置（工具/模型只能收窄、审批策略、允许调用图、模板/审计）、工作区/专家记忆（来源 URI、预算注入、关键词检索 + RAG）、workspace/project guidance 版本覆盖；比 Plane 的 Memory/Skills 更可控、可审计，适合自托管运维。
6. **AgentRun 生命周期 + 事件流重放 + 失败分类 + 重试 + 用量账本**：本应用对服务端 Agent 运行的可观测/可复现设计更深；Plane 的 Agent sessions 更偏产品展示与第三方 Agent 协议。
7. **Agent Token Scope / 只读 Token / 项目范围 Token / 远程只读 MCP / 本地 Apollo MCP**：本应用已经在自托管场景下提供了细粒度 Agent 接入治理；Plane 的 PAT 是全权限、需要 OAuth App/Workspace token 才细粒度。
8. **自托管单端口 + 数据透明**：JSON/Markdown 文件可直接审计/迁移，部署轻量；Plane 自托管需要多服务（Postgres/Redis/MinIO/RabbitMQ/OpenSearch 等）与许可证机制。

### 4.5 差距清单（按主题）

| # | 主题 | Plane 能力 | 本应用现状 | 差距等级 | 建议方向 |
| --- | --- | --- | --- | --- | --- |
| 1 | 任务级讨论 | 工作项评论（富文本、线程、@提及、reaction、审核、编辑/删除）+ Activity 流 + 订阅者 | 有 Memo/Submission/Review/Acceptance（结构化协作记录）与 Document 评论，但缺任务上的普通评论/讨论线程与 @提及 | P0 | 新增 Task Comment（可与 Activity 同时间轴展示）、@提及成员/Agent、订阅/通知接入 Inbox；保留 Memo/Submission/Review 作为证据类型 |
| 2 | Webhook 生态 | Webhooks v2（HMAC、delivery/event id、previous_attributes、重试、投递日志、PQL 过滤） | task status hook 出站（`WORKING_PLANE_TASK_HOOK_URLS`）与 Automation 入站 webhook；无签名/重试/事件 ID/previous_attributes/投递日志 | P0 | 统一事件出站协议：HMAC-SHA256、event_id/delivery_id、previous_attributes、重试退避、投递记录/重放、按项目/事件过滤；同时覆盖 task/activity/proposal/agent run |
| 3 | 对外只读发布 | Project 发布公开 board、Page 发布公开链接、View 发布 | Documents 有 shareToken；项目/视图无公开只读发布；`/content` 是固定 Markdown（需鉴权） | P0/P1 | 项目/视图只读分享 token（可撤销/轮换/范围限制/只读脱敏），复用现有 shareToken 与 `/content` 思路 |
| 4 | 时间盒与范围管理 | Cycles + Modules + Milestones + Initiatives + Releases + Customers | 已有 Milestone/Project Update/SavedView/Insights；无 Cycle/Module/Initiative/Release/Customer | P1（Cycle/Module） | 先做项目级 **Cycle**（时间盒 + 进度/燃尽 + 任务 cycleId）与 **Module**（交付模块 + lead/members/状态）；复用 SavedView/Insights；Initiative/Release 用 Proposal/Tag 轻量替代或 P2 |
| 5 | 可配置字段与校验 | Work item types + 自定义属性（含公式/必填/默认值）+ 估算 | Task schema 固定（priority 3 级、tags 字符串、bucket 固定）；已有项目级状态展示名/颜色/顺序与 category 映射 | P1 | 轻量 **Project Custom Fields**（文本/数字/日期/下拉/成员/布尔，可必填/默认值）与 **Task Type**（bug/feature/chore 等），不替换核心 Task Card；估算字段可选；避免把 Task Card 变过重 |
| 6 | 多 Human 团队规划 | 5 种布局、Workspace/Teamspace Views、PQL、发布视图、Timeline 依赖 | Saved Views（list/board、filters/group/sort/visibleFields/shared/pinned）；项目页多视图；依赖有 blockedBy/relations；无 Table 布局/PQL/跨项目视图 | P1 | 补 **Table 布局**（批量编辑，复用 batchUpdateTasks）、**文本高级查询（PQL-lite）** 与 **跨项目 Workspace View**；Timeline 依赖冲突提示可复用 relations 数据 |
| 7 | AI Agent 产品化体验 | Agents 页面、Sessions 侧边栏、Needs Input、thought/action/response/elicitation 活动流、Chat 私有、停用/启用、统计、Skills 库、凭据策略、credit 上限 | 有 Experts、AgentRun Trace/事件流、taskAgentSession、delegate、Automations、Runs 面板、Memory、guidance、MCP connectors；但缺通用任务评论 @ 触发、缺统一 Skills 库、缺按 Agent 的预算/凭据策略（部分已有 workspace 策略/用量账本） | P1 | ① 把 Expert instructions/模板沉淀为可复用 **Skill** 并在运行记录引用；② 评论 @Agent / 指派触发（在任务评论落地后）；③ 运行事件流补充结构化 activity 类型（thought/action/elicitation/needs_input 语义）与“需输入”状态；④ 按 Agent/Expert 的 token/费用软上限 + 告警 |
| 8 | 自动化可观测/可复用 | 自动化运行历史、平均耗时、owner、脚本测试、Functions 复用、PQL functions | Automation 有版本/启停/立即运行/运行历史（复用 AgentRun）、role/expert/instructions/allowedTools/allowedModels/approvalPolicy；无测试运行/脚本函数库/自动化 owner/统计 | P1 | 增加 Automation dry-run/test、运行统计（次数/成功率/耗时）、失败告警；不开放任意脚本放宽门禁，可做受限“步骤模板”（复用现有 Expert/工具白名单） |
| 9 | 配置即代码/模板 | Project Templates、Work item Templates、Page Templates、Plane Compose YAML 全量 schema/work 同步 | 有任务 Forms 模板、Document 模板；无项目模板、无 YAML 配置导入导出 | P1/P2 | 做 **Workspace/Project Template 导出/导入（JSON/YAML，剔除密钥与用户数据）** 与声明式项目配置（状态展示、guidance、triage 规则、automations、views、experts/skills），支持 Git 版本管理 |
| 10 | 外部 Intake | Intake Forms（公开表单）、Intake Email、Intake 责任人、Triage 队列 | Triage 队列+规则+accept/decline/duplicate/snooze；origin 可标 form/webhook/import；无公共表单端、无邮件解析、无 Turnstile/限流式匿名提交 | P1 | 每项目可生成公开/受限 **Intake Form token**（匿名提交 → origin=form → triage pending + 规则引擎），可选 IMAP/邮件别名（需部署配置）；复用 Triage 与通知 |
| 11 | 任务/会话通知 | Inbox（Mentions tab、过滤/排序/搜索/Archive/Snooze/Compact）、Email 5 分钟聚合、Push、通知偏好 | Inbox（未读/稍后提醒/已读/订阅任务/实时订阅）、通知来源包含分配/评审/协作记录/Agent 运行；无 Mentions tab（因无评论 @）、无邮件/推送/偏好中心 | P1 | 任务评论 @ 上线后增加 **Mentions 视图**；接入 SMTP/Webhook 通知渠道与偏好中心（事件类型粒度），可做定时摘要 |
| 12 | 文档协作 | 实时多人编辑/离线、页面+内联评论、Synced blocks、Collections、Databases、版本对比/恢复、发布公开页、PDF/Word/MD 导出、页面分析 | Documents（嵌套/模板/版本快照/评论/shareToken）、Research/Stage/References/Retro、RAG；静态 Markdown 文件与编辑器 | P1/P2 | 先做**文档导出（MD/PDF/HTML）与公开分享只读页**、版本 diff 对比；实时协作（Yjs/CRDT）成本高，按需要单独立项；Databases 区块不急于引入 |
| 13 | 权限/治理 | Project 级角色、访客/Commenter、Custom roles/GAC、Work item security、SSO/SAML/OIDC/LDAP、组同步、审计 API/导出、Argus PII 扫描 | 实例+工作区角色、private task/visibleUserIds、Agent Token scope/readOnly/项目范围、审计日志（查询/导出）、Fleet/模型策略；无项目级角色/GAC/SSO/PII 扫描 | P1/P2 | P1：**项目级角色（admin/contributor/commenter/guest）** 与审计导出/外部转发（注意脱敏）；P2：SSO/OIDC、自定义角色、敏感信息扫描（可先做轻量正则+审计）；不建议照搬完整 LDAP/GAC 复杂度 |
| 14 | 运维/架构 | Postgres/Redis/MinIO/RabbitMQ/OpenSearch、多服务、OTel/健康检查/Doctor/备份恢复/升级 | 单端口、文件存储（JSON/Markdown）+ Redis PubSub；多实例同时写 JSON 无分布式锁；无 OTel 指标 | P2（但有压力测试计划） | 结合已有 stress-test-plan：先引入**单工作区写序列化/锁**与可选 SQLite/Postgres 存储抽象；增加健康检查/结构化指标/慢查询与事件投递可观测；不直接照搬 Plane 的 5 个依赖 |
| 15 | 规划扩展 | Initiatives、Releases、Customers、Teamspaces、Dashboards 高级 widget | Proposal、Milestones、Project Updates、Insights、usage 页；无 Initiatives/Releases/Customers/Teamspaces/Dashboards | P2 | 用 Proposal 承担跨项目聚合（可加 proposal 关联多项目/目标进度）；Release 可作为任务分组字段或标签+视图；Customer/Teamspace 按业务需要再评估 |
| 16 | 交互便捷性 | Drafts、Stickies、Home 组件、Copy as prompt/branch、Power K 上下文动作、收藏、公开看板、移动端 | ⌘K 命令面板/全局搜索、批量更新、Review 队列、Saved Views、Inbox、Documents、Runs/Intents、TinyJS 桌面壳 | P1/P2 | 低成本：任务草稿（本地/服务端）、收藏/置顶（已有 pinned）、**Copy as prompt / Copy context（已有复制上下文 Markdown）** 增强为“给编码 Agent 的任务提示词”、快捷键帮助；移动/PWA 已在 backlog 另议 |

---

## 5. 可以吸纳的地方：优先级与落地建议（仅建议，待 Human 同意后再实施）

> 原则：保持本应用「Task Card + 多角色 Team + 证据闭环 + Agent 治理 + 自托管轻量」的核心定位，不为了对标 Plane 而引入重型多服务架构或放宽 Human 终审门禁。所有落点应复用现有 Apollo GraphQL / PubSub / JSON 文件（或后续存储抽象）/ MCP / Inbox / Triage / AgentRun。

### 5.1 P0（优先，收益直接、与现有架构贴合）

#### P0-1 任务级评论线程 + @提及 + 订阅者
- **参考 Plane**：工作项评论（富文本、一层线程、@提及成员/Agent、emoji reaction、编辑/删除/审核隐藏）+ Activity 不可变事件流；创建者/assignee/评论者自动订阅；通知进入 Inbox 的 All/Mentions。
- **本应用落点**：
  - 领域模型：`TaskComment { id, taskId, parentCommentId?, authorId, authorKind(human|agent), body(Markdown), mentions[], createdAt, updatedAt, deletedAt? }`，存 `<dataDir>/task-comments.json` 或在 `task-activity.json` 扩展 `comments[]`；保留 Memo/Submission/Review/Acceptance 类型不变。
  - GraphQL/MCP：`taskComments(taskId)`、`createTaskComment`、`updateTaskComment`、`deleteTaskComment`；`Task` 增加 `commentCount`；接入 `context-links` 提取（引用任务/文档/Research URI）与 `search` 索引。
  - 通知：写入 Inbox（提及、回复、关注任务变更）；订阅复用现有 `TaskSubscriptions`；评论 @Agent 可作为后续 Agent 触发源（先只落 Inbox，不自动触发，避免噪音/循环）。
  - 前端：任务详情新增「讨论」区（与 Memo/Submission/Review 时间轴并列/筛选）；@ 提及选择器；Markdown 渲染/预览。
  - 验收：visible 权限/项目范围 Token 规则下不可越权；删除/编辑审计；private 任务评论不被他人看到；不改变任务状态机。

#### P0-2 统一事件出站 Webhook v2 协议
- **参考 Plane**：HMAC-SHA256 签名（原始 body）、`X-Plane-Delivery / X-Plane-Event / X-Plane-Signature`、`delivery_id/event_id/previous_attributes`、失败重试/禁用不补投、投递日志、按事件/项目过滤。
- **本应用落点**：
  - 抽象 `webhookEndpoints` 配置（工作区级，管理员维护；URL 仅 https/本地回环开发例外；secret 加密/只在创建时返回一次）；事件类型 `task.created/updated/status_changed`、`activity.created`、`proposal.*`、`document.*`、`agent_run.*`；payload 带 `event_id/delivery_id/occurred_at/workspace_id/previous_attributes/data`。
  - 保留现有 `WORKING_PLANE_TASK_HOOK_URLS` 与 Automation 入站 webhook 兼容；task status hook 迁移为统一出站端点的一种事件。
  - 投递：重试退避（如 5s/30s/5m，最大 N 次）、超时、失败记录/重放、审计 `webhook.delivery_failed`；可选事件过滤（项目/状态/优先级/tag）复用 `TaskViewFilters`/Triage 条件。
  - 验收：签名验证示例、重试/去重语义、不泄露 secret、投递日志可查看/重放。

#### P0-3 项目/视图公开只读分享（最小对外可见性）
- **参考 Plane**：Publish project as public board（布局、允许评论/reaction/vote、可取消发布）；发布 Page 公开链接；Publish Views（Pro+）。
- **本应用落点**：
  - 复用 Documents `shareToken` 经验：为 Project 或 SavedView 生成只读 token（可轮换/撤销/过期），暴露 `workingplane://`/Web 只读页（或 `/public/view/<token>`）；范围仅脱敏后的任务标题/状态/优先级/截止日/标签/里程碑（不含 Memo/Review 正文/附件/Agent 运行/私有任务）。
  - 只读 API 限流 + `no-store`/可撤销；审计 `share_token.created/revoked/viewed`。可选允许“外部评论”后置，不进入任务主状态机。
  - 验收：token 撤销立即失效；private 任务永不出现；只读页无任何写按钮；导出/嵌入均可关闭。

### 5.2 P1（结构增强，按价值排序）

#### P1-1 Cycle（时间盒）与 Module（交付模块）
- **Cycle**：项目级实体 `{ id, projectId, title, description, startDate, endDate, status(draft/active/completed), leadId?, version }`；Task 增加 `cycleId`（最多 1 个）；完成周期时未完成任务可保留/迁移；进度按已完成/总数 + 状态分组；复用 Insights 产出 Cycle 视图（可先只读统计，不急于燃尽图）。与现有 `dueDate`、`bucket`、`SavedView` 兼容（SavedView 增加 `cycleId/moduleId` 过滤与分组）。
- **Module**：`{ id, projectId, title, description, leadId, memberIds[], status, startDate, targetDate }`；Task 增加 `moduleIds[]`；项目页签 Module 详情/进度；与 Proposal 区别：Proposal 是聚合/目标卡片，Module 是交付范围/时间边界。
- **验收**：不破坏 Task 现有 GraphQL/MCP 字段；GraphQL/MCP/UI 同步；权限与项目范围 Token 生效。

#### P1-2 Task Type + Project Custom Fields（轻量）与估算
- **参考 Plane**：Work item type 决定 custom properties；属性类型丰富、必填/默认值/公式；Estimate（points/categories/time）。
- **本应用落点**：
  - `TaskType { id, projectId, name, icon, color, default? }`；Task 增加 `typeId?`；`ProjectCustomField { id, projectId, name, type(text|number|date|select|multi_select|boolean|member|url), options?, required?, defaultValue?, appliesToTypeIds? }`；Task 增加 `customFields: JSON`（或独立 `task-field-values.json` 避免热路径膨胀）。
  - 必填校验在 `createTask/updateTask/batchUpdateTasks` resolver 统一执行；Agent Token 创建同样校验；不改变现有核心字段含义。
  - Estimate 可先做项目级 `estimateSystem(points|categories|time)` + `Task.estimate`（可选，不强制）；Time tracking 视需求再做（见 P1-5）。
  - 验收：旧任务缺失字段兼容；自定义字段不进入私有可见性冲突；MCP schema/README 文档更新；不对 Task Card 塞满固定字段。

#### P1-3 Skills 库 + Agent 可读会话与触发增强
- **参考 Plane**：工作区/个人/内置 Skills 可挂到 Agent 与斜杠命令；Sessions 侧边栏展示 thought/action/response/elicitation、Needs Input 恢复、停止/继续；凭据策略（person vs creator）；credit 上限与统计；评论 @ 触发。
- **本应用落点**：
  - **Skill**：`{ id, workspaceId, name, description, instructions(Markdown), scope(workspace|project|personal?), ownerId?, version, enabled }`；Expert 可挂 `skillIds[]`；运行时把 Skill 指令按优先级加入（基础角色 → Skills → guidance → memory），运行记录保留 `skillIds/skillVersions`（不存全文）。
  - **Agent 活动流增强**：在现有 AgentRun 事件流中补 `activityType(thought|action|response|elicitation|error)` 与 `needs_input` 等待态（复用 `waiting_input`）；任务详情侧边栏以时间线呈现并支持回复继续（复用现有 `taskAgentSession` + chat）；保留 `seq/afterSeq` 重放。
  - **触发**：Automations/Agent 运行支持 `task_comment_mention`（依赖 P0-1）与 `task_assigned_to_agent`（delegate 已存在，可复用），并加防循环（Agent 触发的事件不再次触发 Agent）。
  - **预算/凭据**：Expert/Agent 增加月度 token/费用软上限（复用 usage ledger 聚合 + 超限告警/暂停）；MCP connector 增加“按触发人/按创建者”策略（如已有 workspace 级配置，先补按 Expert 绑定）。
  - 验收：仅管理员可写 workspace Skill；运行记录可追溯 Skill 版本；@Agent 触发有开关与防循环；预算超限不静默失败而写入审计/通知。

#### P1-4 配置即代码：Project/Workspace Template + YAML 导入导出
- **参考 Plane**：Project Templates（设置/feature/states/labels/types/starter work items）；Plane Compose YAML（schema/work + state.json + validate/diff/push/pull）。
- **本应用落点**：
  - 定义 `workingplane.yaml`/JSON 导出包：项目元信息、状态展示名/颜色/顺序、SavedView 定义、Triage 规则、Automation 定义（不导出 secret）、Agent guidance、Expert/Skill 配置（不含模型密钥）、Task 模板；可选 starter tasks。
  - GraphQL `exportProjectConfig(projectId)` / `importProjectConfig(projectId, payload, dryRun)`；CLI/脚本调用 GraphQL；带校验（schema version、引用校验、冲突策略 skip/merge/overwrite）与审计；敏感字段显式拒绝导出。
  - 验收：导入幂等/dry-run 可预览；不覆盖运行时数据（任务/活动）；团队可复用一个“Human+Agent 工作流模板”。

#### P1-5 外部 Intake 表单 + 轻量 Time Tracking（可拆分）
- **Intake Forms**：`IntakeForm { id, projectId, token, title, description, fields[], enabled, createdAt }`；公开提交端点（匿名/签 token）→ 创建 `origin=form` 任务并进入 Triage（复用 `triageEnabled` + 规则）；限流/大小限制/可选 Turnstile；Inbox 通知项目 triage 负责人。Email intake 需 SMTP/IMAP 配置，后置为 P2。
- **Time Tracking**：`Worklog { id, taskId, userId, startedAt, endedAt, durationMinutes, note }`；Timer 单例/工作区、手工补录、汇总到 Task `trackedMinutes`；报表导出（CSV）复用 usage/export 模式；先项目开关，默认关闭，不强制。

#### P1-6 项目级角色/访客/Commenter + 审计导出完善
- **参考 Plane**：Project Admin/Contributor/Commenter/Guest；Workspace Guest 与 guest 席位；审计日志过滤/导出与读取自身审计。
- **本应用落点**：在现有工作区成员基础上加 `projectMembers: { projectId, userId, role(admin|contributor|commenter|guest) }`，与工作区 owner/admin 继承规则合并；`canViewTask`/写操作/review/accept 权限按项目角色判定并保持 Agent Token scope 叠加；Commenter 仅可评论（依赖 P0-1）与查看；Guest 仅访问被邀请项目。
- 审计：现有 `audit-log` 增加项目维度过滤、CSV/JSON 导出（脱敏）；读取/导出审计本身也写一条审计（与 Plane 对齐）。
- 验收：权限矩阵测试覆盖 human/agent/remote MCP/只读 Token 四类主体；无项目角色的旧用户按工作区角色回退兼容。

### 5.3 P2（按业务需求与资源再评估）

1. **文档协作深化**：Documents 版本 diff/恢复界面、导出 PDF/HTML/Markdown、公开只读页（可复用 P0-3 share token 思路）、页面/行内评论增强；实时协同编辑（Yjs/Automerge + WebSocket）成本高，单独立项评估。
2. **Wiki Collections / Synced blocks / 页面 Databases / 页面分析**：当前 Documents 的 parentId 嵌套 + RAG 已覆盖部分需求；Collections/数据库区块需重新设计富文本块模型，收益取决于是否把 Working Plane 当知识库使用。
3. **Initiative / Release / Customer / Teamspace**：优先用 Proposal（跨项目聚合）+ Milestone + Tags/Views 组合满足；只有在多项目治理/多团队场景明确后再实体化。
4. **Email/Push 通知与偏好中心**：SMTP 配置、5 分钟聚合摘要、Mentions 视图（P0-1 后）、按事件类型开关；Push 依赖移动/PWA。
5. **企业安全**：SSO/SAML/OIDC、LDAP/组同步、自定义角色/GAC、Work item security、敏感数据扫描（Argus 式）、审计日志外部转发（SIEM）；建议在企业客户明确要求前只做轻量审计/脱敏/只读 Token，不做重投入。
6. **存储/架构演进**：按 `docs/stress-test-plan.md` 的压测结果决定：先做单工作区写锁/队列与关键热路径分离（events/comments/views/inbox），必要时引入 SQLite/Postgres 存储抽象；不建议直接引入 RabbitMQ/OpenSearch/MinIO 五件套。
7. **交互细节**：Task 草稿（本地/服务端）、收藏/置顶增强、Power K 当前对象上下文动作、Copy as prompt（面向编码 Agent 的任务上下文，含验收标准/附件/关联文档/Recent 运行）、快捷键帮助、项目/视图公开只读页（P0-3 延伸）、移动端/PWA（已在 backlog 另议）。
8. **Plane Runner 式脚本**：不开放任意 JS 执行放宽 Agent 门禁；若确实需要可做受限“自动化步骤/函数”白名单并复用 Expert 工具/审批策略，单独安全评估。

---

## 6. 风险与开放问题

1. **不要用 Plane 的“可配置工作流”削弱本应用硬门禁**：Plane 的 Workflow/Approval 可由 Admin 配置任意迁移；本应用的 `EVIDENCE_REQUIRED`、Agent 禁止 `completed`、Human 验收是核心安全契约，自定义状态/字段/审批应在不破坏 canonical status 与证据门禁的前提下扩展。
2. **Task Card 复杂度控制**：Work item types + custom properties + formulas + estimates/time tracking 堆叠会让 Task Card 变重；建议按项目开关、轻量类型表、可选字段，核心 Task Card 保持简洁可被 Agent 一次性注入。
3. **多 Human 权限与 private 可见性**：新增项目角色/评论/公开分享时，必须同时覆盖 `canViewTask`、`visibleUserIds`、Agent Token `allowedProjectIds/readOnly`、远程 MCP、SavedView/Insights/搜索等路径，避免旁路泄露；需要权限矩阵测试。
4. **Webhook/公开分享的安全面**：HMAC secret 存储/轮换、SSRF（回调 URL 校验）、重试风暴、公开 token 猜测/撤销/限流、导出数据脱敏；需审计与速率限制。
5. **AI Agent 触发循环与成本**：评论 @Agent、事件触发、Automations 可能互相触发/失控；Plane 显式规定“Agent 触发的事件不再触发 Agent”值得直接借鉴；还需按 Agent/Expert 预算上限、可停止、等待输入超时。
6. **架构边界**：当前 JSON 文件 + enqueue 串行写 + 多实例 Redis PubSub 的组合在多人/多 Agent 高频评论/自动化后写放大明显；Plane 的多服务架构是结果而非起点，本应用应先做存储抽象与压力测试验证，不要过早复杂化。
7. **功能定位漂移**：Plane 的 Wiki、Intake Forms/Email、Customers、Releases、Initiatives、Dashboards、SSO/GAC 是完整 SaaS PM 能力面；本应用核心差异是「Human+Agent 协作 + 证据闭环 + 自托管治理」，建议每次吸纳都过一遍“是否服务核心定位/能否轻量落地/是否已有替代（Proposal/标签/Research 等）”。
8. **文档版本时效**：Plane 正在快速迭代（2026-12 文档仍新增 PQL functions、Agents 细节、Compose 0.5.2 等）；落地前需对照当前实例版本/套餐重新核实可用性（尤其 Business/Enterprise Grid 功能与云/自托管差异，如自托管 Pro 含 SAML/OIDC 而 Cloud Business 才有等）。

---

## 7. 证据与来源

### 7.1 产品/定价（2026-12-29 抓取）

- <https://plane.so>（产品定位：Work / Wiki / Plane AI；自托管、Marketplace、移动端、安全合规）
- <https://plane.so/pricing>（Free/Pro/Business/Enterprise Grid 功能与价格表；Cloud/self-hosted/airgapped；AI credits；FAQ）
- <https://docs.plane.so/llms.txt>（产品文档全目录与页面摘要）
- <https://docs.plane.so/introduction/core-concepts.md>
- <https://docs.plane.so/work-items/work-item-properties.md>、`/work-items/work-item-details.md`、`/work-items/create-and-manage-work-items.md`、`/work-items/custom-relations.md`
- <https://docs.plane.so/core-concepts/issues/states.md>、`/core-concepts/issues/layouts.md`、`/core-concepts/issues/plane-query-language.md`、`/core-concepts/issues/estimates.md`、`/core-concepts/issues/time-tracking.md`、`/core-concepts/issues/bulk-ops.md`、`/core-concepts/issues/timeline-dependency.md`
- <https://docs.plane.so/core-concepts/cycles.md>、`/core-concepts/modules.md`、`/core-concepts/views.md`、`/core-concepts/projects/overview.md`、`/core-concepts/projects/initiatives.md`、`/projects/milestones.md`、`/releases.md`、`/customers.md`、`/teamspaces.md`
- <https://docs.plane.so/core-concepts/intake.md>、`/intake/overview.md`、`/intake/intake-forms.md`
- <https://docs.plane.so/pages/overview.md>、`/pages/wiki.md`、`/pages/editor.md`、`/pages/databases.md`、`/pages/collaboration.md`、`/pages/version-history.md`
- <https://docs.plane.so/workflows-and-approvals/workflows.md>
- <https://docs.plane.so/automations/overview.md>、`/automations/custom-automations.md`、`/automations/plane-runner.md`
- <https://docs.plane.so/ai/plane-ai.md>、`/ai/agents/overview.md`、`/ai/agents/agents-create.md`、`/ai/agents/agent-triggers.md`、`/ai/agents/agent-access.md`、`/ai/agents/agent-sessions.md`、`/ai/mcp-connectors.md`、`/ai/mcp-server.md`
- <https://docs.plane.so/communication-and-collaboration/comments-and-activity.md>、`/communication-and-collaboration/notifications.md`、`/communication-and-collaboration/inbox.md`
- <https://docs.plane.so/core-concepts/analytics.md>、`/dashboards.md`、`/roles-and-permissions/overview.md`、`/roles-and-permissions/member-roles.md`
- <https://docs.plane.so/templates/work-item-templates.md>、`/templates/project-templates.md`、`/core-concepts/projects/recurring-work-items.md`
- <https://docs.plane.so/core-concepts/drafts.md>、`/core-concepts/power-k.md`、`/core-concepts/stickies.md`、`/workspaces-and-users/search-workspace.md`、`/workspaces-and-users/audit-logs.md`、`/workspaces/trash.md`、`/core-concepts/export.md`

### 7.2 开发者文档（2026-12-29 抓取）

- <https://developers.plane.so/llms.txt>
- <https://developers.plane.so/api-reference/v2/introduction.md>、`/api-reference/v2/authentication.md`、`/api-reference/v2/pagination.md`、`/api-reference/v2/filtering-and-ordering.md`、`/api-reference/v2/errors.md`、`/api-reference/v2/migrating-from-v1.md`
- <https://developers.plane.so/dev-tools/intro-webhooks.md>
- <https://developers.plane.so/dev-tools/mcp-server-tools.md>
- <https://developers.plane.so/dev-tools/agents/overview.md>、`/dev-tools/agents/building-an-agent.md`、`/dev-tools/agents/signals-content-payload.md`
- <https://developers.plane.so/dev-tools/build-plane-app/oauth-scopes.md>、`/dev-tools/build-plane-app/create-oauth-application.md`、`/dev-tools/build-plane-app/choose-token-flow.md`、`/dev-tools/build-plane-app/webhooks.md`
- <https://developers.plane.so/dev-tools/plane-compose.md>、`/dev-tools/plane-compose/project-files.md`、`/dev-tools/plane-compose/sync-projects.md`、`/dev-tools/plane-compose/workspace.md`
- <https://developers.plane.so/self-hosting/self-hosting-101.md>、`/self-hosting/editions-and-versions.md`、`/self-hosting/plane-architecture.md`、`/self-hosting/methods/overview.md`

### 7.3 本仓库只读证据

- `README.md`（当前功能清单：GraphQL API、多用户、多工作区、Agent Token Scope、Expert/Memory/Context Links、Saved Views、Milestones/Project Updates、Inbox、task delegate、Linear P1 吸纳、TaskAcceptance、RAG、/content、部署等）
- `docs/linear-p1.md`（Triage/关系/Automations/搜索/命令面板/批量更新/Guidance/MCP connectors/Insights/Documents/远程只读 MCP/Review 队列实现说明）
- `mcp/schema.graphql`（Task、SavedView、TriageRule、Automation、Document、AgentRun、Expert、Memory、Milestone、ProjectUpdate 等类型与 Query/Mutation 字段，用于核对本应用现状）
- `.agentworkingplane/Research/research-linear-app.md`（前序对标报告，用于避免重复建议）

---

## 8. 建议的下一步（需 Human 同意后实施）

如果决定吸纳，建议按以下最小切片依次推进，每一步完成并通过测试后再等待 Human 评审：

1. **切片 A（P0-1）**：Task Comments + @提及 + Inbox Mentions 视图（含审计、private/项目范围权限、Context Links 提取、GraphQL/MCP）。
2. **切片 B（P0-2）**：Webhook v2 出站协议（HMAC、event_id/delivery_id/previous_attributes、重试、投递日志与重放），兼容现有 task status hook。
3. **切片 C（P0-3）**：Project/SavedView 只读分享 token + 公开只读页/导出（脱敏、可撤销、限流、审计）。
4. **切片 D（P1-1）**：Cycle + Module 实体与项目页签/筛选/进度（复用 SavedView/Insights/权限）。
5. **切片 E（P1-2）**：Task Type + Project Custom Fields（轻量、必填校验、不破坏现有 Task 字段）与可选 Estimate。
6. **切片 F（P1-3）**：Skills 库 + Agent 会话活动/Needs Input 展示 + 评论 @Agent 触发（含防循环/预算上限）。
7. **切片 G（P1-4）**：Project/Workspace Template + YAML 导入导出（dry-run、脱敏、版本化）。

> 以上均为调研结论与候选方案，**本次不修改产品代码**；请 Human 决定优先级与是否进入下一步设计/实现。
