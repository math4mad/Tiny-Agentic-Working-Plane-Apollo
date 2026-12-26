# Step 29 实现与评估：通过 Tailscale 提供远程 Web 服务

> 日期：2026-12-25
> 对应任务：`68569c35-4703-4e95-8f22-f4b0b338da6b`（通过TailScale提供远程服务）
> 环境：`m1pro-32-512`（`100.82.35.124`，`m1pro-32-512.tailb66df7.ts.net`）→ 对端 `m1rmbp-16-256`（`100.98.46.9`，即验收中的 m1-16-256）

## 1. 结论

**已完成，服务已通过 Tailscale Serve 以 HTTPS 发布到 tailnet（仅 tailnet 内可访问，未开启 Funnel）。**

- 远程访问地址（对端需登录同一 Tailscale 账号 / tailnet）：
  `https://m1pro-32-512.tailb66df7.ts.net:8443/`
- 本机生产服务：`dist-server/index.mjs` 监听 `127.0.0.1:4100`，单端口同时托管前端静态资源（`dist/`）+ `/graphql` HTTP + `/graphql` WebSocket + `/attachments`；
- Tailscale Serve：`https://m1pro-32-512.tailb66df7.ts.net:8443` → `http://127.0.0.1:4100`（tailnet only）；
- 本机开发服务（Vite `127.0.0.1:5173` + dev server `127.0.0.1:4000`）保持不变，本地开发不受影响；生产服务与开发服务共用同一工作区数据目录 `.agentworkingplane/` 与账号 / 工作区注册表 `~/.agentworking-plane/`。

## 2. 配置与启动方式

### 2.1 远程生产服务（已在运行）

```bash
# 构建前端 + 服务端 bundle（含最新代码）
pnpm build

# 以后台独立会话启动生产服务（仅监听回环地址，由 Tailscale Serve 反代）
WORKING_PLANE_ROOT="$PWD" pnpm start:remote
# 等价于：
# WORKING_PLANE_ROOT="$PWD" NODE_ENV=production HOST=127.0.0.1 PORT=4100 node dist-server/index.mjs

# 把 tailnet HTTPS 8443 反代到生产服务（配置由 tailscaled 持久化）
tailscale serve --bg --yes --https=8443 http://127.0.0.1:4100
tailscale serve status
```

当前 `tailscale serve status`：

```
https://m1pro-32-512.tailb66df7.ts.net:10000 (tailnet only)
|-- / proxy http://127.0.0.1:60060

https://m1pro-32-512.tailb66df7.ts.net (tailnet only)
|-- / proxy http://127.0.0.1:3773

https://m1pro-32-512.tailb66df7.ts.net:8443 (tailnet only)
|-- / proxy http://127.0.0.1:4100
```

### 2.2 相关配置改动

| 文件 | 改动 |
| --- | --- |
| `vite.config.ts` | `server.allowedHosts: ['.ts.net']`：允许经 Tailscale MagicDNS（`*.ts.net`）访问 Vite 开发服务器（修复原先经 8443→5173 反代返回 `403 Blocked request` 的问题）；生产服务本身不受 Host 白名单限制 |
| `package.json` | 新增 `start:remote` 脚本：`NODE_ENV=production HOST=127.0.0.1 PORT=4100 node dist-server/index.mjs` |
| `docs/step29-tailscale-remote.md` | 本报告 |

### 2.3 部署说明

- **只监听回环**：生产服务绑定 `127.0.0.1:4100`，不监听 LAN / 公网地址；外部只能通过 Tailscale Serve 的 HTTPS 入口访问；
- **HTTPS 与 WebSocket**：Tailscale Serve 负责 TLS（`*.ts.net` 证书）；`graphql-ws` 通过前端的 `wss://<host>:8443/graphql` 连接，已实测 `connection_ack` 成功；
- **账号与工作区**：注册 / 登录继续使用 HTTP-only Cookie `wp_session`（SameSite=Lax，HTTPS 下正常）；新用户注册时由 `joinDefaultWorkspace` 自动加入默认工作区 `Tiny-Agentic-Working-Plane-Apollo`（owner 仍为 `math4mad`），也可在 Settings → Workspaces 新建 / 切换工作区；
- **模型配置**：生产服务启动日志确认读取 `model-config.txt` → `opencode-go/deepseek-v4.1-flash`（`OPENCODE_API_KEY` 只在服务端内存环境变量中）；
- **持久化边界**：Tailscale Serve 配置由 tailscaled 持久化；生产 Node 进程由独立会话启动（`PPID=1`），不随后续终端退出。**机器重启后需重新执行 `pnpm start:remote`**（如需开机自启可再加 LaunchAgent，本次未修改系统级配置）。

## 3. 验收与验证记录

| 项 | 结果 |
| --- | --- |
| Tailscale 状态 | `BackendState=Running`；本机 `m1pro-32-512` 在线（`100.82.35.124`）；对端 `m1rmbp-16-256` 在线（`100.98.46.9`），`tailscale ping` 返回 `pong ... 175ms` |
| 本地生产服务 | `http://127.0.0.1:4100/health` → `200 {"status":"ok","pubsub":"memory"}`；模型配置日志正常 |
| 远程 HTTPS 首页 | `GET https://m1pro-32-512.tailb66df7.ts.net:8443/` → `200 text/html`，`<title>Working Plane</title>`，静态资源路径 `/assets/...` |
| 远程 GraphQL | `POST .../graphql { agentRoles { role model } }` → `UNAUTHENTICATED` 业务响应（非 502 / 403），说明 Serve → 生产服务链路正常 |
| 远程 WebSocket | `graphql-ws` 连接 `wss://m1pro-32-512.tailb66df7.ts.net:8443/graphql`（携带 Cookie）→ `connection_ack` 成功 |
| 远程注册 + 自动加入工作区（验收路径） | 通过远程 URL 调用 `register`（临时探针用户 `tsprobe...`）→ 返回用户并 `Set-Cookie: wp_session`；携带 Cookie 查询 `me` 成功；`myWorkspaces` 返回默认工作区 `Tiny-Agentic-Working-Plane-Apollo`（`isDefault: true`）；`workspace` 返回同一工作区。测试后已从 `accounts.json` / `sessions.json` / `workspaces.json` 精确清理探针用户与成员记录 |
| 对端浏览器实测 | 对端 `m1rmbp-16-256` 可达（ping 成功），但本机无对端 SSH 权限（Permission denied），未在其浏览器内点击操作；请在 m1-16-256 上用同一 tailnet 打开上述 HTTPS 地址完成页面侧验收 |

## 4. 评估与风险

| 项 | 评估 |
| --- | --- |
| 暴露面 | Serve 仅 tailnet（状态显示 `tailnet only`），未使用 Funnel；生产服务监听 `127.0.0.1:4100`，LAN 内其他设备即使能访问本机 IP 也访问不到 4100 |
| 双服务共用数据 | 本地 dev server（4000）与远程生产服务（4100）共用 `.agentworkingplane/` 与 `~/.agentworking-plane/`；当前无并发写入冲突，但长期建议只保留一个服务写入（生产服务用于远程验收，开发时可停用生产或接受文件级串行写入） |
| 进程存活 | 生产进程目前独立会话存活；机器重启 / 主动 kill 后需重启 `pnpm start:remote`；目前未配置 launchd 开机自启 |
| 安全 | 远程入口为 HTTPS（Tailscale 证书）；模型 Key 不暴露到前端；探针用户已清理，默认工作区 owner 仍为原账号 |
| 待确认 | 请用户在对端 `m1rmbp-16-256` 浏览器打开 `https://m1pro-32-512.tailb66df7.ts.net:8443/`，确认登录页显示正常，注册新用户后能看到默认工作区；如有问题再反馈 |

## 5. 下一步

等待用户确认远程页面验收结果；如需要开机自启 / 一键启动脚本，可再添加 LaunchAgent 或 `pnpm remote:up` 脚本。
