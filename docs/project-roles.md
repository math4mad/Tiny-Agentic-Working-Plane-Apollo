# 项目级角色、访客权限与权限矩阵（Plane P1-6a）

> 来源：Plane 功能调研报告 P1-6（项目级角色 / 访客 / Commenter + 审计导出完善，其中权限部分为 P1-6a）。
> 目标：在既有工作区角色（owner / admin / member）之上叠加项目级角色（admin / contributor / commenter / guest），将权限判定集中到领域函数并覆盖任务、评论、评审 / 验收、SavedView、Document、Research / Stage、References、Projects 列表以及 Agent Token scope / 项目范围叠加。

## 1. 模型与存储

领域纯函数位于 `src/domain/projectAccess.ts`；持久化位于 `<dataDir>/project-members.json`（`{ members: ProjectMember[] }`）：

`ProjectMember`：

- `projectId / userId`（唯一组合）、`role(admin|contributor|commenter|guest)`
- `createdAt / createdBy / updatedAt`
- 仅工作区成员可被登记；**工作区 owner/admin 自动继承 project-admin（workspace-admin）**，不允许为其写入项目角色行（错误：`工作区所有者或管理员自动继承项目权限，无需设置项目角色`）。

### 有效角色解析（`resolveEffectiveProjectRole`）

| 主体 / 情况 | 有效角色 |
| --- | --- |
| 工作区 owner / admin | `workspace-admin`（全能力，继承） |
| Agent Token | `legacy-member`（再叠加 Agent scope 与 `allowedProjectIds` 限制） |
| 项目成员表命中 `admin` | `project-admin` |
| 项目成员表命中 `contributor / commenter / guest` | 对应角色 |
| 工作区 member，未登记任何项目角色 | `legacy-member`（既有行为兼容回退） |
| 工作区 member，登记为 `guest`（guest 作用域）且未登记该项目 | 无权限（`null`）——访客仅访问被邀请项目 |
| 工作区级资源（`projectId = null`） | guest 作用域：无权限；非 guest 显式成员取最高工作区级角色；未登记成员 `legacy-member` |

> **兼容性说明**：普通工作区成员如果从未被登记到任何项目成员表，保持原有“工作区成员可访问所有项目 / 按 public/private 规则”的行为；一旦被登记为 `guest`，即在所有未登记项目上被拒绝访问（确保访客只能访问被邀请项目）。被登记为 contributor/commenter 的成员在未登记项目上仍按 legacy-member 回退（与需求“未在项目成员中的工作区 member 按既有 public/private 规则兼容回退”一致）。

### 能力矩阵（集中领域函数 `hasProjectCapability`）

| 能力 | workspace-admin | project-admin | contributor | legacy-member | commenter | guest |
| --- | --- | --- | --- | --- | --- | --- |
| `view_project` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `view_task` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `write_task` | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `comment_task` | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| `review_task` | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `accept_task` | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `write_activity`（Memo / Submission / 删除协作记录） | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `write_project_content`（Document / Research / Stage / Reference / Attachment / Proposal / ProjectUpdate / Retro） | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `write_saved_view` | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `manage_project_members` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |

- `commenter` 仅评论 / 查看：可查看任务与评论、创建 / 编辑自己的评论；不能创建 / 更新 / 删除任务、写 Memo / Submission / Review、验收、写项目内容或管理成员。
- `guest` 仅只读且仅被邀请项目：可查看项目、任务（仍受 private 可见性规则约束）、共享 SavedView、文档 / 引用；不能写入、评论、评审/验收或访问工作区级 Stage / Research / README / Git。
- private 任务可见性规则继续叠加在项目角色之上（`canViewTask`）：private 任务只对上报人 / 负责人 / 认领人 / `visibleUserIds` / Team 匹配者可见。
- Agent Token：在 `requirePrincipal` 校验 scope / readOnly 之后，再由 `requireProjectCapability` 校验 `allowedProjectIds` 与项目能力（Agent 为 legacy-member，若某 Agent 需要被限制可继续使用 allowedProjectIds）。
- 读取列表过滤：
  - `workspaceOrg.projects` 按 `view_project` 过滤；
  - `tasks / task / activity` 按 `canViewTask`（含项目能力 + private 规则）；
  - `savedViews` 过滤不可见项目视图 / guest 作用域下的工作区视图；
  - `documents / document / documentByShareToken / documentVersions` 按项目可见性过滤（工作区文档对 guest 隐含）；
  - `attachments / referenceEntries / retroEntries / proposals / proposal` 按项目可见性过滤；
  - `researchReports / researchReport / researchBody` 对 guest 隐藏工作区级 Research，附件型 Research 按所属项目过滤；
  - `stages / stageBody / gitTree / readme` 对 guest 作用域返回 `FORBIDDEN`；
  - 项目级查询（`projectMilestones / projectCycles / projectModules / projectTaskTypes / projectCustomFields / projectWorkflowSettings` 等）经 `requireVisibleProject` 校验 `view_project`。

## 2. GraphQL / MCP 管理

### GraphQL

```graphql
enum ProjectMemberRole { admin contributor commenter guest }

type ProjectMember {
  projectId: ID!
  userId: ID!
  role: ProjectMemberRole!
  createdAt: String!
  createdBy: ID!
  updatedAt: String!
}

type Query {
  projectMembers(projectId: ID!): [ProjectMember!]!
}

type Mutation {
  setProjectMember(input: SetProjectMemberInput!): ProjectMember!
  removeProjectMember(projectId: ID!, userId: ID!): Boolean!
}
```

- `projectMembers / setProjectMember / removeProjectMember` 需要工作区 owner/admin 或项目 `admin`（`manage_project_members` 能力）；其他主体返回 `FORBIDDEN`。
- `setProjectMember` 为 upsert；校验项目存在、目标为工作区成员、目标不是工作区 owner/admin、角色合法。
- 审计：`project_member.added / updated / removed`（targetType `project_member`，targetId `<projectId>:<userId>`，detail 记录 projectId / userId / role / previousRole），不含敏感正文。
- 移除工作区成员时清理该用户在当前工作区的项目成员记录。

### MCP（Human-only）

- `ProjectMembers(projectId)`（`WORKSPACE_READ`）
- `SetProjectMember(input)` / `RemoveProjectMember(projectId, userId)`（`WORKSPACE_WRITE`）
- 远程 MCP 将三者列入 `HUMAN_ONLY_TOOLS`；实际 resolver 要求 Human 会话与项目/工作区管理权限。
- `mcp/schema.graphql` 与 `server/remoteMcpOperations.generated.ts` 已同步生成。

## 3. 测试与验证

- 领域测试 `tests/domain/projectAccess.test.ts`：角色归一化、继承 / 显式 / legacy / guest 作用域 / 工作区级聚合 / Agent 有效角色推导；能力矩阵逐项断言。
- 服务端测试 `tests/server/projectRoles.test.ts`：
  - 管理端：owner / 项目 admin 可列表与 upsert / 移除；contributor / commenter / guest / legacy member 被拒；非成员 / 工作区 owner 目标 / 非法角色 / 不存在项目报错；审计 `project_member.added/updated/removed`。
  - 权限矩阵：
    - contributor 可创建任务 / 评论 / Memo / Review / 文档 / SavedView；
    - commenter 可查看与评论，写任务 / 更新任务 / Memo / Submission / Review / 文档 / SavedView 均 `FORBIDDEN`；
    - guest 的 `workspaceOrg` 只含被邀请项目 A，`tasks` 仅含 A 的非 private 任务，B 任务 / 项目查询 / 工作区文档 / B 文档 / B 引用 / 工作区视图 / Stage 均不可见或拒绝；不能创建任务 / 更新任务 / 评论 / 文档；
    - legacy member 未登记项目时保留 A/B 访问与旧写行为，但不能管理项目成员；
    - 项目 admin 可管理成员并写任务 / 文档；
    - Agent Token `allowedProjectIds` 与项目能力叠加，B 项目返回 `FORBIDDEN`；
    - 工作区 owner 继承，可读取任意项目成员列表。
- `pnpm check` 与 `pnpm build` 全通过。

## 4. 已知边界

- 前端项目成员管理 UI 未在本任务实现（通过 GraphQL / MCP 管理；`projectMembers` 查询可直接驱动后续 UI）；
- 项目 admin 的能力集中在项目成员管理 + 任务 / 内容写权限；工作区级设置（工作流、Automation、Webhook、ShareLink、IntakeForm、Skills 等原有 owner/admin 接口）仍按既有工作区管理者校验；
- 未登记项目成员表的普通工作区成员保留 legacy 全项目访问（兼容旧工作区）；如需严格项目隔离，请为成员登记 contributor/commenter/guest/项目 admin；
- guest 作用域隔离基于“用户在任何项目存在 guest 记录”的规则，未引入独立工作区 guest 席位计费模型；
- 列表过滤覆盖主要项目资源（Tasks、SavedView、Document、Research/Stage、References、Attachments、Proposals、Retro、Projects）；`contextMap / search / insights` 等聚合查询仍主要按任务 / 既有可见性规则过滤，后续可进一步统一到项目能力。
