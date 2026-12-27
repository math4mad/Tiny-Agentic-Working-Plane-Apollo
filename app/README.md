# Working Plane Desktop（Neutralinojs 桌面壳）

按调研报告 [research-web-app-packaging-neutralino.md](../.agentworkingplane/Research/research-web-app-packaging-neutralino.md) 的 **路线 A（远程 URL 桌面壳）** 实现：用 Neutralinojs 原生窗口直接加载 Working Plane 服务端的 HTTPS 地址，前端与服务端均零改动，文件操作等外部能力继续依赖 WebView / 浏览器能力。

## 特性

- **同源复用**：窗口加载服务端根地址，GraphQL HTTP / WebSocket、Cookie 会话、multipart 附件上传、附件读取与导出、SPA 深链沿用现有 B/S 实现；
- **最小权限**：`enableServer: false`、`enableNativeAPI: false`，不启动本地静态服务器、不授予文件系统 / 命令执行等 native API（远程 URL 页面本身也被 Neutralino 禁止调用 native API）；
- **独立窗口**：默认 `window` 模式（Windows 使用 WebView2 / macOS 使用 WKWebView / Linux 使用 WebKitGTK）；`target="_blank"` 外链交给系统默认浏览器打开（`newWindowPolicy: "browser"`）；
- **可选 Chrome 模式**：`pnpm run dev:chrome` / `--mode=chrome` 复用系统 Chrome / Chromium / Edge（需要完整 File System Access API 或下载能力时使用）；
- **非离线应用**：APP 只负责桌面窗口与图标，数据、多用户协作、权限与 Agent 仍全部在服务端；运行时需要能访问配置的服务端地址（Tailscale tailnet / 内网 / 公网 HTTPS）。

## 前置条件

- Node.js（仅开发和构建时使用；运行打包产物不需要 Node.js）；
- `@neutralinojs/neu` CLI（当前使用 v11.8.0 验证）：

  ```bash
  npm i -g @neutralinojs/neu
  ```

- 能访问 Working Plane 服务端（HTTPS）。默认地址为现有 Tailscale 入口 `https://m1pro-32-512.tailb66df7.ts.net:8443/`，使用前请确认已登录同一 tailnet（或把 `neutralino.config.json` 的 `url` 改为你的服务端地址）。

## 使用

在 `app/` 目录执行：

```bash
# 首次（或更新 Neutralino 二进制 / 客户端库后）：下载 bin/ 与 resources/js/neutralino.js
pnpm run update

# 开发运行（window 模式）；可用 --url=... 临时覆盖配置里的服务端地址
pnpm run dev
neu run -- --url=http://127.0.0.1:4100/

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

## 修改服务端地址

编辑 `app/neutralino.config.json` 的 `url` 字段：

- 必须为 `https://` 地址（File System Access API 等浏览器能力需要安全上下文；`http://localhost` 仅建议本地调试）；
- 使用 Tailscale 地址时客户端需先登录同一 tailnet；对外分发建议替换为你的公网 / 内网 HTTPS 域名；
- 临时调试可使用 `neu run -- --url=<url>` 覆盖，无需改配置。

## 打开白屏 / 无法连接服务端

桌面壳只负责加载远程页面；如果远程地址不可用（例如服务端未启动时 Tailscale Serve 返回 `502`），页面会白屏。已内置兜底提示页（`resources/js/fallback.js`，通过 `modes.window.injectScript` 注入）：等待约 4 秒仍没有应用 `#root` 内容时，显示「无法连接 Working Plane 服务端」提示、当前地址与「重新连接」按钮，不会修改正常加载的应用页面。

排查顺序（在运行服务端的机器上）：

```bash
# 1) 确认后端生产服务在监听（默认 127.0.0.1:4100）；机器重启后需要重新启动
curl -s http://127.0.0.1:4100/health          # => {"status":"ok",...}
WORKING_PLANE_ROOT="$PWD" pnpm start:remote   # 启动生产服务（仓库根目录执行，后台运行可加 nohup）

# 2) 确认 Tailscale Serve 把 HTTPS 入口反代到 4100
tailscale serve status
curl -s -o /dev/null -w '%{http_code}\n' https://<your-host>:8443/   # 期望 200，而不是 502

# 3) 手动验证桌面壳连接（在 app/ 目录；不传 url 时使用配置里的地址）
neu run -- --url=https://<your-host>:8443/
```

提示：`fallback.js` 只能处理「远程地址返回了可执行脚本的页面（如 502 错误页）」的情况；若完全断网或 Tailscale 未连接，WebView 可能直接显示系统网络错误页/空白，请先确认网络与服务端状态。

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
├── neutralino.config.json   # Neutralino 配置（url / 窗口 / 模式 / CLI）
├── package.json             # 运行与构建脚本
├── resources/
│   ├── icons/appIcon.png    # 应用图标（来自 assets/icon2.png）
│   ├── js/fallback.js       # 加载失败兜底页（injectScript 注入，显示地址 + 重试）
│   └── js/neutralino.js     # Neutralino 客户端库（CLI 约定路径，远程页面不加载）
├── bin/                     # [gitignore] neu update 下载的各平台框架二进制
└── dist/                    # [gitignore] neu build 产物
```
