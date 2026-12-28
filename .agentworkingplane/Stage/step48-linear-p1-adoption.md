# Step 48：Linear 调研报告 P1 吸纳落地（Triage / 关系与工作流 / Automations / 命令与搜索 / Guidance & Connectors / Insights / Documents / 远程 MCP / Review 队列）

> 日期：2026-12-28
> 来源：Research《Linear.app 功能调研报告：与本应用（Working Plane Apollo B/S）的差异及可吸纳建议》（`.agentworkingplane/Research/research-linear-app.md`）第 5.2 节 P1-1 ~ P1-9
> 任务：`6d05a619-3fa8-4482-906a-5cb7ff2cf322`（按照调研报告创建 Proposals）
> 实施分支：`feat/linear-p1-adoption`（worktree 开发，检查通过后待 Human 验收合并）

## 1. Proposals 与子任务（P1）

- `f1de39f7` P1-1 轻量 Triage 分诊与规则（3 子任务）
- `81a5196a` P1-2 任务关系与工作流细化（3 子任务）
- `acfde076` P1-3 Automations 最小平台化（3 子任务）
- `434ee4fe` P1-4 命令面板、全局搜索与批量操作（3 子任务）
- `0154cff3` P1-5 Agent guidance 与 MCP connectors 策略化（3 子任务）
- `4a184be9` P1-6 Insights 只读任务与 Agent 度量（2 子任务）
- `5808f449` P1-7 Documents 知识库增强（2 子任务）
- `d503b206` P1-8 远程只读 MCP 与作用域 Token（2 子任务）
- `c1359360` P1-9 Submission 外部代码关联（2 子任务）

## 2. 实施内容

详细设计、字段、权限与 API 见 `docs/linear-p1.md`。摘要：

1. **P1-1 Triage**：Task 增加 `origin / triageState / triageReason / duplicateOf / triageSnoozedUntil`；项目级 `triageEnabled`；规则引擎（条件：来源/优先级/标签/关键词/项目；动作：负责人/标签/优先级/项目/专家）；动作 accept / decline（必填原因）/ markDuplicate（迁移协作记录 + duplicate 关系）/ snooze（到期自动回到队列）；GraphQL/MCP + 项目 Triage 面板 + 审计。
2. **P1-2 关系与工作流**：`task-relations.json` 通用关系（blocking / blocked_by / related / duplicate），与 `blockedBy` 双向同步；`mergeDuplicateTasks` 迁移 Memo / Submission / Review / Acceptance；`project-workflow.json` 保存项目 Triage 开关、父子自动完成开关（默认关闭，显式开启且仅 completed 迁移触发）、状态展示配置与 canonical 状态类别映射；GraphQL/MCP + 项目面板设置 + 单测。
3. **P1-3 Automations**：`automation.ts` + `automations.json`；5 段 cron（IANA 时区）+ task_event（created / status_changed / assigned + filters）+ webhook（secret）；复用 `runAgent` / Expert / AgentRun，运行记录写入 `automationId`；能力限制（allowedTools / allowedModels / deny_high_risk）在 runtime 进一步收窄；进程内调度器（`WORKING_PLANE_AUTOMATION_INTERVAL_MS`，默认 60s，`0` 关闭）、任务事件 best-effort 触发、HTTP webhook `POST /automations/:id/webhook`；管理员权限 + 审计；Automations 面板。
4. **P1-4 搜索/命令/批量**：`searchWorkspace` 扫描任务 / 提案 / 文档 / Research / 专家 / Stage / 运行（遵守 private / 专家可见性 / Token 项目范围）；`⌘K / Ctrl+K` CommandPalette（跳转 + 搜索）；`batchUpdateTasks`（≤100 条，逐条权限与 expectedVersions、部分失败返回、审计 + PubSub）；项目 List 多选批量状态 / 优先级 UI。
5. **P1-5 Guidance & Connectors**：`agent-guidance.json` 工作区 / 项目 guidance（项目覆盖、20 条版本历史、乐观锁）；运行时注入并记录 `guidanceSource / guidanceVersion`；`mcp-connectors.json` 外部 HTTP MCP Server 白名单（URL 校验、工具白名单、角色范围、只读优先、readOnlyHint / 名称启发式、审批策略、最多 20/30 工具）；`McpHttpClient` 最小 Streamable HTTP 客户端；工具调用审计；设置面板新增 `Agent guidance` 与 `MCP connectors`。
6. **P1-6 Insights**：`computeInsights` 纯函数 + `getTaskInsights`；完成率、Lead / Cycle / Review Wait、阻塞、逾期、状态 / 优先级分布、按委派者 / 负责人聚合；复用 SavedView 过滤与 private 可见性；GraphQL/MCP + 项目 Insights 面板。
7. **P1-7 Documents**：`document.ts` + `documents.json`；workspace / project、parentId 嵌套（同作用域 + 防环）、6 个模板、版本历史（每文档 20 版本）、评论、分享 token（可轮换、需登录与可见性）、private / white list；`workingplane://.../document/<id>` 进入 Context Links（正文出链 + 项目 / 父文档字段边 + 反链）；GraphQL/MCP + Documents 面板。
8. **P1-8 远程 MCP / 作用域 Token**：`server/remoteMcp.ts` 暴露 `POST /mcp` 与 `POST /readonly/mcp`（stateless JSON-RPC）；操作由 `mcp/operations` 生成（`server/remoteMcpOperations.generated.ts`，137 个操作），JSON Schema 由 GraphQL 参数生成；scope 过滤与 Human-only 工具排除；Token 增加 `readOnly`（只读 scope + 拒绝写）与 `allowedProjectIds`（任务 / 项目 / 提案 / 附件 / References / Retro / Documents / Run 过滤）；无 OAuth 2.1（后置）。
9. **P1-9 Submission / Review 队列**：Submission 增加 `prUrl / commitUrl / branch`（URL 只允许 http/https，branch 字符校验），旧数据自动补 null；GraphQL/MCP/协作区展示与提交弹层输入；`reviewQueue` 派生 pending_human / agent_reviewing / approved / changes_requested，返回最新提交与 codeLinks；GraphQL/MCP + Review 队列面板。

## 3. 验证记录

- `./node_modules/.bin/tsc -b --pretty false`：通过（0 error）。
- `./node_modules/.bin/eslint .`：通过（0 error / 0 warning）。
- `./node_modules/.bin/vitest run`：29 个测试文件、184 个测试全部通过（新增 `tests/domain/linearP1.test.ts` 9 例、`tests/server/linearP1Core.test.ts` 5 例、`tests/server/linearP1Platform.test.ts` 4 例、`tests/server/linearP1RemoteMcp.test.ts` 2 例；`vitest.config.ts` 配置 `@graphql-tools/*` / `graphql` inline 避免测试环境 graphql CJS/ESM 双实例）。
- `./node_modules/.bin/vite build --base=/`：构建成功（新增 LinearPanels chunk）；`./node_modules/.bin/esbuild server/index.ts --bundle ...`：服务端打包成功。
- `mcp/schema.graphql` 已按新 `server/graphql/schema.ts` 重新生成；新增 44 个 `mcp/operations/*.graphql`；`server/remoteMcpOperations.generated.ts` 重新生成（137 个操作）。
- 文档：新增 `docs/linear-p1.md`；更新 `README.md`、`docs/README.md`、`docs/agent-guide.md`、`mcp/README.md`、`llms.txt`。

## 4. 约束与遗留

- **Human 验收门禁**：Agent 仍不能直接 `completed`；Automation 只写回 Memo / Review / Submission；父子自动完成规则默认关闭，需 Human 管理员显式开启。
- **已知边界**：
  - Automations 调度器为单实例进程内定时器（多实例需外部 cron / 队列化，与既有 backlog「多端 PWA 与自动化调度」衔接）；
  - 远程 MCP 为无状态 JSON-RPC（未实现 OAuth 2.1 / 动态客户端注册 / 会话恢复；只读与 scope 过滤已实现）；
  - Documents 为 inline Markdown + 文件快照（未实现实时 CRDT 协同编辑、匿名公开分享）；分享 token 仍要求登录且有文档可见权限；
  - `allowedProjectIds` 已在任务、项目、提案、附件、References、Retro、Documents、运行可见性与搜索等主要路径过滤；Context Map / 部分工作区级聚合仍按工作区成员 / scope 控制，后续可继续细化；
  - 项目页签新增 Triage / Automations / Insights / Documents / Review 通过 `+` 视图选择器添加（未改动旧项目已保存的页签配置）。
- **新增环境变量**：`WORKING_PLANE_AUTOMATION_INTERVAL_MS`（默认 60000，`0` 关闭定时调度）。
- **新增数据文件**（均在工作区 `<dataDir>/` 下，不改动既有文件结构）：`triage.json`、`task-relations.json`、`project-workflow.json`、`automations.json`、`agent-guidance.json`、`mcp-connectors.json`、`documents.json`。
