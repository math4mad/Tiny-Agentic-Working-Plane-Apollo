# Web 端读取本地文件能力调研报告

> 日期：2026-12-25
> 对应任务：`43659ff4-57d5-4d94-8ce3-ffd1d3c6ce28`（调研 web 端读取本地文件的能力）
> 目标：调研浏览器（Web 端）直接读取用户本地文件 / 文件夹的能力边界、浏览器兼容性与可行方案，并对照 Working Plane（Apollo B/S 多用户工作台）给出落地建议。
> 参考讨论：<https://chat.deepseek.com/share/fhfr6afvjuwgg0hq08>（原文已由用户在任务 Memo `9cf9ba63-c64f-4756-9130-57fa2d3e010d` 中补充，见「证据与来源」；本报告对其四种方案逐项对照）

## 1. 调研问题

1. 浏览器页面能否**直接读取用户本机文件 / 文件夹**？有哪些标准 API、各自的能力边界是什么？
2. 各方案在 Chrome / Edge / Firefox / Safari（桌面 + 移动端）的支持情况如何？是否需要 HTTPS、用户手势或额外安装？
3. 结合 Working Plane Apollo 的 B/S 多用户架构（服务端持有工作区目录，浏览器通过 GraphQL / 附件上传协作），「需要直接在 Web 端读取本地文件能力」应如何理解与落地？哪些能做到、哪些做不到？

## 2. 结论

### 2.1 总判断

1. **浏览器沙箱不允许网页按任意路径静默读取本机文件**。所有纯 Web 方案都必须由用户显式授权（选择文件 / 选择文件夹 / 拖拽 / 从系统「打开方式」进入），且浏览器不暴露绝对路径。这是安全底线，不存在绕过的纯 Web API。
2. **「读本地文件」应拆成两层能力**：
   - **通用基线（所有主流浏览器）**：`<input type="file">`、拖拽（`DataTransfer.files`）、`<input webkitdirectory>` 目录选择、File API（`File.text() / arrayBuffer() / stream()`）。拿到的是**只读快照**，每次使用需重新选择；适合作为跨浏览器的保底方案。
   - **Chromium 增强（File System Access API）**：`showOpenFilePicker()` / `showDirectoryPicker()` / `DataTransferItem.getAsFileSystemHandle()` 返回 `FileSystemHandle`，可遍历目录、写入回原文件、把 handle 存入 IndexedDB 跨会话复用；Chrome 122+ 支持可选「Allow on every visit」持久授权；Chrome 133+ 可用 `FileSystemObserver` 监听本地文件变化。**不支持 Firefox / Safari / Brave（默认关闭）**。
3. **OPFS（源私有文件系统）与「读取用户本地文件」是两件事**：OPFS 在所有现代浏览器可用，但它是浏览器私有、用户不可见的虚拟文件系统，只适合做离线缓存、把已选文件暂存后再分片上传/断点续传；不能用来打开用户的本地目录。
4. **PWA File Handling（`file_handlers` + `launchQueue`）** 可让已安装的 PWA 出现在系统「打开方式」中，双击 `.md` 等文件直接进入 Web 应用并获得文件 handle；但仅限桌面 Chromium（Chrome / Edge 102+），Safari / Firefox / Chrome Android 不支持。
5. **若要求「任意路径、无需每次授权、跨浏览器、或让服务端 Agent 直接读本机文件」**：纯 Web 做不到。只能借助**本地 HTTP 文件服务 / 本地伴生守护进程 / 浏览器扩展 Native Messaging / Electron·Tauri 桌面壳**。这已越过纯 B/S 边界，需要单独评估安装、安全与运维成本。

### 2.2 与参考讨论（DeepSeek 分享）的对照

参考回复围绕「在浏览器中访问本地文件夹内的文件」给出四种方案，与本报告能力分层一一对应：

| 参考方案 | 核心思路 | 与本报告对应 | 对 Working Plane 的适用性 |
| --- | --- | --- | --- |
| 方案一：启动本地开发服务器（`npx serve .`、`python -m http.server`、`servergo`） | 通过 `http://localhost` 把本地目录变成同源 HTTP 资源，规避 `file://` 限制 | 「本地 HTTP 文件服务」路线（非纯 Web 产品能力） | 仅适合开发/自托管调试；每个用户需自行运行进程并处理端口/CORS/鉴权，不建议作为多用户 B/S 功能 |
| 方案二：File System Access API（`showOpenFilePicker / showDirectoryPicker`） | 用户手势授权后由应用直接读写本地文件/文件夹，可存句柄到 IndexedDB 恢复 | 本报告「Chromium 增强」核心方案 | ✅ 推荐作为桌面 Chromium 的主路径；Firefox/Safari 用只读快照 fallback；注意安全上下文、手势触发、Brave 需开启标志 |
| 方案三：`file://` 直接打开 / 数据包装成 `.js` 绕过 CORS | 仅适合快速查看静态内容；`fetch`/XHR/模块脚本被不透明源拦截；`--allow-file-access-from-files` 会全局降低浏览器安全性 | 仅本地静态查看的变通，不属于 Web 应用读取本地文件能力 | ❌ 不适用于部署在服务器上的 B/S 应用（页面不是 `file://` 加载，也不应要求用户改浏览器安全参数） |
| 方案四：浏览器扩展或专用工具（如 Local Explorer 扩展、BrowserBasedFileSystem 类单文件应用） | 扩展补足「从网页打开本地链接」等能力；单文件应用基于 File System Access API 实现本地文件管理器 | 「浏览器扩展 / 本地工具」路线；本质仍依赖 FSA API 或本地进程 | ⚠️ 只作为可选外挂（如确需本地目录常驻访问），不作为核心功能；Local Explorer 仅限 Windows |

结论上参考回复与本次调研一致：**方案一解决的是「开发调试/本地服务」；方案二才是 Web 应用读取用户本机文件的原生正路；方案三、四各有明显边界**。对 Working Plane 的落地仍以方案二（Chromium）+ 通用 `<input webkitdirectory>` fallback 为主。

### 2.3 对 Working Plane Apollo 的判断

**可行，建议走「Chromium 增强 + 通用 fallback」的渐进增强方案，定位为「本机文件/文件夹快照预览 + 按需导入项目附件」，而不是替代服务端工作区或让 Agent 直接访问本机文件。**

| 场景 | 可行性 | 说明 |
| --- | --- | --- |
| 用户在本机选几个文件（`.md` / 文本 / 图片）直接预览、再上传为项目附件 | ✅ 高 | 现有 `<input type=file>` / 拖拽 + File API 即可；上传复用 `uploadAttachment(projectId, file, kind)`（GraphQL multipart，25MB 上限） |
| 用户选择一个本地文件夹，在浏览器里浏览目录树并读取其中 `.md` 文件 | ✅ Chromium 高；Firefox/Safari 仅只读快照 | Chromium 用 `showDirectoryPicker()`；Firefox/Safari 退回 `<input webkitdirectory>`（可拿到 `webkitRelativePath` 的相对路径快照，不能写回、不能持久化） |
| 刷新/下次打开后无需重新选择同一文件夹 | ⚠️ 仅 Chromium 桌面 | handle 存 IndexedDB + `queryPermission()` / `requestPermission()`；Chrome 122+ 可选「Allow on every visit」，或安装为 PWA 后默认持久授权 |
| 监听本地文件改动并自动同步到服务端 | ⚠️ 仅 Chromium 133+ 桌面 | `FileSystemObserver` 可监听已授权句柄；其他浏览器只能手动重新选择/刷新 |
| 浏览器把本地文件写回本机 | ⚠️ 仅 Chromium（Safari/Firefox 仅 OPFS 可写） | `FileSystemFileHandle.createWritable()`；对只读浏览需求不必启用 |
| 服务端 Agent / 其他用户直接读取某个成员的本机文件 | ❌ 不可行（纯 Web） | 浏览器本地文件只存在于该用户浏览器会话中；需要先把文件上传/同步为工作区附件，或另建本地伴生进程 |
| 多用户共享「同一个本地文件夹」 | ❌ 不可行 | 本地 handle 属于**同一浏览器配置文件、同一设备**；跨用户/跨设备只能通过服务端附件共享 |
| 用本地开发服务器（`http://localhost`）把本地目录暴露给页面 | ⚠️ 仅开发/自托管场景 | 就是 DeepSeek 分享首推的「方案一」；每个用户都要在本机跑进程并处理端口 / CORS / 鉴权，不适合直接作为多用户 B/S 产品能力 |

> 备注：当前远程访问地址为 Tailscale HTTPS（`https://…ts.net:8443`），本地开发为 `127.0.0.1:5173`，两者都属于**安全上下文**，Chromium 下 File System Access API 可用；若未来改为纯 HTTP 内网访问，该 API 会因非安全上下文不可用，而基线方案不受影响。

## 3. 能力对比

| 能力 / API | 读取范围 | 写入 | 浏览器 / 平台支持（截至 2026-12） | 跨会话持久性 | 适用场景 |
| --- | --- | --- | --- | --- | --- |
| `<input type="file">` / 拖拽 + File API | 用户明确选择的文件（可多选） | 否（只读） | 全部主流浏览器（桌面 + 移动端） | 每次重新选择 | 附件上传、导入、通用保底 |
| `<input webkitdirectory>`（File and Directory Entries API） | 用户选择的整个目录**快照**（`webkitRelativePath` 给相对路径） | 否 | 全部主流浏览器（Chrome 7+ / Edge 13+ / Firefox 50+ / Safari 11.1+，MDN BCD） | 每次重新选择 | 跨浏览器目录导入 fallback |
| `showOpenFilePicker()` / `showDirectoryPicker()`（File System Access API） | 用户选择的文件 / 目录，可递归枚举子目录 | 可（`readwrite` 模式 + `createWritable()`） | 桌面 Chromium：Chrome / Edge 86+、Opera 91+、Samsung Internet 29+；Chrome Android / WebView 132+（系统文档选择器）；**Firefox ❌、Safari（macOS/iOS）❌、Brave 默认关闭** | handle 可存 IndexedDB；Chrome 122+ 可选「Allow on every visit」；否则下次访问需手势 + `requestPermission()` | 本地文件夹浏览、编辑回写、轻度同步 |
| `DataTransferItem.getAsFileSystemHandle()` | 拖拽进来的文件 / 目录的 handle | 同上 | 同 File System Access pickers（Chrome 86+ / Chrome Android 132+） | 同上 | 拖拽文件夹一步到位 |
| `webkitGetAsEntry()` + `FileSystemDirectoryEntry`（拖拽目录经典方式） | 拖拽目录快照，可递归读 | 否 | 全部主流浏览器（非标准但长期广泛实现） | 每次重新拖拽 | 拖拽目录的跨浏览器 fallback |
| OPFS：`navigator.storage.getDirectory()` | **源私有**文件系统，不是用户可见目录 | 是（Worker 内 `createSyncAccessHandle` 同步读写） | Chrome 86+ / Firefox 111+ / Safari 15.2+（Safari 26 / Firefox 111+ 支持 `createWritable`，仅 OPFS） | 持久（受存储配额 / 清除站点数据影响） | 离线缓存、上传暂存/断点续传、大数据暂存 |
| PWA File Handling：manifest `file_handlers` + `launchQueue` | 从系统文件管理器「打开方式」传入的文件 handle | 是 | 仅桌面 Chromium（Chrome / Edge 102+，需安装 PWA）；Chrome Android / Safari / Firefox ❌ | 已授权可复用；首次需确认 | 让 PWA 成为 `.md` 等文件的系统打开目标 |
| `FileSystemObserver`（Chrome 133+） | 已授权的本地句柄或 OPFS | —（监听） | 仅桌面 Chrome / Edge 133+；移动端与其他浏览器 ❌ | 随句柄权限 | 监听本地文件变化并提示/同步 |
| 本地 HTTP 服务 / 本地伴生进程 / 扩展 Native Messaging / Electron·Tauri | 取决于本地进程权限（可任意路径） | 是 | 需安装 / 运行本地程序；非纯 Web | 由本地程序决定 | 真正需要任意路径、本地 CLI、大目录自动同步时 |

补充说明：

- **File System Access API 需要安全上下文（HTTPS，localhost 例外）与瞬时用户激活（transient user activation）**，必须在点击等手势里调用；跨源 iframe 中被阻止（`SecurityError`）；用户取消会抛 `AbortError`。
- 该 API 的**持久权限**并非自动获得：Chrome 122 起在 `requestPermission()` 时提供「Allow this time / Allow on every visit / Don't allow」三选一；若安装为桌面 PWA，浏览器默认给予持久授权。站点设置里可查看/撤销「File editing」权限。
- **Chrome Android / WebView 132+ 的 pickers** 打开的是 Android 系统文档选择器，handle 指向 `content://` 文档（可能来自本地存储或云盘），`startIn` / `id` 只是提示；持久权限表现与桌面不同。
- **Safari / Firefox 的态度**：已实现 File System API 的 OPFS 部分与 handle 接口，但截至 2026-12 均未暴露 `showOpenFilePicker` / `showDirectoryPicker`；无公开的近期发布计划，需靠 BCD 持续跟踪（见待验证事项）。
- **Firefox / Safari 的目录读取** 仍可依赖 `<input webkitdirectory>` 与拖拽目录（`webkitGetAsEntry`），但都是只读快照、无持久句柄。

## 4. 关键实现要点（供最小实现参考）

### 4.1 特性检测与统一入口

```ts
const canUseFsa =
  window.isSecureContext &&
  typeof window.showDirectoryPicker === 'function' && // Chromium 桌面 / Android 132+
  typeof window.showOpenFilePicker === 'function'

// 必须在 click / keydown 等用户手势回调里调用
const dir = await window.showDirectoryPicker({ mode: 'read', id: 'working-plane-local' })
for await (const [name, handle] of dir.entries()) {
  if (handle.kind === 'file' && name.endsWith('.md')) {
    const file = await handle.getFile() // File (Blob)
    const text = await file.text()       // 大文件可用 file.stream() 逐块读
  } else if (handle.kind === 'directory') {
    // 递归：handle.values() / entries()
  }
}
```

- `showOpenFilePicker({ multiple: true, types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }] })` 可按类型过滤；
- 兼容兜底：`<input type="file" multiple accept=".md,.markdown,text/markdown">` 与 `<input type="file" webkitdirectory multiple>`；拖拽用 `DataTransferItem.webkitGetAsEntry()`；
- 读取：`File.text()` / `arrayBuffer()` 适合小文件；大文件或批量用 `file.stream().getReader()`，避免一次占满内存。

### 4.2 handle 持久化与权限恢复（仅 Chromium）

```ts
// FileSystemHandle 可结构化克隆存入 IndexedDB
await idbPut('localRootHandle', dir)

// 下次打开页面：读回 handle，先查权限
const saved = await idbGet('localRootHandle')
if (saved) {
  let perm = await saved.queryPermission({ mode: 'read' })
  if (perm !== 'granted') {
    // 必须在用户点击回调中调用；Chrome 122+ 可在此选择 "Allow on every visit"
    perm = await saved.requestPermission({ mode: 'read' })
  }
  if (perm === 'granted') {
    // 继续枚举 / 读取
  } else {
    // 展示"重新连接本地文件夹"按钮，由用户点击触发 requestPermission
  }
}
```

### 4.3 监听变化（可选，Chrome 133+）

```ts
if ('FileSystemObserver' in window) {
  const observer = new FileSystemObserver(async (records) => {
    // records: modified / appeared / disappeared / moved / unknown 等
    for (const record of records) {
      // 根据 changedHandle 重新读取或标记待同步
    }
  })
  await observer.observe(dir, { recursive: true })
}
```

### 4.4 写入（可选，仅 Chromium 用户可见文件 / 全平台 OPFS）

```ts
const writable = await fileHandle.createWritable()
await writable.write(newText)
await writable.close() // 原子提交到磁盘
```

## 5. 对 Working Plane Apollo 的落地建议

### 5.1 最小实现（Phase 1，低风险）

在项目内新增「本地文件夹 / 本地文件」轻量入口（可放在 Stage / Research / Attachments 页签的工具条，或独立「本地来源」弹层）：

1. **选择**：点击按钮时优先 `showDirectoryPicker()`（特性检测通过时）；否则触发 `<input type="file" webkitdirectory multiple>`；单文件入口仍走 `<input type="file" multiple>`，并支持拖拽。
2. **浏览**：浏览器端递归列出选中的 `.md` / 文本文件（名称、相对路径、大小、修改时间），点击即可在前端直接渲染正文（复用现有 Markdown 预览组件）；此过程**不经过服务器**，不占用上传配额。
3. **导入**：提供「导入为项目附件」按钮，将选中文件逐个/批量调用现有 `uploadAttachment(projectId, file, kind)`（`kind` 可选 `general / stage / research`；Stage / Research 仅接受 `.md`，服务端自动提取标题与摘要）。导入后进入现有附件列表、Research 稳定 URI、contextMap 与 MCP 可见范围。
4. **提示与降级**：Firefox / Safari 提示「当前浏览器仅支持选择文件夹快照，刷新后需重新选择」；Chromium 额外提供「记住此文件夹」（handle 存 IndexedDB）。

复用现有能力即可，无需新增服务端接口：`src/shared/attachmentApi.ts`（`MAX_ATTACHMENT_SIZE = 25MB`、`AttachmentKind`）、`src/api/attachments.ts`（`fetchAttachments / uploadAttachment / fetchAttachmentText`）、`src/apollo/client.ts` 的 `UploadHttpLink`、`src/components/project/AttachmentsPanel.tsx` 的上传与拖拽交互。

### 5.2 进阶（Phase 2，可选）

- **持久句柄与权限恢复**：IndexedDB 保存目录 handle；页面启动时 `queryPermission()`，未授权则显示「重新连接」按钮，点击触发 `requestPermission()` 并引导用户选「Allow on every visit」。
- **变更监听与同步**：Chromium 133+ 使用 `FileSystemObserver`；其他浏览器保留手动刷新。变更仅做提示，**上传仍由用户确认**，避免本机误改自动污染多人工作区。
- **大文件 / 批量**：用 `file.stream()` 读取；上传仍受 25MB/文件限制；如需断点续传，可先把 `File` 复制进 OPFS 暂存再分片上传（不涉及用户可见目录）。

### 5.3 不建议的方向

- 不在浏览器里追求「任意路径 / 后台静默读取 / 多用户共享本机目录」——纯 Web 做不到。
- 不为了读本地文件就把 B/S 前端改成 Electron / Tauri 或恢复桌面桥（仓库已在 `docs/step11-tinyjs-retirement.md` 完成桌面端退场）。
- 不把「本地开发服务器」当作多用户产品方案；它只适合开发者本机或自托管单用户场景，且需要用户自行运行服务、处理端口与鉴权。
- 若未来确需「服务端 Agent 直接读某台机器上的本地目录」，应单独设计**本地伴生进程（loopback HTTP / WebSocket，显式授权目录）**，而不是放宽浏览器安全策略。

## 6. 证据与来源

### 6.1 任务与参考

- 任务卡 `43659ff4-57d5-4d94-8ce3-ffd1d3c6ce28`（`.agentworkingplane/tasks.json`）：背景「web 端读取本地文件的能力」，功能描述「需要直接在 web 端读取本地文件能力」，验收标准「写一份调研报告」；参照 <https://chat.deepseek.com/share/fhfr6afvjuwgg0hq08>。
- DeepSeek 分享链接（2026-12-25 抓取 + 用户补充原文）：抓取时页面为前端渲染，仅从 `og:description` 预览确认讨论主题为「在浏览器中访问本地文件夹内的文件」；随后用户在任务 Memo `9cf9ba63-c64f-4756-9130-57fa2d3e010d`（`title: web dsh4.1 flash 对 web端读取本地文件的回复`，actor `human/math4mad`，2026-12-25T14:42:29.360Z，文件 `.agentworkingplane/Memo/9cf9ba63-c64f-4756-9130-57fa2d3e010d.md`）补充了完整回复。原文四方案：① 启动本地开发服务器（`npx serve .` / `npx http-server` / `python -m http.server 8000` / `servergo`，`http://localhost` 同源访问）；② File System Access API（`showOpenFilePicker / showDirectoryPicker`，Chromium、HTTPS/localhost、用户手势、IndexedDB 存句柄，Brave 需标志）；③ `file://` 直接打开（不透明源拦截 `fetch`/XHR/module，`--allow-file-access-from-files` 降低安全性，JSON 包成 `.js` 仅能读数据）；④ 浏览器扩展/专用工具（Local Explorer 仅 Windows、BrowserBasedFileSystem 类单文件应用）。其中「方案一」与我们的「本地 HTTP 文件服务」路线一致，「方案二」即本报告主推的 Chromium 增强方案。

### 6.2 外部规范与浏览器文档

- MDN File API：<https://developer.mozilla.org/en-US/docs/Web/API/File_API>（File API 与 File and Directory Entries API、File System API 的关系）
- MDN File System API：<https://developer.mozilla.org/en-US/docs/Web/API/File_System_API>（handle、pick、OPFS、IndexedDB 序列化）
- MDN `showOpenFilePicker()`：<https://developer.mozilla.org/en-US/docs/Web/API/Window/showOpenFilePicker>（安全上下文、瞬时用户激活、`AbortError` / `SecurityError`）
- MDN `showDirectoryPicker()`（BCD 数据）：Chrome 86 / Chrome Android 132 / Edge 86，Firefox、Safari 不支持；MDN 标记 Limited availability / Experimental
- MDN Origin private file system：<https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system>（OPFS 非用户可见、配额与清除站点数据影响、Worker 同步句柄）
- MDN `HTMLInputElement.webkitdirectory`：<https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/webkitdirectory>（选择目录及其层级，读取相对路径）
- MDN File and Directory Entries API：<https://developer.mozilla.org/en-US/docs/Web/API/File_and_Directory_Entries_API>（`webkitGetAsEntry()`、`webkitEntries`）
- MDN `FileSystemObserver`：<https://developer.mozilla.org/en-US/docs/Web/API/FileSystemObserver>；Chrome 133 发布说明：<https://developer.chrome.com/release-notes/133>
- Chrome for Developers — The File System Access API：<https://developer.chrome.com/docs/capabilities/web-apis/file-system-access>（目录枚举、读写、handle 存储与权限）
- Chrome for Developers — Persistent permissions for the File System Access API：<https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api>（Chrome 122+ 三选一提示与「Allow on every visit」）
- Chrome 132 release notes / New in Chrome 132：<https://developer.chrome.com/release-notes/132>（File System Access 登陆 Android 与 WebView）
- Chrome for Developers — File Handling：<https://developer.chrome.com/docs/capabilities/web-apis/file-handling>；MDN Associate files with your PWA：<https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/How_to/Associate_files_with_your_PWA>（仅桌面 Chromium）
- MDN `file_handlers` / BCD：Chrome / Edge 102+ 桌面，Chrome Android / Safari / Firefox / Samsung Internet 不支持
- Can I use — File System Access API：<https://caniuse.com/native-filesystem-api>；`showDirectoryPicker`：<https://caniuse.com/mdn-api_window_showdirectorypicker>（Chrome 86–162 支持、Safari 27.x 不支持、Firefox 162–165 不支持）
- LogRocket（2026-12-22）引用 Can I Use：File System Access API 全球覆盖率约 **31%**（2026-11，含移动端，桌面端更高）；Brave 默认不启用
- web-platform-dx web-features：`file-system-access` Baseline 状态为 **false**（pick 方法仅 Chrome/Edge/Chrome Android）；OPFS 相关写入基线 2025-09-15（Chrome 86 / Firefox 111 / Safari 26）

### 6.3 仓库现状（Working Plane Apollo）

- `server/repo.ts`：`listStage()` / `readStage()` 读取服务器工作区 `Stage/*.md`；`readReadme()` 读取工作区根目录 README；`gitTree()` 读取工作区 git 信息——这些是**服务器本机文件**，不是浏览器所在机器。
- `server/attachments.ts`：`saveAttachment()` 写入 `Attachments/<id>.bin` + `attachments.json`，25MB 上限，`kind=stage/research` 仅接受 `.md` 并提取标题 / 摘要；`getAttachmentFile()` 供 `/attachments/:id` 鉴权读取。
- `src/shared/attachmentApi.ts`：`AttachmentKind = 'general' | 'stage' | 'research'`、`MAX_ATTACHMENT_SIZE = 25 * 1024 * 1024`。
- `src/api/attachments.ts`：`fetchAttachments` / `uploadAttachment(projectId, file, kind)` / `fetchAttachmentText(url)`。
- `src/apollo/client.ts`：`UploadHttpLink`（GraphQL multipart）；`src/components/project/AttachmentsPanel.tsx`：现有 `<input type="file" multiple>` + 拖拽上传。
- `docs/step17-stage-attachments-feasibility.md`、`docs/step18-stage-research-attachments.md`：附件分类改造记录；`docs/step11-tinyjs-retirement.md`：桌面端桥退场；`docs/step29-tailscale-remote.md`、`docs/step31-research-url.md`：远程 HTTPS 部署与 Research 稳定链接。

## 7. 待验证事项

1. **目标浏览器矩阵**：Working Plane 用户实际使用的浏览器与设备（Chrome / Edge / Safari / Firefox / iOS Safari / Android Chrome）未知；若 Safari / Firefox 占比高，则只能保证只读快照 fallback，体验会降级。
2. **Chromium 持久权限与 Android 行为**：Chrome 122+「Allow on every visit」、PWA 安装后默认持久授权、Chrome Android 132+ `content://` 句柄的权限表现，需用真实 Chrome 版本实测（尤其页面刷新、关闭标签、重启浏览器、安装 PWA 四种路径）。
3. **大目录性能**：选中包含数千文件 / 大文件的目录时，`entries()` 递归遍历、渲染与内存占用需实测；必要时限制文件类型、按需懒加载、用 `file.stream()`。
4. **上传交互与会话边界**：导入后是多用户共享的项目附件（数据离开本机），需明确项目可见性与权限提示；是否只允许导入 `.md`/文本、是否复用 Stage/Research 分类需产品确认。
5. **浏览器后续变化**：Safari / Firefox 是否发布 picker 支持、`FileSystemObserver` 是否进入 Baseline，需周期性复查 MDN BCD / caniuse。
6. **本报告未做真实浏览器交互验证**：代码骨架引用自 MDN / Chrome 文档，落地前需做最小 PoC（Chrome 桌面 + Safari/Firefox fallback + HTTPS 远程地址）验证。
7. **参考方案中的第三方工具细节**：Local Explorer 扩展、BrowserBasedFileSystem 等第三方工具的维护状态与安全性未逐一验证，仅作为参考列表。

## 8. 建议下一步

若确认方向，按仓库约定逐阶段推进（每步完成并经确认后再进入下一步）：

1. **最小 PoC**：在项目中加入「读取本地文件夹」按钮（`showDirectoryPicker` + `webkitdirectory` fallback），只做本地浏览 `.md` 预览；
2. **接入导入**：通过现有 `uploadAttachment(projectId, file, kind)` 导入为项目附件，补 i18n 与降级提示；
3. **可选增强**：IndexedDB 持久句柄 + 权限恢复 + `FileSystemObserver` 变更提示。

按验收标准，本报告已完成；参考原文已补充并纳入对照，建议在确认目标浏览器后再进入最小实现。
