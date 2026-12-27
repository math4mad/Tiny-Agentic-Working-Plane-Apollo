# Step 43 实现与评估：API 文档自动化改进（PR 校验 / 服务端 API 覆盖 / 告警清零）

> 日期：2026-12-27
> 来源任务：`f1484c70-5db9-45f9-a95a-d8d7d30aad6d`（API 文档实现是否是自动完成？）
> 对应 Proposal：`b0aab865-5a8c-4dc8-b0f9-98eda00e8277`（API 文档自动化改进（PR 校验 / 服务端 API 覆盖 / 告警清零））
> 子任务：`26206333-9ef8-45a8-a559-c28179a302a3`（Step 1）/ `b32e8fc3-0c4d-40c4-ac72-d1fb6fccc016`（Step 2）/ `c93d135f-2067-4384-b22c-ee19f4223b52`（Step 3）

## 1. 结论

按 Proposal 的三步完成 API 文档自动化补齐：

1. **Step 1：PR 阶段文档/站点校验**：新增 `.github/workflows/docs-check.yml`，在 `pull_request` 命中相关路径或手动 `workflow_dispatch` 时执行 `pnpm install --frozen-lockfile` + `pnpm site:build`（只校验、不部署、无写入权限）；同时在 `eslint.config.mjs` 中为桌面壳 JS 补上浏览器全局变量、忽略生成的 Neutralino 产物，使 `pnpm check` 的 lint 门禁恢复通过。
2. **Step 2：TypeDoc 覆盖服务端 `server/`**：新增 `tsconfig.docs.json`（同时包含 `src` + `server`，`types: ["vite/client", "node"]`），`typedoc.json` 的 `entryPoints` 扩展为 `["src", "server"]` 并改用该 tsconfig；同步更新 `.github/workflows/pages.yml` / `docs-check.yml` 的 paths（加入 `server/**`、`tsconfig.server.json`、`tsconfig.docs.json`、`app/README.md`），并更新站点资源卡、`llms.txt`、`README.md` 的覆盖范围说明。生成结果包含 **56 个 `server/*` 模块 + 186 个 `src/*` 模块**（`docs/api` 约 21MB）。
3. **Step 3：TypeDoc 告警清零**：为 `reselect` 内部类型配置 `externalSymbolLinkMappings`，导出被引用但未导出的 5 个类型（`TodoRoot`、`WorkspaceRoot`、`StoredAttachment`、`AccessContext`、`ZipEntry`），并开启 `treatWarningsAsErrors: true` 防止告警回退。`pnpm run docs` 输出 **0 errors / 0 warnings**（Node 的 `DEP0205 module.register()` 弃用提示来自 `scripts/typedoc-register.mjs`，不属于 TypeDoc 告警）。

整体仍然保持「源码/注释由人维护，`docs/api` 与 `site/dist` 生成物不入库；push main / 手动触发生成并发布，PR 阶段提前校验」。

## 2. 改动内容

| 路径 | 说明 |
| --- | --- |
| `.github/workflows/docs-check.yml`（新增） | PR / 手动触发的只读校验工作流：`pnpm install --frozen-lockfile` + `pnpm site:build`，不部署 gh-pages；paths 覆盖 `src/**`、`server/**`、`site/**`、`docs/**/*.md`、`README.md`、`app/README.md`、`llms.txt`、`typedoc.json`、`tsconfig.app.json`、`tsconfig.server.json`、`tsconfig.docs.json`、`scripts/typedoc-*.mjs`、`assets/**`、`package.json`、`pnpm-lock.yaml` |
| `.github/workflows/pages.yml` | 部署 workflow 的 paths 增加 `server/**`、`tsconfig.server.json`、`tsconfig.docs.json`、`app/README.md`；服务端代码或 docs tsconfig 变化也会触发站点重新生成 / 发布 |
| `tsconfig.docs.json`（新增） | 继承 `tsconfig.app.json`，合并 `types: ["vite/client", "node"]`、`target/lib: ES2023`、`include: ["src", "server"]`，供 TypeDoc 使用（不影响 `tsc -b` / 构建） |
| `typedoc.json` | `entryPoints: ["src", "server"]`、`tsconfig: "tsconfig.docs.json"`、`treatWarningsAsErrors: true`、`externalSymbolLinkMappings.reselect`（`__type.resultFunc` / `__type.memoizedResultFunc` / `__type.dependencies` / `__type.recomputations` / `__type.dependencyRecomputations` / `WeakMapMemoizeOptions.maxSize` → `#`） |
| `src/store/todoSelectors.ts` / `src/store/workspaceSelectors.ts` | 导出 `TodoRoot` / `WorkspaceRoot`（补文档注释），消除「被引用但未包含在文档中」告警 |
| `server/attachments.ts` / `server/taskAccess.ts` / `server/zip.ts` | 导出 `StoredAttachment` / `AccessContext` / `ZipEntry`，消除服务端文档告警 |
| `eslint.config.mjs` | 忽略 `app/bin/**`、`app/dist/**`、`app/.tmp/**`、`app/resources/js/neutralino.js`、`neutralino.d.ts`；为 `app/resources/js/**/*.js` 配置浏览器全局变量（`Neutralino`、`NL_WORKING_PLANE_DEFAULT_URL`） |
| `app/resources/js/launcher.js` / `fallback.js` | `catch (_)` 改为可选 catch 绑定，通过 lint（无行为变化） |
| `site/src/landing/Resources.tsx` | TypeDoc 资源卡说明改为「从 `src/` 与 `server/` 的源码与 JSDoc 生成」 |
| `llms.txt` | TypeDoc API 说明更新为 `src/` 与 `server/`；`pnpm run docs` 备注保持 |
| `README.md` | 更新项目主页章节：TypeDoc 覆盖 `src/` + `server/`、发布 `app/README.md` 直链、`server/**` 等触发路径与 PR `docs-check` 校验说明；文档索引加入 Step 43 |

## 3. 验证记录

环境：macOS（darwin arm64，Node v26.15.1，pnpm 12.21.0）。

| 验证项 | 命令 / 方法 | 结果 |
| --- | --- | --- |
| 工作流 YAML 合法 | 使用仓库 `yaml` 依赖解析 `.github/workflows/docs-check.yml` 与 `pages.yml` | 通过 |
| TypeDoc 仅 src（基线） | `pnpm run docs` | 通过；`Found 0 errors and 72 warnings`（2 个未导出类型 + 70 个 reselect `@link` 告警） |
| TypeDoc 加入 server 初步尝试 | `entryPoints: ["src","server"]` + 原 `tsconfig.app.json` | 通过但增加 54 个"entry point 未被 tsconfig include"告警（126 warnings） |
| TypeDoc `src` + `server` + `tsconfig.docs.json` | 新建 `tsconfig.docs.json` 后 `pnpm run docs` | 通过；75 warnings（72 + 3 个服务端未导出类型）；生成 56 个 `server/*` + 186 个 `src/*` 模块；`docs/api` 约 21MB |
| 告警清零（最终） | 导出 5 个类型 + `externalSymbolLinkMappings` + `treatWarningsAsErrors: true` → `pnpm run docs` | 通过：`exit 0`，TypeDoc 输出 0 errors / 0 warnings（仅 Node `DEP0205` 弃用提示） |
| 完整项目校验 | `pnpm check`（`tsc -b` + `eslint .` + `vitest run` + `check:runtime`） | 通过：lint 通过；16 个测试文件 / 132 个测试通过；runtime 数据检查通过（50 个允许的 report 文件） |
| 站点类型检查与构建 | `pnpm site:typecheck`、`pnpm site:build` | 通过：`site/dist` 生成，`site/dist/api` 含完整 TypeDoc，构建日志无 TypeDoc warning |
| 服务端文档内容抽查 | `ls docs/api/modules | grep -c '^server'` / `^src` | 56 个 `server*` 模块、186 个 `src*` 模块 |
| 未在远端验证 | GitHub Actions 实际运行（本次未 push）；PR 触发路径在 GitHub 上的命中行为 | 工作流语法与本地等价命令已验证；push 后由 GitHub Actions 执行确认 |

## 4. 评估与风险

| 项 | 评估 |
| --- | --- |
| 自动化程度 | API 文档仍由源码 / 类型 / TSDoc 自动生成，无需手写 HTML；新增 PR 校验后，在合并前就能发现 TypeDoc 构建失败或（因 `treatWarningsAsErrors`）新增告警，`push main` / 手动触发仍自动部署到 `gh-pages` |
| 服务端覆盖 | `server/` 已纳入 TypeDoc，GraphQL resolver / 存储 / Agent 运行时的公开导出与注释进入 `docs/api`；但 GraphQL SDL（`mcp/schema.graphql`）与 `docs/*.md` 仍为独立维护内容，不在 TypeDoc 范围 |
| 文档体积与耗时 | `docs/api` 从约 14MB 增至约 21MB（56 个 server 模块 + server 依赖类型），`pnpm site:build` 仍可正常完成；PR 校验会增加一次站点构建耗时（可接受） |
| 严格告警策略 | `treatWarningsAsErrors: true` 让新增未导出类型 / 失效 `@link` 直接导致 `pnpm run docs` / CI 失败，避免告警重新累积；如未来确需临时放行某类告警，可显式调整 `typedoc.json` 的映射或使用 `@intentionallyNotExported` |
| 已知非 TypeDoc 提示 | Node 26 对 `module.register()` 输出 `DEP0205` 弃用警告（来自 `scripts/typedoc-register.mjs` 的 TypeScript 6 兼容钩子），不影响生成；如需消除可另评估迁移 `module.registerHooks()` |
| 权限与发布 | `docs-check.yml` 仅 `contents: read`、不部署；`pages.yml` 部署权限与触发路径保持原模式并扩展 server/docs 配置，不使用额外密钥 |

## 5. 下一步（可选）

- push 后确认 GitHub Actions 中 `Check API docs and project site` 在 PR 上正常执行，以及 `Deploy project site to GitHub Pages` 发布最新 `docs/api`；
- 如需进一步消除 Node `DEP0205` 提示，可升级 `scripts/typedoc-register.mjs` / `typedoc-loader.mjs` 到 `module.registerHooks()` 并回归 TypeDoc 生成。
