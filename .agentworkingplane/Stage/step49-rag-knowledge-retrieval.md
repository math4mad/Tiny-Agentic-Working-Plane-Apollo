# Step 49 报告：RAG 知识检索先行实施（LightRAG）

> 日期：2026-12-28
> 对应任务：`2cd5e118-453d-44b3-b513-f12882011e55`（RAG 可先行实施；来源 Research `research-dify-app` P0-3）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/2cd5e118-453d-44b3-b513-f12882011e55`
> 结论：**完成最小可用 RAG 闭环，可继续评审与试用**；以 LightRAG 为可选外部语义检索服务，并保留本地关键词回退，不引入 Working Plane 自身的向量库/模型调用。

## 1. 实施内容

1. **领域层** `src/domain/rag.ts`：来源类型（document / research / stage / memo / task / proposal）、引用与状态类型、查询清洗、模式规范化、扁平唯一 `fileSource`（`wp-<kind>-<id>.md`，适配 LightRAG basename 归一化）、索引文本构造、LightRAG references 解析、关键词回退检索与片段截取。
2. **服务端** `server/rag.ts`：
   - LightRAG HTTP 适配（`X-API-Key`、超时、错误归一化；`/health`、`/documents/text`、`/documents/paginated`、`/documents/delete_document`、`/query`）；
   - 共享知识源收集：Documents、Research（`.md` 报告与 Markdown 研究附件）、Stage、Memo、Task、Proposal；**private Task / Document 及其 Memo 排除**；
   - `<dataDir>/rag-index.json` 映射（sourceUri ↔ fileSource ↔ lightragDocId/trackId/status）与增量同步：内容哈希未变跳过；变更/force 先删旧再插入；删除/变 private 清理远端文档；刷新处理状态；
   - `ragStatus` / `ragSearch` / `ragSync`；LightRAG 禁用/不可用/查询失败/索引为空/项目受限 Token 自动回退本地关键词检索并给出 `fallbackReason`。
3. **GraphQL**：新增 `RagCitation` / `RagSearchResult` / `RagIndexEntry` / `RagStatus` / `RagSyncResult` 类型与 `ragStatus` / `ragSearch` 查询、`ragSync` 变更（`WORKSPACE_WRITE` 或 Human 工作区所有者/管理员；审计 `rag.synced`）；`mcp/schema.graphql` 重新生成。
4. **MCP**：新增 `mcp/operations/RagStatus.graphql`、`RagSearch.graphql`、`RagSync.graphql`，重新生成 `server/remoteMcpOperations.generated.ts`；`server/remoteMcp.ts` 增加对应 Scope 映射（读 `TASKS_READ`、写 `WORKSPACE_WRITE`）。
5. **Agent Runtime**：新增只读工具 `search_knowledge`（`server/agent/tools.ts`），加入 `coding / test / reviewer / research` 角色与静态专家模板（`server/agent/config.ts`、`server/expertTemplates.ts`），提示词引导优先检索并引用来源。
6. **前端**：项目页新增「知识检索」页签（`RagPanel.tsx`）：状态与索引来源、同步/重建、模式选择、检索结果与引用卡片/跳转；`projectTabs.ts`、`projectTabMeta.ts`、`ProjectPage.tsx` 注册。
7. **文档**：新增 `docs/rag.md`；更新 `docs/README.md`、`docs/architecture.md`、`docs/agent-guide.md`、`mcp/README.md`、`skills/working-plane/SKILL.md`、`README.md`、`llms.txt`。

## 2. 验证证据

- `pnpm typecheck` 通过；`pnpm lint` 通过；`pnpm build`（前端 + 服务端包）通过；`pnpm check:runtime` 通过。
- `pnpm test`：34 个测试文件、223 个测试全部通过（含新增 `tests/domain/rag.test.ts` 6 项与 `tests/server/rag.test.ts` 7 项）。
- 真实 LightRAG 1.5.7 冒烟（临时端口 + 临时 Working Plane 工作区，未触碰用户数据）：
  - `ragStatus` 返回 `enabled=true / available=true / baseUrl=http://127.0.0.1:19621`；
  - 创建工作区文档后 `ragSync` 成功入队并映射 `fileSource=wp-document-<id>.md`，`ragStatus` 显示条目 `processing`；
  - 在 LightRAG 处理占用期间 `ragSearch` 8s 超时后自动回退本地关键词检索并返回工作区文档引用 URI，验证降级链路；
  - LightRAG 侧使用 Ollama `nomic-embed-text`（768 维）与 OpenRouter 免费模型（`openrouter/free`）完成实体抽取与向量写入（`lightrag.log` 记录缓存保存、16 实体/10 关系合并、embedding flush 成功）。
- 说明：真实环境中 OpenRouter 免费模型可能限流/排队，导致首次索引耗时较长；`docs/rag.md` 给出本地 Ollama LLM 备选与超时配置。

## 3. 边界与后续

- 不自动在每次保存时触发同步（避免不可控 LLM 成本）；当前由「知识检索」页签或 `ragSync` 手动触发（可后续加工作区级自动同步开关）。
- 多工作区需各自独立 LightRAG 实例/数据目录（`rag.json` 可按工作区分设 `baseUrl`），避免共享实例跨工作区查询。
- 索引全工作区共享、不按项目切片；引用带 `projectId` 并在受限 Token 下回退关键词过滤。
- 下一步建议（需 Human 决定）：真实用户工作区同步/试用反馈、按需自动同步、检索评测集/参考问题、结果重排与嵌入模型调优。
