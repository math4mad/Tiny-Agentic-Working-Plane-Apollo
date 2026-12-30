# Wails v3（Go）桌面 App + 内嵌 Go daemon 迁移 Spike 报告

日期：2026-12-30
分支：`feat/wails-go-desktop`
范围：**仅桌面壳与本地 CLI daemon 的 Go/Wails 实现**；Node/Apollo 服务端与现有 TinyJS 桌面壳（`app/`）保持不变。

---

## 1. 结论

**可行，验证通过（评估约 7.5–8/10）。** Wails v3.2.0 + Go 1.27.5 在本机已跑通：

- 桌面 App：单个 **约 10 MB** 的原生二进制 / `.app`（对比现有 TinyJS + Bun sidecar 的 `Working Plane.app` 约 **77 MB**），运行时不依赖 Node/Bun；
- 启动页、Runtime 管理窗口、菜单、macOS 钥匙串、store、daemon 生命周期、退出清理全部可用；
- Go daemon 与现有 Node 服务端 GraphQL 协议端到端兼容：多并发（2 个任务同时运行）、Steering 纠偏、独立 worktree、git commit、Memo/Submission 生成、任务进入 `review` 均实测通过；
- 远程 Working Plane 页面**无法调用本地 Go 后端绑定**（真实 WKWebView 实测）。

**遗留风险**：macOS 签名/公证尚未配置（当前 ad-hoc）；Windows/Linux 未实测（Wails 跨平台 API 已用，但 WebView2/Linux 的绑定隔离需单独验证）；Wails v3 仍在快速演进，需要锁定版本并保留集成测试；`security` CLI 读写钥匙串在正式分发时应换成原生 Keychain API 并处理访问提示。

---

## 2. 需求与实现映射

| 需求 | 实现 |
| --- | --- |
| 启动页 probe / 保存服务器 URL | `frontend/index.html` + `src/launcher.js` → `AppService.Bootstrap/Probe/Connect`；store：`~/.workingplane-wails/store.json`（0600） |
| 自动连接与失败回退 | 启动页读取 savedUrl 自动 Probe；失败停留启动页可重输/「仍然尝试直接打开」 |
| Keychain / store | `keychain.go`：macOS `security` 通用密码（`com.workingplane.desktop` / `workingPlaneDaemonToken`）；测试可用 `WORKING_PLANE_WAILS_SECRET_FILE`；其他平台 0600 文件回退 |
| Runtime 管理窗口 / 菜单 | 菜单 `Runtime → 本地 Runtime…`（`CmdOrCtrl+Shift+r`）与 `打开启动页`；独立窗口 `/runtime.html`；`src/runtime.js` 每 2.5s 轮询 `DaemonStatus` |
| daemon 生命周期 | `daemon_manager.go` 在 App 进程内 goroutine 启动/取消 `RunDaemon`；退出 `OnShutdown` 取消并等待；Runtime 管理窗口支持启动/停止/重启、Token、自动启动开关、并发上限（1–10） |
| Go daemon：注册/心跳/claim/事件/完成/失败 | `internal/daemon/runtime.go` + `graphql.go`，与 TypeScript daemon 相同的 GraphQL operations（含 `pollLocalRunCommands`） |
| `pi` / `opencode` adapter | `pi.go`（pi `--mode rpc` JSON 行协议、`prompt`/`steer`/`agent_settled`、extension_ui_request 自动取消、取消/超时杀进程组）；`opencode.go`（`run --format json --auto [--standalone]`，不支持 `--standalone` 自动回退，解析 deltas/tool/usage） |
| worktree / git commit / push | `git.go`：本地 `localPath` 或 `~/.workingplane-daemon/repos/<hash>` clone 为 base repo；独立 worktree 在 `<base>-worktrees/<slug>`；自动 add/commit（无 git identity 时回退 daemon 身份）、尽力 push、变更文件列表、凭据脱敏 |
| 多并发 | `maxConcurrent`（默认 2、1–10），活动运行 Map + 独立 context/worktree/租约/事件队列 |
| Steering 纠偏 | 运行中每 1s 轮询命令；`pi` 适配器注册 `steer` 处理器，通过 stdin JSON 注入下一轮 LLM；`opencode` 忽略并记录日志 |
| 单实例锁 | CLI `start` 使用 `~/.workingplane-daemon/daemon.lock`（PID 存活检测、退出释放）；与 TS daemon 互斥兼容 |
| PATH 补全 | `detect.go` `AugmentPath` 补全 `~/.local/bin`、`~/.opencode/bin`、`~/.bun/bin`、`/opt/homebrew/bin` 等 |
| 远程页面不能访问 Go 绑定 | 见第 4 节实测 |

---

## 3. 技术栈与环境

- **Go**：Homebrew 的 ghcr bottle 在本机网络过慢，改为官方 tarball 安装 `go1.27.5.darwin-arm64` 到 `~/sdk/go`，并软链 `/opt/homebrew/bin/go`、`/opt/homebrew/bin/gofmt`。
- **Wails**：`wails3 v3.2.0`（`go install github.com/wailsapp/wails/v3/cmd/wails3@latest`）。Go proxy 默认 `proxy.golang.org` 超时，本机设置 `GOPROXY=https://goproxy.cn,direct`、`GOSUMDB=sum.golang.google.cn`。
- `wails3 doctor`：`SUCCESS Your system is ready for Wails development!`（macOS arm64，有 Xcode CLI tools；缺少的 Android/iOS/NSIS 为可选）。
- 前端：Vite 8 + `@wailsio/runtime` 3.2.0（仅构建期使用；静态多页 `index.html` + `runtime.html`）；Wails 绑定 `frontend/bindings/workingplane/*.ts` 由 `wails3 generate bindings` 生成（构建时自动生成）。

### 关键 Wails v3 API 使用

- `application.New` + `application.NewService(&AppService{})` + `application.AssetFileServerFS(embed.FS)`；
- `app.Window.NewWithOptions`：主窗口 1440×900（最小 1024×720）与 Runtime 窗口 800×720（最小 620×520）；
- `mainWindow.SetURL(remoteURL)` 在主窗口内跳转到远程页面；
- `app.Menu.New/AddRole(AppMenu/EditMenu/WindowMenu)/AddSubmenu/OnClick/SetAccelerator`；
- `OnShutdown` 清理内嵌 daemon；
- 单二进制复用：`main` 检测到 `start|login|status|help|version` 时直接走 CLI，否则启动 Wails GUI。

---

## 4. 安全隔离验证

### 设计

| 页面 | origin | 调用 `POST /wails/runtime` 的去向 |
| --- | --- | --- |
| 本地启动页 / Runtime 管理窗口 | Wails 本地资源源（`wails://wails`） | 本地 Go 后端 → 绑定可用 |
| 远程 Working Plane 页面 | 服务端 `http(s)://host` | 远程服务端 `/wails/runtime` → 不会到达本地 Go 后端 |

Wails 绑定调用由生成的 JS 模块通过**相对当前页面 origin** 的 `fetch("/wails/runtime")` 发出；具体绑定模块只打包在本地前端资源中。远程页面虽然会被 WKWebView 注入 `window._wails`/`window.wails` 运行时全局对象，但：

- 无法加载本地 `/wails/runtime.js` 或 `frontend/bindings/*`（相对远程 origin 解析，404）；
- `window.go` 不存在（v3 无全局方法表）；
- 向 `window.webkit.messageHandlers.external` 发送消息只会进入 Wails 的固定控制消息处理器（`wails:drag`、`wails:resize` 等），不提供通用绑定调用；`wails:event:emit` 默认被 `AllowSimpleEventEmit=false` 拒绝；
- 本 Spike 未注册 `RawMessageHandler`，也没有把 `Navigate`/任意 URL 导航暴露为绑定（`Connect` 只允许经过校验的 http/https 地址）。

### 真实 WKWebView 实测（`bin/Working Plane` 生产构建）

用本地测试服务器 `http://127.0.0.1:4099` 模拟远程 Working Plane 页面，store 预置 `serverUrl = http://127.0.0.1:4099/` 后启动桌面 App：

1. 启动页自动执行 `Bootstrap()` → `Probe()` → `Connect()`（均为本地 Go 绑定），随后主窗口导航到远程测试页（测试服务器依次收到 3 次 `GET /`：两次 Go Probe + 一次 WebView 加载）；
2. 远程测试页等待 400ms 后检测：
   - `typeof window._wails === "object"`、`typeof window.wails === "object"`（Wails 运行时全局对象已注入）；
   - `typeof window.go === "undefined"`；
   - `POST /wails/runtime`（尝试用生成的 `Bootstrap` 方法 ID `4177956144` 调用 Go 绑定）→ **由远程测试服务器收到并返回 404**，本地 Go 后端没有收到该请求；
   - `GET /wails/runtime.js` → 远程 404；
3. 结论：`bindingResult: blocked-by-origin-isolation`。

测试脚本输出（节选）：

```json
{
  "report": {
    "url": "http://127.0.0.1:4099/",
    "wailsInjected": "object",
    "wailsGlobal": "object",
    "windowGo": "undefined",
    "hasWebkitExternal": true,
    "bindingFetchStatus": 404,
    "bindingFetchBody": "not found",
    "runtimeJsStatus": 404,
    "bindingResult": "blocked-by-origin-isolation"
  },
  "requests": [
    { "method": "GET", "url": "/" },
    { "method": "GET", "url": "/" },
    { "method": "GET", "url": "/" },
    { "method": "POST", "url": "/wails/runtime", "bodyPreview": "{\"object\":0,\"method\":4177956144,\"args\":[]}" },
    { "method": "GET", "url": "/wails/runtime.js" }
  ]
}
```

### 残余注意事项

- 依赖 Wails 当前「绑定调用走页面同源 HTTP 传输」的行为；升级 Wails 后必须重跑该隔离测试（建议纳入 CI/手工回归清单）。
- 不要为该主窗口开启 `AllowSimpleEventEmit`；不要把 `RawMessageHandler` 接到任何特权操作。
- `window.webkit.messageHandlers.external` 是 WKWebView 原生 message handler，始终存在；若未来增加依赖 `wails:` 控制消息的功能，需要评估远程页面伪造窗口拖动/缩放/事件 emit 的影响（当前仅窗口交互类，无数据/权限危害）。
- Windows（WebView2）与 Linux（WebKitGTK）的传输与 origin 行为尚未实测，正式迁移前需补测。

---

## 5. 验证结果

### 5.1 Go 单元/集成测试（`wails3 task test`）

`go vet ./internal/... .` 与 `go test ./internal/... .` 全部通过，共 **25 个测试**：

- `internal/daemon`（20 个，`-race` 通过）：配置读写与 0600 权限、env 优先级、并发上限夹取、GraphQL 客户端（鉴权/workspace header/错误/非 JSON）、CLI 探测与 PATH 补全、worktree 创建/提交/变更文件/不污染 base repo/本地 clone 与分支名冲突、pi RPC（成功/Steering/取消/RPC 错误）、opencode（`--standalone` 回退重试/usage 解析/tool 事件）、daemon runner（2 并发领取 + git 提交 + 事件上报 + 配置回写、Steering 投递）。
- 根包（5 个）：URL 解析规范化、Probe（200/502/超时）、store 持久化与 0600、钥匙串文件覆盖、服务端 Runtime 查询、DaemonManager 配置/校验/启动策略。

### 5.2 真实服务端端到端（Go daemon CLI + Node Apollo server）

隔离临时环境（端口 4010、临时 HOME/ROOT/git 仓库、临时 daemon 配置、fake pi RPC CLI）：

- 通过 `Working Plane login` 写入 0600 配置 → `Working Plane start --max-concurrent 2`；
- 服务端注册成功（`go-daemon-e2e`，检测到 pi fake-cli 1.0.0 与 opencode v2.6.7，并发上限 2）；
- 同时启动两个 pi 本地运行：`localRuntimes.activeRunCount = 2`（并发领取成立）；
- 对任务 B 发送 `steerLocalRun("补充要求：STEERED")`：daemon 约 1s 内拉取并通过 pi RPC `steer` 投递，日志「纠偏指令已投递 CLI：补充要求：STEERED」，服务端产生两条 `steering` 事件（提交 + CLI 已接收）；
- 两个运行均 `completed`，生成 `memoId` + `submissionId`，任务状态均进入 `review`；
- 两个运行分别创建独立 worktree 与分支 `wp/task-*`，自动 commit（例如 `a37e011 wp: Go daemon 并发任务 A`），`go-daemon-output.txt` 进入提交；无 origin 时 push 失败写入 Git 备注但不影响完成；
- 配置文件回写 `runtimeId/runtimeName/maxConcurrent`；daemon Token 可查询 `localRuntimes`；SIGTERM 后锁文件 `daemon.lock` 被清理。

### 5.3 桌面 App 打包

- `wails3 task package` 成功生成 `app-wails/bin/Working Plane.app`（ad-hoc 签名、`codesign --verify` 通过）。
- 体积：`Working Plane.app` **10 MB**（单二进制 10 MB，无 sidecar）；对比 `app/dist/Working Plane.app` 约 **77 MB**。
- 真实 WKWebView 启动自动连接/绑定隔离测试见第 4 节。

---

## 6. 与现有 TinyJS + TS daemon 的差异 / 限制

| 项目 | 现状 |
| --- | --- |
| 现有 `app/`、`server/` | 完全未改动，继续可用；本 Spike 是并行新目录 `app-wails/` |
| 前端 UI | 复用启动页/Runtime 管理窗口的 HTML/CSS 结构，JS 改为调用 Wails 绑定；Vitest/现有前端测试不覆盖该静态前端（由真实 WKWebView 测试覆盖关键流程） |
| 钥匙串 | macOS 使用 `security` CLI 通用密码项（与 TinyJS 的 `app.secrets` 存储位置不同，不自动共享旧 Token；可重新填写或用 env/文件测试覆盖）；正式版建议原生 Keychain API + 访问控制 |
| GUI 单实例 | daemon CLI 有 `daemon.lock` 单实例；桌面 App 自身未启用 Wails `SingleInstance` 选项（多开 App 会因 daemon 锁导致第二个内嵌 daemon 启动失败并记日志） |
| 签名/公证 | 仅 ad-hoc；正式分发需要 Developer ID 签名 + notarization + Hardened Runtime（内嵌 daemon 不再需要 Bun JIT entitlements） |
| 跨平台 | 代码按 `darwin/windows/linux` 编写（进程组/Windows taskkill、Keychain 回退），但仅在 macOS arm64 实测；Windows/Linux 构建与绑定隔离未验证 |
| 协议同步 | Go 侧 GraphQL operations/字段为手写镜像，升级服务端 schema 时需同步（建议后续加 schema 契约测试或使用 GraphQL codegen 产物） |
| 其它 | 无自动更新；`wails3 dev` 热重载未验证；前端构建仍需 npm 安装（仅开发/打包时） |

---

## 7. 建议的后续步骤（等待 Human 确认后推进）

1. **决策点**：是否继续走 Wails 迁移动线，或保留 TinyJS 壳只评估 Go daemon / 维持现状。
2. 若继续：
   - 固化安全回归（自动化真实 Wails 隔离测试、升级 Wails 必跑）+ 跨平台验证（Windows WebView2 优先）；
   - 原生 Keychain、GUI 单实例、macOS Developer ID 签名/公证、Windows 打包签名；
   - 对齐所有 TinyJS 桌面行为（如窗口导航策略/外链浏览器打开/下载处理、运行时窗口细节）；
   - 协议契约测试（Go operations 对服务端 schema 快照），再小流量灰度替换桌面壳，Node 服务端保持不动。
3. 若近期无桌面壳痛点：可把 `app-wails/internal/daemon` 作为独立 Go daemon 保留研究结果，但不切换默认桌面壳。

---

## 8. 复现命令

```bash
cd app-wails
export PATH="$HOME/go/bin:$HOME/sdk/go/bin:/opt/homebrew/bin:$PATH"
wails3 task test
wails3 task package
./bin/Working Plane version
./bin/Working Plane help
```

环境变量与目录说明见 `app-wails/README.md`。
