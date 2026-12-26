# 超级管理员管理面板必要性调研报告：人员管理与 Agent Fleet 配置

> 日期：2026-12-26
> 对应任务：`5c7d9580-d86b-4ccc-998c-d381d4e03b42`（调研一下，本 app 是否有必要引入超级管理员的管理面板）
> 目的：厘清「Agent 配置」与「人员管理」两个模糊点，对照主流项目管理 / AI 平台对这类问题的做法，结合 Working Plane Apollo 的代码现状，判断是否有必要引入超级管理员管理面板，并给出可落地的分层建议。
> 范围：只调研与给出建议，不修改代码；结论建立在当前仓库 `main` 工作区（2026-12-26）与联网资料之上。

## 1. 调研问题

任务原始备注把疑问拆成了两块，但都还没厘清：

1. **人员管理**：本 app 已经有注册 / 登录、工作区 `ownerId` 和 `members`，为什么还需要「超级管理员」？超级管理员具体管什么、不该管什么？
2. **Agent 配置**：本 app 的 Agent 既有「内置角色 Agent（plan / coding / test / reviewer / research）」，又有「Agent API Token」，还有任务卡上的 `Task.team` 覆盖和全局模型 / 密钥 / 工具审批配置。这些配置现在散落在代码、环境变量、JSON 文件里。谁应该有权限改？要不要一个统一的管理面板来改？

同时要回答：

- 其他项目管理软件（Linear、Jira/Atlassian、Asana、GitHub、n8n、Dify、Cursor、OpenAI、Anthropic、Microsoft Agent 365 等）是如何区分「实例管理员」与「工作区 / 团队管理员」的？人员生命周期怎么处理？
- 它们如何治理「AI Agent 舰队」（Agent Fleet）：身份、注册表 / 清单、能力边界、模型与工具策略、成本、审计？
- **本 app 独有的部分**：一个工作区里同时存在「人类成员 + 内置角色 Agent + 外部 Token Agent + 任务级临时 Agent 配置 + 全局模型路由 + 服务端工具审批」，这套 Agent Fleet 配置问题，别的产品没有完全对应的解法，需要单独设计。
- 以当前极小的实例规模（3 个账号、2 个工作区、2 个 Agent Token、7 个会话），现在做是不是过度设计？应该做到什么粒度、什么顺序？

## 2. 结论

### 2.1 总判断

**有必要引入管理能力，但不建议做「万能超级管理员 / God-mode 后台」。**

推荐把问题拆成三个独立层次，分别决定是否需要、以什么形态存在：

| 层次 | 回答的核心问题 | 必要性 | 建议形态 |
| --- | --- | --- | --- |
| **A. 实例级管理（Instance Admin）** | 这台部署上有哪些账号 / 工作区 / Agent Token？谁能进来、谁被禁用、出事后能否吊销、能否追责？ | **必要**，其中安全兜底（P0）应立刻做 | 最小管理台：用户表、工作区元数据、Agent Token 全量盘点与吊销、注册策略、审计日志。**默认不能读工作区私有内容** |
| **B. 工作区级管理（Workspace Owner 中心）** | 这个工作区里谁能进、谁是什么角色、谁还能用 Agent？ | **必要**，现有能力只做了一半 | 补齐成员移除、角色、所有权转让、工作区 Agent 策略与运行看板；优先落在现有「设置 → 工作区」里，而不是另起后台 |
| **C. Agent Fleet 控制面** | 有哪些 Agent？用什么角色模板、模型、工具、审批和预算？谁在建、谁在吊销、花了多少？ | **本产品最必要、也最独有** | 先补安全边界与盘点（P0/P1），再做工作区策略（P2），最后才考虑交互式审批、预算与配额（P3） |

一句话：**需要的不是「超级管理员」这个头衔或一个「大后台」页面，而是「最小实例治理 + 工作区自治 + Agent Fleet 策略」三件事；其中最高优先级是修复现有的权限缺口，而不是新增页面。**

### 2.2 为什么现在就需要（而不是等规模变大）

按当前代码，有几个风险与实例规模无关，只要有人能注册或登录就存在：

1. **任意登录成员都可以创建 / 吊销 Agent Token**：`createAgentToken` 和 `revokeAgentToken` 只调用 `requireUser(context)`（`server/graphql/resolvers.ts:354,369`），没有校验工作区 `ownerId`。新成员或被盗账号可以签发一个带 `WORKSPACE_WRITE`、`REPO_READ` 等 7 个全量 scope 的 Token，也可以吊销别人正在用的 Token。
2. **注册即自动加入默认工作区**：`register` 成功后自动 `joinDefaultWorkspace`，默认工作区对所有注册用户开放（`server/auth.ts:182`、`server/workspaces.ts:171`，`.agentworkingplane/Stage/step8-workspace-isolation.md` §4.1 已记录为已知边界）。目前没有注册开关、邀请制或关闭注册的能力。
3. **没有禁用账号 / 强制下线 / 角色字段**：`PublicUser` 只有 `id / username / name / createdAt`（`server/auth.ts:25`）；账号一旦泄露、离职或滥用，除了删 `accounts.json` 没有正规手段，且已有会话默认 7 天有效（`server/auth.ts:21`）。
4. **工具审批是进程级环境变量**：`WORKING_PLANE_AGENT_APPROVED_TOOLS` 支持 `*`（`server/agent/approval.ts:11-35`）。一旦为某个工作区放开写文件 / 执行命令 / 转发 CLI，所有工作区全部继承，且没有任何界面能看出当前放开了什么。
5. **任务级模型覆盖没有校验**：`Task.team` 中 `kind=agent` 的 `modelId` 可以写任意字符串，规范化后直接进入 `resolveAgentModel`（`server/agent/team.ts:34-64`），没有模型白名单。

这些不是「规模大了再治理」的问题。P0 应该被视为安全修复，而不是管理面板功能。

### 2.3 为什么不要「超级管理员 / God-mode」

- **和本产品的隔离设计相冲突**：当前工作区数据目录相互隔离，私有任务按可见性过滤（`canViewTask`）。如果实例管理员默认能看见所有工作区的私有任务，`private` 语义和成员信任都会失效。
- **主流产品也在刻意限制这一层**：GitHub 明确建议 organization owner「人数要少、但不少于 2 人」；Atlassian 建议组织管理员不止一名；Linear 把成员管理、审计日志限定给 owner / admin，而 Agent 明确不能进入 admin。越高级的强制能力（SCIM、审计导出、组织层策略）通常放在组织层，而不是给单个「超级用户」无限权限。
- **对当前团队规模是过度设计**：本机实际数据只有 3 个账号（math4mad / chora / lola）、2 个工作区（默认工作区 3 人、Test 1 人）、2 个全 scope 的 Agent Token（`pi-agent`、`pi-workder`）、7 个会话。这个阶段需要的是「可控、可追溯、能吊销」，不是自定义 RBAC、模拟登录或独立管理端服务。

### 2.4 什么情况下「必要性」会升级

| 场景 | 现在是否成立 | 结论 |
| --- | --- | --- |
| 多工作区 / 多成员日常使用（当前 2 个工作区、3 账号） | 基本成立 | P0 立刻做；P1 做最小管理台 |
| 外部 Agent / 自动化（Pi、MCP client）大量接入 | 已开始（2 个全 scope Token） | P1 的 Token 盘点、`lastUsedAt`、创建/吊销权限要尽早 |
| 出现工作区之间的模型 / 审批策略冲突（例如一个工作区允许 `run_command`） | 结构上必然会发生 | P2 的工作区策略必须做 |
| 团队扩大到需要离职流程、审计合规、SSO/SCIM | 不成立 | P3 再议，当前不做 |

## 3. 其他产品怎么做

### 3.1 对照表

> 资料来自各产品官方文档与帮助中心，访问日期均为 2026-12-26；部分页面（Asana 帮助中心、Cursor Docs、Anthropic 旧版 administer 文档）抓取失败或超时，相关内容依据官方搜索摘要与其官方 support / API 链接，已在第 10 节标注来源形态。

| 产品 | 组织 / 实例层角色 | 工作区 / 团队 / 项目层角色 | 人员生命周期做法 | Agent / AI 治理要点 | 对 Working Plane 的启示 |
| --- | --- | --- | --- | --- | --- |
| **Linear** | Workspace Owner、Admin | Team owner、Member、Guest | 角色可改；**suspend** 保留历史并立即断开访问；审计日志仅 owner；企业版用 SCIM | 工作区 admin 安装 Agent 并选择 team 范围；Agent 可在设置 → AI & Agents 查看 / 关闭；Agent **不能登录、不能访问 admin、不能管理用户**；agent guidance 分 workspace / team 两级，team 覆盖 workspace | 「暂停而非删除」；Agent 是受管主体而非管理员；配置支持「实例默认 → 工作区覆盖」继承 |
| **GitHub** | Organization Owner；另有 Moderator、Billing manager、Security manager、自定义角色 | Repository / Team 级角色；outside collaborator | Owner 权限完整但**建议限制人数且不少于 2 人**；移除成员前需转移资源 | Copilot cloud agent：企业级 AI controls、组织策略、仓库访问范围；`managed-settings.json` 控制 tool call 审批方式、**MCP server allowlist / denylist**、防火墙；企业 owner 可控制第三方 Agent 开关 | 高级角色（billing/security）按职责拆分；Model Context Protocol 类能力走白名单；至少 2 名实例 owner 防单点 |
| **Atlassian（Jira / Confluence / Rovo）** | Organization admin（最高级，管用户 / 组 / 应用 / 安全，建议 >1 人）、Unit admin、Site admin、User access admin、App admin | Jira project admin 等产品内角色 | 托管账号可 deactivate、可 delete；组织 admin 建议多人 | Studio admin 可限制「谁可以创建 Agent」（All users / 最多 10 个 Selected groups / No users）；Agent 编辑者 / 管理者角色；控制 Agent 共享范围；Agent **按用户权限代理执行，不越权**；组织 admin 给 Agent 授予 / 撤销 app 访问 | 「谁能创建 Agent」本身就是一个策略开关；Agent 不应拥有超出其授权者的能力；组织 / 站点 / 应用多级管理按职责分工 |
| **Microsoft Agent 365 / Foundry** | 租户级 admin center | 按工作区 / 项目 / 资源组 | Agent Registry 可批量管理 | **Agent Registry**：汇总 total agents、agents without owners、unmanaged agents、agents at risk；可筛选 **ownerless agents**（创建者离开产生）；生命周期动作：install / uninstall、activate（可限定用户或组）、block / unblock、delete / restore（30 天内可恢复）/ 永久删除、start / stop、assign / add / remove owner、publish / reject；导出 30+ 字段与 Graph API；Foundry 治理含 agent identity、agent access policies（模型部署 / 工具 / 出口）、cost management（阈值可提醒或阻断）、safety guardrails | **本报告最重要的参照**：Agent 治理的五个面（注册表 / 身份与生命周期 / 能力边界 / 成本 / 安全护栏）几乎一一对应我们的 Agent Fleet；ownerless Agent 是直接会出现在本 app 的问题（成员离开后其创建的 Token 仍有效） |
| **Dify** | Enterprise 的 System Administrator（可进企业管理后台，增删 / 禁用成员、分配各 workspace 权限，禁用优于删除并保留数据，可重置密码） | 每个 workspace 内：Owner（唯一，可转让所有权）、Admin、Editor、Normal；Owner / Admin 可改角色、移除成员，角色变更**即时生效**到下一次操作与个人 token | 禁用优先、保留数据；所有权可转让 | **仅 workspace owner / admin 可管理 model providers**，且模型配置在 workspace 内共享 | 「系统管理员管成员与归属，工作区角色管资源」；模型 / 供应商属于工作区治理范围，且只有 owner / admin 能改；**个人 Token 权限跟随角色变化即时收敛** |
| **n8n** | 实例角色：Owner、Admin、Member、Chat user（高版本可自定义实例角色） | 项目角色：Project Admin、Editor、Viewer | 实例设置 → Users 管理；不能修改自己或 Owner 的角色；建议 Owner 另建普通 Member 账号 | 实例层与项目层双层权限，自动化 / 工作流资产在项目内隔离 | 双层角色模型与本 app 天然吻合；「不能改自己的角色」防误操作；所有者用独立账号操作 |
| **OpenAI API Platform** | 组织 Owner、Reader；Admin API 与服务账号 | 项目成员角色；组织成员身份与项目访问分离 | 唯一 owner 必须**先转移所有权才能离开**；移除成员前先检查其 API keys；SCIM groups 经 Admin Console 分配；重新邀请需接受 | 平台级 Admin API、项目 API key 管理、Admin keys 与普通 key 分离 | 「移除人员前先处理其密钥」→ 本 app 移除工作区成员时，必须同步处理其创建的 Agent Token |
| **Anthropic Claude Console** | Organization 角色（Admin 自动获得所有 Workspace Admin；Billing 角色可看成本 / 用量 / 限额） | Workspace 角色；Workspace 隔离 API keys、速率限制、spend limits、数据驻留 | Admin API 管成员 / 邀请 / 组织 | 工作区级 API key、速率与 **spend limits** 隔离；组织 admin 自动穿透所有工作区管理权 | 成本 / 用量视图是独立角色职责（Billing）；预算与限额天然按工作区隔离 |
| **Cursor** | Team / Organization 双层 admin（Team admin 不等同 Org admin） | Member / Admin / Unpaid Admin 等；Admin 可加删成员、改角色、SSO、看用量与账单 | 团队仪表盘管理成员与席位；企业版 SSO / SCIM | Team 级 privacy mode、**allowed models / allowed extensions**、用量分析、基于角色的策略 | 「允许的模型 / 扩展」是团队管理员日常最常改的策略；双层 admin 避免把所有事都交给组织层 |
| **Asana** | Admin Console 的 workspace / org 管理；super admin 与 admin 分层，super admin 独占域导出、SCIM 设置、任命 super admin 等少数能力 | 工作区角色 Admin / Member / Guest，可配自定义角色 | Admin Console 的成员移除设置（移除后其公开任务的归属项目可配置）；SCIM 自动分配与回收角色；成员移除前可配置处理其任务 | 成员移除时处理资产归属（任务项目）的机制值得借鉴 | 人员删除 / 移除必须定义「资产归属」规则；super admin 只保留极少数不可下放的能力 |

### 3.2 横向共性

1. **几乎都分两层（甚至三层）**：实例 / 组织 / 租户层，与工作区 / 团队 / 项目层。组织层负责「谁属于这里、有哪些资产、安全与审计」；工作区层负责「这个团队里谁能做什么、能用什么模型 / 工具、花多少」。
2. **最高权限角色被刻意限制而非神化**：GitHub、Atlassian 都建议 2 名以上 owner 防止单点；Linear / GitHub 把审计日志限定在 owner；Asana 的 super admin 只保留少量独占能力；Cursor 区分 Team admin 与 Org admin。
3. **成员生命周期优先「禁用 / 暂停」而非硬删除**：Linear 的 suspend 保留历史并立即断访问，Dify Enterprise 的禁用优于删除，GitHub Copilot 的删除有恢复期（Agent 365 30 天可恢复）。原因是任务、备忘录、评审、运行记录都引用了 actor，硬删会破坏历史与可追溯性。
4. **「资产无人负责」（ownerless）是普遍问题**：Microsoft Agent 365 专门统计 agents without owners；OpenAI 要求移除成员前先处理 API keys；Asana 在成员移除时处理其任务归属。本 app 中这一问题会直接表现为：**成员创建的 Agent Token、被移除成员名下的任务、以及不再有人维护的自动化脚本**。
5. **Agent 是受管主体，不是管理员**：Linear 明确 Agent 不能登录、不能访问 admin、不能管理用户；Atlassian 限制谁可以创建 Agent，且 Agent 按被代理用户的权限执行；GitHub 用 allowlist / denylist、工具审批策略与防火墙约束编码 Agent；Cursor 允许管理员限定 allowed models。
6. **Agent 治理的共同五件事**：
   - **注册表 / 清单**：跨工作区汇总有哪些 Agent、属于谁、是否还活着；
   - **身份与生命周期**：Token 签发、过期、`lastUsedAt`、吊销、Owner 转移、禁用与恢复；
   - **能力边界**：scopes、工具白名单、模型 allowlist、MCP / 扩展 allowlist、网络出口、审批门槛；
   - **成本与配额**：token / 用量 / 预算 / spend limit / 超限行为；
   - **可观测与审计**：运行记录、trace、审计日志、导出。
7. **高级能力是分层放出的**：自定义 RBAC（n8n / GitHub custom roles）、SCIM / SSO、Billing 分离、审计导出都出现在付费 / 企业版 / 达到一定规模之后。当前阶段照搬只会增加复杂度。

### 3.3 本 app 与它们的关键差异（为什么不能照抄）

- 主流产品的管理员主要管「人 + 资源（仓库、项目、工作流、API key）」。**本 app 的管理员还要管一支由多种异构实体组成的 Agent Fleet**：
  - 内置的角色 Agent（plan / coding / test / reviewer / research），带写死的 instructions、工具白名单、`maxSteps`；
  - 外部 Token Agent（`pi-agent`、`pi-workder` 这类通过 `wp_agent_...` Bearer Token 接入的 MCP / 本地 CLI 使用方）；
  - 任务卡上 `Task.team` 的临时 Agent 配置（可覆盖显示名和模型）；
  - 服务端运行的模型路由与 API Key（全局 `model-config.txt` / 环境变量）；
  - 高风险工具审批（写文件 / 执行命令 / 转发本地 CLI，目前是进程级环境变量）；
  - 运行记录、trace 与 token 用量（工作区 `agent-runs.json` + `mastra.db`）。
- 这些配置**不是单一「模型配置」表单**：一个 Agent 的行为由「角色模板 × 模型选择 × 工具集合 × 审批状态 × 工作区策略 × 密钥来源」共同决定，并且会在「实例 → 工作区 → 任务卡」三层被覆盖。其他产品最多覆盖到前两层（如 Linear 的 workspace → team agent guidance，Dify 的 workspace 共享模型），**任务级覆盖 + 服务端工具审批 + 本地 CLI 转发**组合是本 app 独有的治理对象。
- 因此本报告第 5 节把 Agent Fleet 配置单独拆开设计，而不是把它塞进「超级管理员设置页」。

## 4. Working Plane 现状与差距

### 4.1 账号与登录（`server/auth.ts`）

- 账号存于 `~/.agentworking-plane/accounts.json`，会话存于 `sessions.json`；密码 scrypt 哈希；Cookie `wp_session`，TTL 7 天（`server/auth.ts:21,25`）。
- `PublicUser` 仅 `id / username / name / createdAt`，**没有角色、禁用状态、最后活跃时间**。
- 没有：禁用 / 启用账号、删除账号、重置密码（用户自助或管理员）、强制下线、登录失败限流或审计。
- `register` 校验用户名 / 密码格式后即创建并自动登录（`server/auth.ts:182`）；`login` 只校验密码与用户存在，不检查禁用状态。

### 4.2 工作区与成员（`server/workspaces.ts`）

- 注册表 `~/.agentworking-plane/workspaces.json`，记录类型 `WorkspaceRecord { id, name, rootDir, dataDir, ownerId, members[], isDefault, createdAt }`（`server/workspaces.ts:26`）。
- 注册 / 登录时自动 `joinDefaultWorkspace`；**首个用户成为默认工作区 owner**（`server/workspaces.ts:171`）。
- `addMemberByUsername` 仅 owner 可调用，按全局用户名添加（`server/workspaces.ts:192`）——没有邀请确认、没有邮箱邀请、不能按搜索选择。
- `createWorkspace` 创建者成为唯一 owner 与首个成员（`server/workspaces.ts:212`）。
- 没有：移除成员、修改成员角色（工作区只有 owner / 非 owner 两种隐含身份）、转让所有权、重命名 / 归档 / 删除工作区、列出全部成员以外的人、工作区配额。

### 4.3 GraphQL 鉴权检查点（`server/graphql/resolvers.ts`）

| 操作 | 当前校验 | 问题 |
| --- | --- | --- |
| `users`（:151） | `WORKSPACE_READ`，再按当前工作区成员过滤 | 只能看到本工作区成员，没有全局用户目录 |
| `agents`（:159） | `requireUser` | 返回当前工作区 Agent，成员都能看到 | 
| `createAgentToken`（:354） | `requireUser` | **任意登录成员**可为当前工作区签发任意 scope（默认全部 7 个）Token |
| `revokeAgentToken`（:369） | `requireUser` | **任意登录成员**可吊销同工作区任意 Agent Token |
| `addWorkspaceMember`（:549） | `requireUser` + 服务层校验 ownerId | 仅 owner，符合预期 |
| `runAgent`（:678） | `TASKS_WRITE` + `ACTIVITY_WRITE` | 任意成员（或带这两个 scope 的 Agent）可触发运行并消耗模型额度，无配额与审批前置 |
| `agentRuns` / `agentRunTrace`（:291,317） | `TASKS_READ` + 任务可见性过滤 | 仅当前工作区；无限汇总 / 跨工作区视图 |
| 管理类 Query / Mutation | 不存在 | 没有 admin 命名空间 |

### 4.4 Agent 身份与 Token（`server/agents.ts`）

- Token 前缀 `wp_agent_`，明文只在创建时返回一次，服务端存 SHA-256 哈希；存 `~/.agentworking-plane/agents.json`，按 `workspaceId` 隔离（`server/agents.ts:10-12,105-145`）。
- 7 个 scope：`TASKS_READ`、`TASKS_WRITE`、`ACTIVITY_READ`、`ACTIVITY_WRITE`、`WORKSPACE_READ`、`WORKSPACE_WRITE`、`REPO_READ`（`server/agents.ts:16-24`）。未传 `scopes` 时默认全部授予；旧记录无 scopes 字段也按全量处理（`server/agents.ts:82,122-125`）。
- `PublicAgent` 有 `id / name / modelId / description / scopes / createdAt / createdBy`；**没有 `lastUsedAt`、`expiresAt`、状态（active / suspended / revoked 历史）**。
- 没有按创建者归属的视角，也没有跨工作区盘点；`resolveAgentToken` 按当前工作区 + 哈希匹配，已吊销即查不到（这一边界本身是好的）。

### 4.5 Agent Fleet 配置的五个落点

| 落点 | 文件 | 现状 | 治理缺口 |
| --- | --- | --- | --- |
| **角色模板** | `server/agent/config.ts:13,80-230` | 5 个硬编码角色：plan（无工具、maxSteps 4）、coding（6 个工具含 `write_file` / `run_command` / `dispatch_cli_agent`、maxSteps 12）、test（5 个工具、maxSteps 10）、reviewer（3 个只读工具、maxSteps 4）、research（3 个只读工具、maxSteps 6）。instructions、工具、`maxSteps` 全部写在代码里 | 无 UI、无版本化、无工作区覆盖、无修改审计；改提示词 = 改代码 + 重新部署；无法按工作区禁用某角色 |
| **模型解析** | `server/agent/config.ts:71,240`、`server/agent/modelConfig.ts:1-24,218,318` | 优先级：`Task.team.modelId` 覆盖 > 角色 env `WORKING_PLANE_AGENT_MODEL_<ROLE>` > 全局 `WORKING_PLANE_AGENT_MODEL` > `model-config.txt` / `WORKING_PLANE_MODEL_CONFIG` > 内置默认 `opencode-go/deepseek-v4.1-flash`。`model-config.txt` 为**实例全局**，支持两个 base URL → provider 映射（openai 兼容端点），API Key 只进服务端 env，白名单 env key 正则校验 | 全局生效，无按工作区隔离；无模型 allowlist；无管理 UI（仅启动日志摘要与 `agentRoles` / 模型配置 GraphQL 查询）；`Task.team.modelId` 不校验 |
| **任务级覆盖** | `server/agent/team.ts:34-64` | `Task.team` 中 `kind=agent` 的条目可覆盖 `assignee`（显示 actor 名）与 `modelId`（省略 provider 时补默认 provider） | `modelId` 任意外部输入进入模型路由；`assignee` 可写任意名称，包括与人类成员同名，协作记录中难以分辨「这是人类还是团队自定义 Agent」 |
| **工具审批** | `server/agent/approval.ts:11-43` | `APPROVAL_REQUIRED_TOOLS = write_file / run_command / dispatch_cli_agent`；`WORKING_PLANE_AGENT_APPROVED_TOOLS` 未设置即全部拒绝，可设为逗号列表或 `*` 全部放行 | 进程级全局，无工作区 / 角色粒度，无 UI，无修改记录；`*` 一旦设置，所有工作区全部获得写文件 / 执行命令 / CLI 转发能力；无交互式审批队列（代码注释中已标明是「Step B 简化版 piGate」） |
| **运行记录** | `server/agent/runs.ts:13-45,123` | 每工作区 `agent-runs.json`，最多保留最近 200 条；字段含 `runId / taskId / workspaceId / role / actorName / model / status / startedAt / durationMs / inputTokens / outputTokens / totalTokens / traceId / spanId / changedFiles / error` 等；span 树在 `mastra.db` | 无跨工作区汇总；200 条上限无法支撑审计与成本分析；只记 token 数、没有金额与定价；没有按角色 / 模型的聚合看板，也没有配额 / 预算 / 超限拦截；无法从实例层看到「这条运行当时用的是哪套策略」 |

### 4.6 前端与部署

- 设置分区仅 `appearance / language / workspace / agent`（`src/components/settings/registry.ts`）；`workspace` 分区包含新建 / 切换工作区、owner 添加成员；`agent` 分区（`AgentTokensSection.tsx`）可创建（名称 / modelId / 说明 / 7 个 scope 复选）和吊销 Token。
- 路由只有 `/`、`/$view`、`/projects/$projectId`（`src/router.tsx`）；没有任何 `/admin` 入口，也没有 `SETTINGS_GROUPS` 中的管理分组。
- 部署（`.agentworkingplane/Stage/deployment.md`）：私有数据目录 `~/.agentworking-plane/` 需要持久化并在多实例间共享；数据卷由 `WORKING_PLANE_ROOT` 控制。现有写入依赖进程内 `enqueue` + 原子写；如果未来多实例同时跑管理写入，需要考虑跨进程并发（见待验证事项）。

### 4.7 差距汇总（按风险排序）

| # | 领域 | 现状 | 缺口 / 风险 | 风险 | 建议阶段 |
| --- | --- | --- | --- | --- | --- |
| 1 | Agent Token 权限 | `createAgentToken` / `revokeAgentToken` 仅 `requireUser` | 任意成员可签发全 scope Token 或吊销他人 Token | 高 | **P0** |
| 2 | 账号与注册 | 无 `disabled` / `role`；注册开放并自动加入默认工作区；会话 7 天 | 无法禁用、无法踢下线、无法控制谁能进默认工作区；无法区分管理员 | 高 | **P0** |
| 3 | 工具审批 | 全局 env `WORKING_PLANE_AGENT_APPROVED_TOOLS`，支持 `*` | 一个工作区放开 = 全实例放开；无界面、无审计 | 高 | P0 加告警 + P2 工作区策略 |
| 4 | 任务级模型覆盖 | `Task.team.modelId` 任意字符串进入模型解析 | 可绕过默认模型、触发非预期 provider 调用；`assignee` 可冒充人类名 | 中高 | P0/P1 校验 |
| 5 | 审计 | 无管理员操作审计日志 | 谁改了 Token / 策略 / 成员，事后不可查 | 中高 | P0 骨架 / P1 展示 |
| 6 | 工作区成员管理 | owner 只能添加，不能移除 / 改角色 / 转让 | 离职、误拉人无法回收；工作区只能永远扩大 | 中 | P1（移除 / 角色）/ P2（转让 / 归档） |
| 7 | Agent Token 生命周期 | 无 `lastUsedAt` / 过期 / 状态；无跨工作区盘点 | 僵尸 Token、成员离开后 Token 仍有效（ownerless agent） | 中 | P1 |
| 8 | 模型与密钥 | 全局 `model-config.txt` / env；无 UI | 无法按工作区隔离模型与密钥；管理员看不到当前配置来源（仅只读摘要） | 中 | P1 只读摘要 / P2 工作区策略 |
| 9 | 角色模板 | 5 角色硬编码在 `server/agent/config.ts` | 调提示词 / 工具 / 步数只能改代码发版；无版本与 diff | 中 | P2 |
| 10 | 运行与用量 | 每工作区 200 条，无聚合 | 无法看 Fleet 级用量、失败率、成本；无法做配额 | 中 | P2 看板 / P3 预算 |
| 11 | 前端管理入口 | 设置无管理分区，无 `/admin` 路由 | 管理员只能手工改文件 | 中 | P1 |
| 12 | 全局用户目录 | `users` 只返回当前工作区成员 | 实例层看不到全部账号，无法做禁用 / 角色管理（服务层 `listUsers` 已存在） | 中 | P1 |
| 13 | 多实例部署一致性 | 文件存储 + 进程内队列 | 多实例并发写管理数据可能竞态 | 低（当前单实例） | 待验证 |

## 5. Agent Fleet 配置专项（本 app 独有）

### 5.1 先拆清楚：本 app 里「Agent 配置」至少有五类东西

把它们混在一个「超级管理员设置页」里，是概念不清的根源。建议明确区分：

| 类型 | 指什么 | 现在存在哪里 | 谁在消费 | 谁应该能改 |
| --- | --- | --- | --- | --- |
| **A. 内置角色 Agent（Role Agent）** | `plan / coding / test / reviewer / research` 五套模板（instructions、工具白名单、`maxSteps`、输出类型） | `server/agent/config.ts`（代码） | 服务端 `runAgent` / `runPlanAgent` / `runTeamPipeline` | 实例层控制「可用角色与全局默认」；工作区层只能做受限覆盖（见 5.3），不允许任意改 instructions |
| **B. 外部 Token Agent（Service Account）** | `wp_agent_...` Bearer Token 接入的 Pi / MCP / 本地脚本等，绑定到一个工作区 + 一组 scope | `~/.agentworking-plane/agents.json` | GraphQL 鉴权 `requirePrincipal`，按 scope 放行（含 `WORKSPACE_WRITE`、`REPO_READ` 等） | 工作区 owner（日常创建 / 吊销）；实例管理员可跨工作区盘点与应急吊销；**Agent 本身永远不能管理 Token** |
| **C. 任务级 Agent 配置（Task.team）** | 任务卡上某个 agent 条目的显示名（`assignee`）与模型覆盖（`modelId`） | `tasks.json` 中每条任务的 `team` | `resolveAgentForTask` → 运行时 actor 名与模型 | 任务创建者 / 编辑者（成员）；但必须受工作区模型白名单约束，并限制显示名伪装 |
| **D. 模型与凭证（Model & Keys）** | 默认模型、provider、角色模型 env、`model-config.txt` / `WORKING_PLANE_MODEL_CONFIG`、各 provider API Key | 环境变量 + 服务端文件 | `resolveAgentModel`、`initModelConfig`、Mastra 模型路由 | **仅实例所有者 / 运维**可改默认与 Key（不在 UI 中展示明文）；工作区 owner 可在实例允许的模型清单内选择默认与角色模型（P2） |
| **E. 工具与审批（Tools & Approval）** | 哪些工具需要审批（`write_file` / `run_command` / `dispatch_cli_agent`）、哪些已放行、`isToolApproved` | `server/agent/approval.ts` + 环境变量 | `workspace.ts` 中的工具执行前校验 | 实例（环境变量）作为上限；工作区 owner 在 P2 获得按工作区 / 角色的显式放行策略并留审计 |
| **F. 运行与用量（Runs & Usage）** | 每次运行的 role、model、状态、耗时、token、trace、改动文件 | 工作区 `agent-runs.json`（200 条）+ `mastra.db` | `agentRuns` / `agentRunTrace` / 运行看板 | 成员看任务可见范围内的运行；owner 看工作区聚合；实例管理员看跨工作区聚合（不含私有任务正文） |

### 5.2 建议的配置解析优先级（三层覆盖）

现状是「任务级 > 环境变量 > 全局文件 > 内置默认」，缺了工作区层。建议扩展为：

```
工作区策略（allowlist / 默认模型 / 角色模型覆盖 / 已批准工具）
  ∩ 实例允许上限（实例默认模型、可用 provider、环境变量放行的工具）
  ∩ 角色模板
  → 再被 Task.team 覆盖（仅限工作区 allowlist 内的模型）
  → 生效配置快照写入运行记录
```

关键点：

1. **实例层定义「上限 / 底线」，工作区层在范围内做选择**。例如实例 env 若未放行 `run_command`，工作区策略不能自行放行；实例若放行，工作区默认仍为拒绝，由工作区 owner 显式开启并留审计。这直接修正当前 `WORKING_PLANE_AGENT_APPROVED_TOOLS` 全局一开全开的缺陷。
2. **越靠近任务的覆盖权越小**：`Task.team` 只是工作区成员能改的字段，不能突破工作区 allowlist；`assignee` 仅允许标识「团队自定义 Agent 名」，需在 UI 中带 Agent 标识，且禁止与人类用户名 / 显示名完全一致。
3. **每次运行记录策略快照**：在 `AgentRunRecord` 上补 `policySnapshot`（或 `roleTemplateVersion / modelSource / approvedTools`），否则后续看到用量与失败率时，无法解释「当时为什么用了那个模型 / 为什么被拒绝」。
4. **模型配置数据来源**：`getModelConfigSummary` 目前只暴露默认 provider / model / 来源 / `apiKeyEnv`（不含密钥），可以作为管理台只读摘要；如果要展示「可用模型清单」，需要复用 `model-config.txt` 中 `${baseUrl}/models` 的探测结果（`modelConfig.ts` 已有该逻辑），并缓存在服务端。密钥永远只在服务端 env 中，管理台只显示「变量名 + 是否已设置 + 掩码末 4 位（可选）」。

### 5.3 角色模板与工具策略，P2 做到什么粒度为好

- **不建议**在 P2 就把完整 instructions 编辑器开放给工作区：提示词是产品行为的一部分，任意编辑会带来注入风险、输出不稳定与审计困难。
- **建议**把模板拆成「不可变内核 + 可配置参数」：
  - 不可变（随代码版本发布，带版本号如 `roleTemplateVersion: 'builtin-2026-12'`）：角色集合、instructions、输出类型（memo / review）、工具的语义实现。
  - 工作区可配置参数：每个角色可选用的模型（必须在实例 allowlist 内）、每个角色的 `maxSteps` 上限（只能调低 / 在范围内调高，不能超过代码上限）、工具集合的**子集**（只能关闭不能新增）、该角色是否强制审批。
- **工具审批（P2）**：工作区策略 `approval: { mode: 'env-inherit' | 'explicit', approvedTools: string[], perRole?: Record<role, string[]> }`。P2 只做「自动放行（已显式批准）/ 默认拒绝」，运行中被拒绝时返回清晰的错误提示 + 运行记录标记 `approval_denied`，**不做交互式挂起审批**（放 P3，因为需要待审批队列、通知、超时与 UI 状态机）。
- **审计**：每次修改策略都写一条审计事件（actor、workspaceId、before / after 差异、时间），并让下一次运行生效。

### 5.4 Agent Fleet 管理台应该展示什么（P1/P2）

以「一个页面回答六个问题」为目标：

1. **有哪些 Agent？** —— 内置角色模板列表（含版本与默认模型）；每个工作区的 Token Agent 列表（名称、scope、创建人、最后使用时间、状态）；正在运行 / 最近 24h 运行过的 Agent 数。
2. **谁在管它们？** —— Token 所属工作区与创建人；标记「创建人已不在该工作区」的 ownerless Token（沿用现有限制：不自动删除，只高亮待处理）。
3. **它们能用什么？** —— scope 组合、可用模型（实例默认 / 工作区允许）、工具白名单、审批状态；对高风险组合（如全 7 scope、含 `WORKSPACE_WRITE`）给出显式风险标识。
4. **它们花了多少？** —— 按工作区 / 角色 / 模型的运行次数、成功率、平均耗时、token 合计（P2 起；金额需要定价表，P3）。
5. **最近改了什么？** —— 审计日志：Token 创建 / 吊销、成员变更、角色变更、策略变更、账号禁用 / 角色调整、注册策略变更。
6. **出事了怎么止血？** —— 一键吊销某个 Token、禁用某个账号并踢下线、把某工作区的工具审批全部收回到默认拒绝。每个止血动作都要写审计。

## 6. 建议的角色模型与权限矩阵

### 6.1 角色定义

| 角色 | 层级 | 人数建议 | 说明 |
| --- | --- | --- | --- |
| **Instance Owner（实例所有者）** | 实例 | 1–3 人，**至少 2 人**（GitHub / Atlassian 做法） | 可任命 / 撤销 Instance Admin、设置注册策略、禁用账号、转让工作区、查看实例审计、跨工作区吊销 Token；**默认不能读工作区私有任务正文** |
| **Instance Admin（实例管理员 / 运维）** | 实例 | 少量 | 日常账号与工作区盘点、Agent Token 盘点与应急吊销、查看模型配置摘要与审计；不能任命 Instance Owner，不能复制 / 查看 API Key 明文 |
| **Workspace Owner（工作区所有者）** | 工作区 | 每工作区 1 人（转让后变更） | 成员添加 / 移除 / 角色、所有权转让、工作区 Agent 策略（允许的模型、工具审批、配额）、本工作区全部 Token 管理、本工作区审计 |
| **Workspace Admin（工作区管理员）** | 工作区 | 可选，P2 决定 | 协助管理成员（不能移除 / 降级 Owner）、管理 Token 与工作区 Agent 策略；不能转让或归档工作区 |
| **Member（成员）** | 工作区 | 不限 | 正常任务协作与运行 Agent；**不能**创建 / 吊销 Agent Token（P0 起），不能在 allowlist 之外覆盖模型 |
| **Agent（Service Account）** | 工作区 | 不限 | 只能按被授予的 scope 行动；**永远不能**访问管理类 Query / Mutation、不能创建或吊销 Token、不能读写实例配置 |

> 设计原则：**最小特权、职责分离、至少 2 名实例所有者、禁用优先于删除、默认不透视私有内容、所有管理动作可审计、Agent 不是管理员。**

### 6.2 权限矩阵（目标态；括号内为阶段）

| 操作 | Instance Owner | Instance Admin | Workspace Owner | Workspace Admin | Member | Agent Token |
| --- | --- | --- | --- | --- | --- | --- |
| 查看实例概览（账号 / 工作区 / Agent / 运行数） | ✓ (P1) | ✓ (P1) | 仅本工作区 | 仅本工作区 | 否 | 否 |
| 列出全部账号（含角色 / 禁用状态 / 最后活跃） | ✓ (P1) | ✓ (P1) | 否 | 否 | 否 | 否 |
| 禁用 / 启用账号、强制下线、重置密码 | ✓ (P0/P1) | 仅禁用与强制下线 (P1) | 否 | 否 | 否 | 否 |
| 修改实例角色、任命 / 撤销 Instance Owner / Admin | 仅 Instance Owner | 否 | 否 | 否 | 否 | 否 |
| 设置注册策略（开放 / 邀请制 / 关闭）与默认工作区自动加入开关 | ✓ (P0 开关 / P1 UI) | 否 | 否 | 否 | 否 | 否 |
| 列出所有工作区与元数据 | ✓ (P1) | ✓ (P1) | 仅自己所属 | 仅自己所属 | 仅自己所属 | 仅所属工作区 |
| 读取任意工作区私有任务正文 | **否**（默认；如需只走 break-glass + 审计 + 通知 owner，P3 再议） | 否 | 仅自己可见范围 | 仅自己可见范围 | 仅自己可见范围 / 被分配 | 按 scope + 任务可见性 |
| 新建工作区 | ✓（仍按常规逻辑成为其 owner） | ✓ | ✓ | 可配置 | 可配置（当前为允许） | 否 |
| 添加 / 移除工作区成员、设置工作区角色 | ✓（应急） | 否 | ✓ (P1/P2) | 可移除普通成员（P2 决定） | 否 | 否 |
| 转让工作区所有权 / 归档工作区 | ✓（应急） | 否 | ✓ (P2) | 否 | 否 | 否 |
| 创建 / 吊销本工作区 Agent Token | ✓（应急吊销） | 仅应急吊销 (P1) | ✓ (P0 起唯一常规角色) | ✓ (P2 决定) | **否** (P0) | 否 |
| 跨工作区查看 / 吊销 Agent Token | ✓ (P1) | 查看 + 应急吊销 (P1) | 否 | 否 | 否 | 否 |
| 修改实例默认模型 / 写入 API Key | ✓（通过服务端 env / 文件，UI 只读摘要） | 否 | 否 | 否 | 否 | 否 |
| 设置本工作区允许的模型、角色默认模型 | ✓ | 否 | ✓ (P2) | ✓ (P2 决定) | 否 | 否 |
| 设置本工作区工具审批策略 | ✓ | 否 | ✓ (P2) | ✓ (P2 决定) | 否 | 否 |
| 创建任务 / 运行 Agent / 编辑 Task.team 模型覆盖 | ✓ | ✓ | ✓ | ✓ | ✓（模型限 allowlist） | 按 scope |
| 查看审计日志 | 实例 + 所有工作区（P1） | 实例 + 所有工作区（P1） | 仅本工作区（P2） | 仅本工作区（P2 决定） | 否 | 否 |
| 访问管理页面 / 管理类 GraphQL | ✓ | ✓ | 仅工作区管理区 | 仅工作区管理区 | 否 | 否 |

> 备注：Instance Owner / Admin 首先也是普通账号；管理页面上的工作区管理与工作区 Owner 的差异只在「应急 / 跨工作区 / 仅元数据」，绝不能变成「默认能看一切」。

## 7. 分阶段路线图

> 工作量是粗估，用于排期讨论；细化需要在对应阶段先出计划再实施。按 `AGENTS.MD`，每一步完成后需确认再进行下一步。

### P0 — 安全边界补洞（先决条件，不做完整面板）

目标：不新增页面，先让「账号、Token、模型、审批」有最小可控边界。

范围：

1. **账号模型扩展**（`server/auth.ts`）：`UserRecord` 增加 `role: 'instance_owner' | 'instance_admin' | 'member'`（`PublicUser` 暴露 `role`，但不暴露哈希）；增加 `disabledAt: string | null`；`login` / `register` 拒绝已禁用账号；`requireUser` / 会话校验处拒绝禁用账号的旧会话。迁移：现有账号默认 `member`，通过启动 env（如 `WORKING_PLANE_INSTANCE_OWNER=<username>`）或一次性 CLI 指定至少一名实例所有者（建议同时指定 2 名）。**注意**：不要把「第一个用户」隐式当作实例所有者，因为默认工作区首个用户已经可能是普通成员。
2. **Token 管理权限收紧**（`server/graphql/resolvers.ts`、`server/agents.ts`）：`createAgentToken` / `revokeAgentToken` 需「当前工作区 owner」（或 instance_owner / instance_admin 应急）；Agent Token 一律拒绝；`revokeAgentToken` 校验目标属于当前工作区（已有按 workspace 过滤逻辑，补到 resolver 层显式校验与错误提示）。
3. **注册策略开关**（`server/workspaces.ts`、`server/auth.ts`、GraphQL 新增 `instanceSettings` 读取与 `updateInstanceSettings` 写入，仅 instance_owner）：`registration: 'open' | 'invite' | 'closed'`（P0 先实现 `open` / `closed` 即可，邀请码可放 P1）与 `autoJoinDefaultWorkspace: boolean`。**默认值保持与当前行为一致**（`open` + 自动加入），避免破坏现有流程；由实例所有者在 bootstrap 后自行收紧。
4. **审计日志骨架**：新增 append-only 审计文件（建议放在实例级私有目录，如 `~/.agentworking-plane/audit-log.jsonl`，通过现有 `enqueue` + 追加写），首批事件：账号注册成功、账号禁用 / 启用、角色变更、强制下线、Token 创建 / 吊销、工作区创建、成员添加 / 移除、注册策略变更。字段：`id, at, actorId, actorName, actorKind, action, targetType, targetId, workspaceId?, detail?`。P0 只写不读 UI。
5. **Task.team 模型/显示名校验**（`server/agent/team.ts` 或任务写入校验）：`modelId` 必须符合 `provider/model` 格式且 provider 在已配置 provider 列表内（后续 P2 升级为工作区 allowlist）；`assignee` 禁止与人类成员的 `username` / `name` 冲突（大小写不敏感），或要求以可识别前缀 / 标识展示。
6. **`WORKING_PLANE_AGENT_APPROVED_TOOLS=*` 告警**：启动日志与运行记录中明确标记「全实例已放行所有高风险工具」，管理台（P1）展示红色风险标识；不改变现有语义以免破坏本地自动化。

验收：

- 新增测试：member 不能 create / revoke Token（403 级 GraphQL 错误）；Agent Token 不能调用任何管理 mutation；禁用账号无法登录且已有 Cookie 失效；`role` 迁移后现有 3 个账号能正常登录协作；默认配置下现有流程（开放注册、自动加入默认工作区）行为不变。
- 不含任何 UI 改动（除必要的错误提示）。

粗估工作量：约 1–2 人日（含测试）。

### P1 — 实例管理台 MVP

目标：实例所有者 / 管理员有一个最小但完整的页面，能回答「谁在用、有哪些 Agent、出事了怎么止血、最近改了什么」。

范围：

1. **GraphQL 管理查询与变更**：新增 `instanceOverview`、`instanceUsers`、`instanceWorkspaces`、`instanceAgentTokens`（跨工作区）、`instanceAuditLog`（分页 / 过滤）；新增 `setUserRole`、`setUserDisabled`、`forceLogoutUser`、`resetUserPassword`（返回一次性临时密码，只显示一次，不写日志）、`revokeAgentTokenAsAdmin`、`updateInstanceSettings`。全部要求 instance_owner / instance_admin，写操作全部写审计；`me` 返回 `role` 与 `isInstanceAdmin` 供前端门禁。
2. **Token 生命周期字段**（`server/agents.ts`）：增加 `lastUsedAt`（节流写盘，例如每分钟最多一次，避免每次请求写文件）与可选 `expiresAt`；`instanceAgentTokens` 输出 `ownerless` 标记（创建人已不在该工作区 / 已禁用）。
3. **前端**：设置面板新增「实例管理」分组（`SETTINGS_GROUPS` 增加 admin 组，或 `/admin` 路由 + 布局；非管理员不渲染入口且直接访问被拒绝）。页面包含：概览卡（账号 / 工作区 / Agent / 运行数）、用户表（角色、状态、最后活跃、启用 / 禁用、强制下线、重置密码、改角色）、工作区表（名称、成员数、owner、Agent Token 数、创建时间）、Agent Fleet 表（工作区、名称、scope、创建人、最后使用、吊销）、审计日志表、实例设置（注册策略、自动加入默认工作区、当前模型配置只读摘要：provider / model / 来源 / `apiKeyEnv` 是否已设置，绝不显示密钥）。
4. **密钥与 Token 安全**：API Key 不提供任何读取接口；Token 明文依旧只在创建时返回一次；管理台也不展示 token 前缀以外的信息。

验收：

- 权限矩阵测试：member / workspace owner 访问管理查询均被拒绝；instance_admin 不能任命 owner；instance_owner 可以；所有写操作产生审计记录；禁用账号后旧会话立即失效、其创建 Token 出现在 ownerless / 待复核筛选里。
- 非管理员直接访问 `/admin` 被重定向或显示无权限，不泄露数据。
- 3 账号 / 2 工作区 / 2 Token 的真实数据能在表里正确显示。

粗估工作量：约 3–5 人日（含测试与基础样式）。

### P2 — 工作区 Owner 中心 + Agent Fleet 策略

目标：把「人员管理」补完整，把「Agent 配置」从服务器文件变成受审计的工作区策略。

范围：

1. **成员与所有权**（`server/workspaces.ts`、GraphQL）：移除成员（保留其历史 actor 名，不删任务 / 活动；被移除成员创建的 Token 进入「待 owner 复核」状态或由 owner 选择吊销，不自动全删）；工作区角色 `owner`（唯一，`ownerId`）+ `admins[]`（可选）+ `members`；`updateWorkspaceMemberRole`、`removeWorkspaceMember`、`transferWorkspaceOwnership`（原子校验新旧 owner）、`archiveWorkspace`（软归档，不物理删数据）。不修改任务数据。
2. **工作区 Agent 策略**：在 workspace 数据目录存 `agent-policy.json`（或并入现有配置），字段：`allowedModels: string[]`、`defaultModel?: string`、`roleModels?: Partial<Record<AgentRole, string>>`、`roleMaxSteps?: Partial<Record<AgentRole, number>>`（只能 ≤ 代码上限）、`disabledRoles?: AgentRole[]`、`approval: { approvedTools: string[], perRole?: Record<string, string[]> }`。解析逻辑按 5.2 的三层覆盖实现；`Task.team.modelId` 与 `resolveAgentForTask` 必须读取工作区 allowlist。
3. **实例侧上限**：实例 env 的 `WORKING_PLANE_AGENT_APPROVED_TOOLS` 作为「允许放行的工具集合」上限；工作区策略只能在集合内放行；当实例 env 为 `*` 时给出启动告警并在管理台标记。`model-config.txt` 决定实例默认与可用 provider；角色 env 覆盖仍由实例运维控制。
4. **角色模板版本化**：为 `AGENT_ROLES` 增加版本号（如 `builtin-2026-12`）并写入运行记录；P2 不开放 instructions 编辑。
5. **运行看板与记录扩展**：工作区「设置 → Agent 策略」或运行面板增加按角色 / 模型的运行次数、成功率、平均耗时、token 合计；`AgentRunRecord` 增加 `roleTemplateVersion`、`modelSource`（override / workspace / role-env / global / default）与 `approvalDenied` 标记；保留 200 条上限之外的长期统计可先做工作区级 `agent-stats.json` 增量计数（避免把 200 条记录保留期问题拖进 P2）；本工作区审计日志视图。
6. **工作区设置导航调整**：在现有「工作区」分区内增加成员管理（角色、移除、转让）与 Agent 策略子页；不新增独立后台服务。

验收：

- 移除成员后其无法访问该工作区与任何订阅，其 Token 不再可用或进入待复核；所有权转让后旧 owner 失去 owner 级 mutation 权限；工作区策略下发后新的运行使用新策略且运行记录可解释；越出实例上限的策略被服务端拒绝；`Task.team.modelId` 不在 allowlist 时被拒绝并有清晰错误。
- 审计覆盖本阶段全部写操作。

粗估工作量：约 5–8 人日（含测试）。

### P3 — 增强（按真实需求触发，不在当前范围）

- 交互式工具审批：运行挂起为 `pending_approval`，在任务 / 收件箱中通知有权限的人类 approve / deny，超时策略，审批写审计；需要重新设计 `approval.ts` 的同步拒绝为异步状态机。
- 成本预算与配额：工作区 / 角色 / 周期 token 配额，超限拒绝或降级；金额需要模型定价表；当前 `agent-runs.json` 仅保留 200 条，需先升级持久化。
- SSO / SCIM / 邀请邮件 / 找回密码 / 双因素。
- 自定义 RBAC（角色权限可配置）——仅在固定角色不够用时再评估。
- Break-glass 私有内容访问（带理由、限时、通知 owner、审计）——仅在出现真实运维诉求时再设计。
- 多租户 / 组织 → 多工作区层级、计费与订阅。

## 8. 明确不建议现在做的事

| 不建议的做法 | 原因 |
| --- | --- |
| 让实例管理员默认能读写所有工作区的私有任务 | 破坏 `private` 语义与成员信任；与 Linear / Dify 的「管理员管成员与配置，不默认透视业务内容」方向不一致；一旦出问题无法向成员解释 |
| 做「模拟登录 / impersonation（以某人身份登录）」 | 审计无法区分本人与管理员；安全风险极高；只有企业级客服场景才需要，当前无此需求 |
| 独立管理端服务 / 单独部署 admin app | 增加部署、鉴权、数据一致性成本；现有 Apollo GraphQL + 前端路由（`/admin` 门禁）足够；独立服务还容易绕过工作区隔离守卫 |
| 把模型 API Key 返回浏览器或允许在 UI 编辑密钥 | 违反当前「密钥只留在服务端 env、绝不下发浏览器」的设计（`server/agent/config.ts:9`、`server/agent/modelConfig.ts:22`）；管理台只显示来源与「是否已设置」 |
| 现在做完整自定义 RBAC / 权限编辑器 | 固定 6 个角色足以覆盖当前规模；自定义 RBAC 是 n8n / GitHub 的付费或企业特性 |
| 允许任意编辑角色 instructions（提示词） | 在缺少版本化、diff、审计与回归评测前，任意改提示词会引入不可追踪的行为漂移与注入风险 |
| 硬删除用户 / 工作区 | 任务、活动、评审、运行记录都引用 actor 与 workspaceId，硬删破坏历史；应采用禁用 / 归档 + 保留期 |
| 让 Agent Token 拥有管理能力或能管理其他 Token | 与 Linear「Agent 不能访问 admin」、Atlassian「Agent 不越权」一致；Agent 只能是受管主体 |
| 现在就做多租户、计费、SCIM、SSO | 当前 3 账号 / 2 工作区规模完全不匹配，属于过度设计 |
| 在审计日志骨架完成之前就开放策略 / Token 管理 API | 管理动作无法追责，等于把风险从「文件里」搬到「界面里」 |

## 9. 当前实例规模下的必要性再评估

| 指标 | 现状（2026-12-26，本机 `~/.agentworking-plane/`） | 含义 |
| --- | --- | --- |
| 账号 | 3 个（math4mad、chora、lola） | 规模极小，但「无禁用、无角色、注册即入默认工作区」的风险与人数无关 |
| 工作区 | 2 个：默认 `310e6364`（3 成员）、`22372f6c` Test（1 成员） | 已有跨工作区场景；owner 只能加人不能移人 |
| Agent Token | 2 个：`pi-agent`（Test）、`pi-workder`（默认工作区），均为全部 7 个 scope | 已经是全权限 Token，且任何成员可新建或吊销 |
| 会话 | 7 个活跃会话 | 没有强制下线 / 禁用能力，泄露后只能等 7 天过期或手改 `sessions.json` |

结论：

- **P0 不是「以后再说」的功能，而是当前就应修的安全边界**：Token 权限、账号禁用 / 角色、注册开关、审计骨架、模型校验。
- **P1 值得尽快做**，但保持「最小」：一个实例管理页面即可，不做花哨的 RBAC 与图表。
- **P2 的 Agent 策略**建议在出现以下任一信号时启动：默认工作区之外的第二个工作区开始有活跃成员；成员开始自行创建 Token；需要在某个工作区放开 `run_command` / `write_file` 审批。
- **P3 全部暂缓**，等真实需求触发。

## 10. 证据与来源

### 10.1 联网来源（访问日期 2026-12-26）

**项目管理 / 协作平台**

- Atlassian：What are the different types of admin roles —— <https://support.atlassian.com/user-management/docs/what-are-the-different-types-of-admin-roles>（已抓取正文）
- Atlassian：Rovo agent permissions and governance —— <https://support.atlassian.com/rovo/docs/rovo-agent-permissions-and-governance/>（页面可访问，细节结合官方搜索摘要）
- Atlassian：Manage agents in your organization —— <https://support.atlassian.com/organization-administration/docs/manage-agents-in-your-organization/>（页面可访问）
- Linear：Members and roles —— <https://linear.app/docs/members-roles>（已抓取正文）
- Linear：Agent platform —— <https://linear.app/docs/agents-in-linear> 与 <https://linear.app/docs/agents-in-linear.md>（已抓取）
- Linear：Linear Agent —— <https://linear.app/docs/linear-agent>（搜索摘要）
- GitHub：Roles in an organization —— <https://docs.github.com/en/organizations/managing-peoples-access-to-your-organization-with-roles/roles-in-an-organization>（已抓取）
- GitHub：Reviewing the audit log for your organization —— <https://docs.github.com/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/reviewing-the-audit-log-for-your-organization>（官方文档链接）
- GitHub：Managing Copilot in the cloud for your enterprise or organization —— <https://docs.github.com/copilot/concepts/agents/coding-agent/managing-access>（已抓取）
- GitHub：Configuring an MCP server allowlist for your enterprise —— <https://docs.github.com/copilot/how-tos/administer-copilot/manage-mcp-usage/configure-enterprise-allowlist>（搜索摘要）
- GitHub：Enterprise managed settings —— <https://docs.github.com/copilot/reference/enterprise-administrators/enterprise-managed-settings>（搜索摘要，`allowedMcpServers` / `deniedMcpServers`）
- Asana：Explore Admin Console —— <https://asana.com/features/admin-security/admin-console>（搜索摘要）
- Asana：SCIM provisioning / advanced role assignment —— <https://help.asana.com/s/article/provisioning-and-deprovisioning-users-with-scim>、<https://help.asana.com/s/article/advanced-setup-assigning-asana-roles-with-scim>（搜索摘要；帮助中心页面直接抓取返回 JS 外壳）
- Asana：What are the different admin roles in Asana —— <https://help.asana.com/s/article/what-are-the-different-admin-roles-in-asana>（抓取失败，仅搜索摘要：super admin 与 admin 分层，super admin 独占域导出、SCIM 设置、任命 super admin）

**AI / 自动化平台**

- n8n：Manage users and access —— <https://docs.n8n.io/administer/manage-users-and-access/>（已抓取）
- n8n：Understand instance roles —— <https://docs.n8n.io/administer/manage-users-and-access/set-permissions-and-roles-rbac/understand-instance-roles.md>（已抓取）
- Dify：Manage Members（Cloud）—— <https://docs.dify.ai/en/cloud/use-dify/workspace/team-members-management>（已抓取）
- Dify：Model Providers —— <https://docs.dify.ai/en/guides/model-configuration/model-providers>（搜索摘要）
- Dify Enterprise：Member Management —— <https://enterprise-docs.dify.ai/en/2.6.x/administer/members-management>（已抓取）、<https://enterprise-docs.dify.ai/en/3.9.x/administer/members-management>（搜索摘要）
- OpenAI：Managing members in an API organization —— <https://help.openai.com/en/articles/4936812-managing-members-in-an-api-organization>（已抓取）
- OpenAI：Admin API —— <https://developers.openai.com/api/reference/resources/admin/subresources/organization/>；Managing admin keys —— <https://help.openai.com/en/articles/20001407-managing-admin-keys-in-admin-console>（官方链接）
- Anthropic / Claude Console：Roles and permissions —— <https://support.anthropic.com/articles/10186004-api-console-roles-and-permissions>（搜索摘要；正文与官方 API 文档一致：Organization Admins 自动获得 Workspace Admin，Billing 角色可看成本 / 用量 / 限额）
- Anthropic：Administering Claude —— <https://docs.anthropic.com/docs/en/manage-claude/administering-claude>（抓取结果被产品导航占据，未取得正文；组织 / 工作区角色与成员说明以 support 文章与 API 文档为准）
- Anthropic：Workspaces —— <https://docs.anthropic.com/en/build-with-claude/workspaces>；Admin API —— <https://docs.anthropic.com/en/api/administration-api>（搜索摘要）
- Cursor：Dashboard —— <https://cursor.com/docs/account/teams/dashboard>；Members, roles, and seat types —— <https://cursor.com/docs/account/teams/members>；Enterprise —— <https://cursor.com/docs/enterprise>（多次抓取超时，依据官方搜索摘要）
- Microsoft Foundry governance（原 Control Plane）—— <https://learn.microsoft.com/en-us/azure/foundry/control-plane/overview>（已抓取）
- Microsoft Agent 365：Agent Registry overview —— <https://learn.microsoft.com/en-us/microsoft-agent-365/admin/agent-registry-overview>（已抓取）
- Microsoft Agent 365：Governance and lifecycle actions for agents —— <https://learn.microsoft.com/en-us/microsoft-agent-365/admin/agent-actions>（已抓取）

### 10.2 仓库文件与代码位置（当前工作区，2026-12-26）

| 主题 | 位置 |
| --- | --- |
| 账号 / 会话 / 注册 / 用户列表 | `server/auth.ts:21,25,182,253` |
| 工作区注册表、自动加入、添加成员、创建 | `server/workspaces.ts:26,171,184,192,212` |
| Agent Token 模型、scope、创建 / 吊销 / 解析 | `server/agents.ts:16-24,76-95,105,151` |
| GraphQL 检查点（users / agents / Token / 成员 / runAgent / agentRuns） | `server/graphql/resolvers.ts:151,159,283,291,317,354,369,549,678` |
| GraphQL Schema 中 User / Agent / WorkspaceSummary / Agent 相关定义 | `server/graphql/schema.ts:115-145,203-207,550-830` |
| 内置角色模板、模型优先级 | `server/agent/config.ts:13,71,80-230,240,257` |
| 模型配置加载与摘要 | `server/agent/modelConfig.ts:28,39,218,318` |
| 工具审批 | `server/agent/approval.ts:11-43` |
| Task.team 覆盖与 actor 名 | `server/agent/team.ts:34-64` |
| 运行记录 | `server/agent/runs.ts:13-45,123` |
| 前端设置分区 | `src/components/settings/registry.ts`；`src/components/settings/WorkspacesSection.tsx`；`src/components/settings/AgentTokensSection.tsx` |
| 前端路由 | `src/router.tsx:59,67,82` |
| 工作区隔离边界（默认工作区自动开放） | `.agentworkingplane/Stage/step8-workspace-isolation.md` §4.1 |
| 部署与私有数据目录 | `.agentworkingplane/Stage/deployment.md` |
| 现有 Research 报告格式参考 | `.agentworkingplane/Research/research-web-local-file-access.md`、`.agentworkingplane/Research/research-typescript-ai-agent-frameworks.md` |

### 10.3 本机实例数据快照（用于第 9 节）

读取自 `~/.agentworking-plane/`（只读检查，未修改任何运行时文件）：`accounts.json` 3 个账号；`workspaces.json` 2 个工作区（默认工作区 3 成员、另一工作区 1 成员）；`agents.json` 2 个 Token（均为全部 7 个 scope）；`sessions.json` 7 个会话。

## 11. 待验证事项与需要拍板的问题

### 11.1 需要产品 / 负责人拍板

1. **谁来当 Instance Owner？** 建议用显式 bootstrap（环境变量或一次性命令）指定至少 2 名实例所有者（例如 `math4mad` + 另一名成员），而不是隐式取「第一个账号」。请确认人选与 bootstrap 方式。
2. **Member 是否允许创建 Agent Token？** 本报告建议 P0 起仅工作区 owner（P2 可考虑工作区 admin），个人自动化需求走「由 owner 创建、名称注明归属」或另设个人 PAT（P3）。请确认是否接受收紧现有行为。
3. **移除工作区成员时，其创建的 Agent Token 如何处理？** 建议不自动全删，转为「待 owner 复核」（暂停使用 / 可一键吊销）；另一选项是自动吊销（更安全但可能打断仍在运行的自动化）。请确认取向。
4. **默认工作区是否继续对所有注册用户自动开放？** Step 8 已记录该边界。P0 提供开关且默认保持现状；是否要在本阶段就改为邀请制？
5. **工作区是否引入 `Workspace Admin` 角色，以及是否允许 Instance Owner 应急管理任意工作区成员？** 本报告建议 P2 再决定前者，后者保留为应急能力（写审计）。
6. **`Task.team.assignee` 显示名**：是否允许与人类成员同名？建议禁止或强制显示 Agent 标识，请确认。
7. **实例管理员是否可在默认不读私有内容的前提下参与工作区级管理**（如仅能吊销 Token、移除成员）？本报告建议可以（应急止血），但不可读取正文。

### 11.2 需要技术验证

1. **多实例并发写**：`deployment.md` 要求 `~/.agentworking-plane/` 在多实例间共享，而现有 `enqueue` 是进程内串行队列。需验证当前实际部署是单实例还是多实例；若多实例，管理台写入（账号、工作区、Token、审计）需要跨进程文件锁或迁移到 SQLite / 数据库，属于 P1 的前置技术风险。
2. **`model-config.txt` 与可用模型清单**：`getModelConfigSummary` 目前只返回默认模型与来源；要做「工作区 allowlist」需确认 `${baseUrl}/models` 探测结果是否足够稳定，以及 `Task.team.modelId` 的合法 provider 集合从哪里取得（当前 `PROVIDER_BY_BASE_URL` 只有两个 openai 兼容端点）。
3. **Agent 运行触发权限**：`runAgent` 目前只要求 `TASKS_WRITE` + `ACTIVITY_WRITE`，是否需要限制为「仅工作区 owner / 指定角色」或加工作区级速率 / token 配额？需结合真实使用确认。
4. **工具审批语义**：当前 `isToolApproved` 是同步判断、未批准即抛错；P2 的「工作区显式放行 + 角色子集」可直接复用；P3 的交互式挂起需要把运行时改为可暂停状态机，需单独做技术评估。
5. **运行记录保留期**：`agent-runs.json` 最多 200 条（`server/agent/runs.ts:45`），`mastra.db` 的 retention 未在本次调研中确认；若 P2 要做可信的用量看板，需确认是否先扩存储或采用增量统计。
6. **会话强制下线实现**：现有 `sessions.json` 可按 `userId` 删除会话；需确认禁用账号是否同时删除会话与所有派生 Token 会话态（目前 Token 无状态，需要额外状态字段或删除记录）。
7. **管理台路由形态**：放在设置面板新增分组（`SETTINGS_SECTIONS` + `SETTINGS_GROUPS` 增加 admin 组）还是新增 `/admin` 路由（`src/router.tsx`）？需在 P1 计划阶段结合现有设置面板布局确认，不改变本文结论。
8. **部分联网来源的细节**：Asana、Cursor、Anthropic 的若干页面未能取得完整正文（见 10.1 标注），细节以官方页面最新内容为准；若需引用具体条款，建议后续用可访问网络环境再核对一次。

---

**总结**：本 app 有必要引入管理能力，但应做「最小实例治理 + 工作区自治 + Agent Fleet 控制面」，而不是「超级管理员 / God-mode 后台」。当前最紧迫的是 P0 安全边界（Token 权限、账号禁用与角色、注册开关、审计骨架、模型校验），随后是 P1 的最小实例管理台，再按规模推进 P2 的工作区策略与 Agent Fleet 治理。本报告仅为调研，未改任何代码；下一步（P0 方案细化或实施）等待确认后再进行。
