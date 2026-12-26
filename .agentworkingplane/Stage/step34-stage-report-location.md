# Step 34：Stage 报告位置重构

> 日期：2026-12-26
> 对应任务：`0d66d63c-8820-4ffa-ad54-2fc9f72d587c`（Stage报告位置重构）

## 背景与问题

- 此前 Web 应用的 Stage 数据读取 `<workspace root>/Stage/*.md`，但实际阶段报告既存在于根 `Stage/` 也存在于 `docs/`，路径不统一。
- `docs/` 同时存放 Stage 阶段报告与项目/调研文档，职责混杂。
- 需要把 Stage 文件统一迁移到工作区数据目录 `.agentworkingplane/Stage/`，后续 Agent 编写 Stage 文件走同一路径。

## 实施内容

1. **数据迁移与去重**
   - 合并根 `Stage/*.md`（24 个）与 `docs/` 内 Stage 报告（`step22`–`step33` 等）。
   - 同名重复文件逐字节比对一致后去重，共迁移 36 个 `.md` 文件到 `.agentworkingplane/Stage/`。
   - `docs/` 中调研文档（Research）随后同样迁移到 `.agentworkingplane/Research/`（两个 `research-*.md` 文件）；`docs/` 仅保留项目文档用途，根 `Stage/` 目录移除。
2. **服务端读取路径**
   - `server/repo.ts` 的 `listStage / readStage` 改为读取 `getDataDir()/Stage/*.md`（默认工作区即 `.agentworkingplane/Stage/`）。
   - `server/storage.ts` 初始化工作区时自动创建 `.agentworkingplane/Stage/` 目录。
3. **Agent 写入统一路径**
   - 服务端 Agent 工作区工具 `resolveWorkspacePath` 允许访问 `.agentworkingplane/Stage/<name>.md` 与 `.agentworkingplane/Research/<name>.md`（仅 `.md` 文件；其余 `.agentworkingplane` 路径仍受保护）。
   - `server/research.ts` 会扫描 `.agentworkingplane/Research/*.md`，未登记 `research.json` 的文件同样可被 `researchReports / researchBody` 发现。
   - 更新 `server/agent/tools.ts`、`server/agent/config.ts`、`src/components/settings/AgentPromptSection.tsx` 与 `skills/working-plane/SKILL.md`，明确 Stage / Research 报告统一写入对应 `.agentworkingplane` 子目录，`docs/` 仅留项目文档。
4. **前端与文档**
   - Stage 页签正文 URI 显示为 `.agentworkingplane/Stage/<name>`，页签提示 / i18n 文案同步更新。
   - `README.md` 的 Stage 报告链接迁移到 `.agentworkingplane/Stage/`。
   - `server/graphql/schema.ts` 与 `mcp/schema.graphql` 注释同步。

## 验证

- `pnpm typecheck`、`pnpm build` 通过。
- `.agentworkingplane/Stage/` 包含合并去重后的 36 份阶段报告；`docs/` 仅保留调研文档；根 `Stage/` 已移除。
- GraphQL `stages` / `stageBody` 与 Stage 页签读取新路径。
