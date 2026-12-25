# Step 16：Board 样式小幅调整

> 日期：2026-12-25
> 对应任务：`edc1c927-cbda-45ba-a466-8c7bc770169a`（Board 样式小幅度修改）

## 需求与改动

| 需求 | 改动 |
| --- | --- |
| 1. Board 每列宽度稍缩小 | `src/routes/ProjectPage.tsx` 看板列宽 `w-73`（18.25rem / 292px）→ `w-[17rem]`（272px，约 -7%） |
| 2. 列间 margin 稍微缩减 | 看板列容器 `gap-4`（16px）→ `gap-3`（12px）；横向内边距保持 `px-5` |
| 3. Task card 内容换行调整 | 卡片内边距 `p-2.5` → `p-2`、元素间距 `gap-2` → `gap-1.5`；标题 `text-[13px] leading-5` → `text-[12.5px] leading-[1.4]` 并加 `break-words [overflow-wrap:anywhere]`（长英文 / URL 自动折行，仍限制 3 行）；元信息行去掉 `pl-4` 缩进并使用 `min-w-0` 与 `flex-wrap`，到期日 `shrink-0 whitespace-nowrap`，标签徽标 `max-w-full truncate` + `title={tag}`，窄列下优先折行 / 省略而不撑破卡片 |

## 影响范围

- 仅修改 [ProjectPage.tsx](../src/routes/ProjectPage.tsx) 中看板 `KanbanCard` 与四列容器样式；不影响看板拖拽、列菜单、任务详情与 List 视图。
- 无需后端 / GraphQL / MCP 变更。

## 验证

- `pnpm typecheck` 通过；`pnpm build` 通过（Web + 服务端 bundle）。
- Vite 5173 开发服务读取更新后的 `ProjectPage.tsx`，构建 CSS 中包含 `w-[17rem]`、`gap-3` 等新样式类。
- 已核对看板代码中不再有 `w-73` 列宽定义（`gap-4` 仅剩项目头部指标间距）。
