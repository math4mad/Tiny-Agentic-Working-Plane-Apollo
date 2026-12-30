# 本地 CLI daemon（MVP）

> 目标：把用户电脑上的本地 CLI Agent（`pi` / `opencode`）接入 Working Plane 的任务卡工作流，让它们从项目绑定的 Git 仓库创建独立 `git worktree`、操作本地文件、返回处理消息并执行 git 操作（commit / 尽力 push），结果仍写入现有 Memo / Submission / Review 证据链。

## 1. 范围（单机单用户 MVP）

- 仅支持 `pi` 与 `opencode` 两个本地 CLI；CLI 使用**本机自身登录与配置**（服务端不下发模型 Key）。
- 每个项目绑定一个 Git 仓库与默认分支（`repoUrl` / `defaultBranch`），认证使用本机 `git` / `gh` / SSH 凭据。
- 本地执行**只允许在独立 `git worktree` 中**进行，不直接修改用户原始 checkout；不绑定任意本地目录。
- **多并发**：daemon 默认最多同时执行 2 个运行（`--max-concurrent` / `WORKING_PLANE_DAEMON_MAX_CONCURRENT` / 配置 `maxConcurrent`，范围 1–10）；每条运行独立租约/worktree/事件流。
- **运行中纠偏（Steering）**：运行中的 `pi` 本地运行可在任务详情「本地 CLI Agent」面板发送纠偏指令，daemon 通过 1 秒轮询拉取并经 pi RPC `steer` 在下一轮 LLM 调用前注入；`opencode` 暂不支持运行中纠偏。
- 流程围绕现有 Task Card 状态机：`open/in_progress → in_progress → review → completed`；Agent 进入 `review` 前必须有本次执行产生的 Memo/Submission，`completed` 仍仅 Human 可设。
- 返回与现有应用一致：Memo（执行报告）、Submission（branch/commit/machine）、AgentRun 生命周期/事件流、用量账本（如 CLI 报告 token）、审计日志。

## 2. 使用步骤

1. 启动服务端与前端：`pnpm dev:server`、`pnpm dev`（或生产构建 `pnpm build && pnpm start`）。
2. 打开 **设置 → 本地 Runtime**：
   - 在「本地 Daemon Token」创建 Token（`wp_daemon_...`，明文仅显示一次）；
   - 在「项目仓库绑定」为项目填写仓库地址、默认分支；可选填写 daemon 所在机器的本地仓库绝对路径（作为 base repo，daemon 只会在其旁边创建 worktree，不修改其工作树；留空则 daemon 自动 clone 到 `~/.workingplane-daemon/repos/<hash>`）。
3. 在本机运行 daemon（仓库根目录）：

   ```bash
   pnpm daemon:build
   node dist-daemon/index.mjs login --server http://127.0.0.1:4000 --token wp_daemon_...
   node dist-daemon/index.mjs start
   # 或开发态：
   pnpm daemon:dev -- login --server http://127.0.0.1:4000 --token wp_daemon_...
   pnpm daemon:dev -- start
   ```

   daemon 会探测本机 `pi` / `opencode`、注册 Runtime、每 10 秒心跳并轮询领取任务；在「设置 → 本地 Runtime」看到 Runtime 在线即可。
4. 任务卡上会有 **pi** 快捷标记（列表行 / 看板卡片 / 右键菜单，需有在线 `pi` Runtime）：点击即可派任务给 pi Agent；也可在任务详情打开「本地 CLI Agent（daemon）」面板，有在线 `pi` Runtime 时点击 **派任务给 pi Agent** 快捷按钮（或在下拉框选择其他 Runtime / CLI 后点击「运行本地 Agent」，可填补充指令）；面板实时显示状态与流式输出（通过 `agentRunEvent` 订阅），运行中可取消。
5. daemon 领取后：从项目仓库创建独立 worktree（分支由服务端生成 `wp/task-<task8>-<run8>`）→ 在 worktree 中运行 CLI → 汇总变更并 `git add/commit` → 尽力 `git push -u origin <branch>` → 上报完成。
6. 服务端完成处理：写入 Memo（`本地 CLI(<cli>) 执行报告：<任务标题>`）与 Submission（`commit:<sha>` 或 `branch:<branch>`、machine=`<runtime> · <cli>`、branch），记录用量/审计，并把 `in_progress` 任务推进到 `review` 等待 Human 验收。

## 2.1 绑定桌面 App（TinyJS sidecar）

`app/` 桌面壳已把 daemon 作为 bundled sidecar 管理：

- 构建：`pnpm --dir app run build`（或 `dev`）先执行 `app/scripts/build-daemon.mjs`，用 Bun compile 生成 `app/executables/working-plane-daemon`（不提交，已 gitignore）；
- 启动：backend `init(app)` 自动读取服务端地址 + Token（优先系统钥匙串，其次 `~/.workingplane-daemon/config.json`），通过 `tjs.spawn` 启动 `working-plane-daemon start --server <url>`；Token 通过环境变量传入，不进入 argv；
- 停止：`onQuit` 终止 daemon 并等待退出；daemon 自身有 `~/.workingplane-daemon/daemon.lock` 单实例锁，避免与终端 daemon 重复；
- 启动页：可填写 `wp_daemon_...` 保存到系统钥匙串，并有「随桌面 App 自动启动本地 daemon」开关；
- Runtime 管理窗口：菜单 `Runtime → 本地 Runtime…`（或启动页「管理本地 Runtime…」按钮）打开；显示 daemon 进程/Runtime 在线状态与 CLI、最近日志，支持启动/停止/重启 daemon、保存 Token/自动启动开关/并发上限；
- GUI 环境 PATH 精简：daemon 会自动补全常见用户 CLI 路径（`~/.local/bin`、`~/.opencode/bin`、`~/.bun/bin`、`/opt/homebrew/bin`、`/usr/local/bin` 等）；
- macOS 构建：`app/tinyjs.json` 为 Bun sidecar 配置 JIT entitlements；正式分发仍需签名/公证。

## 3. 架构与数据流

```text
Browser（任务详情面板 / 设置 → 本地 Runtime）
  └─ GraphQL /agentRunEvent 订阅（现有）
Server（Apollo）
  ├─ LocalRuntime 注册/心跳/在线状态
  ├─ LocalRun 队列/租约/取消/事件上报/完成/失败 finalize
  ├─ ProjectRepository 项目仓库绑定
  ├─ Daemon Token（wp_daemon_...，只存 SHA-256）
  └─ 复用 AgentRunRecord 生命周期、eventStore、Memo/Submission/用量/审计
Daemon（TypeScript，daemon/）
  ├─ login/start/status CLI
  ├─ 探测 pi / opencode
  ├─ 心跳 + 轮询 claimLocalRun（单并发）
  ├─ 创建 git worktree（base repo：localPath 或 ~/.workingplane-daemon/repos/<hash>）
  ├─ adapter：pi --mode rpc / opencode run --format json --auto --standalone
  ├─ 批量上报事件（delta/step/tool）
  └─ git add/commit/push + completeLocalRun / failLocalRun
```

### 关键存储

- 服务端工作区数据目录 `<dataDir>/local-runtimes.json`：注册的 Runtime（名称/OS/工具/心跳）。
- `<dataDir>/project-repositories.json`：项目的 `repoUrl / defaultBranch / localPath?`。
- `~/.agentworking-plane/daemon-tokens.json`：daemon Token 哈希与吊销状态（按 workspaceId 隔离）。
- `~/.workingplane-daemon/config.json`：daemon 本机配置（0600，保存 serverUrl/token/runtimeId/runtimeName）。
- 本地运行记录在现有 `<dataDir>/agent-runs.json` 中扩展字段：`executionMode='local'`、`runtimeId/runtimeName/cliTool`、`baseBranch/worktreeBranch/commitHash/pushed/cliVersion`、`leaseId/leaseExpiresAt/heartbeatAt/cancelRequestedAt` 等。

## 4. GraphQL API

Query：

- `localRuntimes`：Runtime 列表（在线状态 / 可用 CLI / 活动运行数）
- `localDaemonTokens`：daemon Token 列表（仅工作区所有者/管理员）
- `projectRepositories` / `projectRepository(projectId)`

Mutation（Human / UI）：

- `createLocalDaemonToken(input: { name })` / `revokeLocalDaemonToken(id)`
- `setProjectRepository(input: { projectId, repoUrl, defaultBranch?, localPath? })` / `clearProjectRepository(projectId)`
- `startLocalRun(input: { taskId, runtimeId, cliTool, extraInstructions? })`
- `cancelAgentRun(runId)`（本地运行：queued 直接取消；running 标记 `cancelRequestedAt`，daemon 心跳感知后终止子进程）
- `retryAgentRun` 暂不支持本地运行，请重新 `startLocalRun`

Mutation（daemon Token `wp_daemon_...` 专用，`requireLocalDaemon` 校验）：

- `registerLocalRuntime` / `heartbeatLocalRuntime`（续租活动运行并返回 `cancelledRunIds`）
- `claimLocalRun`（原子领取一条 queued 本地运行，返回 prompt / repoUrl / baseBranch / worktreeBranch / localPath / timeoutMs）
- `appendLocalRunEvents`（批量上报事件，复用 `emitAgentRunEvent` 持久化与订阅）
- `completeLocalRun` / `failLocalRun`

`AgentRunRecord` 新增字段：`executionMode`（server/local）、`runtimeId`、`runtimeName`、`cliTool`、`baseBranch`、`worktreeBranch`、`commitHash`、`pushed`、`cliVersion`。

## 5. 安全边界与注意事项

- 本地 CLI 以**当前 daemon 用户权限**运行（无文件系统沙箱）；只支持单机单用户，daemon Token 仅限本机用户使用。
- 默认只允许在 daemon 创建的 `git worktree` 内工作，不修改 base repo 工作树；`in_place` 模式未实现。
- Token 只保存哈希；daemon 配置 0600；服务端不下发模型 Key；CLI 使用自身登录与配置。
- 事件/日志落服务端（`agent-runs.json`、`agent-run-events.json`、Memo），共享工作区其他成员可见任务记录；不要把高敏感 token 写入任务描述。
- 若 daemon 失联/租约过期（90 秒无心跳/事件），服务端会将运行标记为 `failed`（`failureCategory=timeout`，`errorSummary=lease_expired`），不会伪造成功；服务端重启不会直接杀死本地运行，由租约清理接管。
- daemon 支持多并发（默认上限 2，可配置 1–10）；worktree 保留在 `<base>-worktrees/<slug>` 便于人工检查，可按需手动清理。

## 6. 代码位置

- 领域类型/校验：`src/domain/localRuntime.ts`
- 服务端：`server/localDaemonTokens.ts`、`server/localRuntimes.ts`、`server/localRuns.ts`
- GraphQL：`server/graphql/schema.ts`、`server/graphql/resolvers.ts`、`server/context.ts`、`server/workspaces.ts`（daemon Token 鉴权/工作区路由）、`mcp/schema.graphql`
- AgentRun 扩展：`server/agent/runs.ts`
- 前端：`src/components/settings/LocalRuntimesSettings.tsx`、`src/components/task-detail/TaskLocalRunPanel.tsx`、`src/apollo/localRuntimeGraphql.ts`、`src/api/localRuntimes.ts`
- daemon：`daemon/src/`（`index.ts`、`config.ts`、`graphql.ts`、`detect.ts`、`git.ts`、`process.ts`、`runtime.ts`、`adapters/pi.ts`、`adapters/opencode.ts`）
- 构建脚本：`pnpm daemon:build` / `pnpm daemon:dev` / `pnpm daemon:start`
