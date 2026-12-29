# 敏感数据只读扫描 MVP（Plane P2-6a）

> 来源：Plane P2 评估报告 `research-plane-p2-evaluation.md` §6（Argus 式轻量扫描）。
> 目标：对工作区文本内容做**只读**敏感信息扫描，结果仅保存脱敏预览与哈希（不落原文），支持 allowlist 忽略并写入审计；不自动修改/删除/隐藏内容。

## 1. 规则（`src/domain/sensitiveScan.ts`）

| 规则 id | 类别 / 级别 | 说明 |
| --- | --- | --- |
| `wp_agent_token` | secret / high | `wp_agent_...` Agent Token |
| `webhook_secret` | secret / high | `whsec_...` |
| `openai_style_key` | secret / high | `sk-...` 风格 API Key |
| `aws_access_key` | secret / high | `AKIA[0-9A-Z]{16}` |
| `github_token` | secret / high | `ghp_/gho_/...` |
| `private_key` | private_key / high | PEM 私钥块 |
| `bearer_token` | secret / high | `Bearer ...` |
| `credential_assignment` | secret / medium | `password / secret / token / apiKey / authorization / cookie` 赋值 |
| `email` | pii / medium | 邮箱 |
| `phone` | pii / low | 宽松手机号匹配 |
| `credit_card` | financial / high | 13–19 位卡号（Luhn 校验通过才报告） |

- 输出 `SensitiveFinding { id, ruleId, category, severity, description, sourceKind, sourceId, field, line, redactedPreview, valueHash }`；`redactedPreview` 仅保留少量首尾字符（如 `wp_…234`），`valueHash` 为 FNV-1a 哈希；**不返回匹配原文**；每段最多 200 条（扫描上限默认 200，可传 `maxFindings`，最大 500）。
- `allowlist.ruleIds` 与 `allowlist.valueHashes` 过滤发现；allowlist 不保存原始值。

## 2. 扫描范围（`server/sensitiveScan.ts`，只读）

- 任务 `title / notes`（最多 2000 任务）
- 任务评论 `body`（`task-comments.json`，跳过已删除）
- Document `body`（最多 1000）
- Reference `content / note` 与固定网页快照（`ReferenceContent`，最多 1000）
- Agent Memory `content`（最多 1000）
- `Memo/*.md`、`Review/*.md` 正文文件（最多各 2000）
- 单段上限 200,000 字符；总源上限 5000；不扫描二进制附件；按 `maxFindings` 截断。
- 结果持久化 `<dataDir>/sensitive-scan.json`（仅脱敏预览/哈希/统计）；allowlist 持久化 `<dataDir>/sensitive-scan-allowlist.json`。

## 3. GraphQL / 权限 / 审计

- Query（仅 Human owner/admin；读取结果 / allowlist 需 `requireWorkspaceManager`）：
  - `sensitiveScanResult: SensitiveScanResult`（最近一次扫描）
  - `sensitiveScanAllowlist: SensitiveScanAllowlist!`
  - `sensitiveScanRules: [SensitiveScanRule!]!`（`WORKSPACE_READ`）
- Mutation（仅 Human owner/admin；`requireWorkspaceManagerAudit`）：
  - `scanSensitiveData(maxFindings: Int): SensitiveScanResult!` → 写审计 `sensitive_scan.completed`（detail 仅 sources/chars/findings/duration）；
  - `updateSensitiveScanAllowlist(input: { ruleIds?, valueHashes? }): SensitiveScanAllowlist!` → 写审计 `sensitive_scan.allowlist_updated`（仅计数）。
- 扫描不修改任何任务 / 评论 / 文档 / 引用；成员与 Agent Token 返回 `FORBIDDEN`；审计不包含任何匹配原文。

## 4. 测试

- `tests/domain/sensitiveScan.test.ts`：密钥/Token/私钥/凭证赋值/邮箱/手机号/银行卡（Luhn）规则、脱敏预览不含原文、哈希稳定、allowlist（规则 id / 值哈希过滤）、maxFindings 截断。
- `tests/server/sensitiveScan.test.ts`：GraphQL owner-only 扫描、任务/评论/文档/引用发现与脱敏、持久化文件不含原始敏感值、只读不改内容、allowlist 更新/重扫过滤、审计 `sensitive_scan.completed/allowlist_updated` 不含原文。

## 5. 已知边界

- 扫描基于正则/校验器，存在误报/漏报（尤其是非英文/变形密钥、图片或二进制附件）；结果定位为辅助人工排查，不自动处置；
- 仅扫描工作区文本内容（不扫描附件二进制），后续可扩展附件文本解析 / 增量扫描 / 后台定时（需先评估性能与隐私）；
- 审计外部转发（SIEM / Webhook）拆分为 P2-6b 单独任务，与本扫描复用脱敏规则。
