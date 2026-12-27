# Working Plane Desktop（Neutralinojs 桌面壳）

按调研报告 [research-web-app-packaging-neutralino.md](../.agentworkingplane/Research/research-web-app-packaging-neutralino.md) 的 **路线 A（远程 URL 桌面壳）** 实现：用 Neutralinojs 原生窗口加载 Working Plane 服务端的 HTTPS 地址，前端与服务端均零改动，文件操作等外部能力继续依赖 WebView / 浏览器能力。

## 特性

- **首次启动地址配置**：打开本地启动页，输入 Tailscale 链接与端口（默认地址预填）；「连接并进入」会探测可达性、保存到 Neutralino 应用存储后跳转远程页面。下次打开自动读取已保存地址并连接；地址不可达（端口变化 / 服务端未启动 / Tailscale 未连接 / 502）时回到启动页，保留错误提示与已保存地址，可重新输入链接和端口。
- **同源复用**：窗口最终加载服务端根地址，GraphQL HTTP / WebSocket、Cookie 会话、multipart 附件上传、附件读取与导出、SPA 深链沿用现有 B/S 实现；
- **最小权限 native API**：仅启动页使用 `storage.getData`、`storage.setData`、`net.request` 三个 `nativeAllowList` 放行的方法；远程 Working Plane 页面被 Neutralino 禁止调用 native API；本地静态服务器仅用于启动页，监听回环随机端口（`port: 0`、`tokenSecurity: one-time`）；不授予文件系统 / 命令执行等能力；
- **独立窗口**：默认 `window` 模式（Windows 使用 WebView2 / macOS 使用 WKWebView / Linux 使用 WebKitGTK）；`target="_blank"` 外链交给系统默认浏览器打开（`newWindowPolicy: "browser"`）；
- **加载失败兜底**：远程页面加载失败（如 502 空白返回）时显示「无法连接 Working Plane 服务端」提示与「重新连接」按钮；首次启动 / 启动时不可达由启动页直接处理；正常页面与启动页不会被兜底脚本覆盖；
- **可选 Chrome 模式**：`pnpm run dev:chrome` / `--mode=chrome` 复用系统 Chrome / Chromium / Edge（需要完整 File System Access API 或下载能力时使用）；
- **非离线应用**：APP 只负责桌面窗口与图标，数据、多用户协作、权限与 Agent 仍全部在服务端；运行时需要能访问配置的服务端地址（Tailscale tailnet / 内网 / 公网 HTTPS）。

## 前置条件

- Node.js（仅开发和构建时使用；运行打包产物不需要 Node.js）；
- `@neutralinojs/neu` CLI（当前使用 v11.8.0 验证）：

  ```bash
  npm i -g @neutralinojs/neu
  ```

- 能访问 Working Plane 服务端（HTTPS）。默认地址为现有 Tailscale 入口 `https://m1pro-32-512.tailb66df7.ts.net:8443/`，配置在 `neutralino.config.json` 的 `globalVariables.WORKING_PLANE_DEFAULT_URL`；使用前请确认已登录同一 tailnet（或在启动页改成你可访问的地址）。

## 使用

在 `app/` 目录执行：

```bash
# 首次（或更新 Neutralino 二进制 / 客户端库后）：下载 bin/ 与 resources/js/neutralino.js
pnpm run update

# 开发运行（window 模式）：显示启动页，输入/确认服务端地址后连接
pnpm run dev

# 需要完整 Chromium 文件 / 下载能力时（需系统已装 Chrome / Chromium / Edge）
pnpm run dev:chrome

# 构建：产出 dist/working-plane/（各平台二进制 + resources.neu）与 dist/working-plane-release.zip
pnpm run build

# 单文件可执行（资源嵌入二进制）
pnpm run build:single

# 最小 macOS .app 包装（把 macOS 二进制重命名为 .app）
pnpm run build:macos-bundle
```

> 仓库不提交 `bin/` 与 `dist/`（见 `.gitignore`），构建前先执行 `pnpm run update`。
> 调试时可用 `neu run -- --url=<url>` 临时绕过启动页直接加载指定地址（仅调试用，不经过地址保存/探测）。

## 首次打开与修改服务端地址

- **首次打开**（无本机保存记录）：显示本地启动页，服务端地址预填默认值；输入 Tailscale 链接（含端口，例如 `https://m1pro-32-512.tailb66df7.ts.net:8443/`）后点击「连接并进入」。地址格式要求 `http://` 或 `https://`（未写协议时自动补 `https://`）；探测根地址返回 2xx/3xx 后保存并跳转。
- **再次打开**：自动读取保存的地址并探测连接；探测失败（服务端未启动、端口改动、Tailscale 未启动、返回 502 等）则停留在启动页，显示已保存地址与错误原因，可直接修改地址/端口后重新连接。
- **恢复默认**：启动页「恢复默认地址」按钮填入 `globalVariables.WORKING_PLANE_DEFAULT_URL`；修改默认值可编辑 `neutralino.config.json` 的该字段。
- **地址存储位置**：Neutralino storage 的系统应用数据目录（macOS 为 `~/Library/Application Support/app.workingplane.desktop/.storage/workingPlaneServerUrl.neustorage`，`storageLocation: "system"`）；删除该文件可重置为首次打开状态。
- **跳过探测**：探测失败后启动页提供「仍然尝试直接打开」链接（保存当前地址后直接跳转），用于异常网络环境兜底；若仍失败，远程页会显示兜底提示。
- 使用 Tailscale 地址时客户端需先登录同一 tailnet；对外分发建议把默认地址改为你的公网 / 内网 HTTPS 域名。

## 打开白屏 / 无法连接服务端

- **启动阶段**：启动页会通过 Neutralino `net.request` 探测目标地址，失败时就在启动页显示原因并可修改地址/端口，不会白屏。
- **已进入应用后**：若远程页面加载失败（例如服务端未启动时 Tailscale Serve 返回 `502`），`resources/js/fallback.js` 通过 `modes.window.injectScript` 注入兜底页：等待约 4 秒仍没有应用 `#root` 内容时，显示当前地址、排查提示与「重新连接」按钮。若地址或端口已变化，请退出并重新打开应用，在启动页重新填写 Tailscale 链接和端口。

排查顺序（在运行服务端的机器上）：

```bash
# 1) 确认后端生产服务在监听（默认 127.0.0.1:4100）；机器重启后需要重新启动
curl -s http://127.0.0.1:4100/health          # => {"status":"ok",...}
WORKING_PLANE_ROOT="$PWD" pnpm start:remote   # 启动生产服务（仓库根目录执行，后台运行可加 nohup）

# 2) 确认 Tailscale Serve 把 HTTPS 入口反代到 4100
tailscale serve status
curl -s -o /dev/null -w '%{http_code}\n' https://<your-host>:8443/   # 期望 200，而不是 502
```

提示：`fallback.js` 只能处理「远程地址返回了可执行脚本的页面（如 502 错误页）」的情况；若完全断网或 Tailscale 未连接，启动页的探测已能给出错误提示（`NE_NW_HTTPERR` 等）；进入远程页后断网导致 WebView 系统错误页时，请重新启动应用回到启动页。

## 文件操作能力说明（与 WebView 引擎一致）

| 平台（window 模式） | WebView 引擎 | Local Files（`showDirectoryPicker` 等） |
| --- | --- | --- |
| Windows | WebView2（Chromium） | 支持 File System Access API（需实测权限持久化 / 观察器版本） |
| macOS | WKWebView（WebKit） | 不支持目录 picker，自动回退 `<input webkitdirectory>` 只读快照 / 拖拽 |
| Linux | WebKitGTK | 不支持目录 picker，自动回退只读快照 / 拖拽 |

需要在 macOS / Linux 上获得完整 File System Access API 时使用 `chrome` 模式（依赖系统 Chrome / Chromium / Edge）；细节与待验证事项见调研报告与阶段报告。

## 目录

```text
app/
├── neutralino.config.json   # Neutralino 配置（本地启动页 / 允许的 native API / 窗口 / CLI）
├── package.json             # 运行与构建脚本
├── resources/
│   ├── index.html           # 本地启动页（首次打开 / 地址不可达时输入 Tailscale 链接和端口）
│   ├── icons/appIcon.png    # 应用图标（来自 assets/icon2.png）
│   ├── js/launcher.js       # 启动页逻辑：校验地址、net 探测、storage 读写、跳转远程页
│   ├── js/fallback.js       # 远程页面加载失败兜底页（injectScript 注入，不覆盖启动页）
│   └── js/neutralino.js     # Neutralino 客户端库（启动页使用；远程页面不加载）
├── bin/                     # [gitignore] neu update 下载的各平台框架二进制
└── dist/                    # [gitignore] neu build 产物
```
