# Working Plane Desktop（TinyJS 桌面壳）

桌面壳已从 Neutralinojs 替换为 [TinyJS](https://tinyjs.app)（`tinyjs.json` + txiki.js backend + 原生 WebView 窗口，验证版本 `tinyjs v0.76.1` / txiki.js 26.11.0）。继续沿用**远程 URL 桌面壳**形态：本地启动页配置 Working Plane 服务端地址，连接成功后主窗口加载远程 Working Plane 页面；前端与服务端零改动，数据与多用户协作仍在服务端。

## 特性

- **首次启动地址配置**：打开本地启动页，输入 Tailscale 链接与端口（默认地址预填）；「连接并进入」由 backend `probe` 探测可达性、保存到 TinyJS 应用存储后跳转远程页面。下次打开自动读取已保存地址并连接；地址不可达（端口变化 / 服务端未启动 / Tailscale 未连接 / 502）时回到启动页，保留错误提示与已保存地址，可重新输入链接和端口。
- **同源复用**：窗口最终加载服务端根地址，GraphQL HTTP / WebSocket、Cookie 会话、multipart 附件上传、附件读取与导出、SPA 深链沿用现有 B/S 实现。
- **最小权限 api 门禁**：`tinyjs.json` 的 `api` 仅对本地启动页 `file://*` 放行；远程 Working Plane 页面所在 origin 被禁止调用 backend API（`capabilities()` 报告门禁拒绝），不授予文件系统 / 命令执行等能力。启动页只使用 `tiny.store.get/set`、`api.bootstrap` 与 `api.probe`。
- **独立窗口**：默认 `window` 模式（macOS 使用 WKWebView / Windows 使用 WebView2 / Linux 使用 WebKitGTK）；窗口 1440×900、最小 1024×720、`rememberWindows: true`；`popups: "external"` 把 `target="_blank"` 外链交给系统默认浏览器打开（backend `onNavigate` 也把非服务端 origin 的导航交给系统浏览器）。
- **下载与弹窗策略**：`downloads: "ask"` 弹出保存位置选择，替代旧壳依赖 WebView 默认下载行为；`popups: "external"` 保持外链走系统浏览器。
- **加载失败兜底**：`src/fallback.js` 通过 `tinyjs.json` 的 `"inject"` 在每个页面文档开始注入；远程页面加载失败（如 502 空白返回）约 4 秒仍没有应用 `#root` 内容时，显示「无法连接 Working Plane 服务端」提示与「重新连接」按钮；本地启动页（`html[data-wp-launcher="1"]` / `file://`）不会被覆盖。
- **非离线应用**：APP 只负责桌面窗口与图标，数据、多用户协作、权限与 Agent 仍全部在服务端；运行时需要能访问配置的服务端地址（Tailscale tailnet / 内网 / 公网 HTTPS）。

## 前置条件

- 安装 TinyJS CLI（当前使用 `tinyjs v0.76.1` 验证；项目 `minTinyjsVersion` 同为 `0.76.1`）：

  ```bash
  curl -fsSL https://tinyjs.app/install | sh
  tinyjs version
  tinyjs doctor
  ```

- Node.js 仅用于通过 `pnpm run ...` 包装脚本调用 `tinyjs`；运行打包产物不需要 Node.js。
- 能访问 Working Plane 服务端（HTTPS）。默认地址为现有 Tailscale 入口 `https://m1pro-32-512.tailb66df7.ts.net:8443/`，配置在 `src/backend/main.js` 的 `DEFAULT_SERVER_URL`；使用前请确认已登录同一 tailnet（或在启动页改成你可访问的地址）。

## 使用

在 `app/` 目录执行（也可直接运行等价的 `tinyjs dev` / `tinyjs build`）：

```bash
# 开发运行：显示启动页，输入/确认服务端地址后连接
pnpm run dev             # = tinyjs dev

# 构建：产出 dist/Working Plane.app（当前 CPU）+ dist/working-plane + dist/frontend
pnpm run build           # = tinyjs build

# 可选：Apple Silicon + Intel 通用 .app；或同时生成 .dmg
pnpm run build:universal # = tinyjs build --universal
pnpm run build:dmg       # = tinyjs build --dmg

# 环境自检（只读）
pnpm run doctor          # = tinyjs doctor
```

> 仓库不提交 `.build/` 与 `dist/`（见 `.gitignore`）。
> 调试时可用 `TINYJS_DEBUG=1 pnpm run dev` 查看 bridge 消息；`tinyjs dev` 会把 backend 的 `[nav]` / `[dl]` / `[popup]` 日志打印到终端。

## 首次打开与修改服务端地址

- **首次打开**（无本机保存记录）：显示本地启动页，服务端地址预填默认值；输入 Tailscale 链接（含端口，例如 `https://m1pro-32-512.tailb66df7.ts.net:8443/`）后点击「连接并进入」。地址格式要求 `http://` 或 `https://`（未写协议时自动补 `https://`）；backend `probe` 探测根地址返回 2xx/3xx 后保存并跳转。
- **再次打开**：自动读取保存的地址并探测连接；探测失败（服务端未启动、端口改动、Tailscale 未启动、返回 502 等）则停留在启动页，显示已保存地址与错误原因，可直接修改地址/端口后重新连接。
- **恢复默认**：启动页「恢复默认地址」按钮填入 `src/backend/main.js` 的 `DEFAULT_SERVER_URL`；修改默认值编辑该常量后重新构建 / 开发运行即可。
- **地址存储位置**：TinyJS 应用存储 `store.json`（按应用 id `app.workingplane.desktop` 存放）：
  - macOS：`~/Library/Application Support/app.workingplane.desktop/store.json`
  - Windows：`%APPDATA%\app.workingplane.desktop\store.json`
  - Linux：`$XDG_DATA_HOME/app.workingplane.desktop/store.json`（默认 `~/.local/share/...`）

  键为 `workingPlaneServerUrl`；删除该文件或删除该键可重置为首次打开状态。
- **跳过探测**：探测失败后启动页提供「仍然尝试直接打开」链接（保存当前地址后直接跳转），用于异常网络环境兜底；若仍失败，远程页会显示兜底提示。
- 使用 Tailscale 地址时客户端需先登录同一 tailnet；对外分发建议把默认地址改为你的公网 / 内网 HTTPS 域名。

## 打开白屏 / 无法连接服务端

- **启动阶段**：启动页通过 backend `probe` 探测目标地址，失败时就在启动页显示原因并可修改地址/端口，不会白屏。
- **已进入应用后**：若远程页面加载失败（例如服务端未启动时 Tailscale Serve 返回 `502`），`src/fallback.js` 通过 `"inject"` 注入兜底页：等待约 4 秒仍没有应用 `#root` 内容时，显示当前地址、排查提示与「重新连接」按钮。若地址或端口已变化，请退出并重新打开应用，在启动页重新填写 Tailscale 链接和端口。

排查顺序（在运行服务端的机器上）：

```bash
# 1) 确认后端生产服务在监听（默认 127.0.0.1:4100）；机器重启后需要重新启动
curl -s http://127.0.0.1:4100/health          # => {"status":"ok",...}
WORKING_PLANE_ROOT="$PWD" pnpm start:remote   # 启动生产服务（仓库根目录执行，后台运行可加 nohup）

# 2) 确认 Tailscale Serve 把 HTTPS 入口反代到 4100
tailscale serve status
curl -s -o /dev/null -w '%{http_code}\n' https://<your-host>:8443/   # 期望 200，而不是 502
```

提示：`fallback.js` 只能处理「远程地址返回了可执行脚本的页面（如 502 错误页）」的情况；若完全断网或 Tailscale 未连接，启动页的探测已能给出错误提示；进入远程页后断网导致 WebView 系统错误页时，请重新启动应用回到启动页（或重新打开 APP，启动页会再次探测已保存地址）。

## 文件操作能力说明（与 WebView 引擎一致）

| 平台（window 模式） | WebView 引擎 | Local Files（`showDirectoryPicker` 等） |
| --- | --- | --- |
| Windows | WebView2（Chromium） | 支持 File System Access API（需实测权限持久化 / 观察器版本） |
| macOS | WKWebView（WebKit） | 不支持目录 picker，自动回退 `<input webkitdirectory>` 只读快照 / 拖拽 |
| Linux | WebKitGTK | 不支持目录 picker，自动回退只读快照 / 拖拽 |

需要在 macOS / Linux 上获得完整 File System Access API 时可在系统浏览器中使用 Web 端；桌面壳使用系统 WebView，不再提供 Neutralino 的 `chrome` 模式。细节与待验证事项见阶段报告。

## 目录

```text
app/
├── tinyjs.json              # TinyJS 配置（窗口 / inject / 下载与弹窗策略 / api 门禁）
├── package.json             # pnpm 脚本包装（dev / build / build:universal / build:dmg / doctor）
├── assets/
│   └── icon.png             # 应用图标（1024×1024，来自 assets/icon2.png）
├── src/
│   ├── backend/
│   │   └── main.js          # txiki.js backend：默认地址、probe 探测、导航策略、窗口最小尺寸
│   ├── fallback.js          # 远程页面加载失败兜底页（"inject" 文档开始注入，不覆盖启动页）
│   └── frontend/
│       ├── index.html       # 本地启动页（首次打开 / 地址不可达时输入 Tailscale 链接和端口）
│       ├── launcher.js      # 启动页逻辑：校验地址、api.probe 探测、tiny.store 读写、跳转远程页
│       └── icon.png         # 启动页图标
├── .build/                  # [gitignore] tinyjs dev / build 中间产物
└── dist/                    # [gitignore] tinyjs build 产物（Working Plane.app / working-plane / frontend）
```
