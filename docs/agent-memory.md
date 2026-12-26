# 专家与工作区长期记忆及规则（Job / Background / Lessons / Done）

长期记忆把跨任务的规则与经验从「当前任务 Mastra thread 的 lastMessages / working memory」升级为**工作区级持久化 Notes**，同时保持工作区隔离、权限与上下文预算边界。

## 1. 数据模型与存储

- 存储位置：`<workspace dataDir>/agent-memory.json`（与当前工作区隔离，初始为空）：

```json
{
  "version": 1,
  "entries": [
    {
      "id": "uuid",
      "scope": "workspace",
      "expertId": null,
      "kind": "rule",
      "content": "始终使用中文输出并标注验证命令",
      "enabled": true,
      "alwaysInject": true,
      "provenance": {
        "sourceType": "human",
        "sourceActor": { "kind": "human", "name": "Alice", "modelId": null },
        "sourceTaskId": null,
        "sourceRunId": null,
        "sourceActivityId": null,
        "sourceUri": "workingplane://workspace/<workspaceId>/proposal/<id>"
      },
      "createdBy": "user-id",
      "createdAt": "…",
      "updatedAt": "…",
      "version": 1
    }
  ]
}
```

- `scope`：`workspace`（工作区共享规则 / 记忆，`expertId=null`）或 `expert`（专家私有 Notes，必须指定 `expertId`）。
- `kind` 与长度上限：
  - `rule`（常驻规则，≤2000 字符；`alwaysInject` 强制 `true`）；
  - `background`（业务背景 / 定义，≤4000 字符）；
  - `lesson`（纠正与踩坑，≤2000 字符）；
  - `done`（任务完成摘要，≤500 字符；由服务端自动追加）。
- `alwaysInject`：`rule` 恒为 `true`；其他类型可显式置 `true` 作为常驻条目。
- `provenance`：`sourceType`（`human / agent / task_completed / review / system`）、`sourceActor`、`sourceTaskId / sourceRunId / sourceActivityId / sourceUri`；`sourceUri` 必须属于当前工作区，跨工作区 URI 被拒绝。
- 数量上限：工作区共 500 条，单专家 200 条；不保存完整会话 / 代码全文 / 任何密钥。
- 旧 / 损坏数据读取时归一化（缺失字段回退，超长内容按类型截断）；写操作经 `enqueue` + 原子写；`version` 支持 `expectedVersion` 乐观锁。
- 审计 `memory.created / updated / enabled / disabled / deleted / done_appended` 只写作用域、类型、启停、版本、来源字段等元信息，**不写正文全文**。

## 2. 规则分层与注入策略

运行时 `instructions` 顺序（不可被记忆覆盖）：

1. 基础角色 instructions（内置安全规则）；
2. 专家 Job / 技能提示（`expertId` 运行时，由 `applyExpertToResolvedAgent` 追加）；
3. 长期记忆区段（本模块）：
   - **工作区常驻规则 → 专家常驻规则**：始终注入，按 `alwaysInject / rule` 优先；
   - **Background / Lessons / Done**：默认不整段注入，由运行时按当前任务标题 / notes / 补充指令（项目对话按项目名称 / 概览 / 消息）做关键词检索（中文 2-gram + 拉丁词，最多 5 条命中），按预算经 `searchMemoryEntries` + `buildMemoryPromptSection` 注入；
   - 显式读取工具：`read_memory`（按 `kind / scope / limit / maxChars` 读取启用条目）与 `search_memory`（关键词搜索），在 `coding / test / reviewer / research` 角色与专家工具白名单中可用（只读，不进入审批工具集合）。
4. 上下文预算：总字符预算环境变量 `WORKING_PLANE_AGENT_MEMORY_MAX_CHARS`（默认 6000，夹取 200..20000）；单条超长会截断并标记 `…[truncated]`，超预算条目计数标记 `…[truncated] 还有 N 条记忆未注入，可通过 read_memory / search_memory 查看`。无启用记忆时区段为空，旧行为完全不变。
5. 安全说明文案固定注明：长期记忆仅作补充，不得覆盖安全规则、工具白名单、审批策略或权限边界；模型不能通过提示词绕过限制。

### 放哪里（快速选择）

- **必须每次遵守的短规则 / 输出格式** → `rule`（工作区共享或专家私有 Notes）；
- **业务定义、产品规则、关键人 / 文件背景** → `background`（按需检索或 `read_memory`）；
- **踩坑与纠正** → `lesson`；
- **任务完成记录** → `done`（自动追加，直接追溯任务 URI）；
- **专家职责 / 角色提示** → 仍放专家 `Job`（`server/experts.ts`），本模块不替代 Job。

## 3. 写入路径

- **显式 CRUD（Human）**：GraphQL `createMemory / rememberMemory / updateMemory / setMemoryEnabled / deleteMemory`。`rememberMemory` 为受控「记住这条规则 / 教训」入口（`kind` 省略默认 `lesson`）。
- **Agent Token 受控写入**：通过 `createMemory / rememberMemory`（需 `TASKS_WRITE`）只允许写入 `background / lesson`，`alwaysInject` 必须为 `false`，且必须提供至少一个来源（`sourceTaskId / sourceRunId / sourceActivityId / sourceUri`）；`sourceActor` 强制为 Agent 身份。Agent Token 不能修改 / 删除 / 启停已有记忆，也不能写 `rule`。
- **模型运行时**：不暴露任何记忆写工具，默认不能让模型无审核改写长期规则或 Background / Lessons；运行中只读注入 + `read_memory / search_memory`。
- **Done 自动追加**：任务状态从非 `completed` → `completed` 时，resolver 调用 `appendDoneForTaskSafe`（失败只告警不影响任务完成）：
  - 若任务最近 Agent 运行记录带 `expertId`（或显式指定）→ 追加到该专家私有 `done`；否则追加到工作区共享 `done`；
  - 内容仅为 `已完成：<标题>（任务 <id>）` 摘要（≤500 字符），不复制任务 notes 正文；
  - 来源 `sourceType=task_completed`、`sourceTaskId`、`sourceUri=workingplane://workspace/<id>/task/<taskId>`；同一任务幂等去重，不会重复追加；
  - 开关 `WORKING_PLANE_AGENT_MEMORY_DONE_ENABLED`（默认开启；`0 / false / off / no / disabled` 关闭）。

## 4. 权限矩阵

| 操作 | owner | admin | member | Agent Token |
| --- | --- | --- | --- | --- |
| 读工作区共享记忆 | 可以 | 可以 | 可以 | `TASKS_READ` |
| 写 / 改 / 删 / 启停工作区共享记忆 | 可以 | 可以 | 拒绝（`FORBIDDEN`） | 仅受控创建带来源 `background/lesson`；不可改规则 / 已有条目 |
| 读专家私有记忆 | 全部 | 全部 | 专家启用且 `useRoles` 含 `member` | `TASKS_READ`（专家需存在） |
| 写 / 改 / 删 / 启停专家私有记忆 | 按专家 `editRoles`（默认 owner/admin） | 按专家 `editRoles` | 默认拒绝 | 仅受控创建带来源 `background/lesson`（专家需启用） |
| 读 `done` 等带来源任务的记忆 | 来源 private 任务按 `canViewTask` 过滤 | 同上 | 同上 | 同 `canViewTask`（Agent 视角） |

- 运行时注入 `filterMemoryEntriesForTaskContext`：来源为 `private` 任务的记忆只允许注入该任务自身的运行，不会泄漏到其他任务 / 项目对话；项目对话只注入来源为 workspace 可见任务或无任务来源的记忆。
- 删除 / 停用的记忆不参与运行时注入与检索；已存在的历史 Agent 运行不受影响。
- 跨工作区：存储按工作区 `dataDir` 隔离；`sourceUri` 与 GraphQL 查询均遵守当前工作区与任务可见性；无跨工作区查询入口。

## 5. GraphQL API

Query：

- `memories(filter: MemoryFilterInput): [MemoryEntry!]!` — `filter: { scope, expertId, kind, enabled, search, limit }`（按角色与来源任务可见性过滤，默认按更新时间倒序）；
- `memory(id: ID!): MemoryEntry` — 不可见或不存在返回 `null`。

Mutation：

- `createMemory(input: CreateMemoryInput!): MemoryEntry!`
- `rememberMemory(input: RememberMemoryInput!): MemoryEntry!`
- `updateMemory(input: UpdateMemoryInput!): MemoryEntry!`（`expectedVersion` 乐观锁）
- `setMemoryEnabled(id: ID!, enabled: Boolean!, expectedVersion: Int): MemoryEntry!`
- `deleteMemory(id: ID!): Boolean!`

`MemoryEntry` 字段：`id / scope / expertId / kind / content / enabled / alwaysInject / provenance / createdBy / createdAt / updatedAt / version / canEdit`。错误码：`BAD_USER_INPUT`（校验 / 来源 / 跨工作区）、`FORBIDDEN`（权限 / Agent Token 限制）、`CONFLICT`（版本冲突）。

## 6. MCP 操作

`mcp/operations/` 新增：`ListMemories`、`GetMemory`、`CreateMemory`、`RememberMemory`、`UpdateMemory`、`SetMemoryEnabled`、`DeleteMemory`。读取需要 `TASKS_READ`；Agent Token 只可受控创建带来源的 `background / lesson`（需 `TASKS_WRITE`），更新 / 删除 / 启停仅限 Human（Agent Token 调用返回 `FORBIDDEN`）。

## 7. 前端入口

- 设置面板新增工作区分区 **记忆与规则**（`src/components/settings/MemorySettings.tsx` + `MemoryPanel.tsx`）：支持工作区 / 全部 / 专家作用域筛选、类型 / 启用状态 / 关键词筛选，新建、编辑、启停、删除，来源展示 / 复制 URI / 跳转来源任务。
- **专家与助手**卡片新增「笔记」按钮，在专家详情内展开该专家的私有 Notes 面板（只读用户可按可见性查看）。
- 组件：`src/apollo/memoryGraphql.ts`、`src/api/memory.ts`；新增英文 i18n 文案。

## 8. 边界与后续

- 不自动把完整会话 / 代码全文 / 工具结果写入长期记忆；`done` 只保留标题摘要与稳定来源。
- 不引入向量数据库 / RAG：当前检索为文件 + 关键词匹配（中文 2-gram + 拉丁词）与显式工具读取。
- 跨专家共享仅通过工作区级共享规则显式共享，专家私有 Notes 彼此隔离。
- 自动从对话中沉淀常驻规则（无审核改写 Job / rule）不在本阶段范围。
