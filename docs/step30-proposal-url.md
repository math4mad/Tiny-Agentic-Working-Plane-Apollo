# Step 30 实现与评估：Proposals 稳定、可拷贝的 URL

> 日期：2026-12-25
> 对应任务：`15430362-e752-46ea-bc23-2866668e4a0a`（Proposals 需要稳定，可拷贝的URL）
> 关联文档：[step27-chat-view.md](./step27-chat-view.md) / [step29-tailscale-remote.md](./step29-tailscale-remote.md)

## 1. 结论

**已完成。** 为聚合提案（Proposal）提供三层可互相定位的稳定引用，并在 UI / GraphQL / MCP / Agent Skill 中统一：

| 形态 | 格式 | 用途 |
| --- | --- | --- |
| Proposal 稳定 URI | `workingplane://workspace/<workspaceId>/proposal/<proposalId>` | Human ↔ Agent / Agent ↔ Agent 引用；与 Task URI 同协议、同工作区段 |
| 浏览器页面 URL | `/projects/<projectId>?tab=proposals&proposal=<proposalId>`（完整 URL 按当前 origin 生成） | 浏览器打开、拷贝分享、地址栏稳定展示 |
| Markdown 链接 | `[提案标题](workingplane://workspace/<workspaceId>/proposal/<proposalId>)` | 写入任务备注 / 对话 / 文档，直接引用提案 |

URI 与页面 URL 均由工作区 id / 项目 id / 提案 id 推导，不依赖标题或状态，修改提案标题 / 目标 / 状态后仍保持稳定。

## 2. 实现内容

### 2.1 领域与链接工具

| 文件 | 说明 |
| --- | --- |
| `src/domain/proposal.ts` | 新增 `proposalUri(workspaceId, proposalId)`、`parseProposalUri(uri)` 与 `PROPOSAL_URI_PATTERN`（与 Task URI 同风格） |
| `src/lib/proposalLink.ts` | 新增 `proposalMarkdownLink`、`proposalWebPath`、`proposalWebUrl`（按当前 `window.location.origin` 生成完整页面 URL） |

### 2.2 服务端 GraphQL / MCP / Skill

| 文件 | 说明 |
| --- | --- |
| `server/graphql/schema.ts` | `Proposal` 新增 `uri: String!` 字段；`Query` 新增 `proposal(id: ID!): Proposal`（按 id 读取单个提案，不存在返回 null） |
| `server/graphql/resolvers.ts` | `Proposal.uri` 由 `context.workspaceId + proposal.id` 推导；`proposal(id)` 使用 `WORKSPACE_READ` 权限并复用 `getProposal`（工作区隔离不变） |
| `mcp/schema.graphql` | 按最新 schema 重新生成（新增 `Proposal.uri`、`Query.proposal`） |
| `mcp/operations/GetProposal.graphql` | 新增 MCP 操作（可直接按 URI 解析出的 id 读取提案）；`ListProposals` / `CreateProposal` / `UpdateProposal` 返回字段补充 `uri` |
| `mcp/README.md` | 工具表新增 `GetProposal`，注明 `ListProposals` 返回稳定 `uri` |
| `skills/working-plane/SKILL.md` | 补充 Proposal 概念、稳定 URI / Web 链接格式与 Proposal 相关 MCP 工具说明 |
| `src/components/settings/AgentPromptSection.tsx` | 复制的 Agent 提示词增加第 8 条：Proposal 稳定 URI 与 `ListProposals / GetProposal / CreateProposal / UpdateProposal` 用法 |

### 2.3 前端 UI 与路由

| 文件 | 说明 |
| --- | --- |
| `src/router.tsx` | 项目路由 `search` 新增 `proposal?: string`（`/projects/<projectId>?tab=proposals&proposal=<id>`） |
| `src/components/project/ProposalLinkMenu.tsx` | 新增提案卡片复制菜单：**复制页面链接**（当前 origin 的完整 URL）、**复制 Markdown 链接**、**复制 Proposal URI**；复制成功短暂显示勾选 |
| `src/components/project/ProposalsPanel.tsx` | 提案卡片新增复制菜单按钮；点击卡片 / 键盘 Enter / 空格选中提案并写入 URL；选中卡片高亮并自动滚动到视野；URL 中提案不存在时显示提示并可清除参数；卡片内编辑 / 删除 / 任务行点击不触发选中 |
| `src/routes/ProjectPage.tsx` | 支持 `search.proposal` 深链：强制进入 Proposals 页签（若 Proposals 页签被用户隐藏则自动补回）；`onSelectProposal / onClearProposal` 同步 URL；提案列表加载状态传给面板避免未命中提示闪烁 |
| `src/i18n/translations.ts` | 新增复制菜单与未找到提案提示的英文文案 |

## 3. 验证记录

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build`（web + server） | 通过；前端 + `dist-server/index.mjs` 已更新 |
| MCP 操作校验 | 用 `graphql.validate` 校验 `mcp/operations` 全部 33 个操作（含新增 `GetProposal.graphql` 与带 `uri` 的 List/Create/UpdateProposal）→ 全部通过 |
| GraphQL（dev 4000 / 生产 4100 / Tailscale HTTPS 8443） | `proposal(id: "0c43da2c-...")` 三条链路均返回 `uri = workingplane://workspace/310e6364-.../proposal/0c43da2c-...`；`proposals` 列表也带同一 `uri`；不存在的 id 返回 `null` |
| 浏览器深链 | `GET https://m1pro-32-512.tailb66df7.ts.net:8443/projects/project-working-plane?tab=proposals&proposal=0c43da2c-...` → `200`，返回 Working Plane 页面 |
| 服务重启 | dev server（4000）与生产远程服务（4100）均已重启并加载新代码；Tailscale Serve（8443 → 4100）保持正常 |
| 浏览器交互实测 | 本次环境未连接浏览器，未做真实点击复制 / 卡片高亮截图验证；已通过 typecheck + build + GraphQL 三链路 + 深链 HTML 验证 |

## 4. 评估与风险

| 项 | 评估 |
| --- | --- |
| 稳定性 | URI / Web URL 只包含 workspaceId / projectId / proposalId，不随标题 / 目标 / 状态变化；删除提案后旧链接会在页面显示「链接中的提案不存在或已被删除」，不会报错 |
| Human-Agent / Agent-Agent | Agent 可通过 `Proposal.uri` 或 MCP `GetProposal` 解析 URI 中的 proposalId 并读取提案；提示词与 Skill 已说明引用方式；Markdown 链接可直接粘贴到对话 / 备注中 |
| 浏览器 URL | 点击提案卡片会把 `?tab=proposals&proposal=<id>` 写入地址栏；若用户隐藏 Proposals 页签，深链自动补回该页签保证链接可打开 |
| 复制菜单 | 页面链接按当前访问 origin 生成（本地 `127.0.0.1:5173` / 远程 Tailscale HTTPS 各自正确）；跨机器引用建议使用与 `workingplane://` URI 或当前远程站点 origin 一致的链接 |
| 权限 | `proposal(id)` 沿用 `WORKSPACE_READ` + 工作区上下文；跨工作区不可见；`uri` 由 resolver 计算，不写入 `proposals.json` 存储结构 |
| 兼容性 | 旧 `proposals.json` 无需迁移；未修改 `mcp/apollo-mcp.yaml` 配置；仅新增操作文件与 schema 字段 |

## 5. 下一步

请在浏览器（本地 `http://127.0.0.1:5173/` 或远程 `https://m1pro-32-512.tailb66df7.ts.net:8443/`）打开 Proposals 页签，点击提案卡片上的复制菜单确认：页面链接可直接打开并定位高亮该提案，Markdown / URI 可粘贴给 Agent 使用。确认后再提交 / 推送代码。
