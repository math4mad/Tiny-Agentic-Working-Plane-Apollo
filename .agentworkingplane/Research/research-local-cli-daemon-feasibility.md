# 本地 CLI daemon 实现可行性调研（TypeScript 优先）

> 日期：2026-12-30
> 对应任务：`ed6e16ef-f873-4c38-a1c4-afd656acb1b8`（调研本地 CLI daemon 的实现可行性（TypeScript 优先））
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/ed6e16ef-f873-4c38-a1c4-afd656acb1b8`
> 背景：承接 [Multica 调研报告](./research-multica-app.md) 中「本地 CLI daemon 属于战略级新方向」的结论，单独评估**现在**实现的可能性、实现语言（优选 TypeScript）、最小架构、工作量与风险。
> 范围：只调研与设计评估；**不修改产品代码**，不启动/修改任何本地 CLI 执行，不记录任何密钥。

---

## 1. 结论摘要

1. **总体可行性：中高（有条件可行）**。
   - **技术可行性：高（约 75%~85%）**——本仓库已经具备实现一个受控 MVP 所需的大部分基础：TypeScript 全栈、GraphQL + Subscriptions、Agent Token / 工作区隔离、AgentRun 生命周期与事件流、`pi --mode rpc` 子进程适配代码、项目分支/worktree 检测与命令白名单执行模式。缺的不是底层能力，而是「Runtime 实体 + 队列/租约/心跳 + daemon 协议 + 本地项目目录绑定 + 结果回写」这些**增量模块**。
   - **产品/安全成熟度：中（约 50%~60%）**——daemon 以用户身份运行任意 coding CLI，天然拥有该用户全部文件权限（Multica 自己也明确「不做文件系统沙箱」）。要做成多人共享的功能，必须先定义清楚信任边界、允许目录、令牌范围、审批/审计与「不沙箱」风险告知。
   - **完整对标 Multica（31 种 CLI、Environments、Squads、Wakeups、PR/CI、云/桌面/移动多端）：低**——那是数量级更大的产品工程，不建议一次进入。
2. **推进建议**：**值得作为一个独立 Proposal 立项，但先做单机单 CLI 的 PoC 切片**（3~5 人日），验证「服务端入队 → 本地 daemon 领取 → 本地 `pi` CLI 在 worktree 执行 → 事件流回传 → 服务端生成 Memo/Submission → 任务进入 review」端到端闭环；确认收益后再投入 2~4 周做 MVP。**不要顺手把 daemon 塞进现有服务端 Agent Runtime**，两者执行模型与信任边界不同。
3. **语言结论：推荐 TypeScript（Node.js），且现在就可以用 TypeScript 落地**：
   - 服务端、前端、MCP 操作、领域模型、测试已经全部是 TypeScript（Node 26 / pnpm / esbuild / tsx / Vitest / zod / GraphQL）；
   - 协议类型、生命周期状态、失败分类、Prompt 装配、事件格式可直接复用/共享，避免 Go/Rust 带来第二套 schema 与类型漂移；
   - 本仓库已有 `child_process.spawn` + `readline` + `AbortSignal` + `dispatchPiRpc` 的真实实现，Node 做本地 CLI 进程编排完全够用；
   - 分发路径清晰：先用 `esbuild` 打单文件 ESM（沿用 `build:server` 模式）或 npm 包分发（目标用户是开发者，Node 是基本环境）；若后续需要无 Node 单二进制，可用 **Bun compile**（本机已装 Bun 1.4.3）或 **Node SEA** 产出独立可执行文件，必要时再评估 Go/Rust，而不是现在上双语言。
   - **不选 Go/Rust 作为首选**：单二进制/低内存/并发是它们的优势，但会复制 GraphQL/领域/事件同步逻辑、抬高维护成本，且当前瓶颈是设计与安全而非运行时性能；Rust 开发成本更高，收益不匹配。
4. **当前代码已有的可复用资产（重要，显著降低可行性风险）**：
   - `server/agent/lifecycle.ts`：统一状态机 `queued / running / waiting_approval / waiting_input / completed / failed / cancelled`（已包含 `queued`，但当前 `runAgent` 是同步启动，未真正作为队列使用）；
   - `server/agent/runs.ts`、`eventStore.ts`、`events.ts`：`AgentRunRecord`、run 内单调 `seq`、持久化事件回放、`agentRunEvent` GraphQL Subscription；前端已能消费流式事件；
   - `server/context.ts` / `server/agents.ts`：`wp_agent_...` Bearer 鉴权、7 个 Scope、按工作区隔离、`allowedProjectIds` / `readOnly` / 月度预算；
   - `server/agent/workspace.ts`：`dispatchPiRpc` 已实现 `pi --mode rpc --no-session` 的 JSON 事件解析、超时、Abort、最小环境变量子进程；`runWorkspaceCommand` 有白名单、无 shell、输出上限、杀进程；
   - `server/gitBranchAlignment.ts` / `server/repo.ts` / `server/projectBranches.ts`：git worktree 列表解析、分支对齐计划、Project Branch 语义；
   - `server/index.ts`：已有 HTTP + WebSocket（graphql-ws）同端口、`/graphql`、`/mcp`、`/agent-mcp`，daemon 可复用 GraphQL 作为唯一协议面；
   - `package.json` 已有 `ws`、`graphql-ws`、`graphql`、`zod`、`yaml`、`esbuild`、`tsx`、`vitest`；本机有 `pi`、`opencode`、`omp`、`traecli` 等 CLI（`claude` / `codex` 当前未安装）。
5. **当前代码的关键缺口（必须新增）**：
   1. **没有 Runtime/daemon 实体**：无「电脑 + CLI」注册、在线/离线、心跳、能力（支持的 CLI/版本）、所有权/共享；
   2. **没有真正的运行队列与领取协议**：`runAgent` 是请求内同步执行；`activeRuns` 在进程内存；取消/重试无法跨进程或跨重启；
   3. **AgentRunRecord 缺本地执行字段**：`executionMode`、`runtimeId`、`workDir`（不要对外泄露本机绝对路径）、`leaseId`/心跳、等待/派发状态、外部 CLI usage 结构；
   4. **没有 daemon 专用凭据与 Scope**：现有 Agent Token 是长生命周期工作区 Token，不适合作为「可长期驻留 daemon」的唯一凭据；建议新增 `wp_daemon_...`（注册/心跳/领取）与 run-scoped 短期 Token；
   5. **无本地项目目录绑定模型**：daemon 侧需要显式配置「项目 ↔ 本机目录 ↔ 执行模式（worktree/in_place）」；当前服务端没有 ProjectResource 实体；
   6. **无外部 CLI 结果回写协议**：需新增 daemon→服务端事件批量上报 / 完成上报 mutation，由服务端写 Memo/Submission/用量/审计（不能让远端 daemon 直接改服务端文件）；
   7. **Provider 适配只有 `pi` 一种**且逻辑在 `server/agent/workspace.ts` 内耦合了服务端 storage，需要把 RPC 解析/进程管理抽成 daemon 可复用的独立模块；
   8. **无 daemon 运维面**：CLI 包、登录/配置、系统服务/自启动、升级、日志、锁文件、Windows 进程树清理、UI Runtime 状态页、审计/告警。
6. **第一推荐 MVP（M1）范围**（详见 §5）：TypeScript daemon CLI + 服务端 Runtime 表/令牌 + 队列/租约/心跳 + `pi`（复用现有 RPC 实现）与 `opencode` 两个 adapter + 显式本地目录绑定 + git worktree 隔离 + GraphQL 事件回传 + 服务端生成 Memo/Submission/用量 + Runtimes UI + 审计；**不**做 31 tools、Environments、本地沙箱、自动 PR、Steering、自动更新。预计 **15~25 人日**（单人、熟悉仓库）可达到可演示/可内部 dogfooding 的 MVP；PoC **3~5 人日**；后续产品化 M2 另计 20~40 人日。

---

## 2. 调研方法与依据

### 2.1 本仓库只读检查

- `package.json`、`tsconfig*.json`、`pnpm-workspace.yaml`、`vite.config.ts`、`vitest.config.ts`（构建/测试/依赖现状）
- `server/index.ts`、`server/context.ts`、`server/agents.ts`、`server/storage.ts`（协议面、鉴权、工作区隔离、写入队列）
- `server/agent/runtime.ts`、`pipeline.ts`、`tools.ts`、`workspace.ts`、`config.ts`、`runs.ts`、`lifecycle.ts`、`events.ts`、`eventStore.ts`、`sessionInput.ts`、`mcp.ts`（当前服务端 Agent 执行、CLI 转发、事件与生命周期）
- `server/graphql/schema.ts`、`server/graphql/resolvers.ts`（AgentRun/Subscription/Mutation 现状）
- `server/repo.ts`、`server/gitBranchAlignment.ts`、`server/projectBranches.ts`（git/worktree 能力）
- `docs/architecture.md`、`docs/agent-guide.md`、`docs/agent-run-lifecycle.md`、`docs/linear-p1.md`（既有设计边界）
- 本机工具可用性（只读 `command -v` / 版本）：Node `v26.15.1`、pnpm `12.21.0`、Bun `1.4.3`、`pi`、`opencode`、`omp`、`traecli`、`git`、`gh` 可用；`claude` / `codex` 当前不在 PATH。

### 2.2 参考 Multica 的实现方式（用于对照）

来自 [Multica 调研报告](./research-multica-app.md) 与官方文档：

- `daemon` 是运行在用户电脑上的后台进程；`Runtime = 电脑 + AI coding CLI/自定义 profile`；
- daemon 通过 WebSocket + 轮询连接服务端，心跳约 15 秒，领取 run、启动 CLI、回传进度；
- 每 Run 独立工作目录 `<workspaces root>/<workspace>/<issue-run>/workdir`，git 仓库默认 worktree，本地目录 `in_place`（串行）/`worktree`（并行）；
- Run 生命周期完整（`deferred/queued/dispatched/waiting_local_directory/running/completed/failed/cancelled`）、平台/工具失败码、有限自动重试、stop/retry/`--fresh`；
- `MULTICA_TOKEN` 是 run-scoped 临时凭据，不能冒充用户或其他 Agent；
- daemon 负责执行，服务端记录协调；**明确不提供文件系统沙箱**，边界应由 OS 用户/容器/VM 提供。

本次评估把 Multica 的这些做法作为参照，但只采纳与当前「Apollo GraphQL B/S + 文件存储 + 现有 Agent 生命周期」匹配的部分，不照搬其 Go/Postgres/Electron 架构。

---

## 3. 现在实现的可能性评估

### 3.1 分维度打分

| 维度 | 可行性 | 依据 | 主要障碍 |
| --- | --- | --- | --- |
| 协议与 API 设计 | 高（85%） | 已有 GraphQL schema/resolver + WS 订阅 + Agent Token/工作区上下文 | 需新增 Runtime/本地 Run/事件上报等类型与 resolver |
| 服务端队列/生命周期 | 中高（75%） | 已有 `queued` 状态、迁移校验、事件持久化、run 列表/重试 UI | `runAgent` 同步、`activeRuns` 内存态、JSON 单进程写队列需适配并发/多实例 |
| 本地 CLI 适配 | 高（80%，限 1~2 个 CLI） | 已有可运行的 `dispatchPiRpc`（`pi --mode rpc`）+ 进程控制 | 目前只有 `pi`；不同 CLI 的 JSON 流/会话/权限参数差异大；Windows 进程树清理需补 |
| 工作目录与隔离 | 中高（70%） | 已有 worktree 解析/Project Branch/分支对齐思路 | 需要 daemon 侧本地目录白名单、显式绑定、worktree 创建/清理/锁、in_place 风险控制 |
| 结果回写与证据链 | 高（85%） | 服务端可直接复用 `createMemo/createSubmission/recordModelUsage`；事件可复用 `emitAgentRunEvent` | 需设计 daemon 上报协议/幂等/重放；本地 CLI 输出与 usage 解析不完整 |
| 鉴权与安全 | 中（55%） | Bearer Token/Scope 模型成熟，可加 daemon token + run token | 本地 CLI 拥有用户全权限，无沙箱；需审批、目录边界、脱敏、审计、吊销；多人共享时的信任模型 |
| 分发与运维 | 中（55%） | TS + esbuild/npm 可直接用；本机有 Node 26/Bun | 非开发者电脑需要单二进制/安装器/签名；自启动、升级、锁、日志、离线重连需补齐 |
| 测试与回归 | 高（80%） | Vitest 已有；可对协议/状态机/适配器用 fake CLI 做集成测试 | 需要新增真实 CLI 烟测（可用 `pi`/`opencode`）与超时/取消/断线故障测试 |
| **综合（受控 MVP）** | **中高（约 75%~80%）** | 增量可落地，关键底座已有 | 安全治理 + 队列/租约 + daemon 运维是主要工作量 |

### 3.2 「已有一部分」的澄清：现有 `dispatch_cli_agent` 不是 daemon

当前 `server/agent/tools.ts` 的 `dispatch_cli_agent` + `server/agent/workspace.ts` 的 `dispatchPiRpc` 已经能在**运行服务端进程的那台机器**上：

- 以 `pi --mode rpc --no-session` 启动子进程，cwd 为当前工作区根目录；
- 解析 `message_update / assistantMessageEvent.text_delta` 等 JSON 行事件并流式发到 `agentRunEvent`（role=`cli:pi`）；
- 完成/失败后写入一条 `CLI(pi) 执行记录` Memo；
- 使用最小环境变量（只保留 PATH/HOME/USER/LANG/TMPDIR/SHELL/TERM 等）且受审批策略控制。

这证明「Node 子进程驱动本地 CLI + 事件流 + 写回 Memo」在技术上已经跑通，**但**它：

- 只能运行在**服务器所在主机**（服务端 cwd 是服务端工作区根目录），不是用户电脑上的 daemon；
- 没有队列/runtime/心跳/离线等待/租约/多机并发；
- 只有 `pi` 一种 CLI，且与 `server/storage` 的 `activeWorkspace()` 耦合；
- 没有项目本地目录绑定/worktree 隔离/in_place 控制；
- 是「服务端 Agent 的一个工具调用」，不是「本地独立执行主体」。

因此，本地 daemon 的**增量**是明确的，而不是从零造轮子。

### 3.3 什么时候「值得做」与「不值得做」

**值得做的前提**：
- 产品目标明确需要「驱动用户电脑上已有的 Claude Code / Codex / OpenCode / Pi 等订阅/CLI」，而不是只靠服务端模型 API；
- 接受「本地执行 = 用户权限、非沙箱」的安全现实，并愿意做显式授权、目录绑定、审计、风险提示；
- 愿意为 daemon 协议/队列/运行时 UI 投入 2~4 周 MVP 及后续维护。

**不值得做/应终止的情况**：
- 只是想让服务端 Agent 更能写代码/跑测试：继续增强现有 `run_command` / `dispatch_cli_agent`（支持更多 CLI、异步任务、工作区审批）即可，不需要独立 daemon；
- 目标用户主要是无 Node/无开发环境的普通用户且要求一键安装：需要额外的签名安装包/容器/桌面壳投入，超出当前 B/S 定位；
- 无法解决「多人工作区中谁有权在谁的电脑上跑什么目录」的权限模型：先不要开放共享，只做单用户/owner 本地运行；
- 要求一次支持 31 种 CLI：先选 1~2 种验证价值（本机可用 `pi` + `opencode`）。

---

## 4. 语言选择：为什么推荐 TypeScript

### 4.1 候选对比

| 维度 | TypeScript / Node.js（推荐） | Go | Rust |
| --- | --- | --- | --- |
| 与现有仓库一致性 | **最高**：server/前端/领域/测试全 TS；共享类型与校验直接复用 | 低：需要维护第二套 GraphQL/领域模型 | 低：同 Go，且开发成本更高 |
| 复用现有代码 | 可直接抽 `dispatchPiRpc` 的 RPC/session/事件解析、生命周期常量、失败分类、`AgentRunEvent` 结构、`zod` schema | 需用 Go 重写协议/模型/适配 | 需用 Rust 重写且异步/生命周期复杂 |
| 进程管理能力 | Node `child_process.spawn` + streams + `AbortSignal` + `readline` 已在本仓库验证；需要时可用 `node-pty`、`tree-kill`/平台原生命令 | `os/exec` 很强，跨平台进程组成熟 | `tokio::process` 很强，但样板多 |
| 网络/流式/订阅 | `fetch`/`ws`/`graphql-ws` 现有；GraphQL 协议天然 | 好（net/http + WebSocket 库） | 好但生态/学习成本高 |
| 分发（MVP → 产品化） | 开发者用户：npm/`npx` + esbuild 单文件 ESM（同现有 `build:server`）；无需额外运行时；需要单二进制时可用 **Bun compile**（本机 Bun 1.4.3）或 **Node SEA**（Node 26，单文件可执行）；桌面安装器/签名后续做 | **单二进制最成熟**、跨平台交叉编译容易、无运行时依赖 | 单二进制/性能极佳，但编译/签名/开发成本更高 |
| 性能/内存 | 对空闲 daemon（几十 MB~百 MB 级）足够；真正重活在子进程 CLI；并发几十 run 可接受 | 更省内存/启动更快 | 最优但非瓶颈 |
| 开发速度与可维护性 | **最快**，团队同栈，Vitest 直接测 | 中，需双栈维护 | 慢，招聘/维护成本高 |
| 跨平台系统集成 | 需要自己处理 Windows 进程树（`taskkill /T /F`）、自启动（LaunchAgent/systemd/schtasks）、密钥存储（0600 文件，后续 keyring）；可解 | 标准库/生态更顺 | 需自己写平台代码 + FFI/库 |
| 何时更合适 | 当前阶段（MVP、内部 dogfood、开发者用户） | 明确要做「无 Node 环境的大规模单二进制 daemon」且团队接受 Go 双栈 | 对资源/安全隔离/极致性能有硬要求且愿付成本 |

### 4.2 结论与落地方式

**选择 TypeScript（Node.js LTS，建议 `>=20`/当前 22/26 均可），作为 monorepo workspace 包或 `daemon/` 目录**：

1. **源码组织建议**：
   - 新增 `packages/daemon/` 或 `daemon/`（pnpm workspace 目前只有 `workspaces/*` 数据目录，不是 JS workspace；可在根 `package.json` 加 `daemon:*` scripts，或使用 `daemon/package.json` 独立包）；
   - 共享模块：把纯逻辑抽到 `packages/cli-runtime` 或 `src/domain/cliRuntime.ts`（CLI 事件类型、RPC 解析、适配器接口），服务端现有 `dispatchPiRpc` 可改为引用它，daemon 直接复用；
   - daemon 依赖尽量少：Node 内置 `fetch`/`child_process`/`readline`/`fs` + 现有 `ws`/`graphql-ws` 或轻量 GraphQL 请求（`graphql` 包可省略，直接发 JSON query），避免把前端/Apollo/Mastra 依赖带进 daemon 包；
   - 构建：esbuild 打包为 `dist-daemon/index.mjs`（或 `bin/working-plane-daemon`），shebang `#!/usr/bin/env node`，`package.json` 提供 `bin`；可发布 npm 或随仓库发布 tarball；后续如果必须无 Node 安装，再加 `bun build --compile` / Node SEA 产物（需处理原生依赖、签名、自动更新）。
2. **不建议现在用 Go/Rust 的核心理由**：当前 90% 的复杂度在协议、状态机、权限与安全设计，而不是语言性能；换语言会复制 schema/领域/事件逻辑并引入双栈 CI、双套发布与类型对齐成本，违背「当前仓库 TS 全栈」优势。只有当你明确要做「面向非开发者、零运行时、大规模跨平台桌面/服务器分发」的单二进制产品时，才值得重新评估 Go（或 Rust）。
3. **TS 的限制与对策**：
   - 启动/内存：单 daemon 几十 MB 级可接受；不要内嵌浏览器/Mastra/重型框架；
   - Windows 进程管理：Node 默认不提供进程组/job object，MVP 先在 macOS/Linux 跑通（与 Multica 类似，Environments 也是 macOS/Linux 先行），Windows 用 `taskkill /T /F` + 后续 job object；文档明示支持矩阵；
   - 崩溃恢复/自启动：用锁文件 + 单实例端口/文件锁；macOS `launchd`、Linux `systemd --user`、Windows 计划任务后续补；MVP 先 `wp-daemon start` 前台/后台运行；
   - 密钥存储：MVP 使用 `~/.workingplane/daemon.json`（0600 权限）或环境变量，后续可选系统 keyring（原生模块增加打包复杂度，先不进 MVP）。

---

## 5. 最小可行架构设计（MVP）

### 5.1 组件与边界

```text
Browser
  └─ GraphQL / WS /graphql（现有）
                 │
Server（现有 Node/Apollo）
  ├─ 现有 Task / Activity / AgentRun / EventStore / Usage / Audit
  ├─ 新增 LocalRuntime 管理（注册 / 心跳 / 在线状态 / 能力）
  ├─ 新增 Local Run 队列与租约（enqueue / claim / lease / heartbeat / cancel / finalize）
  └─ 新增 daemon 协议 GraphQL mutations + localRuntimeCommand subscription
                 ▲ 出站 HTTPS/WSS（daemon 主动连接，无需开放入站端口）
                 │
Local daemon（新 TypeScript CLI，运行在用户电脑）
  ├─ 登录/配置（serverUrl + daemon token，0600 本地文件）
  ├─ runtime 探测（pi / opencode / 将来 claude / codex）
  ├─ 本地项目绑定（projectId → 本机目录 + worktree/in_place）
  ├─ 队列轮询 + 领取 + 心跳 + 取消监听
  ├─ CLI adapter（spawn 子进程、解析流式事件、超时/杀进程组）
  └─ 事件批量上报 + 结果上报（不直接写服务端文件）
```

**关键原则**：
- daemon **只主动出站连接**（HTTPS/WSS），不需要公网入站端口；
- 本地目录路径**不上传/不对其他用户暴露**（daemon 本地配置 `projectId → path`；服务端只下发 projectId / 资源逻辑标识）；如要显示，仅显示「该运行时已绑定项目 X」；
- 服务端仍是唯一真相：任务、事件、用量、Memo/Submission、审计全部由服务端落盘；daemon 只上报标准化事件与结果。

### 5.2 新增核心实体（设计草案）

```text
LocalRuntime
  id, workspaceId, ownerUserId, name, machineLabel (可选脱敏), os, arch
  cliTool ('pi' | 'opencode' | ...), cliVersion?, capabilities[]
  status ('online' | 'offline' | 'disabled'), lastHeartbeatAt, createdAt, revokedAt?
  agentTokenId? / daemonTokenId (一处绑定，用于吊销与审计)

LocalRun（可扩展 AgentRunRecord 或独立引用；推荐扩展 AgentRunRecord 字段）
  runId, taskId, projectId, workspaceId, role, actorName, model/CLI label
  executionMode: 'server' | 'local'
  runtimeId, leaseId, leaseExpiresAt, heartbeatAt
  status/lifecycleState: queued → running(waiting_*) → completed/failed/cancelled
  triggerSource: 'manual' | 'automation' | 'wakeup' | ...
  workdirLabel (仅相对/逻辑名，不存绝对路径给前端)
  inputTokens/outputTokens/cost?（由 daemon 提供，服务端记账）
  failureCategory / failureReason

LocalProjectBinding（MVP 可先只存 daemon 本地配置，服务端只登记 projectId + runtimeId 可运行）
  projectId, runtimeId, repoUrl? / ref?, mode ('worktree' | 'in_place'), enabled

DaemonToken（新 Token 类型，与 wp_agent_ 分离）
  id, workspaceId, name, tokenHash, scopes: ['RUNTIME_WRITE','RUN_EXECUTE']?, revokedAt
  （或者复用 Agent Token 增加 RUNTIME 专属 scope；推荐独立前缀 wp_daemon_ 与独立吊销）
```

### 5.3 协议（复用 GraphQL，最小 mutation/query 集合）

| 方向 | 操作 | 说明 |
| --- | --- | --- |
| Human/UI | `createLocalRuntimeToken(input)` / `revokeLocalRuntimeToken(id)` / `localRuntimes` | 生成 daemon 登录令牌（只显示一次，存哈希），查看在线/离线/版本/当前运行数 |
| Daemon 启动 | `registerLocalRuntime(input: { name, os, arch, tools: [{tool, version}] })` | 用 daemon token 认证；返回/更新 runtime 记录；重复启动幂等 |
| 心跳 | `heartbeatLocalRuntime(runtimeId, { load, activeRunIds, tools })` | 每 15s；服务端超时（如 45~90s）标 offline；响应可附带待执行取消/新任务提示 |
| 入队 | `enqueueLocalRun(input: { taskId, runtimeId, role, expertId?, extraInstructions? })` | 创建 `AgentRunRecord`（`queued`、`executionMode=local`）；校验任务可见性/预算/委派；前端或 Automation/Wakeup 调用 |
| 领取 | `claimLocalRun(runtimeId, { capabilities })` | 原子领取下一条 queued run：写 `leaseId`/过期时间，迁移 `queued→running`（或 `dispatched→running`）；返回 run 上下文（任务/提示词/资源/超时/模型/工作目录策略标识）；无任务返回 null（也可长轮询 25s 降低延迟） |
| 事件上报 | `appendLocalRunEvents(runId, leaseId, events[])` | 批量上报（建议 100~300ms 或 N 条），服务端复用 `emitAgentRunEvent` 写 seq/持久化/WS 广播；仅接受租约持有者 |
| 完成/失败 | `completeLocalRun(runId, leaseId, { output, changedFiles?, commitHash?, branch?, usage?, durationMs? })` / `failLocalRun(runId, leaseId, { code, message })` | 服务端校验租约/幂等，迁移终态；完成时：
- 创建 Memo（输出/执行摘要）
- 有代码变更时创建 Submission（`hash=commit:...`、`machine`、`note`）
- 记录 usage 账本（token/cost 可缺省）
- 可选：若任务处于 in_progress 且调用方配置 autoSubmitReview，则触发既有 `review` 流转（仍经过证据门禁）
- 写审计 `local_run.*` |
| 取消/输入 | `cancelAgentRun(runId)`（复用扩展） / `requestLocalRunInput`? | 服务端通过 `localRuntimeCommand(runtimeId)` WS 订阅推送 `cancel` / `steer` / `input`；daemon 收到后先向 CLI 发 abort/信号再杀进程组；断线兜底：claim/心跳响应携带 `cancelledRunIds` |
| 状态同步 | 扩展 `AgentRunRecord` 字段 + 现有 `agentRunEvent` / `agentRuns` / `agentRunList` | 前端 TaskDetail/RunsPanel 基本可复用；新增 runtime 标签/transcript |
| 命令订阅 | `Subscription.localRuntimeCommand(runtimeId)` | 仅返回该 runtime 的取消/消息命令；daemon 使用同一 GraphQL WS + `Authorization` |

**事件归一化模型**（与现有 `AgentRunEvent` 对齐）：

```text
started | state_changed | step_started | step_finished | tool_started | tool_finished
| delta | waiting_input | waiting_resumed | completed | failed | cancelled
```

`pi` adapter 可复用现有 `dispatchPiRpc` 的 `message_update / assistantMessageEvent.text_delta` 解析；`opencode` 用其非交互 JSON/事件输出适配；适配器输出统一 `CliEvent[]`/usage 结构；对未知事件忽略但计数，超长输出截断。

### 5.4 daemon 侧工作目录与安全边界

1. **本地项目绑定**：`wp-daemon project bind <projectId> <localDir> [--mode worktree|in_place] [--allow-in-place]`，配置存本地（如 `~/.workingplane/daemon.json` 或 `~/.config/workingplane-daemon/config.json`），权限 0600；
2. **路径校验**：必须绝对路径且存在；拒绝根目录、家目录本身、`/etc`、`/usr`、`/var`、`/tmp`、Windows 系统目录等（可复用 Multica 规则思路）；解析 symlink realpath 后再校验目录在允许列表内；每个项目每 daemon 一个绑定；
3. **worktree 模式（默认）**：对 git 仓库用 `git worktree add` 创建每 Run 独立目录（如 `<repo-parent>/<repo>-worktrees/<branch-slug>` 或 `<repo>/.workingplane-worktrees/<runId>`），执行完成后保留/清理策略（失败保留便于排查，成功可保留供 Human 检查，定期清理）；分支命名含任务标识便于 PR 关联；
4. **in_place 模式（默认关闭，需显式确认）**：直接修改用户当前工作目录与未提交文件，同一目录串行（文件锁），界面/CLI 明示「会改你当前分支」；不自动 commit/push，除非显式配置；
5. **进程执行**：`spawn(binary, args, { cwd, env: minimalEnv, shell:false, detached: process.platform !== 'win32' })`；Unix 杀进程组 `process.kill(-pid)`，Windows `taskkill /T /F`；超时 + 心跳 + 取消三级保护；stdin 关闭或按 CLI 协议发送 abort；
6. **环境与凭据**：不向 CLI 传服务端模型 Key；仅传最小 `PATH/HOME/...` + 必要 CLI 自身登录环境；run-scoped token（若注入）只绑定当前 runId/任务/允许工具，泄漏时服务端可即时吊销，且不能冒充 Human/其他 Agent；
7. **不沙箱告知**：daemon 运行在用户权限下，CLI 可读取该用户全部文件；文档与首次运行提示必须明示；推荐「专用系统用户 / 容器 / VM」；服务端只允许工作区 owner/admin 或本机 owner 注册/绑定，且可一键停用/吊销 Runtime/Token；
8. **审计**：`local_runtime.registered / token.created / token.revoked / local_run.queued / claimed / completed / failed / cancelled`；记录不保存敏感全文；事件/transcript 可配置截断与脱敏（复用 `server/sensitiveScan` 脱敏思路）。

### 5.5 与现有任务卡流程的衔接

- 本地 Run 仍然挂在 Task 上，`role` 可为 `coding` / `test`（后续支持 `plan/research` 只读 Run），走现有 `AgentRunRecord`/`AgentRunEvent`/用量账本/预算；
- **证据门禁不变**：本地 Run 只是「产生证据的执行方式」；完成后服务端生成 Memo/Submission；Agent/daemon 不能直接把任务设 `completed`；进入 `review` 仍需本轮 Memo/Submission，Human 终审；
- **任务状态**：MVP 建议由 UI/Human 在 run 完成后点击「提交评审」，或由服务端 finalize 规则按项目设置自动 `in_progress → review`（必须校验 `EVIDENCE_REQUIRED` 与当前 claim/attempt）；不要默认自动 `completed`；
- **与现有 `dispatch_cli_agent` 关系**：保留服务端同机 `dispatch_cli_agent` 兼容；新增的 daemon 是独立执行路径，二者共享底层 CLI adapter 与事件模型，避免行为分裂。

### 5.6 分阶段切片与工作量估算（单人、熟悉仓库，含测试/文档）

| 阶段 | 内容 | 估算 | 验收标准 |
| --- | --- | --- | --- |
| **M0 PoC（推荐先做）** | `daemon/` TS 原型：配置 serverUrl+daemon token（或临时用 Agent Token）；服务端最小 `LocalRuntime` 表/路由；轮询领取一条 `LocalRun`；仅 `pi` adapter（复用 `dispatchPiRpc` 解析逻辑）；在临时 worktree 执行一个测试任务；事件批量上报 + 完成生成 Memo/Submission；端到端演示 | **3~5 人日** | 本机 `wp-daemon start` 后，从 UI/GraphQL 发起一次本地 run，能在 Task Runs/事件流看到流式输出，完成后任务有 Memo/Submission，人工可 review；中途可取消 |
| **M1 MVP** | 正式 Runtime/daemon token/注册/心跳/在线状态；租约+幂等+离线判定+重启恢复；`pi` + `opencode` 适配器；项目本地绑定 + 默认 worktree + 串行/目录锁；服务端 finalize/usage/audit/失败分类；Runtimes 设置页 + Task 运行入口 + transcript 展示；Vitest 协议/适配器/fake CLI 测试 + 真机烟测 | **15~25 人日**（约 2~4 周） | 两个 CLI 可跑通；服务端/浏览器可见 runtime 在线与 run 进度/取消/失败原因；权限/审计通过评审；不破坏现有服务端 run 与任务状态机 |
| **M2 产品化增强** | 多 runtime/并发上限/队列优先级；Project Resources（仓库 URL/ref、本地目录元数据）；Steer/评论队列/Needs Input 对接；PR/CI 事件（可选）；npm/esbuild 发布 + 自启动（launchd/systemd）+ 自动更新 + 可选 Bun compile/Node SEA 单二进制；keyring、Windows 支持、指标/保留策略；Skills `$` 注入与 Context receipt | **20~40 人日** | 可供小团队日常使用；升级/故障恢复/审计完整 |
| **不做（暂缓）** | 31 种 CLI 全量适配、云沙箱、Environments dev server 管理、IM 渠道、移动端、实时协同文档 | 数周~数月 | 另立提案 |

> 说明：人日估算基于当前仓库可复用 `dispatchPiRpc`/事件/生命周期/Task 流程的前提；若要求「跨平台安装器 + 自动更新 + 强沙箱」则 M2 显著放大，需单独评估。

---

## 6. 风险与缓解

| 风险 | 说明 | 缓解 |
| --- | --- | --- |
| 本地执行安全 | CLI 以用户权限运行，可读 SSH key/环境变量/任意目录；共享工作区他人可能借助 Agent Token 触发 | 仅 owner/admin 可注册/绑定；目录白名单+路径校验；默认 worktree；in_place 需显式确认；run-scoped token；最小 env；一键停用 runtime/token；审计与脱敏；文档明示不沙箱；建议容器/VM/专用用户 |
| 重复/乱序执行 | 服务端租约过期、daemon 断线重连导致同一 run 被领取两次或重复完成 | 租约 `leaseId + TTL`、心跳续租、领取原子写、完成/失败幂等（仅接受当前 lease 且终态不可覆盖）；事件带 run 内 seq；断线重连先补事件再续心跳；重试新 runId（`previousRunId`） |
| 服务端存储并发 | 当前 JSON 文件 + 进程内 `enqueue` 串行写；多 daemon 事件上报/队列写可能竞争 | 复用 `enqueue` 原子写并集中 local run 状态机；事件批量/节流；MVP 限制单实例服务端；后续多实例需 Redis/DB 锁（现有架构文档已注明边界） |
| 事件/日志泄露 | transcript 可能含代码、命令输出、密钥 | 截断/脱敏（复用 `sanitizeAgentError`/敏感扫描思路）；`restrictToolDetails` 等价开关；按任务可见性过滤；审计不含正文 |
| CLI 协议差异 | 各 CLI 参数、JSON 流、会话续用、退出码/usage 不一致 | 定义 `CLIAdapter` 接口 + 契约测试 + fake CLI；MVP 仅 `pi`/`opencode`，逐个验证；未知输出降级为原始 stdout/stderr 摘要 |
| 进程清理/僵尸 | 取消/超时/daemon 退出后子进程残留 | 进程组 kill（Unix）/`taskkill /T /F`（Win）、超时/心跳看门狗、daemon 重启扫描残留并回收（可参考 Multica cleanup_unconfirmed 思路）；单实例锁 |
| 分发/升级 | 用户安装 Node 版本差异、原生模块、签名 | MVP 仅要求 Node LTS + ESM 单文件/npm，不引入原生依赖；后续 Bun compile/SEA 与签名单独立项 |
| 与现有 Agent 功能混淆 | 用户不清楚该用服务端 Mastra run 还是本地 CLI run | 统一 AgentRun 模型 + UI 明确标识 runtime/执行方式；文档区分「服务端 Agent」与「本地 Runtime Agent」；不要同时提供语义冲突的两个入口 |

---

## 7. 推荐的第一个切片（M0 PoC 具体方案）

目标：用最小改动验证闭环与安全问题，不先做 UI 大改。

1. **服务端最小改动**：
   - 扩展 `AgentRunRecord`：`executionMode?: 'server'|'local'`、`runtimeId?: string|null`、`leaseId?`、`heartbeatAt?`（仅后端/内部使用，GraphQL 选择性暴露 `executionMode/runtimeId`）；
   - 新增 `LocalRuntime` 存储（先 `<dataDir>/local-runtimes.json`）+ `registerLocalRuntime` / `heartbeatLocalRuntime` / `claimLocalRun` / `appendLocalRunEvents` / `completeLocalRun` / `failLocalRun` / `enqueueLocalRun` / `localRuntimes` resolver + `localRuntimeCommand` subscription；
   - `completeLocalRun` 复用 `createMemo` / `createSubmission` / `recordModelUsage`，写审计；
   - `enqueueLocalRun` 复用任务可见性、Agent 预算、AgentRun 生命周期/事件。
2. **daemon 最小实现**（`daemon/` 目录，TS）：
   - `working-plane-daemon login --server <url> --token <wp_daemon_...>`/`start`/`status`；
   - 探测 `pi`（可选 `opencode`），注册/心跳，轮询 `claimLocalRun`；
   - 本地绑定当前仓库目录（PoC 允许参数指定 `--project <id> --dir <path> --mode worktree`）；用 `git worktree add` 创建临时 worktree；
   - 用从 `dispatchPiRpc` 抽出的 RPC 适配器执行任务；批量上报事件；完成上报 `output/changedFiles/usage/commit`；
   - 收到取消命令/租约丢失时 kill 子进程组。
3. **验证用例**：
   - 正常完成 → 事件流实时可见 → Memo/Submission 写入 → 任务可从 in_progress 提交 review；
   - 取消/超时 → CLI 被杀且 Run 终态 cancelled/failed（不伪成功）；
   - daemon 断线/重启 → 心跳离线、租约过期、重连补事件；
   - 目录越界/未绑定项目 → 拒绝执行；服务端不发送任何模型密钥到 daemon。
4. **PoC 结束决策点**：评估「真实用户是否需要此能力」「本地 CLI 输出与现有证据链是否匹配」「安全边界是否可接受」；通过再进入 M1。

---

## 8. 最终建议

1. **可以做，且现在做概率高**：按「受控 MVP」范围，TypeScript 实现**技术可行性 75%~85%**；核心缺口是 Runtime/队列协议/安全治理/运维，不是语言或底层能力。
2. **语言：明确推荐 TypeScript（Node.js）**。与现有仓库共享类型/协议/事件/测试，直接复用 `dispatchPiRpc` 与 AgentRun 基础设施；先用 esbuild 单文件/npm 分发验证，单二进制需求出现时再评估 Bun compile / Node SEA（或另行评估 Go）。不建议现在引入 Go/Rust 双栈。
3. **下一步建议（等 Human 同意）**：
   - 若确认要做：先立 Proposal「Local CLI Runtime」，批准 **M0 PoC（3~5 人日）**，只支持 `pi`（本机已安装）+ macOS/Linux + 单项目目录，目标验证端到端与安全边界；
   - PoC 成功再拆 M1 任务（服务端队列/租约、daemon token、`opencode`、Runtimes UI、审计/失败分类/测试）；
   - 若不确认战略方向：保持现状，仅把现有 `dispatch_cli_agent` 的服务端同机 `pi` 转发继续健壮化，不引入 daemon。
4. **终止条件**：无法接受本地非沙箱执行/无法限定可信用户与目录，或只需要服务端 Agent 能力，或要求一次覆盖 31 种 CLI——遇到任一情况应终止/缩小方向。

---

## 9. 证据索引

### 9.1 本仓库文件与证据

| 位置 | 与本议题相关的事实 |
| --- | --- |
| `server/agent/workspace.ts` | `dispatchPiRpc`：spawn `pi --mode rpc --no-session --no-extensions --no-mcp --no-skills --no-prompt-templates --no-context-files --no-approve`，cwd 工作区根，解析 JSON 行事件 `message_update/assistantMessageEvent.text_delta`，超时/Abort/`killChild`；`buildChildEnv` 最小环境；`runWorkspaceCommand` 白名单、无 shell、输出上限；`getAllowedCliAgents` 默认 `['pi']` |
| `server/agent/tools.ts` | `dispatch_cli_agent` 工具：审批关口、子 `runId`、role=`cli:pi`、写 `CLI(pi) 执行记录` Memo |
| `server/agent/runtime.ts` | `runAgent` 当前同步执行；`activeRuns` 内存 Map；模型/记忆/Skills/guidance 注入与 usage 记录；Run 事件发送 |
| `server/agent/lifecycle.ts` | 生命周期状态含 `queued`、合法迁移表、`waiting_input` 等 |
| `server/agent/runs.ts` / `events.ts` / `eventStore.ts` | AgentRunRecord 持久化、失败分类、事件 seq 与持久化回放 |
| `server/context.ts` / `agents.ts` | `wp_agent_` Token 鉴权、Scope、工作区/项目范围、预算 |
| `server/gitBranchAlignment.ts` / `repo.ts` / `projectBranches.ts` | git worktree 解析、对齐计划、分支模型 |
| `server/index.ts` | GraphQL HTTP/WS 同端口、`/agent-mcp`、`/mcp` |
| `package.json` | `ws`、`graphql-ws`、`graphql`、`zod`、`yaml`、`esbuild`、`tsx`、`vitest`；`build:server` 使用 esbuild 打包单文件 ESM |
| `tests/` | Vitest 测试结构（领域纯函数 + server 测试）；`tests/domain/*`、`tests/server/teamValidation.test.ts` 等 |

### 9.2 本机环境只读检查

- `node -v` → `v26.15.1`；`pnpm -v` → `12.21.0`；`bun -v` → `1.4.3`
- `command -v`：`pi`（`~/.local/bin/pi`）、`opencode`（`~/.opencode/bin/opencode`）、`omp`、`traecli`、`gh`、`git` 可用；`claude`、`codex` 当前不在 PATH
- 参考 Multica 实测：Multica Desktop 0.19.1 本地 daemon 可注册 `pi`、`opencode`、`omp` 等 runtime，并完成一次 `pi` Run（详见 `research-multica-app.md` §4）

### 9.3 关联文档

- `.agentworkingplane/Research/research-multica-app.md`
- `docs/architecture.md`、`docs/agent-guide.md`、`docs/agent-run-lifecycle.md`
- `server/agent/workspace.ts`（`dispatchPiRpc`）、`server/agent/tools.ts`（`dispatch_cli_agent`）、`server/graphql/schema.ts`（AgentRun/Subscription/Mutation）
