# Linear.app 功能调研报告：与本应用（Working Plane Apollo B/S）的差异及可吸纳建议

> 日期：2026-12-28
> 对应任务：`38d3d43f-2142-4342-be79-b1949a7289ca`（对 Linear.app 做调查）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/38d3d43f-2142-4342-be79-b1949a7289ca`
> 调研对象：Linear（<https://linear.app>），含实际登录工作区 `math4mad`、公共官网/文档站（`linear.app/llms.txt` 索引的全部 Markdown 页面）
> 调研方式：**Safari 实际浏览**（按任务说明通过本机已打开的 Safari 标签页读取与导航，等价于 `mcp-safari` 通道；只读访问，不改动工作区业务数据）+ 官方页面与 `.md` 文档抓取核对
> 归档：本文件即 Research 报告；正文来源与只读证据见第 7 节

---

## 1. 结论摘要

1. **Linear 的定位不是"通用任务管理器"，而是面向产品/软件团队的「产品开发系统＋Agent 协作层」**。官网首页把自己的流程归纳为 **Intake → Plan → Build → Review** 四段；产品对象从下到上覆盖 **Issue → Project/Milestone → Initiative → Team/Workspace**，并横向叠加 **Documents、Views、Cycles、Releases、Customers/Requests、Updates/Pulse、Insights/Dashboards**。其核心产品哲学是"opinionated defaults + 键盘优先 + 实时同步 + 为软件团队收窄流程"。
2. **Linear 近两年的最大增量是 Agent 与自动化，而不是继续堆任务字段**：
   - **Linear Agent**：所有工作区内置的原生 Agent（`/agent` 页签、多会话 Tab、`@Linear` 评论/文档域内调用、Slack/Teams 入口、技能、MCP connectors、可选 coding session）。
   - **Agent platform**：第三方 Agent 通过 OAuth `actor=app` 安装成"队友"；**assignee（人类负责人）与 delegate（被委派的 Agent）分离**；以 **AgentSession + AgentActivity**（thought/elicitation/action/response/error）向工作区实时呈现进度，并可通过 `AgentSessionEvent` webhook 接收任务与追问。
   - **Workbench / Linear Code / Review Agent**：云端 Agent 工作台、云端编码 Agent（隔离环境/实时预览/自测/PR）、基于代码库＋Linear 工作上下文的自动 Review 与 Guided Reviews。
   - **Automations（原 Loops）**：用自然语言/模板/从零创建自动化，支持 schedule、issue/project/initiative/cycle/release/PR/webhook/Slack 事件触发、能力与访问控制、MCP connectors、运行历史与版本恢复，按 AI credits 计费。
3. **Linear 的"多人类协作"成熟度远高于本应用当前版本**：自定义保存视图（Filters/Display options/共享 URL）、Inbox（订阅/优先级/稍后提醒/已读未读）、Triage 分诊与轮值、Triage Rules/Triage Intelligence、SLAs、项目/倡议 Update 与健康度（On track/At risk/Off track）、Pulse 汇总、Cycles 节奏、角色体系（Workspace owner / Admin / Team owner / Member / Guest）与私有 Team、文档共享/权限、移动端/桌面端、键盘命令菜单与全局搜索。
4. **Phase 1 实测结论**：实际登录的 `math4mad` 工作区是 Free 计划（1 个 Team `Math4mad`/`MAT`，1 名 Admin 人类成员＋Linear Application 账号，5 条 onboarding Issue MAT-1..MAT-5，工作区/团队文档、Automations 模板卡片、Agent 页签均可用）；Business/Enterprise 的 Triage、SLAs、Initiatives 高级视图、Releases、Asks、Customer Requests、Review Agent 等大多在设置页显示为"Available on Business/Enterprise"或返回升级提示，按官方文档核对。
5. **与本应用的差别一句话概括**：
   - **Linear** = 商业 SaaS、产品/软件团队流程高度收窄的"产品开发操作系统"，强在**规划层级、视图/收件/分诊/自动化、Agent 作为有会话的活动队友、完整前端交互与商业化治理**；
   - **本应用（Working Plane Apollo B/S）** = 自托管、B/S、Apollo GraphQL 驱动的**通用 Human + Agent 协作工作平面**，强在**Task Card 内嵌多角色 Team 一次性下发、Memo/Submission/Review 证据闭环、Proposal、Research/Stage/References/Retro 知识沉淀、Expert/Memory/Context Links、Agent Token Scope 治理、服务端 Mastra 运行时可配置模型、多工作区/实例治理与成本账本**。
6. **最值得本应用吸纳的不是照搬 Linear 的整套体系，而是六类"结构能力"**（按优先级）：
   - **P0**：① 自定义保存视图/组合筛选/分组排序与可分享 URL；② 个人 **Inbox/通知中心 + 订阅/已读/稍后提醒**；③ 任务级 **Agent 委派与会话时间线**（Human 负责人保留所有权，Agent 工作过程可见、可追问、可外链 webhook）；④ **项目里程碑 + 项目健康 Update**（多 Human 项目管理最缺的结构化进展表达）。
   - **P1**：Triage 分诊/规则；Agent 协作关系与状态门禁的细化（related/duplicate、父子状态自动化）；**Automations**（定时/事件触发 Agent 工作流，与已有 AgentRun/Expert/MCP 衔接）；全局搜索/命令面板/批量操作；Insights 度量（吞吐、周期、工作量、Agent 分担）；Documents 知识库增强；Agent guidance 与 MCP connectors 策略化。
   - **P2**：Initiatives/子倡议层级、Cycles、Customer Requests/Asks 外部入口、Releases/PR Review、Triage Intelligence、云端编码沙箱/Workbench、MCP OAuth 远程托管/只读端点、SSO/SCIM/OAuth 应用平台与审计日志 API。
7. **不建议直接照搬**：Slack/Teams/Intercom/Zendesk 等大量第三方客服集成、按席位/套餐收费与功能门控、企业 SSO/SCIM/数据驻留（除非目标客户明确需要）、云端 IDE/代码沙箱（与现有自托管定位及已有 backlog "按工作区 Agent 沙箱与资源隔离"重叠）、完整 GitHub PR Review 平台（需要重资产投入且偏离"协作平面"而非"代码托管/Review 工具"）。同时，本应用已有的核心差异化（证据闭环、专家/记忆、链接图谱、Research/Stage、Token Scope/Fleet 治理）应保留，不应为了对齐 Linear 而被替换掉。

---

## 2. 调研方法与实际工作区核对

### 2.1 实际 Safari 浏览（只读）

本次调研使用本机已打开的 Safari 标签页，按任务备注直接访问 <https://linear.app>。实际工作区为 `math4mad`（URL 形如 `https://linear.app/math4mad/...`），登录身份工作区显示 `MA / math4mad`，团队 `Math4mad`（标识符 `MAT`），计划为 **Free plan**（Billing 页显示 Free plan、1 user、Upgrade to Basic $12 per user/mo；公开定价页年付价 Basic $10、Business $16）。

实际读取/浏览过的页面（只读，未创建/修改任何 Issue、Project、Document、Automation）：

| 页面 | 实际 URL | 观察要点 |
| --- | --- | --- |
| 工作区 Agent 页 | `/math4mad/agent` | 根路径会被重定向到 Agent 页；空状态显示 "New chat / No environment / Sol 6.1 / Default"；示例卡：Create a new project、Research a topic across the issue backlog、Set up new team；有 Agent 对话历史入口与 Chat 输入区 |
| Inbox | `/math4mad/inbox` | 左侧 `Inbox 1` 徽标；Inbox 标题与通知列表页 |
| Issues › Assigned | `/math4mad/issues/assigned` | 四个 Tab：Assigned / Created / Subscribed / Activity；按分组展示 issue（MAT-5 等） |
| Team Home | `/math4mad/team/MAT/overview` | 团队 Overview / Documents / Automations；展示团队文档（Meeting notes、Team onboarding、Decision log）；1 member |
| Team All issues | `/math4mad/team/MAT/all` | 默认视图 Active / Backlog / All issues；列表显示 5 条 Todo Issue MAT-1..MAT-5（含 onboarding 任务） |
| Projects | `/math4mad/projects/all` | 空状态说明：Projects 是 larger units of work with a clear outcome，可跨团队、由 issues + 可选 documents 组成；`New project`、键盘 `N` then `P` |
| Issues/Projects Views | `/math4mad/views/issues`、`/math4mad/views` | 视图类型切换：Issues / Projects；列表显示 workspace 级 "All issues" 与 Owner |
| Automations | `/math4mad/automations/my-automations` | My automations / All 两个 Tab；模板卡：Autofix bugs、Slack Q&A assistant、Weekly wrap、Feature request report、Update issue priority based on demand、Project hygiene、Security alerts、Draft customer follow-ups（各自带触发频率/动作摘要） |
| Reviews | `/math4mad/reviews` | Review 队列空状态："To review / Created / Nothing to review" |
| Documents | `/math4mad/documents/recent` | Recent / My documents / Shared with me 三个 Tab |
| Initiatives | `/math4mad/initiatives` | Active / Planned / All initiatives；空状态介绍 Initiatives 是 strategic product efforts，聚合 projects；`N` then `I` 新建 |
| Team Cycles | `/math4mad/team/MAT/cycles` | "Cycles / This team has no cycles."（Free workspace 未启用） |
| Workspace Home / Overview | `/math4mad/workspace/overview` | 工作区文档：Security policy、Company handbook、Mission and values；带 "Import with Agent" / "Create document" |
| Workspace Settings | `/math4mad/settings/overview` 等 | 设置导航完整暴露功能地图：Issues / Labels / Templates / SLAs / Projects（Labels、Templates、Statuses、Updates）/ Features / AI & agents / Linear Code / Automations / Reviews / Initiatives / Documents / Customer requests / Releases / Pulse / Asks / Emojis / Integrations / Administration（General、Teams、Members、Permissions、Security、MCP connectors、API、Applications、Billing、Usage & limits、Import & export） |
| AI & agents 设置 | `/math4mad/settings/ai` | **Linear Agent Enabled**；Code Intelligence / Triage Intelligence 显示 "Available on Business"；Linear Agent integrations（Slack / Microsoft Teams / Gong）；Installed Agents、Local agents、Installed agents guidance；AI 若干开关（Resolved thread summaries 需 Business、Suggest branch name in prompts）；Usage 显示 `$0.00 remaining` |
| Automations 设置 | `/math4mad/settings/automations` | Automations Enabled；AI credits 提示；Usage `$0.00 this week`；Capabilities：Allow automations to access code / repositories、Trusted trigger sources、Webhook triggers Enabled |
| Reviews 设置 | `/math4mad/settings/reviews` | Review guides、Smart issue linking、Linear Review Agent（Off；Review level Deep；Resolve duplicate comments 等） |
| Customer requests 设置 | `/math4mad/settings/customer-requests` | Enable customer requests、Manage customers、Issue routing default team、Customer statuses（Active / Prospect / Churned / Lost）、Customer tiers、Revenue formatting/currency、Excluded domains/emails、Generic domains 等 |
| Initiatives 设置 | `/math4mad/settings/initiatives` | Enable Initiatives、Initiative updates（更新节奏提醒）、Slack notifications |
| Documents 设置 | `/math4mad/settings/documents` | Workspace document templates、Document sharing（Who can share publicly / Workspace documents）、Public links |
| Releases / Pulse / Asks 设置 | `/math4mad/settings/releases` 等 | Releases 需 Business；Pulse（Enable Pulse、Summary notifications Daily/Weekly/Never）；Asks 需 Business/Enterprise |
| API / Applications / MCP connectors | `/math4mad/settings/api` 等 | API 页：OAuth applications、Webhooks、API keys（member 创建权限、Your API keys）；Applications：Authorized applications / MCP（Authorized by 1 member）；MCP connectors：Enable connectors、Connector directory、Connections |
| Usage & limits / Billing / Import & export | `/math4mad/settings/usage` 等 | Usage explorer、AI credits `$0.00 remaining`、Automatic reload、Spend limits；Billing Free plan 功能列表；Import（Asana/Shortcut/GitHub/Jira/Linear/CLI）；Export CSV |
| Permissions / Security / Members / Teams | `/math4mad/settings/*` | 权限细分开关；安全页：Invite links、Approved email domains、Google/Email & passkey、SAML & SCIM（Enterprise）、Claude/ChatGPT MCP 认证、File uploads 限制；成员页 Admin + Application；Teams 页 Math4mad/Visibility/Members/Issues |

> 说明：Pages `/math4mad/pulse`、`/math4mad/customers` 等在当前 Free 工作区会重定向到 `/math4mad/agent`；部分设置路径（如 `/settings/templates`、`/settings/slas`）会落到通用设置页。这与功能可用性/计划门控有关，具体能力以官方文档及设置页显示为准。

### 2.2 官方文档与公开页面

- 从 <https://linear.app/llms.txt> 获取了全站页面与文档索引；Linear 每个公开页都支持 `.md` 形式（或 `Accept: text/markdown`），因此本轮直接读取了官方 Markdown 文档（见第 7 节）。
- 重点交叉核对了：`features`、`pricing`、`method`、`docs/conceptual-model`、`docs/projects`、`docs/initiatives`、`docs/sub-initiatives`、`docs/use-cycles`、`docs/creating-issues`、`docs/issue-property`、`docs/parent-and-sub-issues`、`docs/assigning-issues`、`docs/issue-templates`、`docs/custom-views`、`docs/board-layout`、`docs/timeline`、`docs/filters`、`docs/display-options`、`docs/my-issues`、`docs/inbox`、`docs/pulse`、`docs/documents`、`docs/editor`、`docs/search`、`docs/triage`、`docs/triage-intelligence`、`docs/linear-asks`、`docs/customer-requests`、`docs/project-milestones`、`docs/project-status`、`docs/project-priority`、`docs/project-dependencies`、`docs/initiative-and-project-updates`、`docs/releases`、`docs/dashboards`、`docs/insights`、`docs/ai-credits`、`docs/linear-agent`、`docs/agents-in-linear`、`docs/automations`、`docs/workbench`、`docs/linear-cloud-coding-agent`、`docs/reviews`、`docs/review-agent`、`docs/mcp`、`docs/connect-mcp-servers`、`docs/api-and-webhooks`、`docs/teams`、`docs/sub-teams`、`docs/private-teams`、`docs/members-roles`、`docs/workspaces`、`docs/security`、`docs/audit-log`、`developers/agents`、`developers/agent-interaction`、`developers/agent-best-practices`、`developers/webhooks` 及 `agents/ai/reviews/documents/code/workbench/signals` 产品页。

### 2.3 局限

- 实测工作区为 Free、仅 1 名人类成员，无法真实操作 Business/Enterprise 的 Triage 队列、Cycles、Releases、Insights、Asks 等付费功能；这些以官方文档和设置页文案为准，标注为"文档所述"。
- Linear 产品迭代快：Workbench、Review Agent 标 Beta，Signals 为 waitlist，Autopilot 为 Coming soon；本报告反映 2026-12-28 观察到的状态。
- 本次未执行任何业务写操作（仅通过 GraphQL 认领本任务是 Working Plane 侧工作流，不涉及 Linear），Safari 标签页在调研结束后恢复原页面。

---

## 3. Linear 功能全景

### 3.1 产品定位：从 Intake 到 Review 的四段闭环

官网 `features`/`index` 页把产品价值概括为 "Where your teams plan, build, and review software" / "The product development system for teams and agents"，用四个阶段组织能力：

| 阶段 | 对应能力 | 关键对象/能力 |
| --- | --- | --- |
| **Intake** | 收集与分诊 | Triage、Linear Asks（Slack/Email/Web Forms）、Customer Requests、Slack/Support 集成、Triage Rules、Triage Intelligence、Triage responsibility |
| **Plan** | 规划与对齐 | Issues、Projects、Milestones、Initiatives/Sub-initiatives、Cycles、Timeline、Project dependencies、Updates/Pulse、Documents、Views/Filters |
| **Build** | 执行与 Agent 工作 | Linear Agent、Agent platform、Workbench、Linear Code、Automations、Code Intelligence、MCP server + connectors、GitHub 集成 |
| **Review** | 评审与发布 | Reviews（PR 队列、Diff、Guide）、Linear Review Agent、Guided Reviews、自定义 Review criteria、Releases、Insights/Dashboards |

另有三条贯穿能力：**搜索/命令菜单/键盘快捷键**、**实时同步/通知/Inbox**、**Workspace/Team 权限、MCP/API/Webhooks 与安全治理**。

### 3.2 信息架构与对象模型

Linear 的核心对象与关系（文档所述）：

```text
Workspace（公司/组织容器，独立 URL、数据区域、成员与角色）
 ├─ Team / Sub-team（主组织单元，拥有自己的 workflow、cycles、labels、triage 等；
 │   └─ 支持父 Team/子 Team；私有 Team；Team home；Team owner）
 │    └─ Issue（必须属于一个 Team；可属于 0/1 个 Project、0/1 个 Cycle、0/1 个 Milestone）
 ├─ Initiative / Sub-initiative（战略层：可聚合多个 Project；可嵌套，父倡议自动汇总子倡议项目）
 │    └─ Project（跨团队共享的目标/交付物；可包含多个 Issue、里程碑、资源、更新）
 ├─ View（Issue / Project / Initiative 的保存筛选视图；Workspace/Team/Project 级）
 ├─ Cycle（Team 内重复的时间盒，自动滚动；可容量估算）
 ├─ Release / Pipeline（连接 CI/CD，按发布管道归集 Issue）
 ├─ Document（Workspace/Team/Project/Issue 文档；可嵌套、共享、模板）
 ├─ Customer / Customer Request（客户及需求；挂到 Issue/Project）
 └─ Agent / Agent platform（Linear Agent + 安装的第三方 Agent；委派/提及/会话）
```

- **ID 与深链**：Issue 显示 `MAT-5`（Team 标识符 + 序号），Project 为 `P-TEAM-123`，Initiative 为 `I-序号`；`linear.new` 和 `linear.app/team/<id>/new` 支持 query 预填创建 Issue；过滤器状态会反映在 URL 中（可复制分享）。
- **层次约束**：Issue 必须属于一个 Team；一个 Issue 同一时间只能属于一个 Project（可拆子 Issue 关联不同 Project）；Project 可跨 Team；Sub-initiative 最多 5 层（Enterprise）；Sub-team Business 1 层 / Enterprise 5 层；Views 可按 Workspace/Team/Project/Initiative 作用域共享。

### 3.3 Issue 与日常执行

**Issue 属性与工作流**
- 必填：标题 + 状态（Team 级 workflow）。默认状态顺序：`Backlog > Todo > In Progress > Done > Canceled`；系统保留 `Duplicate` 状态（标重复时自动进入，不可改名）。**Triage** 是额外的状态类别/团队收件箱。
- 每个 Team 可配置自己的状态名称/颜色/描述/顺序，并定义类别；Workflow 随 Team 走。
- **Priority**：No priority / Low / Medium / High / Urgent；不能自定义更细优先级；`P` 快捷键；支持在同优先级内拖拽全局排序。
- **Estimate**：Team 级开启并选择量表（含 T 恤/Fibonacci 等）；支持 0 点与"未估算按 1 点"配置；用于 Cycle/Project 进度与 effort 统计；`Shift+E` 设置。
- **Labels**：Workspace/Team 标签；**Label groups** 一层嵌套，每组最多 250 标签，单/多选；标签可合并、改归属、描述（描述也供 Triage Intelligence 参考）。
- **Assignee / Delegate**：Issue 同时有**一个人类 assignee**（责任人）与**一个可选 delegate（Agent）**；委派给 Agent 时人类仍是负责人；`My Issues` 仍展示被委派工作；Activity/Inbox/过滤/Insights 都支持按 Delegate 查看或统计。
- **Relations**：blocking / blocked by / related / duplicate；正文或评论里 `@ENG-123` 自动成为 related；标重复会移动到保留状态并迁移附件与 Customer Requests；支持"Create new issue related to…"。
- **Parent / Sub-issues**：子 Issue 继承父 Issue 的 Team、Priority、Project（活跃状态下可继承 Cycle）；Labels 不继承；Assignee 在满足条件时继承；支持批量粘贴标题创建、评论/清单转 sub-issue、复制父 Issue 带子 Issue；Team 级规则可设"最后一个子 Issue 关闭时自动完成父 Issue"和"父 Issue 完成时子 Issue 自动完成"；父子 Issue 可互相转换，父 Issue 可整体转为 Project。
- **Templates**：Workspace 模板 / Team 模板（父 Team 模板可供子 Team 用）；Standard 模板预设属性 + 描述占位符；**Form templates** 支持 Text / Long text / Dropdown / Checkboxes / Date / Instructions 以及 Customer / label group / priority / title / due date 等属性字段，可设必填；支持默认模板（Team 成员与非成员可不同）；Form templates 可用于 Slack、Asks、Zendesk/Intercom 等入口。
- **Triage**：Integration 创建、Team 外成员创建、在 Triage 视图中创建的 Issue 默认进入 Triage；可配置离开 Triage 前必须明确优先级；支持 Accept (1)、Decline (2)、Mark duplicate (3)、Snooze (H)；Triage Responsibility 轮值（跳过 inactive / 无权限 / 请假成员，可接 PagerDuty、OpsGenie、Rootly、Incident.io 值班表）；Triage Rules 自动处理；Triage Intelligence 用 LLM 建议 Team/Project/Assignee/Labels 及相关/重复 Issue，可配置显示/隐藏/自动应用。
- **Recurring issues**：创建 Issue 时 `… → Make recurring…`，或转换已有 Issue，或在 Team 设置中管理；按到期日次日 00:01（团队时区）生成；修改模板不影响已创建的 recurring issue。
- **Email intake**：Team 级或模板级邮件地址创建 Issue，带附件（单封 25 MB 限制）；模板版用邮件主题/正文覆盖标题/描述，回复转发地址不会重复建单。
- **创建入口**：`C` 新建、`Alt/Option+C` 从模板、`linear.new`、选中文本"Create issue from selection"等。
- **编辑/协作**：Markdown 语法、斜杠命令、折叠区块、代码块、Mermaid、表格、分割线、日期提及、附件/媒体、@ 提及人/Issue/Project/日期/文档/PR、表情回应；Issue 前 3 分钟的属性变更不算 Activity 变更；支持归档/删除（Team 归档中保留 30 天）；`Cmd/Ctrl+K` 复制 Issue 为 Markdown。
- **其余协作动作**：评论（含线程/反应）、订阅/退订、变更历史 Activity、批量选择（`X`、`Shift+X`）与批量操作、`My Issues` 四个 Tab（Assigned / Created / Subscribed / Activity）并按 focus order 分组、命令菜单、全局/视图内搜索（`/`、`O+I`、`Cmd+F`、`O+V` 等）。

**视图与展示**
- **Custom Views**：Issue / Project / Initiative 三种对象视图；可在 workspace 或 team/project/initiative 作用域创建并共享；也可从任意过滤后的 board/list 用 `Alt/Option+V` 保存；支持复制、编辑、收藏、Contextual views 挂在 Team/Project/Initiative 页面。
- **Filters**：基础过滤 + **Advanced filter**（AND/OR 嵌套分组）+ AI 自然语言过滤；过滤条件反映到 URL（主要过滤器）；可按属性快速过滤（Team/Status/Assignee/Created by/Priority/Labels 等）。
- **Display options**：List / Board 切换（`Cmd/Ctrl+B`）；Group by 状态、Assignee、Project、Priority、Cycle、Label、Label group、Parent issue、Team、Customer、Release、SLA 状态等；Sort；显示属性；隐藏列；Swimlane；Board 上支持拖拽与键盘移动、批量选择、`Option+Shift+Up/Down` 移到列顶/底；每个分组显示 Issue 数量或估算总和并可切换；Display options 可个人保存或 `Set as default` 设为全工作区默认。
- **Timeline**：仅用于 Project（非 Issue）；支持周/月/季度/年缩放，按 Initiative 等分组，显示 Milestones、Dependencies、Lead、Members、Priority、Status、Health；可叠加 Team Cycles；拖动项目/创建依赖线；Project dependencies 目前只支持 end→start。

### 3.4 规划层：Projects、Milestones、Initiatives、Updates、Cycles、Releases

- **Projects**：有明确结果/交付物的一组 Issue，可跨多个 Team；核心属性：Lead、Members、Status（Workspace 级或 Team 级自定义）、Priority、Labels、Target date、Dependencies、Milestones、Resources（Documents + 外部链接）、Overview/Description、Progress graph、Notification options、Templates；项目 ID `P-TEAM-123`；删除后 Team Archive 保留 30 天；支持在项目 Overview 里直接创建文档与展示 Milestones；支持把 issue 批量加入/移动项目（`Shift+P`）；Project 可附加自定义 Issue view（Tab）和 Workspace 级 Project view。
- **Project Milestones**：项目生命周期内的阶段，可带描述、目标日期（可选）；Issue 可归属 Milestone（`Shift+M`）；Milestone 进度由 Issue 实时计算，并展示在 Project/Initiative/Timeline。
- **Initiatives**：Workspace 级战略目标（所有非 Guest 可见，可用 Team 级 Initiative 处理私有场景）；属性：Status（Proposed / Planned / Active / Completed / Canceled）、Priority、Labels/Label groups、Owner、Lead team、Target date、Resources、Latest update、Description、Projects；支持子倡议嵌套最多 5 层、一个倡议可属于多个父倡议、父倡议自动 roll up 子倡议项目；有 **Initiative Health**（来自最新 update 的 On track/At risk/Off track）与 Active projects 列；保存的 Initiative 视图为 Enterprise。
- **Updates**：Project/Initiative 的结构化进展更新 = **Health 指示（On track / At risk / Off track）+ 富文本描述**；可配置 Slack 通道自动发 update、提醒节奏（如每周/每两周的某天某时提醒 owner）；更新进入订阅者 Inbox；Pulse 汇总展示。
- **Pulse**：Workspace 级 Project/Initiative 更新 feed；For me / Popular / Recent 三个 Tab；自定义个人 feed（基于过滤，不可分享/订阅）；可订阅每日/每周摘要到 Inbox（约本地时间 6:00），支持朗读音频；可按 project/initiative 订阅或退订；Admins 可在 Settings > Pulse 开/关并设默认节奏。
- **Cycles**：Team 级重复时间盒（类似 sprint 但与 release 无绑定）；可在 Team Settings > Workflows > Cycles 开启；时长 1–8 周，可设 cooldown（cooldown 期间不能分配 Issue），选开始星期（按 Team 时区 00:00），最多自动创建 15 个未来 Cycle；自动 rollover 未完成 Issue（Backlog/Triage/Canceled/Completed 及 cooldown 期间完成的不带入），可配置 auto-add Started/Completed 到当前 Cycle；支持调整未来 Cycle 起止、Start cycle today；**Cycle capacity** 基于历史速度估算未来 Cycle 完成概率；支持订阅 Cycle 日历（Google / `.ics`）；关闭 Cycles 保留历史已完成数据。
- **Releases**（Business 15 条 pipeline / Enterprise 不限）：连接 CI/CD；为不同产品/环境建立 release pipeline（Continuous 或 Scheduled）；按 pipeline 规则/路径过滤自动把 Issue 归入 Release，回答"哪些 Issue 随这次发布上线/到哪个环境"；与 PR/commit 集成联动。

### 3.5 Inbox、通知、搜索与 My Issues

- **Inbox**：订阅式通知中心；自动订阅自己创建/被分配/被 @ 的 Issue；Priority 标签页聚合"需要你注意"的通知（可配置 Priority filter）；支持未读/已读（`U`/`Option+U`）、删除、Snooze（`H` 定时回到 Inbox 或 Issue 有新动态时提前返回）、Quick search（`Cmd/Ctrl+F`）、Display options、按通知类型（assignment 等）过滤、右键上下文操作；Snoozing 默认对其他成员隐藏该 Issue 的 Triage 状态等细节按文档。
- **通知渠道**：除 Inbox 外可在通知设置中配置其他渠道（具体渠道文档未全部展开，Slack/邮件等集成在文档中）。
- **Pulse** 作为另一条"进展更新 feed"与摘要通知（见 3.4）。
- **Search**：`/` 全局搜索 Issue/Project/Document（标题/描述/评论，支持精确 ID `LIN-123`、简写 `lin123`、引号精确词、相似词）；`O+I` 快速打开最近/按 ID/标题；`Cmd/Ctrl+F` 当前视图内搜索（board/list/Inbox，临时过滤）；`O+V` 搜索视图；命令菜单支持 `i `/`p `/`u `/`t `/`l `/`f `/`d ` 前缀聚焦 Issue/Project/User/Team/Label/Favorite/Document。
- **命令菜单与键盘**：`Cmd/Ctrl+K` 命令菜单覆盖几乎所有操作；大量单键/组合快捷键（`C`、`G then I/M/R`、`X`、`F`、`Shift+V`、`Cmd+B`、`O then ...` 等）。这是 Linear "快"的核心体验来源。
- **My Issues**：Assigned / Created / Subscribed / Activity 四 Tab；Assigned 按 curated priority order 分组（urgent、SLA-bound、blockers、cycle work、active、triage、backlog、completed 等）；显示被委派给 Agent 的 Issue；可按显示选项调整分组。

### 3.6 集成的入口：Triage / Linear Asks / Customer Requests / Signals

- **Triage**：见 3.3；核心是"Team 的统一收件箱 + 明确的接受/拒绝/重复/稍后动作 + 自动化"。
- **Linear Asks**（Business/Enterprise）：面向**内部请求**（bug 报告、IT、HR、Ops 等）；入口：Slack（消息/`/ask` 命令、同步线程）、Email（Linear 提供的 intake 地址或自定义转发地址、同步邮件线程、模板化回复）、Web Forms（需登录 IdP 的 Asks 站点，提交后邮件确认，同步线程）；提交即按 Team/模板创建 Issue 并进入 Triage；模板可要求必填字段。
- **Customer Requests**：把客户反馈关联到 Issue/Project；**Customer** 是组织对象，含唯一域名、名称、Logo、属性（revenue、tier、size、status 等）；客户页面聚合该客户所有 Issue/Project 请求；可按客户 name/count/status/tier/revenue/size 过滤/分组；支持自定义 customer statuses（默认 Active/Prospect/Churned/Lost）与 tiers；可设默认接收 Team（Triage/Backlog）、排除域名/邮箱、通用域名；与 Intercom/Zendesk/Front/Asks 集成时自动创建 request 并同步线程；可用 Linear Agent 批量分析反馈；**Signals**（Beta waitlist）进一步把客户信号汇总为"下一步做什么"。
- **Slack / 其他集成**：Slack 除 Asks 外还支持把消息创建为 Issue、同步评论线程、Slack 触发 Automations（top-level message / emoji reaction）、Linear Agent 在 Slack 内响应；另有 GitHub、GitLab、Jira、Figma、Sentry、Notion、Zapier、Airbyte、Google Sheets 等集成目录及对应集成页。

### 3.7 Documents 与知识沉淀

- **Workspace / Team / Project / Issue 级文档**：Workspace 文档用于公司政策/入职等全员知识；Team 文档在 Team home 的 Documents Tab；Project/Initiative 文档挂在其 Overview/Resources；Issue 可通过 `… → Create document` 从 Issue 生成文档。
- **个人文档与共享**：新个人文档默认私有（My documents）；可 Share 给成员/访客（默认编辑权限可改）；可移动到 Project/Team 使其对相关人可见（公共 Team/Project 默认全工作区可编辑，可调）；可移回私有；私有 Team 文档支持按 Workspace 成员链接分享（受 Team 设置开关控制）；Document sharing 设置可控制谁可创建 public links。
- **嵌套文档**：`Add page` / `/Page` 创建子文档，最多 5 层嵌套；`Set parent document…` 移动；`Remove from parent document` 提升到顶层。
- **编辑器**：Markdown/富文本（标题、粗斜体、删除线、下划线、行内代码、列表、checklist、引用、折叠区、代码块、Mermaid、分割线、表格、日期提及、emoji、@ 提及人/Issue/Project/日期/文档/PR、文件/媒体附件）；支持实时协作编辑与选中文本评论；文档可被 Linear Agent 引用/编辑。
- **模板**：Workspace document templates / Team document templates；通过 Linear Agent "Import with Agent" 可从接入的 MCP connector 来源导入文档并放到 Workspace/Team/Project。
- **与工作的关联**：文档与项目/Issue/Initiative 互相链接和 @ 提及，强调"documents stay attached to the work they inform"。

### 3.8 Agents、Automations 与开发平台（本报告重点）

#### 3.8.1 Linear Agent（内置原生 Agent）

- **可用性**：所有工作区默认启用（Free 也可用）；Workspace admin/owner 可在 `Settings → AI & agents → Linear Agent` 关闭；实际 Free 工作区中 `settings/ai` 显示 **Enabled**。
- **入口**：
  - 专用 **Agent 聊天页** `/agent`（`⌘/Ctrl + J`）；可同时打开多个 chat Tab，每个 Tab 显示标签、未读更新或"正在工作"状态；支持 Chat history 按时间分组/相关推荐。
  - **评论/文档/更新/描述里的 `@Linear`**：在 Issue、Document、Update 等编辑器中直接内联调用，用于总结、改写、起草、产出可发布的评论。
  - **Slack / Microsoft Teams**（以及 `settings/ai` 显示支持的 Gong 等集成）中 `@Linear`。
  - **Automations** 与 **skills**（保存常用 Agent 对话为团队可复用 skill，在 chat 或 slash 命令执行）。
- **上下文**：直接使用 Workspace 现有数据：Teams/Sub-teams、Initiatives/Projects（含 Milestones/Cycles）、Issues 及其关系、评论、Activity 历史、Documents、Customer Requests 等；并遵守当前用户已有权限（只能引用/修改该用户可见内容）；可通过 **MCP connectors** 获取外部数据（Notion、GitHub、Slack、Datadog、Sentry、Granola、Stripe 等，见 3.8.4）。
- **能力示例**（文档）：跨 Issue/Project/Documents/Code 查找信息；创建/更新 Issue/Project/Milestone/Initiative；汇总分析工作进展/线程/客户请求；起草项目文档/更新/状态；将限定范围的 Issue 交给 **coding session** 修复；设置/运行 skills；执行 Automations；通过 Slack/Teams 在对话上下文中创建/处理工作。
- **会话模型**：Chat 会保留上下文并可多轮迭代；可开新 chat 清空上下文；多 chat 并行；Linear Agent 工作过程中显示进度；chat 历史按时间分组；权限继承用户。
- **Agent 引导（Agent guidance）**：Workspace 级与 Team 级 Markdown 指导（带完整历史/可审阅），自动提供给在该工作区/团队工作的 Agent；同时存在时 Team guidance 优先；具体是否遵循取决于 Agent 集成，Linear Agent 与第三方可参考。实际 `settings/agents` 页面还显示 Installed agents guidance、Local agents 等管理入口。

#### 3.8.2 Agent platform（第三方/自建 Agent 作为队友）

- **定位**：除了内置 Linear Agent，Linear 维护开放 Agent 平台；Agent 类似团队成员，可被 @ 提及、被委派 Issue、创建/回复评论、参与项目/文档协作；Agent **不占计费席位**，且**不能登录 App、访问管理功能或管理用户**；安装由 Workspace admin 按团队授权（决定 Agent 可访问哪些 Team）。
- **交互模型**：
  - **Delegate**：Issue 分配给 Agent 时是设置 `delegate` 而不是 `assignee`——人类 assignee 保持责任与所有权；Agent 代表其执行；可随时更换或移除 Agent；需 Agent 对 Issue 所在 Team 有访问权。
  - **@mention**：在评论/描述/文档/更新等提到 Agent 触发其能力；Automations/triage rules 也可自动委派。
- **开发接入（官方文档）**：
  - 创建 OAuth Application，启用 webhooks 并勾选 **Agent session events**（另有 Inbox notifications、Permission changes 等事件类别）。
  - OAuth `actor=app` 安装模式（需 workspace admin）；新增 scopes：`app:assignable`（可被 assign 为 delegate）、`app:mentionable`（可被 @ 提及）；还有 `customer:read/write`、`initiative:read/write`；`actor=app` 模式不能同时请求 `admin` scope；Agent 不能作为 Project member/lead。
  - **AgentSession**：被提及/委派时自动创建，状态 6 种：`pending` / `active` / `error` / `awaitingInput` / `complete` / `stale`，UI 可见；生命周期由最后 emit 的 activity 自动推断，一般无需手动维护。
  - **AgentActivity**：Agent 通过 `agentActivityCreate`（或 TS SDK `createAgentActivity`）向 Session 发送 5 类语义活动：`thought`、`elicitation`（请求澄清/确认）、`action`（工具调用，可带 result）、`response`（最终答复）、`error`；用户追问/回复以 `prompt` 活动进入（Agent 不能生成 prompt）。
  - **Webhooks**：`AgentSessionEvent` 在 Agent 被 @、被委派、或用户追加提示时发送；接收方需 **5 秒内响应**；订阅后客户会开始看到 Agent Session UI（即使仅调试也要注意）。
  - **外部链接/PR**：Session 可设置 `externalUrls`（label + url，例如 dashboard 或 PR 链接；替代已弃用 `externalLink`）；设置 PR URL 会自动在 Workbench 启用 review artifacts；通过 `agentSessionUpdate` 更新计划（Agent Plan：pending/inProgress/completed/canceled 数组，技术预览）。
  - **Repository suggestions**：Agent 可调用 `issueRepositorySuggestions` 传候选仓库，由 Linear 结合 Issue/Session/guidance 用 LLM 返回排序建议（供 Agent 自己决定或向用户 elicitation）。
  - **Agent best practices**：文档另给出互动设计、信号（Signals）、推荐实践（未逐条展开；见 `developers/agent-best-practices`、`agent-signals`）。

#### 3.8.3 Workbench 与 Linear Code（云端编码 Agent）

- **Workbench**（Beta；所有计划已包含 Workbench 访问，见 pricing 表）：一个面向所有 Agent 的"cloud IDE/控制台"；Desktop / Mobile / Web 同步；会话存在云端，可在桌面开始、手机查看、Web 完成；按 Project 组织会话，避免多 Agent 多标签页混乱；等待 review/决策的 session 突出显示，其余可 Snooze；支持 mid-run 反馈 steer、另起一轮、接管终端；可打开 live preview 点击验证变更；同一界面看 diff、代码评论、截图与对话。入口 `Workbench → New chat… → Chat 或 Code`；支持 `+ → Context` 搜索并附加 Issue/Project；Brings own agents：Linear Code、Cloud agents（Codex、Cursor、Devin、自建 Agent）、Local agents（用自己订阅在本机运行）。
- **Linear Code**（所有计划，需 AI credits；支持 BYOK＋云端运行费）：内置云端编码 Agent；从 prompt 或 Issue 启动；用 workspace context + codebase 进行调查、实现、测试；配置 dev server 可 live preview 迭代后再开 PR；支持实现限定范围 feature/修 bug、加测试、处理 review 意见、rebase、修 lint；可通过 Automations 在 Triage 中调查 bug 并自动委托修复。
- **配置**：Workspace owner/admin 在 `Settings → Linear Code` 开启（可限定 Team）；GitHub 集成需授予仓库 code access；成员绑定 GitHub 账号；仓库权限决定可访问代码，push/开 PR 需写权限；可设默认模型、允许的模型、云端运行位置；文档列出的模型策略包含 Claude Code、Codex、open-weight 模型自适应路由；定价含模型 token（默认按 provider 公布价格无加价）与 sandbox runtime，BYOK 时模型费由 provider 直收、runtime 仍用 AI credits。
- **差异**：本应用有服务端 Mastra `coding` 角色 + 本地受控工具（写文件/执行白名单命令/dispatch CLI agent/审批），但没有 Linear 这样独立的云端隔离环境、预览/自测、GitHub PR 流水线与 Workbench UI。

#### 3.8.4 Reviews、Review Agent 与 Code Intelligence

- **Reviews 入口**：侧栏 Reviews；To review / Created（PR 队列）；空状态"Nothing to review"（实测 Free 工作区）；`G then R` 打开，`O then R` 打开指定 review。
- **前置**：GitHub 组织需给 Linear code access 才能看 diff/文件内容；个人需连接 GitHub 账号；也可以在 Settings → Code & reviews 打开个人开关。PR 可通过分支名/标题/描述关键词关联 Issue；支持 `Fixes LIN-NEW` 从 PR 创建新 Issue；**Smart issue linking**（合并时自动关联或自动创建 Issue；关闭时仅建议）；Guided reviews 把大 PR 拆成 structured sections 并解释目的/影响；Diff View 支持 unified/split、stacked PR、结构高亮、`.gitattributes`、PR preview links、截图等；可显示 Agent attribution 和 risk score。
- **Linear Review Agent**（Beta；按 review 计费 AI credits；仅私有仓库）：用 **codebase + Linear 工作上下文**（项目意图、过去决策、其他团队正在做的事）审查 PR；检查实现问题以及与产品期望/决策冲突；支持 **custom review criteria**（架构规则、安全、复盘经验）；finding 带解释和代码引用，与人类 reviewer 评论并列展示；可配置 `Each change` 或 `Each pull request`、全部或选定仓库、自动 review 开关；Standard $0.98/次，Deep $2.60/次（Deep 含产品历史/代码库惯例/性能/共享代码研究 + 自定义 criteria）；失败/取消不收费；follow-up 不高于所选级别；可试用 credits（30 天）；支持解决/合并重复 bot 评论；Reviews 设置页实测有 Review level、Resolve duplicate comments 等。
- **Code Intelligence**（Business/Enterprise）：允许 Linear Agent 和 Automations 分析并回答代码库问题；按 sandbox 使用计费（典型几美分/查询）。
- **与本应用关系**：本应用有 Activity `Review`（人工/Agent 评分 + 短评/详评）和 Git Tree 只读面板；没有 PR 关联、diff、CI 状态、行内 review 或自动化产品上下文审查。若要吸纳，建议先从"Submission 关联 PR URL + Review 队列 + 摘要/评分"轻量做起，而不是复刻完整代码审查平台。

#### 3.8.5 Automations（原 Loops）

- **定位**：用 Linear Agent 驱动自动化的常规工作流，可按计划或事件触发，覆盖 Issue / Project / Initiative / Cycle / Release / Pull Request，以及 Slack 公共/私有 channel 的 top-level message 或 emoji reaction；可扩展 MCP connectors。
- **创建方式**：① 在 Linear Agent chat 里先得到满意结果，再让 Agent "创建 automation"；② 新 automation 对话框里用自然语言描述，Linear 生成草稿（指令＋建议 trigger）后审阅修改；③ 从模板开始；④ Start from scratch。创建时选 trigger、配置 schedule/条件/仓库/Slack channel、写 instructions、加所需 connectors、在 **Capabilities & access** 审阅 scope/reasoning level/permissions 后创建。
- **模板实例**（实测 UI 卡片）：Autofix bugs（调查新 bug 报告，找到明确修复时启动 coding session）、Slack Q&A assistant（在选定 Slack channel 回答团队产品问题）、Weekly wrap（总结某人/团队本周成果并分享）、Feature request report（把最近 feature requests 按主题和 customer impact 汇总为周报）、Update issue priority based on demand（重复报告/客户请求达到阈值时提高优先级）、Project hygiene（每周检查 active projects 的陈旧更新/缺失信息/逾期工作并通知 lead）、Security alerts（安全问题报告时提醒 Slack channel 并设 SLA）、Draft customer follow-ups（用关联 PR 上下文生成客户友好回复草稿）。
- **能力与权限（Capabilities & access）**：Team access、Reasoning level、Web access、Access code、Externally synced issues and comments、External sources、Allow changes outside triggering entity；MCP approvals 管理；workspace 可限制可访问代码的仓库、受信任 trigger sources、webhook triggers 等（实测 `settings/automations` 可见）。
- **运行与版本**：保留 automation 的 run history 作为上下文（后续运行可参考之前运行）；可查看每次运行；可恢复历史版本；更新/删除权限受设置控制。
- **计费**：按运行消耗 AI credits（典型不含 coding session 的运行 $0.07–$0.20；启动 coding session 时另计）；实测 `settings/automations` 显示 Usage `$0.00 this week`（当前无自动化）与 AI credits 提示。
- **与本应用关系**：本应用已有 Agent runs/Expert/Team pipeline 与 task status webhook，但缺少"Automation 实体 + 多类触发器 + 自然语言编排 + 权限/能力面板 + 运行历史/版本恢复"。已有 backlog 提案"多端 PWA 与自动化调度（cron / 一次性任务）"可与此合并规划，避免重复建两套调度。

#### 3.8.6 MCP server 与 MCP connectors

- **Linear 托管 MCP server**：
  - Endpoint：`https://mcp.linear.app/mcp`（默认读写）；**只读**三种方式：OAuth consent 选 read-only、使用 `https://mcp.linear.app/mcp/readonly`（只暴露 read 工具）、`/mcp` 仅请求 `read` scope（底层 token 无法访问写 API）。
  - 协议：Streamable HTTP（远程，无需本地安装）、OAuth 2.1 + 动态客户端注册；也支持直接 Bearer token / Linear API key；支持团队范围限制（只暴露选定 Team 数据；workspace 数据仍可用）；ChatGPT 可配 managed authorization（OpenAI/Okta 作为 identity source，需管理员在 Linear Security 打开对应 MCP 认证）；Claude 有 managed authorization / auto-connect；官方给出 Claude Code、Codex、Cursor、VS Code、Windsurf、Zed 等安装配置。
  - 工具：查找/创建/更新 Issue、Project、Comments 等对象（文档称 "more functionality on the way"）；官方示例 prompts 很多。
- **MCP connectors（供 Linear Agent / Automations 调用外部服务）**：
  - 示例目录：Amplitude、Attio、Better Stack、Datadog、GitHub、Glean、Granola、HubSpot、incident.io、Intercom、Jam、Notion、PostHog、Sentry、Slack、Stripe 等（非完整列表，可在 Settings → Agent personalization → MCP connectors 浏览/＋添加）。
  - Workspace owner/admin：`Settings → Administration → MCP connectors` 总开关、Manage connectors（All connectors 或 Only connectors in directory / 自建 URL server）、Connector directory、MCP approvals。
  - 成员各自在个人设置里连接自己的账号（管理连接不影响他人），可展开查看 connector 的工具列表；之后在 Agent/comment/automation 里按名称请求使用。
- **与本应用关系**：本应用有 Apollo MCP Server（本地进程 `:8001/mcp`，从 `mcp/operations/*.graphql` 生成工具，Agent API token 注入）和内置 Mastra MCP `/agent-mcp`（`ask_*_agent` / `run_team_pipeline`），有 7 个 Scope、工作区隔离、远程 Agent 可直接 GraphQL（`WORKING_PLANE_PUBLIC_URL`）；但 **没有托管远程 MCP 端点/OAuth 2.1 动态注册/readonly 专用端点/团队范围 token/供内置 Agent 使用的外部 MCP connectors 管理**。这些是本应用 P1/P2 可吸纳项（尤其：为内置 Mastra Agent 开放管理员可控的 MCP connector allowlist，可显著增强 Research/Plan/Coding 角色外部上下文能力）。

#### 3.8.7 GraphQL API、Webhooks 与开发者平台

- **GraphQL API**：Linear 公开 API 与其内部 App 使用同一套 GraphQL；查询 + 全实体 mutation；合法 mutation 实时同步到所有客户端；官方 SDL 在 GitHub `linear/linear` 的 `packages/sdk/src/schema.graphql`；有分页、过滤、限流（标准 / Business 2× / Enterprise 5×）、弃用策略文档。
- **API keys**：Workspace 可控制成员能否创建个人 API key；个人 key 可限定权限（Read / Write / Admin / Create and update issues / Create comments）并可限定到指定 Team；可查看/撤销。
- **OAuth applications**：可配置 OAuth apps（Authorization Code + PKCE? 文档有 OAuth 2.0、actor authorization、app manifests、file storage authentication 等章节），支持 `actor=app` 安装成 Agent/应用身份。
- **Webhooks**：实体 created/updated/deleted 事件；可配多类事件（含 Agent session events、Inbox notifications、Permission changes 等）；开发者文档有 Webhooks 页面与 TS SDK 支持；SDK 有 TypeScript SDK 2.x。
- **Audit log API / SIEM**（Enterprise）：`auditEntries` GraphQL 查询（支持 type/actor/email/IP/date range 等过滤、分页、auditEntryTypes）、Audit Log Webhook / SIEM 流式导出、90 天保留；仅 Workspace owner 可访问设置页。
- **Data export/import**：CSV 导出（发邮件下载）、CLI importer、Asana/Jira/GitHub/Shortcut/Linear 导入器。

### 3.9 多用户、权限、安全与治理

- **Workspace 角色**（`docs/members-roles`）：
  - **Workspace owner**（仅 Enterprise）：全部管理权，含 billing、security、audit log、workspace exports、OAuth app approvals、team access management；可配置哪些角色能执行特定 workspace 管理动作。
  - **Admin**：日常管理（Free 计划所有成员自动成为 Admin；Basic/Business 升级者为 Admin；Enterprise Admin 权限受限）。
  - **Team owner**（Business/Enterprise）：对单个 Team 的治理权（删除 Team、设为私有、改父 Team 仅 Team owner 可做；可配置团队内 access/join 限制/settings/labels/templates/pinned views/agent skills/automations/member management/issue sharing）；Workspace admin/owner 自动是所有可访问 Team 的 Team owner，父 Team owner 继承子 Team；Guest 不能当 Team owner。
  - **Member**：可使用所有标准 workspace 功能，不能访问 workspace 管理页。
  - **Guest**（Business/Enterprise）：仅访问被明确加入的 Team 的 issues/projects/documents，可按团队成员相同方式操作；不能看 workspace 级 Views/Customer Requests/Initiatives，除个人 Account 外无权访问设置，不能用 Code Intelligence；跨 Team Project 只看到所属 Team 的 Issue。
- **Workspace 访问与安全**（设置页＋文档）：
  - Invite links、按邮箱域名允许注册（approved email domains）、Google 登录、Email & passkey 登录、SAML & SCIM（Enterprise）、Claude/ChatGPT MCP 认证、文件上传类型限制；
  - 成员挂起（suspended）：立即失去所有访问、断开实时连接；保留在成员列表历史；所有请求（Web/Desktop/Mobile/API/SCIM）均被拒绝；审计记录；
  - 权限细粒度开关（invite、team creation、initiatives、labels、templates、pinned views、workspace documents/home 等，按计划开放）；
  - 数据区域：新建 workspace 时选 US 或 EU，之后不可改；区域外仍存认证相关的账户/密钥元数据（US）；
  - 合规：文档称 GDPR、SOC 2 Type II、ISO 27001、FedRAMP、HIPAA（BAA Enterprise）；Trust Center；
  - Audit log（Enterprise）：90 天事件记录（账户访问、订阅、设置变更、IP/国家等），支持过滤和 API/SIEM webhook；Suspension 等动作入审计。
  - Applications：管理第三方应用授权（Authorized applications / MCP，显示 Authorized by N member）；API keys/Applications 管理。

### 3.10 套餐与商业化边界（定价页 + 实测）

| 维度 | Free | Basic（年付 $10/用户/月） | Business（年付 $16/用户/月） | Enterprise（定制/年付） |
| --- | --- | --- | --- | --- |
| 成员 | Unlimited | Unlimited | Unlimited | Unlimited |
| Teams | 2 | 5 | Unlimited | Unlimited |
| Issues | 250 | Unlimited | Unlimited | Unlimited |
| 文件上传 | 10MB | Unlimited | Unlimited | Unlimited |
| Issue SLAs | ❌ | ❌ | ✅ | ✅ |
| Triage responsibility / rules | ❌ | ❌ | ✅ | ✅ |
| Triage Intelligence | ❌ | ❌ | ✅ | ✅ |
| Insights | ❌ | ❌ | ✅ | ✅ |
| Dashboards | ❌ | ❌ | ❌ | ✅ |
| Releases | ❌ | ❌ | 15 pipelines | Unlimited |
| Sub-initiatives | ❌ | ❌ | ❌ | ✅ |
| Sub-teams | ❌ | ❌ | 1 level | 5 levels |
| Private teams / Guest accounts | ❌ | ❌ | ✅ | ✅ |
| Linear Asks / Slack intake / Email intake | ❌ | ❌ | ✅ | ✅ |
| Web forms / multiple Slack workspaces / private channels | ❌ | ❌ | ❌ | ✅ |
| Linear Agent / Agent platform / MCP access / Automations / Workbench Beta | ✅ | ✅ | ✅ | ✅ |
| Review queue / Guided reviews | Review queue ✅ / Guided ❌ | Both ✅ | Both ✅ | Both ✅ |
| Linear cloud coding agent / BYOK | usage-based | usage-based | usage-based | usage-based |
| Code Intelligence | ❌ | ❌ | usage-based | usage-based |
| SSO | Google | Google | Google | Google + SAML |
| SCIM / Audit log / HIPAA / Uptime SLA | ❌ | ❌ | ❌ | ✅ |
| API rate limits | Standard | Standard | 2× | 5× |

> 实测补充：Billing 页显示当前为 Free plan、1 user、Basic 月付升级价显示 `$12 per user/mo`（定价页为年付 $10）；Free 计划功能包括 unlimited members、2 teams、250 issues、Agent platform、Linear Agent、Automations、Issues/projects/cycles/initiatives、Documents、Customer requests、API/webhooks、Import/export、Triage、Pulse、Issue sync、Workbench Beta、Review queue、MCP access、Progress reports、Google SSO 等；Enterprise 以上附加计费以官网为准。AI credits 为可选预付费余额，用于 Cloud coding agent、Automations、Review agent、Code Intelligence；其他 Linear AI 功能包含在套餐内；可在 Settings → Usage & limits 查看/充值/设自动充值与 spend limits。

### 3.11 体验与交互特征（值得借鉴的"软能力"）

- **键盘优先**：几乎一切操作有快捷键，命令菜单（⌘K）统一入口；创建、分配、状态、优先级、标签、项目、关系、订阅、稍后、视图切换都能键盘完成。
- **可分享状态**：过滤条件进 URL、视图/项目/文档/链接可复制；URL 即协作接口。
- **为速度优化的 UI**：列表/看板密集信息但层级清晰；Display options 可按个人/全局保存；多选批量操作；拖拽+键盘都用同一视图排序。
- **渐进式复杂度**：基础使用只需 Issue + Board/List；项目、Cycle、Initiative、Triage、Automations、Agents 按需启用，设置页有完整功能地图与升级提示。
- **实时一致**：GraphQL mutation 对所有客户端实时可见（文档所述），Inbox/Snooze/Reviews 等均依赖实时状态。
- **结构化的"进展语言"**：Project/Initiative Update 用固定健康度（On track / At risk / Off track）+ 富文本，Pulse 聚合；减少"进展怎么样"的沟通成本。
- **Agent 结果可见**：不是"后台黑盒运行"，而是把 Agent 当作有 Session 状态、Activity 流、Plan 清单、外部链接和可 ask 的队友，直接在 Issue 上下文与 Workbench 中呈现。

---

## 4. 与本应用（Working Plane Apollo B/S）的差别

### 4.1 定位差异一句话

- **Linear**：面向产品/软件团队的 SaaS 产品开发系统，把流程收窄到 Intake → Plan → Build → Review，并把 AI Agent 产品化为队友、自动化和代码流水线的一部分；强在前端体验、结构化规划、团队/权限体系与商业生态。
- **Working Plane（Apollo B/S 重构版）**：自托管、多工作区、Apollo Server + Apollo Client + GraphQL Subscriptions 的**通用 Human + Agent 协作工作平面**；把"任务卡 + 多角色 Team 配置"作为一次性交接单元，以 Memo / Submission / Review 证据闭环和 Research / Stage / References / Retro 知识沉淀支撑人与 Agent 协作；强在可定制、数据自主、Agent Token/Fleet 治理、服务端 Agent 运行时、专家/记忆/链接图谱和成本账本。

### 4.2 总览对比表

| 维度 | Linear | 本应用 Working Plane（Apollo B/S） | 对本应用的判断 |
| --- | --- | --- | --- |
| 形态与部署 | 商业 SaaS 多租户；云托管（US/EU 数据区），Web + macOS/Windows/iOS/Android 桌面移动端 | 自托管单端口 Node 服务（Apollo Server + 静态前端 + WS），Docker；可选 TinyJS 桌面壳；支持 Redis PubSub 多实例 | 本应用差异优势：数据自主/可私有化；缺移动/PWA（已有 backlog） |
| 核心工作单元 | Issue：必须属于 Team；可关联 Project/Milestone/Cycle/Release/Customer；一个 assignee + 可选 Agent delegate | Task Card：标题/notes/状态/优先级/到期/标签/项目/提案/父卡/blockedBy/visibility/team[] 多角色；负责人＋认领（30 分钟超时）＋乐观锁 | 本应用 Task Card 内嵌 Team 配置是独特设计；需补关系/里程碑/分诊等结构 |
| 组织层级 | Workspace → Team/Sub-team → Issue；Initiative/Sub-initiative → Project → Milestone → Issue；Cycle/Release | Workspace → Area → Project → Task（+ Proposal 聚合、`parentId` 关联卡片堆/子卡） | Linear 规划层级更完整；本应用可优先补 Milestone/Project Update，不必立刻重建多级树 |
| 状态/工作流 | Team 级可自定义状态（默认 Backlog/Todo/In Progress/Done/Canceled + Duplicate；Triage 类别），支持 SLA、Triage Rules、父子自动关闭、重复合并 | 固定 4 状态 `open → in_progress → review → completed`；Agent 严格合法迁移且不能 completed，进入 review 必须有本轮 Memo/Submission 证据；Human 可 override 并审计 | 本应用状态机护栏更严格，适合 Human-Agent 验收；可吸纳"状态类别映射 + 自定义状态"但需保留硬门禁 |
| 任务类型/字段 | Priority 5 级（含 Urgent/No priority）、Estimate、Labels/Label groups、Milestone、Cycle、Customer、Release、SLA、relations、templates/form templates、recurring、email intake、linear.new 预填 | Priority 3 级、tags 字符串、dueDate、bucket（inbox/today/anytime/someday/pending）、parentId、blockedBy、visibility/private、engagement 统计、6 个内置 TaskTemplate（Forms 页签） | 本应用可补 relations/duplicate、可配置模板、表单/外部创建；不要一味堆字段导致 Task Card 过重 |
| 视图/筛选 | Custom Views（Issue/Project/Initiative、workspace/team 共享）、AND/OR 高级过滤、AI 过滤、Group/Sort/Display options、board swimlane、URL 分享、个人/全局默认 | 固定侧栏视图（收件箱/今天/计划/随时/某天/Pending/日志）+ 项目 Board/List/Pending/Archive；无保存的自定义视图/组合筛选 | **P0 最值得吸收**：自定义视图/筛选/分组/可分享 URL |
| Inbox/通知 | Inbox 通知中心（订阅、Priority、Snooze、已读未读、quick search）、Pulse 摘要、通知设置 | 无用户级 Inbox/通知中心；有实时订阅（taskStatusChanged/activityChanged/agentRunEvent/taskEngagementChanged） | **P0 最值得吸收**：Inbox/通知＋订阅＋稍后提醒；可复用 PubSub |
| 规划与进展汇报 | Projects（Lead/Members/Status/Priority/Labels/Target/Dependencies/Resources/Overview）、Milestones、Initiative/Sub、Updates（Health+富文本）、Pulse、Timeline、Cycles、Capacity、Releases | Area/Project（projects.json：id/name/areaId/description/overview）、Proposal（goal/status/parentId/progress 派生）、Calendar 页签、Forms 页签、TimeLine 页签"暂留"；无 Milestone/Update/Health/Cycle/Initiative/Release | **P0** Milestones + Project Updates/健康度；**P2** Initiatives/Cycles/Releases |
| 收件与客户反馈 | Triage 分诊/轮值/规则/Triage Intelligence、Linear Asks（Slack/Email/Web）、Customer Requests/Customers、Slack/Zendesk/Intercom/Front 等集成、Signals（Beta） | 无 Triage/外部 intake/Customer 实体；有 private task、Form 模板、附件上传、本地文件 | **P1** 轻量 Triage（项目级收件＋接受/拒绝/重复/稍后）；**P2** 外部 intake/Customer |
| Agent 定位与交互 | Linear Agent（聊天/评论 @/Slack，多会话 Tab、history、skills、MCP connectors、coding session）；第三方 Agent 可 @/委派为 `delegate`；AgentSession 6 状态 + AgentActivity 5 类；agent guidance（workspace/team Markdown 版本历史） | Task.team[] 多角色（role/assignee/kind/modelId）；Agent 认领 ClaimTask（自动 in_progress 并写 receipt Submission）；服务端 Mastra 角色 plan/coding/test/reviewer/research + Team 流水线；AgentRun 生命周期（queued/running/waiting_approval/waiting_input/completed/failed/cancelled）、事件流 seq/重放、失败分类、审批、重试、Runs 面板、项目 Chat；无独立 delegate 字段/评论 @ 触发/Session Activity 语义流 | 本应用有更深的"任务卡内多角色＋证据＋审批＋运行生命周期"；**P0/P1** 可补 delegate 语义、@ 触发与 AgentSession 活动流，使外部/内置 Agent 工作像 Linear 一样可见 |
| 专家/助手与记忆 | Linear Agent 有 Agent guidance（workspace/team）；第三方 Agent 自行保存上下文；无本应用式持久化 Expert 配置/私有 Notes；Automation 保留 run history 作为上下文 | 工作区级 Expert/Assistant（`experts.json`：Job/baseRole/model/effort/tools 白名单/approvalPolicy/skills/defaultProject/permissions/canCallExpertIds/启用/模板/版本）、6 个静态模板；长期记忆 `agent-memory.json`（rule/background/lesson/done，来源 URI，常驻注入+关键词检索+预算）；权限矩阵与审计 | 本应用差异化优势；可吸纳 Linear 的"workspace/team guidance 版本管理与团队级覆盖优先级"思路，但保留 Expert/Memory 现有安全边界 |
| 知识/文档 | Documents：Workspace/Team/Project/Issue 文档、私有→共享、嵌套 5 层、模板、Markdown 富文本、实时协作、选中评论、public link 权限、Agent+MCP 导入 | Research/Stage 文件系统 Markdown 报告、项目 Overview（README 式）、Attachments（上传/浏览/插入/导出）、References（外部参考资料）、Retro（复盘）、Memo/Review 正文、Context Links 出链/反链与稳定 `workingplane://` URI 图谱 | 本应用链接图谱/Research/Retro 是特色；缺通用协作文档/嵌套/评论/共享权限/模板；可考虑"文档化"但不必替换 Research/Stage |
| Automations | 完整 Automation 平台：自然语言/模板创建、schedule/issue/project/initiative/cycle/release/PR/webhook/Slack 触发、instructions、Capabilities & access、MCP connectors/approvals、run history、版本恢复、AI credits 计费；内置 8 个模板卡 | 有 Agent 手动运行（runAgent/runPlanAgent/runTeamPipeline）、项目 Chat、Runs 面板、cancel/retry；task status webhook 出站（`WORKING_PLANE_TASK_HOOK_URLS`）；无 Automation 实体/定时调度/事件规则/版本恢复/权限能力面板 | **P1** Automation 是自然延伸（与 backlog "多端 PWA 与自动化调度"合并）；先做少量安全事件触发器＋调度＋run history |
| 代码与 Review | Workbench、Linear Code（云沙箱/预览/自测/PR）、GitHub code access、Reviews 队列/Diff/Guide、Review Agent（标准/深度，custom criteria，产品上下文）、Code Intelligence、GitHub/GitLab/Origin 集成 | 服务端 Mastra coding 角色工具（list/read/search/write_file/run_command/dispatch_cli_agent，审批）、Git Tree 只读面板、Submission（hash/machine/note）、Review Activity（评分/短评/详评）、Context Links；无云沙箱、PR/diff、CI、自动 Review Agent | 不照搬云 IDE；可低成本吸纳"Submission 关联 PR 链接 + Review 队列 + 摘要/评分"，代码沙箱已有 backlog 需评估 |
| 对外 API / MCP / 集成 | GraphQL 公共 API（与应用同源、实时）、OAuth apps、Webhooks 事件、scoped/team-limited API keys、TS SDK 2.x、托管 MCP server（读写 + /readonly + OAuth 2.1 + 团队范围）、MCP connectors、大量集成目录 | Apollo GraphQL API + SDL 快照；Agent API Token 7 Scope；Apollo MCP Server（本地独立进程 `:8001/mcp`，operations 生成工具）；内置 Mastra MCP `/agent-mcp`（`ask_*_agent`/`run_team_pipeline`）；`WORKING_PLANE_PUBLIC_URL` 远程 GraphQL/agent-mcp 指引；task status webhook；无 OAuth apps/webhook 管理/托管远程 MCP/readonly 端点/connectors 管理 | **P1/P2**：远程 MCP（含只读/作用域）+ 服务端 Agent 的 MCP connectors；OAuth apps/webhooks 平台后置 |
| 权限与治理 | Workspace owner（Ent）/Admin/Team owner（B+）/Member/Guest；私有 Team；SSO/SAML/SCIM；审计日志（Ent，90 天，API/SIEM）；数据区；Applications 管理；graceful suspend | 实例级角色 instance_owner/instance_admin/member + 工作区角色 owner/admin/member；private task/visibleUserIds；Agent Token Scope/工作区绑定；审计日志 `~/.agentworking-plane/audit-log.jsonl`；实例管理台/Fleet/吊销/禁用/注册策略/工作区 Agent 策略 allowedModels；无 SSO/SCIM/OAuth apps/数据区 | 本应用自托管治理更偏"实例+Fleet 控制面"，Linear 更偏"企业 SaaS 合规"；不建议早期做 SSO/SCIM；补审计查询/导出与 workspace 级权限细分即可 |
| 成本与观测 | 套餐按席位 + AI credits（cloud coding/automation/review/code intelligence）+ BYOK；Usage & limits、spend limits、自动充值；Insights/Dashboards | 无计费；usage ledger（token/元数据，不含正文/密钥）、定价表估算费用、usageSummary/Breakdown/Series/Calls/exportUsageCsv、用量与成本设置页；agent-stats 按 role/model 成功失败/时长/token | 本应用账本/成本透明是差异化优势；可补"按项目/任务/Agent/Expert 切片 + 预算配额/告警"（见 5.1）；不需订阅计费 |
| 交互/体验 | 键盘优先、命令菜单、全局搜索、多选批量、拖拽+键盘、URL 可分享、移动端 | React 19 + TanStack Router + Redux UI + Apollo Client；已有 Board/List/Forms/Calendar/Proposals/Chat 等丰富页签；无命令面板/全局搜索/自定义视图；桌面 TinyJS 壳 | 可吸纳命令菜单/全局搜索/批量操作/URL 过滤；避免照搬密集快捷键导致学习成本 |
| 数据存储与实时 | 云端数据库（未公开细节）；GraphQL mutation 实时广播；所有客户端实时 | 每工作区 JSON 索引 + Markdown 文件（tasks、proposals、task-activity、attachments、experts、agent-memory、context-links 等）；`enqueue` 串行+原子写；进程内/Redis PubSub；4 个 GraphQL 订阅；多实例写同一 JSON 无分布式锁（已知边界） | 新功能需控制写放大；Inbox/Views 等高频数据应单独文件或事件派生；多实例仍是边界 |

### 4.3 相同点（已有共同语言，不需要重造）

- 都以 **Issue/Task 为核心工作单元**：标题、描述/notes、状态、优先级、负责人/assignee、项目归属、标签/标签、到期日、依赖（blockedBy vs relations/blocked by）、评论/Activity 历史、归档/完成。
- 都有 **多工作区/组织**、**成员角色**、**私有访问控制**、**实时同步**、**GraphQL API**、**Webhook/事件**、**MCP 接口**。
- 都在做 **Human + Agent 协作**：都在探索 Agent 作为可被委派/协作的"队友"，都提供 Agent 运行时/消息流/审批/用量或 credits、工具调用与上下文注入。
- 都有 **知识沉淀与上下文**：Linear Documents + @提及 + PR 关联；本应用 Research/Stage/Memo/Review + Context Links/反链 + 稳定 URI——目标一致，只是形态与粒度不同。
- 都开始重视 **可观测与权限边界**：Linear 有 Audit log、Review 过程、Agent activity；本应用有 AgentRun trace/事件流、usage ledger、audit、Token Scope、instance fleet。

### 4.4 本应用已有的差异化优势（对标时不要丢掉）

1. **自托管 B/S + Apollo GraphQL 全栈可控**：单端口部署、Docker、Redis PubSub 多实例、TinyJS 桌面壳；数据文件透明可审计，不绑定 SaaS 套餐或按席位收费。
2. **Task Card + Team 多角色配置一次请求下发**：`team[]` 直接在主卡上声明角色/执行者/kind/modelId（最多 12 个角色），贴合 AGENTS.md 中"通过一次请求发送 taskcard 和多角色任务 team 配置"的核心诉求；Linear 没有等价的任务内嵌多角色 Team 配置（它只有 assignee + 单一 delegate + 安装的第三方 Agent）。
3. **证据与门禁闭环**：Memo / Submission / Review（评分/详评）强制进入 review 前有本轮证据；Agent 不能 completed，Human 验收；状态机迁移硬校验（`INVALID_STATUS_TRANSITION` / `FORBIDDEN_STATUS_TRANSITION` / `EVIDENCE_REQUIRED`）与 Human override 审计——比 Linear 更严格，适合 Agent 交付验收。
4. **服务端 Mastra Agent Runtime + 多模型按角色配置**：plan/coding/test/reviewer/research 角色模板、Team 流水线、受控工作区工具（veto/审批/CLI dispatch）、模型配置只存服务端、`config.yml` 多 provider/模型别名/角色覆盖。
5. **持久化专家（Expert/Assistant）+ 长期记忆**：可持久化 Job、基础角色、模型、工具白名单（只能收窄）、审批策略、skills、权限、互相调用图、模板；工作区/专家记忆（rule/background/lesson/done）有来源 URI、常驻注入、检索与预算、权限/审计。这是 Linear 目前没有直接对应物的差异化治理深度。
6. **上下文链接与反链图谱**：全实体稳定 `workingplane://` URI + Web 深链、`context-links.json` 自动提取（source/derived/relates/blocks/mentions/attached_to）、出链/反链 GraphQL/MCP、private 可见性过滤、ContextMap 与 Agent 一跳相关注入；Linear 的 @ 提及/关联关系更偏交互式，本应用的图谱可编程性和 Agent 注入更强。
7. **Research / Stage / References / Retro 知识沉淀**：面向研究与复盘的 Markdown 文件（`.agentworkingplane/Research`、`Stage`），与任务/项目关联；Linear Documents 面向通用协作文档，但没有本应用这种"研究/阶段/参考资料/复盘"专门化页签与文件式沉淀。
8. **Agent 治理与成本可观测**：7 Scope Agent API Token、AgentRun 生命周期/事件流重放/失败分类/重试/审批；usage ledger + 定价估算 + CSV 导出；实例治理/Fleet 吊销/工作区 Agent 策略（allowedModels）；比 Linear 的"企业审计/Spend limits"更贴近自托管运维。
9. **提案/关联卡片堆**：Proposal 聚合任务进度（实时派生）+ `parentId` 钱包式卡片堆支持项目内多卡关联；比 Linear 的 Issue 子卡更轻量，适合"提案/主题簇"。

### 4.5 差距清单（按主题排序）

| # | 主题 | Linear 能力 | 本应用现状 | 差距等级 | 建议方向 |
| --- | --- | --- | --- | --- | --- |
| 1 | 自定义视图 | Custom Views + 高级 AND/OR 过滤 + AI 过滤 + Display options + 分享 URL | 固定侧栏视图 + 项目 Board/List | P0 | SavedView / filters / group-by / 深链 |
| 2 | 通知/收件箱 | Inbox、Priority、订阅、Snooze、已读、Pulse 摘要 | 无用户通知中心，仅实时订阅 | P0 | Inbox 事件+订阅+已读/稍后；复用 PubSub |
| 3 | Agent 委派可见性 | assignee/delegate 分离、AgentSession 状态、AgentActivity 5 类、@触发、Agent guidance | Team 角色+Claim、AgentRun/Trace/Runs 面板、Chat、Expert/Memory | P0/P1 | 增加 delegate 语义、任务级 Session 时间线、评论/笔记 @触发、活动 webhook |
| 4 | 项目进展管理 | Milestones、Project Updates（Health+正文）、Pulse、Dependencies、有明确 Lead/Members/Status | Project 只有 id/name/area/description/overview；Proposal 有 goal/status/progress | P0 | Milestone + ProjectUpdate/health + 依赖（复用 blockedBy 思想） |
| 5 | 分诊/外部入口 | Triage 动作/轮值/规则/Triage Intelligence、Asks、Customer Requests、Slack/Email | 无（仅任务 bucket/private/forms） | P1/P2 | 先做轻量 Triage 工作流（accept/decline/duplicate/snooze），外部入口后置 |
| 6 | 工作流定制 | Team 级状态/类别、SLA、Duplicate 系统状态、父子自动完成规则 | 固定 4 状态；Agent 严格迁移；仅 blockedBy | P1 | 引入 canonical 状态类别映射＋自定义显示状态；先做 relations/duplicate 与父子自动规则 |
| 7 | 自动化 | Automations 全平台（触发/指令/权限/connectors/run history/版本） | Agent 手动运行 + task status webhook 出站 | P1 | Automation 最小集（定时+task 事件触发+指令+run history+权限） |
| 8 | 搜索/命令 | 全局搜索（/）、命令菜单、批量操作、键盘快捷键、多选 | 无命令面板/全局搜索；有视图过滤+表单 | P1 | 命令面板 + 全局搜索（按可见性过滤）+ 批量操作 |
| 9 | 知识文档 | Documents（workspace/team/project/issue、嵌套、模板、实时协作、评论、public link） | Research/Stage/References/Retro/附件/Overview/Memo（文件级） | P1/P2 | 统一或新增 Document 实体，支持 nesting/模板/评论/分享；保留 Research/Stage |
| 10 | 洞察/度量 | Insights（Issue 数、Effort、Cycle/Lead/Triage Time、Issue Age）+ Dashboards | usage ledger/cost + agent-stats；无任务吞吐/周期指标 | P1/P2 | 先做只读 Insights 查询（项目/成员/Agent），复用 usage 页 |
| 11 | Agent/自动化的外部工具 | MCP connectors 管理（workspace admin allowlist、按用户连接、工具查看、MCP approvals） | 服务端 Mastra 角色工具固定；无外部 MCP connector 管理 | P1 | 为服务端 Agent 增加管理员可控 MCP connector allowlist/审批，先接 1-2 个只读源 |
| 12 | 托管 MCP / OAuth | 远程托管 `/mcp`、`/readonly`、OAuth 2.1/动态注册、团队范围、OAuth apps/API 管理 | Apollo MCP 本地进程 + Agent Token/Scope；远程走 GraphQL | P2 | 远程 MCP 入口（复用 token/scopes）与只读令牌；OAuth apps 后置 |
| 13 | 规划层级时间盒 | Initiatives/Sub-initiatives、Cycles/Capacity、Timeline、Releases | Area/Project/Proposal/parentId 卡片堆；TimeLine 页签占位 | P2 | 先 Initiatives 或 Project 级 Cycle 实验；Releases 后置 |
| 14 | 代码/Review | Workbench、Linear Code、Reviews/Diff/Guide、Review Agent、Code Intelligence | Mastra coding 工具+审批、Git Tree、Submission/Review 文本 | P2（不照搬） | Submission 关联 PR URL + Review 队列摘要；云沙箱已有 backlog 另议 |
| 15 | 企业治理 | SSO/SAML/SCIM、审计 API/SIEM、数据区、Applications、细分权限 | 实例/工作区角色、审计文件、Fleet、Agent 策略、private task | P2（按需） | 补审计查询/导出与 workspace 权限细分；SSO/SCIM 等有企业客户再做 |

---

## 5. 可以吸纳的地方：优先级与落地建议（仅建议，待 Human 同意后再实施）

> 遵循根目录 `AGENTS.md`：每一步实现完需等待 Human 同意再进行下一步；如可行性不大将即时提出终止请求。以下均为评估与候选方案，**本次不修改产品代码**。注意与现有 backlog/已提交提案去重：`并行执行体验：会话队列、Steer、分支重跑与 Git worktree 隔离`、`多端 PWA 与自动化调度（cron / 一次性任务）`、`按工作区 Agent 沙箱与资源隔离` 已在 Proposals 中，不在本报告重复立项，只在衔接处标注。

### 5.1 P0（建议优先：复用现有 Apollo/GraphQL/Subscription/文件存储即可做，收益直接）

#### P0-1 自定义保存视图 + 组合筛选 + 分组/排序 + 可分享 URL

- **参考 Linear**：Custom Views（Workspace/Team/Project 作用域、共享/私有、收藏、复制）；Filters（含 AND/OR 高级过滤，先做基础字段+嵌套可选）；Display options（List/Board、Group by 状态/优先级/标签/项目/负责人/父卡、排序、显示字段）；过滤状态进 URL；个人偏好 vs 工作区默认。
- **本应用落点**：
  - 领域纯函数：在 `src/domain/` 新增视图筛选/分组定义（基于 `Task` 字段：status/bucket/priority/projectId/proposalId/parentId/tags/assigneeId/blockedBy/dueDate/visibility/createdAt 等），避免把过滤逻辑散落组件。
  - 服务端：新增 `SavedView` 实体（id、workspaceId、治理作用域 `workspace|project`、projectId?、ownerId、name、type:`tasks`、filters JSON、groupBy、sort、layout、visibleFields、pinned、isShared/default 标志、version、createdAt/updatedAt），存 `<dataDir>/views.json` 或并入独立文件；GraphQL query/mutation（`savedViews / createSavedView / updateSavedView / deleteSavedView`）+ 乐观锁 `expectedVersion`；共享视图按工作区角色/项目成员过滤可见性，private task 过滤仍走 `canViewTask`。
  - 前端：`src/components/project/ProjectPanels.tsx`/`ProjectBoardParts.tsx`/`ProjectListPanel.tsx` 接入筛选栏与 Display options；项目路由 query 参数保存当前过滤（可分享）；侧栏 Views 或项目内 tab 展示已保存视图；先提供 3–5 个内置视图（如"我的待办""待评审""本周到期""Agent 运行中/待审批""被阻塞"）。
  - MCP：新增 operations 文件（`ListSavedViews` 等）供外部 Agent 读取共享视图（只读，按 token scope 控制）。
- **验收要点**：视图 CRUD、权限（private task 不可见不泄漏计数/标题）、URL 可复现过滤、排序/分组、乐观锁冲突、单测（domain 纯函数 + server view 权限）。
- **风险/边界**：文件全量重写；视图数量有限；URL 仅存主要过滤条件（参考 Linear），大段 JSON 可 base64/短 id 存储。

#### P0-2 Inbox / 通知中心 + 订阅 + 已读/稍后提醒

- **参考 Linear**：Inbox（自动订阅创建/被分配/被 @ 的 Issue；Priority 过滤；Snooze；批量/右键操作；quick search）；Pulse 摘要；通知设置。
- **本应用落点**：
  - 领域：`Notification` 事件模型（id、workspaceId、userId、kind：`task_assigned|task_mentioned|task_status|task_review_requested|task_completed|activity_created|agent_run_needs_input|agent_run_failed|agent_run_completed|expert_change...`、taskId/activityId/runId、actor、title、summary、createdAt、readAt、snoozedUntil、priority、dedupeKey）。
  - 触发：在任务 assignee/claimer 变更、Review/Memo/Submission 创建、任务进入 review/completed、AgentRun 进入 waiting_approval/waiting_input/failed/completed、@ 提及（若加提及语法）时生成；复用 `server/pubsub.ts` + 新订阅 `inboxChanged`；同时可扩展 `WORKING_PLANE_TASK_HOOK_URLS` 或新增通知 webhook（可选）。
  - 订阅关系：默认自动订阅 reporter / assignee / claimedBy / Team 中 Agent 相关的 owner；提供 `subscribeTask / unsubscribeTask`（参考 Linear `Shift+S`、`Cmd+Shift+S`），先只做用户级订阅表存任务/项目（可存 `inbox-subscriptions.json` 或按任务参与者派生）。
  - 存储/读取：`<dataDir>/inbox-<userId>.json` 或统一 `inbox.json`（事件量增长时限制分页/保留期，如 90 天或 1000 条）；查询按当前用户过滤（多工作区隔离），标记已读/未读、Snooze（到点重新出现）、优先排序；私人任务/专家来源必须过滤。
  - 前端：侧栏 Inbox 入口带未读数（参考现有 Sidebar）；通知列表+单条跳转（task/activity/run）；`unread` 分区；简版 Priority（如 review/approval/mention 优先）。可把当前右侧/任务详情已有 Review 信息聚合进来。
- **验收要点**：多用户隔离（A 的 Inbox 不出现在 B）；private task 不泄漏；订阅/退订/已读/稍后；实时未读更新；与既有 4 个订阅兼容；测试覆盖。
- **后续可迭代**：Pulse（项目/专家更新日报）、邮件/webhook 通道、通知偏好设置。

#### P0-3 任务级 Agent 委派与会话时间线（让 Agent 工作可见）

- **参考 Linear**：assignee 与 **delegate** 分离；Agent 被委派/提及自动创建 **AgentSession**，6 状态（pending/active/error/awaitingInput/complete/stale），AgentActivity（thought/elicitation/action/response/error）流，外部链接 `externalUrls`，PR 链接，Agent guidance。
- **本应用落点（优先复用现有能力，不重复造运行引擎）**：
  - 任务模型：可选增加 `delegate: { kind: 'agent'|'expert'|'user'|null, id?, name?, modelId? }` 或最小先加 `delegateAgentId / delegateExpertId / delegateActorName`（需与 `assigneeId` Human 负责人分离；`Task.team[]` 仍保留多角色配置，用于一次请求下发执行团队）；或者明确语义：`team[]` 中 kind=agent 的角色是"参与角色"，`delegate` 是"被委派的执行 Agent"，避免混淆。
  - 会话视图：把现有 `AgentRunRecord` / `AgentRunEvent` 与任务关联；在任务详情（`src/components/TaskDetail.tsx` / `activity/TaskActivityPanel.tsx`）增加"Agent 工作"区域：当前状态（映射到 pending/active/awaitingInput/complete/failed/cancelled）、计划清单（可从 run trace/tool steps 派生或让 Mastra 输出 plan 数组）、活动时间线（thought/action/response/error → 复用现有 tool/approval/step 事件与 `agentRunEvent` 重放）、外部链接（run 详情/PR/任务结果）；Runs 面板继续作为全项目视图。
  - 触发方式：① Task 详情"委派给 Agent/专家"按钮（调用 `runAgent/runPlanAgent/runTeamPipeline` 带 `expertId`，自动记录 run 与 task 关联）；② 在 Memo/Review/项目 Chat 里支持 `@AgentName`/`@ExpertName` 触发一轮 run（P1 可先只做任务级委派）；③ 外部 Agent 经 GraphQL/MCP 认领/领取 delegate（给 Agent API 增加 `delegateTask` 或沿用 claim → 更明确字段）。
  - 出站 webhook：为 Agent 会话事件提供可选 HTTP webhook（参考 `AgentSessionEvent`：created/prompted；要求秒级响应；用 `WORKING_PLANE_AGENT_WEBHOOK_URLS` 配置，或复用/扩展 taskHooks 机制），让外部 pi/opencode 等 Agent 能订阅被委派/被追问事件并回报 activity。
  - 进度语义：把现有 AgentRun 状态映射给 UI；默认要求等待审批/输入的通知进入 Inbox（与 P0-2 联动）。
- **验收要点**：委派不覆盖 Human assignee；Agent 不能 completed 的硬门禁保持；任务详情实时 Activity 流（断线重连 afterSeq 复用）；外部 webhook 失败不阻断主流程；测试（状态映射、权限、private 任务）。
- **与 backlog 衔接**：会话队列/Steer/分支重跑/Git worktree 已有 backlog 提案，本项只做"任务级可见化+委派语义"，不吞并 backlog。

#### P0-4 项目里程碑（Milestones）+ 项目健康 Update + 依赖

- **参考 Linear**：Project Milestones（stage、可选 target date、描述、Issue 归属、实时进度）；Project Updates（Health: on track/at risk/off track + 富文本 + 提醒/订阅摘要）；Project dependencies（end→start 可视化）；项目 Lead/Members/Target date/Status/Priority。
- **本应用落点**：
  - 数据：`projects.json` 项目增加 `leadId? / memberIds? / targetDate? / status? / priority?`（或单独 `project-meta.json` 兼容旧数据）；新增 `milestones.json`（id、projectId、title、description、targetDate、order、createdBy、createdAt、version）；`Task.milestoneId`（可选、同一项目校验、可过滤/分组）；新增 `project-updates.json`（id、projectId、authorId、health:`on_track|at_risk|off_track`、body Markdown 落盘或 inline、createdAt、version）。
  - 领域纯函数：`milestoneProgress(tasks)`（total/done/percent）、`projectHealth(latestUpdate)`；GraphQL 新增类型/查询/变更（`projectMilestones / createMilestone / updateMilestone / deleteMilestone / projectUpdates / createProjectUpdate`），MCP 同步 operations。
  - 前端：项目 Overview 展示里程碑列表/进度条 + 最近 Update 健康标签（on track 绿 / at risk 黄 / off track 红）；Board/List/Calendar 支持按 milestone 过滤与显示；Project 页面新增/增强 Timeline 页签（当前 `timeline` 是占位）：至少展示 milestones + target date；依赖关系可先复用 `blockedBy` 的项目级对应 `blockedByProjectIds`，在 Timeline 画线（P1 可后置）。
  - 通知：Project Update 创建时（P0-2）给项目成员/订阅者发 Inbox；可选后续接 Pulse 摘要。
- **验收要点**：Milestone 进度由任务状态实时派生、不存冗余计数；更新只能编辑自己/有权限的（workspace 角色）；private task 不计入可见进度（或按当前用户可见性计算并明确口径——建议服务端统一按项目可见任务口径，文档说明）；旧数据兼容；测试。

### 5.2 P1（结构增强，价值高但需设计/拆步）

1. **轻量 Triage 分诊与规则**
   - 在 Project/Area 增加可选 `triageEnabled`；新增任务来源字段（如 `origin: manual|agent|form|webhook|import`）与 `triageState: pending|accepted|declined|duplicate|snoozed`；对 Agent 创建/外部提交的 Task 默认进 triage bucket（复用现有 bucket 或独立字段，不破坏现 `bucket` 语义）。
   - 操作：Accept（进入 open）、Decline（需要原因，审计）、Mark duplicate（选择主任务，迁移附件/Memo 等，标记 duplicate 关系，引用主任务）、Snooze（临时隐藏，有新动态返回）；复用 `taskWorkflow` 的硬门禁与审计 actor。
   - 规则：条件（来源/标签/项目/关键词/表单字段）→ 动作（设置 assignee/team? /tags/priority/project/expert）；先做简单规则 JSON 管理，后续可接 Triage Intelligence（LLM 建议字段/重复检测，基于 ContextMap + 已有标签/历史）。
2. **任务关系/工作流细化**
   - 将 `blockedBy` 扩展为通用 relations（blocking / blocked by / related / duplicate）；正文 `workingplane://...task/...` 已自动进 Context Links，可把任务间引用自动标为 `related` 展示；Duplicate 合并附件/Activity 到主任务。
   - 父子规则：父卡完成时自动完成子卡（可选）、最后子卡完成时自动完成父卡（可选）——但需遵守 Human/Agent 门禁与证据要求（Agent 自动迁移不能绕过 `EVIDENCE_REQUIRED`，由 Human 在项目设置中显式开启并审计）。
   - 自定义工作流状态：保留 canonical `TaskStatus`（open/in_progress/review/completed）作为硬门禁语义，新增项目级状态显示配置/类别映射（Backlog/Todo/In Progress/Review/Done/Canceled/Duplicate），避免破坏现有 Agent 迁移校验与 API/MCP 契约；先支持项目级自定义显示名称/顺序/颜色与 `canceled/duplicate` 两个新状态需要谨慎评估（会改状态机，单独立项）。
3. **Automations（最小平台化，衔接已有 backlog）**
   - 新增 Automation 实体（name、projectId、enabled、trigger: `{type:'schedule', cron, timezone}` | `{type:'task_event', event:'created'|'status_changed'|'assigned', filters}` | `{type:'webhook', path, secret?}`、prompt/instructions、expertId/team、capabilities（allowedTools/approvalPolicy/allowedModels/工作区范围）、version、createdBy/lastRunAt）。
   - 执行：复用 `runAgent/runPlanAgent/runTeamPipeline` 与 AgentRun 记录（记录 automationId/trigger 来源）；支持 run history 列表与重试/取消（现有 Runs 能力）；版本快照/恢复（至少保存 instructions 版本）；禁止自动化绕过 Human 完成门禁与审批；初始只允许 admin/owner 创建/启用。
   - 触发：先用内置定时器（单实例）或外部 cron 调用 GraphQL（多实例可演进 Redis 队列）；webhook 入站需签名校验/白名单；与 backlog "多端 PWA 与自动化调度"合并，不要做两套。
4. **命令面板 + 全局搜索 + 批量操作**
   - `Cmd/Ctrl+K` 命令面板：跳转视图/项目、创建任务（带项目上下文）、搜索任务/提案/Research/专家/运行、执行常用动作（分配/状态/优先级/标签/加入提案）。
   - 全局搜索：服务端按查询扫 tasks/proposals/research/experts 等（注意 `canViewTask` 与 private/专家可见性），结果分组+高亮；后续可建索引。
   - 批量操作：列表/看板多选 X（扩展当前单任务操作）→ 状态/优先级/标签/负责人/项目/提案批量更新；沿用乐观锁或逐条事务+audit。
5. **Agent guidance + MCP connectors 策略化**
   - 将当前 `agentPrompt`（版本历史）+ 工作区记忆 `rule` 统一扩展为"工作区/项目 Agent guidance"编辑与版本历史（可参考 Linear workspace/team guidance 的 Team 优先覆盖）；运行时按 基础角色 → Expert Job → guidance → memory 组装并在 run 记录保存版本（不保存密钥）。
   - 为服务端 Mastra Agent 提供 MCP connector 管理：管理员配置允许的外部 MCP Server（URL/stdio? 先 HTTP）、按用户/工作区连接授权、工具白名单/只读优先、审批策略、审计；先接 1–2 个只读高频源（如文档/代码库），避免任意外部工具扩大权限。
6. **Insights 度量（只读派生）**
   - 新增 GraphQL 查询：项目/成员/Agent 维度聚合（任务总数、完成数、完成率、平均 Lead Time 创建→完成、Cycle Time in_progress→completed、Review 停留、按状态/优先级分布、按 Agent/Expert 委派量、blocked 数）；可复用 usage 账本页增加"任务/Agent 效率"视图；先做只读、不改数据模型；后续再做 Dashboard（P2）。可与 P0-1 视图过滤条件共享参数。
7. **Documents 知识库增强（保留 Research/Stage）**
   - 若做通用文档：新增 `Document`（scope: workspace/project/team?；parentId 嵌套；title/body/createdBy/updatedAt/version；share: private|workspace|project；标签/模板）；或渐进式给现有 Research/Stage 加 `parentId`/模板/评论/分享/版本历史。优先做**模板 + 嵌套 + 版本历史 + 可分享链接**；实时协同编辑（Yjs/CRDT）成本高，暂缓。
   - 统一检索/反链：文档与任务/提案/研究自动进 Context Links（现有提取器可扩展新实体 URI）。
8. **远程 MCP / 只读 Token / 作用域**
   - 在 `WORKING_PLANE_PUBLIC_URL` 下提供 HTTP MCP endpoint（可基于现有 Apollo MCP 操作或直接 GraphQL 适配），支持 Agent token 的 scope 过滤（已有 TASKS_READ 等；可再加 `readonly` 或按操作映射 scope），提供只读说明；项目/团队范围可按 token 绑定或 `allowedProjectIds` 扩展；OAuth 2.1 后置。
9. **提交（Submission）与外部代码关联（轻量）**
   - Submission 增加可选 `prUrl/commitUrl/branch`；任务详情显示关联链接；Review 队列可按"待人工评审/Agent 审阅中/已通过"筛选（复用任务 status=review + Activity）；不做云端 diff/编辑器。

### 5.3 P2（按业务需求与资源再评估）

- **Initiatives / 子层级**：可在 Workspace 级新增 Initiative（或先把 `Proposal.parentId` 卡片堆升级为可挂 Project 的 Portfolio）——但当前 Proposal 是任务聚合，不建议直接改其语义；如果做，新实体与 Projects 多对多。
- **Cycles / Capacity**：需要先有 Team/Area 级时间盒与估算字段（当前 Task 无 estimate）；建议等 P0 视图/Insights 后再试点，避免过早引入复杂滚动逻辑。
- **Customer Requests / Asks 外部入口**：可用公开表单/Webhook/Email 入口创建 Task 到 Triage；Customer 实体与 Context Links/权限模型结合；只有多外部用户/客户反馈场景才值得。
- **Releases / PR Review / Workbench / 云沙箱**：重资产，且与已有 backlog 沙箱/并行执行重叠；如做，优先"本地/自托管 Agent 沙箱 + 人工 Review 队列"，云端 Code 服务可能与本应用自托管定位不一致（按 AGENTS.md 要求需先评估可行性，不可行即终止）。
- **Triage Intelligence / AI 过滤 / 相似检索**：可在 P0-1 + P1 Triage 之后，用 LLM + 现有 ContextMap/Links 做字段建议与重复检测；注意成本、隐私（private 任务不得送入共享上下文）、可关闭/审计。
- **Triage Responsibility 轮值 / SLAs / 提醒**：在通知中心与 Triage 落地后再加，可先做 SLA 计时字段（首次响应/解决目标）与超时通知。
- **企业治理**：OAuth apps/webhooks 管理 UI、SAML/SSO/SCIM、审计日志查询 UI/导出/SIEM、数据区域——按自托管客户需求，不建议早期投入。
- **移动端/PWA**：已在 backlog 提案，可和 Inbox/通知一起做响应式/PWA 推送。

### 5.4 建议的最小落地切片（按顺序，均需等 Human 同意后再实施）

| 顺序 | 切片 | 交付物 | 为什么先做 | 验收/风险 |
| --- | --- | --- | --- | --- |
| 1 | **Saved Views + URL 筛选/分组**（P0-1） | `src/domain/view*.ts` 纯函数 + `server/views.ts` + GraphQL/MCP + 项目/侧栏 UI 视图保存 + URL 参数 | 改动限定在现有任务列表/看板，立刻提升多用户日常效率；为 Triage/Insights 提供筛选基础设施 | 权限过滤测试（private task 计数/标题不泄漏）；旧数据兼容 |
| 2 | **Inbox 通知中心**（P0-2） | `server/inbox.ts` + `notification` GraphQL/订阅 + Sidebar Inbox 页 + 已读/稍后接口 | 用现有 PubSub/hooks，高感知；与后续 Agent 委派/审批通知天然联动 | 事件去重/保留上限；多用户隔离；private 任务；不阻塞主流程 |
| 3 | **Agent 委派 + 任务会话时间线**（P0-3） | Task delegate 字段/操作 + 任务详情 Agent Session 区域 + 出站 webhook + Runs 复用 | 把本应用已有的 AgentRun 能力显性化，回扣 AGENTS.md 的 Human-Agent 协作目标 | 不覆盖 Human assignee；保留证据门禁；事件重放；webhook 失败不阻断 |
| 4 | **Milestones + Project Update/Health**（P0-4） | `milestones.json` / `project-updates.json` + Task.milestoneId + GraphQL/MCP + 项目 Overview/Timeline 展示 | 补上多 Human 项目管理最明显的结构化表达缺口 | 进度口径与 private 可见性；Markdown 正文落盘与索引；权限审计 |
| 5 | （待选择）Triage 轻量分诊 / Automations 最小集 / 命令面板+全局搜索 / Insights | 视 Human 优先级选择 1–2 项 | 进入 P1 结构增强 | 每项独立成提案，遵守"一步一同意" |

---

## 6. 风险与开放问题

| # | 风险 / 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| 1 | 派生视图/Inbox/Insights 泄漏 private 任务信息 | 多用户工作区中 private 任务标题/计数/反链/通知会越权 | 所有入口复用 `canViewTask`/`listTasks` 可见性；对不可见实体整条丢弃；补 private 场景单测（GraphQL + MCP）；计数口径文档化 |
| 2 | 文件存储写放大与多实例一致性 | 新增 views/inbox/milestones 等高频写入导致 JSON 全量重写变大；多实例仍无分布式锁 | 新实体独立文件/分页/保留上限；Inbox 可按用户或事件分文件；多实例写锁仍作为已知边界，不要用 Inbox 事件掩盖它 |
| 3 | 自定义状态/工作流破坏已有 Agent 门禁与 MCP 契约 | 现有 `open/in_progress/review/completed` 被 `taskWorkflow`、`Skill`、MCP schema 广泛引用；改状态枚举会破坏兼容 | 短期不改 canonical 枚举；若做自定义状态，用映射层（类别）而非改核心枚举，并提供迁移/双读；所有破坏性变更需单独提案与 Human 同意 |
| 4 | Automation / MCP connectors 扩大 Agent 权限 | 定时/事件自动触发可能绕过人工审批，外部 connector 可能拉取/写入敏感数据 | 默认关闭；仅 owner/admin 配置；能力白名单与 `allowedModels`/审批策略沿用 Expert 收窄原则；MCP 工具只读优先、审批、审计、按工作区隔离；外发数据需显式告知 |
| 5 | Agent 委派与 Task.team 语义混淆 | 用户不理解 assignee/delegate/team[[…]]/claim 差异，出现双重所有权或 Agent 覆盖人类决定 | UI 明确区分"负责人（Human）/ 执行角色（Team）/ 被委派 Agent（delegate）"；服务端校验 delegate 与 team 角色一致性；文档/提示词同步 |
| 6 | 与现有 backlog 重复建设 | "多端 PWA 与自动化调度"、"并行执行/Steer/worktree"、"Agent 沙箱" 已有提案，重复建两套自动化/队列会分叉 | P1 Automations 与 PWA 调度提案合并；Agent 会话只做任务级可见化，执行队列/steer/worktree 留给 backlog；立项前先查 `ListProposals` |
| 7 | 照搬 Linear 交互导致复杂度膨胀 | 本应用已有大量页签/设置项，再加视图/筛选/通知/自动化易增加学习成本与维护面 | 按 P0 切片增量上线，提供默认视图/默认值；命令面板与快捷键作为可选增强；每个新实体提供纯函数领域层+单测，避免 UI 逻辑重复 |
| 8 | 与 Linear 商业/生态能力硬碰 | Linear 在 Slack/Teams/客服/CI/SSO/计费/移动端有多年投入，全面对标不现实且偏离自托管通用协作平面定位 | 明确"不做什么"（见 5.3/1.7）；保持自托管、证据闭环、Expert/Memory/Context Links/Research/Stage/成本账本等差异化优势 |
| 9 | 权限/角色模型扩展的迁移风险 | 从 workspace owner/admin/member 扩展到更细权限/团队 owner/guest 会影响现有 API/MCP/测试 | 先复用现有角色+任务 private；新角色字段 additive（GraphQL optional）；对 Agent Token scope 做同等校验；提供兼容测试 |
| 10 | 数据模型变更与 MCP 快照漂移 | 增 GraphQL 字段/类型后 `mcp/schema.graphql`、`mcp/operations`、`skills/working-plane/SKILL.md`、`llms.txt` 可能不同步 | 沿用仓库现有流程：每次 schema 变更同步生成 `mcp/schema.graphql`、新增 operations、更新文档/提示词版本并补测试（参考 Step 43/agentPrompt 测试） |

---

## 7. 证据与来源

### 7.1 Safari 实际浏览（只读，2026-12-28）

- 工作区：`https://linear.app/math4mad/issue/MAT-5/test`（初始打开页面）；随后只读浏览 `/math4mad/agent`、`/workspace/overview`、`/inbox`、`/issues/assigned`、`/team/MAT/overview`、`/team/MAT/all`、`/projects/all`、`/views/issues`、`/views`、`/automations/my-automations`、`/reviews`、`/documents/recent`、`/initiatives`、`/team/MAT/cycles` 及 Settings 下 `overview`、`ai`、`agents`、`automations`、`reviews`、`initiatives`、`documents`、`customer-requests`、`releases`、`pulse`、`asks`、`issue-labels`、`teams`、`members`、`permissions`、`security`、`mcps`、`api`、`applications`、`billing`、`usage`、`import-export`、`emojis`、`workspace` 等页面。页面文本仅用于功能核对，未写入任何 Linear 数据。

### 7.2 官方公开页面/文档（2026-12-28 获取）

- 索引与产品页：<https://linear.app/llms.txt>、<https://linear.app/features>、<https://linear.app/pricing>、<https://linear.app/method>、<https://linear.app/docs>、<https://linear.app/index.md>、<https://linear.app/agents.md>、<https://linear.app/ai.md>、<https://linear.app/reviews.md>、<https://linear.app/documents.md>、<https://linear.app/code.md>、<https://linear.app/workbench.md>、<https://linear.app/signals.md>
- 官方文档 `.md`（通过 `https://linear.app/<path>.md` 获取）：`docs/conceptual-model`、`docs/start-guide`、`docs/triage`、`docs/triage-intelligence`、`docs/linear-asks`、`docs/customer-requests`、`docs/projects`、`docs/project-milestones`、`docs/project-status`、`docs/project-priority`、`docs/project-dependencies`、`docs/initiatives`、`docs/sub-initiatives`、`docs/initiative-and-project-updates`、`docs/creating-issues`、`docs/issue-property`、`docs/parent-and-sub-issues`、`docs/assigning-issues`、`docs/issue-templates`、`docs/comment-on-issues`、`docs/use-cycles`、`docs/releases`、`docs/reviews`、`docs/review-agent`、`docs/workbench`、`docs/linear-agent`、`docs/linear-cloud-coding-agent`、`docs/code-intelligence`、`docs/automations`、`docs/agents-in-linear`、`docs/mcp`、`docs/connect-mcp-servers`、`docs/dashboards`、`docs/insights`、`docs/inbox`、`docs/pulse`、`docs/my-issues`、`docs/documents`、`docs/editor`、`docs/search`、`docs/custom-views`、`docs/board-layout`、`docs/timeline`、`docs/filters`、`docs/display-options`、`docs/teams`、`docs/sub-teams`、`docs/private-teams`、`docs/members-roles`、`docs/workspaces`、`docs/security`、`docs/audit-log`、`docs/api-and-webhooks`、`docs/ai-credits`、`docs/exporting-data`
- 开发者文档：`developers/agents`、`developers/agent-interaction`、`developers/agent-best-practices`、`developers/agent-signals`、`developers/webhooks`、`developers/graphql`、`developers/pagination`、`developers/filtering`、`developers/rate-limiting`、`developers/oauth-2-0-authentication`、`developers/oauth-actor-authorization`、`developers/oauth-app-manifests`、`developers/sdk`、`developers/sdk-fetching-and-modifying-data`、`developers/sdk-webhooks`（均通过 `llms.txt` 索引列出；本轮重点读取 agents/agent-interaction/agent-best-practices/agent-signals/webhooks）。

### 7.3 本仓库证据 / 代码锚点（本轮只读核对）

- 任务/提案/活动/工作流：`src/domain/task.ts`、`src/domain/taskWorkflow.ts`、`src/domain/proposal.ts`、`src/domain/activity.ts`、`src/domain/cardStack.ts`、`src/domain/views.ts`、`src/domain/taskTemplates.ts`；`server/tasks.ts`、`server/proposals.ts`、`server/activity.ts`、`server/taskEngagement.ts`、`server/taskHooks.ts`、`server/graphql/schema.ts`、`server/graphql/resolvers.ts`。
- 多用户/权限/治理：`server/auth.ts`、`server/workspaces.ts`、`server/taskAccess.ts`、`server/audit.ts`、`server/instance.ts`、`server/instanceSettings.ts`、`server/storage.ts`、`docs/architecture.md` §4–§6。
- Agent 运行时/专家/记忆/用量：`server/agent/`（`config.ts`、`context.ts`、`runtime.ts`、`pipeline.ts`、`team.ts`、`tools.ts`、`lifecycle.ts`、`runs.ts`、`events.ts`、`eventStore.ts`、`failure.ts`、`policy.ts`、`approval.ts`、`expertRuntime.ts`、`mcp.ts`、`modelConfig.ts`、`usageCollector.ts`）、`server/agents.ts`、`server/experts.ts`、`server/expertTemplates.ts`、`server/agentMemory.ts`、`server/usage.ts`、`server/usageAnalytics.ts`；`docs/agent-run-lifecycle.md`、`docs/expert-assistants.md`、`docs/agent-memory.md`、`docs/usage-ledger.md`。
- 上下文/知识/文档：`src/domain/link.ts`、`src/domain/workingPlaneUri.ts`、`src/domain/research.ts`、`server/contextLinks.ts`、`server/contextMap.ts`、`server/research.ts`、`server/repo.ts`、`server/references.ts`、`server/retro.ts`、`server/attachments.ts`、`docs/context-links.md`。
- UI/页签/设置：`src/domain/projectTabs.ts`、`src/components/project/projectTabMeta.ts`、`src/components/project/*`（Board/List/Calendar/Forms/Proposals/Attachments/Research/Stage/References/Retro/Runs/Chat/Overview）、`src/components/settings/registry.ts`、`src/components/SettingsPanel.tsx`、`src/components/TaskDetail.tsx`、`src/components/activity/TaskActivityPanel.tsx`、`src/components/Sidebar.tsx`。
- MCP/Agent 接入：`mcp/apollo-mcp.yaml`、`mcp/schema.graphql`、`mcp/operations/`（69 个操作文件）、`mcp/README.md`、`skills/working-plane/SKILL.md`、`docs/agent-guide.md`、`llms.txt`；工作区运行时数据快照（只读核对）：`.agentworkingplane/proposals.json`（14 个 Proposals，含 3 个当前 backlog：并行执行体验、多端 PWA 与自动化调度、按工作区沙箱）、`experts.json`（2 个专家）、`agent-memory.json`（15 条 Done 记录）、`context-map.json`、`agent-stats.json`。

---

## 8. 局限与待核实

1. **Free 工作区 vs 付费功能**：Triage/SLAs/Releases/Asks/Insights/Dashboards/Enterprise Initiatives/Cycles 等没有在实测工作区中完整走查，结论基于官方文档与设置页文案；实际 UI 细节可能随套餐和版本变化。
2. **Linear Agent 的底层模型/额度**：Agent 页显示 "Sol 6.1"（默认模型标签）与 "No environment"，具体可用模型、上下文窗口、是否可配置等未在本轮深入核实（本轮未实际发起 Agent 任务，避免改动工作区）。
3. **Automations 完整 trigger 清单**：文档列出 schedule/issue/project/initiative/cycle/release/PR/webhook/Slack message/reaction 等，但具体每个实体支持哪些事件、条件语法、限制未逐一展开；实施前需按所选触发器场景细读对应文档。
4. **部分文档页返回 404**（如 `docs/sla.md`、`docs/estimates.md`、`docs/coding-sessions.md` 的旧 slug）；相关能力已从 `docs/issue-property`、`docs/linear-cloud-coding-agent`、`docs/triage` 等页面交叉核对。
5. **第三方集成细节**：Slack/Teams/GitHub/Intercom/Zendesk/Figma 等仅列出能力概览，未深入每个集成的鉴权、同步方向与限制；若后续要做外部 intake/PR 集成，需单独做技术调研。
6. **本报告的建议均未实施**：所有 P0/P1/P2 仅为调研结论与候选方案，后续每一步实现需等待 Human 明确同意，并按 AGENTS.md 要求每步评估可行性（可行则继续，不可行即提出终止请求）。
