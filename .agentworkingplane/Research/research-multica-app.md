# Multica 功能调研报告：与本应用（Working Plane Apollo B/S）的差异及可吸纳建议

> 日期：2026-12-30
> 对应任务：`f716774c-31d2-4815-88b1-b36d52f245df`（调研multica  的使用）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/f716774c-31d2-4815-88b1-b36d52f245df`
> 调研对象：Multica（<https://multica.ai>），文档 <https://multica.ai/docs>、文档索引 <https://www.multica.ai/docs/llms-full.txt>、源码仓库 <https://github.com/multica-ai/multica>
> 调研方式：读取官方完整英文文档（`llms-full.txt`）+ 本地 Multica Desktop/CLI（`Multica.app`、CLI `0.19.1`）与本地 workspace 的**只读**检查（`daemon status` / `runtime list` / `agent list` / `workflow list` / `autopilot list` / `issue list|get|runs|comment list`）+ 本仓库 `README.md` 与 `docs/` 核对
> 说明：本报告对比的「本应用」以当前仓库 `feature/Asana` 分支（含已落地的 Plane P0/P1/P2、Asana、KDec、Project Branch、Agent Run 生命周期、Skills、Task Comments、Webhook v2、Intake、Time Tracking、Project Roles 等）为准。本次为调研任务，**未修改任何产品代码或本地 Multica 数据**，只在 `.agentworkingplane/Research/` 新增本报告。报告中不记录任何 Token / Webhook URL / 账号私密信息。

---

## 1. 结论摘要

1. **Multica 是「面向 coding agents 的团队工作空间」**：不是自研一个 coding agent，而是把团队已有的 AI 编码 CLI（官方声明支持 31 种：Claude Code、Codex、Cursor Agent、Copilot CLI、OpenCode、Pi、Antigravity、Trae CLI、Devin CLI、Factory Droid 等）接到同一块 Issue 看板上；由用户电脑上的 **daemon / runtime** 领取并执行 Run，服务端只负责记录、协调和回传结果。这一「**服务器编排记录 + 本地 daemon 执行**」的数据/执行边界，是它与本应用最根本的架构差异。
2. **核心对象模型简洁且以 Run 为中心**：Workspace → Project → Issue（`PREFIX-N` 编号，支持父子/Stage、Blockers、Duplicate、Custom Status/Property、5 种视图）→ Agent（身份 + 指令 + Skills + Runtime/Model + Access + 并发/MCP/环境变量）→ Runtime（一台电脑 + 一个 AI 编码工具）→ Run（每一次触发产生一条执行记录）→ Squad（Leader Agent 路由成员）→ Skill（`SKILL.md` + 附件包）→ Autopilot（定时/Webhook 触发）→ Issue Wakeup（挂在 Issue 上的定时/事件/条件唤醒）→ Chat（与 Agent 的 1:1 私有对话）→ Inbox → Docs → Quick Actions。
3. **「Workflow / 状态即交接」是 Multica 产品化程度最高的流程机制**：项目选择 Workflow，每个状态列可配置 **On entering, hand to**（Agent / Squad / 成员 / 项目 Lead）、该步骤的 Agent 指令与下一步路由（按指令 / 指定成功与驳回状态）；Issue 进入该状态就自动交接并启动对应 Agent 的 Run。Agent 默认开始工作时把 Issue 设为 `in_progress`、交付时设为 `in_review`；但 `done` 仍由人、PR 合并集成或显式状态变更决定，Run 的 `completed` **不等于** Issue 完成。
4. **执行层做得非常深，是 Multica 的护城河**：
   - daemon 自动探测本地 CLI 并注册 runtime；同一电脑的 Claude Code / Codex 是两个 runtime；多个 Agent 可共用一个 runtime；
   - 每次 Run 有独立工作目录（`~/multica_workspaces/<workspace>/<issue-run>/workdir`），GitHub 仓库默认用 **git worktree** 并行隔离，本地目录可选 `in_place`（串行）或 `worktree`（并行）；支持 sparse checkout、项目资源（仓库 URL + ref / 本地目录）；
   - Run 生命周期状态机：`deferred / queued / dispatched / waiting_local_directory / running / completed / failed / cancelled`；心跳 15s、离线约 3 分钟、重连宽限 3h；平台侧与工具侧（`agent_error.*`）失败原因分类；仅瞬时故障自动重试（最多 2~3 次）；
   - 运行中可 **Steer**（界面写评论并选 Add to current run / Start after this run / Stop and start over / Won't start），支持 **被 Agent 提问的选项卡**（Answer an agent's question）与 Needs Input 式交互；
   - Run transcript、工具调用、Context receipt（Skills 是否写入磁盘）、**Environments**（识别/声明 dev server，侧边栏一键打开/停止/重启/看日志，`multica env start`）、成本/token/耗时/失败率 Analytics；
   - GitHub/自建 Git 集成：分支名/标题含 Issue 编号或正文 `Closes MUL-123` 自动关联 PR，展示 CI 与 mergeability，全部关联 PR 合并后可按工作区设置自动移动 Issue 状态。
5. **协作与自动化产品化完整**：
   - 评论支持线程、引用批注（annotations）、Resolve、Pin、Deliverables 版本、@提及（**@Agent 是执行触发，不是通知**）、回复自动路由到对应 Agent、`/note` 不触发、连续评论合并、Agent 建议动作按钮；
   - **Autopilots**：支持标准 5 段 cron + 时区、多 schedule、手动 Run now、`create_issue` / `run_only` 两种模式、Webhook 触发（事件/动作过滤 + JSONPath 条件、Idempotency-Key、签名与轮换 URL、队列限流、投递历史与重放）、高失败率自动暂停；
   - **Issue Wakeups**：挂在单个 Issue 上的唤醒规则，可等时间 / 某人回复 / 字段变化 / 其他 Run 结束 / 子 Issue 完成 / PR CI·合并·冲突 / 其他 Issue 状态 / 25 类原始事件；支持超时唤醒或静默结束、重复次数、静默检查；Agent 可在 Run 中通过 CLI 给自己安排下一次唤醒；
   - **Squads**：Leader Agent 先接单，按 roster `@` 委派成员，记录评估、成员回报后再唤醒 Leader；有「Leader assigns」与「Members hand off directly」两种协作模式与防循环上限；
   - **Chat / Project Lead Agent**：与 Agent 的完全私有 1:1 对话、项目内每人私有 Lead Agent 对话 + 共享 Overview/Issues/Resources、可配置周期 Check-in；聊天渠道接入 Slack / Lark(飞书) / DingTalk / 企业微信 / Telegram / WeChat；
   - **Docs**：工作区共享 / Only me 私有、折叠目录、块编辑器、版本历史/恢复、评论（含划词评论）、可从文档/清单直接创建 Issue 并回链，自托管可选实时协同服务（CRDT 类 live co-editing）。
6. **技能是开放 Agent Skills 标准包**：Skill 以 `SKILL.md` 为主文件，可带 scripts / templates / references 等支持文件（单文件/总量有限制），支持从本地文件夹、`.skill`/zip、GitHub / ClawHub / Skills.sh URL 导入、从 runtime 扫描复制、从源刷新；可挂到多个 Agent，Agent 按描述按需加载；输入 `$` 可在单条评论/Chat 中临时挂载一个 Skill；Run 记录中有 Context receipt 显示 Skill 是否写入磁盘。
7. **MCP 与开放接入**：提供标准 **Streamable HTTP MCP server**（`/w/<workspace-slug>/mcp`），支持 **OAuth 2.1**（RFC 9728/8414/7591、PKCE、refresh token rotation）与静态 `mul_` Token 回退；14 个精选工具（`list_workspaces/search/get_project_context/list_issues/get_issue/list_docs/get_doc/list_agents_and_squads/list_members/create_issue/update_issue/add_comment/create_doc/edit_doc`）+ 只读 MCP Resources（`multica://w/{slug}/issues|docs|projects`）；有连接客户端管理与 30 天 MCP 调用审计日志；CLI 还提供 `multica mcp` stdio 桥。
8. **权限与安全模型边界清晰但「不沙箱」**：
   - 工作区角色 `owner / admin / member / guest`；Private project 仅成员可见（owner/admin 不在名单也看不到，需 Join 恢复）；Agent 有独立 **Access**（Only me / Entire workspace / Specific people），管理员不能绕过 Access 去运行别人的 Agent；Skills 也可限制可见成员；Guest 只能看被分享项目且不能运行 Agent；
   - 敏感数据：评论 secret scanning / 自动脱敏；Agent `custom_env` 与 MCP 配置写后不可读（可选加密），读取/修改留审计；`Restrict tool details` 可隐藏工具输入输出；Run 使用 run-scoped 临时 Token；
   - **安全边界明确警告**：Multica **不对运行做文件系统沙箱**，Run 继承 daemon 用户全部权限（可读 SSH key、改 shell 配置、访问网络）；推荐专用 Unix 用户 / 容器 / VM 隔离。
9. **商业化/许可**：source-available（Apache 2.0 + 附加条件），组织内部使用与自托管免费，对外提供托管服务或嵌入销售需商业许可；Cloud 分 Free（≤2 成员）/ Pro（年付 $12/成员/月）/ Business（年付 $24）/ Scale（$299/月不限成员）；Self-host 无套餐限制；Desktop 支持 macOS/Windows/Linux，另有开源 iOS App、CLI、Web、Electron 桌面端、Next.js 页面、Go 后端 + PostgreSQL。
10. **本地实际观察到的 Multica**：已安装 `Multica.app`（内置 CLI `0.19.1`），以 Desktop profile 连接 workspace `Bayesian-Workflow`（前缀 `BAYES`，1 名成员，绑定了 1 个仓库）。本地 daemon 正常：检测到 6 个 runtime（`pi`、`omp`、`opencode`、`traecli`、`antigravity` 在线，`openclaw` 离线），1 个 Agent「Mika」（绑定 `pi` runtime、模型 `openrouter/openrouter/free`、最大并发 3、workspace 可见），3 个 Autopilot（「Bug 分诊」「PR review 提醒」工作日 cron、「测试」手动），2 个 Workflow（Default 与「研发交付」含自定义 `qa` 状态，但步骤 handler 均为 none 未配置自动交接），6 个 Issue：`BAYES-1..5` 是 10 月由 Agent 创建的初始探索任务（均 todo、未指派、无评论/Run），`BAYES-6` 是 12-30 手动触发「测试」Autopilot 生成的真实 Run：分配 Mika → 完成（约 85 秒）→ 产生 1 条评论 → `todo → in_progress → in_review`，记录 206,661 input / 897 output tokens、独立 workdir 与 Pi session 文件。**结论：本地安装可用且轻量，但目前只做了很浅的演示，未形成真实团队使用。**
11. **与本应用的核心差异**：Multica 是 **execution-first**（本地 coding CLI 执行、git worktree、dev server 预览、PR/CI 闭环、Issue 看板 + 多渠道触发），本应用是 **collaboration/evidence-first**（Apollo GraphQL B/S、多用户多工作区、Task Card 一次下发 Team 角色、Memo/Submission/Review 证据门禁、Human 终审、Proposal 聚合、Research/Stage/References/Retro、Expert/Memory/Skills/RAG/Context Links/KDec、Cycles/Modules/自定义字段/工时/Intake/项目角色/配置即代码/审计/Webhook v2）。两者互有长短，**不应把 Multica 当 Jira 克隆，也不应照搬其 Go+Postgres+Electron+本地 daemon 架构**。
12. **最值得吸纳的 5 个 P0 方向**：① **Issue Wakeup（任务级条件/定时唤醒）**；② **Workflow 状态即交接（步骤 handler + 指令 + 路由）**；③ **运行中 Steering / 评论合并 / Agent 提问选项卡**；④ **Project Resources + 每 Run 工作目录隔离（worktree）**；⑤ **Run 执行日志/transcript/失败分类/重试与单 Issue 成本视图**。P1 可看 Squad Leader 路由、Quick Actions、`SKILL.md` 包与单次挂载、Environments、PR/CI 自动联动、评论批注/Resolve/Pin 与文档建 Issue；**本地 CLI daemon 属于战略级新方向，除非明确要做「驱动本地 coding CLI」再单独立提案**。

---

## 2. 调研方法与信息源

### 2.1 官方文档（实际读取）

通过 `https://www.multica.ai/docs/llms.txt` 与 `https://www.multica.ai/docs/llms-full.txt` 获取全部英文文档（约 910 KB / 10,897 行），重点精读：

- 入门/概念：`index`、`cloud-quickstart`、`concepts`、`how-multica-works`、`tutorial`
- 工作区：`workspaces`、`workspace-docs`、`members-roles`、`team-agent-pool`、`analytics`、`billing`
- 工作项：`issues`、`projects`、`first-project-tutorial`、`workflows`、`project-resources`
- Agent：`agents`、`agents-create`、`skills`、`squads`
- 协作：`triggering-agents`、`assigning-issues`、`comments`、`quick-actions`、`mentioning-agents`、`chat`、`inbox`、`shortcuts`
- 执行：`tasks`（Runs）、`daemon-runtimes`、`providers`、`environments`
- 自动化与集成：`autopilots`、`issue-wakeups`、`channels`、`lark-bot-integration`、`github-integration`、`vcs-integration`、`multica-mcp`
- 参考/架构/安全：`cli`、`auth-tokens`、`security-model`、`environment-variables`、`developers/architecture`、`compare/linear-jira`、`compare/openhands-devin-factory`、`compare/worktree-managers`

### 2.2 本地 Multica 应用（只读检查）

- 应用位置：`/Applications/Multica.app`；内置 CLI：`/Applications/Multica.app/Contents/Resources/app.asar.unpacked/resources/bin/multica`（`0.19.1`，commit `54933bffa7`，2026-12-30 构建）
- 守护进程：Desktop 托管，`multica --profile desktop-api.multica.ai daemon status`
- 只读调用：`workspace list/get`、`workspace member list`、`project list`、`agent list`、`runtime list`、`squad list`、`skill list`、`autopilot list`、`workflow list`、`issue-status list`、`label list`、`doc list`、`quick-action list`、`property list`、`issue list/get`、`issue runs`、`issue comment list`
- 未调用任何写操作；未读取/输出本地 Token；未点击云端 UI。

### 2.3 本应用核对依据

- `README.md`（当前特性、Plane P0/P1/P2、Asana、KDEC 等吸纳记录）
- `docs/agent-run-lifecycle.md`、`docs/skills.md`、`docs/task-comments.md`、`docs/agent-activity-budgets.md`、`docs/linear-p1.md`、`docs/project-roles.md`、`docs/custom-fields.md`、`docs/webhooks.md` 等
- `server/graphql/schema.ts` / `mcp/operations` / 目录结构现状

### 2.4 局限

1. 未登录 Multica Cloud 团队实例，也未完整点击本地 Desktop UI；Cloud 专属能力（实时协同、短信/邮件、GitHub App 托管 Bot 身份、Runtime quota 等）依据官方文档描述，未实测。
2. 本地 workspace 只有一个成员、单个 Agent、6 个 Issue 和 1 次真实 Run，属于「安装验证级」使用，无法代表大型团队真实数据与性能。
3. Multica 迭代很快（文档与 CLI 版本 2026-12 仍在高频更新），部分功能标注 Cloud 套餐门槛或自托管开关，具体以实际实例版本为准。
4. 本应用为原型/早期阶段，对比基于当前仓库文档与代码结构，未逐项运行 UI 回归。

---

## 3. Multica 功能全景

### 3.1 定位、形态与许可

| 维度 | 事实 |
| --- | --- |
| 定位 | "The team workspace for coding agents" / "Humans and agents, in one place"：把团队已有的 AI 编码工具接到共享 Issue 看板，管理任务分配、执行、评审与自动化 |
| 核心价值 | 「Runs on every machine」本地 daemon 自动探测 31 种 coding CLI；Workflows 状态交接；IM 提及创建 Issue；Autopilot 定时/事件巡检；团队共享 Skills |
| 产品形态 | Multica Cloud（托管）、Self-host（Docker Compose / Kubernetes / Helm）、Desktop（macOS/Windows/Linux，Electron，内置 daemon）、Web（Next.js）、iOS（Expo/RN 源码）、CLI、MCP Server |
| 技术架构 | Go 后端（Chi、sqlc、gorilla/websocket）+ PostgreSQL（Redis 可选做跨实例实时/缓存/协调）；Next.js Web；Electron Desktop；Expo Mobile；共享 packages `core`（TanStack Query + Zustand）、`ui`（shadcn/Base UI）、`views`；daemon 与 server 双 WebSocket 通道（用户实时 + daemon RPC/唤醒），保留轮询兜底 |
| 许可 | Source-available：Apache 2.0 + 附加条件（Multica License）；组织内部使用/自托管免费；对外托管/嵌入分发需商业许可 |
| Cloud 定价 | Free（≤2 成员）、Pro（年付约 $12/成员/月）、Business（年付约 $24/成员/月，含私有项目/访客/精细 Access/实时协同等）、Scale（$299/月，不限成员）；自托管无套餐/用量限制 |
| 语言 | 文档多语言（简中/繁中/韩/日/法/葡），UI 支持 locale（本地进程为 zh-CN） |

### 3.2 对象模型

```text
Workspace（隔离边界：slug 不可改；issue prefix 如 MUL/BAYES）
├── Members / Roles（owner / admin / member / guest）
├── Context（注入每个 Agent Run 的工作区级长期上下文）
├── Projects（状态/优先级/Lead/个人 Lead Agent Chat/Overview/Resources/Workflow/进度/私有访问）
│   └── Issues（PREFIX-N；描述块编辑器；状态/优先级/自定义属性/日期/标签/父子/Stage/Blockers/Duplicate）
│       ├── Comments（线程/批注/Resolve/Pin/附件 Deliverables 版本）
│       ├── Runs（每次触发一条执行记录 + transcript + usage）
│       ├── Pull requests（自动关联、CI、mergeability）
│       ├── Environments（dev server / app 预览）
│       └── Wakeups（时间/事件/条件唤醒）
├── Agents（身份/Instructions/Conversation starters/Skills/Runtime+Model+Thinking/Access/并发/MCP/env）
├── Runtimes（电脑 + 编码工具/自定义 profile；在线/离线；私有/共享）
├── Squads（Leader Agent + Agent/Member 成员 + 角色描述 + 协作模式）
├── Skills（SKILL.md + 支持文件；工作区级；导入/从源刷新/挂载）
├── Autopilots（Runbook + Assignee + Schedule/Webhook + 执行模式）
├── Docs（Workspace 共享 / Only me 私有；文件夹；版本；评论；实时协同可选）
├── Chat（私有 1:1 对话；项目内个人 Lead Agent Chat；Wakeups）
├── Inbox（订阅任务/提及/分配/失败；Snoozed/Archived；按 Issue 聚合）
└── Settings（Workflows/Status library/Custom properties/Labels/Quick Actions/Code/GitHub/MCP/Logs/Audit/Billing）
```

### 3.3 Issue / Project / Workflow 的关键规则

- **Issue**：描述最多 65,536 字符；无标题时可自动摘要生成标题（服务端 LLM，失败回退首句）；assignee 可以是 Member / Agent / Squad；一个 Issue 最多属于一个 Project；支持父子、Stages 1~10（后续 Stage 自动等待前置全部 done/cancelled 后启动）、Blockers（未完成阻塞会阻止自动启动，完成后自动启动或通知 Member）、Duplicate 一键标记（取消状态自动解除）、关系过滤 `blocked`；5 种视图（list / board / table / Gantt / swimlane）；批量编辑、8 秒 Undo、Side preview、J/K/H/L 键盘导航、⌘K。
- **状态**：内置 7 状态归入 4 生命周期类 `unstarted(backlog,todo) / started(in_progress,in_review,blocked) / done(done) / closed(cancelled)`；可自定义状态但类别不可改；`backlog` 与非终态自定义状态可切换 **Auto-start**（是否在指派 Agent 时立即启动 Run）；项目 Workflow 决定项目可用状态集合与顺序。
- **Workflow**：Workspace owner/admin 创建/模板（Delivery/Content/Community）；每列配置 `On entering, hand to`（保持 assignee / Agent / Squad / 成员 / Project lead）+ 该步骤 Agent 指令 + 下一步「By instructions」或「Set routes（done→某状态，rejected→回退状态）」；进入步骤即交接并启动对应 Run（若权限/阻塞/ parked 状态允许）；切换 Workflow 不改写现有 Issue 状态（缺失状态需先选择目标）；可复制 Workflow 给单个项目单独改。
- **Project**：状态 `planned/in_progress/paused/completed/cancelled`；Project lead（共享）与「Your Lead Agent」（个人私有聊天）**分离**；Check-ins 按 30m/1h/4h/Daily 定时让 Lead Agent 检查并只在有产出时写私有 Chat，创建 Issue/改 Overview 前需确认；Resources 绑定 GitHub 仓库或某台电脑上的本地目录；Progress 自动 = done 类 Issue /（全部 − closed 类）；Archive 保历史、暂停项目内 Autopilot 与 Check-in；私有项目需 Business/Scale，按成员白名单隔离，Owner recovery Join。
- **Quick Actions**：保存「发给谁（Agent/Squad/No target）+ 固定 Prompt」为 Issue 按钮或 `/` 命令；仅自己 / Team（Team 需 owner/admin）；`multica quick-action run ... --dry-run`；不改变 assignee/status。
- **Custom properties**：工作区最多 20 个活跃属性，类型 text/number/select/multi-select/date/checkbox/URL/member/members/text list/URL list，可筛选、看板分组、排序；可归档恢复。

### 3.4 Agent / Runtime / Run / Daemon

- **Agent**：只是可复用配置（不是常驻进程），仅在有触发时产生 Run。关键配置：Name/Avatar/Description（不进入 prompt）、Instructions（每次 Run 必带）、Conversation starters（≤3）、Skills、Runtime + Model + Thinking level（部分工具含 service tier）、Access、Concurrency（默认 6）、Environment variables（服务端存储，可 KMS AES-256-GCM 加密，写后不可读，读改审计）、Custom arguments（拒绝 runtime 保留参数；可能出现在进程 argv）、MCP（Agent 自有 / Workspace 共享库 / Runtime 继承，碰撞优先级明确）、Messaging（IM 渠道）。
- **Runtime / Daemon**：一台电脑上一个 daemon，探测本机已安装且登录的 coding CLI，注册多个 Runtime（computer + tool）；daemon 每 15 秒心跳、WebSocket + 轮询兜底；支持 Desktop 内置 daemon 或 CLI `multica daemon start`、`daemon autostart enable`（LaunchAgent/systemd/Windows 启动项）、`daemon restart`、`daemon logs -f`、容器内运行；并发上限：daemon 默认 20、Agent 默认 6、Runtime 可设 1~50；等待中每小时提升 1 级优先级防饿死；Quota 显示（Claude Code/Codex/Antigravity/Grok CLI 的剩余额度 %）。
- **Run**：触发源 = 分配 Issue / 评论 @Agent / Chat / Autopilot / Wakeup。状态、超时、重试与失败原因表完整（见 §3.1 摘要）；Run transcript 记录 Agent 消息、Bash/Read/Edit 等工具调用与耗时；`Restrict tool details` 可只对 owner/admin 显示工具 I/O；支持 Stop、Switch agent（仅 queued）、Retry、`--fresh` 新会话重跑（保留文件视资源类型而定）；同一 Agent 后续 Run 尽量续用原会话；**完成后不代表 Issue 完成**。
- **Working directory / Resources**：
  - GitHub repo 资源：runtime 管理 checkout（共享 cache，默认 worktree 并发隔离），可指定 `ref`、sparse paths；
  - 本地目录资源：Desktop-only 添加，仅绑定该 daemon；`in_place`（默认，直接改当前分支/未提交文件，串行排队 `waiting_local_directory`）或 `worktree`（git 仓库可并行，按 Issue 独立 worktree/branch）；系统目录/根目录/家目录等被拒绝；每项目每 daemon 最多一个本地目录；
  - 每次 Run 写入 `.multica/project/resources.json` 并把项目名/描述/资源列表加入上下文；安全提醒 `in_place` 不自动 commit/push/stash。
- **Environments**：声明在仓库根 `.multica/environments.toml`（`[environments.name]`：`start` 必需，`label / url / ready / stop / ttl` 可选），`start` 用 `/bin/sh -c`、端口变量 `MULTICA_PORT`~`+9`、`MULTICA_ENVIRONMENT/HOST`；命令保持前台、进程组管理、TTL 1m~168h；`multica env start/list/stop` 仅 Run 内可用；侧边栏显示状态/URL/启动者/TTL、可 Stop/Restart/看最近 500 行日志（日志落本机保留 7 天）；也能识别 Run 目录内监听的端口（两次扫描确认，Run 结束随进程清理）；macOS/Linux 可用，Windows 不支持；`MULTICA_ENV_PUBLIC_HOST` 可让局域网其他机器打开。
- **Analytics**：Workspace 级 Usage/Errors 两 tab（1d~365d、Project 筛选、Squad attribution）；Cost 按内置模型价目表估算（工具自报则用它；缺失模型 $0 可本地自定义价格仅存本机）；Leaderboard 按 Agent/Squad；错误按 7 类（Auth/Rate limit/Timeout/Provider/Runtime/Agent/Other）与原始失败码；单 Issue Runs 对话框显示 Spent/Tokens/输出/Agent 时间/按 Agent/模型拆分/每次 Run 明细；Runtime 详情有 Heatmap、日拆分、cost by agent/model；CLI `issue usage` / `runtime usage`。

### 3.5 协作：Comments / Chat / Inbox / Docs

- **评论**：Markdown + 代码块（html/mermaid 内嵌渲染）+ 附件卡片（docx/xlsx/zip/tar/patch/ipynb 预览）+ 线程（回复可嵌套但同属顶层线程）+ 引用批注（Add to reply/Add to comment/Add to answer，草稿本地保留 30 天）+ Resolve（可指定某回复为 resolution）+ Pin（顶部高亮，`pinned_comments` 供 Agent 读取）+ Reactions + 从评论创建子 Issue（带上下文快照，有上限 256 评论/1MiB/100 附件 500MiB）+ 结构化建议动作（改状态/优先级/负责人/关闭重复/Resolve，点击才生效）+ **Agent 提问卡**（选项/推荐/Other/备注，回答启动 Agent；Dismiss；不能编辑；移动端降级文本）+ 草稿冲突对比（Latest vs local）+ 编辑/删除规则（管理员可删任何人包括 Agent，首评论删除留占位）。
- **@提及**：Member = Inbox 通知并订阅；Agent = **创建 Run**（不改 assignee/状态）；Squad = 唤醒 Leader；Doc/Issue/Project = 插入链接；`@all` 通知所有 Member 且关闭该条评论自动触发；纯文本 `@name` 无效，必须从选择器选；`/note` 开头不触发；回复自动路由（回复 Agent 评论 → 该 Agent；讨论中已有 Agent → 保持；顶层无 @ → 当前 Agent assignee）；支持 **Steer**（Add to current run / Start after this run / Stop and start over / Won't start）与连续评论合并到等待中的 Run；Agent 互相 @ 会合并重复 Run 但循环需写进 instructions；权限不够/已归档/无可用 runtime 时在预览提示。
- **Chat**：仅自己可见的 1:1 对话（管理员也看不到）；不自动绑定 Issue，但可 `+ Project context` 或 Link to project 带入项目描述/仓库/资源；多轮尽量续用同一 coding 工具 session，失败/无法续用则新会话但保留消息历史；支持流式步骤、停止、Steer/Queue、排队消息编辑/上移/立即发送/清除；支持 `$` 临时 Skill、附件、Markdown/PDF 侧栏；支持 Wakeups（时间/条件/周期，最多 10 个活跃，24h 默认最长 7 天，一次性提醒最长 30 天）；支持置顶/重命名/归档/删除；全宽底部栏 Ask Multica 浮动窗（⌘J / ⇧⌘J）。
- **Inbox**：Work 面板内按 Issue 聚合的通知（未读点、hover 卡片：打开/已读/稍后/归档、右键打开新标签/取消订阅归档/删除），支持 Snoozed / Archived tab、All notifications 页与筛选；分配/Mention/评论/状态变更/Agent 失败等入 Inbox；Agent 无 Inbox，`@all` 不含 Agent。
- **Docs**：Workspace 共享（所有成员可编辑）与 Only me 私有（仅自己与运行的 Agent）；文件夹共享可见性；块编辑器（/ 命令、block handle、拖拽、`#` 链接 Issue、图片缩放 caption）；文档上限 262,144 字符 Markdown；可选 live co-editing 上限 65,536 字符（需 collab 服务）；版本历史（约 30 分钟合并版本，可恢复为新版本，Agent 文档评论保存的版本有 From comment 链接）；文档评论（划词最多 4000 字符，Open/Resolved，Agent 可被 @ 运行并在讨论中回复/改文档，Squad 不能在文档讨论提及）；可从 checklist/选中文本一键创建 Issue 并回链；大纲、⌘K 搜索、移动/发布/私有化；CLI `multica doc`。

### 3.6 自动化：Autopilots 与 Issue Wakeups

| 能力 | Autopilot | Issue Wakeup |
| --- | --- | --- |
| 归属 | 工作区级，独立实体 | 挂在单个 Issue |
| 触发 | 多 Schedule（5 段 cron + IANA 时区，可设 jitter）或 Webhook（事件/action 过滤 + 负载 JSONPath 条件、Idempotency-Key、可选签名、URL 轮换、限流 60/min、队列 5min、投递历史/重放）或 Run now | 时间（At a time / Check regularly cron/interval，需结束）、某人回复、字段变化（状态/负责人/标签/属性）、某 Agent Run 结束（成功/失败/取消）、子 Issue 全部完成或某 Stage 完成、关联 PR CI/合并/冲突、其他 Issue 状态、25 类原始事件；支持 Repeat up to / Wait up to 1-30 天 / 超时唤醒或静默结束 |
| 执行 | `create_issue`（创建 Issue 并分配，走普通 Run 队列）或 `run_only`（直接 Run，仅 Autopilot 历史可见） | 在 Issue 上启动普通 Run（带 Wakeup 标签与指令，最多 12,000 bytes）；可静默检查（silent check）合并展示；可 `Wake now` |
| 权限/审计 | 创建者 + owner/admin + collaborators 可管理；Webhook token 仅相关人可见可轮换 | 创建者 + owner/admin 管理；Agent Run 中可用 `multica issue wakeup create` 给自己排下一次唤醒（归属触发的 Member）；每 Issue 最多 32 个开启，每工作区最多 1000 |
| 防失控 | 7 天内 ≥50 次且失败率 ≥90% 自动暂停并通知创建者；Cloud 月度 autopilot run 配额 | 同一 Agent 已有等待 Run 则合并；触发链回环/1 小时内 >12 次自动暂停；Issue done/cancelled 自动关闭所有 Wakeup；run 有 workflow step binding，状态被外部改走后旧 Run 不得推进（409） |

### 3.7 集成与扩展

- **GitHub**：GitHub App OAuth 安装；连接开关（PR sidebar、Agent Git identity 默认 Managed Bot `multica[bot]` / Runtime host 兼容、Co-authored-by、Auto-link PRs、合并后移动状态、PR 卡 CI/mergeability）；分支名或标题含 Issue 标识（忽略大小写）或正文关闭关键词 `Closes/Fixes/Resolves MUL-123` 自动关联；可手动贴 PR URL；PR 卡展示状态/Draft/增删行/文件数/CI/冲突；合并全部关联 PR 后按设置自动移到目标状态（可每 Issue 关闭）；Managed Bot 模式给 Agent 仓库级短期 Token，跨用户/云/无人值守 Run 不允许借用宿主机 `gh` 凭据；相同 prefix 跨工作区不自动关联；自托管需自建 GitHub App 及 6 个环境变量。
- **自建 Git**：Self-host 可连 Forgejo / Gitea / GitLab（per-workspace，实例 URL + Token 加密存储，Webhook URL + secret 生成，PR/MR 自动关联、状态移动、CI 状态）；有私有 CA、私网地址校验、`MULTICA_VCS_INTEGRATION_ENABLED` / `MULTICA_VCS_SECRET_KEY` 开关。
- **IM 渠道**：Feishu/Lark（内置，@Agent 在群/DM 派活，`/issue` 创建）、Slack Bot（DM/频道 @、`/help /issue /new /clear`）、DingTalk、企业微信（仅自托管）、Telegram（私聊/群/话题 `/issue`）、WeChat（iLink 扫码）；每个 Agent 可绑定 Messaging。
- **MCP Server**：见 §1.7；另有 **Connected Apps**（Agent Run 中 `multica app` 可调用的外部应用，按 cred/policy，Cloud 计 app calls 配额）。
- **CLI**：完整命令树（`agent / app / autopilot / chat / doc / inbox / issue / issue-status / label / project / property / quick-action / repo / skill / squad / view / workflow / workspace / daemon / environment / mcp / runtime / attachment / auth / config / login / setup / update / user / version`），支持 `--output json`、`--fields`、`--workspace-id`、`--profile`、stdin/file 输入长文本、`--no-start`、`--dry-run` 等；CLI 同时是 daemon 与 Agent 在 Run 内操作 Issue 的接口（`multica issue wakeup` / `squad activity` / `env start` / `repo checkout`）。

### 3.8 Skills / Squads / 团队 Agent 池

- **Skills**：`SKILL.md` 主文件 ≤1 MiB；支持文件 ≤512 个、总 ≤8 MiB；file 不可命名 `SKILL.md`；本地/URL/`.skill`/zip/runtime 导入；有 hosted source 可 `skill refresh` 刷新（保留 id/绑定/creator，覆盖内容）；超过同名冲突可 stop/overwrite/new name/skip（overwrite 仅 creator）；可 attach 多 Agent，可 disable binding；`$` 在评论/Chat 临时挂载（需双方都有权）；Access（Everyone / Specific members，Cloud Business+）；支持 bundle 下载失败重试、Context receipt 记录写入路径；不自动注册仓库内 `.claude/skills` 等（由各工具自己读）；不支持沙箱/签名审查，导入内容风险自担。
- **Squads**：Leader 必须是 Agent；成员可为 Agent 或 Member；角色描述只作上下文不赋权；Squad instructions 给 Leader 和所有成员 Agent；生成时追加硬编码 Squad Operating Protocol + Roster（含精确 mention markdown）+ Instructions；Leader 每轮必须发一条委派评论 + `multica squad activity` 记录评估，派单轮结束停在 `in_progress`，成员回报再唤醒 Leader（或 Members hand off directly 模式直接传递，限制 3 轮往复/24h 20 次 handoff/成员失败/无下一责任人时回退 Leader）；失败自动恢复有停止条件；Leader/成员 Access 检查继承个人权限；Squad 归档不可恢复，任务转给原 Leader Agent；可导出 `.squad`（SQUAD.md + agents/*.md + skills/）并导入重建。
- **Team Agent Pool**（team-agent-pool 文档）：用于多人共享一台机器/一组 Agent 的模式，核心是 Runtime 共享、Agent Access、Squad/Review handoff 的组合；成员不能靠 admin 绕过 Access。

### 3.9 权限、安全、审计

- 工作区角色 owner/admin/member/guest；邀请邮件 + 通用链接（7/30 天，≤100 人）；Guest 只能访问被分享项目、只读+评论、不能运行/提及 Agent、不能看 Docs/设置/其他项目/Agent/Autopilot/Runtime。
- Private project：仅成员名单可见；Owner/Admin 不在名单也看不到；Agent 运行需要触发人与 Agent owner 都在名单；被移除立即生效并取消未开始 Run；Owner 可 Join 恢复。
- Agent Access（Only me / Entire workspace / Specific people）：Owner/Admin 可管理配置但不能绕过 Access 运行；Agent 可归档/恢复（归档取消未完成 Run）但不可删（历史保留）。
- Tool details 限制、Secret scanning（评论/编辑告警或自动 redact，Agent 写的已知格式 key 一律 mask）、custom_env/MCP 写后不可读与审计、MCP 调用审计 30 天、Audit/Logs、2FA（passkey/authenticator）。
- **不沙箱**：见 §1.8；推荐专用用户/容器/VM；run-scoped token 只绑定该 agent + 该 run；每个 Run 独立 workdir/CODEX_HOME 等只是降低碰撞/污染，不是安全边界。

---

## 4. 本地应用实测观察（只读）

### 4.1 环境与配置

| 项 | 观察值 |
| --- | --- |
| 应用 | `/Applications/Multica.app`（Electron，zh-CN）；内置 CLI `multica 0.19.1`（commit `54933bffa7`，2026-12-30 built） |
| Profile / Server | `desktop-api.multica.ai`（Desktop 托管 daemon，进程 `multica daemon start --foreground --profile desktop-api.multica.ai`） |
| Workspace | `Bayesian-Workflow`（slug `bayesian-workflow`，id `3333ee06-...`，prefix `BAYES`，1 名成员，feature flags `new_project: true`） |
| 绑定仓库 | `https://github.com/math4mad/mario-race-car.git` |
| Daemon | running，托管方式：Multica Desktop；检测到 6 个 runtime：`pi`（online）、`omp`（online）、`opencode`（online）、`traecli`（online）、`antigravity`（online）、`openclaw`（offline）；`dsh` 被 skipped（缺 runtime profile bundle） |
| Agent（1） | `Mika`（emoji 🦄，Chief of Staff 描述），runtime=`pi`，model=`openrouter/openrouter/free`，`max_concurrent_tasks=3`，`visibility=workspace`，`invocation_targets=[workspace]`，`tool_details_visibility=everyone`，skills=[]，status=idle |
| Workflow（2） | `Default`（内置 7 状态，全部 handler=none）；`研发交付`（描述「开发、评审，再经过 QA 完成」，含自定义状态 `qa`(category=in_progress)，但步骤 handler **全部 none**，未配置自动交接） |
| Issue 状态库 | backlog/todo/in_progress/in_review/blocked/qa/done/cancelled（其中 qa 自定义） |
| Autopilot（3） | 「Bug 分诊」`create_issue`，cron `TZ=Asia/Shanghai 0 9 * * 1-5`；「PR review 提醒」`create_issue`，cron `TZ=Asia/Shanghai 0 10 * * 1-5`；「测试」`create_issue` 无 schedule，仅手动 |
| Projects / Squads / Skills / Docs / Quick Actions / Labels / Properties / Views | 均为空（`[]`） |
| Issues（6） | `BAYES-1..5`：2026-10-30 由 Agent `Mika` 创建，状态均 `todo`、均未指派、无评论、无 Run，标题为「Research→Experiment→Chart→Compose workflow (manual audit 5×)」及其 5 个子步骤任务；`BAYES-6`：2026-12-30 由「测试」Autopilot 手动触发创建，状态 `in_review`，assignee=`Mika`，有 1 条 Agent 评论和 1 条 Run |

### 4.2 一次真实 Run 的证据（BAYES-6）

- 触发：`autopilot_origin = { autopilot_title: "测试", trigger_source: "manual" }`，创建 Issue 后分配给 Mika，自动启动 Run。
- 运行：Run `status=completed`，`created_at 10:57:47Z → started_at 10:57:52Z → completed_at 10:59:12Z`（约 85 秒），runtime=`pi`，workdir 位于 `~/multica_workspaces_desktop-api.multica.ai/bayesian-wo-43daa6aef698/bayes-6-c001b6db84b0/workdir`，session 文件 `~/.multica/pi-sessions/20261230T105752...jsonl`。
- 结果：Agent 把 Issue 重命名为「Autopilot 测试运行确认」，状态 `todo → in_progress → in_review`，在评论中说明内容为空、流程已就位；usage 记录 `pi / openrouter/free: input 206,661, output 897`；无 PR。
- 观察：本地已实现从「Autopilot 手动触发 → 建 Issue → 分配 Agent → daemon 领取 → 本地 Pi 执行 → 回写评论/状态/用量/工作目录」的端到端闭环；但工作流 handler 未配置、无 Squad/Skill/Project/Docs，属于验证级使用；`BAYES-1..5` 的旧探索任务未见执行痕迹。

---

## 5. 与本应用（Working Plane Apollo B/S）的差异

### 5.1 一句话定位对比

- **Multica**：面向工程团队的 **coding-agent 执行工作空间**——用 Issue 组织工作，用本地 daemon/runtime 驱动团队已有的 AI 编码 CLI，在真实代码目录/仓库与 PR 上执行并回传结果；强项是「执行环境编排 + Run 可观测 + 状态交接 + 多渠道触发」。
- **本应用**：自托管 B/S 的 **Human + Agent 协作与证据工作平面**——Apollo GraphQL 驱动的 Task Card 是任务与上下文交接单元，强项是「多角色 Team 一次下发 + Memo/Submission/Review/Acceptance 证据闭环 + Human 终审门禁 + 稳定 URI/反链/RAG 知识沉淀 + 多工作区与精细治理」。Agent 执行由服务端 Mastra runtime 调用模型完成，而非驱动本地 coding CLI。

### 5.2 逐项对比表

| 维度 | Multica | 本应用（截至当前分支） | 判断 |
| --- | --- | --- | --- |
| 核心单元 | Issue（+ Project/Squad/Autopilot/Wakeup） | Task Card（+ Proposal/Cycle/Module/Milestone/Initiative） | Multica 更偏 Issue 看板与执行；本应用更偏任务上下文与提案/阶段 |
| 任务状态 | 7 内置 + 可自定义状态，4 生命周期类；按状态 Auto-start；Workflow 可按列配置 handler/指令/路由 | 固定 `open → in_progress → review → completed` 硬状态机；Agent 只能到 review，Human 才能 completed；另有 reviewStatus/Acceptance 独立验收 | 本应用门禁更严格、可审计；Multica 更可配置，适合多步骤流水线 |
| 流程交接 | Workflow「状态即交接」：进入状态自动派人/派 Agent/启动 Run，步骤指令与成功/驳回路由 | Team 角色在 CreateTask 一次写入（plan/worker/reviewer），但无「按状态自动交接」；Automation 支持 task_event/comment_mention/assigned_to_agent/cron/webhook 触发 Run | **可吸纳** Workflow 状态交接，但须保留 Human 终审与证据门禁 |
| Agent 运行位置 | 本地 daemon 调本机 coding CLI（Claude Code/Codex/OpenCode/Pi 等 31 种）；Runtime 是 computer+tool；各自登录与额度 | 服务端 Mastra runtime 调模型/工具，配置多模型/多角色；有 Expert、Memory、RAG、Context Links、KDEC、AgentRun 生命周期/Trace/预算 | 两条路线不同：Multica 强在代码执行与本地环境；本应用强在服务端协作智能与上下文治理 |
| 工作目录/隔离 | 每 Run 独立 workdir；GitHub repo 默认 worktree；本地目录 in_place/worktree；sparse checkout | 有 Project Branch / Merge Request / 项目分支 worktree 对齐提示，但 Run 本身不直接在用户仓库工作 | 可吸纳 Project Resources + Run workdir/worktree 概念（若接本地执行需单独安全提案） |
| 运行中交互 | 评论 Steer（加入当前 Run/结束后新 Run/停止重启/不触发）、排队消息、合并连续评论、Agent 提问选项卡、建议动作 | 有 AgentRunEvent 活动流（thought/action/response/elicitation/error）、waiting_input/Needs Input 回复续跑、`comment_mention`/`assigned_to_agent` 触发；TaskComment @Agent 目前仅通知不自动运行（旧文档注明留待扩展） | 本应用已有事件/Needs Input 基础，可补 Steer/合并/选项卡 |
| 自动化 | Autopilot（cron+webhook、create_issue/run_only、过滤/签名/幂等/限流/重放/自动暂停）+ Issue Wakeup（时间/事件/条件/超时/静默检查，Agent 可自排） | Automations（cron / task_event / webhook + 运行历史）、Webhook v2（HMAC、重试、投递日志、过滤、重放）、Inbox、通知偏好/邮件 | 本应用自动化基础已很强；**缺口是任务级 Wakeup 条件/超时/自排** 与 webhook 入站过滤细节 |
| 评论/讨论 | 富文本块、线程、批注、Resolve、Pin、Deliverables 版本、回复路由、/note、Agent 提问卡、secret scanning | TaskComment 线程/一层回复/软删除/乐观锁/分页、@解析与 Inbox、提及我的；Memo/Submission/Review/Acceptance 与评论分离 | 本应用结构更严谨；可补批注/Resolve/Pin/secret 告警/选项卡/回复触发 |
| Chat / Project Chat | 个人私有 1:1 Chat（多轮 session、Steer/Queue、Wakeup、项目上下文）；Project 内每人私有 Lead Agent + Check-in；IM 渠道 | 有 Chat/runAgent/runPlanAgent/runTeamPipeline（支持 expertId）与项目相关能力；无 Lead Agent 个人私有对话/Check-in/IM 渠道 | 可参考 Lead Agent 私有规划 + Check-in 模式，不必照搬 IM 渠道 |
| Skills | `SKILL.md` + 支持文件包；本地/URL/zip/runtime 导入、从源刷新、多 Agent 共享、`$` 临时挂载、Context receipt | 工作区/项目级 Skills（instructions Markdown + description + enabled + version）；Expert.skillIds 绑定；注入顺序与 12000 字符预算、运行记录保存版本 | 本应用已有 Skill 实体与注入；可升级为 `SKILL.md` 包/支持文件/临时挂载/导入导出 |
| 知识/文档 | Docs（Workspace/Only me、文件夹、版本、评论、可选实时协同、从文档建 Issue）；Workspace Context；项目 Overview 进入每次 Run | Documents（模板/嵌套/版本 diff/恢复/评论/公开只读页/导出）、Research/Stage/References/Retro、RAG(LightRAG)、Context Links/反链、稳定 URI、KDEC、Project Config 导出导入 | 本应用知识/证据治理更丰富；可补文档划词评论、从文档建任务、实时协同（P2） |
| 审批/验收 | 状态 `in_review` + Workflow 交接 + PR 合并；Agent 可自行改状态；无独立验收记录实体 | Memo/Submission 证据门禁 + TaskAcceptance（approved/changes_requested + evidence/commit）+ reviewStatus + Human-only completed | 本应用更严格，是差异化优势，不应削弱 |
| 权限/多用户 | Workspace owner/admin/member/guest；Private project 名单；Agent/Skill 独立 Access；云版按套餐 gate | 多工作区隔离、项目角色 admin/contributor/commenter/guest、Agent Token 7 Scope + allowedProjectIds/readOnly、月度预算、审计日志/导出/转发、敏感扫描、Outbox 邮件 | 各有侧重；本应用项目角色/审计/Token 治理已较完整 |
| 执行集成 | GitHub App / 自建 GitLab/Gitea/Forgejo PR 关联、CI/mergeability、合并自动改状态、Managed Bot token、Environments（dev server）、31 CLI providers、MCP OAuth 2.1 | GitHub PR/commit/branch 仅作为 Submission 链接字段与 Merge Request 流程；无自动 PR 事件闭环；无 dev server 预览管理；MCP 为本地 Apollo MCP + 远程 `/mcp` + Agent Token | 若做代码交付闭环，PR 事件联动与 dev preview 价值高 |
| 计费/成本 | Workspace/Runtime/Issue 多级 Analytics、模型价目表、配额、Cloud 订阅 | 用量账本（月度 token/cost/预算软上限 + 告警）、usageSummary/Breakdown/Series/Calls/CSV、Settings 用量与成本 | 本应用已有账本；可补单任务 Run 时间线与失败分类分析 |
| 技术栈/部署 | Go + PostgreSQL + Next.js + Electron + Expo；Docker/Helm；source-available | Node/TS Apollo Server + Apollo Client + GraphQL Subscriptions + Redis 可选；React/Vite；Docker；Apache 2.0 | 不照搬；本应用保持 GraphQL B/S 主体更符合定位 |
| 终端形态 | Web/Desktop(内置 daemon)/iOS/CLI/MCP | Web B/S（+ 可选 TinyJS 桌面壳）、MCP/CLI 脚本（project-config） | Multica 客户端覆盖面更广 |

### 5.3 各自的核心优势（避免错位竞争）

- **Multica 真正领先且难短期复制的**：
  1. 本地 daemon + 多 coding CLI provider 适配层（31 种工具，含会话续用、Steer、Skills 注入、MCP 合并、quota 读取）；
  2. 每 Run 工作目录/git worktree 隔离、sparse checkout、本地目录双模式；
  3. Environments（dev server 自动检测/声明/预览/日志）；
  4. GitHub/GitLab 事件到 Issue 状态的自动闭环（PR 自动关联、CI、merge 自动 done）；
  5. Workflow 状态交接产品化 + Squad Leader 路由 + Issue Wakeup 条件引擎；
  6. Desktop/Mobile/IM 渠道/实时协同文档等体验层。
- **本应用真正领先且应坚持的**：
  1. **证据链与验收门禁**：Memo/Submission/Review/Acceptance 与评论分离、进入 review 必须有本轮证据、Agent 不能 completed、独立验收字段；KDEC 决策证据卡；
  2. **Task Card 一次下发 Team 角色** + 多角色（plan/worker/reviewer）流水线配置；
  3. **Proposal / Research / Stage / References / Retro / Context Links / 稳定 workingplane:// URI / 反链 / RAG** 的知识与上下文治理；
  4. **多工作区隔离、项目分支/Merge Request、项目角色/访客、Agent Token Scope/项目限制/只读 MCP、每月预算、审计日志/导出/转发、敏感数据扫描、配置即代码、Intake、Time Tracking、Cycles/Modules/自定义字段/里程碑/健康更新**；
  5. GraphQL-first 的 API/订阅/客户端一体，适合 B/S 多用户协作与二次开发。
- **两者共同点（说明本应用已覆盖不少）**：共享看板/Issue/任务、Agent 可指派、@提及、评论/Inbox/订阅、Skills、Automations（cron/webhook/task event）、Saved Views、自定义字段、Docs 版本/评论、MCP、Webhook HMAC + 重试、审计、多语言/i18n 方向、多工作区、自托管。

### 5.4 容易误判的「同名不同义」

1. **@提及 Agent**：Multica 是执行触发器（创建 Run），本应用当前主要是通知（`comment_mention` 已有 Automation 触发器但需规则配置），语义不同。
2. **Skill**：Multica 是带支持文件的 `SKILL.md` 包并被 daemon 写入磁盘（Context receipt），本应用是 instructions + description 绑定到 Expert 注入 prompt。
3. **Automation vs Autopilot/Wakeup**：Multica 把「周期性新建工作」和「回到同一 Issue」拆成两个实体；本应用 Automations 已覆盖前者的主要形态（cron/task_event/webhook），后者需新概念。
4. **Workflow**：Multica 是「状态列 + handler + 指令 + 路由」的交接配置；本应用 Workflow 目前主要是固定状态机与配置包中的状态展示映射/项目设置。
5. **Runtime**：Multica Runtime = 电脑 + coding CLI；本应用没有对应实体，Agent 是服务端 Expert/角色 + 模型配置。
6. **Squad vs Team**：Multica Squad 是 Leader Agent 动态路由；本应用 Team 是任务卡上静态角色清单，由服务端 pipeline 编排。
7. **Docs**：Multica 面向多人实时/离线编辑与 Agent 协作；本应用 Documents 更偏版本化 Markdown + 公开只读分享与导出。
8. **Chat**：Multica 是与外部 coding agent 工具的私有对话（复用 CLI session）；本应用 Chat 是服务端 Agent 对话。

---

## 6. 可借鉴的地方（按优先级）

> 原则：优先吸收与「Human + Agent 协作、证据闭环、B/S GraphQL」定位一致的模式；不破坏现有硬门禁；不作为对 Multica 架构/产品的整体照搬。

### P0（低成本、高价值、与现有模型契合）

| # | 借鉴项 | Multica 做法 | 在本应用落地建议 | 边界/风险 |
| --- | --- | --- | --- | --- |
| P0-1 | **任务级 Wakeup（定时/事件/条件唤醒）** | Issue Wakeup：时间（at/interval/cron+时区）、评论/字段变化/Run 结束/子任务完成/PR CI·合并/其他 Issue 状态/25 原始事件；支持 wait up to + timeout wake/end、repeat、silent check、Wake now、Agent 自排、回环保护（12/h、32/issue、1000/workspace） | 新增 `TaskWakeup` 实体挂在 Task 上（字段：taskId、condition(type+filter)、instruction、agentId/delegate、expiresAt、maxFires、onTimeout、status、nextFireAt、source）；复用现有 task events/subscriptions/Inbox/Automation 引擎；Agent Token 可经 MCP 创建自己触发的 wakeup；与 `comment_mention`/`assigned_to_agent` 触发器打通 | 复用现有 `Automations` 时避免两套调度重复；必须做循环检测与配额；唤醒 Run 需走现有 Agent 安全校验/预算/证据规则；不能让 Agent 借 wakeup 绕过 review→completed |
| P0-2 | **Workflow 状态交接（受控版）** | 项目 Workflow 每状态配置 hand to（Agent/Squad/Member/Lead）+ 步骤指令 + 成功/驳回路由；进入即交接并启动 Run | 在 ProjectWorkflowSettings 扩展 `statusHandlers`（状态 → { role/delegate/expertId、instructions、onDoneStatus、onRejectStatus }）；任务状态变化到带 handler 的状态且非终态时自动创建 Run/分派；兼容现有 `open→in_progress→review→completed` 与证据门禁：Agent 步骤只能进入 review 前生成证据，`completed` 仍只允许 Human/Acceptance 通过；保留「手动改状态不触发」与 `--no-start` 等价开关 | 不要让 handler 直接跳过 `EVIDENCE_REQUIRED`；防止状态来回自动触发死循环（记录 step binding/版本、幂等、限制次数）；配置 UI/校验/审计需跟进 |
| P0-3 | **运行中 Steering + 评论合并 + Agent 选项提问** | 评论可选 Add to current run / Start after this run / Stop and start over / Won't start；连续评论合并进等待 Run；Agent 提问卡（选项/推荐/Other/备注/回答启动 Agent）；/note 不触发；回复自动路由 | 在 TaskDetail 的 Agent 运行中评论框增加投递选项（join current run / queue follow-up / stop-and-restart / no-trigger）；服务端把 join 消息注入当前 AgentRun 事件队列并在下一 step 前读取（需要 runtime 支持安全注入）；`comment_mention` 自动触发与队列合并去重；为 `requestAgentInput` 增加结构化选项（elicitation 已有事件类型）渲染成选项卡并回填 `submitAgentInput` | 需要 runtime 工具循环配合（Mastra 中间件注入）；避免无限队列/丢失消息；权限与 private 可见性、审计与脱敏；明确与 `/note` 等价语法 |
| P0-4 | **Project Resources + 每 Run 独立工作目录/分支** | Project Resources = Git 仓库 URL+ref / 某台电脑本地目录（in_place/worktree）；每 Run 独立 workdir；写入 `.multica/project/resources.json` 注入上下文；Sparse checkout | 在 Project 上增加 `resources`（repoUrl、ref、branchHint、worktree 偏好、路径映射）；Run 上下文装配时注入 `project.resources` 与相关分支/工作区信息；若暂不接本地 CLI，可作为 `taskAgentPrompt`/项目文档/Agent run 的上下文依据，并在 Project Branch 上生成 worktree 建议；为后续「外部 runtime/本地 daemon」预留接口 | 本地目录执行会引入巨大安全面（Multica 明确不沙箱）；本应用当前是服务端 run，不应在服务端直接操作用户仓库；先做「资源声明 + 上下文注入 + 只读/建议」再评估执行 |
| P0-5 | **Run 可观测性补齐：transcript / 失败分类 / 重试策略 / 单任务成本** | Execution log 侧边栏、View transcript（流式、新→旧）、失败码表、仅瞬时故障自动重试、Switch agent(queued)、Retry/`--fresh`、Restrict tool details、Issue Runs 对话框（Spent/Tokens/时间/按 Agent/模型） | 在已有 AgentRunEvent/lifecycle/Trace/用量账本基础上：TaskDetail 增加 Run 时间线（trigger source、agent、lifecycle、耗时、tokens/cost、错误码、重试按钮、transcript 查看、Copy）；补全失败分类枚举与前端错误码说明；为 Run 记录 `triggerSource` 与 `attempt/maxAttempts`；增加 `restrictToolDetails`/工具输出脱敏开关；单任务成本聚合已有 usageCall 可按 taskId/runId 汇总 | 与现有 Mastra trace/observability 融合，避免重复 UI；transcript 可能泄露代码/密钥，需脱敏与权限控制；自动重试仅限瞬时故障并限次 |

### P1（中价值，等 P0 稳定后做）

| # | 借鉴项 | 建议摘要 |
| --- | --- | --- |
| P1-1 | **Squad Leader 路由模式** | 在现有 Task `team` + `runTeamPipeline` 上增加「Leader 动态分派」：Leader 先接单，用结构化评论 @ 成员，记录评估；成员回报后唤醒 Leader；限制往返轮次/24h handoff 数；与 Team 静态角色互为补充（静态角色=流程固定，Squad=动态选人）；注意 Team 角色是任务级，Squad 是工作区级，需统一概念或明确分层 |
| P1-2 | **Quick Actions** | 工作区/个人保存「Prompt + 目标 Expert/角色（或 No target）+ 可见性」，在任务评论框 `/` 或侧栏按钮一键发送（发评论并可选触发 Run）；支持 CLI/MCP 与 dry-run；复用 TaskComment + Agent 触发，落地成本低、体验收益大 |
| P1-3 | **Skill 包化与临时挂载** | 把现有 Skill 的 `instructions` 升级兼容 `SKILL.md` + 支持文件（限额、校验、打包导入导出、URL 导入/刷新、从 Expert/文件复制）；评论/Chat 中 `$skill` 单次挂载（记录 run skillIds/versions 已有）；Run 记录 Context receipt（注入/截断情况）；明确安全警告（导入不受信任内容） |
| P1-4 | **PR / CI 自动联动增强** | 在现有 Submission PR/commit/branch 与 Merge Request 上：task 编号/标题约定自动关联 PR；接收 GitHub/GitLab webhook 更新 PR 状态/CI/冲突；全部关联 PR 合并后按项目设置自动流转状态（可单任务关闭）；review 前展示 CI 摘要；可沿用 Webhook v2 的 HMAC/幂等/重试/投递日志基础设施 |
| P1-5 | **评论协作体验补齐** | 划词引用/批注到回复、线程 Resolve（可标记解决回复）、Pin（`pinnedComments` 供 Agent 读取）、回复自动路由到对应 Agent/评论者、`/note` 不触发 Agent、连续评论合并到等待 Run、评论 secret warning/redact（复用敏感扫描规则）；对 Agent 写出的 key 做 mask |
| P1-6 | **任务/文档互建** | 从 Document 的 checklist 或选中文本一键创建 Task 并保留回链（本应用已有 Documents 与 Context Links/反链，可复用）；从 Task 评论生成子任务并携带上下文快照（与 Proposal/父子任务结合） |
| P1-7 | **Environments / 预览链接（谨慎）** | 为项目/任务声明可启动的预览服务（start/stop/ready/ttl/port 变量/日志），在任务详情展示状态与链接；但本应用是 B/S 多用户，若无本地 daemon 只能在受控执行节点/容器运行，需安全评审后再做；可先做「声明文件解析 + 只读展示/本地开发脚本约定」 |
| P1-8 | **Project Lead Agent + 私有 Check-in（可选）** | 参考「Project 共享 Overview/Issues/Resources + 每个成员私有 Lead Agent 对话 + 可选周期 Check-in」，给现有 Project Chat/Agent 加项目上下文注入、私有会话隔离、Check-in 计划与「改项目/建任务前需确认」；需评估与本应用多用户共享项目模型的边界（不要把私有对话误解为团队上下文） |

### P2（方向性/高成本，先立提案再评估）

1. **本地 coding CLI 执行 daemon（External Runtime）**：若产品要做「像 Multica 一样驱动 Claude Code / Codex / OpenCode 在用户机器工作」，需要独立 Proposal：安全模型（专用用户/容器/VM、run-scoped token、不信任宿主机目录）、provider 适配层（31 种 CLI 的启动/流式事件/取消/会话续用/skills 注入/MCP 合并）、worktree/资源管理、daemon 部署/升级/心跳与离线队列、Environments。**不建议在现有 B/S 服务端进程内直接执行用户命令。**
2. **实时协同文档（CRDT/live co-editing）+ 移动端/桌面端体验**：成本高，需单独评估。
3. **多 IM 渠道接入（Slack/Lark/DingTalk/企业微信/Telegram/WeChat）**：可先观察需求，优先做通用 Webhook/API 与快捷入口。
4. **Runtime Quota 展示**：若未来接本地 CLI，可展示 Claude Code/Codex 等剩余额度；当前服务端模型可用现有用量账本表达。
5. **主题商店、快捷键自定义、2FA、移动端** 等体验项。

### 6.1 不建议照搬

1. **不要削弱现有证据门禁与 Human 终审**：Multica Agent 可自由改状态、`in_review` 也可被 Agent 流转；本应用「进入 review 必须有 Memo/Submission、Agent 不能 completed、独立 TaskAcceptance」是更严谨的差异化能力，流程自动化必须服从它。
2. **不要在服务端无隔离地执行本地命令/直接改用户仓库**：Multica 自己文档也明确「不沙箱，边界是 daemon 用户」。本应用若引入执行层，必须容器/VM/专用用户/run-scoped token 与权限/审计先行。
3. **不要整体替换技术栈**：Go+Postgres+Next.js+Electron+Expo 是 Multica 的形态选择；本应用 GraphQL/Apollo B/S + 现有模块化领域更适合继续演进。
4. **不要重复造已覆盖功能**：Comments、Skills、Automations、Inbox、Webhook v2、Saved Views、Custom Fields、Documents、Intake、Time Tracking、Project Roles、Audit/Sensitive Scan、Config-as-Code 已落地；优先补缺口（Wakeup、状态交接、Steer、transcript/失败分类、资源上下文）。
5. **不要引入过多平行概念**：Multica 有 Issue/Project/Workflow/Squad/Autopilot/Wakeup/Quick Action/Chat 等；本应用已有 Task/Proposal/Team/Automation/Cycle/Module/Milestone/Initiative/Inbox/Quick… 应做减法与清晰分层，避免用户/Agent 认知过载。

---

## 7. 结论与下一步建议（待 Human 同意）

1. **本次调研结论**：Multica 是成熟度较高的「coding-agent 执行工作空间」，最值得学的不是 UI 或技术栈，而是 **任务级唤醒（Wakeup）、状态交接 Workflow、运行中 Steering/结构化提问、每 Run 资源与工作目录隔离、Run 可观测/失败分类/成本视图** 这五个模式；其本地 coding CLI daemon 与 31 provider 适配是战略选项，不宜顺手做。
2. **建议下一步（按顺序，每步等 Human 确认）**：
   - Step 1（P0-2）：评估并设计 **Workflow 状态交接（受控版）**，与现有状态机/证据门禁对齐（先写提案/评估，不动代码）。
   - Step 2（P0-1）：设计 **TaskWakeup（任务级定时/事件/条件唤醒）**，明确与现有 Automations 的分工、限额、回环保护。
   - Step 3（P0-3）：评估 **运行中 Steering / 评论合并 / 结构化选项提问** 对 Mastra runtime 与 AgentRun 事件流的最小改造。
   - Step 4（P0-5/P0-4）：补 **Run 可观测性** 与 **Project Resources 上下文注入**（不涉及本地执行安全面）。
   - Step 5（P1-2/P1-3）：Quick Actions 与 Skills 包化/临时挂载，可做成独立小切片。
3. **终止/不进入建议**：本地 daemon 驱动 31 种 coding CLI、Environments 进程管理、实时协同文档等，若没有明确的产品方向与安全投入，建议保持「观察，不进入实现」。

---

## 8. 证据索引

### 8.1 官方文档（URL）

- 文档索引：<https://www.multica.ai/docs/llms.txt>；全文：<https://www.multica.ai/docs/llms-full.txt>
- 核心概念：<https://www.multica.ai/docs/concepts>；运行路径：<https://www.multica.ai/docs/how-multica-works>
- Issues：<https://www.multica.ai/docs/issues>；Projects：<https://www.multica.ai/docs/projects>；Workflow：<https://www.multica.ai/docs/workflows>；Resources：<https://www.multica.ai/docs/project-resources>
- Agents：<https://www.multica.ai/docs/agents>；创建配置：<https://www.multica.ai/docs/agents-create>；Skills：<https://www.multica.ai/docs/skills>；Squads：<https://www.multica.ai/docs/squads>
- 触发/指派/提及：<https://www.multica.ai/docs/triggering-agents>、<https://www.multica.ai/docs/assigning-issues>、<https://www.multica.ai/docs/mentioning-agents>
- 评论：<https://www.multica.ai/docs/comments>；Quick Actions：<https://www.multica.ai/docs/quick-actions>；Chat：<https://www.multica.ai/docs/chat>；Inbox：<https://www.multica.ai/docs/inbox>
- Runs：<https://www.multica.ai/docs/tasks>；Daemon/Runtime：<https://www.multica.ai/docs/daemon-runtimes>；Environments：<https://www.multica.ai/docs/environments>；Providers：<https://www.multica.ai/docs/providers>
- Autopilots：<https://www.multica.ai/docs/autopilots>；Wakeups：<https://www.multica.ai/docs/issue-wakeups>
- GitHub：<https://www.multica.ai/docs/github-integration>；自建 Git：<https://www.multica.ai/docs/vcs-integration>；MCP：<https://www.multica.ai/docs/multica-mcp>；CLI：<https://www.multica.ai/docs/cli>
- Security：<https://www.multica.ai/docs/security-model>；Architecture：<https://www.multica.ai/docs/developers/architecture>；Analytics：<https://www.multica.ai/docs/analytics>；Billing：<https://www.multica.ai/docs/billing>；Members：<https://www.multica.ai/docs/members-roles>；Workspace Docs：<https://www.multica.ai/docs/workspace-docs>
- Compare：<https://www.multica.ai/docs/compare/linear-jira>、<https://www.multica.ai/docs/compare/openhands-devin-factory>、<https://www.multica.ai/docs/compare/worktree-managers>
- 源码：<https://github.com/multica-ai/multica>

### 8.2 本地只读命令（结果见 §4）

- `multica version` → `0.19.1 (commit: 54933bffa7, built: 2026-12-30T10:01:50Z)`
- `multica --profile desktop-api.multica.ai daemon status` → running (pid 21003)，Agents detected: antigravity, traecli, opencode, pi, omp, dsh(skipped)
- `MULTICA_WORKSPACE_ID=3333ee06-f9bd-4c87-b3aa-43daa6aef698 multica --profile desktop-api.multica.ai ...`：`workspace get` / `agent list --output json` / `runtime list --output json` / `workflow list --output json` / `autopilot list --output json` / `issue list --limit 100 --output json` / `issue get BAYES-6 --output json` / `issue comment list BAYES-6 --output json` / `issue runs BAYES-6 --output json`
- 关键实证：BAYES-6 的 `issue runs` 返回 `status=completed`、`agent_id=68c340a1... (Mika)`、`runtime_id=0a005470... (pi)`、`usage=[{model: openrouter/free, input_tokens: 206661, output_tokens: 897}]`、`work_dir=~/multica_workspaces_desktop-api.multica.ai/bayesian-wo-43daa6aef698/bayes-6-c001b6db84b0/workdir`、`result.session_id=~/.multica/pi-sessions/20261230T105752...jsonl`。

### 8.3 本应用核对文档

- `README.md`（逐条特性：Agent 运行生命周期、专家/记忆/上下文链接、Inbox、Task 委派、Linear P1 吸纳、TaskComment、RAG、Webhook v2、Cycles/Modules/自定义字段、Skills、活动流/预算、配置即代码、Intake、Time Tracking、Project Roles、审计日志、Documents 增强、指标/交互/敏感扫描/审计转发/通知偏好/Initiative/分享链接）
- `docs/agent-run-lifecycle.md`、`docs/skills.md`、`docs/task-comments.md`、`docs/agent-activity-budgets.md`、`docs/linear-p1.md`、`docs/project-roles.md`、`docs/custom-fields.md`、`docs/webhooks.md`
- 仓库当前分支与最近提交（仅作基线说明，不改动代码）
