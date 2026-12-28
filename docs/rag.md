# RAG 知识检索（LightRAG）

> 对应任务：RAG 可先行实施（`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/2cd5e118-453d-44b3-b513-f12882011e55`）
> 来源调研：`.agentworkingplane/Research/research-dify-app.md` 第 5 节 P0-3「基于现有知识资产的 RAG 检索与引用溯源」。

## 1. 能力概览

Working Plane 现在可以把 **工作区共享知识资产** 同步到外部 **LightRAG Server**，并提供带引用溯源的语义检索：

- **知识来源**：`Documents`（文档）、`Research`（`.agentworkingplane/Research/*.md` 与 `kind=research` 的 Markdown 附件）、`Stage`（阶段总结）、`Memo`（任务备忘录）、`Task`（任务卡标题 / notes / 标签）、`Proposal`（提案标题 / goal）。
- **隐私边界**：只索引工作区共享内容；**private Task、private Document 及其 Memo 不进入共享索引**；检索结果按当前主体可见性与 Agent Token 的 `allowedProjectIds` 二次过滤。
- **检索**：默认 LightRAG `mix` 模式（知识图谱 + 向量），支持 `local / global / hybrid / naive`；每条引用都映射回稳定的 `workingplane://` URI，可打开对应任务 / 文档 / Research / Stage 页面。
- **降级**：LightRAG 未启用、不可用、查询失败、索引为空，或调用方是「项目受限 Agent Token」时，自动回退到本地关键词检索（中文 2-gram + 拉丁词），并在结果中通过 `fallbackReason` 说明原因。
- **入口**：
  - 项目页签 **知识检索**（`RagPanel`）：状态卡片、索引来源列表、同步 / 重建索引、检索与引用卡片；
  - GraphQL：`ragStatus` / `ragSearch` / `ragSync`；
  - MCP：`RagStatus` / `RagSearch` / `RagSync`（Apollo MCP Server 与远程 `/mcp`）；
  - 服务端 Agent 工具：`search_knowledge`（`coding / test / reviewer / research` 角色与对应专家模板可用）。

## 2. 架构与数据流

```text
Working Plane 工作区（共享知识）
  Documents / Research(+附件) / Stage / Memo / Task / Proposal
        │ collectSharedRagSources()  （排除 private；带稳定 URI）
        ▼
server/rag.ts ── 增量同步（sha256 内容哈希） ──►  LightRAG Server（外部 HTTP 服务）
        │   /documents/text /documents/paginated /documents/delete_document
        │
        ├── <dataDir>/rag-index.json：sourceUri ↔ fileSource(wp-<kind>-<id>.md) ↔ lightragDocId/trackId/status
        │
GraphQL / MCP / Agent 工具 / 项目页「知识检索」页签
        │ ragSearch(query, mode, limit)
        ▼
LightRAG /query（include_references + include_chunk_content）
        │ references[].file_path → rag-index.json → sourceUri → 可见性 / 项目范围过滤
        ▼
RagSearchResult { answer, citations[{ referenceId, uri, kind, id, title, snippet, projectId }], usedLightRag, fallbackReason, responseTimeMs }
```

### 2.1 服务端模块

| 文件 | 职责 |
| --- | --- |
| `src/domain/rag.ts` | 共享类型与纯函数：查询清洗、模式规范化、文件源命名、索引文本构造、LightRAG references 解析、关键词回退检索、片段截取 |
| `server/rag.ts` | LightRAG HTTP 适配（`X-API-Key` 鉴权 / 超时 / 错误归一化）、共享知识源收集、`rag-index.json` 读写、`syncRagIndex` / `getRagStatus` / `searchRag`、Agent 工具输出格式化 |
| `src/api/rag.ts` + `src/components/project/RagPanel.tsx` | Apollo Client API 与项目页「知识检索」页签 |
| `server/graphql/schema.ts` / `resolvers.ts` | `RagStatus` / `RagCitation` / `RagSearchResult` / `RagIndexEntry` / `RagSyncResult` 类型与查询 / 变更（写审计 `rag.synced`） |
| `mcp/operations/Rag*.graphql` | Apollo MCP / 远程 MCP 工具：`RagStatus` / `RagSearch` / `RagSync` |
| `server/agent/tools.ts` + `config.ts` | 只读工具 `search_knowledge`（不改文件、不需审批），角色提示词引导带引用检索 |

### 2.2 索引存储（`<dataDir>/rag-index.json`）

```json
{
  "version": 1,
  "lastSyncAt": "2026-12-28T15:30:00.000Z",
  "entries": [
    {
      "sourceUri": "workingplane://workspace/<ws>/document/<id>",
      "kind": "document",
      "sourceId": "<id>",
      "projectId": "project-working-plane",
      "title": "设计文档",
      "fileSource": "wp-document-<id>.md",
      "contentHash": "sha256...",
      "lightragDocId": "doc-...",
      "trackId": "insert_...",
      "status": "indexed",
      "error": null,
      "indexedAt": "2026-12-28T15:30:05.000Z",
      "updatedAt": "2026-12-28T15:30:05.000Z"
    }
  ]
}
```

- `status`：`queued`（已入队）/ `processing`（LightRAG 解析、抽取中）/ `indexed`（`processed`）/ `failed`（含 `error`）。
- LightRAG 会把 `file_source` 归一化为 basename，因此 `fileSource` 采用扁平唯一文件名 `wp-<kind>-<id>.md`；引用反查按 basename 匹配。
- 同步语义：内容哈希不变且状态非失败 → 跳过；内容变化或 `force=true` → 先删除旧 LightRAG 文档再重新插入（遇到 LightRAG 删除/扫描占用时以短退避重试 `409`）；来源被删除或变为 private → 从 LightRAG 删除对应文档。
- LightRAG 文档处理是异步的：`ragSync` 入队后尽量刷新一次状态；`ragStatus` 在有 `queued/processing` 条目时再按 `/documents/paginated` 刷新；前端在 `pending > 0` 时每 4 秒轮询。

## 3. 配置与启动 LightRAG

### 3.1 Working Plane 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `WORKING_PLANE_RAG_ENABLED` | `true` | `0/false` 关闭 RAG（关闭后 `ragSearch` 只走关键词回退） |
| `LIGHTRAG_BASE_URL`（或 `WORKING_PLANE_RAG_URL`） | `http://127.0.0.1:9621` | LightRAG Server 地址 |
| `LIGHTRAG_API_KEY` | 空 | 作为 `X-API-Key` 头发送；**不要写入仓库 / 任务卡 / 文档** |
| `WORKING_PLANE_RAG_QUERY_TIMEOUT_MS` | `60000` | 单次 `/query` 超时（3000–300000） |

工作区级可选配置 `<dataDir>/rag.json`（不含密钥）：`{ "enabled": true, "baseUrl": "http://127.0.0.1:9621", "queryTimeoutMs": 60000 }`。

> **多工作区隔离**：LightRAG 实例的数据目录是单 workpace 的；多工作区部署应为每个 Working Plane 工作区配置独立 LightRAG 实例/数据目录，并在各自 `rag.json` 中指向不同 `baseUrl`（不要多个工作区共用同一 LightRAG 数据目录，否则查询会跨工作区）。

### 3.2 启动 LightRAG（本机示例）

本机已验证安装 `~/.local/bin/lightrag-server`（`lightrag-hku` 1.5.7），Ollama 提供嵌入模型；OpenRouter 免费模型可作 LLM（免费模型可能限流/排队，生产可换稳定模型或本地 Ollama LLM）：

```bash
# 1) 本地嵌入模型（Ollama）
ollama pull nomic-embed-text   # 768 维

# 2) 启动 LightRAG Server（独立终端；密钥只放环境变量）
export LLM_BINDING=openai
export LLM_BINDING_HOST=https://openrouter.ai/api/v1
export LLM_MODEL="openrouter/free"          # 或具体免费模型，如 google/gemma-4-31b-it:free
export LLM_BINDING_API_KEY="$OPENROUTER_KEY" # 来自 shell 环境变量，不写入仓库
export EMBEDDING_BINDING=ollama
export EMBEDDING_BINDING_HOST=http://127.0.0.1:11434
export EMBEDDING_MODEL=nomic-embed-text
export EMBEDDING_DIM=768
export LIGHTRAG_API_KEY="<自定的 LightRAG API Key>"
export WORKING_DIR=/path/to/lightrag-data/rag_storage
export INPUT_DIR=/path/to/lightrag-data/inputs
export TIMEOUT=180 LLM_TIMEOUT=180

~/.local/bin/lightrag-server --host 127.0.0.1 --port 9621 --log-level INFO
```

- 本地 Ollama LLM 备选：`LLM_BINDING=ollama`、`LLM_BINDING_HOST=http://127.0.0.1:11434`、`LLM_MODEL=<本地模型>`（需支持指令/JSON 输出；速度取决于机器）。
- Working Plane 侧启动时带上 `LIGHTRAG_BASE_URL=http://127.0.0.1:9621` 与 `LIGHTRAG_API_KEY=<同一个 Key>`。
- 首次同步会把所有共享知识源送入 LightRAG 做实体/关系抽取（调用 LLM，耗时取决于模型与文档量），建议先在 UI 点「同步索引」，等状态变为 `已索引` 后再检索。
- 健康检查：`curl -H "X-API-Key: $LIGHTRAG_API_KEY" http://127.0.0.1:9621/health`。

## 4. GraphQL / MCP 接口

### 4.1 类型

- `RagCitation { referenceId, uri, kind, id, title, snippet, projectId }`
- `RagSearchResult { query, answer, citations, mode, usedLightRag, fallbackReason, responseTimeMs }`
- `RagIndexEntry { sourceUri, kind, sourceId, projectId, title, fileSource, status, error, lightragDocId, trackId, indexedAt, updatedAt }`
- `RagStatus { enabled, available, reason, baseUrl, lastSyncAt, total, indexed, pending, failed, entries }`
- `RagSyncResult { total, indexed, queued, failed, removed, unchanged, lastSyncAt }`

### 4.2 查询与变更

```graphql
query {
  ragStatus {
    enabled available reason baseUrl lastSyncAt
    total indexed pending failed
    entries { sourceUri kind title status error }
  }
}

query {
  ragSearch(query: "RAG 选型结论是什么？", mode: "mix", limit: 8) {
    query answer mode usedLightRag fallbackReason responseTimeMs
    citations { referenceId uri kind id title snippet projectId }
  }
}

mutation {
  ragSync(force: false) { total indexed queued failed removed unchanged lastSyncAt }
}
```

- `ragStatus` / `ragSearch`：需要 `TASKS_READ`（Human 成员或 Agent Token）。
- `ragSync`：Human 仅工作区所有者 / 管理员；Agent Token 需要 `WORKSPACE_WRITE`；写入审计事件 `rag.synced`。
- MCP 对应操作：`RagStatus`、`RagSearch`、`RagSync`（`mcp/operations/`，已同步生成远程 MCP 操作与 `mcp/schema.graphql`）。

### 4.3 Agent 工具 `search_knowledge`

服务端 Agent 的 `coding / test / reviewer / research` 角色（及静态专家模板）新增只读工具：

```json
{ "query": "检索问题", "mode": "mix", "limit": 6 }
```

返回 LightRAG 回答或本地关键词命中，并附带 `workingplane://` 引用列表；LightRAG 失败自动回退，不抛错阻断运行。`plan` 角色保持无工具（其上下文仍包含 Research 正文）。

## 5. 证据与测试

- 单元 / 服务测试：`tests/domain/rag.test.ts`、`tests/server/rag.test.ts`（本地 mock LightRAG HTTP 服务，覆盖增量同步、变更删除、force 重建、引用映射与未知引用过滤、不可用/查询失败/未启用/受限项目回退、状态与禁用）。
- 手动验证建议：
  1. `pnpm check`（typecheck + lint + 全量 vitest + runtime 数据检查）；
  2. 启动 LightRAG 与 Working Plane 后，在项目页添加「知识检索」页签 → 点击「同步索引」→ 等待 `已索引` → 输入问题检索，确认回答与引用 URI 可点击跳转；
  3. MCP 侧：`RagStatus` → `RagSync` → `RagSearch`。

## 6. 已知边界

- LightRAG 文档处理依赖 LLM，首次同步/重建耗时可能从数十秒到数分钟；免费 OpenRouter 模型可能 429 限流，建议配置稳定模型或本地模型。
- 检索回答由 LightRAG 的 LLM 基于共享索引生成；引用过滤保证不展示无权来源，但共享索引本身只包含 `workspace` 可见内容，private 内容不会进入上下文。
- 目前没有自动在文档保存时触发同步（避免每次编辑都触发 LLM 成本）；需要手动点击同步 / 调用 `ragSync`，或在未来按工作区开启自动同步。
- 索引为单工作区维度，不支持按项目切片检索；`ragSearch` 返回全工作区共享知识命中（引用带 `projectId` 可辨识）。
- `rag-index.json` 与其他 JSON 存储一样由单进程写队列串行写；多实例部署注意共享数据目录与 LightRAG 实例归属。
