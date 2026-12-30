# Tiny-Agentic-Working-Plane-Apollo（Tiny-Agentic-Working-Plane apollo server 重构版 ）

## 功能，样式目标App

/Users/mac/Programming/TinyJS/Tiny-Todo-Projects/Tiny-Agentic-Working-Plane

## 不同点

解决多用户共同使用问题， 探索b/s构架的实现

多用户类型 参考： https://chat.deepseek.com/share/5kjgsftit02jmcy8jd
.docs/B:S非项目管理必选 - DeepSeek.html

## 构架 渴望实现的技术点：

1.通过一次 请求发送， taskcard 和 多角色任务team 配置（plan,worker, reviewer etc）
2.多human的工作任务管理

## 技术栈

Tiny-Agentic-Working-Plane 的技术中将状态管理替换为 apollo-server, apollo-client

构建 brower/server的构架， 为多用户使用提供基础

1. https://www.apollographql.com/docs/react
2. https://www.apollographql.com/graphos/apollo-connectors
3. https://www.apollographql.com/apollo-mcp-server

## 步骤

1 结合网站www.apollographql.com 内容和 Tiny-Agentic-Working-Plane 给出评测和可行报告
2.最小实现
3.多步迁移

## 要求

- 每一步实现完， 需等我同意再进行下一步。
- 每一步都进行评估， 如果可行性不大， 即刻提出终止请求

---

## Working Plane 任务卡工作流（每次新 session 自动加载，必须执行）

本项目自身就是一个 Working Plane 工作区。所有编码、调研、评审、文档任务都必须通过 **Task card 的状态流转** 持久化，不能只在聊天或 Git 中完成而不更新任务卡。

### 开始任务前
1. **先定位任务卡**：用户提供的 `workingplane://workspace/<workspaceId>/task/<taskId>` 链接、任务 ID、标题、Proposal 或阶段名称；如果用户说“吸纳/实现某阶段任务”，先列出该阶段/Proposal 下的相关任务卡，**逐张**处理，不要遗漏。
2. **先 ClaimTask(taskId)**：认领后 `open` 会自动进入 `in_progress`，并写入一条「接收任务」Submission 回执。
3. **读取最新版本**：每次更新前 `GetTask` 获取最新 `version`，`UpdateTask` 必须携带 `expectedVersion`；遇到版本冲突重新读取、合并后重试。

### 执行过程中
- 关键调研结论、设计与决策用 `CreateMemo` 写回对应任务卡。
- 修改代码/文档后按仓库要求运行检查，并在任务卡中保留可复盘证据。

### 完成编码后（必须做，不允许遗漏）
1. **CreateSubmission** 写回证据：包含 `hash`（例如 `commit:<short-sha>`；在独立 worktree/分支完成时同样填写 commit 号）、`machine`、`note`（变更摘要、验证结果、分支 / worktree 信息）。
2. **SubmitTaskForReview**（或 `UpdateTask(status: "review", expectedVersion)`）把任务卡推进到 `review`，等待 Human 评审。
3. **状态机硬约束**：
   - Agent 只能 `open → in_progress → review`（允许 `review → in_progress` 返工、`in_progress → open` 放弃），不能跳步；
   - **Agent 不能把任务设为 `completed`**（`FORBIDDEN_STATUS_TRANSITION`），评审通过后由 Human 设为 `completed`；
   - 进入 `review` 前必须已有本次执行（认领 / 进入 `in_progress`）之后创建的 Memo 或非空 Submission，否则返回 `EVIDENCE_REQUIRED`；
   - 在独立 worktree / 分支完成、尚未合并时：先提交 commit、写 Submission 并推进 `review`，不要把任务卡遗留在 `open` / `in_progress`。
4. 若无法连接 Working Plane（缺少 MCP 工具或 `WORKING_PLANE_AGENT_TOKEN`）：在会话中明确向 Human 说明并请求提供连接方式，**不要默默跳过任务卡状态流转**，也不要直接手改 `.agentworkingplane/tasks.json` 等运行时数据文件。

### 连接与参考
- 详细工具、Scope、错误码与示例见 `skills/working-plane/SKILL.md` 与 `docs/agent-guide.md`。
- 本机 GraphQL：`http://127.0.0.1:4000/graphql`；本机 Apollo MCP：`http://127.0.0.1:8001/mcp`；远程使用 `WORKING_PLANE_PUBLIC_URL` + `/graphql` 或 `/agent-mcp`。
- 认证使用 Human 提供的 Agent Token（`wp_agent_...`，放在环境变量 `WORKING_PLANE_AGENT_TOKEN` 或 MCP 配置中）；不要把 Token 写入仓库、日志或任务卡正文。

---

## Markdown 信息块（infographic blocks）

本应用前端 `MarkdownView` 支持围栏代码块 info string `stats`（`值 | 说明`）、`cards`（`标题 | 正文` 或 `图标 | 标题 | 正文`）、`callout`（可选 `# 标题` + 正文）、`progress`（`标签 | 百分比`）渲染块级信息。在任务备注、Memo、Review、评论、项目文档需要结构化呈现时优先使用；不要写原始 HTML 或引入外部 CSS / 字体，格式错误会自动回退普通代码块。语法、图标白名单与限制见 `docs/markdown-infographic.md`；人工测试文档在项目 `project-working-plane` 的 Documents《Markdown Infographic 渲染测试》。

---

## Project Branch 作为事实的源头

访问 Working Plane 资源时，以解析结果中的 `projectBranch` 为唯一依据：若当前 git 工作区不在该分支，先对齐再继续——该分支已有 worktree 则进入其目录，否则 checkout（不存在则从默认分支创建）。不要用 git 现状反推或质疑项目分支；git 只是项目分支的执行态投影。

- `resolveEntity` / `entityLinks` / `entityBacklinks` 返回的 `projectBranch` 包含 `mainProjectId / branchId / name / slug / status / gitBranch`；`gitBranch` 即应对齐的 git 分支名。
- 对齐优先级：① 进入该分支已有 worktree；② 无 worktree 且当前工作区干净时 checkout；③ 本地无该分支时从默认分支创建。
- 当前工作区有未提交修改、或目标分支已被其他 worktree 占用时，不要强行 checkout；应进入已有 worktree 或新建 worktree。
- worktree 默认存放约定：`<repo-parent>/<repo-name>-worktrees/<branch-slug>`（可用 `WORKING_PLANE_WORKTREE_PARENT` 覆盖）；可通过 GraphQL `projectBranchAlignment(projectId)` / MCP `ProjectBranchAlignment` 查询当前对齐状态与建议命令。
- 本地 Agent 需要实际切换目录；服务端 Agent Runtime 的工具仍受 workspace root 路径边界保护，worktree 自动切换属于后续独立的 per-run worktree root 能力。
