# Working Plane desktop (Wails v3 / Go) — migration spike

独立实验目录，**不替换**现有 TinyJS 桌面壳（`app/`）和 Node/Apollo 服务端（`server/`）。同一个 Go 二进制包含：

- **Wails v3 桌面 App**：启动页（服务器地址探测/保存、daemon Token、自动启动开关）、本地 Runtime 管理窗口、菜单 `Runtime → 本地 Runtime…`、系统钥匙串（`security` 通用密码项）、退出时停止 daemon；
- **内嵌 Go daemon**：也支持 CLI 模式（`Working Plane login|start|status|help|version`），实现本地 daemon 协议（注册/心跳/claim/事件/完成/失败、pi RPC + opencode 适配器、独立 worktree、git commit/push、多并发、Steering 偏航纠偏、单实例锁、PATH 补全）。

完整调研/可行性/验证报告见 [`../docs/wails-go-spike.md`](../docs/wails-go-spike.md)。

## 环境

- Go **1.26+**（本机验证版本：`go1.27.5 darwin/arm64`，安装到 `~/sdk/go` 并软链到 `/opt/homebrew/bin/go`）
- Wails v3 CLI **v3.2.0**（`go install github.com/wailsapp/wails/v3/cmd/wails3@latest`，位于 `~/go/bin/wails3`）
- Node/npm（仅用于前端 Vite 构建；运行 App 不需要 Node/Bun）
- macOS 需要 Xcode Command Line Tools（CGO/WebKit）

## 构建 / 测试 / 打包

```bash
cd app-wails
export PATH="$HOME/go/bin:$HOME/sdk/go/bin:/opt/homebrew/bin:$PATH"

wails3 doctor                 # 检查环境
wails3 task test              # 构建前端 + go vet + go test（daemon + Wails 后端）
wails3 task build             # 产出 bin/Working Plane
wails3 task package           # 产出 bin/Working Plane.app（ad-hoc 签名）
```

运行：

```bash
open "bin/Working Plane.app"
# 或直接运行二进制
./bin/Working Plane
```

CLI 模式（与桌面 App 同一二进制，不启动 GUI）：

```bash
./bin/Working Plane login --server http://127.0.0.1:4000 --token wp_daemon_... --name my-mac
./bin/Working Plane status
./bin/Working Plane start --max-concurrent 2
```

> 配置文件与 TypeScript daemon 兼容：`~/.workingplane-daemon/config.json`（0600）。
> 桌面壳配置：`~/.workingplane-wails/store.json`；Token 保存在 macOS 系统钥匙串
> （service `com.workingplane.desktop`，account `workingPlaneDaemonToken`）。

## 目录

```
app-wails/
├── main.go                 # 入口：CLI 模式或 Wails 应用；窗口/服务/菜单
├── appservice.go           # Wails 绑定服务（Bootstrap/Probe/Connect/Daemon* 等）
├── daemon_manager.go       # 内嵌 daemon 生命周期、日志缓冲、服务端 Runtime 查询
├── store.go                # ~/.workingplane-wails/store.json（0600）
├── keychain.go             # macOS 钥匙串（security CLI），其他平台 0600 文件回退
├── internal/daemon/        # Go daemon（config/detect/graphql/git/pi/opencode/runtime/cli + 测试）
├── frontend/               # Vite 多页静态前端（index.html 启动页 + runtime.html 管理窗口）
└── build/, Taskfile.yml    # Wails v3 构建与打包配置
```

## 测试用覆盖环境变量

| 变量 | 作用 |
| --- | --- |
| `WORKING_PLANE_DAEMON_CONFIG` | 覆盖 daemon 配置文件路径（默认 `~/.workingplane-daemon/config.json`） |
| `WORKING_PLANE_WAILS_STORE` | 覆盖桌面壳 store 路径（默认 `~/.workingplane-wails/store.json`） |
| `WORKING_PLANE_WAILS_SECRET_FILE` | 用 0600 文件替代系统钥匙串（仅测试/CI） |
| `WORKING_PLANE_PI_BIN` / `WORKING_PLANE_OPENCODE_BIN` | 指定本地 CLI 可执行路径 |
| `WORKING_PLANE_DAEMON_MAX_CONCURRENT` | 覆盖并发上限（1–10） |

## 安全边界（已验证）

Wails 在页面加载完成后会注入 `window._wails`/`window.wails` 运行时对象，但：

- Wails 绑定调用通过元素同源的 `POST <window.location.origin>/wails/runtime` 发出；
- 本地启动页/管理窗口的 origin 是 Wails 本地资源源，请求到达本地 Go 后端；
- 远程 Working Plane 页面的 origin 是服务端地址，同样的请求发往**远程服务端** `/wails/runtime`，不会到达本地 Go 后端（实测远程测试页 fetch 得到 404）；
- Wails 生成的具体绑定模块（`AppService.*`）只打包在本地前端资源里，远程页面无法加载；
- `AllowSimpleEventEmit` 保持默认 `false`，`wails:event:emit` 被禁用；不要给 `RawMessageHandler` 绑定特权操作。

详见 `../docs/wails-go-spike.md` 的「安全隔离验证」。
