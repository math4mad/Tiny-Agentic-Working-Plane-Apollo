# Mira App 功能调研报告

> 日期：2026-12-26
> 对应任务：`13551154-5366-4bc3-9060-c9de3c7b8565`（对 Mira app 功能做调研）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/13551154-5366-4bc3-9060-c9de3c7b8565`
> 调研对象：Mira（原 Mirasim，Mirasim, Inc.）桌面端本机安装版 `0.0.928`，以及官网 `mira.pro` 的文档、对比页、模型价格页
> 目的：调研 Mira 的架构、外部模型调用、独有特点与卖点、上下文组织方式、Bot 专家实例化方法及其他功能，并对照本应用 **Working Plane（Apollo B/S 重构版）** 比较异同
> 调研方式：官网文档（`mira.pro/llms-full.txt` 与中文页面交叉核对）+ 本机已打开 Mira.app 的 computer use 实际浏览（通过 Mira 自带窗口语义命令 `ui-cli place.open / click / dom / screenshot` 逐页查看）+ 只读检查本机 `~/.mirasim` 数据布局、`app.asar` 包结构、本机主机状态与 usage ledger（未记录任何 token/密钥）

## 1. 结论摘要

1. **Mira 是"本地优先的桌面 Agent 工作台 + 可选的云端/多人空间"，不是纯 Web 应用**。它把 11 个**原版编程 Agent CLI**（Claude Code、Codex、DeepSeek Harness、Kimi Code、Qwen Code、OpenCode、Antigravity、Grok Build、Pi、ZCode、MiniMax Code）包在 Electron 工作台和本机 Node Host 里，每个会话是独立的 Agent 进程/转写/队列；再叠加 Chat 频道、助手（Assistant）、事项、资料库、自动化、团队空间与云端 Host。
2. **架构上是"多 Space（Host）"模型**：每台电脑/每个云端空间都是一个 Host，由本地 `server-main.cjs`（约 20.7 MB 单文件包）提供 HTTP + WebSocket Host 协议（UI 称作 atoms/frames），监听 `127.0.0.1:4970`（另有内部端口 4961–4963）；桌面渲染器只做 UI，经本地 Host 驱动 Agent 子进程与文件系统。手机通过 `mirachannel` 配对直连，平台额度/云空间才经过 `relay.mirasim.ai`。
3. **外部模型调用最灵活的部分是"三种付费/凭证路线 + 每会话可选模型"**：① Agent 自己的订阅账号；② 用户自备 API Key / OpenAI 兼容端点 / 本地 Ollama·mlx-lm；③ Mira 平台额度（Personal / Space credit，1 credit ≈ $1 官方 API 价，按模型倍率计费，主打"一份余额通吃全模型、最高 5 倍用量"）。三者每会话可切换，互不静默回退；另有账号池自动切换、配额探测、逐次调用账本与 CSV 导出。
4. **Mira 的核心卖点不是"再做一个聊天壳"，而是"多 Agent 并行 + 调度层 + 团队空间"**：Mira Bot 负责分活与提醒，助手是"有名有职责的 Agent 配置"，事项/目标承接团队工作；配合 11 个原版 Agent、Git worktree 隔离、跨会话 @ 通信、技能/MCP、Computer Use、35 平台实时公开数据（Social data）、Space Apps、发布与付费加入、手机端、只读导入 T3 Code/Orca/Conductor 历史等。
5. **上下文组织方式是"真实文件 + 追加式事件日志 + 稳定地址"**：项目文件保持在工作区文件夹的普通文件里；Host 状态在 `~/.mirasim`，工作区共享配置在 `<workspace>/.mirasim`。聊天是 `rooms/<room>/log/*.jsonl` 追加日志，消息地址 `room#seq`，线程 `thread:<root seq>`；会话用 `mirasim://session/<agent>/<id>`；每个助手有独立 Notes（Background / Lessons / Done）；Library 的文档/多维表格用 `group` 归类、用引用字段关联 member/assistant/item/session/chat/doc/workspace/folder/file/url。关联不是单一外键，而是通过 `@`、卡片、`link`/`report`/`deliver_artifact`、引用字段、深链与助手的 ` · room#seq` 出处行显式建立。
6. **Bot 专家实例化 = "选一个原版 Agent CLI + 模型 + 推理强度 + 一句话职责 + 工作区 + 工具/技能/MCP + 额度来源 + 给谁用 + 可调用的其他助手"**，保存成命名助手（`assistants.json`）。创建入口有三处：Members › 新建助手、助手市场（本机看到 8 个助手团 / 19 个助手）、直接在聊天里让 Mira Bot 创建。助手被调用时不直接干活，而是派发一个**独立任务会话**；助手之间不私下传话，也不允许互相直接调用，统一走 Mira Bot / 事项路由。Mira Bot 本身是内置预置助手 `ai-matrix`（本机为 Pi + `opencode-go/deepseek-v4.1-flash`，effort high）。
7. **与本应用 Working Plane（Apollo B/S 重构版）比较**：
   - **相同点**：都是"Human + Agent 协作平面"，都以任务/会话为工作单元，都支持多用户、多工作区、Agent 角色/团队、工具调用与内容沉淀；都强调工作区隔离与可审计。
   - **最大结构差异**：Mira 是 **桌面优先 + 原版 Agent CLI 运行时 + 本地 Host 协议 + 可选云**；Working Plane 是 **浏览器/服务器（B/S）+ Apollo GraphQL + 服务端内嵌 Mastra Agent Runtime + 文件存储**。Mira 的 Agent 能力来自"编排现成 CLI"，Working Plane 的 Agent 能力来自"服务端自己的角色模板与 Mastra loop + 外部 Agent 经 MCP 接入"。
   - **Mira 明显更强的点**：Agent 生态广度（11 个原版 CLI）、模型/计费/账号管理、并行会话与 worktree 体验、Chat + 助手 + 事项 + 目标 + 自动化 + 移动端/云端的完整闭环、真实文件与深链组织、扩展市场（技能/MCP/连接器）、发布与多人协作。
   - **Working Plane 已有差异化/更强点**：标准 B/S 多租户部署（单端口、Docker、Redis PubSub、可自托管在任意服务器）、以 Task Card + Team 配置一次性交接、Proposal 聚合进度、Memo/Submission/Review 评审闭环、Research/Stage 知识沉淀、Agent API Token 7 Scope、Apollo MCP Server 与 `/agent-mcp` 双通道、实例治理/审计/Fleet 吊销；模型配置集中在服务端 `config.yml`，浏览器不接触密钥。
   - **可借鉴的优先项**：P0 服务端运行可观测性/调用账本与模型成本视图；P1 持久化"专家/助手"配置与独立记忆；P2 会话级队列/中断/分支与 Git worktree 隔离、上下文链接图（稳定 URI + 引用/反链）、移动端/远程访问。

---

## 2. Mira 的产品定位与架构

### 2.1 三层产品结构

官网文档把 Mira 分为三层：

| 层 | 形态 | 说明 |
| --- | --- | --- |
| Workbench（本地，免费） | macOS / Windows / Linux 桌面应用 | 多 Agent 并行、分屏/分组、文件/Git/终端/产物、工作流与自动化；本机使用免费，可绑定自己的订阅、API Key 或本地模型；本机协作空间最多免费 3 人 |
| Team（团队） | 团队空间（云空间，或"把自己的电脑设为协作空间"） | 频道、线程、会话评论、产物批注、按人归属；角色 owner / admin / collaborator / observer；免费本机协作空间 3 人（含 owner），付费云空间 5 个协作席位 + 最多 100 观察者，可加席位 |
| Cloud（付费） | 托管 Linux / Apple silicon macOS 空间 | 合上电脑 Agent 仍运行；规格从 $49/月 Basic（2C/4G/30G）到 $249/月 Pro（macOS 10 核/16G）；大陆/港澳不可用，香港可用 |

### 2.2 本机实际架构（实测）

本机运行状态：

- 进程：`/Applications/Mira.app/Contents/MacOS/Mira`（Electron 主进程）+ 多个 `Mira Helper`（GPU / network / renderer）。
- 主进程拉起本地 Host：`/Applications/Mira.app/Contents/MacOS/Mira --max-old-space-size=4096 /Applications/Mira.app/Contents/Resources/server.cjs serve --port 4970`。
- `server.cjs` 只是启用 V8 compile cache 的加载器，真正服务在 `server-main.cjs`（约 20.7 MB 单文件包）。
- 监听端口：`127.0.0.1:4970`（Host HTTP + WS）以及 `4961/4962/4963`（内部服务；文档中程序调用模型的空间 API 为 `http://127.0.0.1:4963/v1`）。
- 桌面壳 `app.asar` 约 42.5 MB、662 个文件：`dist/main.cjs`（1.2 MB）、`dist/preload.cjs`、`dist/renderer/*`（React 渲染产物与资源）、`package.json`（`@mirasim/desktop`）；应用版本 `0.0.928`，Identifier `ai.mirasim.app`，URL Scheme `mirasim`。
- 本地 HTTP 根路径返回"本机运行中，请到 mira.pro/spaces 打开"；`/api/health` 返回 `{ok:true,name:"mirasim",version:"0.0.928",uptime,pid,instance,parentPid}`。
- 本机 CLI：`~/.mirasim/bin/mirasim`（由 Host 每次启动重写，自带 `ELECTRON_RUN_AS_NODE=1`，不强改 `PATH`），提供 `doctor`、`login`、`serve`、`ui-cli`、`chat`、`publish`、`ssh` 等命令。
- 本地鉴权：`~/.mirasim/run/local-4970.token` 为本地访问令牌；`~/.mirasim/setting.json` 为 Host 设置（含凭证，权限 0600，`secrets.encrypted=true`）。

**本机 Mira 拓扑（文字版）**：

```text
Electron 渲染器（React 工作台：消息/会话/事项/资料库/工作区/成员/自动化/设置）
   │  语义 UI 命令 / Host 协议（HTTP + WS 127.0.0.1:4970）
   ▼
本地 Host（server-main.cjs，ELECTRON_RUN_AS_NODE）
   ├── 会话与轮次管理：每个 Session 启动一个原版 Agent CLI 子进程（cwd=工作区或 worktree）
   ├── 本地文件读写 / Git / 终端(pty, node-pty) / 附件 / 搜索(ripgrep)
   ├── Chat 日志（~/.mirasim/chat，JSONL + sha256 blobs）、事项/目标、助手调度
   ├── Library 文档/多维表格（~/.mirasim/docs）、Session 记录（~/.mirasim/sessions）
   ├── 本地 usage ledger（traffic）与 diagnostics；内置 mirasim MCP server 注入每个 Agent 会话
   └── 可选对外：mirachannel 手机配对（node-datachannel）、relay.mirasim.ai（平台额度/云空间/协作）
```

**关键架构判断**：

- **本地优先（local-first）**：工作区代码、聊天、会话记录、文档、技能都以普通文件形式留在本机；不使用 Mira 平台额度/云空间时，模型请求直连用户选择的提供商（或本地 Ollama/mlx-lm），不经过 Mira 服务器。
- **Host 协议驱动 UI**：`ui-cli` 能列出并执行渲染器的语义 UI 命令（`place.open`、`settings.open`、`chat.open`、`screenshot`、`dom`、`click`、`read` 等），说明桌面 UI 与 CLI/手机共用同一套 Host 协议；本次调研即用这套窗口语义命令浏览成员、事项、资料库、工作区、自动化与新建助手表单。
- **一个 Host = 一个 Space**：Space 菜单里可切换本机、云空间、别人的电脑（通过配对/空间组网）；切 Space 不是迁移，手机配对与定时任务留在原 Host。
- **Agent 是外部进程**：Mira 不重写模型调用循环来"模拟"Claude Code/Codex，而是直接运行原版 CLI，Mira 负责会话/队列/转写/权限提问/工具注入/上下文承载；这也是它能持续跟进各 CLI 新能力的原因。
- **平台侧只在需要时介入**：平台模型额度、云空间、托管协作和发布走 Mira 服务器/relay；本机自带账号模式可完全离线于平台额度体系（但登录/更新等仍可联网）。

### 2.3 多用户与权限（官方文档）

- 角色四类：**Owner**（创建者/电脑所有者，唯一可任命 admin，不可降级/移除）、**Admin**（协作席位，可更新 Mira、安装 Agent、配置模型、加人、移动 collaborator/observer）、**Collaborator**（使用工作区/会话/终端，不能改凭证/模型/Agent/设置）、**Observer**（可看会话/文件/成员/聊天，不能 @ 助手、发起/驱动会话、开终端或改文件，可申请转 collaborator）。
- 邀请：邮箱/邀请链接/审批；角色变更 15 秒内到达已打开窗口；移除立即断开该成员所有窗口；有 Access history；所有权可转移；可开启付费加入（Publishing）。
- **按工作区权限（Per-workspace permissions）**：云空间与 Plus 自托管支持；每个工作区维护成员列表，Collaborator 只能看到/运行被授权工作区；macOS 用 Seatbelt、Linux 用 bubblewrap/socat/setpriv 沙箱；嵌套工作区按最内层真实路径判定；限制工作区外的主机目录/`~/.mirasim`/其他会话；另有工作区成员与项目频道同步。
- **额度与账号共享**：空间可共享 Space credit、共享 API Key（成员看不到 key/endpoint）、共享登录账号池（可设 Exclusive 给特定成员）、每成员可切自己的额度来源；成员可把个人额度转入空间额度（≥50，不可转回）。
- **Git/AWS 以个人身份执行**：每个成员连自己的 GitHub/GitLab/Gitee；团队空间里 clone/pull/push 按发起人身份执行；AWS 通过每人的 External ID + `sts:SourceIdentity` 临时凭证，不写入空间环境变量。
- **实例/团队空间限制**：云空间与平台模型额度对大陆/澳门网络不可用（本地自带账号/API Key 仍可用）。

### 2.4 数据与隐私边界（官方文档 + 本机核对）

- 本地自带账号 / API Key / 本地模型：代码与聊天是磁盘上的普通文件，请求直连所选提供商（或本地推理），不经 Mira 平台 relay，不用于模型训练口径；本地 usage ledger 只记元数据（模型、路由、状态、延迟、token 数），不记消息正文。
- 平台额度（Personal/Space credit）与托管云空间：经 Mira relay / 托管环境；离线关闭记录可用 `MIRASIM_RECORD=0` 或 `~/.mirasim/capture.off`；分析可用 `MIRASIM_ANALYTICS=0` 关闭。
- 连接器/提供方密钥优先存系统 keychain（本机 `secrets.encrypted=true, plaintext=false`）；多成员场景下模型 key 存空间内，成员可使用而不见密钥。
- 诊断包不包含会话正文，只有用户主动导出支持包才会发送。
- 本机 `~/.mirasim` 实测目录包含：`chat/`、`docs/`、`sessions/`、`skills/`、`assistant-skills/`、`messages`（跨会话消息，保留 90 天）、`run/`、`traffic`（账本）、`cache/`、`plugins/`、`internal-ports/`、`setting.json` 等。

---

## 3. 外部模型调用

### 3.1 三个付费/凭证来源（per-session）

| 来源 | 启动方式 | 谁付费 | 请求路径 |
| --- | --- | --- | --- |
| 自己的订阅账号 | 在 Agent 自己的登录态中登录 Claude / ChatGPT / Kimi / GLM / DeepSeek 等账号；Mira 支持一个 Agent 保存多个账号并"Auto"切换 | 用户订阅 | Agent CLI → 模型提供商 |
| 自己的 API Key / 端点 | Settings › Models 添加 provider（Anthropic / OpenAI / Google / 任意 OpenAI-compatible，含 OpenRouter 等），扫描模型后导入为"你的模型"；也支持从 CC Switch、claude-code-router、Claude/Codex 配置与环境变量导入；可打包导出/导入到另一设备 | 该 Key 的提供商 | Agent CLI 或 Mira 绑定配置 → 端点 |
| Mira 平台额度 | 设置"Paying with"为 Personal credit / Space credit；1 credit = $1 官方 API 价，按模型倍率消费；可选 $10 起 token pack / 计划额度 | Mira / 空间 | 经 `relay.mirasim.ai`（大陆/澳门不可用） |

补充：

- **三种来源永不静默互相回退**；额度用尽需手动切换。Space credit 在空间仍可支付时先扣空间额度，用完后按文档可回退到个人额度。
- **每个会话独立选择** Agent / 模型 / 推理强度 / 付费来源；队列中的提示保持发送时的模型与强度。
- 模型控制面还包括：默认 Agent/模型/推理强度、BYOK profile 绑定到某 Agent、列出/启用平台 roster 模型、模型测试、provider 校验与扫描、模型包导出导入。
- 本地模型：Ollama、macOS `mlx-lm`，可从 UI 检测/启动/拉取/删除；自定义 OpenAI 兼容本地服务可当 provider 添加。
- 模型上下文：支持 1M token 窗口的 Claude 模型（合并为单个条目，无单独 `[1m]` 项）；SPEC 中列出 pi 的 catalog 支持 1M 上下文（如 Ling-3.2-flash）和本地模型 32k+。
- 团队中：管理员可共享 API Key（成员不可见 key/endpoint，按此 Key 计费，不耗 Mira credit）；可共享 Agent 账号池；空间额度可按无上限/固定平分/周期平分/按人上限分配；程序可在空间内用 `MIRASIM_API_BASE` + `MIRASIM_API_KEY` 调平台模型（按 key 限额）。
- 可观测与成本：Settings › Usage 记录每次模型调用的 agent/model/来源/effort/状态/时长/token/缓存命中/估算成本；支持按 agent/model/账号/工作区/会话五维筛选与 CSV 导出；`traffic` CLI 同源。`egress` 诊断当前网络到模型服务的连通性（能判断地区限制）。
- 多账号池：Claude Code / Codex / Antigravity / DSH 可多账号；Codex 遇限流冷却 30 秒后切换；可选 Codex 账号间跨会话记忆（默认关）。

### 3.2 11 个原版编程 Agent

官方列出并支持在设置中安装/更新/卸载，全部按原版 CLI 运行、保留原生配置：

| Agent | 备注（官方口径） |
| --- | --- |
| Claude Code | Anthropic 官方 CLI，支持 fork / rewind / 上下文拆分 / 1M 窗口 |
| Codex | OpenAI 官方 CLI，支持多账号、fork/rewind、可开跨账号 memory |
| DeepSeek Harness (DSH) | DeepSeek 的 Agent harness，跑 DeepSeek V4；支持多 API key 账号 |
| Kimi Code | Moonshot 的编程 Agent，Kimi K 系列 |
| Qwen Code | 阿里开源编程 Agent，Qwen3-Coder |
| OpenCode | 开源编程 Agent，直接复用本机 OpenCode 的账号与配置 |
| Antigravity | Google Antigravity CLI，Gemini 模型，支持 ACP 与长上下文 `-p` |
| Grok Build | xAI 编程 Agent，Grok 模型 |
| Pi | 极简终端 Agent，使用 Settings › Models 中添加的模型或 Mira 模型 |
| ZCode | ZCode CLI，GLM 或自定义 provider |
| MiniMax Code | MiniMax 官方编程 Agent |

**同一会话可中途切换 Agent 并保留对话**（官方 FAQ）；会话内可选模型与 effort。

### 3.3 本机实测观察（2026-12-26，版本 0.0.928）

- 本机默认 Agent：`pi`；已安装的 Agent CLI：`antigravity`、`dsh`、`pi`、`opencode`（`state.agentsAvailable` 另含 `gui` 能力）；`claude`、`codex`、`kimi`、`qwen`、`zcode`、`grok`、`minimax` 未安装（`agents` 输出）。
- 本机 BYOK：`models.providers=[]`、`profiles=[]`（未导入任何自备模型）；`relay.mode = cloud`，但 `relay` 与 `egress` 显示当前网络为 **region-blocked（HTTP 429 / region_unavailable）**——与官方"平台额度/托管空间在部分区域不可用"一致。
- 本机唯一内置助手 **Mira Bot**：`agent=pi`，模型 `pi-native:opencode-go/deepseek-v4.1-flash`，`effort=high`，`createdBy=host`（预置 `matrix`/`ai-matrix`）。
- 本机 usage ledger 仅 1 次调用（Mira Bot 那次问答）：`agent=pi`、`model=pi-native:opencode-go/deepseek-v4.1-flash`、`leg=direct`、`input=50,108`、`output=644`、`costUsd≈0.01424`、`credits=null`（优先走自有直连，不是平台 credit）。
- 新建助手下拉中 Pi 可选模型很多：内置原生 provider（如 `ant-ling/Ling-3.2-flash` 1M、`deepseek/deepseek-v4-pro` 1M、`deepseek/deepseek-flash` 1M、本地 `local/gemma-4-…` 等）与 `opencode-go/deepseek-v4.1-flash`；界面默认提示模型为 `Ling-3.2-flash`。说明 Mira 的 Agent 模型列表来自 Agent 自身配置/Mira roster，而不是写死一张表。
- 本机设置中"模型供应商"区域提供 DeepSeek、月之暗面 Kimi、智谱 GLM、通义千问 Qwen、OpenRouter、OpenAI 直连、Anthropic 直连、MiniMax、豆包 Seed 的快捷入口，以及"导入已有配置 / Magpie / 自定义端点 / 复制到其他设备"；界面还有"后台小任务模型"（会话命名、输入预测等轻量任务）。

**注意**：本机 `traffic` 显示 `accountKey=~native`、`leg=direct`、`costUsd` 有值但 `credits=null`，说明这条运行路线的扣费/计量细节在离线第三方 provider 下与平台 credit 不同；报告只记录为"本机看到的形态"，不据此推断所有用户账号的计费行为。

---

## 4. 独有特点和卖点

官网（对比 T3 Code 页）自称"Mira 占优 7:1"，核心卖点与可核实机制如下（营销数字按官方口径，机制有文档/本机佐证）：

| 卖点 | 机制/事实 | 证据 |
| --- | --- | --- |
| 11 个原版 Agent 同屏并行，本机免费 | 不改写 CLI，每个 Session 独立进程/转写/队列；`Sessions at once` 可限制并发；不同模型并排 | 官方 docs/quickstart、models、sessions；本机 `agents` |
| Mira Bot 调度与"选择卡"决策收件箱 | 协调助手拆需求并分给助手，每部分独立会话/事项；需要拍板时以 ask 卡出现；右侧"助手事项"分组排序；主动提醒（每日简报/查重/危险操作/任务停/目标汇总，可设免打扰） | docs/bots、本机截图/助手配置；`chat/README.md` 的 `dispatch`/`ask`/`assist` 卡片 |
| 一份余额通吃全模型 | credit 体系：1 credit = $1 官方 API 价 × 模型倍率；最高 5× token 促销（如 Claude Opus/Sonnet 5.5 2×，GPT 限时 5×）；可选 $10 起充；团队可共享空间额度 | llms.txt、compare 页、usage 文档 |
| 实时数据与工具，无 API Key 门槛 | 内置 Social data：35 平台 / 128 接口（Similarweb、Google Search/Trends、Amazon、App Store、G2、Trustpilot、GitHub、小红书、X、TikTok、YouTube、抖音等）；按成功返回数据扣 credit，空结果免费；另有 190+ 可添加连接器（本机插件页看到"已添加 2 / 可添加 190"） | docs/skills-tools；本机设置-插件页 |
| 团队大厅/多人协作空间 | 频道、线程、每轮归属、产物批注、共享文件/diff、共享会话（Share with members）；本机协作空间免费 3 人；云空间 24/7；按工作区权限与沙箱；共享额度/Key/账号池 | docs/team、cloud-hosts、attach |
| Space Apps | 用自然语言让团队空间里长出一个"空间应用"，全员从侧栏打开，替代零散 SaaS | llms.txt key facts；mirasim-publish 技能 |
| 发布与变现 | 可把静态页、HTML5 游戏、文档、Web 服务或智能体发布到 `mira.pro/@<space>/<item>`；可公开/名单/付费；空间可设置付费加入；支付走 Mira | llms.txt "Publish"；mirasim-publish |
| 本地文件、无锁定 | 聊天/会话/工作区文件是磁盘普通文件；可复制、移动、删除；可只读一键导入 T3 Code、Orca、Conductor 历史；可导入 Claude Code/Codex 已有会话（不改写原文件） | llms.txt、docs/concepts、privacy、sessions |
| 手机 / 浏览器 / 远程 | 原生 iOS/iPadOS/Android；手机看会话、发消息、回答问题与权限请求；`mirachannel` 配对加密直连；`mira.pro/spaces` 浏览器访问；可把服务器设为协作空间/空间组网 | docs/surfaces、attach、cli；本机 `mirachannel` |
| Computer Use | Agent 可操作内置浏览器、独立 Chromium、用户 Chrome 扩展（只可读交出的 Tab，可暂停/站点禁用）以及 macOS/Windows App；Desktop 自动化可设权限与只读 Live preview | docs/computer-use；本机 `computerUse.*` 默认关 |
| 技能 / MCP / 连接器市场 | 7 个内置技能（guide/operate/publish/doc/needs-you/eval/computer-use）、SKILL.md、Agent Plugins 1.0、自定义 MCP server、190+ 连接器目录（含企业微信、飞书、钉钉、QQ 邮箱、高德、企查查、元典等）、CLI 工具探测与登录 | docs/skills-tools；本机插件页/技能列表 |
| 工作流编排 | Automations（定时/一次性，cron 最小 10 分钟，错过跳过）、`/goal` 目标循环、Goal room（对齐→确认→运行→待决策→验收，含任务图/证据/工件） | docs/orchestrate |
| 并行会话体验 | 分屏/分组/多窗口/标签、Turn Island、排队/Steer/Stop&run、会话 fork/rewind/rerun、worktree 自动 `.env`、跨会话 `@` + 工具通信、后台任务、全文搜索与上下文条/自动压缩 | docs/sessions、queue、branches、messaging、layout |
| 开放扩展 | 内置 `mirasim` MCP server 给每个 Agent 会话（host protocol、deliver_artifact、set_session_workdir、list/start/read/send session、schedule_task、computer_repl）；`ui-cli` 可脚本化驱动整个应用 | docs/cli、Skill 文档；本机实测 `ui-cli` |
| 透明用量与成本 | 逐调用账本、5 维分析、CSV 导出、会话成本/缓存命中、团队用量排名、程序 API key 限额 | docs/usage；本机 traffic |
| 隐私边界清晰 | 本地模式文件不出盘；平台额度/云空间仅必要时走 relay；密钥 Keychain/加密；诊断不含正文；可关记录/分析 | docs/privacy；本机 `state.secrets` |

**注意区分"官方宣传"与"实测验证"**：本机只验证了本地单人/免费形态下的 UI、配置、助手创建表单、助手市场、事项、资料库、工作区、自动化、模型目录、usage ledger 与本地文件布局；团队空间、云空间、发布/付费、手机配对、Computer Use 自动化等因需要额外登录/授权/付费或改变用户状态，未实际执行，仅以官方文档为准。

---

## 5. 上下文组织方式（文件关联与链接组织）

这是 Mira 相对"纯聊天壳"最有工程含量的一部分，核心是 **"所有东西都是磁盘上的对象/文件，并且每个对象有稳定地址和显式引用关系"**。

### 5.1 磁盘上的对象与目录

| 对象 | 实际位置（本机实测 / 文档） | 说明 |
| --- | --- | --- |
| 项目文件 | `<workspace>/...` | 用户添加的工作区文件夹（如本机 `~/Default-Workspace`）；普通文件，Git 管理；新 worktree 默认在 `~/mirasim-worktrees` |
| 工作区级共享配置 | `<workspace>/.mirasim/` | 可随仓库提交：`skills/`（工作区技能）、`schedules.json`（工作区自动化）、`publish.json` + `publish/`（发布配置） |
| Host 设置/凭证 | `~/.mirasim/setting.json` | 加密凭证、默认 Agent、模型/额度路由、UI 偏好等 |
| 会话记录 | `~/.mirasim/sessions/<agent>/<id>/`（本机看到 `record.json`、`turns.jsonl`、`workspace`） | Mira 自己的会话元数据/转写记录；Agent CLI 另有原生 jsonl/rollout 转写；删除会话默认只删 Mira 记录，可选同时删原生转写 |
| Chat 日志 | `~/.mirasim/chat/rooms/<room>/log/<seq>.jsonl` + `md/<day>.md`（派生可读）+ `blobs/sha256/...` | 追加式事件日志；`rooms/general` 大厅、`items` 事项/目标、`g-*` 群、`dm-*` 私信、`s-<agent>--<sessionId>` 会话评论 |
| 助手配置 | `~/.mirasim/chat/assistants.json`（本机还见 `chat/assistants/` 运行态） | 助手列表：`id,name,agent,model,effort,job,skills,mcp,workdir,credit...`；Mira Bot 预置 `matrix`（`ai-matrix`）不可删/改名 |
| 助手记忆 | `~/.mirasim/chat/assistant-memory/<id>.md` | 每个助手独占：`## Done`（Host 自动追加完成任务）、`## Lessons`、`## Background`；每行末尾带 ` · <room>#<seq>` 出处 |
| Library（资料库） | `~/.mirasim/docs/`：`INDEX.md`、`<id>/doc.json`、`page.md`、`table.json`、`rows.jsonl`、`table.md`、`files/` | 页面/多维表格/文件三种文档；版本记录；每页有 `group`（文件夹）；索引自动生成 |
| 跨会话消息账本 | `~/.mirasim/messages/msgs-<YYYY-MM>.jsonl` | 记录谁发给谁、文本、投递方式；保留 90 天，不上传 |
| 技能 | `~/.mirasim/skills/<name>/SKILL.md`（全局/内置）+ `<workspace>/.mirasim/skills`（工作区） | 也有从 Claude/Codex 等同步来的技能；内置 7 个技能可单独/整体关闭 |
| 附件/媒体 | Chat blobs（内容寻址 sha256）；Library files；工作区文件就地存放 | `deliver_artifact` 交付物在 Library 建版本化文件文档，源文件仍在工作区或上传目录 |
| 用量账本 | 本地 `traffic` 数据 | 元数据 + token/成本，不含正文 |

### 5.2 会话、工作区与文件的关联

- **工作区 → 会话**：每个 Session 记录 `workdir`（及分支/worktree）；Session 是"一个 Agent + 模型 + 推理强度 + 一个工作区/工作树 + 独立转写 + 队列"。
- **会话 → 工作树**：可在 composer 打开 worktree 或选已有 checkout；合并就是普通 Git merge，丢弃就是删分支；侧栏可按文件夹/按会话/按状态（In progress / In review / Merged）分组。
- **会话 → 事项**：事项（item）是 Chat 日志里带 `card:{type:"item"}` 的消息；会话用 `link` 行挂到事项（`role: work / review / research / compare / origin`）。挂接后该会话第一条消息即被告知事项内容；回合结束时 Host 把最后一段结论与它提到的 PR/MR 链接以 `report` 行写回事项；交付物/验收证据自动回到事项的"产出/验收证据"。
- **会话 → 会话**：默认互相隔离。在 prompt 里 `@` 某会话后双方才连接（每条消息最多展开 3 个会话）；Agent 获得 `list_sessions / read_session / read_session_message / send_session_message / start_session` 工具。消息按目标状态投递（空闲→新回合；运行中且支持 steer→中途注入；否则最多等 5 分钟到回合边界）；有速率/去重/链深 24 跳/乒乓熔断上限。
- **会话 → 评论**：每个会话有独立评论房间 `s-<agent>--<sessionId>`；可锚定到具体 turn/tool-call/subagent/artifact 或引用文本，形成与代码/对话精确绑定的批注线程。

### 5.3 链接/地址体系（URL、URI、引用）

1. **消息地址**：`<room>#<seq>`（如 `general#1297`），深链 `mirasim://chat/<room>/<seq>?machine=<id>`；线程为 `thread:<root seq>`（一层回复，引用回复 `reply` 为主流程）。
2. **会话链接**：`mirasim://session/<agent>/<id>`（对应 key `agent:id` 中的 `/` 写法，如 `mirasim://session/claude/7f3c…`）；只有该形状会被应用打开。
3. **发布 URL**：`https://mira.pro/@<space>/<item>`；空间内应用与页面类似可分享。
4. **Card 引用**：消息 `card` 可携带 `session` / `turn`(带 taskId/锚点) / `file` / `issue` / `poll` / `item`(来源 message `source` 或来自 session 回合 `from`，可带 goal/负责人) / `milestone`(目标) / `records`(多条聊天记录打包 blob) 等；这样的消息就地把不同类型的对象连在一起。
5. **事项内关系线**：`assign`（负责人变更）、`collab`（协作人）、`link`（会话）、`report`（Host 写回的会话结果）、`relate`（blocks / duplicate / related）、`delegate`（交给某助手）、`labels`、`parent`（旧版子事项）、`due`、`priority`、`workspace`、`area`（外部集成来源）、`check`（验收勾选）、`resolve`（完成/取消原因）、`later`（以后再看）；所有字段以日志"最新一条生效"折叠。
6. **`@` 提及**：
   - 会话 prompt 中 `@session[名称]`：按会话标题/Agent 筛选引用，展开其最近内容；同条最多 3 个；
   - Chat / composer 中可 `@` 成员、助手、会话、事项、文档、应用，或直接附加工作区文件；
   - 助手 notes 中每条记忆行带 ` · <room>#<seq>`，应用按查看者是否有权打开来源位置决定是否显示该行（权限感知的引用）。
7. **Library 引用**：多维表格的 `person / ref / file` 字段存 `kind: member|assistant|item|session|chat|doc|workspace|folder|file|url` 的引用数组；文档用 `group`（文件夹路径，如 `Product/Weekly`）归类；没有 Collection 概念；文档内可嵌入文件/页面。
8. **工作区/助手工作目录**：助手默认工作区为 `~/.mirasim/assistants`（本机作为工作区显示为「助手」），也可指定某工作区；事项/会话/资料/聊天共享同一 Space 可见性但各自有权限边界。

### 5.4 上下文如何被组装进 Agent

| 上下文类型 | 进入方式 |
| --- | --- |
| 代码/项目规则 | 工作区目录与 Git worktree；Agent CLI 原生读取 `CLAUDE.md` / `AGENTS.md`、仓库结构、skills；Mira 不改原文件 |
| 助手职责 | 助手 `job`（一句话职责/规则）在每次新建助手会话时注入；后续可把"以后……"规则化 |
| 助手长期记忆 | Notes 的 Background/Lessons 按需读取（不是每回合强制注入，所以文档提醒关键细节要明确让它查 Notes）；Done 自动记录；每个助手孤立，不自动共享 |
| 技能 | `/` 触发技能/内置命令；助手可配技能（不选则按职责自动挑） |
| MCP / 连接器 | 助手可配 MCP 服务器（默认与普通会话相同）；全局安装的连接器对 Agent 生效，可 per-agent 启停 |
| 对话与队列 | 每会话独立转写；队列消息钉住发送时的模型/强度；支持中途 Steer；上下文条显示窗口占用，满时自动压缩（可 `/compact`、`/context`） |
| 跨会话引用 | `@session` 展开（最多 3 个）+ `list/read/send_session_message` 工具；消息大小上限 8KB、防循环约束 |
| 事项/任务 | 挂接事项的会话在首条消息获知事项；结果/交付物自动回流事项；事项线程是讨论区 |
| 目标 | `/goal` 完成条件（Claude Code 2.1.139+ / Codex）；Goal room 先生成只读 spec（结果、验收、范围、边界、非目标、决策与假设、开放问题），确认后按任务图执行，只在改范围/安全/权限/不可逆决策时暂停 |
| 自动化 | 定时 prompt 持续复用该自动化自己的会话；保存到 `<workspace>/.mirasim/schedules.json`（无工作区则存本机） |
| 资料库 | 文档/表格持久存在 Space，任何成员/助手可读；交付物按版本保存；助手在对话中提及的文件会直接显示预览 |

### 5.5 上下文组织的优点与边界

**优点**：

- 文件与对话是"可带走"的普通文件/JSONL，便于 grep、脚本、备份、Git 版本化（工作区级配置）与数据主权；
- 每个对象都有稳定地址，深链可跨 Chat/会话/事项/资料/移动端打开；
- 事件日志天然可审计：编辑、撤回、反应、状态变更、报告全部留痕（原文仍在日志中）；
- 上下文分层明确：工作区文件/项目规则（给编码 Agent）↔ 助手 Job/Notes（给跨任务协作规则）↔ 事项/会话（任务上下文）↔ Library（团队知识）；
- 权限感知：引用/出处按查看者权限裁剪，附件/沙箱隔离。

**边界/成本**：

- 助手 Notes 彼此隔离且"按需读"，团队规则要复制到每个相关助手的 Job（官方文档明确说明新增助手不继承旧约定）；
- 事件日志"最新一行生效"折叠语义复杂，跨工具/手写日志容易不一致（官方甚至提供只读 Markdown 镜像）；
- 多个对象（Chat 日志、会话、Library、工作区文件、消息账本）分别存储，没有统一数据库/全局反向索引；跨对象查询主要靠应用与 `ui-cli`/文件 grep；
- 会话/事项依赖本机 Host 或云空间，离开该 Space 需要同步/发布；`@` 会话重命名后会找不到；
- 跨会话消息/助手记忆主要用于协作，不是无限长期记忆；平台额度/云空间受地区限制。

---

## 6. Bot 专家实例化方法

### 6.1 概念区分（Mira 的定义）

| 概念 | 定义 | 关键点 |
| --- | --- | --- |
| **Agent** | 底层原版 CLI（Claude Code / Codex / Pi 等） | 11 个；有自己的模型/登录/配置；可安装/升级 |
| **Assistant（助手）** | "起了名字、有职责的 Agent 配置"：原版 Agent + 模型 + 推理强度 + job + 技能/MCP + 工作区 + 额度来源 + 权限 | 列在 Members，可被 @ 或在私信里对话；每次被调起的是会话/任务 |
| **Mira Bot** | 空间自带的协调助手（预置 `ai-matrix`，不可删除/改名） | 自己不干活；知道每个助手职责与手上工作；分派、答疑、提醒、决策卡 |
| **Session** | 一个 Agent + 模型 + 推理强度 + 工作区/工作树 + 独立转写 + 队列的对话 | 助手每接一件活都会开一个真实会话；可下钻直接操作 |
| **Work item（事项）** | 团队共同跟踪的工作项 | 记录在 Chat 日志里；有负责人/协作人/验收/产出；会话通过链接挂到事项 |
| **Goal（目标）** | 一组事项的里程碑（"里程碑"在应用里叫目标） | 可设负责人、截止日、在频道中跟进；Goal Room 是另一套 `/goal` 编排 |

### 6.2 新建助手：实际界面字段（本机实测）

在 Members › 新建助手 打开的表单中，实际看到：

| 字段 | 选项/默认（本机） | 说明（官方文档） |
| --- | --- | --- |
| 名字 + 头像 | 必填/可选 | 在聊天中 `@` 用的名字 |
| 职责（Job） | 一句话题述，如"帮我写 A 股和美股的研究报告" | 可后来在"助手设置"修改；Mira Bot 按职责分配工作，每次开工都带上；越短越不易跑偏 |
| 智能体 | 下拉（本机显示 Pi） | 11 个原版 Agent 之一 |
| 模型 | 下拉（本机表单显示 `Ling-3.2-flash`，列表来自 Pi 可用模型） | 默认跟随空间默认 Agent |
| 推理强度 | `high` 等（取决于模型） | 仅对有该选项的模型提供 |
| 额度来源 | 自动 | 自动 / Agent·Model 账号 / Mira 额度 / 空间额度 |
| 工作区 | 助手们的工作区（本机 `~/.mirasim/assistants`） | 未指明位置的任务在此文件夹跑 |
| 给谁用 | 全员 | 在本机即自己；团队空间可限定谁能叫它 |
| 可以调用 | 不调用别的助手（可添加） | 允许把部分活交给哪些其他助手（但聊天中助手之间不能直接互 @，见下） |
| 技能 | 和普通会话一样 + 添加 | 不选时按"职责"自动挑 |
| MCP 服务器 | 全部（和普通会话一样） | 默认继承普通会话的 MCP；可指定 |
| 去助手市场挑现成的 | 快捷入口 | 见下 |

保存后助手配置进入 `~/.mirasim/chat/assistants.json`（本机实测 Mira Bot 条目含 `job` 长文本，即职责提示词）。

### 6.3 三种创建入口

1. **Members › 新建助手**：逐项填写上述表单；本机还显示"应用切换"式的重置/取消/创建。
2. **助手市场（Assistant market）**：本机实测"助手团 8 / 单个助手 19"，每团若干助手，由 Mira Bot 带队分活；例如：
   - 一人公司（4 助手）：产品研发、客服、内容运营、财务记账
   - 市场增长团（3）：内容运营、投放优化、用户运营
   - 电商团（4）：电商运营、投放优化、客服、用户运营
   - 销售团（3）：销售、标书助手、法务
   - 出海团（4）、教育培训团（2）、知识付费团（3）、公司后台（3）
   - 添加后出现在 Members，模型/推理强度可当场改，点开可改全部设置与头像；可搜索。
3. **让 Mira Bot 创建**：直接在聊天里对它说需要哪些助手；它会在回复下列出清单，勾选后"建这几个"即批量创建。也可让它把某条约定写进指定助手的 Job / 自己的 Background Notes。

权限：本机由自己管理；团队空间里只有 owner/admin 能新建和修改助手，其他成员只能使用。

### 6.4 运行时：助手"专家"如何被实例化与调度

Mira 的助手不是常驻内存对象，而是**配置 + 每次调用派生会话/任务**：

- Chat 中 `@<助手名>`、DM 助手、或 Mira Bot 的 `dispatch` 卡片触发 → Host 启动一个普通的 Session（套用助手的 agent/model/effort/skills/MCP/workdir/job）执行。
- 助手会话的"对话"按调用位置归属：每个助手在每个 DM、每个房间主流程、每个线程各维持一段持续会话（下次再叫它只补新消息与新增反应）；但**实际干活仍是派发独立任务 Session**：
  - 2026-10-25 后规则：助手会话自己不直接完成工作，而是以一条 `card:{type:"dispatch", session, title, assistant, workdir}` 发起独立任务会话；任务的提问与结果回到该线程/卡片下，并通知任务关注者。
  - 更早形态/兼容：`task` 卡片（助手提出任务）由人确认后启动；`assist` 卡（taken/done/failed）报告状态；`ask` 卡用于需要人决策的问题。
- **助手之间不私下传话，也不能直接互调**：文档明确"助手之间不私下传话"；`mentions:["ai-<id>"]` 由助手/助手会话发出会被拒绝（`reason:"team-route"`），跨助手工作统一由 Mira Bot / 事项路由。助手设置里的"可以调用"指允许把部分活交给哪些助手，但底层仍以派发任务方式走。
- **Mira Bot 不执行**：它本身是预置助手，只做路由、答疑、提醒、生成决策卡/建议；它按"职责"匹配助手，且能读共享上下文（聊天/会话/事项/文件）而无需私聊转述。
- **提醒与主动行为**：Mira Bot 的助手设置可开"主动提醒"（每日简报、开工查重、危险操作、任务停了提醒），有免打扰时段、目标汇总，使用单独的模型与额度来源；只有 owner/admin 可改。
- **工作区默认值**：未指定工作区时助手跑在"助手们的工作区"（本机 `~/.mirasim/assistants`）；Mira Bot 私信/频道中的任务卡与事项可指定工作区。

### 6.5 助手的"记忆/成长"机制

- **Job（职责）**：每次新调用都带上的规则/角色提示；官方建议只放"必须始终遵守的团队标准"（输出格式、评审步骤、先问什么），保持短小。
- **Notes：Background / Lessons / Done**（每个助手独立的记忆文件）：
  - Background：共享业务定义、产品规则、关键人/文件；对助手是长期但按需读取；
  - Lessons：工作中纠正的教训/踩坑；可在后续请求里让它保存；
  - Done：Host 在每次任务完成后自动追加一行，供回顾；
  - 每条记忆行带 ` · <room>#<seq>` 出处，打开助手 Activity 时按查看权限显示；
- **Standing rules**：对模板创建的助手（Job 未被手改），在聊天里说"以后……"可自动沉淀成常驻规则；手改过 Job 后需直接改 Job 文本；
- **共享编排**：团队约定可让 Mira Bot 一次性写进自己的 Background 与多个相关助手的 Job；但助手之间 Notes 不共享，新助手不继承历史约定；
- **规则生效时机**：更新后的 Job/常驻规则从下一次请求生效，正在跑的任务不会中途改变。

### 6.6 与"派活"相关的其他机制

- 派活入口：Mira Bot 私信/频道 @ → 它拆解分派；DM/@ 某助手 → 该助手接；事项详情"交给 Mira Bot 分配 / 指定助手 / 开个会话自己做"；设置自动化定时触发。
- 右侧"助手事项"：按需要你处理→运行中/排队→未读结果→已读结果排序；可搜索、按助手筛选、按事项/按目标分组；归档可撤销。
- 只有派活的人能回答该助手的问题（团队空间中别人看到"只有某某能回答"）。
- 额度按助手"额度来源"决定：Auto 先看提问者选择，或固定为 Agent/Model 账号、Mira 额度（提问者）、空间额度。

### 6.7 本机观察（只读）

- 本机空间只有 1 个助手（Mira Bot）和 1 个成员（math4mad，owner）；说明"助手市场/专家团队"是可选安装而不是预装一整套。
- Mira Bot 的 `job` 是内置长中文提示（协调者定位：查记录与隐私底线、聊 vs 做、用 `chat_start_task` 分配、事项按可独立验收成果划分、用 `chat_tell_task` 转达、目标/g新目标、确认规则、说话风格等），可见"专家职责"本质上就是结构化 system prompt + 配置。
- 本机 `~/.mirasim/assistant-skills/` 还有预置的 agent 技能（如 `mira-reader` 插件），说明部分"专家能力"也可由技能包提供。

---

## 7. 其他功能清单

### 7.1 会话与并行工作台

- 并行会话：每会话独立进程/转写/队列；可设同时运行数量上限（Windows 默认按内存）；侧栏可按文件夹/会话/状态分组、搜索（标题+转写全文，⌘K，两字符起搜内容）、置顶、重命名；30 天无活动归入 Older sessions。
- 会话内：思考/工具调用/子 Agent/计划/实时用量/后台任务展开；Running / Needs you / Queued / Stalled / Done·Failed 状态；权限与选择题就地回答；顶栏 Turn Island 可在顶部看到/回答问题。
- 队列：发送（排队）、Steer（中途指引）、Stop & run、Remove；可拖拽排序、↑ 取回上一条、Esc 空输入=Stop&run；失败/停止后队列暂停；模型/强度随消息钉住。
- 分支/重跑：从任一回复"New session from here" fork（取决于 Agent 支持）；Re-run 同题重跑（前序回合可能丢弃，首回合重跑会新建会话并归档旧会话）；Rewind 可恢复对话/代码/两者；复制 resume 命令到原生 CLI 继续。
- Worktree：composer 勾选即自动建 worktree+branch；已有 checkout 可选；支持 `.env`/setup 脚本/`.worktreeinclude`；删除会话可选移除 worktree；侧栏按 PR 状态分组；归档会话/移除工作树（保留分支）。
- 布局：分屏右/下、多标签、分屏树、文档 tile 不遮 Agent、Group（每组独立布局，可关闭不停止会话、同步到设备）、多窗口、⌘1–9/⌥1–6 快捷键、恢复上次布局。
- 会话删除：默认只删 Mira 记录（可保留原生转写）；可选同时删 Agent 原生 jsonl/rollout；运行中需先停。

### 7.2 文件、Git、终端与产物

- 工作区文件树带 Git 状态（每行显示改动/未跟踪/忽略数量），实时随 Agent 写入更新；右键新建/打开/用系统应用打开/Finder 显示/剪切/复制路径/重命名/复制/回收站/发送到聊天/分享/下载到本机（远程）。
- 代码编辑器高亮，Markdown/JSON 可预览/源码/分屏；⌘-click 跳定义；外部编辑器在光标行打开；磁盘变更提示重载/保留。
- Git：stage/unstage/diff（并排/内联）、丢弃/删未跟踪（需确认）、commit/commit all/commit&push、AI 写 commit message、分支切换、ahead/behind、pull/push、单文件恢复；失败给出原因与可执行修复；后台 fetch/Auto-update 可选。
- 文件/转写搜索（ripgrep）；⌘F 文内查找；文档/表格/PDF/图片/Office 等预览依赖渲染端库；支持产物预览与下载。
- 终端：真实 pty（node-pty），独立终端 pane、拖入文件自动填路径；可切 Agent 原生终端 UI（Claude/Codex 等）↔ Mira Chat 视图。
- 工作区页面：Files / Git / Memory 三个标签（Memory 与工作区记忆/上下文相关）；Sessions 页右侧 Files/Git/Deliverables（⇧⌘E）。
- 交付物：`deliver_artifact` 自动进 Library、版本化、可校验（图片尺寸/格式、Markdown 坏链/占位符/标题跳跃、PDF/演示文稿可打开性等）、验收截图 `verification` 单列。

### 7.3 团队与协作

- 频道/私信/线程/引用回复/表情回应（语义词如 NO/DONE/YES）、投票（单/多选、匿名、截止、可改票）、Pin、转发聊天记录、文件/图片/视频、语音对话 rooms。
- 会话评论：对某个 turn/tool-call/subagent/artifact/引用文本进行批注、@ 提及、解决/重开。
- 会话共享：Share with members（成员可共同 Steering，按人标注消息）。
- 事项/目标：从聊天一键记事项、来源回溯、负责人/协作人、验收项、产出/证据、取消原因、去重/阻塞关系、路由表自动分配、外部集成（Discord 反馈/告警转事项）、可归档。
- 工作项与目标列表：Inbox 搜索/筛选/置顶/归档、按事项或按目标分组、目标手动排序；"等我处理/指派给我"；目标看板。
- Space 网络：一个空间对另一空间执行命令/读写/搜索文件或派任务（`spaces` CLI）；多设备/多空间切换与共享。
- 组织（Organizations）：跨空间管理与账单（文档第 15 章有详细说明）。

### 7.4 扩展与自动化

- Skills：全局/工作区/内置 7 个；从 GitHub 安装、新建、同步各 Agent 自带技能、启用/禁用、导出 zip、技能市场搜索/收藏；技能就是 SKILL.md 指令。
- MCP 与连接器：内置 `mirasim` MCP server 给每个会话；自定义 MCP（stdio 命令或 HTTP URL，环境变量/OAuth）；190+ 连接器目录（企业微信/飞书/钉钉/Slack/Zoom/QQ 邮箱/高德/企查查/元典/Typeform 等），可托管 remote 或本地 stdio；OAuth 校验/健康检查/按 Agent 启停/vault；可从 Claude Code/Codex/Antigravity 现有 MCP 配置导入。
- 本地 CLI 工具：探测 git/gh/docker 等及登录状态，支持安装/浏览器登录/输入验证码或 token。
- Social data：内置 35 平台公开数据接口（成功取数才扣费）。
- Automations：自然语言创建（"每天早上 9 点……"），Repeat/Once、cron 5 段本地时间（最小 10 分钟）、Run now、暂停、归档、失败 3 次/错过运行进入 Needs attention；每次运行延续自己的会话；自动化属于工作区/本机。
- Goals：`/goal <完成条件>` 让 Agent 自主迭代到满足；Goal room 对齐 spec → 人工确认 → Running（任务图/看板/关键路径/每任务状态）→ Needs you（阻断 worker 数）→ Acceptance 按证据验收；每节点有 artifact、verification、worker 记录。
- 定时任务在手机 More › Automations 可看。

### 7.5 Computer Use

- 主开关默认关；打开后默认启用 embedded browser 与 independent browser；Chrome 扩展与 App control 需单独开。
- 三种浏览器：embedded（工作台内嵌网页）、independent（独立 Chromium + 独立 profile，可一次性复制 Chrome 登录，可刷新）、extension（用户自己的 Chrome，Mira 只访问交出的 Tab / 自己开的 Tab / 允许的模式，支持 Ask me/All tabs、站点禁入名单、暂停、撤回 Tab、完成自动关 Tab）。
- 桌面 App：macOS 用 Accessibility + Screen Recording；Windows 用真实指针键盘（默认关）；Electron 需开 renderer 调试端口（明确不能操作 Mira 自己的窗口）。
- Live preview 只读浮窗；发送/发布仍需明确批准；`computer_repl` / `computer_repl_reset` 工具 + 内置 skill 指导；本次我们的调研也是用其 `ui-cli` 语义命令完成的只读界面访问。

### 7.6 CLI、手机、远程与发布

- `mirasim` CLI：login/logout、agents/update、accounts、relay、statusline、doctor（含支持包 zip）、serve（无桌面服务器）、ui-cli（脚本化全套 Host 操作）、chat、publish、ssh、checks、eval、version/help。
- `ui-cli` 能力覆盖：state/sessions/prompt/send/stop/answer/queue、schedule、workspaces/files/git/artifacts/issues/changes、chat 全部命令、publish 全部命令、Space network、agents/accounts/models/providers/plugins/skills、relay/machines、config 树、WINDOW 语义控制（ui/where/screenshot/trace/dom/click/press/type/paste/read/raw）。
- 手机端：Android / iOS / iPad；打开就是消息；可读会话、发消息、回答权限/问题、收通知；代码跑在电脑或云空间，不在手机上。
- 远程/SSH：可连接 Linux/macOS 服务器；SSH 服务器仍可用但官方表示不再重点发展；自有 Linux 服务器可一键安装成为协作空间（`mira.pro/install.sh` 等）。
- 发布（Space settings › Publish）：静态目录、loopback 服务、Agent、Assistant、API 集成等；`publish init/check/preview/submit`，审核后 `mira.pro/@<space>/<item>`；可白名单/访问控制/付费；API app 可接 webhook（带 token、事件处理、限额、记录、密钥管理）；Space App 是团队内部应用无需审核。
- 集成：Zoom（会议/录制/转写/AI Companion/Zoom Docs）与 Slack（官方 MCP，只读或可选发送）有专门文档；另有 190+ 连接器。

### 7.7 隐私、数据与界面

- 本地使用不写 `~/.mirasim` 之外；记录开关、分析开关；分享链接可过期/撤销；Leaderboard sync 默认关。
- 外观：主题（paper/solarized-light/graphite/darcula/one-dark/dracula/nord/tokyo-night 等）/深浅/跟随系统、字体缩放、CJK/UI 字体、动效、简洁/详细密度、经典/新版界面、窗口模式 Multi/Single、Turn Island、思考展示等；支持自定义主题 JSON（`theme` CLI 校验对比度）。
- i18n：中/英/日等。
- 更新/反馈/诊断：应用自更新、版本/更新日志入口在官网、右下角反馈；诊断包含日志+状态但不含密钥。

---

## 8. 与本应用（Working Plane Apollo）比较

> 本应用事实来自本仓库当前代码与文档：`README.md`、`llms.txt`、`docs/architecture.md`、`package.json`、`server/agent/*`、`src/domain/projectTabs.ts`、`~/.agentworkingplane` 与 `.agentworkingplane/` 运行数据。

### 8.1 一句话定位差异

- **Mira**：面向使用编程 Agent 的个人与小团队——"**桌面 Agent 工作台 + 调度助手 + 团队空间**"，核心资产是原版 Agent CLI 与本地文件，目标是把"多 Agent 并行 + 人机/多人协作 + 按量模型额度"做成一体化消费级产品。
- **Working Plane（本应用）**：面向需要**自托管、多租户、可审计**的 Human + Agent 协作组织——"**B/S 协作工作平面 + 任务卡上下文交接 + 项目/提案/评审**"，核心资产是结构化的工作流与知识沉淀，Agent 是参与工作的"角色/外部客户端"，而非产品本体。

### 8.2 总览对比表

| 维度 | Mira | Working Plane（Apollo B/S 重构版） |
| --- | --- | --- |
| 产品形态 | Electron 桌面应用（macOS/Win/Linux）+ 本地 Node Host；可选云空间；iOS/Android/浏览器访问 | 纯 B/S：React 19 + TanStack Router + Redux + Apollo Client ⇄ Apollo Server（HTTP + graphql-ws）单端口;无桌面/手机原生端 |
| 部署 | 本机安装即用；云空间托管；可把自有服务器设为协作空间/Space network | 自托管单端口（默认 :4000，静态前端 + GraphQL + WS + `/health`）；Dockerfile；Redis PubSub 多实例；数据目录可用 `WORKING_PLANE_DATA_DIR` 隔离 |
| Host/Space 模型 | 一个 Host = 一个 Space；多 Space 窗口切换；云/本机/他人电脑统一 UI | 一个服务端实例可托管多工作区（workspace registry 在 `~/.agent-working-plane/workspaces.json`）；每个工作区独立 `dataDir`/`rootDir`；实例治理与跨工作区 Agent Fleet |
| 核心工作单元 | Workspace（文件夹）> Session（Agent 对话/进程）> 产物/Library；Chat 房间 > 线程；事项/目标 | Workspace > Area > Project > Proposal > Task Card；Task 下挂 Activity（Memo/Submission/Review）；Research/Stage 文档 |
| 任务/协作模型 | 事项存在于 Chat 日志（卡片+最新行折叠）；负责人/协作人/会话链接/产出/验收/目标；Chat 频道/线程/评论；Mira Bot 分配 | Task Card（notes 上下文、bucket/status/priority/due/tags/blockedBy/team/claim/version/visibility）；Team 角色配置（≤12）；Proposal 聚合派生进度；Memo/Submission/Review 评审闭环；项目 Chat 视图（Agent 运行） |
| 多用户 | 四角色 Owner/Admin/Collaborator/Observer；邀请/审批/访问历史；按工作区沙箱权限；共享额度/Key/账号池；Git/AWS 按个人身份 | 账号密码 + HttpOnly Cookie；工作区角色 owner/admin/member；任务 workspace/private 可见性；认领 30 分钟租约 + 乐观锁；HTTP-only 会话；实例级角色/禁用/强退/审计/注册策略；Agent Token 与 Scope |
| Agent 运行时 | 11 个原版 CLI 子进程；Mira 管会话/转写/队列/权限/工具注入；不重写 Agent loop；同一会话可切 Agent | 进程内 **Mastra Agent Runtime**：5 个硬编码角色模板（plan/coding/test/reviewer/research）；每角色 system prompt、工具白名单、maxSteps、输出类型；`runAgent`/`runPlanAgent`/`runTeamPipeline` 或 `/agent-mcp` 调用；写回 Memo/Submission/Review |
| 外部 Agent 接入 | 所有 11 个 Agent 都是一等公民；内置 `mirasim` MCP 给会话；可 `@` 其他会话/创建会话；`ui-cli` 可脚本化 | 外部 Agent 通过 Apollo MCP Server（:8001，读 `mcp/operations/*.graphql` + Bearer Agent Token，7 Scope）或 `/agent-mcp`（服务端 Mastra MCP）接入；Agent 按工作流领取/认领任务、写 Memo/Submission、提交 Review；本地 CLI 转发目前仅 `pi --mode rpc` |
| 模型调用/配置 | 每会话选 Agent/模型/推理强度/付费来源；订阅、BYOK、Mira credit 三路线；多账号池/Auto 切换；本地模型；逐调用 usage 账本/成本/CSV | 服务端 `config.yml`/`config.yaml`：`providers`、`models` 别名、`defaultModel`、`roles` 映射；自定义 OpenAI 兼容端点；环境变量注入密钥；优先级 `Task.team.modelId` > 角色 env > 全局 env > roles > default；无 UI/无计费/无逐调用账本（Mastra observability 存 span） |
| 上下文组织 | 真实工作区文件；`.mirasim/` 工作区共享配置；`~/.mirasim/` Host 状态；Chat JSONL 追加日志 + 稳定消息地址/卡片；Session 转写；助手独立 Notes；Library 文档/表格 + group + 引用字段；深链 `mirasim://`；`@session` 展开 + 会话互发工具 | Task Card `notes`（Markdown 上下文/验收）；Project overview/README；Activity（Memo/Review 正文 Markdown 落盘）；`context-map.json` 自动汇总任务/备忘录/评论/研究条目及 `workingplane://` URI；Research 正文按预算注入；Stage/.md；附件；Mastra libSQL `mastra.db`（thread=workspace/task/role，lastMessages 8 + working memory）；项目 15 个可配置页签（含 local 本地文件浏览） |
| 知识沉淀与记忆 | 助手 Job/Notes（Background/Lessons/Done）；Library 页面/多维表格/文件（版本、校验、引用）；聊天记录可 grep；工作区 Memory；全局/工作区技能；跨会话消息账本 90 天；平台发布 | Research 报告（`.agentworkingplane/Research/*.md` 或 research 附件）+ Stage 报告（`.agentworkingplane/Stage/*.md`）；ContextMap 索引；Memo/Review 正文；Proposal 目标聚合；无"命名助手个人长期记忆"（Mastra thread working memory 仅限当前任务+角色） |
| Agent 角色/专家实例化 | 命名助手配置（Agent+模型+强度+Job+技能/MCP+工作区+额度+权限+可调用助手）；3 种创建入口；助手市场（8 团/19 助手）；Mira Bot 调度；独立 Notes；按调用派生 Session/Task | 5 个内置角色模板 + Task.team 覆盖显示名/模型；每次运行由 GraphQL/MCP 触发；通过 Chat 视图或 MCP 使用；不能 UI 新建自定义角色模板/持久助手；无市场/无个人 Notes；外部 Agent 自己带名称/模型只需 Token |
| 实时同步 | Host WebSocket 协议，UI 本地实时；手机/多端经 mirachannel/relay | Apollo Client GraphQLWsLink + graphql-ws 订阅 `taskStatusChanged` / `activityChanged` / `agentRunEvent`；可选 Redis PubSub 多实例；外部 webhook `WORKING_PLANE_TASK_HOOK_URLS` |
| 扩展与工具 | 7 内置技能 + 190+ 连接器目录 + 自定义 MCP + 技能市场 + Computer Use + Social data + 本地 CLI 探测 + 发布 API apps | Apollo MCP Server（操作文件生成工具）+ 服务端 Mastra MCP（ask_*_agent / run_team_pipeline）；Agent 工具：list_files/read_file/search_files/write_file（审批）/run_command（白名单+审批）/dispatch_cli_agent（审批）；工作区策略；无技能市场/无连接器目录/无内置 Computer Use |
| 自动化/目标 | Automations（cron/一次性，按工作区或本机，运行延续会话，失败提醒）；`/goal` + Goal room（spec→确认→任务图→证据验收） | 有提案/任务到期/阻塞/认领/状态 hook；无内置 cron 自动化调度器/Goal room；Agent 运行由任务或外部触发（含 MCP/RunAgent） |
| 隔离/安全 | 本地目录权限；按工作区沙箱（Seatbelt/bubblewrap 等，Plus/云）；只读导入；密钥 Keychain；权限感知引用 | 工作区数据目录隔离；写路径保护（.git/.agentworkingplane 等黑名单）；cwd 限域工具；命令白名单、审批策略、工作区 Agent 策略；Agent Token Scope + 30 分钟可撤销；实例审计；密钥只在服务端 config/env |
| 移动/远程/发布 | iOS/Android/浏览器/SSH/Space Network/云空间；发布到 mira.pro（可付费加入） | 仅浏览器；可远程访问部署；无发布/计费/加入门户；有 GitHub Pages 项目站与 llms.txt 文档索引 |
| 计费/许可 | 本地免费、$19 个人 Plus、$19+/Space Plus、云空间 $49–249/月、企业联系；闭源商业；本地数据可搬走 | 仓库未附 LICENSE 文件（需补确认）；自托管成本自担；无平台计费；模型费用由部署者按 provider 结算 |

### 8.3 相同点

1. **人机协作工作台**：都把"人 + 多个 Agent/助手"放在同一工作上下文里，而不是单聊机器人；都支持任务/工作项、上下文交接、过程可见与评审/验收。
2. **多用户、多工作区**：都有用户/成员/角色与工作区隔离；都支持按人归属（Mira 每轮谁发送/谁派活；Working Plane actor + assignee/reporter + 版本/认领）。
3. **Agent 团队与分工**：Mira 助手/Mira Bot/任务会话 ≈ Working Plane 的 Team 角色（plan/coding/test/reviewer/research）+ Pipeline；都支持按角色分配不同模型。
4. **上下文沉淀**：Mira Library/助手 Notes/聊天日志 ≈ Working Plane Research/Stage/Memo/Review/ContextMap。
5. **模型配置在服务端/配置层**：Mira 的 Host 管理与 Working Plane 的服务端 `config.yml` 都不把模型密钥下发浏览器（Mira 的 BYOK 密钥也由 Host 管理而非渲染器保存）。
6. **实时与可观测**：Mira Host 协议/usage ledger ↔ Working Plane GraphQL Subscriptions/Mastra observability + agentRunTrace。
7. **外部集成**：Mira 用 MCP/连接器扩展工具；Working Plane 用 Apollo MCP Server 向外部开放操作、用 `/agent-mcp` 暴露内部角色，都是 MCP 生态的一等参与者。

### 8.4 关键差异详解

1. **运行时哲学：编排原版 CLI vs 自建 Agent Runtime**
   - Mira 把 Claude Code/Codex/Pi 等当作黑盒 CLI，能力上限几乎等于这些 CLI 的发布速度；问题排查要跨 Mira 与会话 CLIs 两端，但天然获得终端级文件/命令/技能生态。
   - Working Plane 的 Mastra Runtime 在服务端内直接调模型，工具/审批/日志/写回可控性强、与 GraphQL 数据模型深度耦合；但需要自己维护角色 prompt、工具、上下文装配与模型适配，能力广度受自身实现限制；外部 CLI 只通过 MCP 接入或受限 `pi` 转发。
2. **工作流哲学：Chat/事项驱动 vs Task Card/Proposal 驱动**
   - Mira 的工作入口是"说一件事"或开会话，事项从聊天/会话自然长出来；灵活、低摩擦，适合探索性协作，但结构化程度依赖约定与 Host 折叠规则。
   - Working Plane 的工作入口是 Task Card + Team 配置（一次请求可带多角色配置），配套 Proposal 聚合、Memo/Submission/Review 评审门、Research/Stage 报告、ContextMap；结构化、可审计、适合"工作交接与验收"，但上手更重、每步需显式维护。
3. **上下文组织：文件/日志世界 vs 数据目录/索引世界**
   - Mira 的关联靠全局地址/引用/卡片与 `@`，对文件系统友好，工作区 `.mirasim` 可随 Git 提交，聊天记录可直接 grep；但对象分散在文件与日志，复杂状态靠 Host 解释。
   - Working Plane 以工作区 `dataDir`（JSON 索引 + Markdown 正文 + attachments + libSQL）为中心，ContextMap 生成统一 URI 索引并注入 Agent prompt；结构清晰、易做多租户隔离与备份；但目前任务/项目/研究/附件之间主要是层级外键与派生索引，缺少 Mira 那种跨对象的显式链接/反链与稳定消息地址。
4. **专家实例化：可配置的命名助手 vs 代码内角色模板**
   - Mira 的"专家"是产品一等对象：UI/市场创建、独立配置与 Notes、按调用派生任务，非技术成员也能组装"助手团"；Mira Bot 做路由。
   - Working Plane 的"专家"目前是服务端硬编码角色模板 + 每任务 Team 指定的显示名/模型覆盖；更适合预置流程（plan→coding→test→reviewer），但缺少可持久化、可复用、可独立沉淀记忆的团队级专家配置。
5. **模型成本：产品化信用体系 vs 自运维配置**
   - Mira 把"多模型统一余额、BYOK 导入、账号池切换、逐调用成本、团队额度分配"做成产品卖点与收入来源。
   - Working Plane 采用自备 provider/key 的部署模式，没有平台计费层；灵活自控但部署者要自己解决 key 管理（已有 env/config）与成本可见性（目前仅 Mastra observability span，无产品化账本/成本前端）。
6. **隔离形态：本机 Host 沙箱/云空间 vs 服务端多工作区**
   - Mira 天然按"我的电脑"隔离，多人必须显式建协作空间/云空间；本机协作者用 OS 级沙箱隔离受限成员。
   - Working Plane 单实例即可多工作区多用户，靠应用层归属、Scope、数据目录与进程串行写；真正 OS 级文件隔离尚未实现（Agent 工具以 cwd/相对路径限域并保护部分目录），多实例共享同一 JSON 目录无分布式锁（已有文档边界说明）。
7. **知识沉淀粒度**
   - Mira 有"助手级长期记忆（Job+Notes）"与"工作区 Memory/Library 版本化多维表格+引用"，知识可以随助手/团队复用；Mira Bot 还能主动把约定写入多个助手 Job。
   - Working Plane 有强项目档案（Research/Stage/Memo/Review/Proposal）与任务级 working memory，但缺乏助手级长期记忆和结构化表格知识库；ContextMap 仅做摘要索引，跨任务记忆不自动积累。

### 8.5 本应用已有的差异化优势（不要因对标 Mira 而丢掉）

- **纯 B/S、自托管零客户端**：在浏览器即可让多个用户从不同设备进入同一工作区；服务端可 Docker/Redis 水平扩展；适合组织内部部署与数据自持。
- **多租户/实例治理更完整**：多工作区成员、实例级用户角色、禁用/强退、注册策略、审计日志、Agent Fleet 统一吊销、工作区 Agent 策略——这是 Mira 面向个人/小团队产品所不侧重的。
- **结构化协作闭环**：Task Card + Proposal + Memo/Submission/Review + Research/Stage 形成的"计划—执行—提交—评审—验收—沉淀"链条，比 Mira 的聊天式事项更可审计、可度量。
- **显式的任务级 Team 配置**：一个请求同时带 Task Card 和 Team 多角色配置（满足本项目原始目标之一）；模型按角色映射且服务端集中控制。
- **Agent 接入更"平台化"**：7 Scope Agent Token、跨工作区可见性、Apollo MCP 操作文件、服务端 Agent MCP，外部任意 Agent 都能以标准方式接入为团队成员。
- **ContextMap + Agent 上下文预算控制**：按字符预算截断、Research 全文注入上限、上下文地图摘要，属于可解释的服务端上下文工程雏形。

### 8.6 差距与可借鉴建议（仅建议，不执行）

| 优先级 | 建议 | 对标 Mira 的参照 | 与本项目约束的契合 |
| --- | --- | --- | --- |
| P0 | **模型调用与成本可观测性**：在 `agentRun`/Mastra span 上记录 model、provider、token（input/output/cache）、耗时、状态、估算成本；增加 Query/项目用量页与 CSV；敏感信息不入日志 | Mira Usage/traffic ledger、5 维分析、CSV | 服务端已有 `mastra.db` observability；不改变 B/S 架构，满足多用户成本透明 |
| P0 | **Agent 运行可恢复/可观测事件细化**：运行记录、重试、取消、逐步事件与日志查询（已有 `agentRuns`/`agentRunTrace`/`agentRunEvent`，可补人可读 UI 与保留策略） | Mira Session 状态机、stalled/needs-you、后台任务、队列 | 直接增强现有 GraphQL Subscription，不改产品形态 |
| P1 | **命名专家/助手配置（服务端持久化）**：在现有 5 模板外支持工作区级"专家"实体：名称、职责(Job)、角色模板、模型/推理强度、工具/技能白名单、默认工作区、可调用范围、长期 Notes（Background/Lessons/Done）；提供 UI 与市场模板（可先做少量内置模板） | Mira 助手配置/助手市场/独立 Notes/创建入口 | 可复用 `server/agent/config.ts` 模板与 Mastra Memory；保持服务端与多用户 |
| P1 | **上下文链接/引用体系**：为 Task/Proposal/Research/Stage/Attachment/Activity 增加稳定 URI 与双向引用（已部分有 `workingplane://`）；任务/研究引用附件与项目文件时做引用卡片/反链；ContextMap 增加链接关系而不只是摘要列表 | Mira `room#seq`、`mirasim://session/...`、卡片、`link/report`、引用字段、深链 | 与现有 URI/Research/Stage 设计一脉相承，有利于审计与 Agent 检索 |
| P1 | **Make Agent Team 持久化记忆/规则**：当前 Mastra thread = workspace/task/role，仅当前任务；可增加"工作区/角色级长期记忆"与规则文件（类似 Background/Lessons），并明确注入策略与预算 | Mira Job/Notes/standing rules | 在服务端可控，避免 Mira"各助手笔记不共享"的坑 |
| P2 | **并行执行体验**：多会话/运行队列、Steer/Stop&Run、分支/重跑、worktree 隔离、任务状态 Needs you 提示；B/S 下可用服务端任务队列 + 订阅实现 | Mira Sessions/Queue/Branches/Worktrees/Turn Island | 需新增进程/worktree 管理，注意多实例串行写边界 |
| P2 | **多端与自动化**：移动端响应式/推送通知、服务端 cron 自动化（按工作区/任务触发，受权限与预算约束） | Mira 手机 App/Automations/Goals | 可先做 PWA + 服务端 scheduler；保持 B/S 与审计 |
| P2 | **按工作区 Agent 沙箱**：若未来允许受限成员运行 coding Agent，在 Linux 上用容器/bubblewrap 把工作区路径真正隔离（而不仅是路径校验） | Mira per-workspace permissions/Seatbelt | 与现有工作区 rootDir/dataDir 隔离设计匹配，适合自托管部署 |

---

## 9. 证据与来源

### 9.1 官方网页与文档（2026-12-26 访问）

- Mira 官网（中文）：<https://mira.pro/zh>
- 对比 T3 Code（任务指定链接）：<https://mira.pro/compare/zh/t3-code>（另一语言：<https://mira.pro/compare/t3-code>）
- 完整文档纯文本：<https://mira.pro/llms-full.txt>（英文；中文文档页如 `/docs/zh/bots`、`/docs/zh/quickstart` 已交叉核对）
- Agent 入口摘要：<https://mira.pro/llms.txt>
- 关键文档页（中文路径与英文一一对应）：
  - 快速上手 `/docs/zh/quickstart`
  - 工作台 `/docs/zh/workbench`
  - Mira Bot 与助手 `/docs/zh/bots`
  - 核心概念 `/docs/zh/concepts`
  - 并行会话 `/docs/zh/sessions`、排队与引导 `/docs/zh/queue`、分支/重跑/worktree `/docs/zh/branches`、会话互联 `/docs/zh/messaging`
  - 窗格/分组/窗口 `/docs/zh/layout`、文件/Git/终端 `/docs/zh/workspace`
  - 协作空间 `/docs/zh/cloud-hosts`、成员与协作 `/docs/zh/team`、把自己的电脑设为协作空间 `/docs/zh/attach`、组织 `/docs/zh/organizations`
  - 模型/账号/额度 `/docs/zh/models`、用量与成本 `/docs/zh/usage`
  - Skills/MCP/工具 `/docs/zh/skills-tools`、自动化与目标 `/docs/zh/orchestrate`、Computer Use `/docs/zh/computer-use`
  - 手机/其他电脑/SSH `/docs/zh/surfaces`、CLI/TUI/ui-cli `/docs/zh/cli`、数据/记录/隐私 `/docs/zh/privacy`、查阅 `/docs/zh/reference`
- 文章：Use memory to teach Mira how your team works：<https://mira.pro/writing/team-memory>
- 定价/模型价格（以官网为准）：<https://mira.pro/pricing>、<https://mira.pro/models>

### 9.2 本机实测证据（只读）

- 应用包：`/Applications/Mira.app`（`Info.plist`: `CFBundleShortVersionString=0.0.928`, `CFBundleIdentifier=ai.mirasim.app`；`Contents/Resources/app.asar` 42.5 MB / 662 文件；`Contents/Resources/server-main.cjs` 20.7 MB）。
- 运行进程：主进程 `/Applications/Mira.app/Contents/MacOS/Mira` + 本地 Host `server.cjs serve --port 4970`；监听 `127.0.0.1:4970` 及内部端口 4961–4963。
- 本机只读 Host 状态（经 `~/.mirasim/bin/mirasim ui-cli --port 4970 state`）：版本 `0.0.928`，`platform=darwin`，`collab=true`，`chat=true`，`spaceTier=solo`，`relay.mode=cloud`；`agents` 输出默认 `pi`，已安装原版 Agent `antigravity/dsh/pi/opencode`（另有 `gui` 能力）。
- Computer use 实际浏览到的页面：
  - 消息：Mira Bot 私信（用户问 git"后悔药"速查表；Mira Bot 回复表格）与右侧"工具/应用/新人"栏。
  - 成员：助手 1（Mira Bot，职责"空间的协调者：把事情派给合适的助手，跟进度"）+ 成员 1（math4mad，owner）；"助手市场 8 个助手团 · 19 个助手"；"新建助手"表单字段（名字、职责、智能体 Pi、模型、推理强度、额度来源、工作区、给谁用、可以调用、技能、MCP 服务器）；助手市场页 8 个团/19 个助手及每团职责。
  - 事项：1 条事项（来自聊天）与目标区（进行中 0）。
  - 资料库：新建文档/新建多维表格/上传文件，最近打开 1 个未命名文档。
  - 工作区：Default-Workspace 与"助手"工作区，Files/Git/Memory 标签，空文件夹提示。
  - 自动化：0 条，预设示例（工作日 9 点汇总提交/每 30 分钟检查 CI/明天下午提醒回邮件/周一整理周报）。
  - 设置：模型页（供应商/接口地址/API key/扫描；DeepSeek/Kimi/GLM/Qwen/OpenRouter/OpenAI 直连/Anthropic 直连/MiniMax/豆包 Seed；导入已有配置/自定义端点/复制到其他设备）、插件页（已添加 Computer Use（内置，默认关）、全网数据（内置，默认开）；可添加 190；热门连接器等）。
- 本机文件布局：`~/.mirasim/`（`chat/`、`docs/`、`sessions/pi/<id>/{record.json,turns.jsonl,workspace}`、`skills/`、`assistant-skills/`、`bin/`、`run/local-4970.token`、`setting.json` 等）；`~/.mirasim/chat/assistants.json` 的 Mira Bot 条目；`~/.mirasim/chat/README.md`（v43，聊天日志/房间/助手/事项/链接/卡片规范）；`~/.mirasim/docs/INDEX.md` 与 `README.md`（Library 规范）。
- 本机模型/用量只读：`relay`（relay.mirasim.ai，region-blocked）、`egress`（HTTP 429 region restriction）、`traffic calls --limit 3`（仅 1 条 Mira Bot 调用记录）、`models`（providers/profiles 为空）、`roster --agent pi`（entries 为空）。

### 9.3 本仓库证据

- `README.md`、`llms.txt`、`docs/architecture.md`、`docs/agent-guide.md`、`mcp/README.md`
- `server/agent/config.ts`（角色模板/默认模型/工具白名单/环境变量优先级）
- `server/agent/context.ts`（Agent 上下文装配：任务卡、活动、ContextMap、Research、预算截断）
- `server/agent/mastraRuntime.ts`（libSQL `mastra.db`、Memory：lastMessages=8 + thread working memory；resource=workspace，thread=workspace/task/role）
- `server/agent/tools.ts`（list_files/read_file/search_files/write_file/run_command/dispatch_cli_agent）
- `server/agent/team.ts`（Task.team → 角色 override 校验）
- `server/contextMap.ts`（集中索引任务笔记/备忘录/评论/研究及 `workingplane://` URI）
- `server/research.ts`（Research/*.md 自动发现）
- `src/domain/projectTabs.ts`（项目页签清单：overview/board/chat/calendar/forms/proposals/attachments/local/list/pending/archive/timeline/stage/git/research）
- `package.json`（依赖：Apollo Server 6/Client 4、graphql-ws、Mastra 1.91、@mastra/memory、@mastra/mcp、@mastra/libsql、ioredis、React 19、Vite 8 等）

---

## 10. 局限与待核实

1. **未真实执行会改变用户状态/产生费用的操作**：未创建助手、未发送新任务、未操作团队/云空间、未配对手机、未开启 Computer Use、未发布/付费加入、未导出数据。本机观察仅覆盖单人本地免费形态，团队空间/云端功能以官方文档为准。
2. **未逆向 Mira 源码**：`app.asar` 与 `server-main.cjs` 为压缩打包产物；本报告对内部实现（如 relay 协议、评分卡具体模型、Space Apps 沙箱）只描述外部可观察行为与官方文档口径，未深入逆向。
3. **官方营销数字未独立验证**：如"35 平台 128 接口""最高 5 倍用量""190+ 连接器""11 个原版 Agent""8 个助手团 19 个助手"等，本机只验证了本机可见部分（助手团数量、插件页 190 可添加、本机可用 Agent 列表、模型目录）；其他属于官网/文档口径。
4. **区域限制**：本机网络下 Mira 平台额度/云空间被地区限制（relay region-blocked / 429），因此无法实测平台 credit 的完整扣费链路与团队空间/云空间；本地自带账号路线可用。
5. **版本/时间**：Mira 迭代很快（本机 0.0.928，文档存在 11 月/12 月界面与能力变更，如 2026-10-25 助手任务派发规则、11 月起新版界面默认），报告日期为 2026-12-26，之后版本可能变化；价格以 mira.pro/pricing 为准。
6. **Working Plane 对比以当前仓库为准**：当前 `HEAD` 为 `5917776`（feat(agent): support multi-model YAML config and document it in quick start）；未执行 `pnpm check`/端到端启动来验证全部功能，只做静态代码/文档核对与既有文档引用。
7. **本报告的"电脑使用"方式**：使用 Mira 自带 `ui-cli` 的窗口语义命令（`place.open`、`click`、`dom`、`screenshot`、`settings.open`）进行只读浏览；这是 Mira 对"操作应用窗口"的官方脚本接口，不是原始鼠标像素点击；已实际读取界面文本与截图，未通过脚本修改任何配置。若需像素级 computer use 复核，可另用其 `computer_repl`/原生 GUI 自动化再验证。
