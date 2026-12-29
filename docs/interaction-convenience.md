# 交互便捷性：Copy as prompt、本地草稿与快捷键帮助（Plane P2-8a）

> 来源：Plane P2 评估报告 `research-plane-p2-evaluation.md` §8（P2-8 小步切片）。
> 本次仅实现获批小切片：Copy as Agent prompt 增强、TaskForm 本地草稿、快捷键帮助；收藏/置顶复用现有 `pinned`，服务端草稿、完整 PWA/Web Push 归并既有 PWA 提案后置。

## 1. Copy as Agent prompt

- 领域纯函数 `src/domain/taskPrompt.ts`：`buildTaskAgentPrompt(input)` 生成面向编码 Agent 的结构化 Markdown：
  - 任务标题 / 状态 / 优先级 / bucket / 项目 / 提案 / estimate / due / tags / 委托 / 站内 content 链接；
  - 任务备注；关联文档（来自 Context Links 反链，经可见性过滤）；最近 Memo 摘要、Submission（hash/machine/note/PR/commit/branch）、Acceptance（结论/审查者/commit/意见）、最近 Agent Runs；Working Rules（任务卡流程 / 禁止明文密钥 / 证据与测试要求）；
  - 默认 8000 字符预算，超过按 `[truncated]` 截断（`maxChars` 可传，最小 200）。
- GraphQL Query `taskAgentPrompt(taskId: ID!, maxChars: Int): String!`（需 `TASKS_READ` + 任务可见 + 项目角色；private 任务不可见者 `FORBIDDEN`）；读取任务所在项目的可见关联文档；不调用 LLM。
- MCP：新增 `TaskAgentPrompt`（`TASKS_READ`）。
- UI：`TaskDetail` 下拉菜单新增「复制为 Agent prompt」，复制成功的短暂状态与现有复制动作一致。

## 2. 本地任务草稿（TaskForm 创建模式）

- 本地草稿 key：`working-plane.task-draft.v1:<workspaceId>:<defaultProjectId>:<parentTaskId|new>`（仅新建模式，编辑模式不写草稿；不进入服务端任务库/Triage/搜索/RAG）。
- 输入防抖 400ms 写入 localStorage：title / notes / projectId / priority / bucket / dueDate / tagsText；恢复草稿时显示「已恢复本地草稿」横幅与「放弃草稿」按钮；创建成功或内容清空时删除草稿；损坏/不可用 localStorage 静默忽略。
- 备注：本地草稿仅在当前浏览器生效；跨设备/服务端草稿未在本切片实现（按评估报告后置）。

## 3. 快捷键帮助

- `RootLayout` 新增全局 `?` 快捷键（输入框/文本域/下拉/contenteditable 内不触发）；打开帮助弹层（Esc / 点击遮罩 / 按钮关闭）。
- 列出现有快捷键：`⌘/Ctrl + K` 命令面板、`⌘/Ctrl + ,` 设置、`?` 快捷键帮助、`⌘/Ctrl + Enter` 快速添加保存、`Esc` 关闭弹窗/面板。
- 未引入自定义 keybinding 配置系统。

## 4. 测试

- 领域 `tests/domain/taskPrompt.test.ts`：结构化 prompt 内容、关联文档/Memo/Submission/Acceptance/Runs 摘要、maxChars 截断、空可选段。
- 服务端 `tests/server/taskPrompt.test.ts`：GraphQL `taskAgentPrompt` 聚合任务/备忘/提交/反链文档、maxChars、成员可见性、private 任务拒绝。
- 前端 typecheck 通过（本地草稿/快捷键/复制提示 i18n 文案已补齐）。

## 5. 已知边界

- 本地草稿不跨设备同步，也不清理过期草稿（仅随提交/清空/放弃删除）；服务端草稿留待后续；
- `taskAgentPrompt` 只包含当前主体可见的任务/文档/协作记录，不含附件二进制与完整 Memo 正文（仅摘要）；
- 收藏/置顶沿用既有 Task.pinned / SavedView.pinned，不新增个人收藏表；PWA/移动端与 Web Push 归并到既有《多端 PWA 与自动化调度》提案（`639d56c3-cff0-4a41-a2c0-ebbc6b5173ca`）。
