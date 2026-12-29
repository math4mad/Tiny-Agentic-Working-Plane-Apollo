# 审计日志项目维度过滤、CSV / JSON 导出与读取审计（Plane P1-6b）

> 来源：Plane 功能调研报告 P1-6（审计日志过滤 / 导出与读取自身审计）。
> 目标：增强 append-only 审计日志（`~/.agentworking-plane/audit-log.jsonl`）的可观测性：记录可空 `projectId`，查询支持 `projectId / action / actor / target / 时间范围`，新增 owner/admin 专用的脱敏 CSV / JSON 导出，并让读取 / 导出审计本身也写入审计事件。

## 1. 数据模型增强

`AuditEvent`（`server/audit.ts`）新增：

- `projectId: string | null`（可空）
- 写入时自动推导优先级：
  1. 显式 `AppendAuditInput.projectId`
  2. `metadata.projectId`（字符串且非空）
  3. `targetType === 'project'` 时取 `targetId`
  4. 否则 `null`
- 旧 JSONL 记录读取时自动归一化 `projectId = null`，不影响既有日志与查询。

领域纯函数（`src/domain/auditLog.ts`）：

- `resolveAuditFilter / matchesAuditFilter`：筛选条件解析与匹配
- `redactAuditText / redactAuditEvent`：敏感文本脱敏与安全事件视图（移除 `metadata`）
- `formatAuditCsv / formatAuditJson`：CSV（防公式注入）与 JSON 导出
- `AUDIT_CSV_HEADERS`：
  `id,at,actorId,actorName,actorKind,action,targetType,targetId,projectId,workspaceId,detail`

## 2. 查询过滤

`AuditQuery` / GraphQL 参数支持：

| 字段 | 语义 |
| --- | --- |
| `projectId` | 精确匹配事件 `projectId` |
| `action` | 精确匹配；支持末尾 `*` 前缀匹配（如 `task.*`、`project_member.*`） |
| `actor` | Actor id（忽略大小写精确）或 `actorName` 忽略大小写包含匹配 |
| `targetType` / `targetId` | 精确匹配目标类型 / id |
| `from` / `to` | `YYYY-MM-DD`（UTC 日界，`to` 含当天）或 ISO 时间；`from > to` 返回 `BAD_USER_INPUT` |

- `workspaceAuditLog(action, projectId, actor, targetType, targetId, from, to, limit, offset)` 固定 `workspaceId = 当前工作区`；仍按时间倒序分页（默认 50，最大 200）。
- `instanceAuditLog(action, workspaceId, projectId, actor, targetType, targetId, from, to, limit, offset)` 支持跨工作区实例审计 + 相同过滤条件。
- GraphQL 读取输出对 `actorName / targetId / detail` 做脱敏（嵌套事件中的旧日志若意外包含 token / secret 也会被遮蔽）；`metadata` 不暴露到 GraphQL。

## 3. 导出：`exportAuditLog(format, filter)`

GraphQL：

```graphql
enum AuditExportFormat { csv json }

input AuditFilterInput {
  projectId: ID
  action: String
  actor: String
  targetType: String
  targetId: String
  from: String
  to: String
}

type Query {
  exportAuditLog(format: AuditExportFormat!, filter: AuditFilterInput): String!
}
```

- 权限：仅 **Human 工作区所有者 / 管理员**（`requireWorkspaceManagerAudit`）；成员与 Agent Token 返回 `FORBIDDEN`。
- 过滤固定当前工作区 `workspaceId`；全量匹配（不分页，上限 10000 条，按时间倒序）后格式化：
  - `csv`：表头 + 每条一行；公式注入防护（`= + - @ \t \r` 开头加 `'` 前缀）与标准 CSV 引号 / 换行转义；
  - `json`：`{ "exportedAt": "...", "count": N, "events": [ ... ] }`，每个事件仅包含安全字段（不含 `metadata`）。
- **敏感字段脱敏**（CSV / JSON / GraphQL 读取）：
  - `wp_agent_*`、`whsec_*`、`wp_session=...` → `[REDACTED]`
  - `Bearer <token>` → `Bearer [REDACTED]`
  - `password / passwd / secret / token / apiKey / authorization / cookie / session` 键值（含引号包裹值）→ `key=[REDACTED]`
- `exportAuditEvents(query)` 服务函数导出全量匹配事件（上限 10000），供测试 / 内部复用。

## 4. 读取 / 导出自身写审计

- `workspaceAuditLog` 查询成功后写入 `audit_log.read`（targetType `audit_log`、targetId 当前 workspaceId、workspaceId 当前工作区，detail 记录过滤参数 / limit / offset；**不包含在本次返回中**，下一次查询可见）。
- `instanceAuditLog` 查询写入 `audit_log.read`（targetId `instance`，workspaceId 为查询或当前工作区，detail 记录过滤参数）。
- `exportAuditLog` 导出成功后写入 `audit_log.exported`（detail 记录 `format / count / action / projectId / actor / targetType / targetId / from / to`，不含导出正文与敏感内容）。
- 读取 / 导出审计事件本身不包含任何原始敏感值（脱敏后 detail 也不含）。

## 5. MCP

- `WorkspaceAuditLog`（Query，Human-only）：筛选读取当前工作区审计（支持 action / projectId / actor / targetType / targetId / from / to / limit / offset）。
- `ExportAuditLog`（Query，Human-only）：`format: csv|json` + `AuditFilterInput` 导出。
- 实际 resolver 仍要求工作区 owner/admin 或实例管理员；远程 MCP 通过 `HUMAN_ONLY_TOOLS` 阻止 Agent Token 调用。
- `mcp/schema.graphql` 与 `server/remoteMcpOperations.generated.ts` 已同步生成。

## 6. 测试与验证

- 领域测试 `tests/domain/auditLog.test.ts`：
  - 过滤：projectId / action 通配 / actor id 或名称 / target / 日期边界（UTC 日界）/ 非法时间范围；
  - 脱敏：`wp_agent_*` / `whsec_*` / `Bearer` / `password=...` / `api_key=...` / Cookie / 引号值；
  - CSV 表头、公式注入防护（`=SUM`、`+1` 等）、逗号 / 引号 / 换行转义；JSON 不含 `metadata` 且已脱敏。
- 服务端测试 `tests/server/auditLog.test.ts`：
  - 种子审计事件（含 projectId、targetType=project 自动推导、跨工作区事件、敏感 detail、metadata、公式 detail）；
  - `workspaceAuditLog` 过滤与分页、GraphQL 输出脱敏 / 不含 metadata、成员 / Agent 拒绝、成员审计读取写入 `audit_log.read`、实例审计过滤与读取审计；
  - `exportAuditLog` CSV / JSON 导出脱敏 / 不含 metadata / 公式注入防护 / 过滤生效；成员与 Agent 拒绝；非法时间范围 `BAD_USER_INPUT`；导出写入 `audit_log.exported` 且不包含敏感值。
- `pnpm check` 与 `pnpm build` 全通过。

## 7. 已知边界

- `projectId` 为**可空**：历史事件与未显式传入项目上下文的旧调用可能为 `null`；新写入优先使用显式 `projectId` / `metadata.projectId` / `targetType=project` 自动推导，未自动推断的调用（例如部分未传 projectId 的任务 / 工时审计）仍可能为 `null`，不会追溯修改历史日志。
- 导出上限 10000 条（超过按时间倒序截断）；更大规模导出建议后续接入外部存储 / 分片；
- 脱敏基于模式匹配（token / secret 键值等），不扫描任意自由文本中的非模式化隐私；审计写入点仍应避免记录敏感正文；
- 前端设置页审计面板尚未新增过滤 / 导出控件（通过 GraphQL / MCP 使用）。
