# Asana 功能调研报告：与本应用（Working Plane Apollo B/S）的差异、可吸纳建议及非编程领域扩展评估

> 日期：2026-12-29
> 对应任务：`8a169a7a-4812-4028-85ae-7a347169bb28`（对 asana 的功能进行调研）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/8a169a7a-4812-4028-85ae-7a347169bb28`
> 调研对象：Asana（<https://asana.com>），产品页/定价页/团队方案页 + 开发者文档（<https://developers.asana.com>）
> 调研方式：只读抓取 Asana 官方公开网页与官方开发者 Markdown 文档；未登录 Asana 工作区、未向 Asana 写入任何数据、未使用或记录任何密钥
> 说明：本报告对比的「本应用」以当前仓库 `main`（含已落地的 Linear P1 与 Plane P0/P1/P2 多项吸纳能力）为准；本次不修改产品代码

---

## 1. 结论摘要

1. **Asana 当前定位已从「项目管理工具」升级为「Agentic Work Management / 面向 Human + Agent 团队的操作系统」**。官网反复强调四个底座：**Asana Work Graph®**（人、任务、项目、目标、依赖、记录连成一张图）、**Multiplayer**（人和 AI Teammate 在同一计划、同一上下文里协作）、**Shared memory**（每次完成的任务、反馈、偏好沉淀为共享记忆）、**Enterprise governance**（Agent 有身份、权限范围、审计轨迹、成本上限，且动作可检查/可回滚）。
2. **围绕「让人类和 Agent 在同一张工作图上工作」，Asana 近两年重点投入 AI 产品矩阵**：
   - **AI Teammates**：30+ 预置 AI Agent（Essentials、Marketing、PMO/Strategic Ops、IT、Manufacturing、Retail、Healthcare、Professional Services 等），可按「角色描述 → 指导说明 → Skills → 项目/数据访问权限」自定义创建；可在项目内拆子任务、写评论、在人类检查点等待确认；多人可共同训练/修正同一个 Teammate。
   - **AI Studio**：无代码 AI 自动化搭建器（Check/Classify/Route、Alert/Report/Research、Create/Integrate/Translate），由任务/表单/项目事件触发，面向 intake、分流、汇报、资源规划等结构化流程。
   - **Asana Dash**：个人「AI 参谋长」，汇总会议、邮件、Slack、任务和项目，提示阻塞项/待决策项/下一步，并把工作路由给合适的 AI Teammate。
   - **AI Meetings**：接入 Zoom / Google Meet / Microsoft Teams，转写、摘要、把行动项变为建议任务（可一键接受/拒绝），并把摘要接入 Work Graph。
   - **Tables**：把供应商名录、资产目录、客户等业务数据作为 Records 与任务/项目关联，通过 reference/lookup 字段被复用；也作为 Dash/AI Teammates 的上下文。
   - **AI Connectors / MCP**：通过 Asana MCP Server（`https://mcp.asana.com/v2/mcp`，OAuth + Streamable HTTP）让 ChatGPT、Claude、Gemini、Copilot 等直接读写 Asana；V2 MCP 提供读/写/交互式预览工具，按授权用户原有权限执行。
3. **核心工作管理能力很完整，且以「同一份任务、多种视图/多个归属」为组织方式**：Workspace/Organization → Team → Project → Task/Subtask（最多 5 层）/ Section / Milestone / Dependency；任务可 **multi-home 到最多 20 个项目**；视图覆盖 List、Board、Calendar、Timeline、Gantt、My Tasks、Dashboard、Messages、Files；还有 **Portfolios（可嵌套）→ Goals（Objective/Key Result，可自动从关联项目推进度）→ Reporting Dashboards** 的战略层，以及 **Workload/Capacity planning、Time tracking、Timesheets & Budgets** 的资源层。
4. **流程自动化与标准化体系分层清晰**：Forms（外部/内部收集，支持分支逻辑、附件、品牌、嵌入）→ Rules（触发器 + 条件 + 动作，可跨 Slack/Gmail/Jira 等 270+ 集成）→ Templates（项目/任务模板）→ Workflow Bundles（Enterprise，把 sections/custom fields/rules/templates 打包并批量应用到多个项目、一处修改全量更新）→ AI Studio（自然语言 AI 步骤）。审批/校对（Approvals、Proofing）作为任务类型/能力存在。
5. **权限、治理与企业化是 Asana 的成熟护城河**：Workspace 角色（Super Admin/Admin/Member/Guest）+ 项目角色（Admin/Editor/Commenter/Viewer），私有团队/私有项目、comment-only 项目、受控访客邀请、企业 SSO/SAML/SCIM、审计日志 API/SIEM/DLP/eDiscovery/CASB、数据驻留、EKM、HIPAA、沙箱与多组织部署；计费上按 Personal（免费 2 人）/Starter/Advanced/Enterprise/Enterprise+，AI 请求按次单独计费（预付 $0.50/请求、按需 $0.60/请求，管理台可按用户/使用量监控并设 spend cap），Timesheets & Budgets / Compliance / Permissions 为附加模块。
6. **本应用与 Asana 的根本差异**：
   - **Asana** = 成熟商业 SaaS，强在**完整对象模型（多项目归属、Portfolio、Goals、Tables/Records）、多视图/多模板/流程标准化、资源与组合管理、企业治理与计费、以及面向非编程职能的 AI Teammate 矩阵**；
   - **本应用（Working Plane Apollo B/S）** = 自托管、Apollo GraphQL 驱动的 **Human + Agent 协作平面**，强在**Task Card 一次下发多角色 Team、Memo/Submission/Review/TaskAcceptance 证据闭环、Agent 不能 completed 的硬门禁、Proposal 聚合、Research/Stage/References/Retro 知识沉淀、Expert/Memory/Skills/RAG/Context Links、Agent Token Scope/项目范围/只读 MCP、多工作区隔离与成本账本**。本应用已落地 Saved Views、Inbox、Milestones/Project Updates、Custom Fields/Task Types/Estimate、Intake Forms、Time Tracking、Triage、Automations、Documents、Cycles/Modules、Initiatives、Share Links、Webhook v2、Audit Log 等大量「Plane/Linear 对标项」，基础工作管理面并不空白。
7. **最值得本应用吸纳的，不是照搬 Asana 的 SaaS 商业矩阵，而是七类「工作组织与协作体验」能力**（按建议优先级）：
   - **P0**：① **个人 Home / My Tasks 式默认工作台**（Today / Upcoming / Later / Recently Assigned + 按到期/优先级/自定义字段自动分组）；② **可行动 Inbox**（收件箱内直接回复评论、从通知一键创建跟进任务、归档/书签/批量清空、按 @提及/未读/分配给我筛选、静默时段）；③ **Workload / Capacity 轻量视图**（基于现有 `assigneeId + estimate + dueDate + worklogs` 跨项目聚合负荷，红/黄/绿超载提示，可拖拽改派/改期）；④ **Project Templates / Workflow Bundles 画廊**（在已有 `exportProjectConfig/importProjectConfig` 配置包基础上做可视化模板/流程包与一键应用到新项目）；⑤ **多视图统一与项目页签收敛**（同一项目 List/Board/Calendar/Timeline 切换，做成通用 View Switcher；可选项目视图元数据共 25 个、当前项目默认可见约 9 个，但视图与知识/治理模块混排，建议按「工作 / 视图 / 协作与知识 / 自动化 / 治理」分组，高级能力进 More/二级导航）；⑥ **AI 辅助 Status Update 草稿 + 项目健康摘要**（已有 Project Updates，补「从近期完成/阻塞/评审自动生成草稿 + 定时提醒」）；⑦ **Goals/OKR 轻量层**（在 Initiative/Proposal/Project/Milestone 之上补可量化目标与自动进度）。
   - **P1**：⑧ **Portfolio / Program 组合视图**（跨项目健康度、里程碑、预算/工时 roll-up，可嵌套）；⑨ **自定义仪表盘/图表构建器**（在 Insights 现有固定指标外提供 6 类图表 + 点击下钻）；⑩ **Forms 分支逻辑 / 品牌化 / 嵌入 / 附件上传 / 确认页**；⑪ **Approvals 任务类型与 Proofing（图片/PDF 批注）**（与现有 Review/TaskAcceptance 分工：对外/业务审批 vs Agent 交付验收）；⑫ **跨项目依赖 + Gantt/时间线拖拽重排**；⑬ **Tables/Records 轻量结构化记录**（先做 Workspace 级 Records + 任务 Reference 字段，服务非编程领域）；⑭ **AI Studio 式自动化 AI 步骤**（在 Automations 上增加 classify/route/summarize/draft 步骤，复用 Expert/Agent 运行与预算/审批）；⑮ **AI Meetings / 邮件或 Slack 入口捕获行动项**；⑯ **Recurring tasks（重复任务）**。
   - **P2**：⑰ **多项目归属（multi-home）**（数据模型改动大，先用「集合/引用」旁路实现）；⑱ **Service Management 垂直版**（SLA、外部门户、邮件/IM 渠道、知识库自动沉淀，见第 5 节）；⑲ **Client Management / 客户门户**（品牌化只读/评论门户、Client Directory、预算/工时健康度）；⑳ **SSO/SAML/SCIM、自定义 RBAC、REST API/App Components/Script Actions**、原生移动端/PWA、Timesheets & Budgets 费率与预算模块。
8. **多领域扩展评估结论**：Asana 的非编程领域落点非常明确，与本应用现有能力的契合度排序为：
   - **运营 / PMO 与跨部门项目管理：高契合（推荐优先验证）**——本应用已有 Initiatives、Proposals、Milestones、Project Updates、Insights、Automations、Time Tracking、Custom Fields/Estimate、Saved Views，补 Portfolio 汇总 + Workload/Capacity + 自定义仪表盘 + 重复任务即可形成强方案；同时直接强化「多 Human 协作」主线。
   - **市场营销 / 创意生产：高契合（推荐第二验证）**——任务/项目/表单/日历/评审/附件/@提及/分享链接/AI Expert 大多已有；缺口集中在 Forms 分支与品牌化、Approval/Proofing（图片/PDF 批注）、内容日历字段模板、客户/外部评审门户、AI 文案/活动角色模板。
   - **IT / HR / 法务 / 设施服务管理（Service Management）：中高契合但应作为独立垂直模板/产品形态**——本应用已有 Intake Forms、Triage、Tasks、Task Comments、Inbox、RAG、Memory、Expert/Agent，可做轻量「内部请求台」；但 SLA 计时、邮件/Slack/Teams 多渠道接入、工单队列/升级、知识库自动沉淀、AI 自动答复与人工审批断点都是新增工程量，不建议塞进核心 Task Card 默认界面。
   - 另：**专业服务/代理机构（Client Management）** 可作为第三/第四候选，本应用 Project Roles/访客、Share Links、Documents、Comments、Time Tracking 可复用，但品牌化客户门户、客户目录、健康分/续约/ARR 与预算计费偏独立产品。

---

## 2. 调研方法、信息源与局限

### 2.1 实际读取的官方页面（2026-12-29）

- **产品与平台总览**：<https://asana.com>、<https://asana.com/features>、<https://asana.com/features/project-management>、<https://asana.com/features/goals-reporting/portfolios>
- **AI 产品矩阵**：<https://asana.com/product/ai>、`/product/ai/ai-teammates`、`/product/ai/ai-studio`、`/product/ai/dash`、`/features/project-management/meetings`、<https://asana.com/resources/ai-connectors>
- **工作管理特性**：`/features/project-management/project-views`、`/custom-fields`、`/my-tasks`、`/inbox`、`/status-updates`、`/tables`；`/features/resource-management/workload`、`/time-tracking`、`/features/workflow-automation/rules`、`/forms`、`/workflow-bundles`；`/features/goals-reporting/goals`、`/reporting-dashboards`；`/features/admin-security`
- **定价与套餐**：<https://asana.com/pricing>、<https://asana.com/plan/starter>、<https://asana.com/plan/advanced>
- **垂直产品与行业方案**：`/product/service-management`、`/product/client-management`、`/product/command`、`/teams/marketing`、`/teams/operations`、`/teams/it`
- **开发者文档**：<https://developers.asana.com/docs>、`/docs/using-asanas-mcp-server`、`/docs/mcp-tools-reference.md`、`/docs/webhooks-guide.md`、`/docs/object-hierarchy.md`

### 2.2 本应用核对依据（只读）

- `README.md`（当前功能清单：Task Card/Team、Memo/Submission/Review/TaskAcceptance、Proposal、Research/Stage/References/Retro、Saved Views、Inbox、Milestones/Project Updates、Expert/Memory/Skills/RAG、Custom Fields/Task Types/Estimate、Intake Forms、Time Tracking、Triage/Automations/Insights/Documents、Cycles/Modules、Initiatives、Share Links、Webhook v2、Audit Log、Project Roles、Config as Code、Outbound webhooks、Notification Preferences、Sensitive Scan 等）
- `src/components/project/projectTabMeta.ts`（当前项目页签：overview / board / chat / runs / calendar / forms / proposals / modules / attachments / local / list / pending / archive / timeline / stage / git / research / references / retro / triage / automations / insights / documents / rag / review）
- `src/components/Sidebar.tsx`、`src/components/RootLayout.tsx`、`src/components/SettingsNav*` 等（现有导航/布局风格：Things/Tiny-Todo 风格的左侧栏视图 + 项目页签 + 任务详情抽屉 + ⌘K 命令面板）
- `.agentworkingplane/Research/research-linear-app.md`、`research-plane-app.md`（前序对标，用于避免重复建议与确认已落地能力）

### 2.3 局限

1. **未登录 Asana 真实工作区**：所有结论来自 Asana 官方公开产品页、定价页与开发者文档，没有实际点击付费套餐 UI 或调用 Asana API；套餐门控/功能可用性以官方页面为准，未做实测。
2. **产品迭代快**：Asana 在 2026-12 已主推 Agentic Work Management、AI Teammates、Dash、AI Meetings、Tables、Service Management、Client Management、Command 等；本报告反映 2026-12-29 观察到的状态。
3. **部分帮助中心文章（help.asana.com）依赖 JS 渲染未能直接抓取**：功能细节以 asana.com 产品页/定价页与 developers.asana.com 文档交叉核对为主，个别细节（如具体字段上限、审批流内部配置）可能随版本变化。
4. **本次为调研任务**：未修改任何产品代码与数据，仅在 `.agentworkingplane/Research/` 新增本报告并完成任务卡状态流转。

---

## 3. Asana 功能全景

### 3.1 产品定位与四大底座

官网把 Asana 定义为 **"Asana is the operating system for human-agent teams"**：人类和 AI Agent 在同一个实时系统上执行关键工作，从计划到结果共享上下文、明确责任、顺畅交接。支撑它的四大底座：

| 底座 | 含义 | 对应产品能力 |
| --- | --- | --- |
| **Asana Work Graph®** | 把每个人、Agent、任务、请求、项目、目标、依赖、记录连成一张活的工作图 | 任务/项目/Portfolios/Goals/Tables/Dependencies/跨项目引用，AI 与报表共用同一上下文 |
| **Multiplayer** | 每个工作流、应用、Agent 都在共享空间里行动，多人可共同训练/引导/修正同一个 Agent | 多人协作、共享项目视图、AI Teammates 多人教练式配置、评论/提及/收件箱 |
| **Shared memory** | 每次完成的任务、反馈、偏好被沉淀，下一次工作流起点更聪明 | AI Teammates 共享记忆、自学习知识库（Service Management）、Tables/Work Graph 上下文 |
| **Enterprise governance** | 每个 Agent 都有身份、范围权限、审计轨迹、成本约束，动作可检查/可回滚 | Admin console、AI 使用仪表盘与 spend cap、审计日志/SIEM、权限/访客控制、沙箱 |

### 3.2 信息架构与对象模型

```text
Workspace / Organization（最高层，团队/成员/访客/计费/安全策略）
 ├─ Team（项目归属团队、成员、私有团队、Team Messages）
 │   └─ Project（属于单一 Team；可 public/private；可挂多个 Portfolio）
 │       ├─ Task（基本行动单元；可 multi-home 到最多 20 个项目；单负责人 assignee + followers）
 │       │   ├─ Subtask（最多 5 层；不继承父任务项目，也可同时属于项目）
 │       │   ├─ Section（项目内分组/阶段）
 │       │   ├─ Tag / Like / Comment / Attachment / Story（活动流）
 │       │   ├─ Custom Fields（项目或组织库；文本/数字/日期/单选/多选/人员/公式等；最多 100/项目）
 │       │   ├─ Dependency（blocking / waiting on；Timeline/Gantt 上展示）
 │       │   ├─ Milestone（里程碑）
 │       │   ├─ Approval（Approval 类型任务/审批）
 │       │   └─ Task Template / Recurring Task
 │       ├─ Views：List / Board / Calendar / Timeline / Gantt / Dashboard / Files / Messages
 │       ├─ Rules / Forms / Project Status Updates / Project Brief
 │       └─ Project Template
 ├─ Portfolio（项目/子 Portfolio 的集合，用于组合管理、健康度、Portfolio Workload、Timeline、Dashboard）
 ├─ Goal（Workspace/Team/Individual 级；Objective / Key Result / 子 Goal；可关联 Projects/Portfolios/Tasks，自动推进度）
 ├─ Table（Workspace 级结构化记录：每行 Record，可被任务/项目用 Reference / Lookup 字段引用）
 ├─ AI Teammate（Workspace 级 Agent 身份，可被指派为任务负责人/AI Teammate，带 Skills/权限/记忆/预算）
 └─ 其他：Messages、Files、Forms、Templates、Apps/Integrations、Webhooks/API/MCP、Admin Console
```

- **GID/对象标识**：API 使用全局唯一 `gid`；任务归属用 `memberships` 集合支持 multi-home；Subtask 最多 5 层（官方不建议更深）。
- **业务对象与执行对象**：Tasks 是「要做的事」，Tables/Records 是「做这件事所依据/服务的对象」（供应商、物业、客户、资产等）；这样 AI 与报表能同时理解流程与业务实体。
- **层级不是单树**：Project 属于单一 Team，但 Task 可同时出现在多个 Project；Portfolio 可嵌套 Portfolio；Goal 可挂子 Goal 与多个 Project/Portfolio/Task；Tables Records 可被多处引用。

### 3.3 项目、任务与多视图

| 能力 | 说明（官网/文档） | 套餐/备注 |
| --- | --- | --- |
| **Tasks** | 标题、负责人、日期、描述、子任务、依赖、关注者、附件、评论；支持 recurring tasks（重复任务）、tags、likes | 全套餐基础能力 |
| **Subtasks** | 最多 5 层；Subtask 不继承父任务项目，但也可 multi-home 到项目 | 全套餐 |
| **多归属（multi-home）** | 同一任务可加入最多 20 个项目；任一项目里的字段/评论/负责人变化同步到所有项目 | 全套餐 |
| **Sections** | 项目内分组阶段；List/Board 列；可拖拽 | 全套餐 |
| **自定义字段** | 17 种类型（文本、数字、日期、单选、多选、人员、公式等）；组织级字段库可复用、可锁定；最多 100 字段/项目；支持筛选/排序/仪表盘/Workload/Portfolio roll-up | Starter+（免费版仅预定义字段） |
| **视图** | List、Board（Kanban）、Calendar、Timeline（时间线/排期，可拖拽改期、显示依赖/阻塞）、Gantt（计划 vs 实际、关键路径 Advanced）、My Tasks（个人任务 + 自定义分区 + 规则自动化 + 周视图）、Dashboard、Files、Messages | List/Board/Calendar 全套餐；Timeline/Gantt Starter+；关键路径 Advanced |
| **项目视图管理** | 同一项目多视图切换、同一任务无需重建；每项目最多 50 个 tab（含 dashboard）；每视图可显示/隐藏自定义字段并保存布局；每项目可设默认视图，个人也可覆盖自己的默认视图 | 视图保存/自定义 |
| **Status Updates** | 项目状态：On track / At risk / Off track / On hold / Complete；拖入图表/任务列表/亮点；AI 可代拟；可设提醒节奏与保存模板；按项目成员通知；历史更新在 Overview/Progress 中 | 全套餐 |
| **Project Brief / Overview** | 项目概览、关键信息、成员、状态、里程碑、图表、更新 | 全套餐 |
| **模板** | 项目模板、任务模板、自定义模板；目标/活动/编辑日历/审批/供应商等模板库 | Starter+（自定义模板） |
| **文件/附件** | 任务/项目附件、文件视图、云端文件嵌入/集成（Drive/Dropbox/Loom 等） | 全套餐/集成 |
| **重复任务** | 日期选择器设置按天/周期/自定义重复 | 全套餐 |

### 3.4 个人工作流：Home、My Tasks、Inbox

- **Home**：汇合任务、目标、项目、近期工作等个人入口（官网 features 页）。
- **My Tasks**：
  - 所有分配给我的任务聚合；**Recently Assigned** 捕获新任务；
  - 可自定义分区（Today/Upcoming/Later 或任意名称）、增删改排序；
  - 可用 **规则** 自动把任务按到期日/完成状态/字段移动到分区或执行动作；
  - 支持 List / Board / 周视图；可嵌入 Slack/Zoom/Clockwise 等应用直接取材/排程；
  - 可查看他人公开的 My Tasks；
  - 支持保存自定义视图/筛选/分组/排序（Saved Views）。
- **Inbox**：
  - 聚合项目/任务更新：新分配、评论、@提及、截止日变化、审批、状态更新等；
  - 过滤：未读、@提及、分配给我、我分配给他人、指定人、消息等（官方 FAQ 明确：**不支持按项目/团队原生过滤**）；
  - 可直接在 Inbox 内回复评论、对通知一键创建跟进任务、标记已读/未读、收藏、移到归档、批量清空；
  - 可暂停特定时段/星期的通知；按项目设置是否接收状态更新/消息/新任务的通知默认值；邮件/浏览器/推送开关。

### 3.5 目标、组合与报表

- **Goals（Advanced+）**：
  - 层级：公司/团队/个人；类型：Objective / Key Result / Individual Goal / 模板；可设周期（季度/半年/年度/自定义）、负责人、可见性（公开/指定成员；Enterprise 更细粒度）；
  - **子 Goal 汇总到父 Goal**；可关联 Projects/Portfolios/Tasks；进度可手动或自动按关联工作实时更新；也可从 Salesforce 等报表同步；
  - 状态 on track/at risk/off track；可评论、加成员/只读；支持模板标准化；官方 FAQ：无独立 Goal 图表仪表盘，以列表为主；自定义字段/数值不能直接驱动 Goal 进度（完成度来自关联任务/项目指标，数值型如收入需手动或外接报表）。
- **Portfolios（Advanced+）**：
  - 项目/子 Portfolio 集合，可嵌套；一键搜索加入项目；按优先级/类型等标签组织；查看每个项目 on track/at risk、负责人、进度；
  - **Portfolio 汇总字段/roll-up**（预算、工时、自定义字段跨项目聚合）；Portfolio Workload、Portfolio Timeline、Portfolio Dashboard；
  - 支持私有/共享、Portfolio 状态更新；
  - Portfolio 级自定义字段只作用于 Portfolio 的项目行，不在任务上显示。
- **Reporting Dashboards**：
  - 项目级、Portfolio 级、Universal reporting（跨项目/组合/目标）；
  - 图表类型：column / line / burn-up / donut / number / lollipop；模板库；按日期范围/任务过滤；点击图表数据点可下钻到具体任务/项目/目标；可共享或私有；
  - 支持导出 CSV/PDF，Advanced 起集成 Salesforce/Tableau/Power BI，Enterprise 起支持 Portfolio PDF 与 PowerPoint 导出。

### 3.6 工作流与自动化（Forms / Rules / Templates / Bundles / AI Studio）

| 能力 | 关键点 | 套餐 |
| --- | --- | --- |
| **Forms** | 项目级/多表单；字段类型文本/数字/日期/下拉等；必填；**附件上传**；品牌 logo/封面；确认消息；私有（组织内）或公开链接/嵌入网站；提交即创建任务、可自动分配/归类/排期、提交人可自动加关注者；**分支逻辑（最多 5 层嵌套，Advanced+）** | Starter+；分支与高级定制 Advanced+ |
| **Rules** | 触发器 + 条件 + 动作；触发如任务更新/日期变化/表单提交；动作如改派、移动 section、更新字段、加评论、发通知/邮件/Slack、跨应用（Gmail/Teams/Jira/Zendesk/PagerDuty 等）；可多动作；可暂停/启用；规则活动日志与任务活动流记录；规则库模板 | Starter+ 无限规则；Advanced 更复杂条件/跨项目 |
| **Templates** | 项目模板/任务模板/自定义模板；模板管理仪表盘；从模板创建项目可设日期与角色；模板库覆盖营销/运营/设计等 | Starter+ |
| **Workflow Bundles** | Enterprise；把 sections、custom fields、rules、task templates 打包；可草稿/预览、按角色控制编辑/应用；批量应用到多个项目并**一处修改全量更新**；Bundles 画廊；有 bundles dashboard 查看应用情况 | Enterprise |
| **Approvals / Proofing** | 审批类型任务（请求/通过/驳回等状态）；Proofing 支持图片/PDF 直接批注、反馈转为任务 | Advanced+ |
| **AI Studio** | 无代码 AI 自动化：触发器（新任务、表单提交、项目事件等）→ 自然语言指令（Check/Classify/Route、Alert/Report/Research、Create/Integrate/Translate）→ 自动执行；模板库；可连接第三方数据源/动作；Basic/Plus/Pro 三档（按额度/计费控制） | 所有付费套餐含 Basic；Plus/Pro 付费 |

### 3.7 资源管理：Workload / Capacity / Time Tracking / Budgets

- **Workload**：按人展示跨项目任务负荷（Portfolio 范围），支持按任务数/工时/点数或自定义字段计量；时间轴按天/周/月/季/半年/年；可设每周最大容量；超容量变红；可拖拽改派/改期；点击人员看详细任务；子任务默认不计入（需转任务或用父任务）。
- **Capacity Planning / Universal Resource Management**：Enterprise 级，跨部门/长期和情景化产能规划（官网 pricing 列：Universal resource management、Capacity planning、占位档案、User rates 等）。
- **Time Tracking（Advanced+）**：任务估算 + 内嵌计时器/手动记录；详细时间日志（谁何时记录）；Estimate vs Actual 报表；与 Workload/Dashboard 结合；可集成 Clockify/Everhour。
- **Timesheets & Budgets（付费附加模块）**：工时表、预算跟踪、灵活费率卡（rate cards）、计费/非计费工时、项目成本与盈利。
- **资源规划与容量**在官网作为独立大类（`/features/resource-management`）：Workload、Capacity planning、Time tracking、Timesheets and budgets。

### 3.8 AI：Teammates / Dash / Meetings / Studio / Connectors

#### 3.8.1 AI Teammates（30+ 预置 Agent + 无代码自定义）

- **定位**：不是聊天机器人，而是「可像同事一样被分配工作的协作 Agent」；运行在共享项目里，读取 Work Graph / Tables 上下文，可拆子任务、留评论、在检查点等待人类审核/改向。
- **按职能预置**（官网 AI Teammates 页与首页示例，部分）：
  - **Essentials**：Content Writer、Insights Analyst、Project Manager、Work Intake Specialist；
  - **Marketing**：Campaign Analyst、Campaign Coordinator、Content Strategist、Creative Ops Manager、Launch Coordinator；
  - **PMO / Strategic Ops**：Capacity Planner、Executive Reporter、Portfolio Advisor、Program Ops Manager；
  - **IT**：Agile Coordinator、CIO Strategic Advisor、Compliance Manager、Onboarding Coordinator、IT Request Agent；
  - **Manufacturing**：Kaizen Coordinator、Maintenance Assistant、NPI Assistant、Quality Coordinator；
  - **Retail**：Creative Coordinator、Launch Partner、Product Copywriter；
  - **Healthcare**：Clinical Coordinator、Practice Administrator；
  - **Professional Services / Agency**：Account Advisor、Creative Producer、Executive Advisor、Operations Coordinator。
- **自定义构建**：定义角色（简短职责）→ 加指导说明/示例 → 添加预置/自定义 **Skills** → 授权可访问的项目与数据（沿用现有权限）；**Project Analyzer** 会分析项目并推荐合适的 Teammate/Skills。
- **多人协作与记忆**：多个成员可共同引导/修正同一个 Teammate，形成共享记忆；可连接 10+ 外部应用（Gmail、Slack、HubSpot、Databricks 等）并在 Asana 内读写。
- **治理**：每个 Teammate 有身份、范围权限、spend controls、审计轨迹；动作可 checkpoint/可回滚；AI 只能访问触发用户本身有权访问的数据；官方声明 AI 合作方不用客户数据训练，查询后删除客户数据。

#### 3.8.2 Asana Dash（AI Chief of Staff）

- 个人 AI 参谋：知道你的目标、优先级、跨工具（会议、Slack、邮件）待处理事项；
- 每天早晨主动整理阻塞项、待决策项、最需要关注的工作；
- 不仅提示卡点，还建议下一步并调起合适的 AI Teammate 执行，**人类保留审批和最终决定权**；
- 能把会议/Slack 线程/邮件中的决定映射回项目；官方 FAQ 说明其包含在 AI Teammates 相关付费能力中，按 AI requests 计费/管理（行政类任务如日程优先排序/AI 数据分析包含在 Dash 内不额外计费）。

#### 3.8.3 AI Meetings & Tables

- **AI Meetings（Advanced+）**：通过 Google Calendar/Outlook 同步会议，录制/转写 Zoom、Google Meet、Microsoft Teams；生成摘要；每个行动项变为建议任务（可逐条或一键接受/拒绝），建议 Human 或 AI Teammate 负责人并关联项目；摘要接入 Work Graph，Dash 与 Teammates 可引用；默认私密。
- **Tables（Advanced+）**：结构化业务记录（供应商、物业、客户、资产等）；每行 Record 有字段；任务/项目可通过 Reference 字段关联、Lookup 字段展示；支持 CSV/API/MCP 导入；记录被引用处一处更新处处生效；为 AI Teammates/Studio 提供业务上下文；定位是「参考数据」而非替代 SQL/BI。

#### 3.8.4 AI Connectors / MCP

- **Asana MCP Server**：
  - V2 地址 `https://mcp.asana.com/v2/mcp`，Streamable HTTP + OAuth；旧 SSE `https://mcp.asana.com/sse` 将于 2026-05-11 关闭；
  - 授权时选择具体 Workspace，Token 为 **workspace-scoped**；**MCP apps 不使用权限 Scope**，授权 Token 请求全部可用工具权限，但工具只能访问该授权用户本身有权限的数据；
  - MCP Token 不能用于标准 REST API（需另建 app 走 OAuth）；
  - 工具分为 **Read**（search_objects、get_task、get_task_stories、get_tasks、get_my_tasks、get_notifications、search_tasks、get_project(s)、portfolio、items、status_overview、attachments、users、teams、agents、tables/records 等）、**Write**（create_tasks/update_tasks 每次最多 50、create_project、从模板创建、update_project、update_notifications、delete_task、add_comment、create_project_status_update、tables/records CRUD 等）、**Interactive**（create_task_preview、create_project_preview、search_tasks_preview 等预览/确认式工具）；
  - 批量写操作可能部分成功，文档提醒检查失败项；工具列表随版本变化。
- **AI Connectors**：Asana Connector 可用于 ChatGPT、Claude、Microsoft 365 Copilot、Gemini、Mistral Vibe（Le Chat）、Amazon Quick Suite 等，让用户在 AI 对话里查询/创建/更新项目、任务、目标。

#### 3.8.5 AI 计费与治理

- AI Teammates / Dash 与 AI Studio 分开计量：
  - AI Teammates/Dash 按 **AI request** 计费：预付包 **$0.50/请求**（按合同期有效，不按月重置）；按需 **$0.60/请求**（月度后付）；管理台有实时使用仪表盘、按用户/Teammate 使用量、65%/85%/100% 告警、spend cap、按用户开关 AI 请求访问；
  - AI Studio 含在付费套餐的 Basic 额度（Starter 50K / Advanced 75K / Enterprise/Enterprise+ 200K credits/账期，可另购），Plus/Pro 按需付费；
  - 官方声明失败的/超时/取消的 AI 请求不计费（成功完成才计）。

### 3.9 管理员、权限与企业治理

| 维度 | 能力 |
| --- | --- |
| **身份与登录** | Google SSO、Microsoft SSO、SAML（Enterprise+）、2FA、组织级密码强度、会话时长限制、OpenID Connect（开发者文档） |
| **用户管理** | SCIM 创建/停用用户与组同步（Enterprise）、访客邀请限制、暂停成员许可证、Service accounts（Enterprise）、View-only licenses（Enterprise）、Admin API |
| **角色模型** | Workspace：Super Admin / Admin / Member / Guest；Project：Admin / Editor / Commenter / Viewer；Goal：Editor / Viewer；Comment-only 项目；私有团队/私有项目；企业版项目 Admin/Team Admin 控制；自定义 RBAC（Permissions Management 附加模块） |
| **访客** | 无限免费访客（Starter+）；只能看到显式共享内容；Enterprise 可设访客邀请权限/自动移除/可信域邀请 |
| **数据控制与合规** | 域导出/删除、导出团队/用户 CSV、数据驻留（US/EU/日本/澳大利亚）、HIPAA、EKM、SOC 2 Type II、256-bit 加密、跨区备份；审计日志 API、SIEM（Splunk）、DLP、eDiscovery、归档、CASB、IP allowlist（多为 Enterprise+ 或 Compliance 附加包） |
| **集成与移动安全** | App blocking/approval mode、移动端生物认证/截屏限制/附件权限、Intune、沙箱（Enterprise+）、多组织部署（opt-in） |
| **管理台** | Admin console 集中管理成员/团队/安全/应用/使用洞察；企业可定制 onboarding |

### 3.10 开发者平台与扩展

- **REST API**：OpenAPI 风格 API Reference（`developers.asana.com/reference`）；认证支持 Personal Access Token 与 OAuth 2.0（细粒度 Scope）、OpenID Connect、SCIM；客户端 SDK 覆盖 JavaScript/Python/Ruby/Java/PHP；支持 Batch requests、Pagination、Rate limits、Errors、Rich text、Custom fields、Dates/times、Custom external data、Input/output options、Audit log events、Workspace events、Graph imports/exports。
- **Webhooks**：
  - 资源级订阅（task/project/portfolio/goal/team 等）；高等级资源（team/portfolio/goal/workspace）必须配置 filters；
  - 创建时 **握手**：Asana POST 到目标 URL 带 `X-Hook-Secret`，接收方原样回传并返回 200/204；之后事件回调带 `X-Hook-Signature`（用 `X-Hook-Secret` 对原始 body 做 HMAC-SHA256）；
  - 事件 compact（只含资源 gid/类型/action/字段变更，需再查最新状态）；可累加多个事件；平均 1 分钟内、多数 10 分钟内送达；**at-most-once** 不重放；失败重试（最长 24 小时）与 8 小时心跳；接收方 10 秒内需响应；
  - 限制：每资源最多 1000 个 webhook、每 Token 最多 10000 个；依授权用户权限、随 Token/用户失效移除；
  - stories 有 consolidation（1 小时内同类动作合并），可能收到已合并的 story 事件。
- **MCP Server**：见 3.8.4；V2 工具支持读写与预览，workspace 级授权。
- **App Components / Script Actions / Asana CLI**：App Components（任务/自动化上的可嵌入 UI 扩展，UI Builder、审批清单）；Script Actions（在 Rules 中运行 JS/TS 脚本，Dynamic value inputs）；Asana CLI；开发者沙箱；App directory（270+ 集成）。
- **Audit Log Events / SCIM / Graph exports** 等企业 API。

### 3.11 套餐、价格与商业化（2026-12-29 官网）

| 套餐 | 定位 | 关键差异（官网 pricing/plan 页） |
| --- | --- | --- |
| **Personal** | 1-2 人个人项目，免费 | 2 用户、无限任务/项目、List/Board/Calendar、状态更新、时间跟踪（集成）、100+ 免费集成、移动端、重复任务、批量操作、multi-home、活动日志、CSV/PDF 导出 |
| **Starter** | 小团队/专业人士 | 无席位上限、Timeline/Gantt、Reporting dashboards、无限 automations、Forms、自定义模板、Custom fields、无限免费访客、私有项目/团队、Admin console、Google SSO、AI Teammates/Dash（5 requests/用户/月，上限 50/账号）、AI Studio Basic（50K credits/账期）、AI Assists |
| **Advanced** | 成长型团队，目标/组合/容量 | 含 Starter + AI Meetings、无限 Portfolios、Goals、Resource management、Approvals & Proofing、Tables、Forms 分支/定制、Time tracking、增强安全、Salesforce/Tableau/Power BI 集成、Formulas、自定义规则、AI Studio 75K credits、AI requests 上限 50/账号/月 |
| **Enterprise** | 跨部门规模化与企业安全 | 含 Advanced + SAML、SCIM、Universal resource management、Capacity planning、Service accounts、View-only licenses、访客邀请权限、项目 Admin 控制、Workflow Bundles、Script actions、自定义 Goal 模板/类型（OKR）、AI Studio 200K credits、AI requests 上限 250/账号/月、99.9% SLA、24/7 支持 |
| **Enterprise+** | 高级安全合规 | 审计日志 API（内置）、SIEM、eDiscovery、DLP、归档、组织导出、托管工作区、IP allowlist、数据驻留、EKM、HIPAA、沙箱、多组织部署等（部分为 add-on/opt-in） |
| **AI 请求加购** | AI Teammates/Dash | 预付 $0.50/请求；按需 $0.60/请求；管理台使用看板、按用户/Teammate 用量、65/85/100% 告警、spend cap、按用户开关 |
| **附加模块** | Timesheets & Budgets；Compliance management；Permissions management | 独立购买/联系销售；工时表/预算/费率卡；审计合规；自定义角色/应用/访客/移动管理 |

> 注：以上为 2026-12-29 官网文案要点；具体每席位月费官网页面以动态/销售报价呈现，本报告不臆测数字。Client Management 官网 FAQ 提到其 Starter/Advanced 方案起价 **$10.99/user/月（年付）**。

### 3.12 垂直产品线（超越通用 PM 的独立产品）

- **Asana Service Management**：面向 IT、HR、设施、法务的 AI-native 企业服务管理平台（独立定价/产品）。核心：统一请求入口（Slack/email/portal）、24/7 AI Agent 处理常规请求、自学习知识库、SLA 计时与合规、工单一键转为项目并保留上下文；有 Service Enterprise Edition。
- **Asana Client Management**：面向代理机构/专业服务的客户管理平台。核心：品牌化 **Client Portal**（客户看进度/留反馈/审批，反馈自动变任务）、**Client Directory**（健康分、ARR、续约日期、预算消耗）、AI Teammates（Creative Producer/Account Advisor/Operations Coordinator/Executive Advisor）、AI Meetings、Timesheets & Budgets 加购；Starter/Advanced 两档。
- **Command by Asana**：面向工程团队的 AI-native 软件交付平台（会议→规格→发布/工单/周期→编码 Agent 上下文与 PR，集成 GitHub/Slack/MCP/CLI/API/Webhooks，支持 Cursor/Copilot 等）。属于编程领域，本报告不深入。
- **StackAI by Asana**：面向跨系统 Agentic Workflow 的低代码编排（300+ 集成、内建人工审批），与 Asana 生态互补。

---

## 4. 与本应用（Working Plane Apollo B/S）的对比

### 4.1 定位与架构差异

| 维度 | Asana | Working Plane Apollo B/S |
| --- | --- | --- |
| 定位 | 商业 SaaS「Human-Agent 团队操作系统 / Agentic Work Management」 | 自托管 B/S「Human + Agent 协作工作平面」，以 Task Card 为上下文与证据交接单元 |
| 核心对象 | Work Graph：Task/Subtask/Project/Portfolio/Goal/Table Record/AI Teammate | Task Card（含 Team 角色、Memo/Submission/Review/TaskAcceptance）、Proposal、Project/Area、Research/Stage/References/Retro、Documents、Cycle/Module、Initiative、Expert/Memory/Skills |
| 架构 | 商业多租户云、AWS 多区域、丰富前端/移动/桌面、企业级计费 | Apollo Server + Apollo Client + GraphQL Subscriptions；单端口静态前端 + HTTP + WS；JSON 文件存储 + 写队列；Docker/桌面壳；可自托管 |
| 身份与权限 | Workspace/Project/Goal 角色、Guest、SSO/SCIM、审计/SIEM | 用户名密码 + Cookie 会话；多工作区；任务 private/workspace；项目角色（admin/contributor/commenter/guest）；Agent Token 7 类 Scope + 项目范围 + 只读 MCP；审计日志/转发/敏感扫描 |
| 协作与证据 | 评论/故事流、审批任务、Proofing、状态更新、Inbox | Memo/Submission/Review 证据闭环、独立验收 `TaskAcceptance`、任务评论 + @提及、Inbox、Project Updates、Triage、Review 队列 |
| AI 形态 | AI Teammates 预置矩阵 + Dash + AI Studio + AI Meetings + MCP/Connectors | Expert 助手（6 模板 + 自定义）、Memory/Notes、Skills 库、Agent 运行生命周期/Trace/Needs Input、任务委派 Agent 会话、Chat、RAG（LightRAG）、Automations 触发 AgentRun、模型用量账本/预算 |
| 工作流自动化 | Rules、Forms、Templates、Bundles、AI Studio、Script Actions | Automations（cron/任务事件/webhook + AgentRun 历史）、Triage 规则、Intake Forms、Project Config as Code（YAML 导入导出）、Webhook v2、MCP Connectors、Outbound webhooks |
| 视图/报表 | List/Board/Calendar/Timeline/Gantt/My Tasks/Dashboards/Portfolios/Goals/Workload | 左侧 Things 风格智能视图（inbox/today/upcoming/anytime/someday/pending/logbook）+ 项目页签（元数据 25 个可选视图，当前项目默认可见 9 个：项目总览/看板/提案/评审队列/调研文档/列表/模块/代码树/文档）；Saved Views；项目总览已有状态/优先级/标签图表与近期动态；Insights 固定指标；Milestones/Project Updates；Calendar |
| 资源/工时 | Workload、Capacity Planning、Time tracking、Timesheets & Budgets（费率/预算） | 项目级开关 Time Tracking/Worklog + 计时器 + 报表/CSV 导出；Estimate（none/points/categories/time）；无 Workload/Capacity/预算费率 |
| 模板/复用 | 项目/任务模板库、自定义模板、Workflow Bundles、规则库 | 内置 Task 模板（Forms 页创建）、Project Config YAML 导出/导入、专家模板；无可视化模板/流程包画廊 |
| 开发者生态 | REST API、OAuth/PAT、Webhooks（握手+HMAC+重试）、MCP V2、App Components、Script Actions、SDK/CLI、270+ 集成 | GraphQL API、MCP Server（225 工具）、Remote MCP/Readonly MCP、Webhook v2（HMAC、重试、投递日志/重放）、Agent Token、Project Config CLI；无 REST/OAuth App 平台/UI 扩展组件 |
| 商业化 | 按席位/AI 请求/附加模块 SaaS 套餐 | 开源 Apache 2.0 自托管；无套餐门控；用量账本做成本透明 |

### 4.2 能力对照表（按 Asana 能力域）

图例：✅ 已具备且较完整；◐ 部分具备/实现方式不同；❌ 未具备或很弱。

| Asana 能力域 | 本应用现状 | 判断与说明 |
| --- | --- | --- |
| Task/Subtask/父子/依赖/关注者/评论/附件 | ◐→✅ | Task 有 parentId、blockedBy/blockers、评论 @提及、附件；无 multi-home、无 5 层子任务产品化约束/多项目归属；依赖无 Gantt 可视化 |
| Sections / 自定义状态 | ◐ | 状态机 open→in_progress→review→completed 硬约束；项目 Workflow Settings 展示映射；无任意自定义 section/状态组（有意保守） |
| Custom Fields / Task Types / Estimate | ✅ | 已落地项目任务类型、8 类自定义字段、必填/类型校验、Estimate 四系统 |
| 多视图（List/Board/Calendar/Timeline/Gantt） | ◐ | List/Board/Calendar 已有；Timeline 页签标注「暂留」，Gantt/依赖链/拖拽排期未产品化 |
| 个人 My Tasks / 智能视图 | ◐→✅ | Things 风格 inbox/today/upcoming/anytime/someday/pending/logbook + Saved Views；缺 Asana 式 Recently Assigned、自动分区规则、周视图、查看他人公开任务 |
| Inbox 可行动 | ◐ | 有通知/订阅/已读/稍后提醒/提及过滤/实时推送/邮件摘要偏好；缺「收件箱内直接回复评论/一键建跟进任务/归档/书签/批量清空/暂停时段」 |
| Project Status Updates & Overview | ✅→◐ | Project Updates（健康度 + Markdown）+ Milestones + Overview；缺图表/任务高亮拖入、AI 代拟、固定节奏提醒、历史更新协作评论 |
| Goals / OKR | ◐ | Initiative 跨项目目标（Human owner/admin 写）已有；缺可量化 OKR、子目标 roll-up、自动从项目/里程碑推进度、目标仪表盘 |
| Portfolios / 组合管理 | ❌/◐ | Proposal 聚合 + Initiative 关联项目 + Insights 固定指标；缺 Portfolio 实体、嵌套、组合健康/预算/工时汇总、Portfolio Workload/Timeline |
| Reporting Dashboards / 图表构建 | ◐ | 项目总览已有状态环形图、优先级柱状图、标签分布、近期动态（固定看板）；Insights 有完成率/Lead/Cycle Time/Review 等待/委派度量；缺 Asana 式可配置仪表盘（新增小工具、数字卡/图表类型/过滤/下钻/共享/导出视图） |
| Workload / Capacity Planning | ❌ | 有 assignee/estimate/dueDate/worklogs 数据基础，无跨项目负荷视图/容量上限/拖拽改派 |
| Time Tracking | ✅ | 已有 Worklog/计时器/报表/CSV；无 Timesheets & Budgets（费率卡/预算/成本/利润） |
| Forms | ◐→✅ | Intake Form 已有 token/字段/限流/Turnstile/Inbox/Triage 联动；缺分支逻辑、品牌化、嵌入、附件上传、确认文案、编辑表单/多表单管理体验 |
| Rules / Automations | ✅→◐ | Automations（cron/任务事件/webhook + AgentRun 历史）；缺普通用户友好的「触发-条件-动作」规则构建器/规则库/跨集成动作、规则活动日志 |
| Templates / Workflow Bundles | ◐ | 内置 Task 模板 + Project Config YAML 导入导出（配置即代码）；缺可视化模板画廊、从模板建项目、Workflow Bundles 式跨项目批量同步更新 |
| Approvals / Proofing | ◐ | TaskAcceptance 👍 独立验收（Agent/Human 交付评审）；缺业务审批任务类型、图片/PDF 在线批注、客户审批回执 |
| Tables / Records | ❌/◐ | References（外链/快照）、Research、Documents；缺结构化 Records/字段/引用字段与任务关联 |
| AI Teammates / Expert | ✅→◐ | Expert 持久化配置 + 6 静态模板 + Skills + Memory + 运行 Trace/预算；缺 30+ 预置角色库、按职能/行业分类、Project Analyzer 推荐、AI 工作成果的 checkpoint/可回滚、连接 10+ 外部应用 |
| AI Studio | ◐ | Automations 可触发 AgentRun；缺自然语言/无代码 AI 步骤（classify/route/summarize/draft）与模板库 |
| Asana Dash | ◐ | 有 Chat、RAG、Inbox、AI Prompt 复制；缺个人每日简报/待决策/下一步建议与「路由给 Expert」的统一入口 |
| AI Meetings | ❌ | 无会议转写/摘要/行动项建议任务（可作为 P1 集成/外部连接器） |
| Asana MCP / AI Connectors | ✅/◐ | 本应用有 MCP Server + Remote/Readonly MCP + 225 工具；缺面向 ChatGPT/Claude 等的官方 OAuth App/Connector 分发、交互式预览工具、MCP 工具级权限（当前按 Token/Scope/项目范围） |
| 移动/桌面 | ◐ | TinyJS 桌面壳已有；无原生 iOS/Android/PWA 离线/推送 |
| Admin/Security | ✅→◐ | 多工作区、角色、审计/转发/扫描、Share Links、项目角色/guest、Agent Token 范围；缺 SSO/SAML/OIDC/SCIM、自定义 RBAC、IP allowlist/数据驻留/EKM/HIPAA、App management、服务账号/只读许可 |
| Developer Platform | ◐→✅ | GraphQL + MCP + Webhook v2 + Project Config CLI；缺 REST API、OAuth App 生态、App Components/UI Builder、Script Actions、多语言 SDK、公开 App Directory |

### 4.3 关键结论：本应用的「强项」与「短板」

**应保留并强化的差异化强项**
1. **证据闭环与硬门禁**：Memo/Submission/Review/TaskAcceptance 与 Agent 不能 `completed`，比 Asana 通用审批更贴合 Agent 交付与审计要求。
2. **一次请求下发 Task Card + 多角色 Team**、Agent Token Scope/项目范围/只读 MCP/预算控制、多工作区隔离与自托管：面向「多 Human + 多 Agent 混合团队」的治理骨架。
3. **知识沉淀**：Research/Stage/References/Retro/Documents/RAG/Context Links/Memory/Skills 形成可追溯上下文；Asana 的 Work Graph/Shared memory 思路与本应用 Context Links/RAG/Memory 相通，但本应用有稳定 `workingplane://` URI、引用反链与来源溯源。
4. **配置即代码**：Project Config YAML 导入导出 + CLI，已具备 Asana Workflow Bundles/Templates 的底层雏形，只差画廊/一键应用/跨项目推送。

**最明显的短板（按对多 Human 协作与日常体验影响排序）**
1. **个人工作台/收件箱不够「可行动」**：本应用默认视图是 Things 风格 bucket 列表，但缺乏 Asana My Tasks 的 Recently Assigned/自动分区规则/周视图；Inbox 只能看/稍后/已读，不能就地回复评论、从通知建跟进任务、归档、书签、批量清理、静默时段。
2. **项目页签膨胀与视图切换不统一**：项目可选视图元数据已达 25 个（当前项目默认可见 9 个），且把「视图」（列表/看板/日历/时间线）、「知识」（调研文档/文档/代码树）与「治理/流程」（评审队列/提案/模块）混在同一行；Asana 一个项目只保留少数主视图（Overview/List/Board/Timeline/Calendar/Dashboard/Meetings）+ 通用 View Switcher/默认视图，Pages 知识放全局「知識」，自动化/字段/表单放「自訂」菜单。这是**样式/布局**层面最值得立刻吸纳的一点。
3. **跨项目/组合/目标层薄弱**：Proposal/Initiative/Milestone/Project Update/Insights 分散存在，缺 Portfolio 汇总与 Goals/OKR 自动推进；对管理者「一眼看多个项目健康」支持不足。
4. **资源与容量**：有 estimate + worklogs + assignee 却无可视化 Workload/Capacity，无法回答「谁超载、下月能否接新项目」。
5. **模板/流程复用只到 YAML 层**：没有模板画廊、从模板建项目、流程包跨项目同步更新。
6. **Forms/审批/批注业务化不足**：Intake Form 无分支/品牌/嵌入/附件/确认；缺业务审批与图片 PDF 批注。
7. **AI 角色与工作流编排偏「设置页能力」**：Expert/Skills/Memory 很强，但缺 Asana AI Teammates 的预置角色矩阵、按职能一键启动、在任务/项目上下文中被直接指派并产出可审阅结果；AI Studio 式自然语言自动化步骤缺失。
8. **外部捕获入口少**：没有 AI Meetings / 邮件 / Slack/Teams 等把外部对话变成任务的入口；AI Connector 生态只有 MCP Server 侧，缺外部 AI 客户端的分发/配置体验。
9. **企业化与开发者生态**：SSO/SCIM/RBAC/服务账号等企业刚需和 REST/OAuth App 平台缺失（但对自托管/早期产品可作为 P2）。

---

## 5. 多领域（非编程）应用研究与扩展可能性评估

> 任务要求：研究 2-3 个非编程领域的应用，看看后期本应用有无扩展可能性。下面选取 Asana 官方重点投入且非编程的三个领域：**市场营销/创意生产**、**运营/PMO 组合管理**、**企业服务管理（IT/HR/设施/法务）**，并简要补充**专业服务/代理机构（Client Management）**。

### 5.1 领域一：市场营销 / 创意生产（Marketing & Creative Production）

**Asana 的典型用法（官网 `/teams/marketing`、`/features/project-management/meetings`、AI Teammates 页）**
- 场景：Campaign 管理、Creative production、Content planning、Launch/Event 管理、Editorial calendar、Social media calendar、Agency collaboration、Web production、Product launch；
- 对象/模板：Campaign 模板、Creative Requests（intake）、Editorial Calendar、Event Planning、Product Launch、Creative Asset Approval、Agency Collaboration、Web Design Process、Social Media Calendar 等；
- 流程：Brief/表单 intake → 自动分派与排期 → 内容日历/时间线 → 创意产出与附件评审（Proofing）→ 品牌/法务/客户多方审批（Approvals）→ 发布/复盘；
- AI：Campaign Coordinator、Content Strategist、Creative Ops Manager、Launch Coordinator、Content Writer、Campaign Analyst；AI Meetings 把 kickoff/客户会议行动项变成任务；AI Studio 做 intake 校验/分类/路由与状态汇总；
- 集成：Slack、Gmail/Outlook、Google Drive/Dropbox、Figma、Zoom、Loom、HubSpot、Salesforce、Tableau/Power BI 等（典型营销栈）。

**与本应用现状的匹配**
- 已有：Task/Proposal/Project、自定义字段/任务类型（可建渠道、内容类型、发布状态、活动阶段）、Calendar 视图、Intake Forms、Attachments、Task Comments/@提及、Review/TaskAcceptance、Share Links（只读对外）、Documents、Automations、AI Expert/Skills/Memory。
- 缺口：
  1. Forms 缺分支逻辑/品牌化/嵌入/附件上传/确认页，作为营销 intake 不够完整；
  2. 缺 Proofing（图片/PDF 批注）与业务 Approval 任务类型（当前 TaskAcceptance 面向交付验收，不覆盖客户/品牌审批回执）；
  3. 缺内容/编辑日历模板与模板画廊；
  4. 缺品牌化外部客户门户（Share Link 只读、不能留反馈/审批）；
  5. 缺 AI 内容/活动角色预设与会议→任务入口；
  6. 缺 Campaign/渠道级报表与跨项目组合视图。

**扩展可能性评估：★★★★☆（高）**
- 契合理由：营销/创意工作流本质是「任务 + 内容日历 + 多轮评审 + 外部协作 + 活动模板」，与本应用 Task Card/Proposal/Review/Documents/Share Links/Expert 能力高度同构；不需要新的核心状态机。
- 最小切入口（低成本验证）：
  1. 内置 **营销/创意项目模板 + 内容日历自定义字段预设**（Project Config YAML 即可交付）；
  2. Intake Forms 增强（分支+附件+品牌+确认页）；
  3. **Approval 任务类型 + Proofing MVP**（图片/PDF 预览与区域批注 → 生成评论/子任务）；
  4. **Guest 评审链接**（在 Share Links 基础上支持限定评论/审批，不泄露内部 Memo/Agent 信息）；
  5. Marketing Expert 模板（文案/活动协调/内容策略）接入已有 Expert/Skills；
  6. Calendar/Timeline 视图 + 活动进度 Dashboard。
- 主要风险：Proofing 涉及文件渲染/坐标批注前端工程量；外部客户访问的权限与脱敏必须复用现有 `canViewTask`/项目角色/Share Link 安全模型；不要为营销单独造一套对象，优先用自定义字段/任务类型/模板表达。

### 5.2 领域二：运营 / PMO 与跨部门项目管理（Operations & PMO）

**Asana 的典型用法（官网 `/teams/operations`、Portfolios/Goals/Workload/Status Updates/Rules/Forms 页）**
- 场景：Executive reporting、PMO intake（把收件箱式请求变为结构化管道并匹配产能）、Portfolio health（红黄绿健康度、跨项目依赖与风险）、Capacity planning（基于实时利用率做人员配置/情景推演）；
- 对象：Portfolio（可嵌套、可含项目与子 Portfolio）+ Goals/OKR + Projects + Status Updates + Workload + Dashboards + Rules/AI Studio；
- AI：Portfolio Advisor、Program Ops Manager、Executive Reporter、Capacity Planner、Insights Analyst；AI Studio 做需求校验/去重/分类/路由/SLA 规则、状态汇总、调研；
- 模板：Goal setting、Cross-functional project plan、Work intake、Kanban board、Project timeline、Company goals & milestones、Operations project plan；
- 集成：Slack/Teams、Salesforce、Jira、ServiceNow、Tableau/Power BI、Google/Microsoft Workspace 等。

**与本应用现状的匹配**
- 已有：Initiative（跨项目目标/父级）、Proposal（任务聚合总卡片）、Project/Milestone/Project Update（on_track/at_risk/off_track）、Insights（固定度量）、Saved Views、Automations、Triage、Custom Fields/Estimate、Time Tracking/Worklog、Intake Forms、Webhooks/Audit Log。
- 缺口：
  1. **Portfolio / Program 组合视图**：跨项目健康度、里程碑、负责人、预算/工时 roll-up，可嵌套与分享；
  2. **Workload / Capacity 视图**：跨项目按人聚合任务数/估算/工时，容量阈值、超载红色告警、拖拽改派/改期；
  3. **Goals / OKR 自动进度**：目标—关键结果—项目/里程碑/任务 roll-up；
  4. **自定义 Reporting Dashboard**：图表构建器、过滤/下钻/共享/导出；
  5. **Status Updates 增强**：从近期活动/阻塞/评审自动起草（AI）、拖入图表/任务亮点、固定节奏提醒、订阅/评论；
  6. **跨项目依赖与 Gantt**：组合 Timeline、关键路径、依赖链告警；
  7. **重复任务**与 **Workflow Bundles**（规则/字段/模板打包同步到多项目）；
  8. **规则构建器**：普通用户可配的 trigger-condition-action（当前 Automations 偏 AgentRun 触发）。

**扩展可能性评估：★★★★★（最高）**
- 契合理由：本应用本身是「多 Human + 多 Agent 协作平面」，PMO/运营是其最自然的管理层扩展；所需数据（assignee、estimate、dueDate、worklogs、milestones、project updates、initiatives、insights）已基本存在，缺的是聚合视图与目标层；不改变 Task Card 核心语义，风险可控。
- 最小切入口：
  1. **Workload MVP**：按人/项目聚合 `estimate → hours`、`worklogs`、未完成任务 dueDate，周/月容量条与超载色；复用 Saved Views 筛选；不改存储或仅加轻量 capacity 设置；
  2. **Portfolio 视图**：以 Initiative/Project 集合 + Project Updates 健康度 + Milestone/任务完成率 + trackedMinutes 汇总成只读聚合视图，后续再实体化 Portfolio；
  3. **Goals 轻量实体**：Objective/KeyResult + 关联 Project/Milestone/Initiative + 自动进度（任务完成率/里程碑达成/自定义数值），复用 Human owner/admin 写权限与审计；
  4. **Status Update 自动草稿**：调用现有 Expert/模型能力从近期 Memo/Submission/Review/阻塞/完成生成 Markdown 草稿，Human 编辑发布；加定时提醒（复用 Automation cron）；
  5. 自定义仪表盘：先做固定模板（项目健康、吞吐、评审等待、工作量），再逐步放开图表选择。
- 主要风险：聚合视图必须严格按 `canViewTask`/private 任务/项目角色过滤，否则看板/工作量会泄露私有任务；JSON 文件存储下跨项目聚合若全量扫描需索引/缓存；不要过早引入 Portfolio/Goal 等大量新实体导致对象模型膨胀。

### 5.3 领域三：企业服务管理（IT / HR / 设施 / 法务）

**Asana 的典型用法（官网 `/product/service-management`、`/teams/it`、AI Teammates 页）**
- 定位：独立产品 **Asana Service Management**（独立计费，区别于核心 Asana）；面向 IT、HR、设施、法务；
- 流程：
  1. **统一入口**：员工通过 Slack、邮件或 Asana Portal 提交请求/工单；
  2. **AI 前台**：24/7 AI Agent 先处理常规请求（密码重置、VPN、访问开通、Okta 变更、硬件/安全、入职、请假、福利问答、会议室/停车/活动、报销/发票/采购审批、合同 intake/合规咨询/法律保护请求）；
  3. **自动路由**：按意图分派到正确团队或审批节点；
  4. **SLA 与升级**：按请求类型设置响应/解决时限，自动追踪合规；
  5. **自学习知识库**：每次解决的工单可沉淀为可复用知识文章，AI 后续引用批准过的 KB 回答，复杂/敏感问题升级人工；
  6. **工单转项目**：跨部门复杂请求一键转为 Asana 项目并保留全部上下文；
  7. **治理**：完整审计轨迹、跨部门可见性、历史上下文保留；
- AI Teammates：Work Intake Specialist、IT Request Agent、Onboarding Coordinator、Compliance Manager、Executive Reporter、Program Ops Manager 等；AI Studio 做分类/路由/SLA 预警/知识检索；集成 Slack、邮件、Teams、Okta、Workday、ServiceNow、Jira、Salesforce 等。

**与本应用现状的匹配**
- 已有：Intake Forms（公开 token 表单 + 限流 + Turnstile + Triage 联动 + Inbox 通知）、Triage 队列与规则、Task/Task Comments/@提及、Inbox、Automations、RAG（LightRAG + 本地关键词回退）、Memory/Notes、Expert/Skills、Audit Log、Project Roles/Guest、Documents。
- 缺口：
  1. 无 **Ticket/Case 领域对象**（状态流转、优先级、SLA、队列、升级、满意度、渠道来源）——当前用 Task + Triage 可近似但缺 SLA 计时/预警与工单语义；
  2. 无 **邮件 / Slack / Teams / Teams 等外部渠道接入**（只有公开 Web 表单 token）；
  3. 无 **知识库自学习闭环**（工单解决 → 生成/审核 KB 文章 → 检索引用；本应用有 RAG 同步，但缺「从解决结果生成待审 KB」工作流）；
  4. 无 **AI 自动答复 + 人工审批/转人工** 的服务台会话流程（本应用有 Agent/Needs Input，但面向任务而非外部请求者对话）；
  5. 无 **Portal 自助服务界面**（员工查看我的请求/知识库/审批进度）；
  6. 无 SLA 报表与工单仪表盘。

**扩展可能性评估：★★★☆☆（中高，但建议独立形态）**
- 契合理由：本应用已有 Intake/Triage/Agent/RAG/Memory/Inbox 的「请求→分诊→Agent 处理→人工审阅」骨架，做轻量**内部请求台 / Service Desk 模板**可行；AI 自动答复+人工审批可复用现有 Agent 运行/Needs Input/预算/审计机制。
- 最小切入口（若要做）：
  1. 先做 **Service Desk 模板包**（Project Config YAML：请求类型自定义字段、Triage 规则、响应/解决 SLA 字段、Automations 到期提醒、Inbox 通知、知识库 Documents 模板）；
  2. 给 Task/Intake Form 增加 `dueAt`/SLA 截止与逾期告警（当前只有日期 dueDate，可加时间与计时器）；
  3. **邮件/IM 入站**可先做 webhook/邮件转发创建 Intake 请求（复用 Intake Form 创建任务逻辑）；
  4. **KB 沉淀自动化**：工单完成后由 Expert/Agent 生成 KB 草稿到 Documents 待 Human 审核，再由 RAG 索引（严格带来源、审计与预算上限）；
  5. Portal 可复用 Share Links/公开页思路，但需新增「提交人身份/我的请求」模型。
- 主要风险与建议：完整 Service Management 会引入 SLA 引擎、外部渠道连接器、工单权限/租户隔离、KB 审核流程等大量新面，容易稀释核心「Human+Agent 协作平面」定位；建议作为**垂直模板 + 少量 SLA 字段**验证需求，若确认真实客户再独立立项（甚至独立工作区模板/产品包），不要把工单模型塞进默认 Task Card 主流程。

### 5.4 补充：专业服务 / 代理机构（Client Management）与其他非编程行业

- **Client Management（代理机构/专业服务）**：
  - Asana 能力：品牌化 Client Portal（客户看进度/反馈/审批，反馈变任务）、Client Directory（健康分、ARR、续约日期、联系人）、预算/工时/利用率、AI Teammates（Creative Producer、Account Advisor、Operations Coordinator、Executive Advisor）、AI Meetings、Timesheets & Budgets。
  - 本应用可复用：Project Roles/Guest、Share Links、Documents、Task Comments/@提及、Review/TaskAcceptance、Time Tracking、Expert。
  - 缺口：客户目录/客户实体与关系、健康分/续约/财务、预算/费率卡、品牌化且可交互的客户门户（评论/审批/上传而非只读）、客户级权限隔离。
  - 评估：★★★☆☆（中等）；比 Service Management 更依赖财务/客户数据模型，建议只先做「客户项目模板 + Guest 评论门户 + 工时报表」轻方案。
- **制造业 / 零售 / 医疗 / 专业服务行业 AI Teammates**：Asana 已提供 Kaizen/维护/NPI/质量、零售创意/活动/商品文案、医疗临床协调/执业管理、专业服务客户顾问等垂直 Agent 预设。这些本质是「行业化 Expert/Prompt/Skill 模板 + 少量自定义字段/模板包」，本应用可用现有 Expert/Skills + Project Config 模板包低成本试验，无需新核心功能；真正门槛在行业知识/SOP 与合规，不在引擎。
- **教育 / 非营利 / 个人**：Asana 官网 FAQ 明确个人可建婚庆/购物清单等项目，非营利有折扣；本应用 Things 风格个人视图天然适合个人任务，但商业价值有限，不作为主攻方向。

### 5.5 领域扩展综合评估矩阵

| 领域 | 与本应用现有能力契合度 | 需新增关键能力 | 预估投入 | 建议优先级 |
| --- | --- | --- | --- | --- |
| 运营 / PMO | ★★★★★（数据基础齐全） | Workload/Capacity、Portfolio 聚合、Goals/OKR、自定义 Dashboard、Status 自动草稿 | 中 | **P0/P1 优先**（同时也是通用能力增强） |
| 市场营销 / 创意生产 | ★★★★☆ | Forms 分支/品牌/附件、Approval + Proofing、模板画廊、Guest 评审门户、营销 Expert 模板 | 中 | **P0 模板 + P1 审批/批注** |
| 企业服务管理（IT/HR/设施/法务） | ★★★☆☆（骨架有，垂直面缺） | SLA 计时/告警、邮件/IM 渠道、KB 沉淀流程、Portal、工单/队列语义 | 中高 | **P1 模板/轻量字段验证，完整版 P2 独立立项** |
| 专业服务 / 代理机构 | ★★★☆☆ | 客户实体/目录、预算/费率、可交互客户门户、健康分 | 中高 | **P2 轻量模板/门户试点** |
| 制造业/零售/医疗等 | ★★☆☆☆（主要靠模板） | 行业 Expert/Skill 模板包、自定义字段/模板 | 低（模板层） | **P2 按需求提供模板包** |

---

## 6. 可吸纳建议（含样式与布局）

### 6.1 样式与布局（最直接可学的部分）

Asana 的 UI 并不是靠复杂视觉，而是靠**稳定的信息架构 + 克制的层级 + 一致的操作模式**。本应用当前是 Things/Tiny-Todo 风格（左侧智能视图、项目页签、任务详情、⌘K），建议吸纳：

1. **收敛项目页签，建立「主视图 + More/二级分组」**
   - 现状：`projectTabMeta.ts` 已列 **25 个页签**（overview、board、chat、runs、calendar、forms、proposals、modules、attachments、local、list、pending、archive、timeline、stage、git、research、references、retro、triage、automations、insights、documents、rag、review），横向必定拥挤，新用户认知负担高，且「暂留时间线」「本地文件」「代码树」与工作视图混在一起。
   - 参考 Asana：项目顶部只保留少数主视图（Overview / List / Board / Timeline / Calendar / Dashboard / Files / Messages），设置与自动化进项目设置或次级入口；同一项目用统一的 **View Switcher** 切换视图、每个视图可保存配置与个人默认视图。
   - 建议分组（仅为示意）：
     - **工作**：总览、列表、看板、日历、时间线、提案、模块；
     - **协作与知识**：对话、文档、参考资料、调研、阶段总结、复盘、附件、本地文件、知识检索；
     - **流程与自动化**：表单、分诊、自动化、评审队列、运行；
     - **治理与洞察**：洞察、代码树、归档、暂缓。
   - 顶部保留 4-6 个高频 tab，其余收进「更多」下拉；项目内视图切换器统一风格，并允许「添加到视图/管理视图」。
2. **默认落地页从「空 Inbox/Today」升级为个人 Home / My Tasks 工作台**
   - 参考 Asana Home / My Tasks：顶部显示问候与今日概览（今日到期、待评审、被 @、Agent 运行需处理、未读 Inbox），下方按 **Recently Assigned / Today / Upcoming / Later** 分区，可自定义分区与排序；支持 List/Board/周日历切换；快捷添加任务（已有 QuickAdd 可复用）。
   - 本应用已有 inbox/today/upcoming/anytime/someday/pending/logbook 与 Saved Views，可在其上加「最近分配」「自动分区规则」「查看他人公开任务」。
3. **Inbox 做成「可行动收件箱」**
   - 参考 Asana：每条通知支持 **直接回复评论/输入评论**、**一键建跟进任务**、**标记已读/未读**、**收藏/归档**、**批量清空**、按未读/@提及/分配给我/我分配的过滤；右侧或详情内展示关联任务快览，无需跳转。
   - 可沿用现有 `NotificationsPage`/`InboxNavLink` 与通知模型，优先补动作与筛选，不做重架构。
4. **项目 Overview 头部做成「项目驾驶舱」**
   - 项目名称 + 状态/健康度（复用 on_track/at_risk/off_track）+ 进度条/里程碑数/成员头像/日期区间/负责人；下方展示最近 Status Update、里程碑、阻塞/依赖摘要、关键指标卡；Status Update 支持「从项目活动自动生成草稿」、发布后通知成员、可评论。
5. **统一的视觉 token：彩色胶囊 + 紧凑卡片密度**
   - Asana 用颜色编码自定义字段值、标签、负责人头像、健康状态，任务卡保持低阴影、细分隔线、hover 才显操作按钮；本应用已使用 shadcn/tailwind，可在 TaskRow/TaskCard/TaskDetail 的自定义字段 chip、优先级、状态、健康度上统一色彩语义，避免每个面板各写一套。
6. **AI 入口嵌入工作上下文，而不是只藏在设置页**
   - Asana 在任务详情、项目页、评论、Inbox、顶部等就近提供 Dash/Teammate/AI 动作；本应用已有 Expert/Memory/Skills/Chat/Agent 面板，可将「问 AI / 让 Expert 处理 / 生成摘要/状态草稿」放到项目 Overview、任务详情、Inbox、Comment 工具栏的显眼位置，并显示 Agent 身份头像/运行状态/预算与审计提示。
7. **模板化空状态与引导**
   - Asana 新建项目/表单/规则时给模板库、规则推荐、示例卡片；本应用可用 Project Config YAML 预置模板，在「新建项目」「新建表单」「新建自动化」弹窗提供模板画廊与预览，降低 25 个功能页签的首次使用门槛。
8. **响应式/移动端**
   - 本应用目前桌面 B/S + TinyJS 壳；Asana 有 iOS/Android/桌面端。建议先做 PWA/响应式（侧栏折叠、任务详情全屏抽屉），不急于原生 App。

### 6.2 功能吸纳清单（P0 / P1 / P2）

#### P0（高性价比、优先建议）

1. **Home / My Tasks 个人工作台增强**
   - 依据：Asana My Tasks（Recently Assigned、自定义分区、规则自动分区、周视图、Saved Views）。
   - 本应用落点：扩展现有视图首页/侧栏；`today/upcoming/anytime` 保留，补「Recently Assigned」与自动分区规则（复用 Automations/规则引擎或客户端视图规则）；周日历复用 CalendarPanel。
   - 预期价值：直接提升多 Human 日常使用体验；无需后端大改（规则存储可放 SavedView/Project Settings 或 Automation）。

2. **可行动 Inbox**
   - 依据：Asana Inbox（就地回复、一键建跟进任务、已读/未读、收藏、归档、批量清空、暂停通知时段）。
   - 本应用落点：`NotificationsPage` + 通知 GraphQL 字段/动作（archive/bookmark/follow-up task）；评论回复复用 `createTaskComment`；静默时段可存 `notification-preferences`（已有该存储）。
   - 预期价值：把「通知中心」升级为「处理中心」，强化协作闭环。

3. **Workload / Capacity 轻量视图（跨项目负荷）**
   - 依据：Asana Workload（按人按项目聚合、任务数/工时/估算、周期切换、容量上限、超载红色、拖拽改派/改期）。
   - 本应用落点：新增只读聚合查询（按 `canViewTask` 过滤 private/项目角色）基于 `assigneeId / estimate / dueDate / trackedMinutes`；前端作为工作区/项目视图或 Insights 子页；容量上限先做工作区配置（轻量 JSON 字段）；拖拽改派调用现有 `updateTask`。
   - 预期价值：多 Human 管理者最急需的视角，同时为运营/PMO 领域扩展打底。

4. **Project Templates / Workflow Bundles 画廊**
   - 依据：Asana 模板库、从模板建项目、Workflow Bundles 跨项目批量应用/同步更新。
   - 本应用落点：在已有 `exportProjectConfig/importProjectConfig` + `scripts/project-config.mjs` 上做前端模板画廊、预览 diff、一键从模板建项目（dry-run/overwrite 策略已有）；预置 3-5 个项目模板（研发交付、营销活动、运营 PMO、内部服务请求、个人/研究）。
   - 预期价值：低成本把「配置即代码」变成可感知产品价值，也是非编程领域扩展的载体。

5. **Status Update AI 草稿 + 固定节奏提醒 + Highlights**
   - 依据：Asana Status Updates（状态选项、拖入图表/任务、AI 拟稿、提醒节奏、模板、成员通知/评论）。
   - 本应用落点：现有 `ProjectUpdate` + `ProjectUpdate.health` + Markdown；新增「生成草稿」调用现有 Expert/LLM（记录用量账本/审计）、定时提醒复用 Automation cron、可选关联 Milestone/最近完成任务快照。
   - 预期价值：把已有 Project Updates 从「手写日志」升级为「可复用的项目汇报机制」。

6. **Forms 增强（分支逻辑、附件、品牌化、嵌入、确认文案）**
   - 依据：Asana Forms（多表单、附件、品牌、公开/嵌入、确认消息、分支逻辑最多 5 层、提交即建任务/自动分配）。
   - 本应用落点：Intake Forms 数据模型增 `fields[].showIf`、`branding`、`confirmationMessage`、附件上传（复用现有附件存储/限制）、嵌入片段；提交后仍走现有 Triage/Inbox；权限维持 Human owner/admin 管理、公开 token 安全与限流。
   - 预期价值：非编程领域（营销 intake、服务请求、HR/运营申请）入口能力的关键拼图。

7. **统一 View Switcher 与项目页签收敛**
   - 依据：Asana 项目多视图、默认视图、每视图自定义字段可见性、View 标签管理。
   - 本应用落点：项目顶部视图切换器（List/Board/Calendar/Timeline…）+ 页签分组/More；Saved Views 已有 filters/group/sort/layout，可扩展为每项目默认视图 & 个人默认视图；逐步补 Timeline 依赖/拖拽（先做只读甘特，再交互）。
   - 预期价值：纯前端/轻量字段即可显著改善信息架构与观感。

#### P1（中期、按验证结果推进）

8. **Portfolio / Program 组合视图**：基于 Initiative + Project + ProjectUpdate + Milestone + trackedMinutes 聚合；先只读汇总页（健康度、进度、负责人、里程碑、工时/估算），后续再考虑 Portfolio 实体/嵌套/自定义字段 roll-up。
9. **Goals / OKR 轻量实体**：Objective/KeyResult/子目标、周期、关联 Project/Milestone/Initiative、自动进度、状态与更新；复用 Human owner/admin 写权限/审计；先不做复杂 Salesforce/数值公式同步。
10. **自定义 Reporting Dashboard**：在 Insights 现有固定指标之外增加 6 类图表（column/line/donut/number/burn-up/lollipop）与可保存看板；图数据源用 GraphQL 聚合，点击下钻到任务列表；可复用 data-visualization 规范。
11. **Approvals 任务类型 + Proofing 批注 MVP**：通用审批任务（请求/通过/驳回/需修改）+ 图片/PDF 预览与区域批注→评论/子任务；与 TaskAcceptance 明确区分：验收面向 Agent/交付物审查，Approval 面向业务/客户审批；先做图片+PDF 首页，不做 Office 在线编辑。
12. **跨项目依赖 + Timeline/Gantt 可视化**：利用 blockedBy 建依赖图；项目/组合时间线只读甘特 + 拖拽改期（自动校验依赖）；关键路径作为后续。
13. **Tables / Records 轻量版**：Workspace 级 Record 表定义（字段 type 复用项目 CustomField 类型）、任务引用字段（reference/lookup），用于供应商/资产/客户/内容库等非编程场景；先做简单 table CRUD + 任务关联 + CSV 导入，不做公式/BI。
14. **AI Studio 式 Automations AI 步骤**：在现有 Automations 增加自然语言 AI 动作（classify/route/summarize/draft/check），触发后由 Expert/模型执行，结果写回字段/评论/分配；强制复用预算上限、审批/Needs Input、审计与防循环（Agent 触发的事件默认不触发 Agent）。
15. **AI Meetings / 外部捕获入口**：先做「粘贴会议记录/转写 → AI 提取建议任务 → Human 确认创建」的轻入口（复用 Expert/模型与 QuickAdd/Task 创建），再评估 Zoom/Meet/Teams 会议机器人或邮件/Slack 入站 webhook。
16. **Recurring Tasks**：按日/周/月/自定义重复创建下一次任务（可复用 Automations cron 或专用字段），补齐 Asana Personal 级基础能力。
17. **Rules 触发-条件-动作构建器与规则库**：在 Automations 之外提供更贴近普通用户的规则（当任务移动/到期/字段变化→改派/加字段/评论/通知），支持模板与活动日志。

#### P2（战略/企业化/重投入）

18. **Multi-home（任务多项目归属）**：Asana 特色的 20 项目归属；本应用 Task 目前单 `projectId`，改造涉及 GraphQL 类型、权限、视图/筛选、SavedView、Webhooks、导出等全链路；建议先用「任务引用/关联列表/Proposal 聚合」旁路满足 80% 需求，确有强烈需求再改数据模型。
19. **Service Management 垂直模板/轻量版**：SLA 截止/计时/告警字段 + 邮件入站 + KB 草稿沉淀 + Portal；完整版需独立评估（不要污染核心 Task 状态机）。
20. **Client Management / 客户门户**：客户实体/目录、可交互 Guest 门户（评论/审批/上传）、预算费率/健康分；在 Project Roles/Guest 与 Share Links 基础上演进。
21. **企业身份与治理**：SAML/OIDC/SCIM、自定义 RBAC、服务账号/只读许可、IP allowlist/数据驻留/EKM/HIPAA 合规包（按目标客户需求驱动，别提前重投入）。
22. **开发者生态**：REST API（或 GraphQL 公开文档/SDK）、OAuth App 管理台、外部 AI Connector 目录（ChatGPT/Claude 等）、App Components/UI 扩展、Script Actions 沙箱。
23. **Timesheets & Budgets**：基于现有 worklogs 增加费率卡、项目预算、计费/非计费工时、成本/利润报表；加购式模块，服务代理/专业服务场景。
24. **原生移动/PWA**：先 PWA（manifest/service worker/推送），后评估原生壳。

### 6.3 不建议直接照搬

- **全套商业 SaaS 套餐门控/按席位计费**：本应用定位开源自托管，保持能力开放与自托管友好；AI 成本已有用量账本/预算机制即可。
- **REST API 替代现有 GraphQL/MCP**：当前 GraphQL + MCP + Webhook v2 已支撑 Agent 与集成；除非外部开发者生态成为明确目标，否则不另起一套 REST 全量兼容层。
- **企业合规重功能（SIEM/DLP/eDiscovery/EKM/HIPAA/数据驻留）**：除非有明确企业客户与合规要求；本应用已有审计日志/转发/敏感扫描/Share Links 等轻量治理，足够早期阶段。
- **照搬 30+ AI Teammates 全部角色/行业矩阵**：先做与现有 Expert/模板机制匹配的 6-10 个高价值角色模板（研发交付、PMO、营销、内容、运营、服务台），其余按需求作为模板包扩展，避免维护大量空壳 Prompt 资产。
- **把 Service Management / Client Management 直接塞进核心 Task Card**：它们是独立产品形态，应优先以「项目模板 + 少量字段 + 可选模块」验证，避免核心模型膨胀。
- **重资产真实时协同编辑/Office 在线编辑/Proofing 全格式**：成本高、与「Human+Agent 协作与证据闭环」核心差异化关联弱；Proofing 只做最常用的图片/PDF 批注即可。

---

## 7. 风险与开放问题

1. **功能膨胀侵蚀核心定位**：本应用已从 Things 风格 Todo 演进出 25 个项目页签。Asana 是完整商业 PM 套件，功能面极广；本应用应坚持「Human+Agent 协作 + 证据闭环 + 自托管治理」主线，每次吸纳先过「是否服务核心定位 / 能否轻量文档或模板实现 / 是否与已有能力重复」三问。
2. **权限与 private 任务泄露**：Workload、Portfolio、Dashboard、Goal 自动进度、Search、导出、公开分享等聚合能力都必须遵守 `canViewTask`、`visibleUserIds`、项目角色（owner/admin 自动继承、guest 仅邀请项目）、Agent Token `allowedProjectIds`/readOnly；聚合缓存尤其容易绕过单任务过滤，必须按查看者实时过滤或带权限感知缓存。
3. **Task 数据模型变更风险**：Multi-home、自定义状态、Approvals、SLA 等若改 Task 核心字段/状态机，会影响现有状态流转、乐观锁、Webhook 事件、MCP 工具选择集、Agent 门禁（`EVIDENCE_REQUIRED`/不可 completed）。优先加旁路实体/项目级开关/配置包，保持 canonical status 与证据门禁不变。
4. **存储与性能**：当前 JSON 文件 + 串行写队列 + 进程内/Redis PubSub；Workload/Portfolio/Dashboard/全局搜索等跨项目聚合查询如果每次全量扫描所有任务/Memo/Worklog 会放大延迟；应在压力基线（已有 `pnpm stress:*`）上增加聚合查询缓存/派生索引，避免过早引入多服务架构。
5. **AI 成本、循环与治理**：AI Teammates/Studio/Dash/Meetings 都会带来模型调用；本应用已有 Expert/Agent Token 月度软上限、80% 告警/100% 暂停、用量账本、审计与防循环规则；新增 AI 步骤/自动状态草稿/会议转任务应统一走同一预算与审批链路，并保留 Human 确认点。
6. **外部入口安全面**：Forms 分支/嵌入/附件上传、邮件入站、Guest 评审门户、Proofing 文件预览都会扩大攻击面（XSS、恶意文件、垃圾提交、token 猜测、SSRF/回调），需复用现有 Turnstile/限流/大小限制/类型校验/CSP/脱敏/审计，并做权限矩阵测试。
7. **非编程领域不要「一套核心硬塞」**：营销/运营/服务/客户各有独立对象与合规要求；建议以「项目模板包 + 可选字段 + 轻量模块」验证，再决定是否实体化垂直产品，避免重演 Asana 需要多条独立产品线（Service/Client/Command）才能覆盖复杂度的问题。
8. **文档时效**：Asana 功能与 AI 产品迭代很快（AI Teammates 预置列表、Dash/AI Studio 计费、MCP 工具集、Service/Client Management 套餐都在 2026 年持续更新）；落地前需再次核对官网当前套餐/价格/工具列表。

---

## 8. 证据与来源

### 8.1 产品与定价（2026-12-29 抓取）

- <https://asana.com>（定位：human-agent teams 的操作系统；Work Graph / Multiplayer / Shared memory / Enterprise governance；AI Teammates/Dash/AI Studio/AI Meetings/Tables/MCP；Service Management、Client Management、Command、StackAI；常见问题）
- <https://asana.com/pricing>（Personal/Starter/Advanced/Enterprise/Enterprise+ 功能对比表；AI requests $0.50 prepaid / $0.60 PAYG、告警 65/85/100%、spend cap；Timesheets & Budgets / Compliance / Permissions 附加模块；Client Management 起价）
- <https://asana.com/plan/starter>、<https://asana.com/plan/advanced>（套餐功能细项与 FAQ）
- <https://asana.com/features>（功能总目录：Tasks/Projects/Views/Custom fields/Meetings/Tables/Status updates/Time tracking/My tasks/Inbox/Home/Goals/Portfolios/Dashboards/Forms/Rules/Bundles/Templates/Workload/Capacity/Admin）
- <https://asana.com/product/ai>、`/product/ai/ai-teammates`、`/product/ai/ai-studio`、`/product/ai/dash`、<https://asana.com/resources/ai-connectors>、`/features/project-management/meetings`
- <https://asana.com/product/service-management>、`/product/client-management`、`/product/command`、`/teams/marketing`、`/teams/operations`、`/teams/it`
- <https://asana.com/features/project-management/project-views>、`/tasks`（features 索引）、`/projects`（features 索引及项目页 FAQ）、`/custom-fields`、`/my-tasks`、`/inbox`、`/status-updates`、`/tables`、`/meetings`
- <https://asana.com/features/goals-reporting/goals>、`/portfolios`、`/reporting-dashboards`
- <https://asana.com/features/workflow-automation/rules>、`/forms`、`/workflow-bundles`
- <https://asana.com/features/resource-management/workload>、`/time-tracking`
- <https://asana.com/features/admin-security>

### 8.2 开发者文档（2026-12-29 抓取）

- <https://developers.asana.com/docs>（文档目录：认证 PAT/OAuth/OIDC、Batch、Custom fields、Rate limits、Pagination、SCIM、Audit log events、App Components、Webhooks、Script Actions、SDK、Asana CLI、MCP Server、Graph exports）
- <https://developers.asana.com/docs/using-asanas-mcp-server>（MCP V2 URL、Streamable HTTP/OAuth、workspace-scoped、app 管理阻断、旧 SSE 2026-05-11 关闭）
- <https://developers.asana.com/docs/mcp-tools-reference.md>（Read/Write/Interactive 工具清单、批量 50 上限、部分成功提醒、MCP token 不用于 REST API）
- <https://developers.asana.com/docs/webhooks-guide.md>（`X-Hook-Secret` 握手、`X-Hook-Signature` HMAC-SHA256、filters、actions、at-most-once、重试 24h、8h 心跳、限流 1000/资源 & 10000/Token、story consolidation）
- <https://developers.asana.com/docs/object-hierarchy.md>（Workspace/Organization/Team/Project/Portfolio/Section/Task/Subtask 5 层/Goal/Guest、任务 multi-home、项目字段）

### 8.3 本仓库只读证据

- `README.md`（当前功能清单与已吸纳 Linear/Plane 能力：Task Card/Team、Memo/Submission/Review/Acceptance、Proposal、Research/Stage/References/Retro、Saved Views、Milestones/Project Updates、Inbox、delegate/Agent session、Skills/Memory/RAG/Context Links、Intake Forms、Time Tracking、Custom Fields/Task Types/Estimate、Cycles/Modules、Triage/Automations/Insights/Documents、Initiatives、Share Links、Webhook v2、Audit Log/Forwarding、Project Roles、Project Config YAML、Notifications、Sensitive Scan 等）
- `src/components/project/projectTabMeta.ts`（25 个项目页签清单，用于样式/布局收敛建议）
- `src/components/Sidebar.tsx`、`src/components/RootLayout.tsx`（当前 Things 风格侧栏视图、⌘K 命令面板、设置面板等布局基础）
- `.agentworkingplane/Research/research-linear-app.md`、`.agentworkingplane/Research/research-plane-app.md`（前序对标背景与已落地能力核对）

---

## 9. 建议的下一步（需 Human 同意后实施）

本次为调研任务，**未修改任何产品代码/数据**。如决定吸纳，建议按最小切片、每步评审：

1. **切片 A（P0 信息架构与个人工作台）**：项目页签分组/More + 统一 View Switcher + 默认视图；Home / My Tasks 增加 Recently Assigned、自动分区与周视图。
2. **切片 B（P0 可行动 Inbox）**：Inbox 内直接回复评论、一键创建跟进任务、收藏/归档/批量清空、静默时段（复用通知偏好）。
3. **切片 C（P0 管理视角）**：Workload/Capacity 只读聚合视图（严格 private/项目角色过滤）+ 项目 Overview 驾驶舱 + Status Update AI 草稿与提醒。
4. **切片 D（P0 模板与入口）**：基于 Project Config YAML 的模板画廊/一键建项目 + 5 个领域模板包；Intake Forms 分支/附件/品牌/嵌入/确认页。
5. **切片 E（P1 战略层）**：Portfolio 组合汇总视图 + Goals/OKR 轻量实体 + 自定义 Reporting Dashboard。
6. **切片 F（P1 业务协作）**：Approvals 任务类型 + Proofing（图片/PDF）+ Timeline 依赖/甘特只读；Tables/Records 轻量版；AI Studio 式 Automations AI 步骤；AI Meetings 轻入口；Recurring tasks。
7. **切片 G（P2，按需）**：Multi-home、Service Management 轻量模板、Client Portal/客户目录、SSO/SCIM/RBAC、REST/App 生态、Timesheets & Budgets、PWA。

> 以上均为调研结论与候选方案；请 Human 决定优先级与是否进入下一步设计/实现。

---

## 10. 实际登录体验记录（2026-12-29，Asana 免费试用工作区）

### 10.1 环境与账号上下文

- **访问方式**：使用本机 Safari 中已登录的 Asana 会话，实际打开用户提供的项目链接  
  `https://app.asana.com/1/1221899545163463/project/1221900300564445/list/1221900232184055`
- **账号/工作区观察**：简体中文界面混用繁体中文（部分页面为 zh-TW 文案）；顶部显示 **「您的免費試用還剩 14 天」** 与 **「使用 Dash」** 入口；左下角用户名「以未」；侧栏团队为「我的工作空間」；成员包含「以未」「以未 张」、`13016051818@wo.cn` 等。
- **样例项目**：项目名 **「功能發布」**（Feature Release），含 **10 个任务、4 个区段**：
  - **規劃（3）**：定義功能成功指標與目標、確認功能規格文件、完成設計審查與簽核
  - **開發測試（3）**：開發功能核心程式、執行內部測試與驗收、修復測試回報的問題
  - **上線準備（2）**：準備上線溝通內容、設定功能旗標與分階段發布計畫
  - **已上線（2）**：執行正式上線、上線後回顧與檢討
- **自定义字段/列**（列表与看板均显示）：**名稱、指派對象、截止日期、風險等級（低/中/高，彩色 chip）、負責團隊（產品/設計/工程/行銷，彩色 chip）**；日期采用 **开始 – 结束日期区间**（非单点截止日）；「風險等級」「負責團隊」的颜色语义贯穿列表、看板、时间轴、日历与任务详情。
- **首次使用引导**：项目底部浮层提示「歡迎使用您在 Asana 中的第一個專案！選擇預設檢視」，提供 **清單 / 看板 / 行事曆 / 時間軸** 四选一 + **繼續** 按钮；项目总览/我的任务/收件匣等页面均有 AI Meetings 等新功能引导卡片。

### 10.2 逐页/逐功能体验记录

#### 10.2.1 全局框架与导航

- **顶部黑色全局栏**：左侧 **建立** 菜单，中部全局搜索框（`⌘K`），右侧试用剩余天数、**使用 Dash** 按钮。
- **最左侧应用/集成图标栏**：竖向排列一列已安装/可切换应用图标（工作、代理程式? 第三方集成图标等），与工作区导航分开。
- **左侧暗色工作区导航**：一级入口 **「工作」** 下含：**首頁、收件匣、AI Meetings、我的任務、專案、專案集**；再往下是「工作」区段及项目列表（功能發布）；左下是模式切换 **代理程式 / 策略 / 知識 / 人員 / 更多**。
  - 实际点击对应页面：**代理程式 → `/ai-teammates`**（AI 队友页）、**策略 → `/goals`**（目标页）、**知識 → `/pages/browse`**（页面/知识库页）、**人員 → 个人资料页**、**更多 → 弹出 StackAI by Asana / 自訂導覽**。
- **「建立」菜单内容**：任務、專案、頁面、訊息、專案集、目標、AI 隊友、試用、表格（Tables）、邀請——把核心对象集中在同一入口，符合「对象模型优先」的信息架构。

#### 10.2.2 项目页与视图（核心体验）

项目头部：项目图标 + 项目名 + 星标收藏 + 右侧 **分享** / **自訂** 按钮；下方页签栏为 **概觀、清單、看板、時間軸、儀表板、行事曆、會議、＋**（共 7 个默认视图 + 添加更多），每个视图的 URL 带独立 view id，切换不丢失任务数据。

| 视图 | 实际观察 |
| --- | --- |
| **概觀 Overview** | 顶部 **AI 摘要（專屬於您）** 卡片：可勾选「最近活動」「風險報告」，开关「取得定期更新」，按钮「產生摘要」「顯示範例」；下方为「這個專案關於什麼？」项目描述；再下 **專案角色**（新增成員/專案所有者/新增角色）、**連結的目標**（新增目標）、**連結的專案集**（新增至專案集）、**重要資源**（建立專案簡介/新增連結與檔案）、**里程碑**（新增里程碑）；右侧固定 **活動** 时间线（加入成员/新增区段/项目创建等） |
| **清單 List** | 按 **區段** 分组的表格：可折叠区段、列头名稱/指派對象/截止日期/風險等級/負責團隊、末列「新增任務」、行内完成圆勾；底部悬浮默认视图选择引导；工具栏含 **新增任務、篩選、排序、群組：1 個、選項** |
| **看板 Board** | 4 列对应 4 个区段，列头显示数量（3/3/2/2）+ 新增區段；卡片含完成圆勾、任务名、彩色 chip（風險等級 + 負責團隊）、指派人头像/名称、日期区间；列底部「+ 新增任務」；工具栏同样有 新增任務/篩選/排序/群組/選項 |
| **時間軸 Timeline** | 顶部有 新增任務、今天、缩放/视图控制（日/周/月等）、篩選/排序/選項；左侧按区段列出任务条，右侧甘特式日期网格（11 月–2 月横跨，今天竖线）；任务条颜色沿用风险/字段颜色；底部提示「無日期 (0)」并用清单视图查看未排定子任务 |
| **儀表板 Dashboard** | 顶部「新增小工具」+「傳送回饋」；默认小工具：**已完成任務總計 0 / 未完成任務總計 10 / 逾期任務總計 0 / 任務總計 10** 四个数字卡（卡底标注筛选条件数）；下方图表卡「各區段的未完成任務總計」「各完成狀態的任務總計」「各指派對象的即將截止任務總計」「在不同時間內完成的任務」，每卡有筛选条件数与「查看全部」 |
| **行事曆 Calendar** | 月历网格（2026 年 12 月为主，跨 11 月/1 月），左侧周一→周日列头；跨天任务渲染为彩色横条（颜色同风险等级），当天高亮蓝色日期；顶部 新增任務、今天/日期导航、月/周切换、篩選/選項 |
| **會議 Meetings** | AI Meetings 介绍卡（「在每次會議後取得後續步驟和會議筆記」） + 連結行事曆 CTA「設定 AI Meetings」；下方为會議總結/日期/時間/參與者/已連結的工作/存取/動作表格空状态 |

项目 **「自訂」菜单**：分组暴露 **此專案**（檢視與編輯功能）、**新增**（建議 AI 隊友、AI Studio、自動化）、**工作流程功能**（欄位 2、表單、電子郵件、應用程式、任務類型和範本、綁定、狀態範本）。

#### 10.2.3 任务详情（右侧面板）

在清单中点击任务行/任务名打开 **右侧任务详情面板**（保留左侧列表上下文，URL 不变）：
- 顶部操作区：**標記為完成**、分享/关注、**核准 / 請求變更 / 拒絕核准** 等操作按钮（试用/样例环境中显示），以及复制链接、展开等 icon；
- 字段区：**指派對象**（含「近期指派」快捷）、**截止日期**（日期区间显示）、**依存項**（新增依存項）、**專案**（功能發布 › 規劃）、自定义字段 **風險等級（低）**、**負責團隊（產品）**，均为内联编辑；
- 内容区：**描述**（样例任务含说明文本）、**子任務**（新增子任务）、**附件**（筛选）、底部 **評論 / 所有活動** 两个 Tab、按最旧/最新排序、评论输入框「新增評論或 @ 提及隊友」+ 通知人数提示「0 位人員將收到通知」；
- 观察：字段以非常紧凑的行高/标签排列，自定义字段作为可点选彩色 chip；描述、子任务、附件、评论垂直堆叠，与列表共用右侧滚动区域；键盘提示（Tab + U 移动任务等）以 tooltip 出现。

#### 10.2.4 Home、My Tasks、Inbox

| 页面 | 实际观察 |
| --- | --- |
| **首頁 Home** | 顶部日期（12 月 29 日，週二）+ 问候「以未，晚安」；右侧「我的一週」与「任務已完成 0 / 協作者 1」指标 + 新增小工具；往下：AI Meetings 引导卡、**我的任務** 小工具（即將截止/逾期/已完成 tab + 建立任務 + 任务行）、**專案** 小工具（近期项目卡：功能發布，4 個任務即將截止）、**瞭解 Asana**  onboarding 轮播（入门/自动化/产品开发/跨项目归属等 3–10 分钟内容卡）、**我指派的任務** 小工具（本周/即将/逾期/已完成）、**人員** 小工具（经常性协作者 13 与 13016051818@wo.cn、本週/本月）、**邀請隊友** 卡、底部「拖放新的小工具」 |
| **我的任務 My Tasks** | 实际 URL 形如 `/project/<mytasks-id>/list/<view-id>`，即复用项目视图框架；页签：**清單、看板、行事曆、儀表板、知識、＋**；分区：**近期指派 / 今天執行 / 下週執行 / 稍後執行 / ＋新增區段**；列：名稱、截止日期、協作者、專案、任務可見度（我的工作空間）；顶部含新增任務、篩選、排序、群組：1 個、選項、搜尋 |
| **收件匣 Inbox** | 页签：**活動、書籤、封存、@提及**；工具栏：篩選、排序：最新、密度：詳細；顶部 **收件匣摘要** 卡：「使用 Asana AI 總結對您最重要且可據以行動的通知」+ 时间范围「過去 1 週」+「檢視摘要」；今天分组显示欢迎通知 +「封存所有通知」；支持新建 @提及 标签页提示 |

#### 10.2.5 專案、專案集、目標、AI 隊友、知識、個人資料

- **專案 browse**：表格列（名稱/成員/專案集/上次修改）；仅一个「功能發布」项目；下方 **模板推荐卡**：產品上線、工作需求受理、衝刺待辦清單 + 「檢視範本庫」。
- **專案集 Portfolios**：空状态 + 模板样例预览（标题「進行中的精實改善專案」，标记「此為專案集範例預覽」），表格列：姓名、狀態（進度正常/存在風險/偏離進度）、所有者、預算（$30,000–$80,000）、價值流區域；支持「縮小個人化範圍」。
- **目標 Goals**：建立目标入口 + 样例预览「2026 精實營運重點」（此為目標範例預覽），表格列：姓名、狀態（進度正常/存在風險/偏離進度）、進度百分比（65%/75%/33%/90%/25%/10%）、團隊（生產營運/生產工程/專案管理/採購）。
- **AI 隊友 `/ai-teammates`**：建立 AI 隊友入口；页签 **AI 隊友 / 工作 / 技能**；筛选（建立者）、排序（建立時間最新）；介绍卡（共用記憶/情境，为特定工作而生，第一天就緒）+「試用 AI 隊友」。
- **知識 `/pages/browse`**：空状态「頁面：讓筆記、文件和計劃與頁面上的工作保持連結」+「建立頁面」。
- **個人資料**：軟體專案管理、關於我、我的任務、近期專案、經常性協作者、我的目標、Asana 學院（證書/技能：Asana Administrator、Workflow Specialist 等）。

### 10.3 体验后的「对齐」判断（对照本应用当前界面）

将 Asana 实际项目界面与本应用当前项目页截图（`http://127.0.0.1:5173/projects/project-working-plane?tab=overview`）并排观察，结论是 **确有高度对齐潜质，且差异更多在信息架构与工作流组织，而非底层能力**：

| 维度 | Asana 实际体验 | 本应用当前实现 | 对齐判断与建议 |
| --- | --- | --- | --- |
| 项目头部与页签 | 标题+星标+分享/自订；7 个主视图 tab + ＋；项目内只放视图，知识/自动化/字段收进全局「知識」与「自訂」 | 顶部有项目名/描述/KPI 状态条；可见 9 个 tab + ＋（元数据 25 个可选视图），把看板/提案/评审队列/调研文档/列表/模块/代码树/文档混排 | **优先对齐**：保留可配置页签，但默认只展示核心工作视图（总览/列表/看板/日历/时间线），把知识类（调研/文档/代码树/参考资料）与流程/治理类（提案/模块/评审队列/自动化/分诊/运行/洞察）分组到次级导航或「更多」；页签加统一图标/分组菜单 |
| 项目总览 | 总览 = AI 摘要 + 项目简介 + 角色/目标/项目集/资源/里程碑 + 右侧活动流；图表放到「儀表板」 | 项目总览 = 状态环形图 + 优先级柱状图 + 标签分布 + 近期动态 + 项目概览文字 + README；更像 Asana 的 Dashboard + Brief 混合 | **可对齐但不必照搬**：将「项目概览」升级为驾驶舱（补项目角色/链接目标/里程碑/资源/活动侧栏），把现有图表保留为总览小工具或拆到「仪表板」页签；增加 AI 摘要/状态更新草稿卡 |
| 默认工作台首页 | Home = 日期问候 + 我的一周指标 + 可拖拽小工具（我的任务/项目/我指派的/人员/学习），支持新增小工具 | 本应用默认进入智能视图（inbox/today 等），尚无个人 Home widget 页 | **优先对齐**：增加 Home/工作台入口（可先作为 `today` 视图增强），放「我的一周」+ My Tasks 卡片 + 最近项目 + 待处理评审/Agent 运行 + AI 摘要；沿用现有 ⌘K/QuickAdd |
| My Tasks | 复用项目视图：近期指派/今天/下週/稍後 分区 + 列（截止日期/协作者/专案/可见度）+ 看板/日历/仪表板 | 已有 Things 风格 today/upcoming/anytime/someday/pending/logbook（语义相同） | **已验证对齐**：本应用侧栏 bucket 与 Asana My Tasks 分区逻辑天然契合；补「近期指派」「下週」分区与「查看他人公开任务」即可，不必重构 |
| 项目多视图 | 列表/看板/时间轴/日历/仪表板/会议共享同一批任务、区段、字段颜色；时间轴可拖拽、日历跨天条、仪表板小工具化 | 已有列表/看板/日历；时间线页签存在但标注「暂留」；项目总览已有固定图表；无跨天日期区间条/拖拽排期 | **P0 样式对齐**：补齐时间轴（甘特条+今天线+按区段泳道）与日历跨天条；把风险/优先级/负责团队等自定义字段颜色语义统一复用在列表/看板/日历/时间线 |
| 任务详情 | 右侧面板保持列表上下文；顶部「标记完成/分享」；字段内联编辑+彩色 chip；描述/子任务/附件/评论/活动；评论通知人数提示 | 已是右侧 `aside` 面板（保留列表）、支持 Memo/Submission/Review/评论/子任务?（需核对）/自定义字段 | **已对齐**：结构与 Asana 高度相似；可借鉴顶部固定主操作条（标记完成+分享+更多）、字段紧凑行高、评论通知人数与「所有活动/評論」分组、日期区间与依存项快捷入口 |
| Inbox | 活動/書籤/封存/@提及 标签页；AI 摘要卡；筛选/排序/密度；封存所有通知 | 已有 Inbox/未读/稍后/提及过滤/实时推送/邮件摘要 | **优先对齐**：加「書籤/封存」标签页与「封存所有」，通知行内直接回复/一键建跟进任务，顶部加 AI 摘要（复用 RAG/模型能力） |
| 空状态与模板 | 新建项目推荐模板卡（產品上線/工作需求受理/衝刺待辦清單/範本庫）；Portfolio/Goals 在空工作区展示**样例预览**并标注「此為範例預覽」；新项目底部弹默认视图选择引导 | 新建项目/表单/自动化缺模板画廊；空视图多为空白或引导文字 | **低成本高感知**：项目模板卡 + 样例数据预览（非真实数据、可一键创建/关闭）；新项目首次进入弹「选择默认视图」（列表/看板/日历/时间线）引导，与 Asana 完全一致 |
| 菜单与对象入口 | 全局「建立」集中 任務/專案/頁面/訊息/專案集/目標/AI 隊友/表格/邀請；项目「自訂」集中 建議 AI 隊友/AI Studio/自動化/欄位/表單/應用程式/任務類型/範本/狀態範本 | 已有 QuickAdd/命令面板/设置面板/项目页签；功能分散 | **可对齐**：提供统一「＋ 建立」菜单按对象类型创建（Task/Project/Proposal/文档/表单/周期/模块/目标），并把项目设置类入口集中到「自定义」抽屉 |
| AI 入口 | Dash 常驻顶部 CTA；总览 AI 摘要卡；任务/评论/AI Teammates 页面；建立菜单可直接建 AI 队友 | 已有 Expert/Chat/RAG/Agent 面板，但入口多在设置页/页签 | **已验证方向**：将 AI 摘要、任务草稿、状态更新草稿、Inbox 摘要做成上下文卡片（项目总览/任务详情/收件匣），而非只靠 Chat 页签 |

### 10.4 对齐优先级修订（基于实际体验）

1. **P0-1 项目页签重组 + 默认视图引导**：默认展示 5 个主视图（总览/列表/看板/日历/时间线）+「更多」分组；首次进入弹「选择默认视图」浮层（列表/看板/日历/时间线 + 继续）。
2. **P0-2 总览驾驶舱化**：在现有图表/概览文字基础上增加：AI 摘要卡（生成更新/风险报告）、项目角色/成员、链接目标（Initiative/Goal）、里程碑、右侧活动流；图表可保留或移动到「仪表板」。
3. **P0-3 Home / My Tasks 小工具化**：新增个人 Home（问候+我的一周+我的任务+最近项目+待评审/运行+AI Meetings 式引导卡），或把 today 视图升级为可拖拽小工具页。
4. **P0-4 可行动 Inbox**：書籤/封存 标签 + @提及 + AI 摘要 + 封存所有 + 行内回复/建跟进任务；补齐现有模型即可。
5. **P0-5 任务详情细节对齐**：固定顶部主操作按钮、内联字段/彩色 chip、日期区间与依存项组件、評論/所有活動分组、通知人数提示。
6. **P1 视图补齐**：时间线/甘特（拖拽改期、依赖、今天线、区段泳道）与日历跨天条；Dashboard 小工具化（新增小工具、图表库、筛选/下钻）。
7. **P1 空状态样例与模板库**：项目/Portfolio/Goals 样例预览（明确标注非真实数据）；项目/流程模板卡；「建立」菜单集中对象入口。
8. **P1 AI 上下文化**：项目总览 AI 摘要、Inbox 摘要、状态更新草稿、任务/评论内快捷调用 Expert；与既有 Expert/Memory/RAG/预算审计打通。

> 体验结论：Asana 试用工作区以「样例项目 + 模板卡 + 样例预览 + 默认视图引导」让用户在 3 分钟内看到完整工作流；其项目内界面克制（7 个主视图），但通过全局「建立/知識/自訂」和对象页承载广度。本应用已有扎实的 Task/Proposal/Agent/知识/治理底座与相似的右侧任务详情，下一步最适合做的是**信息架构收敛 + 个人工作台/收件匣驱动 + 视图体验（时间线/日历/仪表板）补齐 + AI 摘要上下文卡片**，而不是继续增加新的顶级页签。本次体验未在 Asana 工作区创建/修改/删除任何任务或设置（仅只读浏览与切换视图/打开任务详情）。
