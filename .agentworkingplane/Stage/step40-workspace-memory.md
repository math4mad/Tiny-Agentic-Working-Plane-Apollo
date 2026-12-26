# Step 40：专家与工作区长期记忆及规则（Job / Background / Lessons / Done）

> 日期：2026-12-26
> 对应提案：`1b089e2e-eab2-4bd9-a0ae-f7362b7059aa`（专家与工作区长期记忆及规则（Job / Background / Lessons / Done）（吸纳 Mira P1））
> 对应任务：
> - `b3b4fbb6-056a-4184-a3fd-4b2f2e32474b` [P1-1] 长期记忆数据模型、工作区/专家隔离存储与 CRUD 服务
> - `d393332c-ccb8-4a47-8df7-73fa0617197d` [P1-2] 规则分层、注入预算与上下文安全边界
> - `5c01f91f-d62b-4698-a472-c59540d63ab5` [P1-3] 运行时记忆注入、显式读取工具与关键词检索
> - `0ba68f45-3a26-4c74-b5aa-3c660125e000` [P1-4] 记忆写入路径：Done 自动追加、受控「记住」入口与完成钩子
> - `e58b608e-88e6-401d-879f-cb351c2d3788` [P1-5] 长期记忆 GraphQL API、权限矩阵、审计与 MCP 操作同步
> - `202ce9be-3846-4d05-9663-71b3f92db880` [P1-6] 前端 Notes 查看、编辑、搜索、停用与来源跳转
> - `86e07d9c-bb81-45a0-ae01-5a47d9e2d088` [P1-7] 长期记忆测试、文档、临时服务 E2E 与阶段评估
> 调研来源：`.agentworkingplane/Research/research-mira-app.md` 第 8.6 节 P1（对标 Mira 助手 Notes：Background / Lessons / Done；Job / standing rules；要求工作区与专家隔离、可控写入）。

## 1. 实现摘要

1. **数据模型 / 存储 / CRUD（P1-1）**：`src/domain/memory.ts` + `server/agentMemory.ts`
   - `<dataDir>/agent-memory.json`：`{ version: 1, entries: [] }`；`MemoryEntry = { id, scope(workspace|expert), expertId, kind(background|lesson|done|rule), content, enabled, alwaysInject, provenance{sourceType, sourceActor, sourceTaskId, sourceRunId, sourceActivityId, sourceUri}, createdBy, createdAt, updatedAt, version }`。
   - 分类型长度上限（rule 2000 / background 4000 / lesson 2000 / done 500）、数量上限（工作区 500 / 专家 200）、乐观锁 `expectedVersion`；旧/损坏记录归一化；写入 `enqueue` + 原子写；工作区 `dataDir` 隔离；不保存完整会话/代码全文/密钥。
2. **规则分层 / 注入预算 / 安全边界（P1-2）**：
   - 固定优先级：基础角色安全 instructions > 专家 Job/skills > 工作区常驻规则 > 专家常驻规则 > 按需匹配的 Background/Lessons/Done；注入区段固定声明「不得覆盖安全规则、工具白名单、审批策略或权限边界」。
   - `buildMemoryPromptSection` 纯函数：`alwaysInject / rule` 始终注入，`matched` 按需条目次之；字符预算 `WORKING_PLANE_AGENT_MEMORY_MAX_CHARS`（默认 6000，夹取 200..20000）；单条截断与超预算省略均带 `[truncated]` 与未注入数量标记；无条目时返回空串保持旧行为。
   - 模型运行时无记忆写工具；长期规则只能经受控 Human/Agent-Token GraphQL 入口写入。
3. **运行时注入 / 工具 / 检索（P1-3）**：
   - `runtime.ts` 在 `expert` 合并后、创建 Mastra Agent 前收集启用记忆（工作区共享 + 当前专家私有），按任务可见性过滤（`private` 任务来源 Done 不泄漏到其他任务/项目对话），以任务/项目/补充指令文本做关键词检索（中文 2-gram + 拉丁词，最多 5 条）并拼入 `instructions`；对模型、工具白名单与审批策略无放宽。
   - 新增只读工具 `read_memory` / `search_memory`（`server/agent/tools.ts`），加入 coding/test/reviewer/research 角色模板与 `EXPERT_TOOL_NAMES`；不需要审批；返回带来源 URI 的条目并支持字符截断。
   - 无记忆 / 旧调用：`buildMemoryPromptSection` 返回空串、角色默认能力保持（除新增只读记忆工具）；不创建任何额外记录。
4. **写入路径（P1-4）**：
   - `appendDoneForTask` / `appendDoneForTaskSafe`：任务状态非 completed → completed 时由 `updateTask` resolver 调用；有专家运行记录/显式 expertId 则追加到专家私有 `done`，否则工作区共享 `done`；内容仅 `已完成：<标题>（任务 <id>）` 摘要，不复制任务 notes；来源 `task_completed` + task URI + run/activity；同一任务幂等去重；`WORKING_PLANE_AGENT_MEMORY_DONE_ENABLED` 可关闭；失败只告警不影响任务完成。
   - 受控入口：GraphQL `rememberMemory` / `createMemory`；Agent Token 仅可创建带来源的 `background / lesson` 且 `alwaysInject=false`，不可写 `rule` 或修改已有条目。
5. **GraphQL / MCP（P1-5）**：
   - Query `memories(filter)` / `memory(id)`；Mutation `createMemory / rememberMemory / updateMemory / setMemoryEnabled / deleteMemory`；`MemoryEntry.canEdit` 按当前角色与专家 `editRoles` 计算；错误 `FORBIDDEN / CONFLICT / BAD_USER_INPUT`。
   - 权限矩阵：工作区共享 owner/admin 写、所有成员读；专家私有按专家 `editRoles` 写、按专家可见性（owner/admin 全部，member 需启用且 `useRoles` 含 member）读；Agent Token 读需 `TASKS_READ`、写仅受控（需 `TASKS_WRITE`）；所有读取按来源 private 任务 `canViewTask` 过滤。
   - 审计 `memory.created/updated/enabled/disabled/deleted/done_appended` 不写正文；MCP 新增 `ListMemories / GetMemory / CreateMemory / RememberMemory / UpdateMemory / SetMemoryEnabled / DeleteMemory`，重新生成 `mcp/schema.graphql`。
6. **前端入口（P1-6）**：`src/apollo/memoryGraphql.ts`、`src/api/memory.ts`、`src/components/settings/MemoryPanel.tsx`、`MemorySettings.tsx`
   - 设置新增 **记忆与规则** 分区：作用域（全部/工作区/专家）与类型/启用/关键词筛选，新建/编辑/启停/删除，来源展示、复制 URI、打开来源任务；
   - 专家与助手卡片新增「笔记」按钮，内嵌该专家私有 Notes 面板；只读用户按 `canEdit` 隐藏/禁用编辑；i18n 英文条目同步。
7. **测试 / 文档（P1-7）**：新增 `tests/server/agentMemory.test.ts`（13 用例：领域纯函数、权限/乐观锁/审计、Agent Token 受控、Done 追加幂等与开关、工具执行、工作区隔离、归一化）；新增 `docs/agent-memory.md`，更新 docs/README、llms.txt、README、architecture、mcp/README、skills/working-plane/SKILL.md；临时服务 E2E 验证 CRUD / Done / 权限 / Agent Token（见第 3 节）。

## 2. 改动文件

新增：
- `src/domain/memory.ts`
- `server/agentMemory.ts`
- `src/apollo/memoryGraphql.ts`、`src/api/memory.ts`
- `src/components/settings/MemoryPanel.tsx`、`MemorySettings.tsx`
- `mcp/operations/ListMemories.graphql`、`GetMemory.graphql`、`CreateMemory.graphql`、`RememberMemory.graphql`、`UpdateMemory.graphql`、`SetMemoryEnabled.graphql`、`DeleteMemory.graphql`
- `tests/server/agentMemory.test.ts`
- `docs/agent-memory.md`、`.agentworkingplane/Stage/step40-workspace-memory.md`

修改：
- `server/agent/config.ts`、`server/agent/tools.ts`、`server/agent/runtime.ts`
- `src/domain/expert.ts`（`EXPERT_TOOL_NAMES` 增加只读记忆工具）
- `server/graphql/schema.ts`、`server/graphql/resolvers.ts`（记忆类型/API + updateTask Done 钩子）
- `mcp/schema.graphql`、`mcp/README.md`
- `src/store/uiSlice.ts`、`src/components/settings/registry.ts`、`SettingsPanel.tsx`、`ExpertsSettings.tsx`、`src/i18n/translations.ts`
- `README.md`、`docs/README.md`、`docs/architecture.md`、`llms.txt`、`skills/working-plane/SKILL.md`

## 3. 验证记录

- `pnpm check`：typecheck / lint / vitest / check:runtime 通过（见收口输出）。
- `pnpm build`：前端 Vite 与服务端 esbuild 通过。
- 临时服务 GraphQL E2E（独立 HOME / WORKING_PLANE_ROOT，独立端口，已清理）：验证 owner 创建/编辑/停用/删除工作区规则与专家 Notes、member 只读与写拒绝、Agent Token 受控创建与更新/删除拒绝、跨工作区 sourceUri 拒绝、任务完成后 Done 自动追加（可追溯、不复制 notes、幂等）、`memories` 过滤与 `canEdit` 计算、`updateTask` 完成钩子。
- 正式服务重启加载新 schema 与健康检查通过。

## 4. 阶段评估与边界

- 可行性：在现有 `experts.json` / `enqueue` / GraphQL / Agent Runtime 基础上实现，无外部依赖或向量库，不破坏旧任务与旧调用；权限、预算、隔离、审计边界清晰，**结论：可行且已完成**。
- 已知边界：
  - 关键词检索为中文 2-gram + 拉丁词匹配，不做语义向量检索；
  - `done` 仅保存标题摘要与来源，不复制任务正文；自动从对话沉淀常驻规则不在范围内；
  - 记忆按工作区数据目录存储，跨实例并发写仍遵循单进程 `enqueue` 边界；
  - Agent Token 不能写 `rule` / 不能修改已有条目，需 Human 审核后编辑或由 Human 创建规则。
- 后续建议：如未来需要，可增加规则变更审核队列、按角色/项目作用域细分与向量检索（另立提案）。
