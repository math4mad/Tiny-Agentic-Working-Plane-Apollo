# Step 3 报告：GraphQL 覆盖面扩展（Activity / Workspace / Repo + actor context）

> 日期：2026-12-24
> 对应路线图 Step 3：Activity（Memo/Submission/Review）、Workspace（含 ContextMap / Research）、Repo（Stage/Git/README）迁移到 GraphQL，并让 actor 从 GraphQL context 解析。

## 1. 服务端改动

| 文件 | 说明 |
| --- | --- |
| `server/storage.ts` | 重构为动态根目录：`workspaceInfo()`、`setWorkspaceRoot()`、`getDataDir()`、`getRootDir()`、统一串行队列 `enqueue`、原子写 JSON / 文本 / 删除辅助；初始化 `Memo/`、`Review/`、`Research/` 与 `task-activity.json`、`research.json` |
| `server/storage.ts`（持久化） | 切换后的根目录保存到 `~/.agentworking-plane/server.json`（`WORKING_PLANE_ROOT` 环境变量优先且优先时不再写偏好），重启后仍生效 |
| `server/activity.ts`（新增） | Node 版协作记录服务：Memo 正文写 `Memo/<id>.md`、Review 详细正文写 `Review/<id>.md`、元数据写 `task-activity.json`；支持创建/更新/读取/删除与按任务联动清理 |
| `server/research.ts`（新增） | Node 版研究报告服务：`Research/<id>.md` + `research.json` |
| `server/repo.ts`（新增） | Node 版 Stage 列表/读取、README 读取、Git 提交与 worktree 读取（`node:child_process.execFile('git', args)`，不经 shell；带路径穿越校验） |
| `server/contextMap.ts`（新增） | 重建 `context-map.json`（任务备注 / Memo / Review / Research） |
| `server/context.ts`（新增） | `GraphQLContext { actor }`：解析 `x-working-plane-actor` 请求头（URL 编码 JSON），缺省为 `{ kind: 'human', name: 'Human', modelId: null }` |
| `server/graphql/schema.ts` | 新增 `Actor / Memo / Submission / Review / TaskActivity`、`WorkspaceInfo / ContextEntry / ContextMap / ResearchReport`、`StageFile / GitCommit / GitWorktree / GitTree / ReadmeResult`，以及对应 Query / Mutation；`ContextKind.task_note` 在 resolver 中映射回领域层的 `task-note` |
| `server/graphql/resolvers.ts` | 接入以上服务；`createMemo / createSubmission / createReview` 的 actor 直接取 `context.actor`，输入类型中不含 actor 字段 |
| `server/tasks.ts` | `deleteTask` 联动清理该任务的协作记录（与桌面端 API 行为一致） |
| `server/index.ts` | Apollo Server 泛型接入 `GraphQLContext`，`context: ({ req }) => buildContext({ req })` |

### 新增 GraphQL 操作一览

- Query：`activity(taskId)`、`memoBody(id)`、`reviewBody(id)`、`workspace`、`contextMap`、`researchReports`、`researchBody(id)`、`stages`、`stageBody(name)`、`gitTree`、`readme`。
- Mutation：`createMemo`、`updateMemo`、`createSubmission`、`createReview`、`deleteActivity(kind, id)`、`setWorkspaceRoot(root)`、`createResearch`。

## 2. 前端改动

| 文件 | 说明 |
| --- | --- |
| `src/apollo/activityGraphql.ts`（新增） | Activity / Memo / Submission / Review 查询与变更、正文读取与删除 |
| `src/apollo/workspaceGraphql.ts`（新增） | Workspace、ContextMap、Research 查询与变更 |
| `src/apollo/repoGraphql.ts`（新增） | Stages、StageBody、GitTree、Readme 查询 |
| `src/api/activity.ts` | 全部切换为 Apollo Client；新建 Memo/Submission/Review 时通过 `context.headers['x-working-plane-actor']` 传递参与者（URL 编码 JSON），服务端从 GraphQL context 解析；不再走 `callBackend` / localStorage |
| `src/api/workspace.ts` | 切换为 Apollo Client；`ContextKind.task_note → task-note` 映射；不再依赖 TinyJS 桌面桥 |
| `src/api/repo.ts` | 切换为 Apollo Client |

> 兼容性：React 端仍由现有 Redux saga/界面调用 `src/api/*`，但底层已经全部是 Apollo Client；浏览器（B/S）模式下这些页面现在可正常读取服务端工作区数据。

## 3. 验证记录

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck`（app / node / backend / server） | 通过 |
| `pnpm build` | 通过（仅有 chunk 体积提示） |
| Node 端 GraphQL 集成脚本（20+ 断言） | 全部通过：createTask → createMemo（header actor=Alice）→ updateMemo → memoBody → createSubmission（header actor=agent/pi/model）→ createReview detail（header actor=Bob）→ reviewBody → short review 内联正文 → activity 列表 → workspace → contextMap（含 task_note/memo/review）→ createResearch / list / body → stages / stageBody → gitTree → readme → deleteActivity → deleteTask 联动清理协作记录 |
| `setWorkspaceRoot` | 切到临时目录后自动生成完整 `.agentworkingplane/` 结构；重启 Node 服务后仍指向上次选择的目录（使用临时 `HOME` 验证，随后已清理） |
| Playwright 无头浏览器（5176） | 无 console error/warning、无 pageerror：任务详情添加 Memo、记录 Submission、添加 Detailed Review，刷新后三者均持久化；文件写入 `Memo/*.md`、`Review/*.md` 与 `task-activity.json` |
| Playwright 设置面板 | 打开 Settings → Workspace 能读取到 `rootDir` / `.agentworkingplane`、上下文地图与研究报告区块，不再显示“仅桌面端”占位 |
| 数据清理 | 测试任务、Memo/Review 文件、Research 文件与索引均已清理，`tasks.json = []`、`task-activity.json` 为空、`research.json = { reports: [] }`、`context-map.json` 已重建为空 |

验证后后台服务已停止。

## 4. 已知边界（进入 Step 4 前）

1. **actor 仍不是可信身份**：目前由客户端请求头传入，resolver 不再信任 payload 但客户端仍可自报。Step 4 接入 User / Session 后由服务端 `context` 解析真实用户，忽略/校验该请求头（或移除）。
2. **无并发控制**：`enqueue` 只保证单进程内串行；无 `version` / 乐观锁。
3. **无实时同步**：仍靠页面刷新或重新查询，无 Subscriptions。
4. **ContextMap**：每次查询触发重建并写盘，后续可改为写操作后增量更新或加缓存。
5. **Agent / MCP / Docs**：`agent:*`、`mcp:status`、`docs:info` 仍未迁移（依赖 TinyJS 桌面端 pi 子进程/静态服务）；其中 docs 静态服务后续可单独迁移。
6. **Repo 读取的是 Node 服务进程的本机文件系统**：B/S 多用户部署时，Stage/README/Git 信息反映的是服务端工作区仓库；如需按用户仓库隔离，需要 Step 4 的租户/工作区模型配合。
7. **`multiple-user.md` 六字段**：按约定仍未引入，在 Step 4 与身份体系一起加入。

## 5. 下一步（待批准）

Step 4 建议范围（多用户基础）：

- User / Session / 简易登录（或 token）与 GraphQL context 身份解析；移除客户端自报 actor 的信任。
- Task 六字段最小集：`assigneeId / reporterId / version / updatedAt / claimedBy / blockers`，并按 `multiple-user.md` 约束设计：
  - 若后续采用 PouchDB/CouchDB 复制，冲突检测交给 `_rev`，`version` 仅作业务展示/排序；
  - `claimedBy` 配套 `claimedAt` 与超时自动释放；
  - `blockers` 查询时从依赖关系动态计算（不落存储或允许最终一致）。
- 乐观并发控制（更新携带 `version`，冲突返回可读错误）、按用户过滤/「我的任务」、审计字段 `reporterId`。

请确认是否按此范围进入 Step 4，或调整优先级。
