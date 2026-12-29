# Asana P1 吸纳（feature/Asana）

依据 `.agentworkingplane/Research/research-asana-app.md` 第 6.2 节 P1 清单，在 P0 tag `asana-p0` 之后按顺序落地。所有能力遵守现有 private / 项目角色 / Agent Token 范围、预算、审计与证据门禁。

## P1-8 Portfolio / Program 只读组合视图

- **领域聚合**：`src/domain/portfolio.ts` 的 `buildPortfolioReport` 输入已按可见性过滤的项目、任务、项目更新、里程碑、工时映射；输出每个项目的健康度（最新 ProjectUpdate）、完成率、活跃/逾期/高优任务数、里程碑达成数、tracked/estimate 分钟与最近更新摘要；按健康度风险优先排序。
- **权限过滤**：`server/portfolio.ts` 先经 `ensureProjectAccess` + 项目可见性（guest/项目角色/Agent `allowedProjectIds`）、任务 `canViewTask`（private 不泄漏）聚合；支持 `initiativeId`（校验 Initiative 可见性与全部关联项目可见，否则拒绝）与 `projectIds` 过滤；工时复用 `trackedMinutesMap()`。
- **GraphQL / MCP**：Query `portfolio(initiativeId, projectIds): PortfolioReport!`（需 `WORKSPACE_READ`）；MCP `Portfolio`。
- **前端**：Sidebar「组合视图」→ `/portfolio`（`src/routes/PortfolioPage.tsx`）展示汇总 KPI、项目卡片、健康度徽标、进度条、里程碑/工时/最近更新与 Initiative 筛选，项目名可跳转项目页。
- **测试**：`tests/server/asanaPortfolio.test.ts` 2 项通过（可见性/private 排除/里程碑/工时聚合/Agent 项目范围；Initiative 过滤与不可见拒绝）；`pnpm typecheck` 通过。
