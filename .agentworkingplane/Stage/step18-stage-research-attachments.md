# Step 18：Stage / Research 附件化实施（方案 A）

> 日期：2026-12-25
> 对应任务：`a720f66a-9b96-41f7-a4a6-08593bfa6252`（实施 Stage,Research）
> 依据：[step17-stage-attachments-feasibility.md](./step17-stage-attachments-feasibility.md) 方案 A

## 1. 实现概览

附件新增 `kind: general | stage | research` 分类；Stage 与 Research 页签改为读取对应分类的 `.md` 附件，支持上传、列表、搜索/排序、正文查看与删除；默认工作区旧的本地 `Stage/*.md` 与 `.agentworkingplane/Research` 报告继续只读兼容合并。`kind=stage/research` 仅接受 `.md` 文件，上传时自动从 Markdown 首个 `# 标题` 提取 `title`、用 `summarizeMarkdown` 生成 `summary`，存储与安全策略复用现有附件设施。

## 2. 服务端改动

| 文件 | 改动 |
| --- | --- |
| `src/shared/attachmentApi.ts` | 新增 `AttachmentKind = 'general' \| 'stage' \| 'research'`；`Attachment` 增加 `kind / title / summary` |
| `server/attachments.ts` | `StoredAttachment` 增加 `kind / title / summary`，旧记录读取时兼容补齐默认 `general` + 文件名标题；`saveAttachment(projectId, file, uploadedBy, kind = 'general')`：`stage/research` 仅接受 `.md`、MIME 归一化为 `text/markdown`、落盘后提取标题与摘要；`listAttachments(projectId?, kind?)` 支持分类过滤 |
| `server/graphql/schema.ts` | 新增 `enum AttachmentKind { general stage research }`；`Attachment` 增加 `kind / title / summary`；`attachments(projectId: ID, kind: AttachmentKind)`；`uploadAttachment(projectId: ID!, file: Upload!, kind: AttachmentKind = general)` |
| `server/graphql/resolvers.ts` | `attachments` 透传 `kind`；`uploadAttachment` 透传 `kind`（默认 `general`）；鉴权保持列表 `WORKSPACE_READ`、写 `WORKSPACE_WRITE` |
| `server/contextMap.ts` | 上下文地图纳入 `kind = research` 的附件（标题 / 摘要 / URI `workingplane://workspace/<id>/research/<attachmentId>`） |

旧 `stages / stageBody` 与 `researchReports / researchBody / createResearch` 保留，用于默认工作区本地 `Stage/` 和旧 `Research/` 文件的兼容读取。

## 3. 前端改动

| 文件 | 改动 |
| --- | --- |
| `src/apollo/attachmentGraphql.ts` | fragment 增加 `kind / title / summary`；查询支持 `$kind`；上传 mutation 支持 `$kind` |
| `src/api/attachments.ts` | `fetchAttachments(projectId?, kind?)`、`uploadAttachment(projectId, file, kind = 'general')`；新增 `fetchAttachmentText(url)` 读取文本正文 |
| `src/components/project/StagePanel.tsx` | 新增 `projectId` prop；读取 `attachments(projectId, 'stage')` + 本地 `stages` 合并（同名优先附件、本地只读）；「上传阶段文档」多选 `.md` 上传为 `kind=stage`；保留排序 / 前 10 条展开；`BodyDialog` 附件走 URL 文本、本地走 `stageBody`；上传文档支持删除（确认弹窗） |
| `src/components/project/ResearchPanel.tsx` | 新增 `projectId` prop；读取 `attachments(projectId, 'research')` + 旧 `researchReports` 合并（标题相同优先附件）；「上传研究报告」多选 `.md` 上传为 `kind=research`；保留搜索 / 排序 / 正文弹窗；上传文档支持删除 |
| `src/routes/ProjectPage.tsx` | 向 `StagePanel` / `ResearchPanel` 传入 `projectId` |
| `src/components/settings/WorkspaceParts.tsx` | `ResearchDialog` 改为：选择所属项目 + 标题/正文生成 `.md` 文件 → `uploadAttachment(projectId, file, 'research')`，不再写本地 Research 文件 |
| `src/components/settings/WorkspaceSettings.tsx` | 研究报告列表合并 `attachments(undefined, 'research')` 与旧报告，统一查看正文 / 复制 URI；新建报告弹层传入项目列表 |
| `src/i18n/translations.ts` | 补充上传阶段文档 / 上传研究报告 / 删除确认等英文翻译 |

## 4. MCP / 文档同步

- `mcp/schema.graphql` 原子更新（含 `AttachmentKind`、`kind/title/summary` 与 `kind` 参数）；Apollo MCP Server 热加载正常。
- `mcp/operations/ListAttachments.graphql` 增加 `$kind: AttachmentKind` 过滤与 `kind / title / summary` 字段。
- `mcp/README.md`、`skills/working-plane/SKILL.md` 更新附件分类说明。

## 5. 调研报告写入 Research

- 将 [step17-stage-attachments-feasibility.md](./step17-stage-attachments-feasibility.md) 以 `kind: research` 上传到 `project-working-plane`：
  - attachment id：`e64be8d7-0296-4530-9fd2-295b88fc0083`
  - title：`Step 17 调研报告：Board 中 Stage 页签改为读取附件列表的可行性`
  - filename：`step17-stage-attachments-feasibility.md`（10955 bytes，`text/markdown`）
  - URL：`/attachments/e64be8d7-0296-4530-9fd2-295b88fc0083`
- 可通过 `attachments(projectId: "project-working-plane", kind: research)`、Research 页签、工作区设置「研究报告」以及 `contextMap`（`kind: research` 条目）看到该报告；正文读取与源文件逐字节一致。

## 6. 验证记录（2026-12-25）

- `pnpm typecheck` 通过；`pnpm build` 通过（Web + 服务端 bundle）；Vite 5173 对 `StagePanel.tsx` / `ResearchPanel.tsx` / `WorkspaceParts.tsx` / `WorkspaceSettings.tsx` 均返回 200。
- 真实 `UploadHttpLink`（经 Vite 5173，Agent Token）端到端：
  - 已有旧附件 `backlog-resident-pi-agent.md` 读取为 `kind: general`、`title: filename`、`summary: ""`（兼容旧记录）。
  - 上传 `stage-test.md`（`kind=stage`）→ 返回 `kind: stage`、`mimeType: text/markdown`、`title: 阶段文档测试`、`summary` 含正文摘要；`GET url` 正文与原文件一致。
  - 上传 `research-test.md`（`kind=research`）→ 返回 `kind: research`、`title: 研究报告测试`、摘要正确。
  - 省略 `kind` 上传 `general-test.md` → 默认 `kind: general`。
  - `attachments(projectId, kind: stage / research / general)` 三类过滤互不混入。
  - 上传 `bad.txt` 作为 stage / research → 分别被拒：「Stage 文档仅支持 .md 文件」/「Research 文档仅支持 .md 文件」。
  - 临时 stage / research / general 附件均已删除清理。
- 种子 Research 报告：
  - MCP `ListAttachments({ projectId: "project-working-plane", kind: "research" })` 返回 `step17-stage-attachments-feasibility.md`（`kind: research`、标题与摘要正确）。
  - `GET /attachments/e64be8d7-...` 正文与 `docs/step17-stage-attachments-feasibility.md` 完全一致。
  - `contextMap` 包含该报告的 `kind: research` 条目，URI 为 `workingplane://workspace/310e6364-.../research/e64be8d7-...`。
- 旧本地 Stage（19 个文件）仍由 `stages` 查询返回，StagePanel 合并展示；上传的 stage 附件同名时优先附件。
