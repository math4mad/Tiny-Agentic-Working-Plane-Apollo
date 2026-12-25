# Step 12 报告：Area / Project 迁移到服务端 GraphQL（按工作区共享）

> 日期：2026-12-24
> 背景：用户指出「创建多个项目时，怎么区分工作区」。此前 Area/Project 仍存在浏览器 localStorage，同一工作区内所有用户不共享，且前端 URI 使用的 `workspaceId` 还是本地 `workspace-local`。本步将其迁移到服务端，按工作区隔离并由成员共享。

## 1. 服务端

| 文件 | 改动 |
| --- | --- |
| `src/domain/workspace.ts` | 新增 `WorkspaceOrganization extends WorkspaceState`（包含真实服务端 `workspaceId + areas + projects`） |
| `server/workspaceOrg.ts`（新增） | 按当前工作区数据目录读写 `<root>/.agentworkingplane/projects.json`（`{ areas, projects }`）；缺省返回默认示例 `Product` / `Tiny-Agentic-Working-Plane`（与旧前端种子一致）；`getWorkspaceOrg` / `createArea` / `createProject`，名称与长度校验、Area 不存在时归为未分组 |
| `server/graphql/schema.ts` | 新增 `Area`、`Project`、`WorkspaceOrganization`、`CreateProjectInput`；`Query.workspaceOrg`、`Mutation.createArea / createProject`、`Subscription.workspaceOrgChanged` |
| `server/graphql/resolvers.ts` | `workspaceOrg` 与订阅需要 `WORKSPACE_READ`；`createArea / createProject` 需要 `WORKSPACE_WRITE`；创建成功后发布 `WORKSPACE_ORG_CHANGED` 事件（payload 携带 `workspaceId`，订阅按当前工作区过滤，实时同步给同工作区成员） |
| `mcp/operations/` | 新增 `ListWorkspaceOrg.graphql`、`CreateArea.graphql`、`CreateProject.graphql`；`mcp/schema.graphql` 已重新生成 |

数据隔离：每个工作区有独立 `projects.json`；默认工作区写入其 `.agentworkingplane/`，新建工作区写入各自根目录，互不影响。

## 2. 前端

| 文件 | 改动 |
| --- | --- |
| `src/apollo/workspaceOrgGraphql.ts`（新增） | `WorkspaceOrg` 查询、`CreateArea` / `CreateProject` mutation、`WorkspaceOrgChanged` 订阅（fragments：AreaFields / ProjectFields / WorkspaceOrgFields） |
| `src/api/workspaceOrg.ts`（新增） | `fetchWorkspaceOrg`、`createWorkspaceArea`、`createWorkspaceProject`（Apollo Client，network-only 读取） |
| `src/store/workspaceSlice.ts` | 移除 localStorage 读写与前端种子；初始状态为空；新增 `orgLoaded` 用服务端 `WorkspaceOrganization` 整体替换；`areaAdded / projectAdded` 接收服务端返回对象 |
| `src/store/index.ts` | 移除 `saveWorkspace` 订阅落盘 localStorage 逻辑 |
| `src/components/RootLayout.tsx` | 登录后挂载时调用 `fetchWorkspaceOrg` 并 `orgLoaded`，设置真实服务端 `workspaceId` 与项目列表 |
| `src/hooks/useRealtimeSync.ts` | 新增 `workspaceOrgChanged` 订阅：其他成员创建 Area/Project 时实时 `orgLoaded` 更新 Redux |
| `src/components/WorkspaceDialog.tsx` | 创建 Area/Project 改为调用服务端 mutation，成功后用返回值更新 Redux 并回调 `onCreated(project.id)`；增加提交中禁用与错误处理 |

效果：
- 新建的项目/ Area 保存在当前工作区的服务端 `projects.json`，任何成员/浏览器都能看到（不再依赖本地 localStorage）；
- 前端任务 URI / 分享链接使用的 `workspaceId` 现在来自服务端 `workspaceOrg.workspaceId`；
- 切工作区（重新加载后 `fetchWorkspaceOrg`）读取目标工作区自己的 Area/Project。

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | 通过（重新生成 `dist/`、`dist-server/index.mjs` 与 `mcp/schema.graphql`） |
| GraphQL 集成脚本（7 项断言全部通过） | - `workspaceOrg` 返回与服务端 `workspace.workspaceId` 一致的 id，以及默认种子 Area/Project<br>- Alice 创建 `Personal` Area 与 `Personal Project`；Bob 查询 `workspaceOrg` 立即可见<br>- Bob 的 WebSocket `workspaceOrgChanged` 收到 Alice 新建 `Realtime Project` 的事件<br>- 新建独立工作区后其 `workspaceOrg.workspaceId` 为新工作区 id，只有种子项目；在其下创建的项目不出现在默认工作区<br>- 仅 `WORKSPACE_READ` 的 Agent Token 可读 `workspaceOrg`，但 `createProject` 返回 `FORBIDDEN / WORKSPACE_WRITE` |
| Playwright 生产端到端（4030，临时 HOME / 工作区根目录） | 通过且无 console error/warning：<br>- 浏览器 localStorage 中不再有 `working-plane.workspace.v1`<br>- Alice 侧栏点「New project」创建 `Team Alpha`，自动进入 `/projects/<uuid>` 且侧栏出现该<br>- Bob 的独立浏览器上下文无需刷新，实时出现 `Team Alpha`<br>- 全新浏览器上下文分别登录 Alice/Bob，均能看到持久化的 `Team Alpha` 与 `Personal Project`，点击可进入项目页 |
| 实例更新 | 已重新构建并重启生产实例：`http://127.0.0.1:4000/`（默认工作区仓库内 `.agentworkingplane/`） |
| 清理 | 测试临时 HOME / 工作区目录、测试工作区并停止；测试服务进程已清理 |

## 4. 已知边界

1. **旧 localStorage 项目不迁移**：之前保存在浏览器 `working-plane.workspace.v1` 的自定义 Area/Project 不会自动导入服务端；新服务端从默认种子或空开始。如需迁移可写一次性导入脚本。
2. **只支持创建**：当前提供 `createArea / createProject`，暂未提供重命名、删除、移动项目、调整排序。
3. **项目内数据仍共享**：同一工作区下不同 Project 共用同一 `tasks.json` / 协作记录 / Research / Stage，只通过 `Task.projectId` 做逻辑分组；若需按 Project 物理隔离，应拆成独立工作区。
4. **页签配置仍本地**：每个项目的可见页签/顺序（`useProjectTabs`）仍保存在浏览器 localStorage，属于个人界面偏好；不是共享项目定义。
5. **并发写**：`projects.json` 与服务端其他 JSON 一样使用单进程串行队列；多实例并发写仍未加分布式锁。
6. **种子数据**：每个无 `projects.json` 的工作区首次读取都会看到默认 `Product / Tiny-Agentic-Working-Plane` 示例；可选后续改为新工作区默认空列表。
