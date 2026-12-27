# Step 42 实现与评估：Neutralinojs 桌面壳（Web 端直接打包 APP，路线 A）

> 日期：2026-12-27
> 对应任务：`5a52eb42-22b4-4611-b918-4ea45754f2f8`（可以实施 Neutralinojs 打包方案）
> 依据调研：[research-web-app-packaging-neutralino.md](../Research/research-web-app-packaging-neutralino.md)（路线 A：远程 URL 桌面壳）
> 关联历史：[step11-tinyjs-retirement.md](./step11-tinyjs-retirement.md) / [step29-tailscale-remote.md](./step29-tailscale-remote.md)

## 1. 结论

**路线 A 实现已完成并补充首次启动地址配置**：新增独立 `app/` 目录，使用 Neutralinojs v6.11.0（`neu` CLI v11.8.0）把 Working Plane Web 端封装为桌面独立窗口：

- **本地启动页 + 首次启动输入**：`resources/index.html` + `resources/js/launcher.js` 提供启动页。首次打开时显示服务端地址输入框（预填默认 Tailscale 地址），用户可输入不同的 Tailscale 链接与端口；点击「连接并进入」后通过 `Neutralino.net.get`（底层 `net.request`）探测可达性，成功后保存到 Neutralino storage（`storageLocation: system`）并跳转远程页面；
- **已保存地址自动连接与不可达重试**：再次打开自动读取已保存地址并探测；若服务端未启动、端口变化、Tailscale 未连接或返回 502，则停留在启动页，保留已保存地址并显示错误原因，可修改链接/端口重新连接（另有「恢复默认地址」与「仍然尝试直接打开」）；
- **最小 native 权限**：`enableServer: true` 仅用于提供本地启动页（回环随机端口 `port: 0`、`tokenSecurity: one-time`）；`enableNativeAPI: true` 仅放行 `nativeAllowList: ["storage.getData", "storage.setData", "net.request"]` 三个方法。最终加载的远程 Working Plane 页面被 Neutralino 禁止调用 native API，文件操作等外部能力继续依赖 WebView / 浏览器功能；
- **远程 URL 加载**：默认服务端地址配置在 `globalVariables.WORKING_PLANE_DEFAULT_URL`（沿用 `Stage/step29` 的 Tailscale 入口 `https://m1pro-32-512.tailb66df7.ts.net:8443/`）；如果用户未保存地址而点击默认连接，或输入自定义地址，均同源加载现有服务端页面；
- **前端 `src/` 与服务端 `server/` 零改动**：同源复用 `/graphql` HTTP、`/graphql` WebSocket 订阅、Cookie 会话、multipart 附件上传、附件读取/导出与 SPA 路由；未恢复 TinyJS 桌面桥、本地 RPC 或 localStorage 服务端回退；
- **失败兜底页**：`fallback.js` 通过 `modes.window.injectScript` 注入；远程页面加载失败（如服务端未启动时 Tailscale Serve 返回 502）且约 4 秒无应用 `#root` 内容时，显示当前地址、排查提示与「重新连接」按钮；通过 `data-wp-launcher="1"` 标记跳过本地启动页，不覆盖启动页；
- **其他**：`newWindowPolicy: "browser"` 外链走系统浏览器；`exitProcessOnClose: true`；`useSavedState: true`；`dataLocation/storageLocation: "system"` 写入系统应用数据目录（macOS `~/Library/Application Support/app.workingplane.desktop`）。

> 注意：本实现是「远程 URL 桌面壳」，不是离线单机应用；APP 运行需要能访问所配置的服务端（Tailscale tailnet / 内网 / 公网 HTTPS）。Windows / Linux 实机运行与下载、Local Files 等深度交互尚未在本机验证，见第 4 节。

## 2. 实现内容

| 路径 | 说明 |
| --- | --- |
| `app/neutralino.config.json` | Neutralino 配置：`applicationId: app.workingplane.desktop`、`version: 0.1.0`、`defaultMode: window`、`url: "/"`、`documentRoot: "/resources/"`、`port: 0`、`enableServer: true`、`enableNativeAPI: true`、`nativeAllowList: ["storage.getData","storage.setData","net.request"]`、`tokenSecurity: one-time`、`tryFallbackModes: true`、`dataLocation/storageLocation: system`、`globalVariables.WORKING_PLANE_DEFAULT_URL` 默认 Tailscale HTTPS 入口；window 尺寸 1440×900（min 1024×720、居中、可缩放）、`icon: /resources/icons/appIcon.png`、`newWindowPolicy: browser`、`injectScript: /resources/js/fallback.js`、`exitProcessOnClose: true`、`useSavedState: true`；`modes.chrome` 1440×900；CLI 锁定 `binaryVersion/clientVersion: 6.11.0`、`binaryName: working-plane`、`resourcesExclude: .*\\.DS_Store$` |
| `app/package.json` | 脚本：`update`（`neu update`）、`dev`（`neu run`）、`dev:chrome`（`neu run -- --mode=chrome`）、`build`（`neu build --release`）、`build:single`（`--release --embed-resources`）、`build:macos-bundle`（`--release --macos-bundle`）；不含 npm 依赖 |
| `app/resources/index.html` | 本地启动页（`data-wp-launcher="1"`）：服务端地址输入框（预填默认地址）、示例提示、状态/错误信息、`连接并进入` / `恢复默认地址` / 失败后 `仍然尝试直接打开`、连接进度显示 |
| `app/resources/js/launcher.js` | 启动页逻辑：规范化地址（`anchor` 解析，缺协议自动补 `https://`）、读取已保存地址（`storage.getData`）、`net.get` 探测（6s 超时，2xx/3xx 视为可达）、保存地址（`storage.setData`）、`location.replace` 跳转远程页面、启动页 `?edit=1` 强制显示编辑表单 |
| `app/resources/js/fallback.js` | 远程页面加载失败兜底页：4 秒后检测不到 `#root` 时替换为「无法连接 Working Plane 服务端」提示（当前 URL、启动命令 / tailscale serve / tailnet 提示、「重新连接」按钮）；启动页因 `data-wp-launcher="1"` 不被覆盖；提示用户重新打开应用回启动页修改地址/端口 |
| `app/resources/js/neutralino.js` | Neutralino 官方客户端库 v6.11.0（`neu update` 按 `cli.clientLibrary` 约定下载；仅启动页加载，远程页面不加载） |
| `app/resources/icons/appIcon.png` | 应用图标，复用仓库 `assets/icon2.png`（256×256 透明 PNG） |
| `app/.gitignore` | 忽略 `/bin`、`/dist`、`/.tmp`、`/.storage`、`/node_modules`、`/resources/js/neutralino.d.ts`、`*.log`（不提交 ~24MB 多平台二进制与构建产物） |
| `app/README.md` | 前置条件、运行 / 构建、首次打开与修改服务端地址、白屏排查、文件能力说明 |
| `README.md` | 「桌面 APP（Neutralinojs 壳，可选）」章节、`app/` 目录说明、文档索引（Step 42 + 调研报告） |

未改动：`src/`、`server/`、`package.json`、`pnpm-lock.yaml`、`dist/`、`dist-server/` 业务代码。

### 2.1 关键配置取舍

| 配置 | 值 | 原因 |
| --- | --- | --- |
| `url` / `documentRoot` | `/` / `/resources/` | 初始加载本地启动页；由启动页读取/保存服务端地址后再跳转远程 HTTPS 页面 |
| `enableServer` | `true` | 启动页需要 Neutralino 内置本地静态服务器（仅回环地址、随机端口 `port: 0`）；远程页面加载后仍同源使用 Working Plane 服务端 |
| `enableNativeAPI` + `nativeAllowList` | `true`；仅 `storage.getData`、`storage.setData`、`net.request` | 启动页需要读写地址与探测可达性；限制到最小 3 个方法。远程页面被框架禁止访问本地 WebSocket / native API；不授予文件系统、命令执行等能力 |
| `globalVariables.WORKING_PLANE_DEFAULT_URL` | `https://m1pro-32-512.tailb66df7.ts.net:8443/` | 首次打开预填的默认地址；用户可在启动页改为其他 Tailscale / 内网 / 公网 HTTPS 地址或本地调试地址 |
| `tokenSecurity` | `one-time` | 本地端口 token 只下发一次，降低被其他本地客户端复用的风险（开发模式 `--neu-dev-extension` 需要时由 CLI 处理） |
| `tryFallbackModes` | `true` | Windows 缺 WebView2 / 某模式初始化失败时依次回退 chrome / browser 模式 |
| `modes.chrome` | 保留 | 可选完整 Chromium 能力（FSA / 下载）；`pnpm run dev:chrome` 或运行时 `--mode=chrome` 启用 |
| `dataLocation` / `storageLocation` | `system` | 框架数据 / 存储写入系统应用数据目录（如 macOS `~/Library/Application Support/app.workingplane.desktop`），不写应用包目录；保存的地址在 `.storage/workingPlaneServerUrl.neustorage` |
| `newWindowPolicy` | `browser` | `MarkdownView` / `ReferencesPanel` 的 `target="_blank"` 外链用系统浏览器打开，不在内嵌 WebView 打开不可控外链 |
| `modes.window.injectScript` | `/resources/js/fallback.js` | 注入加载失败兜底脚本；只在远程页面没有 `#root` 时显示提示，启动页有 `data-wp-launcher="1"` 标记不会被覆盖 |
| `modes.window.injectGlobals` | 不设置（默认） | 实测显式设为 `true` 时 `neutralino.js` 连接会报 `NE_CL_IVCTOKN`；保持默认并由启动页正常加载 `/js/neutralino.js` 工作 |
| `cli.resourcesExclude` | `.*\\.DS_Store$` | 避免把 macOS Finder 生成的 `.DS_Store` 打进 `resources.neu` |
| `logging.writeToLogFile` | `false` | 日志输出到标准流（开发 / 终端可见），不生成 `neutralinojs.log` |
| `exitProcessOnClose` | `true` | 关闭窗口即退出桌面壳进程 |

> 说明：`cli.clientLibrary` 指向 `/resources/js/neutralino.js` 是为了满足 `neu update` 与 `neu build` 的 CLI 约定（`neu update` 的下载器会读取该字段决定下载 `.js` / `.mjs`，`neu build` 会把它打进资源包）。远程 Working Plane 页面不会加载该脚本，也不会调用 Neutralino 客户端库。

### 2.2 首次启动 / 不可达重试流程

1. 启动窗口加载本地 `/`（`resources/index.html` + `/js/launcher.js`），`Neutralino.init()` 后读取 `storage.getData('workingPlaneServerUrl')`；
2. **无保存记录（首次打开）**：显示输入表单，预填 `NL_WORKING_PLANE_DEFAULT_URL`，状态提示「首次使用：请确认服务端地址（含端口）后点击「连接并进入」」；用户输入 Tailscale 链接和端口（如 `https://host.ts.net:8443/`）→ 规范化/校验 → `net.get` 探测 → 成功后 `storage.setData` 保存并 `location.replace(url)`；
3. **有保存记录**：自动用保存的地址探测并跳转（不显示表单；探测期间显示「正在连接已保存的地址…」）；
4. **探测失败**（服务端未启动 / 端口变动 / Tailscale 未连接 / HTTP 502 等）：留在启动页，预填原保存地址，状态区显示具体错误（如 `HTTP error: Could not establish connection (NE_NW_HTTPERR)`），可编辑链接/端口后重新点击「连接并进入」，成功后覆盖保存新地址；也可点「恢复默认地址」或「仍然尝试直接打开」；
5. **远程页面内加载失败**：`fallback.js` 4 秒后显示提示与「重新连接」；提示用户退出并重新打开应用，回到启动页重新填写地址。

## 3. 验证记录

环境：macOS（darwin arm64，Node v26.15.1，pnpm 12.21.0，`neu` CLI v11.8.0 全局安装）；本地临时服务端使用隔离的 `WORKING_PLANE_ROOT` 与端口 `4310` / `4311`；生产服务在 `127.0.0.1:4100`（Tailscale Serve 8443 反代）。

| 验证项 | 命令 / 方法 | 结果 |
| --- | --- | --- |
| 配置合法 JSON 且关键字段正确 | `node -e "require('./app/neutralino.config.json')"` | 通过：`app.workingplane.desktop`、`url=/`、`enableServer=true`、`enableNativeAPI=true`、`nativeAllowList` 3 项、`binaryVersion=6.11.0` |
| 下载框架二进制与客户端库 | `cd app && neu update` | 通过：`app/bin/` 生成 7 个平台二进制；`resources/js/neutralino.js` 为 v6.11.0（17,712 字节） |
| 标准便携构建 | `cd app && pnpm run build`（= `neu build --release`） | 通过：`app/dist/working-plane/` 生成 linux x64 / arm64 / armhf、mac x64 / arm64 / universal、win x64 二进制 + `resources.neu`（约 28KB）+ `working-plane-release.zip`（约 7.7MB） |
| 资源包内容 | `npx @electron/asar list dist/working-plane/resources.neu` | 包含 `/neutralino.config.json`、`/resources/index.html`、`/resources/icons/appIcon.png`、`/resources/js/{launcher.js,fallback.js,neutralino.js}`；不含 `.DS_Store` |
| 单文件构建 | `cd app && pnpm run build:single` | 通过：各平台二进制嵌入资源，产物中不再有 `resources.neu` |
| macOS 最小 `.app` 包装 | `cd app && pnpm run build:macos-bundle` | 通过：macOS 二进制重命名为 `working-plane-mac_arm64.app` 等（Neutralino 文档所述最小包装，未做代码签名 / 公证） |
| 首次打开启动页（构建产物） | 清空 `~/Library/Application Support/app.workingplane.desktop/.storage` → 运行 `app/dist/working-plane/working-plane-mac_arm64` | 通过：窗口出现启动页，预填默认地址 `https://m1pro-32-512.tailb66df7.ts.net:8443/`，显示「首次使用：请确认服务端地址（含端口）后点击「连接并进入」」与两个按钮，输入框自动聚焦选中 |
| 首次连接默认地址（构建产物） | 在启动页直接回车（焦点在默认地址输入框） | 通过：探测成功→写入 `.storage/workingPlaneServerUrl.neustorage`（默认 Tailscale URL）→ 跳转远程 Working Plane 并加载主界面（今天视图），无兜底页、无白屏 |
| 输入自定义地址并保存 | 清空 `.storage` → 启动页输入 `http://127.0.0.1:4311/` 回车 | 通过：地址规范化/探测成功，`.storage` 内容变为 `http://127.0.0.1:4311/`，加载该地址登录页 |
| 再次打开自动连接已保存地址 | 保持 `.storage` 为保存的地址 → 重启 `neu run` | 通过：跳过输入表单自动探测并跳转远程页面（加载已保存地址） |
| 已保存地址不可达时重新输入 | 停止 `4311` 临时服务端 → 重启 `neu run`（`.storage` 仍为 `http://127.0.0.1:4311/`） | 通过：约 6 秒探测失败后停留在启动页，输入框预填 `http://127.0.0.1:4311/`，红色错误提示 `HTTP error: Could not establish connection (NE_NW_HTTPERR)`，出现「仍然尝试直接打开」；修改为 `http://127.0.0.1:4100/` 回车后保存并加载 Working Plane（更新 `.storage`） |
| 修复输入地址误报 | 首次测试修改地址时出现「地址格式不正确」 | 已定位并改用 `anchor` 元素解析（不依赖 `URL` 构造函数）并兼容全角/零宽空白；重测 `http://127.0.0.1:4100/` 保存、跳转正常 |
| fallback 不覆盖启动页 | 启动 `neu run` 启动页观察 >4 秒 | 通过：初次实现因启动页无 `#root` 被兜底页覆盖；已在启动页加 `data-wp-launcher="1"` 标记并在 `fallback.js` 中识别，复查启动页正常停留 |
| 已进入远程页后 502 兜底 | `neu run -- --url=https://m1pro-32-512.tailb66df7.ts.net:8443/` 且停止 4100 后端（HTTPS 返回 502） | 通过：约 4 秒后显示「无法连接 Working Plane 服务端」兜底卡片（当前 URL、启动命令 / tailscale serve / tailnet 提示、「重新连接」按钮；提示地址/端口变化时重新打开应用修改） |
| 后端启动后正常加载 | 启动 `127.0.0.1:4100` 生产服务 → `/health` ok、Tailscale HTTPS 200 → 启动页默认连接 | 通过：窗口加载 Working Plane 主界面，无兜底页、无白屏 |
| Git 忽略规则 | `git check-ignore -v app/bin/... app/dist/... app/resources/js/neutralino.d.ts app/.tmp` | 通过：均由 `app/.gitignore` 忽略，运行产物不入库 |
| 未在本轮验证 | Windows / Linux 实机运行；`chrome` 模式；登录后的完整交互、附件上传/下载、ZIP 导出、Local Files、剪贴板、外链；完全断网时远程页系统错误页 | 见第 4 节待评估边界 |

## 4. 评估与风险

| 项 | 评估 |
| --- | --- |
| 架构正确性 | 路线 A 把「桌面壳」与「B/S 服务端」解耦：启动页只负责地址配置/探测/持久化，之后与浏览器同源同协议加载服务端页面，GraphQL HTTP/WS、Cookie、multipart 上传、附件导出均不需要改服务端 / 前端；多用户协作保持服务端唯一数据源 |
| 体积 | 框架二进制单个约 2.3–3.0MB（mac universal 5.5MB），资源包约 28KB，全平台 release zip 约 7.7MB；不含系统 WebView 运行时（Windows WebView2 / Linux WebKitGTK 由系统提供） |
| 安全性 | 本地静态服务器只监听回环随机端口，`tokenSecurity: one-time`；`nativeAllowList` 仅 `storage.getData / storage.setData / net.request` 三项，供本地启动页读写地址和探测；远程页面被框架禁止调用 native API，无文件系统 / 命令执行授权；探测目标由本地用户输入，`net.request` 仅用于 GET 探测，注意不要输入不可信地址（该 API 在校验 TLS 后请求）；外链走系统浏览器；`tryFallbackModes` 已配置 |
| 首次启动 / 地址变更可用性 | 首次打开显示地址输入表单（预填默认），明确提示 Tailscale 链接和端口；端口或地址变化导致不可达时，启动页停留并显示错误，可直接改地址/端口重试；保存地址跨启动保留（`storageLocation: system`）。需要 `storage` 权限正常；若系统应用数据目录不可写会提示「保存地址失败」，仍可跳到远程页 |
| 已知边界 | 启动页探测的是地址根路径的 2xx/3xx；若自行加了鉴权网关返回 401/403/404 会被判不可达，可用「仍然尝试直接打开」或调整地址；完全断网 / Tailscale 未连接且已进入远程页时，WebView 可能显示系统错误页，需要退出重开回到启动页；`--url=` 调试参数会绕过启动页 |
| 默认 URL 指向 Tailscale | 默认地址仅在登录同一 tailnet 且本机（或可访问主机）Tailscale 在线、服务端 4100 进程在运行时可达；机器重启后需重新执行 `pnpm start:remote`。现可在启动页直接改为其他 HTTPS 地址，无需改配置重新打包；如需改默认值编辑 `globalVariables.WORKING_PLANE_DEFAULT_URL` |
| 系统 WebView 差异 | macOS 实测加载页面正常；WKWebView 无 File System Access API，Local Files 走 `webkitdirectory` 只读快照回退（UI 已有降级提示）。Windows WebView2 预计支持 FSA；Linux WebKitGTK 走回退。需要完整 FSA / 下载语义可用 `chrome` 模式，但依赖系统 Chrome / Chromium / Edge |
| 下载 / 保存与附件导出 | `AttachmentsPanel` 的 `<a download>` 与 ZIP 导出依赖 WebView 的下载处理；本轮未做点击交互验证，WKWebView / WebKitGTK 下可能不弹出保存框，需在目标平台实测；如不可用可改用 `chrome` 模式或系统浏览器中下载 |
| 登录态与偏好持久化 | 会话 Cookie 依赖 WKWebView / WebView2 自身数据存储和 Web 服务端域；不同服务端地址（主机/端口）不共享登录态；实测默认地址在重启后仍保持已登录，切换地址到 `127.0.0.1:4100` 后出现登录页属正常（不同源）。输入框还可能出现系统自动填充现象 |
| 分发 / 签名 / 更新 | `neu build --release` 产出跨平台二进制和 zip；正式分发仍需 macOS Developer ID 签名 / 公证、Windows 代码签名，可接社区 `neu builder`（NSIS / deb / AppImage / DMG）；由于远程页面不能调用 Neutralino `updater`，壳更新采用重新分发安装 / 替换产物，Web 前端更新随服务端自动生效 |
| 可逆性 / 边界 | 全部桌面壳配置独立在 `app/`，不污染前端、服务端与根依赖；若后续需离线单机 / 移动端，按调研报告另立路线 C / 移动方案评估，不影响现有 B/S 使用 |

## 5. 下一步（待确认 / 按需）

1. 在目标平台实机按调研报告 4.4 清单做交互验收（重点：下载 / ZIP 导出、Local Files、上传、剪贴板、外链），确认是否需要用 `chrome` 模式或后续换 Tauri 2 / Electron；
2. 如需对外分发：改 `globalVariables.WORKING_PLANE_DEFAULT_URL` 为固定生产域名，接入签名 / 公证与 `neu builder` 安装包；
3. 可选：为桌面壳增加 GitHub Actions 构建工作流；为明确需要移动端的场景单独评估 PWA / Tauri 2。

## 6. 复现验证命令

```bash
# 1) 安装 / 更新 Neutralino 二进制（仓库根目录）
cd app && pnpm run update

# 2) 构建（生成 app/dist/working-plane/ 与 working-plane-release.zip）
pnpm run build

# 3) 本地临时服务端（隔离数据目录，避免影响现有 .agentworkingplane）
TESTDIR=$(mktemp -d)
WORKING_PLANE_ROOT="$TESTDIR/root" WORKING_PLANE_DIST="$PWD/../dist" \
  NODE_ENV=production PORT=4310 HOST=127.0.0.1 node ../dist-server/index.mjs &

# 4) 启动桌面壳：首次打开在启动页输入 http://127.0.0.1:4310/ 后点击「连接并进入」
#    （调试也可用 neu run -- --url=http://127.0.0.1:4310/ 绕过启动页直接加载）
cd app && neu run
```

> 重置为首次打开状态：删除 `~/Library/Application Support/app.workingplane.desktop/.storage`（macOS）后重新启动。
