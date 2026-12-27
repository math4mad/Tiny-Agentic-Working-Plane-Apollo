# Step 42 实现与评估：Neutralinojs 桌面壳（Web 端直接打包 APP，路线 A）

> 日期：2026-12-27
> 对应任务：`5a52eb42-22b4-4611-b918-4ea45754f2f8`（可以实施 Neutralinojs 打包方案）
> 依据调研：[research-web-app-packaging-neutralino.md](../Research/research-web-app-packaging-neutralino.md)（路线 A：远程 URL 桌面壳）
> 关联历史：[step11-tinyjs-retirement.md](./step11-tinyjs-retirement.md) / [step29-tailscale-remote.md](./step29-tailscale-remote.md)

## 1. 结论

**路线 A 最小实现已完成**：新增独立 `app/` 目录，使用 Neutralinojs v6.11.0（`neu` CLI v11.8.0）把 Working Plane Web 端直接封装为桌面独立窗口：

- 窗口直接加载现有 Working Plane 服务端 HTTPS 地址（默认沿用 `Stage/step29` 的 Tailscale 入口 `https://m1pro-32-512.tailb66df7.ts.net:8443/`，可通过 `neutralino.config.json` 的 `url` 或 `neu run -- --url=...` 覆盖）；
- `enableServer: false`、`enableNativeAPI: false`：不启动本地静态服务器、不暴露任何 native API / 文件系统 / 命令执行能力，文件操作等外部能力继续依赖 WebView / 浏览器功能；
- **前端 `src/` 与服务端 `server/` 零改动**：同源复用 `/graphql` HTTP、`/graphql` WebSocket 订阅、Cookie 会话、multipart 附件上传、附件读取/导出与 SPA 路由；未恢复 TinyJS 桌面桥、本地 RPC 或 localStorage 服务端回退；
- `newWindowPolicy: "browser"` 把 `target="_blank"` 外链交给系统默认浏览器；`dataLocation / storageLocation: "system"` 让框架数据落入系统应用数据目录；
- 已在本机 macOS（arm64）实测：`neu update`、`pnpm run build`、`pnpm run build:single` 均成功；构建产物与 `neu run` 均可打开「Working Plane」窗口并加载登录页（详见第 3 节）。

> 注意：本实现是「远程 URL 桌面壳」，不是离线单机应用；APP 运行需要能访问所配置的服务端（Tailscale tailnet / 内网 / 公网 HTTPS）。Windows / Linux 实机运行与下载、Local Files 等深度交互尚未在本机验证，见第 4 节。

## 2. 实现内容

| 路径 | 说明 |
| --- | --- |
| `app/neutralino.config.json` | Neutralino 配置：`applicationId: app.workingplane.desktop`、`version: 0.1.0`、`defaultMode: window`、`url` 默认 Tailscale HTTPS 入口、`enableServer: false`、`enableNativeAPI: false`、`tokenSecurity: one-time`、`tryFallbackModes: true`、`dataLocation/storageLocation: system`、window 尺寸 1440×900（min 1024×720、居中、可缩放）、`icon: /resources/icons/appIcon.png`、`newWindowPolicy: browser`、`exitProcessOnClose: true`、`useSavedState: true`；`modes.chrome` 1440×900；CLI 锁定 `binaryVersion/clientVersion: 6.11.0`、`binaryName: working-plane` |
| `app/package.json` | 脚本：`update`（`neu update`）、`dev`（`neu run`）、`dev:chrome`（`neu run -- --mode=chrome`）、`build`（`neu build --release`）、`build:single`（`--release --embed-resources`）、`build:macos-bundle`（`--release --macos-bundle`）；不含 npm 依赖 |
| `app/resources/icons/appIcon.png` | 应用图标，复用仓库 `assets/icon2.png`（256×256 透明 PNG） |
| `app/resources/js/neutralino.js` | Neutralino 官方客户端库 v6.11.0（`neu update` 按 `cli.clientLibrary` 约定下载；远程页面不加载它，仅打包 / CLI 流程需要） |
| `app/resources/js/fallback.js` | 加载失败兜底页：通过 `modes.window.injectScript` 注入 webview；等待约 4 秒后若页面没有 Working Plane 应用节点 `#root`（例如服务端未启动时 Tailscale Serve 返回 502 的空白页），替换为「无法连接 Working Plane 服务端」提示页（显示当前 URL、后端启动 / tailscale serve / tailnet 排查提示与「重新连接」按钮）；正常加载的应用页面不受影响 |
| `app/.gitignore` | 忽略 `/bin`、`/dist`、`/.tmp`、`/.storage`、`/node_modules`、`/resources/js/neutralino.d.ts`、`*.log`（不提交 ~24MB 多平台二进制与构建产物） |
| `app/README.md` | 前置条件（`@neutralinojs/neu` CLI、可访问的 HTTPS 服务端）、运行 / 构建 / 修改服务端地址 / 文件能力说明 |
| `README.md` | 新增「桌面 APP（Neutralinojs 壳，可选）」章节、`app/` 目录说明、文档索引（Step 42 + 调研报告） |

未改动：`src/`、`server/`、`package.json`、`pnpm-lock.yaml`、`dist/`、`dist-server/` 业务代码。

### 2.1 关键配置取舍

| 配置 | 值 | 原因 |
| --- | --- | --- |
| `url` | `https://m1pro-32-512.tailb66df7.ts.net:8443/`（默认） | 沿用 Step 29 已部署的 tailnet HTTPS 入口；使用者可改配置或使用 `neu run -- --url=<url>` 覆盖；HTTPS 同时满足安全上下文（File System Access API / 剪贴板需要） |
| `enableServer` | `false` | 远程 URL 模式无需本地静态服务器（官方文档说明加载远程 URL 时可设为 false），减少本地端口暴露面 |
| `enableNativeAPI` | `false` | 不授予任何 native API；远程 URL 页面本身也被框架阻止使用 native API，符合「外部操作依赖浏览器功能」 |
| `tryFallbackModes` | `true` | Windows 缺 WebView2 / 某模式初始化失败时依次回退 chrome / browser 模式 |
| `modes.chrome` | 保留 | 可选完整 Chromium 能力（FSA / 下载）；`pnpm run dev:chrome` 或运行时 `--mode=chrome` 启用 |
| `dataLocation` / `storageLocation` | `system` | 框架数据 / 存储写入系统应用数据目录（如 macOS `~/Library/Application Support/app.workingplane.desktop`），避免写应用包目录 |
| `newWindowPolicy` | `browser` | `MarkdownView` / `ReferencesPanel` 的 `target="_blank"` 外链用系统浏览器打开，不在内嵌 WebView 打开不可控外链 |
| `modes.window.injectScript` | `/resources/js/fallback.js` | 注入加载失败兜底脚本；解决服务端未启动 / Tailscale Serve 502 时只显示白屏、无任何提示的问题（仅用页面 JS，不启用 native API） |
| `cli.resourcesExclude` | `.*\\.DS_Store$` | 避免把 macOS Finder 生成的 `.DS_Store` 打进 `resources.neu` |
| `logging.writeToLogFile` | `false` | 日志输出到标准流（开发 / 终端可见），不生成 `neutralinojs.log` |
| `exitProcessOnClose` | `true` | 关闭窗口即退出桌面壳进程 |

> 说明：`cli.clientLibrary` 指向 `/resources/js/neutralino.js` 是为了满足 `neu update` 与 `neu build` 的 CLI 约定（`neu update` 的下载器会读取该字段决定下载 `.js` / `.mjs`，`neu build` 会把它打进资源包）。远程 URL 页面不会加载该脚本，也不会调用 Neutralino 客户端库。

## 3. 验证记录

环境：macOS（darwin arm64，Node v26.15.1，pnpm 12.21.0，`neu` CLI v11.8.0 全局安装）；本地临时服务端使用隔离的 `HOME` / `WORKING_PLANE_ROOT` 与随机端口 `4310`。

| 验证项 | 命令 / 方法 | 结果 |
| --- | --- | --- |
| `neutralino.config.json` 合法 JSON 且关键字段正确 | `node -e "require('./app/neutralino.config.json')"` | 通过：`app.workingplane.desktop`、`enableServer=false`、`enableNativeAPI=false`、`binaryVersion=6.11.0` |
| 下载框架二进制与客户端库 | `cd app && neu update` | 通过：`app/bin/` 生成 7 个平台二进制；`resources/js/neutralino.js` 为 v6.11.0（17,712 字节） |
| 标准便携构建 | `cd app && pnpm run build`（= `neu build --release`） | 通过：`app/dist/working-plane/` 生成 linux x64 / arm64 / armhf、mac x64 / arm64 / universal、win x64 二进制 + `resources.neu`（26KB）+ `working-plane-release.zip`（7.7MB） |
| 资源包内容 | `npx @electron/asar list dist/working-plane/resources.neu` | 包含 `/neutralino.config.json`、`/resources/icons/appIcon.png`、`/resources/js/neutralino.js` |
| 单文件构建 | `cd app && pnpm run build:single`（= `neu build --release --embed-resources`） | 通过：各平台二进制嵌入资源，产物中不再有 `resources.neu`（`working-plane-mac_arm64` 2.7MB） |
| macOS 最小 `.app` 包装 | `cd app && pnpm run build:macos-bundle`（= `neu build --release --macos-bundle`） | 通过：macOS 二进制重命名为 `working-plane-mac_arm64.app` 等（Neutralino 文档所述最小包装，未做代码签名 / 公证） |
| 构建产物实际启动（macOS arm64） | 隔离服务端 `node dist-server/index.mjs`（`PORT=4310`、独立 `HOME`/`WORKING_PLANE_ROOT`、`WORKING_PLANE_DIST=./dist`）→ 运行 `app/dist/working-plane/working-plane-mac_arm64 --url=http://127.0.0.1:4310/` | 通过：进程存活，Quartz 窗口列表出现标题 `Working Plane`、1440×900 窗口；窗口截图显示完整登录页（Working Plane 标题、用户名 / 密码输入框、登录按钮、注册入口），`/` 返回 200、`/health` 返回 `{"status":"ok","pubsub":"memory"}` |
| 开发运行（`neu run`）与 URL 覆盖 | `cd app && neu run -- --url=http://127.0.0.1:4310/` | 通过：启动 `bin/neutralino-mac_arm64 --load-dir-res --path=. ... --url=http://127.0.0.1:4310/`，出现 `Working Plane` 窗口并加载登录页；日志显示 auth info 导出到 `~/Library/Application Support/app.workingplane.desktop/.tmp/auth_info.json`（确认 `dataLocation: system` 生效） |
| Git 忽略规则 | `git check-ignore -v app/bin/... app/dist/... app/resources/js/neutralino.d.ts app/.tmp` | 通过：均由 `app/.gitignore` 忽略，`git status` 仅显示 `app/` 新增源文件与 README 修改 |
| 白屏问题复现与根因（mac-arm64） | 默认地址 `https://m1pro-32-512.tailb66df7.ts.net:8443/` → `tailscale serve status` 反代到 `127.0.0.1:4100`；当时 4100 未监听（机器重启后未运行 `pnpm start:remote`），HTTPS 返回 `502`，实机启动 `app/dist/working-plane/working-plane-mac_arm64` 截图为纯白页面 | 已确认根因：后端 4100 未启动导致 Tailscale Serve 502（不是桌面壳加载逻辑/架构错误） |
| 兜底页验证（502 场景） | 保持 4100 停止，运行 `neu run` 与重建后的构建产物 `working-plane-mac_arm64` | 通过：约 4 秒后窗口显示「无法连接 Working Plane 服务端」兜底卡片（当前 URL、启动命令 / tailscale serve / tailnet 提示、「重新连接」按钮）；`resources.neu` 已包含 `/resources/js/fallback.js`；正常加载页面时不出现兜底 |
| 启动后端后默认地址验证 | `WORKING_PLANE_ROOT="$PWD" NODE_ENV=production HOST=127.0.0.1 PORT=4100 node dist-server/index.mjs` → `/health` ok、Tailscale HTTPS 返回 200 → 运行构建产物 `working-plane-mac_arm64`（不传 `--url`） | 通过：窗口加载 Working Plane 主界面（已登录态，显示「今天」任务视图），无兜底页、无白屏 |
| 未在本轮验证 | Windows / Linux 实机运行；`chrome` 模式；登录后的完整交互、附件上传/下载、ZIP 导出、Local Files、剪贴板、外链；完全断网 / Tailscale 停止时 WebView 系统错误页的兜底 | 见第 4 节待验证 / 已知边界 |

## 4. 评估与风险

| 项 | 评估 |
| --- | --- |
| 架构正确性 | 路由 A 把「桌面壳」与「B/S 服务端」解耦：APP 加载页面与浏览器同源同协议，GraphQL HTTP/WS、Cookie、multipart 上传、附件导出均不需要改服务端 / 前端；多用户协作保持服务端唯一数据源 |
| 体积 | 框架二进制单个约 2.3–3.0MB（mac universal 5.5MB），资源包 26KB，全平台 release zip 约 7.7MB；不含系统 WebView 运行时（Windows WebView2 / Linux WebKitGTK 由系统提供） |
| 安全性 | `enableServer: false` 不监听本地端口；`enableNativeAPI: false` 无任何 native API 授权；远程页面被框架禁止调用 native API；外链走系统浏览器；需保持入口 URL 为可信 HTTPS；`tokenSecurity: one-time` 与 `tryFallbackModes` 均已配置 |
| 白屏问题 | 实机首次打开 mac-arm64 构建出现白屏，根因是服务端 4100 未启动（Tailscale Serve 反代返回 502）；已通过启动后端生产服务解决，并新增 `fallback.js` 兜底页（4 秒检测不到 `#root` 就显示错误提示与重试按钮，不修改正常页面）。边界：若完全断网 / Tailscale 自身未运行，WebView 可能显示系统错误页而不执行注入脚本，此时仍可能无提示；需要确保服务端运行 + Tailscale 连接 |
| 默认 URL 指向 Tailscale | 该地址仅在登录同一 tailnet 且本机 Tailscale 运行时可达，并且需要服务端 4100 进程在运行（机器重启后需重新执行 `pnpm start:remote`，尚未配置开机自启）。当前这是已知前置条件而非架构缺陷；如需对外分发请替换 `url` 为你的固定 HTTPS 域名 |
| 系统 WebView 差异 | macOS 实测加载页面正常；WKWebView 无 File System Access API，Local Files 走 `webkitdirectory` 只读快照回退（UI 已有降级提示）。Windows WebView2 预计支持 FSA；Linux WebKitGTK 走回退。需要完整 FSA / 下载语义可用 `chrome` 模式，但依赖系统 Chrome / Chromium / Edge |
| 下载 / 保存与附件导出 | `AttachmentsPanel` 的 `<a download>` 与 ZIP 导出依赖 WebView 的下载处理；本轮未做点击交互验证，WKWebView / WebKitGTK 下可能不弹出保存框，需在目标平台实测；如不可用可改用 `chrome` 模式或系统浏览器中下载 |
| 登录态与偏好持久化 | 依赖 WKWebView / WebView2 自身数据存储；`dataLocation: system` 只影响 Neutralino 框架数据，不等同于 WebView Cookie 存储；重启后保持登录需实测。本轮测试中 WKWebView 还出现了系统自动填充（用户名 / 密码）现象，属 WebView 正常行为 |
| 分发 / 签名 / 更新 | `neu build --release` 产出跨平台二进制和 zip；正式分发仍需 macOS Developer ID 签名 / 公证、Windows 代码签名，可接社区 `neu builder`（NSIS / deb / AppImage / DMG）；由于远程页面不能调用 Neutralino `updater`，壳更新采用重新分发安装 / 替换产物，Web 前端更新则随服务端自动生效 |
| 可逆性 / 边界 | 全部桌面壳配置独立在 `app/`，不污染前端、服务端与根依赖；若后续需离线单机 / 移动端，按调研报告另立路线 C / 移动方案评估，不影响现有 B/S 使用 |

## 5. 下一步（待确认 / 按需）

1. 在目标平台实机按调研报告 4.4 清单做交互验收（重点：下载 / ZIP 导出、Local Files、上传、登录态持久化、剪贴板、外链），确认是否需要用 `chrome` 模式或后续换 Tauri 2 / Electron；
2. 如需要对外分发：将 `app/neutralino.config.json` 的 `url` 改为固定生产域名，接入签名 / 公证与 `neu builder` 安装包；
3. 可选：为 `app/` 增加多环境 URL 配置（构建时注入）或提供桌面壳的 GitHub Actions 构建工作流；为明确需要移动端的场景单独评估 PWA / Tauri 2。

## 6. 复现验证命令

```bash
# 1) 安装 / 更新 Neutralino 二进制（在仓库根目录）
cd app && pnpm run update

# 2) 构建（生成 app/dist/working-plane/ 与 working-plane-release.zip）
pnpm run build

# 3) 本地临时服务端（隔离数据目录，避免影响现有 .agentworkingplane）
TESTDIR=$(mktemp -d)
HOME="$TESTDIR/home" WORKING_PLANE_ROOT="$TESTDIR/root" WORKING_PLANE_DIST="$PWD/../dist" \
  NODE_ENV=production PORT=4310 HOST=127.0.0.1 node ../dist-server/index.mjs &

# 4) 启动桌面壳并临时覆盖服务端地址
neu run -- --url=http://127.0.0.1:4310/
```
