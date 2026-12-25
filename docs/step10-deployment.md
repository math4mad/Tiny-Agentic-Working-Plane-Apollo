# Step 10 报告：静态部署打包

> 日期：2026-12-24
> 顺序优化项 4：生产构建静态托管（单端口服务前端 dist + GraphQL + WebSocket）、健康检查、服务端单文件打包、Dockerfile 与部署文档。

## 1. 改动文件

| 文件 | 改动 |
| --- | --- |
| `server/index.ts` | - `HOST` 可通过环境变量配置（默认 `127.0.0.1`，容器可设 `0.0.0.0`）；<br>- 新增 `GET /health`：返回 `{ status: 'ok', pubsub: 'memory' \| 'redis' }`；<br>- 新增静态文件托管：读取 `WORKING_PLANE_DIST` 或默认 `../dist`；GET/HEAD 支持；MIME 类型映射；`/assets/*` 长期强缓存（`immutable`），其他文件 `no-cache`；SPA 回退 `index.html`；带扩展名缺失资源 404；路径穿越 403；`X-Content-Type-Options: nosniff`；<br>- 启动日志增加 `Frontend dist: <path>` |
| `package.json` | - `build:web`: `tsc -b && vite build --base=/`（静态托管根路径，支持 SPA 深链）；<br>- `build:server`: `esbuild server/index.ts --bundle --platform=node --format=esm --external:bufferutil --external:utf-8-validate --banner:js=... --outfile=dist-server/index.mjs`（内嵌依赖，注入 `require = createRequire(import.meta.url)` 兼容 CJS 依赖动态 require）；<br>- `build`: `pnpm build:web && pnpm build:server`；<br>- `start`: `NODE_ENV=production node dist-server/index.mjs` |
| `.gitignore` | 增加 `dist-server`、`workspaces` |
| `Dockerfile`（新增） | 多阶段构建：`node:24-alpine` 构建阶段安装 pnpm@12.21.0、`pnpm install --frozen-lockfile`、`pnpm build`；运行阶段仅复制 `dist/`、`dist-server/`、`package.json`，非 root 用户 `app`，默认 `HOST=0.0.0.0`、`PORT=4000`、`WORKING_PLANE_ROOT=/data/workspace`，挂载 `/data` 与 `/home/app/.agentworking-plane`，内置 `/health` HEALTHCHECK |
| `.dockerignore`（新增） | 排除 `node_modules / dist / dist-server / .agentworkingplane / workspaces / .git` 等 |
| `docs/deployment.md`（新增） | 环境变量、单端口行为、本地构建启动、Docker、多实例、Nginx 反向代理（含 WebSocket Upgrade）、烟雾检查清单 |
| `README.md`（新增） | 项目特性、开发/生产快速开始、MCP 入口、文档索引、目录结构 |

## 2. 生产运行方式

```bash
pnpm install
pnpm build        # dist/ + dist-server/index.mjs
PORT=4020 HOST=127.0.0.1 WORKING_PLANE_ROOT=/data/workspace pnpm start
```

- 访问 `http://127.0.0.1:4020/` 直接加载前端；
- `/graphql`（HTTP/WS）与 `/health` 同端口提供；
- 前端资源使用绝对路径 `/assets/...`，任意 SPA 路由（如 `/today`、`/projects/xxx`）刷新回退到 `index.html`。

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 通过；生成 `dist/index.html`、`dist/assets/*` 与 `dist-server/index.mjs`（约 2.5MB） |
| 服务端打包问题修复 | 1) 首次 `--packages=external` 运行时 Node ESM 无法解析 `fp-ts/function` 目录导入 → 改为内嵌全部依赖并 external 可选原生模块 `bufferutil/utf-8-validate`；2) 打包后 CJS 依赖动态 require `node:diagnostics_channel` 报错 → 增加 `--banner:js` 注入 `createRequire(import.meta.url)` 后正常运行 |
| 生产服务 curl 检查（端口 4020，临时 HOME / WORKING_PLANE_ROOT） | `/health` 返回 200 JSON（`pubsub: memory`）；`/` 200 `text/html`；`/today` 200 `text/html`（SPA 回退）；`/assets/index-*.js` 200 `text/javascript`（约 1.09MB）；`/assets/nope.js` 404；`/../package.json` 404 |
| Playwright 生产端到端（直接访问 4020，无 Vite 代理） | 两个浏览器上下文注册 dana / erin → 应用正常加载；dana 创建 «Prod realtime task» → erin 通过同源 WebSocket 实时收到；深度链接 `/projects/does-not-exist` 刷新后 SPA 正常加载；两侧 console 无 error/warning |
| 清理 | 测试用临时 HOME / 工作区目录与服务进程已停止清理；`dist/` 与 `dist-server/` 构建产物保留 |

## 4. 已知边界

1. **Dockerfile 未在本机实际构建**（本机 Docker daemon 未运行）；多阶段构建步骤与依赖已按生产启动验证过的 `pnpm build` + `node dist-server/index.mjs` 编写，首次在 Docker 环境使用时建议先 `docker build` 验证。
2. **Cookie Secure 标记**：当前 Cookie 为 `HttpOnly; SameSite=Lax; Path=/`，未根据 HTTPS 自动添加 `Secure`；建议在 HTTPS 反向代理层处理或后续按 `NODE_ENV/反代头` 增加。
3. **静态文件**：使用 `readFile` 整文件读取（构建产物单文件约 1MB，足够；后续可换流式/ETag/压缩）；未内置 gzip/brotli 压缩，可交给 Nginx/CDN。
4. **单端口路径**：假定应用部署在域名根路径 `/`；如需子路径部署需同时调整 Vite `base` 与前端链接/GraphQL 路径。
5. **Node 依赖**：`pnpm start` 需要 Node.js >= 22.18；打包后的 `dist-server/index.mjs` 已内嵌依赖，但 `ws` 的可选原生加速模块未打包（不影响功能）。
6. **MCP**：`mcp/apollo-mcp.yaml` 默认指向 `http://127.0.0.1:4000/graphql`，生产端口不同时修改配置或通过反向代理保持 4000。

## 5. 下一步（按顺序）

下一项：**桌面端 TinyJS 桥退场**（清理旧 TinyJS 后端/桥与 localStorage 回退路径，或明确保留策略）。待确认后实施。
