# Step 32 实现与评估：Local Files 页签（Web 端读取本地文件）

> 日期：2026-12-25
> 对应任务：`3bedd416-db7d-4e1e-8036-dd9d6495727c`（实现 Web 端读取本地文件能力：本地文件夹浏览与按需导入附件）
> 关联调研：[research-web-local-file-access.md](./research-web-local-file-access.md)
> 调研附件 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/research/4786ed76-703b-4d00-b566-41960440b4ef`

## 1. 结论

**Phase 1 最小实现已完成**：新增项目页签 **Local Files 本地文件**，支持在浏览器端直接选择本地文件夹 / 文件并浏览、预览其中的 Markdown 与文本文件；内容只在本机浏览器读取，不经过服务器。点击「导入」后才通过现有 `uploadAttachment(projectId, file, kind)` 保存为项目附件（`general / stage / research`）。

- **Chromium（安全上下文）**：`showDirectoryPicker({ mode: 'read' })` 递归枚举目录，直接获得 `File` 引用；
- **Firefox / Safari fallback**：`<input type="file" webkitdirectory multiple>` 只读文件夹快照，使用 `webkitRelativePath` 展示相对路径；
- 同时支持多文件选择与拖拽文件。

## 2. 实现内容

| 文件 | 说明 |
| --- | --- |
| `src/lib/localFiles.ts` | 本地读取工具：`supportsDirectoryPicker()`（安全上下文 + `showDirectoryPicker`）、`showReadDirectoryPicker()`、`collectFilesFromDirectoryHandle()`（递归、跳过 `node_modules/.git/dist` 等与隐藏项、最多 2000 个文件）、`collectFilesFromFileList()`（`webkitRelativePath` 兼容）、`isMarkdownFilename()` / `isTextFile()` / `isAbortError()` |
| `src/components/project/LocalFilesPanel.tsx` | 新页签组件：选择文件夹 / 文件、拖拽文件、搜索、按修改时间排序、全选、逐项 / 选中 / 全部导入、目标分类选择（普通附件 / Stage 文档 / Research 报告）、Markdown 用 `MarkdownView` 渲染、文本用 `<pre>` 展示、二进制提示仅支持导入；导入前校验 25MB 上限（`MAX_ATTACHMENT_SIZE`）及 Stage/Research 仅 `.md` |
| `src/domain/projectTabs.ts` | 新增页签 id `local`（`PROJECT_TAB_IDS`），并加入 `DEFAULT_PROJECT_TABS` |
| `src/components/project/projectTabMeta.ts` | 新增「Local Files 本地文件」元数据（图标 `FolderOpen`、说明） |
| `src/hooks/useProjectTabs.ts` | 对已有项目页签配置做一次性迁移 `migrateTabOnce(..., 'local')`，已有项目自动出现该页签 |
| `src/routes/ProjectPage.tsx` | `tab === 'local'` 渲染 `LocalFilesPanel` |
| `src/i18n/translations.ts` | 新增本地文件页签与交互的中英文文案 |

### 2.1 行为说明

- 进入 **Local Files** 页签 → 点击「选择文件夹」：
  - Chrome / Edge 桌面（HTTPS 或 localhost）：弹出目录选择器，递归读取目录并列出所有文件（跳过 `node_modules`、`.git`、`dist` 等与隐藏文件/目录，上限 2000 个）；
  - Firefox / Safari：触发文件夹选择器，读取只读快照（`webkitRelativePath`）；页面顶部显示降级说明。
- 点击文件行或「预览」：Markdown 走 `MarkdownView`，文本 / 代码走 `<pre>`，均在浏览器本地读取展示。
- 选择「导入分类」后点击「导入」/「导入选中 (n)」/「导入全部」：调用现有 GraphQL multipart `uploadAttachment`，成功后可在 Attachments / Stage / Research 页签看到对应附件。
- 二进制文件（图片等）不支持在线预览，但可导入为 `general` 附件后查看。

## 3. 验证记录

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build`（Web + 服务端 bundle） | 通过（前端 chunk 与 `dist-server/index.mjs` 更新） |
| 工具函数测试（`tsx` 断言） | `extensionOf` / `isMarkdownFilename` / `isTextFile` / `collectFilesFromFileList`（相对路径、跳过隐藏与 `node_modules`、2000 上限截断）全部通过 |
| 开发服务（Vite 5173） | `GET /src/components/project/LocalFilesPanel.tsx`、`/src/lib/localFiles.ts` 返回 200 |
| 生产服务（4100） | `GET /projects/project-working-plane?tab=local` 返回 200（需运行最新 `dist-server`/`dist` 后生效；本次 `pnpm build` 已更新产物） |
| 真实浏览器交互实测 | 本次环境未连接浏览器，未做点击选择目录 / 导入的截图验证；请刷新页面后在项目 **Local Files** 页签确认 |

## 4. 评估与风险

| 项 | 评估 |
| --- | --- |
| 跨浏览器 | Chromium 可获得目录句柄直接读取；Firefox / Safari 仅只读快照，刷新后需重新选择（页面有提示） |
| 数据边界 | 本地浏览与预览完全在浏览器内完成；只有显式点击导入才上传到服务器，沿用现有 `WORKSPACE_WRITE` 权限与 25MB 上限 |
| 多用户 / Agent | 本地句柄属于当前浏览器会话，其他用户与服务端 Agent 不可见；共享需导入为项目附件（Stage / Research 自动进入现有列表与稳定 URI） |
| 大目录 | 跳过重型目录、限制 2000 文件并提示截断；如需更大范围可在 Phase 2 引入 IndexedDB 句柄持久化、`FileSystemObserver` 与分片上传 |
| 重复导入 | 与现有附件上传一致，重复导入会生成新的附件记录，不做去重/覆盖 |

## 5. 下一步（Phase 2，待确认）

1. 持久化目录句柄（IndexedDB + `queryPermission/requestPermission`）与「记住此文件夹」；
2. `FileSystemObserver`（Chrome 133+）监听变更并提示同步；
3. 拖拽目录递归（`webkitGetAsEntry` / `getAsFileSystemHandle`）与导入去重策略。
