# Web 端直接打包为桌面 APP 可行性研究报告（Neutralinojs 方向）

> 日期：2026-12-27
> 对应任务：`3706a489-861d-458e-b96e-86283799a768`（直接打包 web 端为 APP）
> 参考：<https://neutralino.js.org>
> 目标：评估把 Working Plane（Apollo B/S 重构版）的 **Web 端直接打包为桌面 APP** 的可行性，要求「文件操作等外部操作依赖浏览器功能」；按任务要求本轮只产出可行性报告，**不实施**。
> 现状快照：仓库当前为纯 B/S Apollo 架构（React 19 + Apollo Client → Node Apollo Server + graphql-ws），单端口同时托管前端静态资源、`/graphql` HTTP 与 `/graphql` WebSocket（见 `docs/architecture.md`、`server/index.ts`）。本轮未创建 Neutralino 工程、未执行任何构建或安装。

## 1. 调研问题

1. Neutralinojs 是什么、怎样把 Web 端打包为桌面 APP？产物体积、运行时依赖、系统 WebView 要求分别是什么？
2. Working Plane 的「Web 端」实际包含哪些运行时依赖？在桌面壳里加载后，哪些能力可以零改动复用、哪些必须依赖服务端？
3. 「直接加载远程服务端页面」与「把前端 `dist/` 打进本地包再连接远程 GraphQL」两条路线是否都可行？对 Cookie 会话、WebSocket 订阅、multipart 上传、附件下载、SPA 路由各有什么影响？
4. 「文件操作等外部操作依赖浏览器功能」在桌面 WebView 中是否成立？现有项目 Local Files 页签使用的 File System Access API、`<input webkitdirectory>`、IndexedDB 句柄持久化、`FileSystemObserver` 在 Windows / macOS / Linux 的原生 WebView 中表现如何？
5. 与 Tauri、Electron、Wails、PWA、Capacitor 相比，Neutralinojs 是否是合适选择？推荐的分阶段最小实现和主要风险是什么？

## 2. 结论

### 2.1 总判断

**可行。推荐把桌面 APP 定义为「指向 Working Plane 服务端的轻量桌面 WebView 壳」，而不是把整套 B/S 前端 + 服务端塞进单机离线包。**

- **推荐路线 A（远程 URL 壳）**：用 Neutralinojs `window` 模式直接加载现有 HTTPS 服务地址（例如已部署的 Tailscale HTTPS 入口 `https://m1pro-32-512.tailb66df7.ts.net:8443/` 或自建域名），配置 `url` 为服务端根地址、`enableServer: false`、`enableNativeAPI: false`（不授予任何 native API）。前端业务代码、Node 服务端、GraphQL schema、Cookie 会话、WebSocket 订阅、multipart 附件上传、附件读取与导出路径都可以**零改动复用**。
- **APP 不是离线版**：页面与服务端同源，仍需要能访问 Working Plane 服务端（Tailscale tailnet、内网 / VPN 或公网 HTTPS）。多用户协作、权限、Agent、数据持久化仍全部在服务端，桌面壳只负责独立窗口、应用图标与启动方式。
- **不推荐现在做路线 B（本地 `dist/` + 远程 GraphQL）**：当前前端使用相对路径 `/graphql` 与 `window.location.host` 拼 WebSocket 地址；服务端没有 CORS 配置；会话 Cookie 为 `HttpOnly; SameSite=Lax; Path=/`（未设置 `Secure`）。把前端放到本地源（如 `http://127.0.0.1`）再跨源访问远程服务端，会被 CORS 与 SameSite 直接阻断；要改成可行需服务端新增 CORS + 凭据策略、`SameSite=None; Secure` Cookie、CSRF / 来源校验等，改动面大且扩大攻击面，不符合「直接打包」目标。
- **也不等于路线 C（单机自包含）**：若要无服务端运行，需要把 Node 服务端（Node.js ≥ 22.18）一起打包并在本机启动；Neutralinojs 不内嵌 Node 运行时，只能额外打包 Node 二进制或要求用户预装 Node，同时会退化为单机单用户实例，需另做同步方案。这不是「直接打包 Web 端」。
- **「文件操作等外部操作依赖浏览器功能」部分成立，但取决于系统 WebView 引擎**：
  - Windows 的 Neutralino `window` 模式使用 **WebView2（Chromium / Edge 内核）**，WebView2 已支持 File System Access API，Local Files 的目录句柄增强路径**大概率可用**（仍需 PoC 实测权限与 IndexedDB 句柄恢复）；
  - macOS 的 `window` 模式使用 **WKWebView（WebKit）**、Linux 使用 **WebKitGTK（WebKit）**，截至 2026-12 均未提供 `showDirectoryPicker / showOpenFilePicker`；现有 Local Files 会自动回退到 `<input type="file" webkitdirectory>` / 拖拽 `webkitGetAsEntry` 的**只读快照**，没有持久句柄与 `FileSystemObserver`；
  - 若 macOS / Linux 也必须完整使用 File System Access API，可改用 Neutralino 的 `chrome` 模式（调用系统已安装的 Chrome / Chromium / Edge），但前提是用户机器上有 Chromium 系浏览器。
- **Neutralino 的 native API 不参与本方案**：框架设计上**禁止远程 URL 页面连接本地 WebSocket / 使用 native API**；这正好满足「外部操作依赖浏览器能力」的要求，也让攻击面保持最小（无本地静态服务器、无文件系统授权、无命令执行授权）。不要为了读本地文件去启用 `filesystem.*` / `os.*`。
- **需在 PoC 中重点验证的不是业务逻辑，而是 WebView 差异项**：附件下载（`/attachments/:id?download=1` 与项目附件 ZIP 导出）、登录 Cookie 跨重启持久化、macOS/Linux 文件选择与拖拽、剪贴板写入、外链新窗口行为。若这些在目标平台不可用且不能接受降级，再考虑 Chrome 模式、Tauri 2 或 Electron。

### 2.2 判断矩阵

| 场景 | 可行性 | 说明 |
| --- | --- | --- |
| 桌面独立窗口打开现有 Working Plane（登录 / 任务 / 看板 / 聊天 / 项目页 / 实时订阅） | ✅ 高 | 路线 A：Neutralino `url` 指向现有 HTTPS 服务端，同源加载完整前端，零业务代码改动 |
| 多用户协作、任务可见性、Agent Token、MCP、权限 | ✅ 保持 | 数据与鉴权都在服务端；桌面 APP 只是每个用户自己的 WebView 壳，等价于浏览器客户端 |
| 附件上传（GraphQL multipart，25MB 上限） | ✅ 高 | 同源 `UploadHttpLink` + WebView 文件选择框；上传请求不跨源 |
| Local Files：Windows 上目录选择 / 句柄恢复 / 变更监听 | ✅ / ⚠️ | WebView2 是 Chromium 引擎，FSA 已支持；`showDirectoryPicker`、IndexedDB 句柄权限、`FileSystemObserver` 需在 WebView2 实测 |
| Local Files：macOS / Linux 上浏览本地目录 | ⚠️ 降级可行 | WKWebView / WebKitGTK 无 FSA picker；回退 `<input webkitdirectory>` 只读快照 + `webkitGetAsEntry` 拖拽，刷新后需重新选择，无持久句柄 / 监听 |
| 附件下载（`?download=1`）与项目附件 ZIP 导出 | ⚠️ 需 PoC | 取决于 WebView 是否实现下载；WKWebView / WebKitGTK 默认可能不弹保存对话框，WebView2 有下载体验；可考虑 `chrome` 模式或系统浏览器兜底 |
| 复制任务链接 / Token 到剪贴板 | ⚠️ 需 PoC | 代码用 `navigator.clipboard.writeText`，要求安全上下文且各 WebView 权限策略不同（远程 HTTPS 满足安全上下文） |
| 完全离线 / 单机无服务端运行 | ❌ 路线 A 不支持 | 需路线 C：打包 Node 服务端 + 数据目录 + 同步方案，是另一种产品形态，不属于本轮「直接打包 Web 端」 |
| iOS / Android 手机 APP | ❌ Neutralino 不支持 | Neutralino 仅桌面三平台（Linux / Windows / macOS，以及浏览器/Chrome 模式）；移动端另评 PWA / Tauri 2 / Capacitor |
| 应用签名、公证、安装包与自动更新 | ⚠️ 需额外工作 | Neutralino 提供预编译二进制与社区打包插件，但签名 / 公证 / 更新链路需自行接入；远程页面不能调用内置 `updater` API |

### 2.3 与参考链接（neutralino.js.org）的对应

参考站点主张：轻量（空应用未压缩约 2MB / 压缩约 0.5MB）、不内嵌 Chromium 与 Node、复用操作系统 WebView（如 Linux 的 WebKitGTK）、无编译器依赖、支持任意前端框架、自带静态服务器与 native API WebSocket 客户端库。对应到本项目：

| 参考站点能力 | 本项目适用性 |
| --- | --- |
| 轻量、复用系统 WebView、产物小 | ✅ 符合「直接打包」诉求；但「约 2MB」只指框架二进制与资源包，不含系统 WebView 运行时（Windows 需 WebView2 Runtime，Linux 需 WebKitGTK）与安装包增量 |
| 自带静态服务器 + WebSocket 原生 API | 路线 A 不需要：远程 URL 直接用服务端页面，可 `enableServer: false`、`enableNativeAPI: false`；远程页面本来也被框架禁止访问 native API |
| 支持任意前端框架 / HMR | 路线 A 不打包前端资源，前端仍由 Vite + Node 服务端托管与部署，开发体验不变 |
| 支持 Linux / Windows / macOS / Web / Chrome | ✅ 桌面三平台可打包；Web/Chrome 模式可作调试与能力兜底；❌ 无移动端 |
| 跨平台打包（`neu build`） | ✅ 一条命令产出各平台预编译二进制与 `resources.neu`；但签名、公证、安装器（社区 `neu builder`）与自动更新需另配 |

## 3. 方案对比

### 3.1 打包路线对比（针对 Working Plane）

| 路线 | 做法 | 前端 / 服务端改动 | 多用户 | 离线 | 文件能力 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| **A. 远程 URL 桌面壳（推荐）** | Neutralino `window` 加载远程 HTTPS 服务地址，`enableServer: false`、`enableNativeAPI: false` | 零改动（仅新增 `app/` 桌面工程配置与图标） | ✅ 保持 | ❌ 需联网访问服务端 | 与所选 WebView 引擎一致；Windows WebView2 可用 FSA，macOS/Linux 走现有 fallback | ✅ 首选最小可行方案 |
| B. 本地 `dist/` + 远程 GraphQL | 把前端构建产物打进 APP，本地页面请求远程服务端 | 服务端加 CORS + 凭据；Cookie 改 `SameSite=None; Secure`；前端改绝对 GraphQL / WS 地址；处理跨源 multipart 与 CSRF；改造附件 URL | ✅ 可保持 | ❌ | 本地源为 `http://127.0.0.1` 或自定义协议，安全上下文与下载行为更复杂 | ❌ 改动大、风险高，不推荐 |
| C. 本地 `dist/` + 本机 Node 服务端 | APP 内打包或启动 `dist-server/index.mjs` 子进程，窗口加载 `http://127.0.0.1:<port>/` | 需打包 Node 运行时（≥22.18）或要求预装 Node；管理数据目录、端口、进程生命周期；多用户需另接共享服务端 | ⚠️ 单机单用户，除非再指向共享服务端 | ✅ 单机可用 | 同浏览器 + 本机文件能力 | ⚠️ 不是「直接打包 Web 端」；仅在明确需要离线单机时单独立项 |
| D. PWA 安装 | 给现有站点补 `manifest.webmanifest`、图标、Service Worker，浏览器安装到桌面 / 手机 | 前端少量改动；服务端无需改 | ✅ 保持 | ⚠️ 壳可缓存，数据仍需联网 | Chromium 桌面 PWA 可完整使用 FSA / File Handling；Safari / Firefox 受限 | ✅ 可作为零打包成本补充（当前仓库没有 manifest / service worker） |
| E. Chrome 模式壳 | Neutralino `defaultMode: "chrome"` 或 `--mode=chrome`，用系统 Chrome/Chromium/Edge 打开 | 与 A 相同 | ✅ 保持 | ❌ | 完整 Chromium 文件 / 下载语义（依赖系统 Chrome） | ✅ 可选增强：给需要完整 FSA / 下载的 macOS / Linux 用户 |

### 3.2 桌面壳技术选型对比

| 维度 | Neutralinojs（v6.11.0，官方文档当前版本） | Tauri 2（搜索结果 2.13.0） | Electron | Wails（v3，对比资料提及 2026-10 发布） | PWA | Capacitor |
| --- | --- | --- | --- | --- | --- | --- |
| 引擎 | 系统 WebView：Windows WebView2 / macOS WKWebView / Linux WebKitGTK | 系统 WebView（wry：WebView2 / WKWebView / WebKitGTK） | 自带 Chromium + Node.js | 系统 WebView（Windows WebView2 / macOS WKWebView / Linux WebKitGTK） | 用户浏览器 | 移动端系统 WebView（iOS WKWebView / Android WebView） |
| 空应用体量（Elanis 对比仓库） | Windows x64 ≈2MB / macOS arm64 ≈2MB / Linux x64 ≈2MB | Windows ≈3MB / macOS arm64 ≈5MB / Linux ≈4MB | Windows ≈374MB / macOS ≈268MB / Linux ≈286MB | Windows ≈11MB / macOS ≈8MB / Linux ≈9MB | 无需打包 | 取决于原生工程与平台 |
| 构建工具链 | Node.js + `@neutralinojs/neu` CLI，预编译二进制，无编译器 | Rust 工具链 + 平台构建依赖（Xcode CLT / MSVC / WebKitGTK 等） | Node.js + Electron Forge / Builder | Go 工具链 + 平台依赖 | 无需打包，浏览器安装 | Xcode / Android Studio |
| 远程 URL 壳 | ✅ `url` 支持绝对 URL，`enableServer: false`；框架禁止远程页 native API | ✅ `WebviewUrl` 支持外部 http(s) URL；远程源 IPC 默认不注入，需显式能力配置 | ✅ `BrowserWindow.loadURL()`，最直接 | ✅ 支持外部 URL / 资源服务 | ✅ 直接打开站点安装 | ✅ 加载远程 URL（需允许导航配置） |
| 与「文件操作依赖浏览器」契合度 | ✅ 高：不授予 native API，行为完全由 WebView 决定 | ✅ 高：同样走系统 WebView，行为取决于引擎 | ✅ 一致 Chromium，下载 / FSA 行为跨平台统一 | ✅ 高 | ✅/⚠️ 移动端受限 | ⚠️ 移动端文件能力需插件 |
| 原生 / 系统集成（托盘、更新、下载钩子、菜单等） | 有基础 window / tray / updater / dialogs 等，但**远程 URL 页面不可用 native API**；下载行为依赖 WebView | 插件生态较丰富；可拦截下载；移动端 iOS / Android 稳定支持 | 最成熟：自动更新、签名、下载、系统集成 | 桌面为主，移动端实验性 | 受限（无桌面原生壳能力） | 移动原生插件丰富 |
| 移动端 | ❌ 不支持 | ✅ iOS / Android | ❌（需另配 Capacitor 等） | ⚠️ 实验性 | ✅ 可安装到主屏 | ✅ 主业 |
| 生态与维护信号 | GitHub 8.7k stars / 569 forks；105 open issues、49 open PRs；社区较小但持续发版（v6.11.0） | 大生态、活跃商业支持 | 最大生态 | Go 社区活跃 | 浏览器标准 | 中等 |
| 主要成本 | 系统 WebView 差异大；下载 / 签名 / 更新需自行补齐；无移动端 | 引入 Rust 与平台构建链；打包配置比 Neutralino 重；体积略大 | 包体与内存开销大；与「轻量」目标冲突 | 引入 Go；移动端不成熟 | 无桌面独立包 / 无法上架应用商店；iOS 文件能力受限 | 只适合移动端目标 |

**选型结论**：以「Web 端直接打包 + 轻量 + 依赖浏览器能力 + 不引入新后端语言」为目标，**Neutralinojs 最贴合，适合先做 PoC 与内部 / 个人桌面壳**。如果 PoC 发现下载 / 文件 / 签名 / 自动更新是硬需求，可升级为 **Tauri 2**（兼顾桌面与移动、下载与系统能力更完整，代价是 Rust 工具链）或 **Electron**（跨平台行为最一致、下载与更新最成熟，代价是约 100–300MB 包体与内存占用）。

## 4. 关键技术点

### 4.1 Neutralinojs 工作方式（官方文档要点）

- **架构**：单个 C++ 框架核心进程，内含 HTTP 静态资源服务与 WebSocket 路由；native API 通过本地 WebSocket 暴露给前端客户端库；页面渲染由操作系统 WebView 完成（Windows 使用 WebView2 —— 发布于 v6.2 的说明提到 WebView2，Linux 使用 `gtk-webkit2` / WebKitGTK；macOS 使用系统 WebKit / WKWebView）。
- **模式**：支持 `window`（原生窗口，默认）、`browser`（默认浏览器打开）、`chrome`（复用系统 Chrome/Chromium/Edge 并附加应用窗口参数）、`cloud`（后台服务）。`tryFallbackModes: true` 可在窗口初始化失败时依次回退（如缺 WebView2 时尝试 chrome / browser）。
- **打包与分发**：
  - `neu create <path>` 创建项目；`neu run` 本地运行（支持 `cli.frontendLibrary` 与前端 HMR）；`neu build` 一次生成各平台二进制（如 `*-mac_arm64`、`*-mac_universal`、`*-win_x64`、`*-linux_x64` 等）与 `resources.neu`（实为 ASAR 归档）；
  - `neu build --release` 生成便携 ZIP；`neu build --embed-resources`（需框架 ≥ v6.3）把资源嵌入二进制生成单文件可执行；`neu build --macos-bundle` 生成最小 macOS `.app` 包；
  - 社区插件 `@neutralinojs-contrib/builder` 提供 Windows NSIS、Linux `.deb` / AppImage、macOS DMG 打包（跨平台打包目标受限，如 macOS 宿主可生成除 AppImage 外的包）；另一社区项目 `hschneider/neutralino-build-scripts` 提供 `.app` / Linux / Windows 打包脚本；
  - 注意：预编译二进制由官方统一分发，官方建议留意其 [prebuilt binaries 安全策略](https://github.com/neutralinojs/neutralinojs/security/policy#prebuilt-binaries)；需要自行编译时可参考官方 framework developer guide（CMake + Ninja）。
- **配置项与本方案相关的关键字段**：
  - `url`：支持相对路径与绝对 URL（官方示例：`"url": "http://example.com"` 加载远程地址）；
  - `enableServer`：默认 `false`；「If you load a remote URL to the webview, you can set this option to false」；
  - `enableNativeAPI`：默认 `false`；不开启则没有任何 native API；
  - `port`：设为 `0` 使用随机可用端口（仅启用本地静态服务时需要）；
  - `tokenSecurity`：默认 `one-time`（推荐），防止其他本地客户端复用 token；`none` 仅兼容旧场景，官方明确警告使用 `os` / `filesystem` 等能力时绝不能设为 `none`；
  - `nativeAllowList` / `nativeBlockList`：按命名空间或方法粒度放行 / 禁用 native API；
  - `commandAllowList`（v6.10+）限制 `os.execCommand` / `os.spawnProcess` 可执行程序；`filesystemScopes`（v6.10+）把文件系统读写限制到白名单路径；两者本方案均无需开启（不授予对应 API）；
  - `modes.window.*`：`title / width / height / minWidth / minHeight / center / icon / resizable / fullScreen / alwaysOnTop / enableInspector / exitProcessOnClose / useSavedState / emitDropEvents / newWindowPolicy` 等；
  - `newWindowPolicy`（v6.8+）：`target="_blank"` 链接可设 `browser` 交给系统默认浏览器打开（`system` 保持平台 WebView 默认；`custom` 触发 `newWindowRequest` 事件）；
  - `dataLocation` / `storageLocation`：`app`（默认，应用目录）或 `system`（系统应用数据目录）；用于框架数据文件与 `.neustorage`；
  - `modes.window.webviewArgs`：向 WebView2 传附加参数；`injectGlobals / injectClientLibrary / injectScript` 仅本地资源场景使用，远程 URL 壳无需客户端库。
- **安全模型**：
  - 本地端口用一次性 token（OTT）保护；官方文档明确：**框架在 window / browser / chrome 模式下阻止来自远程 URL 的 WebSocket 连接**，且**远程页面不启用 native API**；
  - 因此路线 A 天然把 native 能力关闭：即使远程页面被 XSS 注入，也无法读写本机文件或执行命令；本地静态服务器也可通过 `enableServer: false` 完全关闭，不监听本地端口；
  - 仍应保证加载地址为可信 HTTPS、固定入口、不加载任意用户输入 URL；外链用 `newWindowPolicy: "browser"` 交给系统浏览器。

### 4.2 路线 A 为什么可以零改动复用（仓库现状证据）

| 现有机制 | 仓库位置 | 桌面壳加载远程 URL 后 |
| --- | --- | --- |
| 单端口托管前端 + SPA fallback | `server/index.ts`：`handleStaticRequest` 读取 `dist/`，带扩展名缺失返回 404，无扩展名回退 `index.html`；`build:web` 用 `vite build --base=/` | 窗口直接加载服务端根地址即可，TanStack Router history 深链有服务端 fallback 支持 |
| GraphQL HTTP 走相对路径 `/graphql` | `src/apollo/client.ts`：`UploadHttpLink({ uri: '/graphql', headers: { 'Apollo-Require-Preflight': 'true' } })` | 页面源就是服务端源，请求同源，无需 CORS；multipart 上传（`apollo-upload-client`）照常工作 |
| WebSocket 订阅 | `src/apollo/client.ts`：`ws(s)://${window.location.host}/graphql`；服务端 `server/index.ts` 用 `WebSocketServer` + `graphql-ws` 挂在同一 HTTP server | 远程 HTTPS 页面使用 `wss://<host>/graphql`，同源同端口，Cookie 自动随 Upgrade 请求发送 |
| 会话 Cookie | `server/auth.ts`：`wp_session=...; HttpOnly; SameSite=Lax; Path=/; Max-Age=...`；`wp_workspace` 同理 | 顶层同源 HTTPS 页面下按浏览器常规规则发送；首次登录写入 WebView Cookie 存储（跨重启是否保留需 PoC） |
| 附件读取 / 下载 / ZIP 导出 | `server/index.ts` 的 `/attachments/:id` 鉴权读取（`GET`，支持 `?download=1`）、`/projects/:id/attachments/export`；前端 `src/components/project/AttachmentsPanel.tsx` 用 `<a href={attachment.downloadUrl} download={filename}>` | 同源 GET + Cookie 鉴权；**关键风险是 WebView 是否处理下载 / 保存对话框**（见 4.4） |
| 附件上传 | `src/shared/attachmentApi.ts`（`MAX_ATTACHMENT_SIZE = 25MB`）、`src/api/attachments.ts`、`src/components/project/AttachmentsPanel.tsx` 的 `<input type="file" multiple>` + 拖拽；`server/attachments.ts` 保存 | 同源上传；文件选择框与拖拽由 WebView 提供 |
| 远程 HTTPS 入口已存在 | `Stage/step29-tailscale-remote.md`：`https://m1pro-32-512.tailb66df7.ts.net:8443/` → `127.0.0.1:4100`，仅 tailnet；`pnpm start:remote` 监听回环 | 可直接作为 PoC 的远程入口；要求客户端登录同一 Tailscale 账号；证书为 Tailscale Serve 的公共受信证书 |
| 无 PWA 配置 | `index.html` 只有 title / viewport / `#root` / `main.tsx`；仓库搜索无 `manifest`、`serviceWorker`、`PWA` | 说明 PWA 需要另加文件；也说明当前没有现成安装式 Web App 壳 |
| 服务端无 CORS 配置 | `server/index.ts` 仅返回静态资源与 GraphQL / 附件响应；仓库搜索无 `Access-Control-Allow-Origin` | 路线 B（本地前端跨源访问远程服务端）不能零改动落地 |
| 桌面端历史 | `Stage/step11-tinyjs-retirement.md`：旧 TinyJS 桌面后端、`window.tiny.api` 桥、本地 MCP 状态面板等已移除，统一为 B/S GraphQL | 本次桌面化不应恢复 TinyJS / 本地 RPC / `localStorage` 服务端回退；只做独立窗口壳，业务仍走 GraphQL |

> 补充：当前 `dist/` 下构建产物与 `dist-server/index.mjs` 已存在（README 说明 `pnpm build` 产出），本地生产服务可用 `pnpm start` / `pnpm start:remote` 启动；桌面壳本身不需要重新构建前端，只要服务端页面可访问即可。

### 4.3 「文件操作依赖浏览器功能」在 WebView 中的边界

项目现有 Local Files 能力（`Stage/step32-local-files-panel.md`、`Stage/step33-local-files-phase2.md`、`Research/research-web-local-file-access.md`）：

- `src/lib/localFiles.ts`：`supportsDirectoryPicker()`（安全上下文 + `showDirectoryPicker`）、`showReadDirectoryPicker()`、递归枚举目录句柄、`collectFilesFromFileList()`（`webkitRelativePath` 快照）、`collectFilesFromDropEntries()`（`webkitGetAsEntry` 分页递归）、`queryDirectoryPermission()` / `requestDirectoryPermission()`、`supportsFileSystemObserver()` / `createFileSystemObserver()`；
- `src/lib/localHandleStore.ts`：把目录句柄结构化克隆存入 IndexedDB（按项目记住最近一个文件夹）；
- `src/components/project/LocalFilesPanel.tsx`：优先句柄路径；不可用时降级 `<input type="file" webkitdirectory multiple>` 与拖拽；导入前计算 SHA-256 与已有同类附件去重；Markdown 用 `MarkdownView` 预览、文本用 `<pre>`。

桌面 WebView 下的对应关系：

| 运行环境 | WebView 引擎 | `showDirectoryPicker` / `showOpenFilePicker` | `<input type="file">` / `webkitdirectory` | 拖拽文件 / 目录（`getAsFileSystemHandle` / `webkitGetAsEntry`） | IndexedDB 句柄持久化 + 权限恢复 | `FileSystemObserver` | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Windows `window` 模式 | WebView2（Chromium / Edge） | ✅ 支持（WebView2 已支持 File System Access API；宿主向页面传句柄的稳定 API 自 v1.0.2651.64 起） | ✅ 支持 | ✅ 预计支持（按 Chromium 行为，需实测） | ⚠️ 需实测 WebView2 权限提示与持久授权 | ⚠️ 取决于 WebView2 对应 Chromium 版本（Chrome 133+ 才有），需实测 | **大概率完整可用** |
| macOS `window` 模式 | WKWebView（WebKit） | ❌ 不支持（与 Safari / 先前调研一致） | ✅ 可用（原生文件选择框） | ✅ `webkitGetAsEntry` 经典路径可用（拖拽目录为只读快照） | ❌ 无目录句柄 | ❌ | **降级为只读快照 fallback，与 Safari 类似** |
| Linux `window` 模式 | WebKitGTK（WebKit） | ❌ 不支持 | ✅ 可用（依赖 GTK 文件选择器 / xdg portal） | ✅ 经典 Entry 路径预计可用（需实测） | ❌ | ❌ | **降级为只读快照 fallback**；系统需安装 WebKitGTK 等依赖 |
| 任意平台 `chrome` 模式 | 系统 Chrome / Chromium / Edge | ✅ 支持 | ✅ 支持 | ✅ 支持 | ✅ 支持（Chrome 122+「Allow on every visit」；安装为 PWA 默认持久） | ⚠️ 需 Chrome / Edge 133+ 桌面版 | **完整 Chromium 能力，但依赖系统装有 Chrome 系浏览器** |
| 系统浏览器（普通 Web） | Chrome / Edge 桌面 | ✅ | ✅ | ✅ | ✅ | ✅ | 现有体验基线；Firefox / Safari 仅只读快照 |

关键说明：

- **安全上下文**：File System Access API 需要 HTTPS（或 `localhost`）。路线 A 使用 Tailscale / 公网 HTTPS，满足 `window.isSecureContext === true`；若改为内网明文 HTTP，则 Chromium 的 picker 也会失效，只剩基线 fallback。
- **Neutralino native API 不补位**：远程 URL 页面无法调用 `filesystem.*` / `os.*`；若强行改成「本地打包页面 + 开启 native API + `nativeAllowList` + `filesystemScopes`」，就需要维护一套仅桌面可用的文件访问分支，与本任务「文件操作等外部操作依赖浏览器功能」的约束相悖，也引入额外安全审查与权限配置成本。建议坚持只用浏览器 / WebView 能力。
- **平台建议**：若团队主要在 macOS 开发办公、同时需要完整 Local Files 增强（目录句柄记忆、变更监听），优先评估 `chrome` 模式或在 macOS 用 Tauri / Electron 壳；若只要求「选目录 + 读 Markdown + 导入」，macOS WKWebView 的 fallback 已能完成主要流程（只读快照、刷新后重选，UI 已有降级提示）。

### 4.4 需在 PoC 中优先验证的 WebView 差异点

1. **附件下载与保存**：`/attachments/:id?download=1`、`/projects/:id/attachments/export`（ZIP）能否触发保存对话框并写入用户选择的路径？WKWebView / WebKitGTK 的系统 WebView 通常需要宿主实现下载回调，Neutralino 当前文档未见内置下载管理 API；若不能下载，需要：(a) 这些操作改用系统浏览器（但浏览器没有 APP 的登录 Cookie，需在浏览器重新登录）；(b) 改用 `chrome` 模式；(c) 换 Tauri / Electron（下载处理更完整）。
2. **登录态持久化**：关闭并重启 APP 后 `wp_session`、`wp_workspace` Cookie 与 `localStorage`（主题 / 语言 / 页签顺序 / 本地 UI 偏好）是否保留？WebView 数据目录在哪（`dataLocation: "system"` 时位于系统应用数据目录）；不被保留则每次重启都要重新登录。
3. **Local Files 全链路**：在 WebView 内验证 `<input type="file" webkitdirectory>`、拖拽目录、Markdown 预览、导入去重（Web Crypto SHA-256 需要安全上下文）与 `uploadAttachment` multipart 上传；Windows 额外验证 `showDirectoryPicker`、IndexedDB 句柄恢复与 `FileSystemObserver`。
4. **剪贴板**：`navigator.clipboard.writeText`（任务链接、Agent Token、实例临时密码、URI 复制等入口）在各 WebView 中是否可用，是否需要用户手势或权限提示。
5. **外链与 `_blank`**：`MarkdownView` 与 `ReferencesPanel` 的 `target="_blank"` 链接在 `newWindowPolicy: "browser"` 下是否交给系统默认浏览器；不要在内嵌 WebView 中打开不可控外链。
6. **大文件 / 长连接**：25MB 附件上传、较长时间运行的 WebSocket 订阅在后台 / 休眠恢复后是否自动重连（前端已有 `retryAttempts: Infinity` 与重连事件）、多窗口同时打开是否互不影响。
7. **TLS 与网络**：Tailscale `ts.net` 证书在系统 WebView 是否受信；若启动时服务端不可达，窗口显示什么错误状态、是否能重新加载；是否需要「离线 / 无法连接」的本地提示页（可作为 Phase 2 体验优化）。
8. **自启动 / 单实例 / 系统托盘**：当前最小方案不启用 native API，因此不提供托盘 / 开机自启 / 单实例 / 原生菜单；如后续需要，需重新评估启用本地页面与 `nativeAllowList` 的成本。

### 4.5 参考配置骨架（仅示意，本轮未创建文件）

若进入 PoC，可新建独立目录（例如 `app/`，不污染 `src/` 与 `server/`），只保留 Neutralino 配置、图标与打包脚本。示意配置（字段以官方 schema 与实际 CLI 版本为准）：

```json
{
  "applicationId": "app.workingplane.desktop",
  "version": "0.1.0",
  "defaultMode": "window",
  "url": "https://<working-plane-host>/",
  "port": 0,
  "enableServer": false,
  "enableNativeAPI": false,
  "tokenSecurity": "one-time",
  "dataLocation": "system",
  "storageLocation": "system",
  "modes": {
    "window": {
      "title": "Working Plane",
      "width": 1440,
      "height": 900,
      "minWidth": 1024,
      "minHeight": 720,
      "center": true,
      "resizable": true,
      "icon": "/resources/icons/appIcon.png",
      "newWindowPolicy": "browser",
      "exitProcessOnClose": true,
      "useSavedState": true
    }
  },
  "cli": {
    "binaryName": "working-plane",
    "resourcesPath": "/resources/"
  }
}
```

说明：

- `url` 含 `https://` 且指向现有服务端根路径；Tailscale 地址需客户端先登录同一 tailnet。桌面壳内不提供「修改服务器地址」的远程页面控件（远程页面无法读写本地配置）；如需多环境切换，可在构建时按环境生成配置，或后续加一个不含 native API 的本地入口页读取随包配置后跳转。
- `enableServer: false` + `enableNativeAPI: false`：不启动本地静态服务器 / 不监听端口，不注入 native 能力；无需 `nativeAllowList`、`filesystemScopes`、`commandAllowList`。
- 无需引入 `@neutralinojs/lib` 或修改 `index.html`；现有前端不依赖 Neutralino 全局变量。
- 若某平台改用 `chrome` 模式：`defaultMode` 改为 `chrome`（或启动参数 `--mode=chrome`），并可配 `modes.chrome.width / height`，由 Neutralino 调用已安装 Chrome/Chromium/Edge。

## 5. 对 Working Plane 的落地建议（分阶段，均待确认后实施）

### Phase 0：最小 PoC（建议 0.5–1 天，先验证再决定）

1. 在仓库新建独立 `app/` 目录，安装 `@neutralinojs/neu`（或 `npx @neutralinojs/neu`），按 4.5 配置指向现有 HTTPS 服务端（可先本机 `https://m1pro-32-512.tailb66df7.ts.net:8443/`，或临时用 `pnpm start:remote` + 本地 HTTPS / 本机 `http://127.0.0.1:4100` 做功能快测，但注意 `localhost` 也是安全上下文）。
2. 在 macOS（当前开发机）执行 `neu run` / `neu build --release` / `neu build --macos-bundle`，按 4.4 清单验证：登录、任务 CRUD、看板、实时同步（两个客户端 / 两个用户）、附件上传、附件下载、ZIP 导出、Local Files（预期 fallback）、剪贴板、外链、重启后登录态。
3. 在 Windows（WebView2）与 Linux（WebKitGTK，如有条件）做同样验证；Windows 重点确认 `showDirectoryPicker` 与下载，macOS/Linux 重点确认 fallback 是否满足使用需求。
4. 记录各平台结果；若阻塞项（如下载 / 上传 / 登录态）不可接受，按第 3.2 节候选切换（`chrome` 模式 → Tauri 2 → Electron）。

### Phase 1：可用的个人 / 团队桌面壳（PoC 通过后）

- 固化 `app/` 配置、应用图标、窗口标题与默认尺寸；`neu build --release` 或 `--macos-bundle` 产出 macOS 包；Windows / Linux 可用 CI 或对应宿主构建（`neu build` 可跨平台产出预编译二进制，但打包为安装器 / 签名需对应工具链）。
- 文档化前置条件：需能访问服务端（Tailscale / HTTPS），不支持离线；macOS / Linux 上 Local Files 为只读快照 fallback（或在文档中建议使用 `chrome` 模式）。
- **不修改** `server/` 与 `src/` 业务代码；不恢复 TinyJS 桌面桥 / 本地 RPC / localStorage 服务端回退（见 Step 11 结论）。

### Phase 2：可选增强（按需求选择，不默认做）

- 服务器地址可配置：构建时按环境注入配置，或本地无 native API 入口页 + 随包 `config.json`。
- 为 macOS / Linux 提供 `chrome` 模式 profile（完整 FSA / 下载），文档说明需系统 Chrome 系浏览器；保留 `window` 模式作默认无依赖方案。
- 用 `neu builder`（NSIS / deb / AppImage / DMG）产出安装器；补 macOS 公证 / Windows 代码签名；评估通过 `chrome` 模式或系统包管理器分发更新（远程 URL 页面无法使用 Neutralino `updater`）。
- 评估 PWA manifest + 图标作为「零安装 + 移动端可访问」补充；若明确需要 iOS / Android 原生 APP，另立任务评估 Tauri 2 / Capacitor，Neutralino 不作为移动端方案。

### 建议先确认的决策点

1. 目标平台：仅 macOS，还是需要 Windows / Linux？是否需要移动端？
2. 是否接受「APP 需联网访问 Working Plane 服务端」？是否有离线单机需求（若有，需另立项评估路线 C）？
3. macOS / Linux 的 Local Files 是否可以接受只读快照 fallback？若必须完整目录句柄 / 监听，是否接受 `chrome` 模式依赖或改用 Tauri / Electron？
4. 分发要求：仅个人本机使用（`--macos-bundle` 即可），还是需要安装器、代码签名、公证、自动更新？

## 6. 证据与来源

### 6.1 任务与参考

- 任务卡 `3706a489-861d-458e-b96e-86283799a768`（`.agentworkingplane/tasks.json`）：标题「直接打包web端为APP」，notes「参考：<https://neutralino.js.org>；目的：web 直接打包，文件操作等外部操作依赖浏览器功能；实现：提出可行性研究报告，现在不要实施」。
- 参考站点：<https://neutralino.js.org>

### 6.2 Neutralinojs 官方文档（2026-12-27 抓取）

- 首页 <https://neutralino.js.org>：轻量（未压缩约 2MB / 压缩约 0.5MB）、不内嵌 Chromium 与 Node、复用系统 WebView（Linux 示例 `gtk-webkit2`）、无需编译器、内置静态服务器与 WebSocket 客户端库、支持 Linux / Windows / macOS / Web / Chrome。
- 介绍 <https://neutralino.js.org/docs/>：预编译 x64 及 Linux ARM（armhf / arm64，v4.6+）、macOS ARM64（v4.10+）二进制；支持扩展 IPC 与子进程 IPC。
- 模式 <https://neutralino.js.org/docs/configuration/modes>：`window / browser / cloud / chrome` 四种模式；chrome 模式使用预装 Chrome / Chromium / Edge 并带一组应用化命令行参数。
- 配置 <https://neutralino.js.org/docs/configuration/neutralino.config.json>：`url` 支持绝对远程 URL；`enableServer` 默认为 `false`，加载远程 URL 时可设为 `false`；`enableNativeAPI` 默认 `false`；`port` 可为 0；`tokenSecurity` 默认 `one-time` 并警告 `os` / `filesystem` 场景禁用 `none`；`nativeAllowList` / `nativeBlockList` / `commandAllowList`（v6.10+）/ `filesystemScopes`（v6.10+）/ `systemEnvs`；`dataLocation` / `storageLocation`；`tryFallbackModes`；Window 模式 `title / width / height / minWidth / minHeight / center / icon / resizable / enableInspector / exitProcessOnClose / useSavedState / newWindowPolicy / emitDropEvents / webviewArgs` 等；CLI 配置 `binaryName / resourcesPath / resourcesExclude / frontendLibrary` 等。
- 安全 <https://neutralino.js.org/docs/contributing/security>：本地端口使用一次性 token（OTT）认证；框架在 window / browser / chrome 模式下阻止来自远程 URL 的 WebSocket 连接；远程页面不启用 native API；提供 native API 权限矩阵。
- 架构 <https://neutralino.js.org/docs/contributing/architecture>：C++ 框架核心 = 路由（HTTP 资源 + WebSocket native API）+ 客户端库；WebView 由平台提供，不属于核心框架。
- CLI <https://neutralino.js.org/docs/cli/neu-cli>：`neu create`、`neu run`、`neu build --release`、`--embed-resources`、`--macos-bundle`、`neu update`、插件机制。
- 分发 <https://neutralino.js.org/docs/distribution/overview>：`neu build` 产出各平台二进制与 `resources.neu`（ASAR 格式）；`--embed-resources`（v6.3+，基于 `postject`）；社区 `neu builder` 支持 Windows NSIS、Linux `.deb` / AppImage、macOS DMG 及其宿主平台兼容表；`neutralino-build-scripts` 社区脚本。
- 前端框架集成 <https://neutralino.js.org/docs/getting-started/using-frontend-libraries>：React 模板与 `@neutralinojs/lib` 初始化、`injectGlobals` / `injectClientLibrary`、`cli.frontendLibrary` HMR 与 `neu build` 前自动执行 `buildCommand`（路线 A 不需要这些步骤）。
- 框架发布说明 <https://neutralino.js.org/docs/release-notes/framework>：当前文档列出的最新版本为 v6.11.0（新增 `tryFallbackModes`、`logging.format`、`filesystem.getOpenedFiles` 等）；v6.10.0 新增 `commandAllowList` / `filesystemScopes` / `systemEnvs`；v6.9.0 新增 `net` API；v6.8.0 新增 `newWindowPolicy` 与拖放文件事件；v6.3.0 新增单文件嵌入资源模式；v6.2.0 提到 WebView2 初始化失败提示与 `webviewArgs`；v5.6.0 新增 `server.mount`（替代 `file://`）。
- GitHub 仓库 <https://github.com/neutralinojs/neutralinojs>：8.7k stars、569 forks、105 open issues、49 open PRs；MIT 许可（含 webview/webview、websocketpp、cpp-httplib、nlohmann/json 等第三方库）；搜索结果显示最新 release 为 v6.11.0。

### 6.3 浏览器 / WebView 与同类框架证据

- 既有调研 `.agentworkingplane/Research/research-web-local-file-access.md`：File System Access API 仅 Chromium 桌面 / Android 等支持，Firefox / Safari 不支持 `showOpenFilePicker / showDirectoryPicker`；`<input webkitdirectory>` 全主流可用但为只读快照；handle 可存 IndexedDB，Chrome 122+ 提供「Allow on every visit」；`FileSystemObserver` 仅桌面 Chrome / Edge 133+。
- 既有实现记录 `.agentworkingplane/Stage/step32-local-files-panel.md`、`.agentworkingplane/Stage/step33-local-files-phase2.md`：Local Files 面板与 Phase 2（IndexedDB 句柄持久化、权限恢复、`FileSystemObserver` 变更提示、拖拽目录、SHA-256 去重）。
- WebView2 反馈 <https://github.com/MicrosoftEdge/WebView2Feedback/issues/3706>：讨论确认 WebView2 中 File System Access API 已可用（2023-08 提出、2024-04 实验 API、2024-08 随稳定版 SDK v1.0.2651.64 提供宿主向 WebView 传句柄的 API）；WebView2 使用用户数据目录保存 Cookie、权限与缓存（Microsoft Learn 文档搜索结果）。
- Elanis 对比仓库 <https://github.com/Elanis/web-to-desktop-framework-comparison>：空应用构建体积（Windows x64：Electron ≈374MB、Tauri ≈3MB、Wails ≈11MB、Neutralino ≈2MB；macOS arm64：Electron ≈268MB、Tauri ≈5MB、Wails ≈8MB、Neutralino ≈2MB；Linux x64：Electron ≈286MB、Tauri ≈4MB、Wails ≈9MB、Neutralino ≈2MB）。
- Tauri 配置文档 <https://v2.tauri.app/reference/config/>：`WebviewUrl` 支持外部 http(s) URL；远程源 IPC 需通过 capability 显式配置（另见 Tauri issue #5088 与 capability 文档搜索结果）。
- Wails / 第三方对比（搜索结果，二手资料）：Wails v3.0.0 发布说明提及桌面 + 移动实验性支持、Linux GTK4 + WebKitGTK 6.0；不同博客对内存 / 体积的测法不一致，本报告仅采用 Elanis 构建体积数据，未对内存做结论。

### 6.4 仓库现状证据（Working Plane Apollo）

- `README.md`：特性列表（GraphQL API、多用户 Cookie 会话、多工作区、GraphQL Subscriptions、Agent MCP、部署单端口）；生产构建 `pnpm build` → `dist/` + `dist-server/index.mjs`；`pnpm start` 单端口。
- `docs/architecture.md`：运行时拓扑（Browser → `POST /graphql` / WS `/graphql` / GET 静态资源 → 单端口 Node 服务）；存储与权限说明。
- `server/index.ts`：Apollo Server + `graphql-ws` + `WebSocketServer({ server: httpServer, path: '/graphql' })`；`handleStaticRequest` 静态托管与 SPA 回退；`/attachments/:id`、项目附件导出、`/health`。
- `server/auth.ts`：`wp_session` / `wp_workspace` Cookie 写入为 `HttpOnly; SameSite=Lax; Path=/; Max-Age=...`；会话由 Token 哈希索引。
- `src/apollo/client.ts`：`/graphql` 相对路径 HTTP + `ws(s)://${window.location.host}/graphql` WebSocket；`apollo-upload-client` multipart 上传；`retryAttempts: Infinity` 重连。
- `index.html`：仅基础 HTML 壳，无 manifest / service worker；仓库搜索未发现 CORS 响应头配置。
- `Stage/step29-tailscale-remote.md`：Tailscale Serve HTTPS 入口与生产服务（`HOST=127.0.0.1 PORT=4100`，`https://m1pro-32-512.tailb66df7.ts.net:8443/`，tailnet only）。
- `Stage/step11-tinyjs-retirement.md`：桌面 TinyJS 桥、`window.tiny.api`、常驻 Agent / 本地 MCP 状态面板等已退场，统一为 B/S GraphQL；保留的 `localStorage` 仅用于客户端 UI 偏好。
- `Stage/step32-local-files-panel.md` / `step33-local-files-phase2.md` / `Research/research-web-local-file-access.md`：Local Files 功能与浏览器能力边界。
- `vite.config.ts`：开发服务器代理 `/graphql`（`ws: true`）、`/attachments` 与附件导出到 `127.0.0.1:4000`；`allowedHosts: ['.ts.net']`。
- 本轮额外检查：`src/` 中 `navigator.clipboard.writeText` 用于任务链接 / Agent Token / URI / 临时密码复制；`src/components/project/AttachmentsPanel.tsx` 使用 `<a href={downloadUrl} download>` 触发附件下载；`src/components/MarkdownView.tsx`、`ReferencesPanel.tsx` 用 `target="_blank"` 打开外部链接。

## 7. 待验证事项

1. **目标平台矩阵**：实际用户使用 macOS / Windows / Linux 的哪些版本？Windows 是否都已安装 WebView2 Runtime（Win11 一般预装，Win10 需确认）；Linux 目标发行版是否具备 WebKitGTK 与托盘依赖。
2. **下载能力（最高优先级）**：Neutralino WebView 对 `/attachments/:id?download=1` 与 ZIP 导出下载的实际行为；若仅 `chrome` 模式 / WebView2 可用，macOS / Linux 用户是否可接受切系统浏览器或 Chrome 模式。
3. **登录态与 UI 偏好持久化**：WebView 重启后 Cookie（`wp_session` / `wp_workspace`）、`localStorage`、IndexedDB（Local Files 句柄）是否保留；`dataLocation: "system"` 下的实际数据目录位置与清理行为。
4. **File System Access API 在 WebView2 的真实表现**：`showDirectoryPicker({ mode: 'read' })`、IndexedDB 句柄权限 `queryPermission / requestPermission`、`FileSystemObserver` 是否可用与对应 WebView2 / Chromium 版本要求。
5. **macOS / Linux fallback 体验**：`<input type="file" webkitdirectory>`、拖拽 `webkitGetAsEntry`、File 文本预览、Web Crypto SHA-256 去重、上传是否全部正常；大目录 2000 文件上限与性能。
6. **剪贴板与权限**：各 WebView 对 `navigator.clipboard.writeText` 的支持与是否需用户手势；若不可用需评估回退（如 `document.execCommand('copy')` 或原生 clipboard API —— 后者需要本地页面与 nativeAllowList，不建议）。
7. **Tailscale / TLS**：客户端 WebView 对 `*.ts.net` 证书的信任；未连接 tailnet 时的页面错误与重试体验；是否需要 `chrome` 模式 fallback。
8. **打包与分发链路**：`neu build --release`、`--embed-resources`、`--macos-bundle` 实际产物；社区 `neu builder` 生成 NSIS / deb / AppImage / DMG 的可用性；macOS 公证、Windows 签名要求与成本。
9. **Neutralino 版本与维护风险**：当前最新 v6.11.0（GitHub 105 open issues、49 open PRs，社区规模小于 Tauri / Electron）；下载 / 远程 URL 等特性以实测为准，需锁定版本并记录升级回归项。
10. **本报告未做真实构建与交互验证**：以上配置骨架、命令与 WebView 能力均来自官方文档与仓库静态检查，结论为「可行，建议先做 Phase 0 PoC」，落地前必须在真实 macOS / Windows / Linux 机器上验证。

## 8. 建议下一步

按仓库约定「每一步实现完，需等同意再进行下一步」：

1. **本轮已完成**：可行性研究报告（本文件，位于 `.agentworkingplane/Research/`，未实施任何打包或代码改动）。
2. **等待你确认**：第 5 节末尾的 4 个决策点（目标平台、是否接受需联网访问服务端、Local Files 降级 / Chrome 模式取舍、分发要求）。
3. **确认后进入 Phase 0**：在独立 `app/` 目录做最小 PoC（优先 macOS 本机 + 现有 Tailscale HTTPS 入口），按 4.4 清单逐项验证并回填结果；若 PoC 通过，再决定是否进入 Phase 1 打包与文档。
4. **终止 / 切换条件**：若 PoC 发现目标平台上附件下载 / 上传 / 登录态存在不可接受的阻塞，且 `chrome` 模式或系统浏览器兜底也不可接受，则 Neutralino 路线可行性下调，切换评估 Tauri 2（需 Rust 工具链）或 Electron（包体 / 内存大但能力最完整）；若需求本质是移动端或完全离线单机，则终止 Neutralino 路线，另立 PWA / Capacitor / 本地 Node 服务端方案评估。
