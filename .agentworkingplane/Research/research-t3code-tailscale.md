# T3 Code 内置 Tailscale 服务实现调研报告

> 日期：2026-12-27
> 对应任务：`c5167ae4-a8d7-4671-97d5-e56371bd75ab`（调研 T3code 内置 Tailscale 服务的实现）
> 调研对象：
> - 本机已安装的 T3 Code Desktop `0.1.18`（`/Applications/T3 Code (Beta).app`，`app.asar`）
> - 开源仓库 `pingdotgg/t3code` `main`（实测提交 `f755b1809c01a2d83352937f55c63d483a9120b0`，2026-12-26）
> - 本机 Tailscale 状态与 `tailscale serve status`（只读实测）
> 调研目的：解释「远程访问 Tailscale 地址不加端口就直接进入 T3 Code 并出现配对码」的原因；弄清 T3 Code 到底怎样“内置 Tailscale”；评估 Working Plane（Apollo B/S 重构版）直接整合 Tailscale 的可行性与落地路径。
> 调研方式：源码阅读 + 本机安装包 `app.asar` 静态检索 + 本机进程/端口/`tailscale serve status`/HTTPS 探测。**只读调研，未修改 T3 Code、Tailscale Serve 或本仓库代码。**

---

## 1. 结论摘要

1. **T3 Code 并没有内嵌 Tailscale 客户端，也没有集成 `tsnet`。** 它所谓“内置 Tailscale”是在应用内写了一层约 980 行的 **Tailscale Serve 编排层**（`packages/tailscale/src/tailscale.ts`），通过 `child_process` 调用本机已经安装并登录的 `tailscale` CLI：
   - `tailscale status --json`：读取节点 MagicDNS 名、Tailscale IP、是否运行、tailnet 是否支持 HTTPS；
   - `tailscale serve --bg --https=<port> http://<host>:<localPort>`：把本地 HTTP 服务发布成 tailnet 内 HTTPS；
   - `tailscale serve status --json`：读取当前 Serve 路由，判断某个端口根路径是否被自己/其他服务/死端口占用；
   - `tailscale serve ... off`：只撤销仍属于自己的路由；
   - `tailscale debug prefs`：读取 SSH/运行偏好（辅助功能）。
   身份认证、WireGuard 隧道、MagicDNS、HTTPS 证书、TCP/HTTP 反代全部由 **Tailscale 客户端和 tailnet 控制面**完成。T3 Code 里没有 `tsnet`，安装包中也没有打包 `tailscaled` 二进制。
2. **“不加端口就直接进入 T3 Code”是因为 T3 Code 自己占用了本机 443 端口的 Tailscale Serve 根路由。** 本机实测：

   ```text
   $ tailscale serve status
   https://m1pro-32-512.tailb66df7.ts.net:10000 (tailnet only)
   |-- / proxy http://127.0.0.1:60060

   https://m1pro-32-512.tailb66df7.ts.net (tailnet only)
   |-- / proxy http://127.0.0.1:3773      ← T3 Code server

   https://m1pro-32-512.tailb66df7.ts.net:8443 (tailnet only)
   |-- / proxy http://127.0.0.1:4000      ← Working Plane dev server
   ```

   其中 `127.0.0.1:3773` 是 T3 Code Desktop 启动的本机 server（监听 `0.0.0.0:3773`）。桌面设置 `~/.t3/userdata/desktop-settings.json` 中 `tailscaleServeEnabled: true`、`serverExposureMode: "network-accessible"`；T3 Code 启动后调用 `tailscale serve --bg --https=443 http://127.0.0.1:3773`，配置被 `tailscaled` 持久化。因此访问 `https://m1pro-32-512.tailb66df7.ts.net/`（不带端口）就落到 T3 Code。
3. **“出现配对码”不是 Tailscale 做的，而是 T3 Code 自己的设备配对鉴权。** Tailscale Serve 只是在传输层把请求从 `127.0.0.1` 反代进来，并附上 `X-Forwarded-For: <tailnet client IP>` / `X-Forwarded-Proto: https` 等头。T3 Code 不把 Tailscale 身份直接映射为应用用户；远程浏览器没有桌面本地窗口的 `desktop-bootstrap` 凭据时，必须通过 **一次性配对码/配对链接（one-time-token，配对后建立 DPoP/会话 Cookie）** 才能使用。所以 Tailscale 只解决“网络可达”，配对解决“谁被允许接入”。
4. **对 Working Plane 的可行性判断：直接整合可行，推荐复用 T3 Code 同款「Tailscale CLI + Serve 编排」方案，而不是嵌入 Tailscale 或集成 `tsnet`。**
   - 当前机器 443 已被 T3 Code 占用，Working Plane 已在 `:8443` 提供 HTTPS；**不要自动抢占 443 根路由**。
   - Working Plane 已有完整的多用户账号/会话体系，不需要照搬 T3 的配对码，只需保证经 Tailscale Serve 进入后登录 Cookie、GraphQL HTTP、WebSocket、附件下载同源可用，并补齐 `Secure` Cookie/转发头处理即可。
   - 若必须“不带端口”，需要显式决定 443 归属：停用 T3 Code 的 Serve、换一个 tailnet 节点部署 Working Plane，或改造前端支持子路径（不推荐作为第一步）。
   - 容器部署（仓库自带 Dockerfile）内通常没有宿主机 Tailscale daemon；需要宿主机执行 Serve，或用 Tailscale sidecar 容器。

---

## 2. 本机实测与现象解释

### 2.1 本机证据

| 检查项 | 实测结果 |
| --- | --- |
| T3 Code 版本与路径 | `/Applications/T3 Code (Beta).app`，`CFBundleShortVersionString = 0.1.18` |
| 进程 | `.../MacOS/T3 Code (Beta) --require .../app.asar/apps/desktop/dist-electron/compileCache.cjs .../apps/server/dist/bin.mjs` |
| 监听 | `T3 Code 83432 ... TCP *:3773 (LISTEN)`（`host: 0.0.0.0`, `port: 3773`, 见 `~/.t3/userdata/server-runtime.json`） |
| 桌面设置 | `{"serverExposureMode":"network-accessible","tailscaleServeEnabled":true,...}` |
| Tailscale Serve | `https://m1pro-32-512.tailb66df7.ts.net`（443）`/` → `http://127.0.0.1:3773` |
| 443 根路径响应 | `HTTP/2 200`，返回 T3 Code SPA HTML；`/.well-known/t3/environment` 返回 `{"environmentId":"5c448f13-...","label":"MacBook Pro","serverVersion":"0.1.18",...}` |
| 安装包静态检索 | `app.asar` 中存在 `tailscaleCommandForPlatform`、`tailscale status --json`、`serve --bg --https=`、`--tailscale-serve`、`T3CODE_TAILSCALE_SERVE`、`tailscale.exe` 等字符串；**不存在 `tsnet`** |
| 运行日志 | `~/.t3/userdata/logs/server.trace.ndjson` 周期性出现 `tailscale.readTailscaleOutput` / `tailscale.readTailscaleServeRootHolder` span，与 `manageTailscaleServe` 的 30 秒修复巡检一致 |

### 2.2 现象因果链（为什么“不加端口 → T3 Code → 配对码”）

1. T3 Code Desktop 启动，读取桌面设置：`tailscaleServeEnabled = true`、`tailscaleServePort = 443`（默认值）。
2. 桌面主进程/服务端在 HTTP 就绪后调用 `manageTailscaleServe({ localPort: 3773, servePort: 443 })`。
3. `manageTailscaleServe` 先读 `tailscale serve status --json`，确认 443 根路由空闲（`none`）或是自己上次留下的死路由（`dead`），然后执行 `tailscale serve --bg --https=443 http://127.0.0.1:3773`。
4. `tailscaled` 持久化该路由：在 `https://m1pro-32-512.tailb66df7.ts.net:443` 终止 TLS（`.ts.net` 证书由 Tailscale 自动签发），再反代到本机 `127.0.0.1:3773`。
5. 远端浏览器访问不带端口的 `https://m1pro-32-512.tailb66df7.ts.net/` → 到达 T3 Code server；请求源地址是 `127.0.0.1`，带 `X-Forwarded-For: 100.x`、`X-Forwarded-Proto: https`。
6. T3 Code 的认证策略：桌面 server 对外部可达（`remote-reachable`）时，允许的引导方式是 `desktop-bootstrap`（仅本机 Electron 窗口）和 `one-time-token`（远程设备配对）。远端浏览器没有本地会话，于是展示配对页面/配对码，要求输入或扫描一次性配对凭据。
7. T3 Code 退出时如果仍然拥有该根路由，会执行 `tailscale serve --https=443 --set-path=/ off` 清理；但若 443 被其他存活服务占用，则放弃（不覆盖），由用户换端口或主动改配置。

---

## 3. T3 Code 源码实现拆解

### 3.1 模块分层

| 层 | 文件（仓库相对路径） | 职责 |
| --- | --- | --- |
| 共享 Tailscale 能力包 | `packages/tailscale/src/tailscale.ts`（978 行）、`packages/tailscale/package.json` | 封装 `tailscale` CLI：状态读取、Serve 配置/撤销、路由占用判断、HTTPS 探测、30 秒自愈 |
| 桌面端设置与暴露面 | `apps/desktop/src/settings/DesktopAppSettings.ts`、`apps/desktop/src/backend/DesktopServerExposure.ts`、`apps/desktop/src/backend/tailscaleEndpointProvider.ts` | 持久化 `serverExposureMode` / `tailscaleServeEnabled` / `tailscaleServePort`；生成 advertised endpoints；策略与重启 |
| 桌面端进程管理 | `apps/desktop/src/backend/DesktopBackendManager.ts`、`apps/desktop/src/backend/DesktopBackendConfiguration.ts`、`apps/desktop/src/ipc/methods/serverExposure.ts` | 后端就绪后启动 Serve（WSL 场景由 Windows 宿主侧执行）；设置改动触发应用重启；IPC 暴露给 UI |
| 服务端 | `apps/server/src/server.ts`、`startupAccess.ts`、`environment/DirectEndpoints.ts`、`auth/utils.ts`、`requestUrl.ts`、`httpResponseErrorGuard.ts`、`config.ts`、`cli/serverFlags.ts`、`cli/pair.ts`、`policy/managedLimits.ts` | 启动时管理 Serve；启动输出配对 URL；发现/探测 tailnet 端点；请求来源与转发头处理；CLI `t3 serve --tailscale-serve` / `t3 pair --tailscale`；受限策略下强制关闭 Serve |
| 鉴权/配对（独立于 Tailscale） | `apps/server/src/auth/EnvironmentAuth.ts`、`EnvironmentAuthPolicy.ts`、`PairingGrantStore.ts`、`apps/web/src/routes/pair.tsx` 等 | 一次性配对码/配对链接、浏览器会话 Cookie、DPoP 续期 |

### 3.2 核心模块 `packages/tailscale/src/tailscale.ts`

**（1）定位与约束**

- 仅依赖 `@t3tools/contracts`、`@t3tools/shared`、`effect`，**不依赖 Tailscale SDK/tsnet**。
- CLI 可执行文件名按平台选择：`win32 → tailscale.exe`，其余 `tailscale`（第 35-36 行）。
- 超时：`status` 3.5 s、`serve` 10 s、HTTPS 探测 2.5 s；进程超时后 500 ms 宽限再强杀（第 24-33 行）。
- 错误类型明确区分：spawn 失败 / 输出读取失败 / 非零退出 / 超时 / JSON 解析失败；stderr 只归纳为 `no-existing-handler`、`not-logged-in`、`not-running`、`permission-denied`、`unsupported-target`、`unknown` 等诊断标签（第 49-80 行），**不把原始 stderr 写入日志**（避免泄漏 `tskey-…` 或节点名）。

**（2）状态解析（`parseTailscaleStatus`，第 221-249 行）**

从 `tailscale status --json` 读取：

- `BackendState` → `running`（`Running`）与 `stopped`（`Stopped`）；`tailscale down` 后 `Self` 仍保留旧 netmap，因此不能只看 DNS 名。
- `Self.DNSName` → 去掉末尾 `.` 的 `magicDnsName`。
- `Self.TailscaleIPs` 中过滤 `100.64.0.0/10`（`isTailscaleIpv4Address`，第一段 100、第二段 64-127）。
- `Self.CapMap` 是否包含 `https` → `httpsServeEnabled`（`false` 时执行 serve 会卡在启用提示或什么都不配）。

**（3）URL 构造（第 393-404 行）**

`buildTailscaleHttpsBaseUrl({ magicDnsName, servePort })`：默认端口 443 时省略端口，否则 `https://<name>.ts.net:<port>/`。

**（4）Serve 发布与撤销**

- `ensureTailscaleServe`（第 474-493 行）：
  - 先 `readTailscaleStatus`，若 `httpsServeEnabled === false` 抛 `TailscaleServeHttpsDisabledError`（提示去 admin 控制台开启 HTTPS certificates）。
  - 执行：`tailscale serve --bg --https=<servePort> http://<localHost>:<localPort>`（`localHost` 默认 `127.0.0.1`）。
- `disableTailscaleServe`（第 512-540 行）：执行 `tailscale serve --https=<port> --set-path=<mount> off`。注释强调必须带 path，否则 CLI 会删除该端口上的所有 handler，并在无人确认时自动回答 yes。
- Serve status 解析（第 546-682 行）：支持顶层 `TCP/Web`、`Services`（Tailscale Service）、`Foreground`（前台 `tailscale serve` 进程）三类；解析 `Proxy` 目标并展开 `https+insecure://`、纯端口数字等写法；用 `reaches` 判断目标主机是否等价于本机绑定地址（`0.0.0.0` 可达 `127.0.0.1`，`::` 可达两个 loopback，域名视为歧义 `ambiguous`）。IPv4-mapped IPv6（`::ffff:7f00:1`）按值比较。
- `readTailscaleServeRootHolder`（第 707-769 行）：判断某个 Serve 端口根路径的持有者：
  - `none`：没人占用；
  - `ours`：目标就是本 server；
  - `dead`：指向一个已无监听的 loopback 端口（上次异常退出留下的）；
  - `other`：其他存活服务/应用（或无法确定）。
- `readTailscaleServePortIsShareable`（第 775-791 行）：检测该端口是否已有 HTTP Web handler 且未开启 Funnel；注释提醒 **在一个端口上开启 `tailscale serve` 会终止该端口上所有路径的 Funnel**，所以绝不能覆盖别人的 Funnel 端口。

**（5）生命周期管理 `manageTailscaleServe`（第 801-948 行）**

这是整个实现的核心：

- 返回是否在启动时发布了路由；提供 `ChildProcessSpawner`、`NetService`、`Scope`。
- 获取阶段：
  1. 读端口根持有者；若是 `other` 或读取失败（`unreadable`），记录警告并放弃（`published: false`）。
  2. 否则调用 `ensureTailscaleServe` 发布；成功则记录 `Tailscale Serve configured`。
  3. 若发布失败但持有者是 `ours`（例如没有 operator 权限，但上次路由仍生效），仍视为已发布。
  4. 若错误是 `unsupported-target`（某些 Tailscale 安装只允许代理到 localhost，而 server 绑定在非 loopback 地址），记录永久性警告并放弃重试。
- 释放阶段（Scope finalizer）：
  - 仅当自己曾经 `mayOwnRoute`，重新读取 `tailscale serve status --json` 与 `tailscale status --json`；
  - 只有当当前路由仍是根路径 `/`、端口一致、不属于 Service/Foreground、不歧义、且 `host` 与当前 MagicDNS 名一致时，才执行 `disableTailscaleServe`；避免机器改名后误删新名字下的路由或误删别人服务；
  - macOS 上清理整体限时 750 ms。
- 自愈：启动后每 30 秒检查一次（`Effect.forkScoped`），若端口变成 `none` 或 `dead`，再次 `ensureTailscaleServe` 并记录 `Tailscale Serve repaired`。这解释了本机日志里每 30 秒出现一次 `tailscale.readTailscaleServeRootHolder`。

**（6）HTTPS 端点探测 `probeTailscaleHttpsEndpoint`（第 952-978 行）**

请求 `https://<magicdns>[:port]/.well-known/t3/environment`：

- 返回 `matched`：状态 200 且响应 JSON 的 `environmentId` 与本 server 一致；
- `other-https`：有 HTTP 响应但环境 ID 不是自己（Serve 端口被其他 T3 server/应用占用）；
- `unreachable`：超时/网络不可达。

### 3.3 桌面端：设置、发布、端点广告与重启

| 主题 | 实现 |
| --- | --- |
| 默认设置 | `DesktopAppSettings.ts`：`serverExposureMode: "local-only"`、`tailscaleServeEnabled: false`、`tailscaleServePort: 443`；字段也接受 JSON 配置读取（第 43-44、85-86、113-114、211-214 行） |
| 绑定模式 | `DesktopServerExposure.ts`：`local-only` 绑 `127.0.0.1`；`network-accessible` 绑 `0.0.0.0`，广告 LAN IPv4（排除 Tailscale `100.64/10` 以便单独归类）；若没有任何可用 IPv4 且没有 Tailscale 地址则报无网络地址错误（第 90-137、360-399 行） |
| 策略限制 | 若托管策略 `limits.clients` 不含 `remote`，桌面设置被 `withinPolicy` 强制降为 `local-only` 且关闭 Tailscale Serve（第 487-494 行） |
| 状态缓存 | 以接口 IPv4 集合为 key 缓存 `tailscale status` 60 秒（第 468-482 行）；注释说明避免在 macOS 上频繁触发 Mac App Store Tailscale 的 TCC 授权弹窗；未开启网络暴露且未开启 Serve 时完全不 spawn Tailscale（第 613-617 行） |
| 广告端点 | `DesktopServerExposure.getAdvertisedEndpoints`（第 606-634 行）：在 desktop-core（loopback / LAN / 手工 HTTPS）之外追加 Tailscale 端点，委托给 `tailscaleEndpointProvider.ts` |
| Tailscale IP 端点 | `tailscaleEndpointProvider.ts`（第 55-117 行）：识别 `tailscale*` 接口或 `fd7a:115c:a1e0::/` IPv6 地址；输出 `http://100.x.y.z:<port>/`，标记 `provider: tailscale`、`reachability: private-network`；如果同一端口被 Serve HTTPS 占用（Serve 对纯 HTTP 返回 400），则不广告该 HTTP IP 端点；其他 VPN 的 CGNAT 地址归为 `VPN IP` 而不是 Tailscale |
| MagicDNS HTTPS 端点 | 第 128-176 行：`https://<magicdns>[:servePort]/`，用 `probeServesThisBackend`（先取本地 `/.well-known/t3/environment` 的 `environmentId`，再探测远端）决定 `compatible/available` 还是 `requires-configuration/unavailable` |
| 桌面启动流程 | `DesktopBackendConfiguration.ts`：非 WSL 的主后端把 `tailscaleServeEnabled`/`tailscaleServePort` 通过 bootstrap 传给 server（第 560-561 行），由 server 内部 `manageTailscaleServe`；WSL 主后端固定 `tailscaleServeEnabled: false`（第 641-642 行），改由 Windows 宿主侧接收 `hostTailscaleServe`（第 885-887 行） |
| WSL 宿主侧发布 | `DesktopBackendManager.ts`（第 728-759 行）：等待后端 HTTP 就绪（WSL 还要等 Windows 对 WSL 的 localhost 转发可达），然后以 `hostServeScope` 调用 `manageTailscaleServe({ localPort, servePort })`；后端退出时中断等待并关闭 Scope（仅撤销自己拥有的路由） |
| IPC 与重启 | `ipc/methods/serverExposure.ts`：`setServerExposureMode` / `setTailscaleServeEnabled` 持久化后，若 `requiresRelaunch` 则调用 `DesktopLifecycle.relaunch("tailscale-serve-enabled"/"tailscale-serve-disabled"/...)`；`getAdvertisedEndpoints` 暴露给 UI |

### 3.4 服务端：配置、启动、CLI 与网络处理

**（1）配置**

- `config.ts`：`tailscaleServeEnabled` 默认 `false`，`tailscaleServePort` 默认 `443`（第 118-119、269-270 行）。
- `cli/serverFlags.ts`：`--tailscale-serve`、`--tailscale-serve-port`（第 59-68 行），对应环境变量 `T3CODE_TAILSCALE_SERVE`、`T3CODE_TAILSCALE_SERVE_PORT`（见 `DesktopBackendConfiguration.ts` 转发环境变量白名单第 91-92 行）。
- `server.ts` 启动前：
  - `ManagedLimits.checkServerReachability` 根据托管策略与 authPolicy 检查 `host`/`tailscaleServeEnabled`/`privateNetworkOnly` 是否允许（第 417-430 行）；
  - `ManagedLimits.closeTailscaleServeTo` 在策略不允许远程客户端时，先扫描并关闭所有指向本 server 的 Serve 路由，确认无残留后才允许启动（`policy/managedLimits.ts` 第 109-201 行）。

**（2）启动时发布 Serve（`server.ts` 第 1172-1259、1485-1521 行）**

- `layerTailscaleServe` 仅在 `config.tailscaleServeEnabled` 时启用，`Layer.effectDiscard` 中等待 `awaitActivation`、HTTP server 已监听后，用实际监听端口和 `loopbackUrlHostForAddress(address)` 调用 `manageTailscaleServe({ localPort, servePort, localHost })`。
- 用 `Deferred<boolean>` 记录是否发布成功；`layerRuntimeServices` 的 `awaitTailscaleServePublished` 会把该结果交给启动流程，`awaitAuxiliaryParked` 在启用 Serve 时等 Serve 启动完成。cleanup 由 Effect Scope 在关闭时执行（只撤销自己的路由）。

**（3）启动输出与 `t3 pair --tailscale`**

- `startupAccess.ts`（第 299-360 行）：headless `t3 serve` 生成访问信息时，如果 Tailscale Serve 已发布，用 `DirectEndpoints.resolve()` 找 `kind === "tailnet" && https://` 端点作为 `connectionString`；首次证书签发最多重试 5 次 × 1 秒；否则回退到普通监听地址。随后签发一次性启动配对凭据并生成 `/pair#token=...` 配对 URL 与二维码。
- `cli/pair.ts`：
  - `tailscaleFlag`（`--tailscale`）与 `--tailscale-serve-port`（默认 443）。
  - `resolveTailscalePairingBase`（约第 455-559 行）完整流程：读 status → 拒绝已停止/无 MagicDNS/未开 HTTPS；探测目标 URL 是否已是 T3 server；若端口已有其他服务则拒绝；若根路由是 `other` 拒绝；调用 `ensureTailscaleServe`；对错误细分 `TailscaleOperatorRequiredError`（Linux 需 `sudo tailscale set --operator=$USER`）、`TailscaleServeTargetRefusedError`（只能代理 localhost）、`TailscaleServeFailedError` 等；成功后再探测验证并提示可撤销命令。Serve 配置跨重启保留（`--bg`）。
  - 若未带 `--tailscale` 但连接串是 loopback，会提示可用 `t3 pair --tailscale`（或 T3 Connect）实现远程配对。
  - `pair` 流程仍会签发 T3 自己的一次性配对凭据，Tailscale 不是认证替代品。

**（4）服务端声明端点与请求识别**

- `environment/DirectEndpoints.ts`：
  - `resolveBoundEndpoints`（第 68-116 行）：把非 loopback 私有 IPv4（含 `100.64/10`）分类为 `tailnet` 或 `lan`；排除 `169.254`、benchmarking 段、虚拟接口、Windows 宿主适配器等。Tailscale 地址来源优先看 `tailscale*` 接口或 `fd7a:115c:a1e0::/` IPv6 接口成员。
  - `resolveAvailable`（第 273-290 行）：若 Serve 占用 HTTPS 端口（`httpsOwnsPort`），过滤掉同端口的 `tailnet` HTTP 端点（Serve 对明文 HTTP 返回 400）。
  - `resolve`（第 291-327 行）：当 `config.tailscaleServeEnabled` 时读取 `tailscale status`、构造 MagicDNS HTTPS URL 并用 `probeTailscaleHttpsEndpoint` 验证 `environmentId`，只有匹配才广告该 URL，并设置 `httpsOwnsPort = servePort === config.port`；总耗时上限 3 秒，失败不影响启动。
- `auth/utils.ts`：
  - `resolveClientIpAddress`（第 179-187 行）：只有对端是 loopback（Tailscale Serve 反代）时才信任 `X-Forwarded-For` 的最后一个地址；
  - `isDirectRouteRequest`（第 195-205 行）：识别直接路由/经 Serve 转发的私有网络请求（供大文件上传/直连附件策略使用）；
  - `isTailscalePeerRequest`（第 207-218 行）：对端本身是 tailnet/CGNAT 地址且无转发头时视为 Tailscale 直连 peer（WebSocket 中透传 `tailscalePeer` 标记）。
- `requestUrl.ts`：Effect 4.1 的 `toURL` 不读 `X-Forwarded-Proto`，T3 自己实现 `requestUrl` 以支持 Tailscale Serve 终止 TLS 后正确生成 `https://` 的 OAuth/DPoP/配对 URL（第 4-9 行）。
- `httpResponseErrorGuard.ts`（第 25-28 行）：把 HTTP keep-alive 超时提高到 95 秒，因为 cloudflared 与 Tailscale Serve 会保持约 90 秒空闲连接，Node 默认 5 秒会抢先关闭导致慢客户端请求失败。
- `ws.ts`（第 5262-5265 行）：直接路由附件权限判断带 `tailscalePeer` 标记。

**（5）鉴权/配对策略（与 Tailscale 解耦）**

- `EnvironmentAuthPolicy.ts`（第 22-43 行）：`host` 为远程可达地址时策略是 `remote-reachable`；桌面模式下引导方式为 `desktop-bootstrap` + `one-time-token`，纯 headless 为 `one-time-token`。
- `EnvironmentAuth.ts`：`createPairingLink` 生成一次性 token（可绑定 scope、TTL、标签、DPoP 公钥 thumbprint），`issueStartupPairingCredential` 用于启动输出；远程浏览器用 `/pair` 页面提交一次性码后换取会话 Cookie / bearer / DPoP token。
- 结论：**Tailscale tailnet 成员身份不会自动成为 T3 Code 用户**；即便同 tailnet，没有配对凭据仍只能看到配对页。

---

## 4. 对 Working Plane（Apollo B/S 重构版）的整合评估

### 4.1 现状对照

| 维度 | T3 Code | Working Plane（当前） |
| --- | --- | --- |
| 形态 | 桌面优先（Electron）+ headless server CLI；单机多客户端（桌面/Web/手机） | 纯 B/S 多用户服务：Node 单进程同时托管静态资源、`/graphql` HTTP/WS、`/attachments`、`/agent-mcp` |
| 远程访问 | LAN / Tailscale Serve / T3 Connect 隧道 | 已有手动方案（Step 29 记录了 `HOST=127.0.0.1 PORT=4100` 生产服务 + `tailscale serve --https=8443 http://127.0.0.1:4100`）；本次实测当前 `tailscale serve` 为 `8443 → 127.0.0.1:4000`（dev 服务）；Vite 已加 `allowedHosts: ['.ts.net']` |
| 用户/权限 | 配对码/配对链接 + DPoP 会话 | 用户名+密码（scrypt）+ `wp_session` HttpOnly Cookie（`SameSite=Lax`，**当前未设置 `Secure`**）+ 多工作区成员/角色；另有 Agent Bearer Token |
| 托管 Tailscale | 桌面设置开关 + 自动发布/撤销/自愈/端点广告 | 无应用内集成，依赖人工执行 `tailscale serve` |
| 当前机器占用 | T3 Code 占用 443 根路由 → 3773 | Working Plane 占用 8443 → 4000（dev server） |

### 4.2 方案对比

| 方案 | 做法 | 优点 | 缺点/风险 | 结论 |
| --- | --- | --- | --- | --- |
| **A. CLI 编排（T3 Code 同款）** | 服务端封装 `tailscale status/serve` CLI，自动/按配置管理 Serve 路由 | 代码量小（核心 ~300-600 行）；复用既有 Tailscale 安全链路、MagicDNS、`*.ts.net` 证书、NAT 穿透；跨平台；不引入新运行时；可完全对齐 T3 的冲突保护 | 要求宿主机已安装并登录 Tailscale CLI；Linux 非 root 需设置 operator；需要解析 CLI JSON；容器内要额外处理 daemon 可达性 | **推荐** |
| B. 集成 `tsnet`（Go 库）或自建 Tailscale 节点 | 用 Go sidecar 内嵌 tsnet，应用内启动独立 tailnet 节点 | 应用自包含、无需系统 Tailscale，可自定义认证；可获取 tailnet 身份 | Node 主栈无法直接用 Go 库，需要额外 Go 二进制/容器；需要 tailnet auth key/状态管理；证书与 Serve 等价能力需自行实现；与 T3 实现路线不同 | 仅当产品要“开箱即用、无需用户装 Tailscale”时考虑 |
| C. 继续纯运维脚本 | 保持 `pnpm start:remote` + 文档/脚本执行 `tailscale serve` | 零代码、最稳 | 无状态探活/自愈/端口冲突保护；普通用户不会配；多环境易出错 | 可作为 Phase 0 过渡 |
| D. 把 `tailscaled` 打进应用 | 打包完整守护进程 | 表面上“一体化” | 体积大、需要系统网络权限/驱动、平台差异极大、与系统已有 Tailscale 冲突；完全没必要 | 不推荐 |

### 4.3 推荐落地路径（分阶段，均较小）

**Phase 0（现在即可保持）**
- 保持已有 `:8443 → 127.0.0.1:4000` 或生产 `:4100` 的 Serve 路由；确认 `tailscale serve status` 中 443 仍归 T3 Code，互不覆盖。
- 补一个 `pnpm remote:up` 脚本自动完成构建/启动/`tailscale serve` 配置与 `tailscale serve status` 检查（可选）。

**Phase 1：服务端 Tailscale Serve 托管模块（最小实现）**
- 新增 `server/tailscale.ts`（或 `server/remoteAccess/tailscale.ts`），移植 T3 Code 的关键能力（不必照搬 Effect 依赖，可用普通 `node:child_process` Promise 封装）：
  1. `readStatus()`：`tailscale status --json` 解析 `BackendState`、`Self.DNSName`、`Self.TailscaleIPs`、`Self.CapMap.https`；
  2. `readServeStatus()` / `parseServeRoutes()`：识别根路径持有者 `none/ours/dead/other`，处理 `TCP/Web/Services/Foreground`，判断端口是否被其他服务占用；
  3. `ensureServe()`：校验 HTTPS 能力后执行 `tailscale serve --bg --yes --https=<port> http://127.0.0.1:<localPort>`；
  4. `disableServeIfOurs()`：仅当路由仍指向自己且 MagicDNS 名一致时执行 `tailscale serve --https=<port> --set-path=/ off`；
  5. 可选 30 秒修复循环（`none/dead` 时重新发布）。
- 配置（环境变量或 `config.yml`）：`TAILSCALE_SERVE_ENABLED`（默认关闭）、`TAILSCALE_SERVE_PORT`（默认建议 `8443`，避免本机 443 冲突；干净环境可设 `443`）、`TAILSCALE_SERVE_LOCAL_HOST`（默认 `127.0.0.1`）。
- 启动顺序：HTTP 监听成功后执行；退出时仅在拥有路由时清理；失败只记录警告，不阻塞服务启动。
- 不依赖 `server/index.ts` 现有 `HOST`：Working Plane 继续绑定 `127.0.0.1`（或 Docker 内 `0.0.0.0`），Serve 反代到本机端口即可；无需暴露 LAN。

**Phase 2：设置 API/UI 与状态展示**
- 增加 GraphQL 设置项/查询（仅管理员或实例设置）：Tailscale 状态（是否安装、运行、登录、MagicDNS 名、HTTPS 能力）、Serve 当前状态、远程访问 URL、复制链接/二维码。
- 开启/关闭 Serve 可运行时应用（无需像桌面 Electron 那样重启整个应用；切换端口如涉及路由变更可重新发布）。
- 增加远程端点探测：新增 `/.well-known/working-plane/environment`（或复用 `/health` 增加 `instanceId`），探测 `https://<magicdns>:<port>/.well-known/...` 的 `instanceId` 是否匹配，避免广告到其他服务。
- 默认端口建议 `8443`；若 UI 允许 443，明确提示“443 根路由可能已被其他应用（如 T3 Code）占用，将自动检测并拒绝覆盖”。

**Phase 3（可选，按需求）**
- 若希望无端口 URL：明确决策 443 归属：
  - 若本机不再使用 T3 Code 的 Serve，关闭 T3 的 `tailscaleServeEnabled`（或在 T3 设置中关闭）后，Working Plane 用 `443`；
  - 或把 Working Plane 部署到独立 tailnet 节点/设备；
  - 不建议在 443 根上做 `/plane` 子路径挂载：当前前端静态资源、`/graphql`、`/graphql` WebSocket、`/attachments` 都是根绝对路径，需要给 Vite 配 `base`、服务端路由加前缀、Cookie Path 调整、GraphQL 客户端与 WS URL 改造，成本高且易漏。
- 若未来需要 tailnet 身份 SSO：可另做 Tailscale LocalAPI/WhoIs 或 tsnet 集成，把 tailnet 用户映射为 Working Plane 账号；当前多用户账密体系下非必需。

### 4.4 Working Plane 需补齐的安全与兼容点

1. **Cookie `Secure` 标记**：`server/auth.ts` 当前 `Set-Cookie` 只有 `HttpOnly; SameSite=Lax; Path=/`。经 Tailscale Serve HTTPS 访问时建议根据 `X-Forwarded-Proto === "https"`（且对端是 loopback）追加 `; Secure`；`wp_workspace` 同理。`SameSite=Lax` 对同站 HTTPS 顶层导航足够。
2. **转发头信任边界**：若以后用客户端 IP 做审计/限流，只应在对端 socket 是 loopback 时信任 `X-Forwarded-For`（与 T3 `resolveClientIpAddress` 相同策略），否则客户端可伪造。
3. **请求 Origin/公开链接**：T3 在 `requestUrl.ts` 特别处理 `X-Forwarded-Proto` 以生成 `https` 链接；Working Plane 若有拼接绝对 URL（附件链接、agent webhook、OAuth 类链接）需检查 `req.headers.host` 与 `x-forwarded-proto`，避免输出 `http://` 或 `localhost`。
4. **WebSocket**：`graphql-ws` 与 HTTP 同源，经 Serve 反代后仍走同 host/port 的 `/graphql`，需实测 `wss://…/graphql` 升级与 Cookie 携带；Vite 开发模式已加 `.ts.net` 白名单，生产 `dist-server` 无 Host 白名单问题。
5. **长连接超时**：Working Plane 的 Node HTTP server 若未来调整 keep-alive，保持足够大于 90 秒以适配 Tailscale Serve 空闲连接（Node 当前默认 5s 对普通请求问题不大，但可对齐 T3 的 95s 设置）。
6. **认证不可少**：Tailscale 仅限 tailnet 可达，但 tailnet 内任何设备/成员都能到达入口；Working Plane 必须保持登录鉴权与工作区权限。当前注册开关若开放，tailnet 内用户可自助注册，这符合多用户协作目标，但需显式知情。
7. **Funnel 风险**：不要在开启 Funnel 的端口上执行 `tailscale serve`（会终止该端口 Funnel）；整合代码应只做 tailnet-only Serve，不调用 Funnel 相关命令。
8. **容器部署**：仓库 `Dockerfile` 运行时是 `node:24-alpine`，容器内默认没有 `tailscale` CLI/daemon。两条路：
   - 宿主机装 Tailscale，执行 `tailscale serve --https=8443 http://127.0.0.1:4000`（映射到容器端口）；应用内整合代码通过可选开关只在裸机/宿主机进程启用；
   - 或使用 `tailscale/tailscale` sidecar 容器共享网络命名空间 + tailscaled socket / userspace mode，再让应用 CLI 指向 sidecar daemon（需 PoC 验证 CLI 连接方式）。
9. **端口占用冲突**：本机 443 已被 T3 Code 占用，`manageTailscaleServe` 类逻辑读到 `other` 时必须放弃，不能覆盖。Working Plane 默认用 `8443`；同一 tailnet 不同节点的 Serve 互不冲突（按节点 MagicDNS 名区分）。

### 4.5 工作量与验收建议

| 阶段 | 预计工作量 | 验收标准 |
| --- | --- | --- |
| Phase 1 CLI 模块 | 1-2 人日（纯逻辑 + 单测） | mock `tailscale` 脚本单测覆盖：status 解析、HTTPS 能力关闭、`none/ours/dead/other` 根持有者、Services/Foreground/旧主机名路由、`unsupported-target`、超时、30 秒修复；真机执行后 `tailscale serve status` 出现路由，退出仅撤销自己的路由 |
| Phase 2 API/UI | 1-2 人日 | 设置页可查看 Tailscale 状态与远程 URL；开启后 `https://<magicdns>:8443/` 可登录、`/graphql` 查询、`wss://.../graphql` 订阅、附件上传/下载正常；443 被 T3 占用时明确显示占用并拒绝覆盖 |
| 回归测试 | 0.5 人日 | 重启/异常退出后路由自愈或残留清理正确；不误删 T3 Code 的 443 路由；Docker/宿主机两种部署文档齐全 |

---

## 5. 关键源码索引（便于复核）

**T3 Code 仓库 `pingdotgg/t3code@f755b180`**

- `packages/tailscale/src/tailscale.ts`
  - 超时/命令名：24-36
  - 错误与 stderr 诊断脱敏：49-147
  - status 解析：149-249
  - 执行 CLI 封装：251-313
  - exit node / SSH prefs 辅助读取：319-391
  - HTTPS URL 构造：393-404
  - `ensureTailscaleServe` / `disableTailscaleServe`：474-540
  - Serve status 路由解析与可达性比较：546-737
  - 根持有者 / Funnel shareable：739-791
  - `manageTailscaleServe` 生命周期与 30 秒自愈：793-948
  - `probeTailscaleHttpsEndpoint`：952-978
- `apps/desktop/src/backend/tailscaleEndpointProvider.ts`：25-228
- `apps/desktop/src/backend/DesktopServerExposure.ts`：90-137、390-399、468-482、487-494、568-634
- `apps/desktop/src/backend/DesktopBackendManager.ts`：728-759
- `apps/desktop/src/backend/DesktopBackendConfiguration.ts`：560-561、641-642、741-743、885-887
- `apps/desktop/src/settings/DesktopAppSettings.ts`：43-44、85-86、113-114、211-214、598-601
- `apps/desktop/src/ipc/methods/serverExposure.ts`：39-86
- `apps/server/src/server.ts`：417-430、1172-1259、1485-1521
- `apps/server/src/startupAccess.ts`：299-360
- `apps/server/src/cli/serverFlags.ts`：59-68
- `apps/server/src/cli/pair.ts`：114-217、455-559、598-690
- `apps/server/src/environment/DirectEndpoints.ts`：68-116、273-327
- `apps/server/src/auth/utils.ts`：179-218
- `apps/server/src/auth/EnvironmentAuthPolicy.ts`：22-43
- `apps/server/src/requestUrl.ts`：4-9
- `apps/server/src/httpResponseErrorGuard.ts`：25-28
- `apps/server/src/policy/managedLimits.ts`：109-241
- 官方远程访问文档：`docs/user/remote-access.md`（页面说明：Tailscale HTTPS 可通过 `t3 serve --tailscale-serve` 或 `t3 pair --tailscale` 启用，443 被占可用 `--tailscale-serve-port`，撤销用 `tailscale serve --https=443 --set-path=/ off`）

**Working Plane 现状**

- `server/index.ts`：49-50（`PORT`/`HOST` 环境变量，默认 `127.0.0.1:4000`）、386-525（HTTP/静态/`/health`/附件）、WS `/graphql`
- `server/auth.ts`：212-218（`wp_session` Cookie 当前未加 `Secure`）
- `vite.config.ts`：26（`allowedHosts: ['.ts.net']`）
- `package.json`：13（`start:remote` 脚本）
- `Dockerfile`：运行时 Node 24 Alpine + `EXPOSE 4000`
- `.agentworkingplane/Stage/step29-tailscale-remote.md`：此前手动 Tailscale Serve 部署与验收记录

---

## 6. 风险、边界与待确认

1. **版本差异**：本机 T3 Code 安装版为 `0.1.18`，本次阅读的开源仓库为 `main@f755b180`（2026-12-26）；安装包 `app.asar` 已确认包含相同的 `packages/tailscale` 核心逻辑（同样使用 CLI、同名 span、同款 `--https=` 命令与冲突提示），但个别后续新增行为可能只在 main 上。整合时以目标版本源码为准。
2. **Tailscale CLI JSON 输出非强稳定契约**：应像 T3 一样用宽容 schema 解析（字段缺失不崩溃），并保留 `other/unreadable` 安全降级，绝不因解析失败误删路由。
3. **平台差异**：Linux 非 root 需 `sudo tailscale set --operator=$USER`；macOS App Store 版 Tailscale 首次 spawn CLI 可能触发 TCC 权限提示（T3 通过延迟/缓存规避）；Windows 使用 `tailscale.exe` 且进程启动较慢（T3 日志注释实测 1.8-2.6 秒）。Working Plane 应允许较宽超时并做好错误提示。
4. **容器内 CLI 不可用**：本次推荐的 CLI 方案默认面向宿主机直接运行；Docker 部署需宿主机执行 Serve 或增加 sidecar，需在 Phase 1 前明确目标部署形态。
5. **“无端口”诉求**：当前机器 443 归 T3 Code 所有是既成事实。Working Plane 若要求 `https://<node>.ts.net/` 不带端口，必须先解决 443 归属（停用 T3 Serve 或独立节点），不能靠代码强行覆盖。
6. **配对码不是 Tailscale 的必需部分**：Working Plane 已有账号登录，不需要复制 T3 的配对体系；只需保证 HTTPS 下 Cookie/Origin/WS 正常，以及未登录用户被登录页拦截。
7. **未实测项**：本轮未修改任何 T3 Code/Tailscale 路由，也未在 Working Plane 上实际开启自动 Serve；建议 Phase 1 先在非生产端口（如 8444）做 PoC，验证冲突保护与清理逻辑，再切到正式端口。

---

## 7. 最终建议

- **结论：Working Plane 直接整合 Tailscale 可行，且成本可控。** 采用与 T3 Code 相同的「调用宿主机 Tailscale CLI 管理 Serve 路由」模式即可；不要内嵌 `tailscaled`，也无需上 `tsnet`。
- **最小第一步**：在服务端新增独立的 Tailscale Serve 托管模块 + 3 个配置项（开关、端口、目标 host），默认关闭；先配 `8443` 与现有部署并存，并完整实现端口占用检测、只撤销自己路由、HTTPS 能力检测与错误降级。稳定后再加设置页开关与状态/二维码展示。
- **避免与 T3 Code 冲突**：当前机器的 443 根路由由 T3 Code 占用并持久化；Working Plane 默认使用 `8443`，若未来要无端口访问，显式迁移 443 所有权或换独立 tailnet 节点。
- **保持 Working Plane 自身鉴权为核心**：Tailscale 只作为私有网络传输层；补上 HTTPS 场景的 `Secure` Cookie 与转发头处理即可，无需引入 T3 式配对码。
