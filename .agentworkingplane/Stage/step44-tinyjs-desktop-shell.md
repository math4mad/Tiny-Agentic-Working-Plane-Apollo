# Step 44 实现与评估：桌面壳迁移至 TinyJS（替换 Neutralinojs）

> 日期：2026-12-27
> 对应任务：`ee51cdd0-6020-431c-a6f8-1c17a0f6ca22`（App 套壳直接改为 tinyjs app）
> 前序方案：[step42-neutralino-desktop-shell.md](./step42-neutralino-desktop-shell.md)（Neutralinojs 桌面壳，保留为历史）
> 依据调研：[research-web-app-packaging-neutralino.md](../Research/research-web-app-packaging-neutralino.md)（路线 A：远程 URL 桌面壳）
> 验证版本：`tinyjs v0.76.1`（txiki.js 26.11.0，macOS arm64）

## 1. 结论

**Neutralinojs 桌面壳已整体替换为 TinyJS 桌面壳，路线 A 行为保持不变**：

- 旧 Neutralino 配置与 `app/resources/**` 全部删除，新增 `app/tinyjs.json`、txiki.js backend（`app/src/backend/main.js`）、本地启动页（`app/src/frontend/`）与注入兜底页（`app/src/fallback.js`）；
- **保留首次运行地址配置**：TinyJS 本地前端作为启动页（而不是静态 `"url"` 远程壳）；启动页通过 backend `api.probe` 探测目标地址，成功后写入 `tiny.store` 并 `location.replace(remoteUrl)`；
- **已保存地址自动连接与不可达重试**：再次打开自动读取 `store.json` 中 `workingPlaneServerUrl` 并探测；不可达时停留在启动页并显示错误（如 `ECONNREFUSED`），可修改地址 / 端口后重试，另有「恢复默认地址」与「仍然尝试直接打开」；
- **最小权限 api 门禁**：`tinyjs.json` 设置 `"api": { "disable": ["*"], "origins": { "file://*": "all" } }`，只有本地启动页（`file://`）可以调用 backend API；跳转到远程 Working Plane 页面后该 origin 的所有 API 调用被拒绝（已在 `TINYJS_DEBUG=1 tinyjs dev` 日志中验证）；
- **导航 / 下载 / 弹窗策略**：backend `onNavigate` 只允许已配置服务端 origin 留在主窗口，其他 http(s) 与 `mailto:` 交给系统浏览器（对应旧 `newWindowPolicy: "browser"`）；`"downloads": "ask"`、`"popups": "external"`；
- **加载失败兜底**：`"inject": "src/fallback.js"` 替代旧 `injectScript`，文档开始注入；本地启动页通过 `html[data-wp-launcher="1"]` 与 `file:` 协议跳过，不覆盖启动页；
- **窗口与标识**：`id: app.workingplane.desktop`、`size: 1440x900`，backend `init(app)` 设最小窗口 1024×720，`rememberWindows: true`，`minTinyjsVersion: 0.76.1`；图标由 `assets/icon2.png` 放大为 1024×1024 的 `app/assets/icon.png`；
- **前端 `src/` 与服务端 `server/` 零改动**：GraphQL HTTP / WS、Cookie 会话、附件上传 / 导出与 SPA 路由继续同源复用。

> 说明：TinyJS 桌面壳仍是远程 URL 壳，运行需要能访问所配置的服务端（Tailscale / 内网 / 公网 HTTPS）。Windows / Linux 实机运行、文件 picker 等深度交互尚未在本机验证。

## 2. 实现内容

| 路径 | 说明 |
| --- | --- |
| `app/tinyjs.json` | TinyJS 配置：`name: working-plane`、`title: Working Plane`、`size: 1440x900`、`id: app.workingplane.desktop`、`version: 0.1.0`、`minTinyjsVersion: 0.76.1`、`inject: src/fallback.js`、`rememberWindows: true`、`downloads: "ask"`、`popups: "external"`、`api.disable: ["*"]` + `api.origins["file://*"]: "all"` |
| `app/src/backend/main.js` | txiki.js backend：`DEFAULT_SERVER_URL`（默认 Tailscale 入口）、`bootstrap()` 返回默认地址、`probe({ url, timeoutMs })` 校验地址并 GET 探测（2xx/3xx 视为可达，6s 超时）、`init(app)` 设最小窗口 1024×720、`onNavigate` 导航白名单（仅服务端 / 保存地址 origin 留窗，其余外链交系统浏览器）、`onDownload` / `onWindowOpen` 日志 |
| `app/src/frontend/index.html` | 本地启动页（`data-wp-launcher="1"`）：地址输入框、状态 / 错误区、`连接并进入` / `恢复默认地址` / 失败后 `仍然尝试直接打开`、内联样式与启动页图标 |
| `app/src/frontend/launcher.js` | 启动页逻辑：地址规范化（缺协议补 `https://`）、`tiny.store.get/set` 读写 `workingPlaneServerUrl`、`tiny.api.call('bootstrap' / 'probe')`、`location.replace` 跳转、`?edit=1` 强制编辑 |
| `app/src/fallback.js` | 文档开始注入的兜底页：约 4 秒后远程页面仍无 `#root` 内容时显示「无法连接 Working Plane 服务端」提示与「重新连接」；跳过启动页与 `file:` 页面 |
| `app/assets/icon.png` | 应用图标（1024×1024，由 `assets/icon2.png` 放大生成） |
| `app/src/frontend/icon.png` | 启动页图标（256×256，复用 `assets/icon2.png`） |
| `app/package.json` | 脚本：`dev` / `build` / `build:universal` / `build:dmg` / `doctor`（包装 `tinyjs` CLI）；不含 npm 依赖 |
| `app/.gitignore` | 忽略 `/.build`、`/dist`、`/.tmp`、`/node_modules`、`*.log`、`.DS_Store` |
| `app/README.md` | 改写为 TinyJS 版本：前置条件、使用 / 构建、首次打开与修改地址、白屏排查、文件能力说明、目录 |
| `eslint.config.mjs` | 忽略 `app/.build/**`、`app/dist/**`、`app/.tmp/**`（移除 Neutralino 相关忽略项）；`app/src/**/*.js` 使用 browser + `tiny` + `tjs` 全局 |
| `README.md` | 桌面 APP 章节改写为 TinyJS、文档索引新增 Step 44、目录结构 `app/` 说明更新 |
| `site/src/landing/DesktopApp.tsx` | 桌面区块改写为 TinyJS：命令、`app/tinyjs.json` 配置节选、配置要点、流程、WebView / 构建说明，链接 Step 44 与背景调研 |
| `site/src/landing/Resources.tsx` | 桌面端说明卡片文案改为 TinyJS |

已删除（旧 Neutralino 壳）：`app/neutralino.config.json`、`app/resources/**`（`index.html`、`js/launcher.js`、`js/fallback.js`、`js/neutralino.js`、`icons/appIcon.png`）以及本地未跟踪的 `app/bin`、`app/dist`、`app/tmp`、`app/.storage`；旧 `app/package.json` 已用 TinyJS 脚本重建。

未改动：`src/`、`server/`、`site/` 其余页面与 `site/vite.config.ts`（仍复制 `app/README.md` 为 `./app/README.md`）。

### 2.1 关键配置取舍

| 配置 | 值 | 原因 |
| --- | --- | --- |
| 本地启动页而非静态 `url` | `src/frontend/index.html` + `launcher.js` | 保留首次运行输入 / 确认服务端地址、保存与不可达回到启动页的行为 |
| `api.disable` / `api.origins` | `["*"]`；`file://*` → `all` | 仅本地启动页可使用 `tiny.store` 与 backend `bootstrap` / `probe`；远程页面所在 origin 全部拒绝，保持最小权限 |
| `inject` | `src/fallback.js` | 对应旧 `injectScript`，远程页面加载失败时展示排查提示；启动页带 `data-wp-launcher="1"` 且为 `file:`，不会被覆盖 |
| `downloads` | `"ask"` | 附件下载弹出保存位置选择，替代旧壳依赖 WebView 默认行为 |
| `popups` | `"external"` | `target="_blank"` 外链交系统浏览器打开；backend `onNavigate` 同时把非服务端 origin 导航交系统浏览器 |
| `rememberWindows` | `true` | 记住窗口位置 / 尺寸，对应旧 `useSavedState: true` |
| `minTinyjsVersion` | `0.76.1` | 锁定验证过的 CLI / 运行时最低版本 |

### 2.2 首次启动 / 不可达重试流程

1. 窗口加载本地 `src/frontend/index.html`，`launcher.js` 调 `api.bootstrap` 取默认地址；
2. **无保存记录（首次打开）**：预填默认地址并提示首次使用；用户确认或修改后点击「连接并进入」→ 规范化地址 → `api.probe`（6s 超时，2xx/3xx 可达）→ `tiny.store.set('workingPlaneServerUrl', url)` → `location.replace(url)`；
3. **有保存记录**：自动读取并用保存地址探测（不显示空表单），成功直接跳转；
4. **探测失败**（服务端未启动 / 端口变化 / Tailscale 未连接 / HTTP 502 等）：留在启动页，保留原地址与具体错误，可编辑后重试；可点「恢复默认地址」或「仍然尝试直接打开」；
5. **已进入远程页面后加载失败**：`fallback.js` 约 4 秒后显示兜底提示与「重新连接」；地址 / 端口变化时退出重开应用回到启动页修改。

## 3. 验证记录

环境：macOS（darwin arm64，Apple M1 Pro，`tinyjs v0.76.1` / txiki.js 26.11.0）；远程服务端 `https://m1pro-32-512.tailb66df7.ts.net:8443/` 返回 HTTP 200；不可达测试使用 `http://127.0.0.1:4999/`。

| 验证项 | 命令 / 方法 | 结果 |
| --- | --- | --- |
| 环境自检 | `cd app && tinyjs doctor` | 通过：runtime / launcher / PATH / 项目配置均 OK |
| 构建 | `cd app && tinyjs build` | 通过：生成 `dist/Working Plane.app`（约 10MB，ad-hoc 签名，Apple Silicon）、`dist/working-plane`（约 6.1MB）、`dist/frontend`、`dist/launcher` |
| 已保存地址自动连接 | 写入 `store.json` 默认地址 → `tinyjs dev` | 通过：debug 日志显示 `WINOP minsize 1024x720`、`probe` 返回 200、`[nav] finish https://m1pro-32-512.tailb66df7.ts.net:8443/`；截图确认进入 Working Plane 登录页 |
| 不可达重试 | 写入 `store.json` `http://127.0.0.1:4999/` → `tinyjs dev` | 通过：停留在本地启动页并显示 `Network request failed: conn fail: ECONNREFUSED`，可修改地址 / 端口 |
| API 门禁 | `TINYJS_DEBUG=1 tinyjs dev` 查看 bridge 日志 | 通过：`file://` 启动页调用成功；跳转到远程 origin 后 `client.capabilities` / API 调用被 `api` 门禁拒绝 |
| ESLint | `pnpm exec eslint app/src eslint.config.mjs` | 通过（0 error / 0 warning；backend 3 处空 catch 已补注释） |
| 前端类型检查 | `pnpm typecheck` | 通过 |
| 运行时数据校验 | `pnpm check:runtime` | 通过（51 allowed report files tracked） |
| 站点类型检查与构建 | `pnpm site:typecheck && pnpm site:build` | 通过：TypeDoc + tsc + Vite 构建成功 |

未在本机验证：Windows（WebView2）/ Linux（WebKitGTK）实机运行、`build:universal` / `build:dmg` 产物、Windows / Linux 下载与文件 picker 交互、签名 / 公证分发。

## 4. 风险与后续

1. **平台差异**：系统 WebView 差异同旧方案（Windows WebView2 支持 File System Access API；macOS / Linux 回退只读快照 / 拖拽）；需要完整 Chromium 文件能力时使用浏览器访问 Web 端，桌面壳不再提供 Neutralino 的 `chrome` 模式。
2. **架构覆盖**：默认 `tinyjs build` 仅构建当前架构（本机为 Apple Silicon arm64；提示 Intel Mac 需 `--arch x86_64` 或 `--universal`）；正式分发建议使用 `pnpm run build:universal`（及 `--dmg`）。
3. **分发签名**：当前为 ad-hoc 签名；对外分发需配置签名 / 公证，避免 macOS Gatekeeper 拦截。
4. **TinyJS 版本**：验证版本 `0.76.1`（运行 `tinyjs` 时提示已有 v0.84.0）；升级 TinyJS 后应重新执行 `tinyjs doctor`、`tinyjs build` 与启动页 / 门禁回归，按需调整 `minTinyjsVersion`。
5. **工具链依赖**：开发 / 构建依赖全局 `tinyjs` CLI；打包产物运行不依赖 Node.js 或 TinyJS CLI。
6. **重置本机状态**：测试结束后已删除 `~/Library/Application Support/app.workingplane.desktop/store.json` 与 `window-state.json`，首次打开恢复「预填默认地址」状态。
