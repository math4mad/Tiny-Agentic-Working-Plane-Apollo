# Project Branch 作为事实的源头

问题背景：新 session 中 Agent 面向 Working Plane Project Branch 工作，但 git 工作区未切到同名分支时会产生错位。本方案以 Project Branch 为事实源，git branch / worktree 仅作为执行态投影。

## 1. 提示词同步（AGENTS + taskAgentPrompt + Agent context）

- **统一规则常量**：`src/domain/projectBranch.ts` 的 `PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE` 与 `projectBranchPromptLines` / `projectBranchInfoFromProject`。
- **AGENTS.md**：每次新 session 自动加载的规则段（包含对齐优先级与 worktree 约定）。
- **taskAgentPrompt**：`src/domain/taskPrompt.ts` 的 `buildTaskAgentPrompt` 接受 `projectBranch`，为分支任务输出 `## Project Branch` 段落（Project Branch、Main Project ID、Branch Project ID、Git Branch、Branch Rule）；main 项目任务不输出该段。`server/graphql/resolvers.ts` 的 `taskAgentPrompt` 复用 `projectBranchInfoFromProject(project)` 传入。
- **Agent 运行上下文**：`server/agent/context.ts` 的 `buildAgentContext`（任务 Agent / Team Pipeline）与 `buildProjectChatContext`（项目对话）在项目分支时追加 Project Branch 信息与对齐规则；main 项目不变。
- **测试**：`tests/server/projectBranchPrompt.test.ts` 覆盖领域 prompt、GraphQL taskAgentPrompt 与 Agent 上下文。

## 2. Git worktree 对齐约定与检测

- **对齐优先级**（`src/domain/gitBranchAlignment.ts` 的 `planGitBranchAlignment`）：
  1. 当前已在目标分支 → `already_aligned`；
  2. 目标分支已有 worktree → `enter_worktree`（返回 worktree 路径与 `cd` 命令）；
  3. 目标分支本地存在：工作区干净 → `checkout`；工作区 dirty → `create_worktree`（不强行 checkout）；
  4. 目标分支本地不存在：工作区干净 → `create_branch`（从默认分支 `git checkout -b <branch> <default>`）；dirty → `create_worktree -b`。
- **worktree 存放约定**：默认 `<repo-parent>/<repo-name>-worktrees/<branch-slug>`；可用环境变量 `WORKING_PLANE_WORKTREE_PARENT` 覆盖父目录。
- **只读检测服务**：`server/gitBranchAlignment.ts` 的 `detectGitBranchAlignment(projectBranch)` 读取 `git rev-parse --show-toplevel` / 当前分支 / `git status --porcelain` / `git worktree list --porcelain` / `show-ref` / 默认分支（`origin/HEAD` 或 `main`/`master`），返回当前状态、worktree 列表、建议 action / commands / worktreePath / reason；不自动执行切换或创建。
- **GraphQL / MCP**：Query `projectBranchAlignment(projectId: ID!)`（需 WORKSPACE_READ + 项目可见；main 项目返回 BAD_USER_INPUT）；MCP `ProjectBranchAlignment`。
- **Prompt 注入**：`taskAgentPrompt` 与 Agent 运行上下文在分支信息的 `## Project Branch` 后追加 `## Git Branch Alignment`（当前/目标分支、dirty、建议 action、worktreePath、建议命令与原因），仅当当前工作区是 Git 仓库时输出。
- **服务端 Runtime 边界评估**：服务端 Agent Runtime 工具（read/write/search/run_command/CLI）当前固定以 workspace root 为 cwd（`server/agent/workspace.ts` 的 `getWorkspaceRoot()`），且路径校验禁止越出 workspace root；因此服务端 Runtime 暂不能自动「进入 worktree 目录」。本地 coding Agent 可通过命令执行对齐；后续若需服务端 Runtime 自动切换，应实现 per-run agent worktree root（AsyncLocalStorage 覆盖工具根目录，同时保留越界/敏感目录安全边界），作为独立任务评估。
- **测试**：`tests/server/gitBranchAlignment.test.ts` 2 项通过（纯函数计划；真实 git 仓库检测 + GraphQL 查询/worktree 优先/main 项目拒绝）。

## 3. 分支语义 URI（main → branch → task）

- **规范格式**：
  - 分支项目：`workingplane://workspace/<ws>/project/<mainId>/branch/<branchId>`
  - 分支任务：`workingplane://workspace/<ws>/project/<mainId>/branch/<branchId>/task/<taskId>`
  - 分支活动：`.../task/<taskId>/<memo|submission|review>/<id>`
  - main 项目/任务保持既有旧格式（`.../project/<id>`、`.../task/<id>`）；同时兼容解析 main 任务语义别名 `.../project/<mainId>/task/<taskId>` 与全部旧格式（`.../task/<taskId>`、`.../project/<branchProjectId>`）。
- **领域模块**：`src/domain/workingPlaneUri.ts` 新增 `ProjectBranchInfo` 解析字段（`mainProjectId / branchId`）、`branchProjectUri / projectTaskUri / branchTaskUri`、`scopedProjectUri / scopedTaskUri / scopedActivityUri`（按项目 `kind=branch` + `parentProjectId` 生成规范路径），`parseWorkingPlaneUri` / `formatEntityUri` / `normalizeWorkingPlaneUri` / `toWebPath` 同步支持；`toWebPath` 对分支 URI 缺省使用 `branchId` 映射现有 `/projects/<branchProjectId>` 路由。
- **生成与解析联动**：
  - GraphQL `Project.uri` / `Task.uri` 对 branch 实体返回语义 URI（Task.uri 异步加载 org 判断所属项目）；
  - `resolveEntity` 同时接受语义 URI 与旧 URI，并返回 `projectBranch`；分支语义 URI 的 `id` 仍为分支 projectId / taskId，保持既有按 id 解析与权限校验；
  - `contextLinks` 的 task/project/activity source/target 使用规范语义 URI，`taskAgentPrompt` 反链查询与上下文 seed、`server/agent/context.ts` titleByUri、`server/content.ts`、`server/search.ts`、`TaskDetail` EntityLinksPanel 同步。
- **测试**：`tests/server/branchSemanticUri.test.ts` 2 项通过（parse/format/normalize 与 legacy 兼容；GraphQL Project/Task uri、resolveEntity、contextLinks 语义 URI）。
