# Step 47：P0-1c SavedView UI 验收整改（列表功能与侧栏保存视图）

> 日期：2026-12-28
> 对应任务：`dfa5b7de-db5b-4145-9a57-d6d405f15e25`（[P0-1c] 项目/侧栏 SavedView UI 与 URL 深链）
> 验收反馈：`changes_requested` —“列表功能没有实现”
> 分支：`fix/p0-1c-saved-view-list`（检查通过后合并入 `main`）

## 1. 反馈定位

1. **侧栏缺少 SavedView 列表**：SavedView 仅在 ViewPage / ProjectPage 的 TaskViewBar 下拉中出现，侧栏没有“我的视图 / 共享视图”列表与深链入口（任务标题要求“项目/侧栏 SavedView UI 与 URL 深链”）。
2. **Project List 页签未真正消费 SavedView**：`ProjectListPanel` 仍然 `sortTasks(tasks)` 二次排序并忽略 `groupBy`、`viewState`；SavedView 的筛选/排序/分组在列表页签没有生效。
3. **布局切换与页签脱节**：TaskViewBar 的 `layout`（列表/看板）按钮只改变 URL 状态，不切换项目 Board / List 页签；通过 URL 深链指定 `tab=list` 但用户未添加过 List 页签时，ProjectPage 回退到第一个页签（Overview），导致保存视图“First Class”（layout: list）打开后看不到列表视图。

## 2. 修复内容

- `src/components/SavedViewsNav.tsx` + `Sidebar.tsx`：侧栏新增「保存视图」区块，按「我的视图 / 共享视图」列出当前主体可见的 SavedViews；项目视图点击打开 `/projects/<id>?tab=list|board&...viewQuery`，workspace 视图打开主视图带 URL 视图参数；监听 `working-plane:saved-views-changed` 与窗口 focus 自动刷新。
- `src/components/TaskViewBar.tsx`：保存/删除视图时派发 `working-plane:saved-views-changed` 事件；手动修改筛选/分组/排序时清空已选视图；布局切换仅在项目上下文显示；监听保存视图变化事件。
- `src/routes/ProjectPage.tsx`：
  - `effectiveViewState` 让 layout 与当前 tab 保持一致（Board → board，List → list）；
  - `TaskViewBar.onChange` 根据 layout 自动切换并必要时 `addTab('list' | 'board')`；`switchTab` 同步写入 `layout` 查询参数；
  - 新增「URL 请求页签被隐藏时自动补回」effect，确保 `?tab=list` 深链直达列表；
  - `ProjectListPanel` 传入 `viewState={hasViewParams ? effectiveViewState : undefined}`。
- `src/components/project/ProjectListPanel.tsx`：支持 `viewState`，受控时不再 `sortTasks` 二次排序，使用 `groupTasksForView` 按选定维度分组渲染分组标题、计数与卡片堆；本地状态过滤仍保留为附加过滤。
- 通过修复保存视图 `First Class`（project scope / layout=list / shared）可从侧栏“共享视图”直接打开项目列表页签并按视图配置渲染。

## 3. 验证

- `tsc -b` 0 error；`eslint .` 0 error/0 warning；`vitest run` 全部通过；`vite build` 成功。
- 代码路径复核：SavedViewsNav -> ProjectPage `?tab=list&layout=list...` -> effect 自动 addTab(list) -> ProjectListPanel viewState 分组/排序。
- 合并入 `main` 后随 Vite dev 热更新生效。
