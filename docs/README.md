# 项目文档

本目录只存放**项目文档**（架构、Agent 接入、使用说明等），随站点构建发布为稳定 Markdown 直链：

- Canonical site：<https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/>
- 仓库：<https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo>

## 文档索引

- [项目主页](https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/)
- [本地 CLI daemon（MVP）](./local-cli-daemon.md) — `wp_daemon_...` Token、`pi` / `opencode` 本地运行、项目仓库绑定、独立 git worktree、流式事件、Memo/Submission 与 review 流转
- [Asana P1 吸纳（feature/Asana）](./asana-p1.md) — Portfolio 组合视图、Goals/OKR、自定义 Dashboard、Approvals/Proofing、跨项目依赖与 Gantt、Tables/Records、Automations AI 步骤、AI Meetings、Recurring Tasks 与 Rules 构建器
- [Asana P0 吸纳（feature/Asana）](./asana-p0.md) — Home/My Tasks 周视图与最近分配/自动分区、可行动 Inbox、Workload/Capacity、模板画廊、Status Update 草稿、Forms 增强与统一 View Switcher/页签收敛 — 站点首页（落地页、界面预览、快速开始）
- [工作流图解](https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/workflow.html) — 静态 HTML + SVG：核心闭环、Task Card、Proposals 三分区、Agent Team 流水线、Agent Token 与 MCP、三张对照表
- [Agent 入口索引 `llms.txt`](./../llms.txt) — 给外部 Agent 的入口：核心概念、常用工作流、约束与站点 Markdown 直链
- [架构总览](./architecture.md) — B/S 拓扑、GraphQL API、数据模型与存储、多用户与工作区隔离、实时同步、Agent Runtime、MCP 通道、部署
- [模型调用用量账本](./usage-ledger.md) — 每次模型调用的元数据账本、定价表与费用估算、保留策略、GraphQL/MCP 查询与「设置 → 用量与成本」视图
- [Agent 运行生命周期与可观测性](./agent-run-lifecycle.md) — 统一状态机与迁移记录、事件 seq/重连重放、Trace 截断与保留、失败分类与脱敏、运行列表/重试 API、重启孤儿清理与「Runs 运行」面板
- [专家与助手（Assistant）](./expert-assistants.md) — 工作区持久化专家配置、安全收窄边界（模型 allowlist / 工具白名单 / 审批策略）、权限与审计、运行时 `expertId` 合并、6 个静态助手市场模板、模型静态检查与「设置 → 专家与助手」/ Chat 专家选择
- [专家与工作区长期记忆及规则](./agent-memory.md) — 工作区共享 / 专家私有 Notes（Background / Lessons / Done / 常驻规则）、来源 provenance、规则分层与预算截断、`read_memory` / `search_memory` 工具、Done 自动追加、权限矩阵、GraphQL/MCP 与「设置 → 记忆与规则」
- [上下文链接、引用与反链体系](./context-links.md) — 全实体稳定 `workingplane://` URI 与 Web 深链、6 种链接类型、正文/字段自动提取与 `context-links.json` 可重建索引、出链/反链 GraphQL/MCP 与权限过滤、悬空链接治理、ContextMap 关系、Agent 一跳相关对象（预算截断）与前端引用/反链面板
- [任务讨论与 @提及（Task Comments，Plane P0）](./task-comments.md) — 任务级评论线程与 Memo / Submission / Review / Acceptance 的边界、`task-comments.json` 存储与一层回复/软删除/乐观锁/游标分页、GraphQL 查询/变更/`taskCommentChanged` 订阅、MCP 工具与 Scope、@提及解析与可见性过滤、自动订阅与 `comment_created / comment_mention` 通知、Inbox「提及我的」、讨论区 UI 与隐私/审计
- [出站 Webhook v2（Plane P0-2）](./webhooks.md) — 工作区级 Webhook 端点（一次性 secret / 轮换 / 测试）、dot-notation 事件目录与标准 payload envelope、`X-WP-Delivery / X-WP-Event / X-WP-Signature` HMAC-SHA256 验签、事件 / 项目 / `TaskViewFilters` 过滤、投递日志与分页、指数退避重试与禁用不排队、手动重放（同 event_id 新 delivery id）、旧 `WORKING_PLANE_TASK_HOOK_URLS` 兼容、GraphQL/MCP 与权限审计、环境变量
- [项目周期 Cycle（Plane P1-1a）](./cycles.md) — `<dataDir>/cycles.json` 模型、日期/状态/负责人校验、`Task.cycleId` 同项目唯一归属、实时进度派生与 private 可见性过滤、完成周期保留或迁移未完成任务、删除解绑、GraphQL/MCP 与 `cycle.*` 审计
- [项目分支与回滚（Project Branch / Merge / Rollback）设计草稿](./project-branches.md) — **设计草稿 + 阶段 1 分支容器 + 阶段 2 合并/回滚主干 + 阶段 3 精细控制 + 阶段 4 深度集成均已实现（feature/project-branch 分支）**：分支作为项目级隔离工作区，`Project(kind=branch, parentProjectId, baseRevision)` / `ProjectRevision` 快照 / `MergeRequest` + `MergeRecord` / `RollbackRecord`；分支类型与生命周期、稳定 `workingplane://` URI 与回链、三方合并（任务/字段/证据 append-only/冲突/cherry-pick）、回滚（abandon / revert_merge / revert_task/field / restore_snapshot）、Human 审批与 Agent 治理、审计/事件/通知、UI 布局、MVP 阶段 0–4 与待拍板问题
- [项目交付模块 Module（Plane P1-1b）](./modules.md) — `<dataDir>/modules.json` 模型、项目内标题唯一、负责人/成员/日期/状态校验、`Task.moduleIds` 多模块同项目归属与删除解绑、实时进度与 private 可见性过滤、GraphQL/MCP、项目「模块」页签 UI 与 SavedView `cycleId/moduleId` 筛选/分组、`module.*` 审计
- [任务类型、项目自定义字段与可选估算（Plane P1-2a/b）](./custom-fields.md) — `task-types.json` / `project-custom-fields.json` 模型、项目内唯一名称、默认类型、8 种字段类型校验、`Task.typeId` / `Task.customFields`、默认值回填与必填校验（create / update / batch / Agent Token）、旧任务兼容、换项目清空、private 可见性、GraphQL/MCP 与 `task_type.* / custom_field.*` 审计；前端 TaskFormDialog/TaskDetail/TaskRow/看板动态字段与 Overview 配置区；可选 `estimateSystem(none|points|categories|time)` 默认关闭、`Task.estimate`、`updateProjectEstimateSystem` 与 `project.estimate_system_updated` 审计
- [可复用 Skills 库与 Expert 绑定（Plane P1-3a）](./skills.md) — `skills.json` 模型、工作区/项目级 Skill、名称唯一与 Markdown instructions、owner/admin 与 WORKSPACE_WRITE Agent 写入权限、成员只读、乐观锁与 `skill.*` 审计、`Expert.skillIds[]` 绑定校验与删除清理、运行时注入顺序（基础角色/Expert Job → Skills → guidance → Memory）、运行记录 `skillIds/skillVersions`、GraphQL/MCP 与测试
- [Agent 活动流 / Needs Input、触发增强与月度预算（Plane P1-3b）](./agent-activity-budgets.md) — `activityType(thought|action|response|elicitation|error)` / `message`、`agentRunEvents(afterSeq)` 重放、`requestAgentInput / submitAgentInput` Needs Input 续跑与侧边栏活动流；Automation `comment_mention / assigned_to_agent` 触发、Agent 防循环与审计；Expert / Agent Token 月度 token/费用软上限（usage ledger `expertId/agentId`、80% 告警 / 100% 阻断、Inbox `agent_budget_alert`、`agent_budget.*` 审计）；MCP connector `credentialPolicy(none|expert|trigger_user)` 与 `credentialEnvVar` 最小凭据策略
- [Documents 增强：版本 diff/恢复、导出与公开只读页（Plane P2-1a/b）](./documents-advanced.md) — 行级 LCS diff、恢复历史版本、Markdown/安全 HTML 导出、文档级公开 token（脱敏/限流/404 统一/访问计数/审计/UI/MCP）
- [轻量 Initiative（Plane P2-3a）](./initiatives.md) — initiatives.json 跨项目目标模型、单层父级/项目/负责人/日期校验、乐观锁、GraphQL/MCP、项目可见性过滤与审计
- [通知偏好中心与 SMTP 邮件摘要通知（Plane P2-4a）](./notification-email.md) — 用户偏好（email 默认关闭/地址/摘要间隔/静音 kind）、outbox 聚合摘要（仅摘要+链接）、SMTP 环境变量配置、退避失败处理、GraphQL 与测试
- [审计日志外部转发（Plane P2-6b）](./audit-forwarding.md) — 工作区转发配置、游标、事件过滤、脱敏 HMAC 投递、指数退避与 dead-letter、投递日志、owner/admin GraphQL 与审计
- [敏感数据只读扫描 MVP（Plane P2-6a）](./sensitive-data-scan.md) — 规则清单、只读扫描范围（任务/评论/文档/引用/记忆/Memo/Review）、脱敏预览与哈希（不落原文）、allowlist、owner/admin GraphQL 与审计
- [交互便捷性：Copy as Agent prompt、本地草稿与快捷键帮助（Plane P2-8a）](./interaction-convenience.md) — `taskAgentPrompt` 纯函数/GraphQL/MCP、TaskDetail 复制为 Agent prompt、TaskForm localStorage 草稿恢复/放弃、`?` 快捷键帮助弹层
- [阶段 0 指标可观测与压测基线（Plane P2-7a）](./observability-metrics.md) — 进程内 counter/gauge/histogram、resolver 慢查询日志、写队列/PubSub/WS/后台 tick、`/metrics`、`pnpm stress:seed` / `stress:baseline`
- [审计日志项目维度过滤、CSV / JSON 导出与读取审计（Plane P1-6b）](./audit-log.md) — `AuditEvent.projectId?` 自动推导与旧日志兼容；`workspaceAuditLog / instanceAuditLog` 支持 projectId / action 通配 / actor / target / 时间范围；`exportAuditLog(csv|json, filter)` 仅 owner/admin、脱敏（Token/secret/password/Bearer/Cookie）、无 metadata、CSV 防公式注入、上限 10000；读取 / 导出写入 `audit_log.read / exported`；MCP Human-only
- [项目级角色、访客权限与权限矩阵（Plane P1-6a）](./project-roles.md) — `project-members.json` 模型、`admin/contributor/commenter/guest` 角色与工作区 owner/admin 继承 / legacy 回退 / guest 作用域隔离、集中领域能力矩阵（任务写/评论/评审/验收/内容/SavedView/成员管理）、private 可见性叠加、Agent scope/项目范围叠加、GraphQL/MCP `projectMembers / setProjectMember / removeProjectMember`（Human-only）与 `project_member.*` 审计
- [轻量 Time Tracking / Worklog（Plane P1-5b）](./time-tracking.md) — 项目 `timeTrackingEnabled` 开关（默认关闭）、`worklogs.json` 的 Worklog / ActiveTimer、`Task.trackedMinutes` 实时派生、手工补录/编辑（乐观锁）/删除、每用户唯一 Timer start/stop/cancel、可见性与权限（本人或 owner/admin）、筛选/报表/CSV 导出（防公式注入）、GraphQL/MCP 与 `worklog.*` 审计
- [外部 Intake Form：token / 公开提交端点与 Triage 联动（Plane P1-5a）](./intake-forms.md) — `intake-forms.json` 模型、owner/admin 管理 token 与字段定义（text/textarea/email/select/checkbox/number）、公开 `GET/POST /intake/<token>`（HTML/JSON、脱敏、404 统一）、提交创建 `origin=form` 任务并按 `triageEnabled` / Triage 规则进入 pending、限流 429 / 体积 413 / 蜜罐 / 可选 Turnstile、Inbox `intake_form_submitted` 通知、GraphQL/MCP（Human-only）与 `intake_form.*` 审计
- [配置即代码：项目配置包 YAML / JSON 导出导入（Plane P1-4）](./project-config.md) — `workingplane.yaml` / JSON 结构（项目元信息 / workflow 状态展示 / SavedView / Triage / Automation（不含 secret）/ guidance / Expert / Skill / 模板 / starter tasks）；`exportProjectConfig` 与 `importProjectConfig(dryRun, conflictPolicy skip|merge|overwrite)`；敏感字段拒绝、引用校验、webhook Automation 跳过警告、幂等与不覆盖运行时任务；仅 Human owner/admin 导入、`project_config.*` 审计；MCP 与 `scripts/project-config.mjs` CLI
- [只读分享链接（Project / SavedView，Plane P0-3a）](./share-links.md) — `share-links.json` 模型、token 轮换 / 撤销 / 过期、`GET /share/<token>` 脱敏只读 HTML（Board/List）/ JSON / CSV / Markdown 导出、private 任务与敏感字段排除、统一 404 防枚举、按 IP 限流、安全响应头 / CSP、访问计数与 `share_link.*` 审计、GraphQL/MCP 管理 API
- [Linear P1 吸纳](./linear-p1.md) — Triage 分诊与规则、通用任务关系与父子自动规则、Automations、命令面板/全局搜索/批量操作、Agent guidance 与 MCP connectors、Insights、Documents 知识库、远程只读 MCP 与作用域 Token、Submission 代码关联与 Review 队列
- [RAG 知识检索（LightRAG）](./rag.md) — 工作区共享知识源（Documents / Research / Stage / Memo / Task / Proposal）同步到 LightRAG、`rag-index.json` 映射、语义检索与 `workingplane://` 引用溯源、本地关键词回退、`ragStatus / ragSearch / ragSync`、MCP 工具、Agent `search_knowledge` 工具与项目页「知识检索」页签
- [站内固定内容 `/content` 与 Markdown 上下文拷贝](./content.md) — `/content` / `/content/<kind>/<id>` 固定 Markdown 内容、按当前服务器地址动态拼接链接、References 网页抓取（HTML → Markdown 快照，`ReferenceContent/<id>.md`）、`clipReference` / `ClipReference`、复制上下文（Markdown）与权限边界
- [Markdown 轻量块级信息呈现（infographic blocks）](./markdown-infographic.md) — 在 `MarkdownView` 中用围栏代码块 info string 渲染 `stats / cards / callout / progress` 四类块级信息；零新依赖、主题令牌 + lucide 图标、无 raw HTML、格式错误回退普通代码块
- [Markdown 浏览增强：全屏、阅读列与样式预设](./markdown-viewer.md) — Markdown 阅读弹窗（BodyDialog / 本地 md 文件预览）全屏切换与 Esc 行为、居中阅读列、设置 → Markdown 样式三套预设（紧凑 / 舒适阅读 / T3 阅读）令牌表、T3 Code 0.1.18 弹窗与排版调研结论
- [许可证扫描与合规记录](./license-compliance.md) — 外部建议检查清单执行结果、`pnpm licenses list` 生产/全量依赖许可证扫描、GPL/AGPL 检查、兼容性结论与待确认手动项
- [压力测试计划](./stress-test-plan.md) — 外部评测建议的压测计划（仅落盘、尚未执行）：验证边界、真实负载画像（Agent 池外部 provider 并发为首要瓶颈嫌疑）、外部 mock provider 故障注入与 S5 观察项、先可观测指标、数据集/负载模型、S0–S9 场景、判定口径、P0–P5 执行阶段、瓶颈演进触发条件与安全隔离
- [任务垃圾箱（Task Trash）](./task-trash.md) — 删除任务改为移入垃圾箱（保留协作记录 / KDEC / worklogs），保留天数工作区设置（1–365 天，默认 30，动态到期）、恢复 / 永久删除 / 到期自动清理、GraphQL/MCP API 与 `/trash` 页面
- [关键决策证据卡（KDEC）](./key-decision-evidence.md) — 关键决策证据（决策/声明 + 双类锚点 + 不确定性 + 验证问题），`decision-evidence.json`、GraphQL/MCP API、运行时锚点与默认后处理提取（不存 CoT、不阻断 run）、TaskAgentPanel / RunsPanel / TaskAcceptancePanel Review Packet、Phase 0 离线脚本与边界
- [Agent 接入指南](./agent-guide.md) — Agent API Token 与 Scope、两条 MCP 通道、推荐工作流、多模型配置（config.yml / config.yaml）、错误处理、URI 与安全约定
- [README](./../README.md) — 特性、快速开始、生产构建与运行、Apollo MCP Server、文档索引
- [TypeDoc API 文档](https://math4mad.github.io/Tiny-Agentic-Working-Plane-Apollo/api/index.html) — 由 `src/` 源码生成的 API 参考（`docs/api/` 为生成物，不入库）

## 仓库内的补充文档（GitHub 查看）

- [mcp/README.md](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/mcp/README.md) — Apollo MCP Server 配置、工具清单、Scope 权限与安全限制
- [mcp/schema.graphql](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/mcp/schema.graphql) — 完整 GraphQL SDL（由 `server/graphql/schema.ts` 生成）
- [skills/working-plane/SKILL.md](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/skills/working-plane/SKILL.md) — 可复制给外部 Agent 的 Skill 文件
- [部署指南](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/blob/main/.agentworkingplane/Stage/deployment.md) — 单端口部署、环境变量、Docker、Nginx、Redis PubSub 多实例
- [Stage 阶段报告](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/tree/main/.agentworkingplane/Stage) — 各 Step 的实现与评估记录
- [Research 调研报告](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/tree/main/.agentworkingplane/Research) — 调研与选型报告

## 目录约定

- `docs/` 仅用于项目文档，构建站点时 `docs/*.md` 会复制到 `site/dist/docs/`，`README.md` 复制到 `site/dist/README.md`，根目录 `llms.txt` 复制到 `site/dist/llms.txt`。
- Stage 阶段报告统一存放在 [`.agentworkingplane/Stage/`](https://github.com/math4mad/Tiny-Agentic-Working-Plane-Apollo/tree/main/.agentworkingplane/Stage)（工作区数据目录内的 `Stage/*.md` 也会被应用读取）。
- Research 调研报告存放在工作区数据目录的 `.agentworkingplane/Research/`，或作为项目 `research` 附件管理。
- TypeDoc 生成物位于 `docs/api/`，不入库；站点构建（`pnpm site:build`）自动生成并复制到 `site/dist/api/`。
