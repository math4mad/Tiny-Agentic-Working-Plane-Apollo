# 部署与静态托管指南

本文档说明如何把 Working Plane B/S 版本构建并以**单端口**方式部署：同一个 Node 进程同时托管前端静态文件、GraphQL HTTP 接口、WebSocket 订阅与健康检查。

## 1. 构建与启动

```bash
pnpm install
pnpm build        # 前端构建到 dist/，服务端打包到 dist-server/index.mjs
pnpm start        # NODE_ENV=production node dist-server/index.mjs
```

`pnpm build` 做两件事：

- `build:web`：`tsc -b && vite build --base=/` → `dist/`（资源使用绝对路径 `/assets/...`，支持 SPA 深链）；
- `build:server`：`esbuild server/index.ts --bundle ... --outfile=dist-server/index.mjs` → 单文件 ESM 服务端包（约 2.5MB，已内嵌运行依赖，生产环境只需要 Node.js 运行时；`ws` 的可选原生加速模块 `bufferutil / utf-8-validate` 不需要）。

> 要求 Node.js >= 22.18（与 Apollo Server 要求一致；生产镜像使用 Node 24）。

## 2. 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `4000` | 监听端口（HTTP + WebSocket 同端口） |
| `HOST` | `127.0.0.1` | 监听地址；容器内默认 `0.0.0.0` |
| `WORKING_PLANE_ROOT` | 当前工作目录 / `~/.agentworking-plane/server.json` 偏好 | 默认工作区根目录（数据写入 `<root>/.agentworkingplane/`）；生产建议指向独立数据目录 |
| `WORKING_PLANE_DIST` | 打包文件同级 `../dist` | 自定义前端静态目录路径 |
| `REDIS_URL` | 未设置 | 设置后启用 Redis PubSub，多实例共享实时事件，如 `redis://127.0.0.1:6379` |
| `WORKING_PLANE_TASK_HOOK_URLS` | 未设置 | 逗号分隔的外部任务状态钩子地址；任务状态迁移（含认领自动 `todo->doing`）时 POST `task:status-changed` JSON 事件 |
| `NODE_ENV` | `pnpm start` 设为 `production` | 隐藏 GraphQL 错误堆栈等 |

私有数据目录固定为 `~/.agentworking-plane/`（账号、会话、工作区注册表、Agent Token、服务端配置），生产/多实例部署时需要持久化并共享该目录。

## 3. 单端口服务行为

| 路径 | 处理 |
| --- | --- |
| `POST /graphql` | Apollo Server：查询 / 变更；Cookie 会话与 `Authorization: Bearer wp_agent_...` 均支持 |
| `WS /graphql` | graphql-ws 订阅（`graphql-transport-ws` 子协议） |
| `GET /health` | 健康检查：`{"status":"ok","pubsub":"memory"\|"redis"}` |
| `GET /assets/*` | 带哈希的静态资源，`Cache-Control: public, max-age=31536000, immutable` |
| 其它 GET 路径 | 先尝试匹配 `dist/` 文件；无扩展名的未知路径回退 `index.html`（SPA 路由，如 `/today`、`/projects/xxx`）；带扩展名的缺失资源返回 404 |

- 禁止路径穿越（解析后必须位于 `dist/` 内）；
- `dist/` 不存在时返回提示 `Frontend build not found. Run pnpm build first`（API 仍可用）。

## 4. Docker 部署

仓库提供多阶段 [Dockerfile](../Dockerfile)：

```bash
docker build -t working-plane .

docker run -d --name working-plane \
  -p 4000:4000 \
  -e WORKING_PLANE_ROOT=/data/workspace \
  -v working-plane-data:/data \
  -v working-plane-auth:/home/app/.agentworking-plane \
  working-plane
```

- 容器内默认 `HOST=0.0.0.0`、`PORT=4000`、`WORKING_PLANE_ROOT=/data/workspace`；
- `/data` 与 `/home/app/.agentworking-plane` 需要挂载持久卷；
- 健康检查通过 `GET /health`；
- 启用 Redis：追加 `-e REDIS_URL=redis://redis:6379` 并连接同一网络中的 Redis。

## 5. 多实例部署

```bash
# 先启动一个实例完成共享工作区初始化
REDIS_URL=redis://127.0.0.1:6379 WORKING_PLANE_ROOT=/srv/wp/shared PORT=4000 pnpm start &
REDIS_URL=redis://127.0.0.1:6379 WORKING_PLANE_ROOT=/srv/wp/shared PORT=4001 pnpm start &
```

要求：

1. 所有实例共享同一个 `WORKING_PLANE_ROOT` 与同一个 `~/.agentworking-plane/`（例如 NFS/共享卷）；
2. 设置相同 `REDIS_URL`；
3. 反向代理到多个实例时，HTTP 与 WebSocket 均可轮询/负载均衡（订阅事件经 Redis 广播）；
4. 注意文件写入队列为单进程内串行，跨实例并发写同一工作区 JSON 尚未加分布式锁，见 [step9-redis-pubsub.md](./step9-redis-pubsub.md) 边界说明。

## 6. 反向代理（Nginx 示例）

```nginx
server {
  listen 443 ssl;
  server_name working-plane.example.com;

  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  location /graphql {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
  }
}
```

- 当前会话 Cookie 为 `HttpOnly; SameSite=Lax; Path=/`（未设置 `Secure`）；在 HTTPS 生产环境建议在反向代理层补充安全响应头，并在后续版本为 HTTPS 场景自动添加 `Secure`；
- 若启用企业 SSO / 网关鉴权，可保留应用自身的 Cookie / Agent Token 机制。

## 7. 烟雾检查清单

```bash
curl -s http://127.0.0.1:4000/health
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:4000/
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:4000/today
```

- 浏览器打开 `http://127.0.0.1:4000/` 应进入登录/注册页；
- 登录后创建任务，第二个浏览器会话可实时看到（验证 WebSocket 同端口正常）；
- Agent MCP 使用 `mcp/apollo-mcp.yaml` 指向 `http://127.0.0.1:4000/graphql`（见 [mcp/README.md](../mcp/README.md)）。
