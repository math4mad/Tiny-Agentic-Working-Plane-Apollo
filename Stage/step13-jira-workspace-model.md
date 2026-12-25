# Step 13 报告：按 Jira 模式收敛工作区模型（纯应用内管理）

> 日期：2026-12-24
> 背景：确认采用 Jira / SaaS 多租户模型：Workspace 是应用内租户/空间，任务、项目、文档都在应用内创建；不再向用户暴露「服务器目录 / 外部路径导入」概念。

## 1. 改动

### GraphQL / 服务端

| 项 | 改动 |
| --- | --- |
| `CreateWorkspaceInput` | 移除 `rootDir`，只保留 `name` |
| `WorkspaceSummary` | 移除 `rootDir`（只返回 `id / name / isDefault / ownerId / createdAt`） |
| `WorkspaceInfo` | 移除 `rootDir / dataDir`（只返回 `workspaceId / name`） |
| `Mutation.setWorkspaceRoot` | 移除（不再允许通过 API 切换或暴露服务器目录；默认工作区根路径仅由运维环境变量 `WORKING_PLANE_ROOT` / 服务配置决定） |
| `server/workspaces.ts` | `createWorkspace({ name }, ownerId)` 只能由服务端自动生成受管目录 `<默认工作区根>/workspaces/<workspaceId>`；移除 `setCurrentWorkspaceRoot` |
| `server/storage.ts` | `workspaceInfo()` 只返回 `{ workspaceId, name }`（路径信息保留在内部运行目录中） |
| `server/graphql/resolvers.ts` | 对应移除 `setWorkspaceRoot`、`rootDir` 字段映射 |

### 前端

| 文件 | 改动 |
| --- | --- |
| `src/shared/workspaceApi.ts` | `WorkspaceInfo` 去掉 `rootDir / dataDir`；`WorkspaceSummary` 去掉 `rootDir` |
| `src/apollo/workspaceGraphql.ts`、`workspacesGraphql.ts` | fragment 去掉路径字段；移除 `SetWorkspaceRoot` mutation |
| `src/api/workspace.ts` | 移除 `changeWorkspaceRoot` |
| `src/components/settings/WorkspaceSettings.tsx` | 移除「仓库目录 / 当前数据目录 / 工作区根目录输入 / 切换根目录」；改为只读「当前工作区」信息（名称 + workspaceId）；不再显示任何服务器路径 |
| `src/components/settings/WorkspacesSection.tsx` | 工作区列表不再显示 `rootDir` 路径；提示改为「独立的应用内空间，拥有各自的任务、项目与成员列表」 |
| `src/components/settings/registry.ts` | 工作区设置提示改为「工作区成员、上下文地图与研究报告」 |
| `src/i18n/translations.ts` | 补充对应文案 |

### 保留行为

- 默认工作区仍通过运维环境变量 `WORKING_PLANE_ROOT`（或服务端持久化配置）决定数据落在服务器哪个卷；
- 新建工作区的数据目录由服务端自动创建，前端只按 `workspaceId` 切换（Cookie `wp_workspace`）；
- Area / Project / Task / Memo / Review / Research 全部在应用内创建并保存在对应工作区数据目录；
- 历史的 Stage / README / GitTree 页签暂保留为只读的「可选仓库集成」入口（按之前约定后续再处理），不影响工作区创建与使用。

## 2. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 通过；重新生成 `mcp/schema.graphql` |
| 生产服务 GraphQL 检查（4033，临时 HOME/根目录） | - `workspace` 仅返回 `workspaceId / name`（无路径字段）<br>- `createWorkspace(input: { name: "Apollo-Test" })` 成功，只返回 `id / name / isDefault / ownerId / createdAt`（无 `rootDir`）<br>- `myWorkspaces` 正常列出两个工作区且无路径字段<br>- 新工作区 `workspaceOrg` 默认项目名为 `Apollo-Test`<br>- `setWorkspaceRoot` mutation 已不存在（GraphQL validation 报错） |
| Playwright 生产 UI（4033） | 登录后侧栏显示当前工作区名称；Settings → Workspace 显示「我的工作区」列表与当前工作区信息；页面内不再出现 `/private/var/...`、`.agentworkingplane`、`仓库目录 / Workspace folder` 等路径概念；无 console 错误/警告 |
| 清理 | 临时 HOME / 工作区根目录与测试进程已清理；已重新构建并重启正式实例 |

## 3. 已知边界

1. **默认工作区仍是服务器目录映射**：为了兼容已有数据，默认工作区落在 `WORKING_PLANE_ROOT`（默认 cwd）下的 `.agentworkingplane/`；新建工作区均在受管目录 `<默认根>/workspaces/<id>`。运维可通过环境变量指定服务端数据卷，普通用户不可见/不可改。
2. **旧工作区路径数据**：已创建的历史工作区记录仍保留内部 `rootDir/dataDir` 路径，但不再通过 GraphQL 或 UI 暴露；功能不受影响。
3. **Agent 不能创建 Workspace**：`createWorkspace` 仍仅限 Human 会话（Agent 权限 Scope 收紧与路径安全此前已讨论，如需开放需单独加 scope 与受管路径限制）。
4. **Stage / README / GitTree**：仍读取当前工作区内部数据目录（或默认工作区的服务器目录）下的文件，作为可选集成保留，后续可改为应用内文档或独立 Git 连接。
