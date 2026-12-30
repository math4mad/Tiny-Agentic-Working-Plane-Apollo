# Project Branch 作为事实的源头

问题背景：新 session 中 Agent 面向 Working Plane Project Branch 工作，但 git 工作区未切到同名分支时会产生错位。本方案以 Project Branch 为事实源，git branch / worktree 仅作为执行态投影。

## 1. 提示词同步（AGENTS + taskAgentPrompt + Agent context）

- **统一规则常量**：`src/domain/projectBranch.ts` 的 `PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE` 与 `projectBranchPromptLines` / `projectBranchInfoFromProject`。
- **AGENTS.md**：每次新 session 自动加载的规则段（包含对齐优先级与 worktree 约定）。
- **taskAgentPrompt**：`src/domain/taskPrompt.ts` 的 `buildTaskAgentPrompt` 接受 `projectBranch`，为分支任务输出 `## Project Branch` 段落（Project Branch、Main Project ID、Branch Project ID、Git Branch、Branch Rule）；main 项目任务不输出该段。`server/graphql/resolvers.ts` 的 `taskAgentPrompt` 复用 `projectBranchInfoFromProject(project)` 传入。
- **Agent 运行上下文**：`server/agent/context.ts` 的 `buildAgentContext`（任务 Agent / Team Pipeline）与 `buildProjectChatContext`（项目对话）在项目分支时追加 Project Branch 信息与对齐规则；main 项目不变。
- **测试**：`tests/server/projectBranchPrompt.test.ts` 覆盖领域 prompt、GraphQL taskAgentPrompt 与 Agent 上下文。
