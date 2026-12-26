# Step 35：服务端 bundle 瘦身与冷启动基线评估

> 日期：2026-12-26
> 对应任务：`4db9fdd9-b0e1-45d1-baf0-0f321a97251e`（Muse-glimer Review 改进计划 · 服务端 bundle 与冷启动）

## 基线数据（macOS，生产构建）

- 构建命令：`pnpm build`
- 产物：`dist-server/index.mjs` = **26 MB**（27,051,870 bytes）
- 启动命令：`NODE_ENV=production HOST=127.0.0.1 PORT=4199 node dist-server/index.mjs`
- 冷启动到 `GraphQL server ready`：约 **2.18 s**
- 启动就绪后常驻 RSS：约 **278 MB**（284,800 KB）

## 体积来源与可行性评估

1. **Mastra 运行时依赖**：`server/agent/runtime.ts` 在模块加载时引入 `@mastra/core`，并且 GraphQL resolver 直接引用 Agent 运行时，因此 Mastra 及其传递依赖（模型路由、工具、observability、libsql 等）被打入单个 `dist-server/index.mjs`。
2. **外部化依赖评估**：
   - Docker 运行时镜像已经复制 `node_modules`（供 `@libsql/client` 原生绑定使用），因此将部分依赖标记为 esbuild external 可以减少单文件体积；
   - 但依赖仍会从 `node_modules` 加载，冷启动时间与内存并不会等量下降，且 ESM external 清单维护成本较高，容易出现漏打包 / 版本不一致问题。
   - 结论：**暂不做 external 化改造**，保留单文件部署的简单性；若后续启动时间成为瓶颈，优先评估将 Agent Runtime 改为首次调用时动态 import（并配合按需初始化 Mastra），再根据 profiling 结果决定。
3. **监控建议**：
   - 在部署环境记录启动耗时（`GraphQL server ready` 时间戳）与 RSS 基线；
   - 对 Agent Runtime 首次调用延迟单独建指标，区分服务端启动与模型请求耗时。

## 验证

- 基线数据来自真实生产 bundle 启动测量，可复现：重新 `pnpm build` 后以不同 `PORT` 启动并记录时间 / RSS。
- 未改变运行行为；本次仅完成评估与监控建议。
