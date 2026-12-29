# 轻量 Initiative（Plane P2-3a）

> 来源：Plane P2 评估报告 `research-plane-p2-evaluation.md` §3；仅实现获批的轻量跨项目 Initiative，不改 Proposal / Project 语义，不做 Customer / Teamspace / 完整 Release 实体。

## 模型与存储

- `<dataDir>/initiatives.json`（`{ initiatives: Initiative[] }`）：
  - `id, title, description, status(draft|active|paused|completed), priority(high|medium|low), ownerId?, targetDate?(yyyy-mm-dd), projectIds[], parentId?, version, createdAt, updatedAt, createdBy`
- 校验：标题 1–120 单行；描述 ≤4000；`projectIds` 必须全部存在；`ownerId` 必须是当前工作区成员；`targetDate` 为 `yyyy-mm-dd`；`parentId` 必须存在、禁止自引用与超过单层父级；`expectedVersion` 乐观锁。
- 删除 Initiative 不删除项目，仅解除子项 `parentId`；项目删除/归档行为不在本切片。

## GraphQL / MCP / 权限

- Query：`initiatives` / `initiative(id)`（需 `WORKSPACE_READ`；按项目可见性过滤：guest 作用域只能看到包含被邀请项目的 Initiative，无项目的 Initiative 对 guest 隐藏；`Initiative.projects` 返回当前主体可见的关联项目）。
- Mutation：`createInitiative(input)` / `updateInitiative(input)` / `deleteInitiative(id)`（仅 Human 工作区 owner/admin；审计 `initiative.created/updated/deleted`，detail 记录 title/projects/status/version，不记录敏感正文）。
- MCP：`Initiatives` / `GetInitiative`（`WORKSPACE_READ`）与 `CreateInitiative` / `UpdateInitiative` / `DeleteInitiative`（`WORKSPACE_WRITE`，Human-only）；schema 与 operations 已重新生成。

## 测试

- `tests/server/initiatives.test.ts`：成员写拒绝；创建（标题归一化/多项目/owner/targetDate）；更新乐观锁/版本冲突/项目切换；非法项目/负责人/日期校验；单层父级约束；成员可读列表/详情；删除并审计 `initiative.created/updated/deleted`。

## 已知边界

- 本切片未新增前端 Initiative 管理面板（GraphQL / MCP 可管理；后续可加侧栏/项目页 UI）；
- 进度未在 Initiative 上冗余存储（可由关联项目任务派生，后续 UI 查询时实现）；不包含跨项目权限继承外的特殊访问控制。
