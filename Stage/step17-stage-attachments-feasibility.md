# Step 17 调研报告：Board 中 Stage 页签改为读取附件列表的可行性

> 日期：2026-12-25
> 对应任务：`1c44fa8f-826d-45b7-a98b-b90b7461f473`（Board中Stage的问题）
> 问题：desktop 中 Stage 页签从本地文件夹读取；现在是 Web，能否利用文件上传、读取附件列表获得 Stage 阶段文件？是否可行？

## 1. 结论

**可行，推荐采用方案 A：给项目附件增加 `kind`（`general | stage`）分类，Stage 页签读取当前项目的 `stage` 附件，上传阶段 `.md` 文件后自动出现在 Stage 列表并可按附件 URL 浏览正文。** 改动量中等偏小，可复用现有附件上传 / 存储 / 鉴权 / URL / 删除能力，风险可控。

不建议长期仅按「`.md` 扩展名 / 文件名」从全部附件里筛 Stage（方案 B）：现有附件模型没有分类字段，会把所有 Markdown 附件都识别成 Stage；仅适合临时原型验证。

## 2. 现状与差距（含实测）

| 维度 | 现状 |
| --- | --- |
| Stage 数据源（后端） | `server/repo.ts` 的 `listStage / readStage` 直接读取 `<workspace root>/Stage/*.md`，只读，GraphQL `stages / stageBody` 需要 `REPO_READ` scope |
| Stage 前端 | `src/components/project/StagePanel.tsx` 无 `projectId` prop；调用 `fetchStages / fetchStageBody`；空态提示「工作区根目录下没有 `Stage/*.md`」 |
| 实测当前默认工作区 | `stages` 返回 **19** 个本地文件（如 `step16-board-style-tweaks.md`），读取正常 |
| 实测新建工作区 | `workspaces/<id>/` 下没有 `Stage/` 文件夹（`workspaces/*/Stage` 无结果）→ 新工作区 Stage 页签恒为空；Web 用户也无法写服务器本地目录 |
| 现有附件能力 | 已上线 GraphQL multipart 上传（`apollo-upload-client` + `graphql-upload`）：`uploadAttachment(projectId, file)` 写入 `<workspace dataDir>/Attachments/<id>.bin` + `attachments.json`；`attachments(projectId)` 返回 `id / projectId / filename / mimeType / size / url / downloadUrl / markdown / createdAt / uploadedBy`；正文可经带鉴权的 `GET /attachments/:id` 读取；支持删除与 ZIP 导出 |
| 实测已有 Markdown 附件 | 工作区已有 `backlog-resident-pi-agent.md`（`text/markdown`，2748 bytes，`uploadedBy: math4mad`，`projectId: project-working-plane`），说明 `.md` 经附件上传 / 列表 / URL 读取链路已可用；当前 StagePanel 未读取它 |
| 已有 Stage 文件 | 仓库根 `Stage/` 有 19 个 `.md`（step1–step16 等），属于默认工作区的本地文件夹数据 |

**需要补齐的差距：**

1. **附件无分类字段**：无法区分「Stage 阶段文档」与普通附件；按 `.md` 筛选会误伤 Memo / Research / 普通 Markdown 附件。
2. **Stage 作用域不一致**：`Stage` 是项目页签，但现有本地 Stage 按工作区根目录共享；附件按 `projectId` 归属。StagePanel 需要接收 `projectId`（推荐按当前项目隔离），或约定为工作区级附件（`projectId=null`，但上传需要项目归属）。
3. **Stage 列表元数据**：Stage 列表需要 `title / summary`（从 Markdown 提取）；当前 Attachment 只有 `filename`，没有标题 / 摘要字段（可服务端提取后返回，避免前端逐个拉正文）。
4. **正文读取方式**：Stage 正文目前走 `stageBody(name)`；改为附件后可用同源 `fetch(attachment.url)`（Cookie 鉴权）或新增 GraphQL `attachmentBody(id)` 读取 Markdown 文本。
5. **权限 scope 差异**：Stage 原走 `REPO_READ`，附件走 `WORKSPACE_READ / WORKSPACE_WRITE`；切到附件后需沿用附件 scope，并在 Skill / 文档中说明（Agent Token 若只有 `REPO_READ` 会读不到 Stage）。
6. **旧本地 Stage 兼容**：默认工作区已有 19 个本地 Stage 文件；新工作区没有。需要决定是否在默认工作区兼容合并本地文件，或提供一次性「导入 Stage 文件夹为附件」。

## 3. 推荐设计（方案 A：附件增加 kind = stage）

### 3.1 共享契约与存储

- `src/shared/attachmentApi.ts`：`export type AttachmentKind = 'general' | 'stage'`；`Attachment` 增加 `kind: AttachmentKind`。
- `server/attachments.ts`：`StoredAttachment` 增加 `kind`，旧记录读取时兼容默认为 `general`；`saveAttachment(projectId, file, uploadedBy, kind = 'general')`：当 `kind === 'stage'` 时校验扩展名 `.md` / MIME `text/markdown`（或放宽为 `text/markdown | text/plain`），拒绝其他类型；`listAttachments(projectId?, kind?)` 支持按 `kind` 过滤。
- 提取 Stage 元数据：对 `kind === 'stage'` 附件读取 Markdown 文本，复用 `server/repo.ts` 的 `titleOf`（首个 `# 标题` 或文件名）与 `summarizeMarkdown` 生成 `title / summary`；可以在 `Attachment` 上增加可选字段 `title / summary`（或新增 `stageAttachments(projectId)` 查询返回与 `StageFile` 对齐的 `{ id, name, title, summary, updatedAt, size }`，更贴合面板）。
- 存储布局不变：`Attachments/<id>.bin` + `attachments.json`，仍按工作区数据目录隔离，自动享受现有 25MB 上限、文件名清洗、安全 MIME 响应（`text/*` 以 `text/plain` 内联返回）。

### 3.2 GraphQL / MCP

- `server/graphql/schema.ts`：
  - `enum AttachmentKind { general stage }`；
  - `type Attachment { ... kind: AttachmentKind! title: String summary: String }`（或新增 `stageAttachments` 查询，二选一，推荐在 Attachment 上加字段以复用列表/删除）；
  - `uploadAttachment(projectId: ID!, file: Upload!, kind: AttachmentKind = general): Attachment!`（GraphQL 默认值兼容旧客户端）；
  - `attachments(projectId: ID, kind: AttachmentKind): [Attachment!]!`；
  - 需同步更新 `mcp/schema.graphql` 与 `mcp/operations/ListAttachments.graphql`（支持 `kind` 过滤）；上传仍走 Web / GraphQL multipart（MCP JSON 不适合二进制 Upload）。
- 鉴权保持不变：列表 `WORKSPACE_READ`，上传 / 删除 `WORKSPACE_WRITE`（人类成员自动满足；Agent 默认全 scope 可读写）。

### 3.3 Stage 页签前端

- `ProjectPage` 向 `StagePanel` 传入 `projectId`。
- `StagePanel` 改造：
  - 数据源改为 `attachments(projectId, kind: stage)`（如选 `stageAttachments(projectId)` 则直接得到 `StageFile` 形状）；
  - 顶部工具条新增「上传阶段文档」按钮（`<input type="file" accept=".md,text/markdown" multiple>`，经已有 `UploadHttpLink` 调 `uploadAttachment(projectId, file, 'stage')`）与可选拖拽上传；
  - 列表沿用现有布局与排序（按 `updatedAt / createdAt` 倒序，前 10 条展开）；空态改为「上传 Stage 阶段文档（.md）后会显示在这里」；
  - 点击文档打开 `BodyDialog`：正文通过 `fetch(attachment.url)`（同源 Cookie）或 GraphQL `attachmentBody(id)` 读取 Markdown；
  - 可选：每条 Stage 文档提供删除（复用 `deleteAttachment`，`WORKSPACE_WRITE`）与下载；同名 `.md` 上传时提示重名 / 覆盖策略；
  - 兼容旧本地 Stage（可选开关）：默认工作区可同时调用 `stages` 合并本地 `Stage/*.md`（只读，老数据不丢失）；新工作区只显示 `stage` 附件；后续可提供「导入本地 Stage 为附件」一次性按钮（仅默认工作区可见）。

### 3.4 重名 / 版本 / 删除策略（建议）

- 附件模型没有版本号；Stage 按 `filename` 展示，重名上传建议「追加新记录并按更新时间倒序」或在上传前提示同名存在；如需唯一性可在 Stage 上传时按 `projectId + filename + kind=stage` 覆盖旧附件（删除旧文件，保留新 id）或提示失败。
- 删除 Stage 文档走 `deleteAttachment` 并同步刷新列表；删除前确认弹窗。

## 4. 备选方案对比

| 方案 | 做法 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- | --- |
| **A. 附件 kind=stage（推荐）** | 附件加分类字段 + StagePanel 上传 / 读 stage 附件 | 语义清晰、复用上传/鉴权/存储/删除/URL；不改本地 Stage 读逻辑即可并存 | 需改 schema/共享类型/StagePanel，约 150–250 行 | 推荐实施 |
| B. 按 `.md` / 文件名从全部附件筛 Stage | 不改后端，前端 `attachments(projectId)` 过滤 `.md` | 改动最小，可当天验证 | 所有 Markdown 附件（Memo/Research/普通文档）都会混入 Stage；无作用域语义；不推荐长期 | 仅作临时原型 |
| C. 独立 Stage 文件模型 / 新上传接口 | 不复用附件，另建 Stage 存储与上传 | 数据完全隔离 | 重复实现上传/存储/下载/删除/鉴权；用户要在两个地方管理附件 | 不推荐 |

## 5. 工作量与风险评估

- **最小实现（方案 A，不含旧 Stage 合并 / 导入）**：后端改 3 个文件（`server/attachments.ts`、`server/graphql/schema.ts`、`server/graphql/resolvers.ts`）+ 共享类型；前端改 `StagePanel.tsx`、`ProjectPage.tsx`、附件 API/GraphQL 与 i18n；同步 `mcp/schema.graphql` 与 Skill。约 **150–250 行**，1 个迭代可完成。
- **增强实现（本地旧 Stage 合并 / 一次性导入 + 同名策略 + 正文预览优化）**：约 **300–400 行**，2 个迭代。
- 风险点：
  1. **Stage 作用域需确认**：推荐按当前项目（`projectId` 隔离）；若保持工作区共享，则列表可用 `projectId=null` 读全部 `stage` 附件，但上传仍需当前项目归属（或新增工作区级上传入口）。
  2. **Scope 变化**：Stage 阅读从 `REPO_READ` 变为 `WORKSPACE_READ`；只带 `REPO_READ` 的旧 Agent Token 将不能读取 Stage，需要文档说明或保留旧接口（旧 `stages/stageBody` 继续服务本地 Stage）。
  3. **旧本地 Stage 兼容**：默认工作区已有 19 个本地 Stage 文件；如果直接切换为附件列表会显示为空，需要合并旧数据或导入迁移，避免用户误以为数据丢失。
  4. **安全性**：复用现有 25MB 限制、文件名清洗、工作区隔离与 MIME 安全策略；Stage 上传限制 `.md` 可减少攻击面；正文仍由 `MarkdownView` 纯文本 React 渲染，无 `dangerouslySetInnerHTML`。
  5. **重复文件名 / 版本**：附件无版本概念，需确定覆盖或允许重名。

## 6. 验证依据（2026-12-25）

- 默认工作区 `stages` GraphQL 查询返回 19 条本地 Stage 文件（含标题 / 摘要 / 更新时间 / 大小），例如 `step16-board-style-tweaks.md`。
- `workspaces/*/` 下没有 `Stage/` 目录，解释新工作区 Stage 为空的根因。
- `attachments` 查询返回已有 Markdown 附件 `backlog-resident-pi-agent.md`（`text/markdown`），证明附件上传与列表能力可直接承载 `.md` Stage 文件。
- 当前 `StagePanel` 只调用 `stages / stageBody`，未接入附件；`Attachment` 类型尚无 `kind / title / summary` 字段。
- 本轮为可行性调研任务，未修改业务代码；确认方案（A/B、Stage 作用域、是否合并旧本地 Stage）后即可按上述设计实施。
