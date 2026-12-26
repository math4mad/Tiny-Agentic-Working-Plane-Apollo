# Step 33 实现与评估：Local Files Phase 2（目录句柄持久化 / 变更监听 / 目录拖拽 / 导入去重）

> 日期：2026-12-25
> 对应任务：`3bedd416-db7d-4e1e-8036-dd9d6495727c`（实现 Web 端读取本地文件能力：本地文件夹浏览与按需导入附件）
> 前置文档：[step32-local-files-panel.md](./step32-local-files-panel.md) / [research-web-local-file-access.md](./research-web-local-file-access.md)

## 1. 结论

Phase 2 四项增强已完成：

1. **目录句柄持久化**：Chromium 选择的目录句柄经结构化克隆存入 IndexedDB（按项目保存最近一个）；刷新 / 下次打开时用 `queryPermission()` 检查权限，仍为 `granted` 则自动恢复列表，否则显示「上次使用的本地文件夹」条，点击「重新连接文件夹」在用户手势里调用 `requestPermission()`（Chrome 122+ 可选择「Allow on every visit」）；支持「忘记文件夹 / 忘记已记住的文件夹」清除记录。
2. **变更监听**：Chrome 133+ 桌面使用 `FileSystemObserver` 递归监听当前目录句柄；检测到变更只显示提示条（不自动上传），可点击「重新扫描」（保留仍存在的勾选项）或「忽略」。
3. **拖拽目录递归**：Chromium 拖入目录时优先 `DataTransferItem.getAsFileSystemHandle()` 获得目录句柄（可持久化 + 可监听）；Firefox / Safari 等使用 `webkitGetAsEntry()` 递归读取只读快照（正确处理 `readEntries` 分批返回）。
4. **导入去重**：导入前读取项目现有同分类附件，先按「文件名小写 + 大小」筛出候选，再对本地 `File` 与候选附件内容分别计算 SHA-256（Web Crypto）比对；完全一致则跳过并提示数量。同批选择中同名同大小的重复项同样跳过；无法校验内容时按重复保守跳过。

## 2. 改动文件

| 文件 | 改动 |
| --- | --- |
| `src/lib/localFiles.ts` | 新增 `queryDirectoryPermission()` / `requestDirectoryPermission()`、`supportsFileSystemObserver()` / `createFileSystemObserver()`、`getDropLegacyEntry()` / `getDropFileSystemHandle()`、`collectFilesFromDropEntries()`（webkitGetAsEntry 递归 + 分页 readEntries + 跳过隐藏/重型目录 + 2000 上限） |
| `src/lib/localHandleStore.ts` | 新增 IndexedDB 持久化模块：`loadSavedDirectoryHandle(projectId)` / `saveDirectoryHandle(projectId, handle)` / `clearSavedDirectoryHandle(projectId)`，不可用或失败时静默降级 |
| `src/components/project/LocalFilesPanel.tsx` | 挂载恢复句柄与重新连接条、忘记按钮、`FileSystemObserver` 监听提示与重新扫描、拖拽目录（句柄 / 经典 Entry 双路径）、导入 SHA-256 去重与重复跳过提示 |
| `src/i18n/translations.ts` | 新增 Phase 2 中英文文案（重新连接、忘记、变更提示、重新扫描、重复跳过、记住提示等） |

## 3. 验证记录

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build`（Web + 服务端 bundle） | 通过（`dist/` 与 `dist-server/index.mjs` 已更新） |
| 工具函数断言（`tsx`） | `collectFilesFromDropEntries`（分页 `readEntries`、递归、跳过 `node_modules`/`.git`/隐藏文件）通过；权限包装函数 granted/denied/缺方法分支通过；`supportsFileSystemObserver()` 在 Node 返回 false 通过 |
| i18n key 覆盖检查 | `LocalFilesPanel` / `projectTabMeta` 使用的静态文案在 `en` 词典中缺失数为 0 |
| 开发 / 生产路由 | Vite 模块与生产页面 `?tab=local` 返回 200（前端静态产物已更新） |
| 真实浏览器交互实测 | 本环境未连接浏览器：IndexedDB 句柄恢复 / 重新授权三选一提示、`FileSystemObserver` 变更提示、拖拽目录与去重上传需在 Chrome/Edge 中实际点击确认 |

## 4. 评估与风险

| 项 | 评估 |
| --- | --- |
| 权限恢复体验 | 自动恢复仅在 `queryPermission() === 'granted'` 时进行；其它情况一律由用户点击触发 `requestPermission()`，符合浏览器用户手势要求；Chrome 122+ 可选持久授权，安装 PWA 后桌面默认持久 |
| 兼容性 | 句柄持久化、`FileSystemObserver`、`getAsFileSystemHandle` 均为 Chromium 限定；Firefox / Safari 继续走只读快照与 `webkitGetAsEntry()` fallback，无句柄恢复与监听 |
| 去重正确性 | 同分类内按内容 SHA-256 精确比对；同名同大小但内容不同会正常导入；候选内容读取失败时保守按重复跳过（提示中包含跳过数量） |
| 去重范围 | 只与当前项目、同 `kind` 的附件比较（`general` 与 `stage` / `research` 互不影响）；不修改服务端 schema，也不改变现有附件上传接口 |
| 隐私 / 安全 | 本地读取与变更监听仅在已授权句柄范围内进行；监听只提示不自动上传；导入仍需显式点击并沿用 `WORKSPACE_WRITE` 与 25MB 上限 |
| 句柄生命周期 | 浏览器设置中撤销「File editing」或用户点「忘记文件夹」后，保存的句柄将被清除 / 失效，界面回到重新选择状态 |

## 5. 后续可选（待确认）

- 多目录 / 多来源本地工作区管理；
- 服务端附件记录 `sha256` 字段（避免去重时回读已有附件内容）；
- 大目录增量遍历与 Worker 化读取。
