# Dify 应用功能调研报告：与本应用（Working Plane Apollo B/S）的差异及可吸纳建议

> 日期：2026-12-28
> 对应任务：`251e486e-cec7-47cf-b6d8-3f71a37307ce`（对 Dify app 做调查）
> 任务 URI：`workingplane://workspace/310e6364-adac-4dcd-99f7-55a5a5def29b/task/251e486e-cec7-47cf-b6d8-3f71a37307ce`
> 调研对象：Dify（LangGenius 开源 LLM 应用开发平台）官方中文文档 <https://docs.dify.ai/zh/cloud/use-dify/getting-started/introduction>、定价页 <https://dify.ai/pricing>，以及本机源码副本 `/Users/mac/Programming/Temp/dify`（v1.18.0，commit `dca4024e5777f44a8cc4937f898483c11ecbd62d`，2026-10-30）
> 目的：调查 Dify 的功能全景，阐明与本应用 **Working Plane（Apollo B/S 重构版）** 的差别，并给出可吸纳项与优先级建议
> 调研方式：官方文档站 `llms.txt` 索引 + 中文页面 `.md` 直链抓取（38 篇核心页面，本地缓存核对）；定价页 HTML 抓取；本地源码只读检查（docker-compose、pyproject/package.json、controllers、core、dify-agent/dify-agent-runtime、cli、skills 等）；未记录任何密钥或登录凭据
> 说明：任务备注要求使用 `mcp-safari` 访问网页，但本会话工具集中没有 mcp-safari（也未配置 Safari MCP），因此改用 `curl` 直接抓取 docs.dify.ai 的 Markdown 文档与官方索引作为等价只读取证，并用本地源码交叉验证。

---

## 1. 结论摘要

1. **Dify 是「LLM 应用构建与运行平台」（AI application / agentic workflow platform），不是任务协作或项目管理工具**。核心对象是 Workspace → App（Workflow / Chatflow / Chatbot / Agent / Text Generator）→ Knowledge Base / Integration / Team / Billing；用户在 Studio 可视化画布上编排节点，发布成 Web App、嵌入组件、Service API、MCP 服务器或工作流工具。
2. **Dify 的最大能力面是四件事**：① 可视化 Agentic 工作流编排（串行/并行、条件分支、迭代/循环、代码、模板、HTTP 请求、工具、Agent、知识检索、人工介入、触发器、错误处理、Snippet 复用）；② 两代知识库与 RAG 流水线（Agent 知识库 + 经典知识库 + 知识流水线 + 外部知识库 API）；③ 模型/工具/数据源/触发器的插件化集成与 Marketplace；④ 发布 + LLMOps 闭环（Web/API/MCP/嵌入、日志、仪表盘、标注回复、Langfuse/LangSmith/OTel 等追踪集成）。
3. **Dify 的 Agent（v1.18 的「新 Agent」）是「AI 员工」模型**：能力 = 提示词 + 模型 + Skills（`SKILL.md` 包）+ 文件 + 工具 + 知识检索；每个 Dify Agent 拥有独立沙箱（20 GB 存储，可运行命令、安装程序、读写文件），可构建一次后两种用法（独立聊天应用 / 工作流 Agent 节点）；也能通过 **A2A** 连接外部 Agent。这比本应用当前「角色模板 + Mastra 固定流水线 + Expert 收窄」更接近开放式自治 Agent。
4. **Dify 工作空间/权限/计费是 SaaS + 开源自部署双轨**：Cloud 分为 Sandbox / Professional（$590/工作空间/年）/ Team（$1590/工作空间/年）/ Enterprise（定制）；内置角色 owner / admin / editor / normal（& 知识库级权限）；多工作空间、自定义角色、SSO、审计日志等属 Enterprise。开源许可证是 **修改版 Apache 2.0**：明确限制未经授权用 Dify 源码运营多租户（一个 workspace = 一个 tenant）服务，且不得移除前端 LOGO/版权。
5. **技术架构（源码实测）**：Python/Flask API + Celery Worker/Beat + PostgreSQL/Redis；Next.js 16/React 19 前端；独立服务 `dify-sandbox`、`plugin_daemon`、`knowledge_fs` 系列 worker、`agent_backend`、`ssrf_proxy`、nginx；支持 Weaviate/Qdrant/Milvus/PGVector/Elasticsearch 等十余种向量库；`graphon` 工作流引擎库；`dify-agent`（Pydantic AI）+ `dify-agent-runtime`（Go，`shellctl`/tmux PTY 任务）；CLI `difyctl` 与 Node/PHP SDK；仓库约 15,805 个受控文件、API 1643 个测试文件、246 个数据库迁移。
6. **与本应用 Working Plane 的根本差别**：
   - Dify = **造 Agent 应用并对外交付**（输入输出、知识库、模型、发布渠道）；Working Plane = **Human + Agent 一起做事的协作平面**（Task Card、Proposal、Memo/Submission/Review、验收、Inbox、专家、记忆、上下文链接、Research/Stage）。
   - Dify 没有任务卡/提案/认领/评审验收/负责人/依赖/里程碑/项目健康等协作对象；Working Plane 没有可视化工作流画布、RAG 知识库流水线、应用发布渠道、插件市场与独立 Agent 沙箱。
   - 二者在「工作空间、模型集中服务端、多角色 Agent、MCP、人类介入、版本/审计、用量账本」上有大量可对话语言。
7. **最值得本应用吸纳的优先项（仅建议，待 Human 同意）**：
   - **P0**：① 把固定 Team 流水线升级为声明式工作流编排（先做线性/条件分支/并行的可视只读 + 最小配置）；② Human-in-the-loop 结构化表单节点，复用现有 `waiting_input` + Inbox + Review/Acceptance；③ 基于现有 Documents/Research/Stage/Memo 的 RAG 知识检索与引用溯源（含检索测试）；④ 版本化 + 应用包导入导出（草稿/发布/历史/恢复、YAML/包，剔除密钥）；⑤ 项目/工作流级可观测仪表盘与 Trace（复用现有 usage ledger / agent runs / trace）。
   - **P1**：Expert/Agent 打包与沙箱能力（与 backlog「按工作区沙箱」合并，不重复建）；工具调用配额；A2A 外部 Agent 接入；批处理运行与结果管理；标注回复/金标答案快路径；A2A/MCP 发布为按专家/流程的独立端点；协作文档/画布评论与 @ 提及；模板/专家市场扩展。
   - **P2**：插件化集成架构（进程外 plugin daemon）、TTS/STT/内容审核等应用工具箱、多租户计费与 SSO/自定义角色、Marketplace 式生态——成本高且偏离本应用定位，按需再评估。
8. **合规提醒**：Dify 为修改版 Apache 2.0，存在多租户限制与前端品牌保留条款；本应用可借鉴其**概念与交互范式**，不应直接复制其代码/前端资源/LOGO 用于多租户服务。

---

## 2. 调研对象与方法

### 2.1 Dify 版本与形态

| 维度 | 事实 | 证据 |
| --- | --- | --- |
| 产品定位 | 开源 LLM 应用开发平台：Workflow、模型支持、Prompt IDE、RAG Pipeline、Agent、LLMOps、Backend-as-a-Service | 本地 `README.md`；docs `key-concepts.md` |
| 版本 | `1.18.0` | `api/pyproject.toml`、`web/package.json`、docker 镜像标签 `langgenius/dify-api:1.18.0` 等 |
| 交付形态 | Dify Cloud、Self-host Community Edition（Docker Compose）、Dify Enterprise | `README.md`、docs `publish`、定价页 |
| 许可证 | 修改版 Apache 2.0：多租户服务需商业授权；前端不得移除 LOGO/版权；外观专利保护 | `LICENSE` |
| 源码规模 | 15,805 个 tracked 文件；`web/` 8,508、`api/` 4,886、`packages/` 1,290、`dify-agent/` 256、`cli/` 233、`e2e/` 167 | `git ls-files` 统计 |
| 文档规模 | 英文 Cloud 341 页 + Self-Host 126 页；中文 Cloud 341 页（索引文件） | `docs.dify.ai/llms.txt`、`_llms/zh/cloud.txt` |

### 2.2 实际访问的文档页面（2026-12-28）

通过 `https://docs.dify.ai/zh/...md` 直链抓取的 38 篇核心页面（均缓存到本地临时目录逐一核对）：

- 入门/概念：`getting-started/introduction`、`learn/key-concepts`、`build/workflow-chatflow`、`build/orchestrate-node`、`build/version-control`、`build/workflow-collaboration`、`build/additional-features`、`build/goto-anything`、`build/predefined-error-handling-logic`
- 节点：`nodes/llm`、`nodes/agent`、`nodes/human-input`、`nodes/variable-assigner`、`nodes/trigger/overview`
- Agent：`build/new-agent/overview`、`build/new-agent/build`、`build/new-agent/external-agents`
- 知识库：`knowledge/overview`、`knowledge-base/overview`、`knowledge/create-knowledge/introduction`、`knowledge/knowledge-pipeline/readme`
- 发布/监控：`publish/README`、`publish/publish-mcp`、`publish/publish-to-marketplace`、`publish/webapp/workflow-webapp`、`monitor/analysis`、`monitor/logs`、`monitor/annotation-reply`
- 工作空间/集成：`workspace/readme`、`workspace/plugins`、`workspace/model-providers`、`workspace/tools`、`workspace/team-members-management`、`workspace/subscription-management`、`workspace/export-import-apps`
- 其他：`debug/history-and-logs`、`self-host/quick-start`（该页为空壳，自部署结论以 `docker/docker-compose.yaml` 源码为准）

### 2.3 本地源码只读检查范围

- 文档与许可：`README.md`、`LICENSE`、`AGENTS.md`、`docs/BACKEND_ARCHITECTURE.md`、`dify-agent/README.md`、`dify-agent-runtime/README.md`、`cli/README.md`、`docker/README.md`
- 部署拓扑：`docker/docker-compose.yaml`、`docker/envs/*`、`docker/docker-compose-template.yaml`
- 后端：`api/pyproject.toml`、`api/controllers/{console,service_api,web,openapi,mcp,trigger}`、`api/core/{workflow,nodes,mcp,trigger,knowledge_fs,plugin}`、`api/models/`、`api/migrations/versions/`、`api/services/`
- 前端与工程：`web/package.json`、`pnpm-workspace.yaml`（Next 16.4.3 / React 19.3.1 / Tailwind 4）、`packages/`、`sdks/`、`e2e/`、`skills/difyctl/`

### 2.4 局限

1. 没有 Dify Cloud 登录账号，未在浏览器里实际点击 Cloud Studio；产品行为以官方文档 + 自部署源码为准，UI 文案/细节可能与 Cloud 当前版本存在差异。
2. 文档中文页多处标注「由 AI 自动翻译」，与英文原版可能有细微偏差；关键结论尽量用源码或定价页交叉核对。
3. 未做性能压测、成本实测与大规模知识库效果评测；配额与定价以 2026-12-28 页面为准。
4. 未读取任何 `.env`/密钥/私有配置内容；源码检查全部只读。

---

## 3. Dify 功能全景

### 3.1 产品定位与核心对象模型

Dify 的官方定义是「开源 LLM 应用开发平台」，把 **AI workflow、RAG pipeline、Agent 能力、模型管理、可观测性** 合在一起，让团队从原型走到生产；所有能力都以 **Backend-as-a-Service** 的 API 暴露。其核心对象层级（docs `workspace`）：

```text
组织
└── 工作空间 Workspace（基础隔离单位：应用、知识库、成员、集成、账单）
    ├── 应用 Apps：Workflow / Chatflow / Chatbot / Agent / Text Generator
    ├── Agents：可复用的 Dify Agent（含沙箱、Skills、文件、工具、知识库）
    ├── 知识库 Knowledge：Agent 知识库 / 经典知识库 / 知识流水线 / 外部知识库
    ├── 成员与角色：owner / admin / editor / normal（知识库另有自身权限）
    └── 集成：模型供应商 / 工具 / 数据来源 / 触发器 / Agent 策略 / 自定义端点
```

- **工作空间**：一个账号在 Cloud 默认只能创建一个工作空间（可加入多个）；Enterprise 才支持多工作空间与跨工作空间共享凭据。
- **Dify DSL / 应用包**：应用被导出为 YAML（DSL）或 1.18+ 的 `.ifpkg` 应用包（含 DSL + 图标 + Agent 的 Skill/文件），用于分享、上架模板与跨实例迁移；不包含日志、知识库数据、凭据、历史版本等。
- **变量系统**：输入变量、节点输出变量、环境变量、会话变量（Chatflow 跨轮持久化）、系统变量（`sys.user_id / app_id / workflow_id / workflow_run_id / conversation_id / dialogue_count / timestamp`）。

### 3.2 应用类型与工作流引擎

**五种应用类型**（docs `key-concepts`、`workflow-chatflow`）：

| 类型 | 触发方式 | 说明 |
| --- | --- | --- |
| Workflow | 用户输入节点 / 触发器（定时、Webhook、插件集成事件） | 单轮任务、批处理、数据处理管道；结束于输出节点（可选） |
| Chatflow | 用户消息，每轮触发 | 工作流 + 对话层：会话变量、记忆、流式文本/图片/文件、直接回复节点（必需）、内容审核/TTS 等 |
| Chatbot（聊天助手） | 对话 | 基于同一工作流引擎的简化对话界面 |
| Agent | 对话 | 新一代 Agent 应用（见 3.3） |
| Text Generator | 单轮输入 | 简单提示词生成应用 |

**节点类型**（docs 节点目录 + `api/core/workflow/nodes` 源码目录核对）：

- 模型/逻辑：LLM、问题分类器、If-Else、代码、模板转换（Jinja2）、变量聚合器、变量赋值器（会话变量：覆写/清除/设置/算术/追加/扩展/移除首尾）、参数提取器、列表操作符
- 数据/知识：知识检索（经典/Agent）、Agent 知识检索、文档提取器、知识索引（knowledge_index）、数据源（datasource）
- Agent/工具：Agent（新 Agent / 经典 Agent / 外部 Agent）、工具节点、HTTP 请求
- 流程控制：迭代、循环、Snippet（跨工作流复用节点组合）、人工介入（Human Input）
- 起止/触发：开始（用户输入）、触发器（定时/插件/Webhook）、直接回复、输出

**编排与运行语义**：

- 串行与并行分支：并行分支之间不能互读变量，汇合后下游可读全部分支变量；单条执行路径节点数 Sandbox 上限 30、Professional/Team 100（迭代/循环内节点不计）。
- 迭代（按列表逐项）与循环（满足条件停止）。
- 错误处理：预定义错误策略、循环/迭代内错误、错误变量。
- Snippet：跨工作流/跨实例复用节点组合；节点可复制粘贴但依赖的工作流变量、集成、知识库在目标处重新求值。
- 调试：单节点运行、变量检查器、运行历史与日志、错误类型。
- 运行历史：节点级追踪、token/耗时、输入输出查看。

**版本控制与协作**（docs `version-control`、`workflow-collaboration`）：

- 草稿（Current Draft，仅自己可见）→ 发布（Publish Update，成为最新版本 Latest，同时生成新草稿）→ 历史版本（可命名、写发布说明、删除旧版本、恢复旧版本到草稿、导出指定版本）；恢复会整体替换当前草稿；导出永不包含 Secret 值。
- 团队实时协同编辑画布（Pro/Team 套餐），冲突以最后一次编辑为准；画布内评论（右键添加、`C` 进入评论模式）、@ 成员触发邮件通知、评论跨版本保留；作者可编辑/删除自己的评论。
- 版本恢复/导出指定版本/按版本运行需要 Pro/Team。

**Workflow Web App**（docs `webapp-workflow`）：发布后自动生成 Web 应用 URL，支持单次执行表单、**批处理**（CSV 上传/下载，同时处理数百输入）、结果保存/管理/导出、点赞点踩反馈、「生成更多类似内容」。

### 3.3 Agent（新 Dify Agent 与外部 Agent）

**Dify Agent = 「AI 员工」**（docs `new-agent/overview`、`new-agent/build`）：

| 能力维度 | 说明 |
| --- | --- |
| 模型 | 选择对话模型（推荐推理 + 原生工具调用；旧模型可能不会使用沙箱） |
| 提示词 | 角色/目标、工作方法、工具与文件使用、输出格式；可用 `/` 引用指定 Skill/文件/工具/知识 |
| Skill | `.zip`/`.skill` 包，内含 `SKILL.md`，≤50 MB；针对特定任务的流程说明；可由构建模式创建 |
| 文件 | 参考文档/模板/指南；文档 ≤15 MB、图片 ≤10 MB、视频 ≤100 MB、音频 ≤50 MB；Agent 可生成并保存文件（单个 ≤50 MB） |
| 工具 | 工作空间集成、自定义 API、工作流（除含人工介入节点的工作流外）、MCP 服务器；支持按工具设置「单次运行调用上限」，超限调用显示未执行并告知 Agent |
| 知识检索 | Agent 知识库（语义+关键词，支持视觉模型看图）与经典知识库（分段检索）；Agent 始终用「快速」深度检索；可对每个知识库设置 Agent 专用名称/描述 |
| 沙箱 | 每个 Dify Agent 在自己的沙箱中工作（**20 GB 存储**）：可运行命令、安装程序、读写文件；运行中安装的工具仅当次临时，构建模式安装的发布后可用 |
| 构建方式 | 手动逐项配置，或进入「构建模式」通过对话描述需求让 Agent 自建（提示词/Skill/文件/工具） |
| 使用方式 | ① 独立聊天应用（可发布 Web/服务 API/触发器）；② 工作流 Agent 节点（整步执行，可声明输出、输出路由）；导入工作流时受邀 Agent 变成一次性副本 |
| 发布/日志 | Agent 发布后可独立使用；所有运行汇总在 Agent 的「日志」页；监控指标可接追踪供应商 |
| 外部 Agent | 用 **A2A（Agent2Agent）** 协议连接 Dify 之外的 Agent：提供 Agent Card URL + 可选 Bearer Token；Owner/Admin 管理，Editor 可测试与在工作流中选用；支持追踪开关、停用/删除、超时（测试 10 分钟，工作流可更长）；仅支持 HTTP 传输 MCP 工具 |

在 Workflow/Chatflow 中，Agent 节点既可邀请已发布 Agent（能力集中维护，一处更新处处生效），也可创建一次性 Agent 或直接使用外部 Agent；任务用 `/` 引用上游变量（文本 >4000 字符截断，数值/对象/数组 2000 字符；超长内容用文件传递）。

### 3.4 知识库与 RAG

Dify 有两代知识库（docs `knowledge/overview`、`knowledge-base/overview`）：

| | Agent 知识库（Beta） | 经典知识库 |
| --- | --- | --- |
| 适用 | Workflow/Chatflow、新 Agent | 所有应用类型（含 Chatbot/Text Generator/旧 Agent） |
| 内容来源 | 上传文件、抓取网站、在线文档、在线云盘 | 上传文件、抓取网站、Notion；可经知识流水线接其他数据源；可接外部知识库 |
| 可配置 | 模型、检索深度（快速/深度/研究）、Top K、分数阈值 | 模型、分段模式/长度、索引方式（高质量嵌入/经济）、检索方式、Top K/阈值；可用知识流水线编排整条链路 |
| 检索 | 语义 + 关键词；深度模式会跨文档追踪主题或拆解问题 | 语义/关键词/混合 |
| 更新 | 每个数据源可设同步策略自动更新 | Notion/网站需手动同步 |
| 测试与质量 | 检索测试、参考问题、评测、问题案例；内容体检发现重复/矛盾文档 | 检索测试 |
| 在 Dify 外访问 | Service API、MCP Connector、Dify CLI（编码 Agent 可读写检索） | Service API |
| 文件大小 | 单文件 ≤15 MB | Sandbox ≤15 MB，Pro/Team ≤50 MB |
| 多模态 | 支持视觉的嵌入模型可检索图片 | 同左 |

- **知识流水线（Knowledge Pipeline）**：数据源 → 数据提取 → 数据处理 → 知识库存储，以可视化工作流方式编排，可导入模板；支持发布、上传文件、管理知识库。
- **外部知识库 API**：通过 API 接入自定义 RAG 系统或第三方知识服务。
- **权限与配额**：两类知识库共用文档配额、请求频率限制与知识库 API 密钥；有知识库级权限设置；Cloud 配额（如 Pro 500 文档/5 GB 向量存储，Team 5000 文档/20 GB）。
- **维护**：文档元数据、内容体检、维护文档、调整设置、从经典升级为 Agent 知识库（不可逆）。

### 3.5 模型、工具与集成生态

**模型供应商**（docs `model-providers`）：

- Cloud 提供 AI 消息额度（AI credits，按模型倍率消耗，一次模型调用=一次回复）调用热门供应商；也可添加自己的 API Key，两者可共存并设置「使用优先级」（先用完额度再用密钥，或反序）。
- 密钥对整个工作空间生效，由该供应商账户计费；仅 Owner/Admin 可管理供应商。
- 支持手动添加列表中没有的新模型/微调模型；定价页显示 Pro/Team 支持「LLM API key load balancing」（多 Key 负载均衡，降低单 Key 限流影响）。
- 自部署源码通过插件式 model provider 扩展（`api/core/provider_manager.py`、`api/providers/`、Marketplace 模型插件）。

**工具（docs `tools`）**：

- 工具插件（Marketplace/内置）、Swagger/OpenAPI 导入、工作流作为工具（Workflow 发布后可被其他应用/Agent 调用；Chatflow 不可；版本固定在保存时；含人工介入节点仅能作为独立工具节点使用）、MCP 服务器（仅支持 HTTP 传输，工作空间/节点级凭据）。
- 工具管理入口：集成 → 工具（插件、Swagger、工作流、MCP）。
- 部分工具需认证；Agent 之外的 Workflow/Chatflow 可在工具节点使用。

**集成类型（docs `plugins`）**：模型供应商、工具、数据来源、触发器、Agent 策略、自定义端点（内容审核 / 外部数据工具 API 扩展）、扩展；来源：Marketplace、GitHub URL+版本（Pro/Team）、本地 `.difypkg` 包（Pro/Team）。安装一次，工作空间内所有应用可用。

### 3.6 发布与消费渠道

| 渠道 | 说明 |
| --- | --- |
| Web 应用 | 每个应用自动生成，无需配置；发布即更新所有渠道；Workflow Web 支持批处理与结果管理；Chat Web 有历史记录与交互；支持自定义品牌（Pro/Team）、IP 访问控制策略 |
| 网站嵌入 | iframe、聊天气泡组件、自定义集成 |
| Service API | 把应用嵌入自有产品/业务系统；含 App API、知识库 API 等（openapi 控制器在 `api/controllers/openapi`） |
| MCP 服务器 | 每个应用可开启「MCP 服务」，生成唯一 URL（含凭据，等同 API Key，可重新生成使旧 URL 立即失效），供 Claude Desktop/Cursor 等直接调用 |
| 工作流作为工具 | 把 Workflow 发布为工具供其他 Dify 应用调用 |
| 触发器 | 发布后可在「访问入口 → 触发器」启停；定时/插件/Webhook 事件自动启动 Workflow |
| Marketplace 模板 | 通过 creators.dify.ai 提交 `.ifpkg`（≤10 MB）经审核上架为模板，可个人账户或组织账户 |
| Enterprise 环境 | `staging`/`production` 等独立环境（仅 Enterprise） |

**触发器**（docs `trigger`）：仅 Workflow；一个 Workflow 可有多个并行触发器（每个 Workflow 最多 1 个定时触发器）；类型含定时、集成触发器（订阅外部系统事件，如 Slack 新消息）、Webhook 触发器；触发源显示在日志；触发器事件有配额（Sandbox 一次性 1000 次，Pro 20000/月，Team 无限）；只有已发布触发器才出现在访问入口并可启停。

**人工介入节点**（docs `human-input`）：在关键节点暂停工作流，发送可自定义请求表单。提交方式：Webapp（向终端用户显示，触发器启动的工作流不可用）或 Email（发给工作区成员/外部邮箱/全员，持链接者无需 Dify 账户即可响应）；表单支持 Markdown + 变量、字段类型（段落/下拉选项/单文件/文件列表，单选必填、段落选填，单文件 ≤10–100 MB，文件列表 ≤10 个）、动作按钮（`__action_id` / `__action_value` 路由到不同分支）、`__rendered_content` 下游可用；超时设置决定无人响应时的走向；第一个响应到达后请求关闭；外部客户端可通过 Service API 驱动整个表单生命周期。

### 3.7 监控与 LLMOps

- **仪表盘**（docs `monitor/analysis`）：全部消息数、活跃用户数、平均用户调用次数、费用消耗随时间趋势；支持连接 Langfuse/LangSmith 等外部平台。
- **日志**（docs `monitor/logs`）：聊天对话与 Workflow 运行日志，覆盖 Web/API/触发器所有渠道；记录输入输出、token、耗时、用户反馈（赞/踩 + 评论）、管理员反馈、触发方式；支持搜索消息文本/会话 ID/运行 ID/输入输出，导出；记录保留与归档规则随套餐（Sandbox 30 天；Pro/Team 订阅期保留 + 月度归档下载）；编辑器内预览/测试运行不进日志（部分应用类型例外）。
- **标注系统**（docs `annotation-reply`）：为常见问题建立「金标回答库」，按相似度阈值语义匹配（需配置嵌入模型），命中则直接返回标注答案、否则正常生成；跟踪命中次数；可从对话创建标注。
- **追踪（Tracing）与 Agent 数据采集**：LangSmith、Langfuse、Opik、W&B Weave、Arize、Phoenix、阿里云 ARMS、OpenTelemetry；可开关「采集 Agent 内部过程（模型/工具调用）」和「采集内容（输入输出）」；外部 Agent 有独立监测页（调用次数、上报 token 数、平均时长、token 报告覆盖率、追踪开关）。
- 源码中 `api/core/telemetry`、`api/core/ops`、`api/providers/trace/*` 印证 OpenTelemetry 与多追踪供应商适配。

### 3.8 工作空间、成员、权限与计费

- **角色**（docs `team-members`）：Owner（完全控制、唯一）、Admin（成员 + 模型供应商 + Editor 全部权限）、Editor（创建/编辑/删除应用与知识库）、Normal（仅使用已发布应用）；知识库有独立权限；Enterprise 支持自定义角色与细粒度权限。
- **成员上限**：Sandbox 1、Professional 3、Team 50（Enterprise/可升级）；邀请通过邮箱链接（72 小时过期，可重发/撤回）。
- **工作空间**：Cloud 每账号 1 个自建工作空间，可加入多个并切换；资源按工作空间隔离；模型/工具配置一次全空间共享。
- **定价页摘要（2026-12-28）**：

| 计划 | 价格 | 关键配额（页面口径） |
| --- | --- | --- |
| Sandbox（免费） | $0 | 500 次应用运行/月；一次性 200 AI credits；1 成员；≤5 应用；30 天日志；50 文档/50 MB 向量；1000 次触发器事件总量；30 节点/执行路径；2 触发器/工作流 |
| Professional | $590/工作空间/年（年付） | 无月度应用运行上限；5000 AI credits/月；3 成员；≤50 应用；500 文档/5 GB；20,000 触发器事件/月；实时协同、版本控制、自定义品牌、日志归档、LLM Key 负载均衡、SOC 2 Type I |
| Team | $1590/工作空间/年（年付） | 无运行上限；10,000 AI credits/月；50 成员；≤200 应用；5000 文档/20 GB；无限触发器事件；SOC 2 Type I/II、ISO 27001、GDPR DPA |
| Enterprise | 定制 | 多工作空间、SSO、自定义角色、审计日志、SLA、独立环境、MCP 用户身份透传、集中凭据管理等 |

### 3.9 技术架构（源码实测）

**仓库分工**（`README.md`、`AGENTS.md`、`docs/BACKEND_ARCHITECTURE.md`）：

```text
dify/
├── api/                    Python 3.13 / Flask / Celery / SQLAlchemy（~4,886 文件）
│   ├── controllers/        console（控制台 API）、service_api（对外应用 API）、web（Web 应用/公开 API）、
│   │                       openapi（统一 OpenAPI 层）、mcp、trigger、inner_api 等 322 个 py 文件
│   ├── core/               workflow 引擎、nodes、mcp、trigger、plugin、knowledge_fs、moderation、rbac、telemetry…
│   ├── services/           应用服务层（app/workflow/agent/annotation/knowledge_fs/account…）
│   ├── models/             36 个模型模块；migrations/versions 246 个迁移
│   ├── providers/          vdb / trace 等插件供应商
│   └── tests/              1,643 个 test_*.py
├── web/                    Next.js 16.4.3 + React 19.3.1 + Tailwind 4（~8,508 文件）
├── packages/               dify-ui、contracts、openapi-content-mapper、jotai/nuqs 桥接等（~1,290 文件）
├── dify-agent/             Python，基于 Pydantic AI 的 Agent 运行时（256 文件）
├── dify-agent-runtime/     Go：shellctl server、tmux PTY 作业、sanitize-pty、runner（79 文件）
├── cli/                    difyctl（TypeScript）：设备码登录 + 服务端下发操作目录
├── sandbox/ (镜像)         dify-sandbox 0.2.15（代码执行隔离，Compose 中独立服务）
├── plugin_daemon (镜像)    dify-plugin-daemon 0.6.11-local（插件运行时独立进程）
├── sdks/                   nodejs-client、php-client
├── e2e/                    Cucumber + TypeScript 端到端套件
├── skills/difyctl/         给编码 Agent 的 difyctl Skill 与操作参考
└── docker/                 docker-compose.yaml、多向量库/数据库 profile、envs 分域配置
```

**docker-compose 主要服务**（`docker/docker-compose.yaml`）：

| 服务 | 作用 |
| --- | --- |
| `api` / `api_websocket` | Flask API 与 WebSocket（Socket.IO）入口 |
| `worker` / `worker_beat` | Celery 异步任务与定时调度 |
| `web` | Next.js 前端/控制台与 Web 应用 |
| `db_postgres` / `redis` | 默认 PostgreSQL 15 + Redis 6（也提供 MySQL 等 profile） |
| `sandbox` | `langgenius/dify-sandbox:0.2.15` 代码执行沙箱 |
| `plugin_daemon` | 插件守护进程（模型/工具/数据源/触发器扩展运行环境） |
| `knowledge_fs*` | 知识库文件系统与索引 worker（document/source/research/maintenance/dispatch） |
| `agent_backend` + `agent_ssrf_proxy` | Dify Agent 后端（`langgenius/dify-agent-backend:1.18.0`）与出站安全代理 |
| `ssrf_proxy` / `nginx` | SSRF 防护与反向代理/入口 |
| 可选 profile | Weaviate、Qdrant、Milvus、PGVector、Chroma、Elasticsearch、OpenSearch、Couchbase、OceanBase、MinIO、unstructured 等向量库/检索/文档解析组件 |

**后端架构理念**（`docs/BACKEND_ARCHITECTURE.md`）：ports-and-adapters / 应用服务 + 纯领域层（`api/domain/` 为目标目录）、仓储端口、组合根；旧 `api/core/` 被定位为迁移期的执行内核（legacy execution kernel），新代码向 `api/services` + `api/domain` 迁移。工作流引擎核心已抽到独立库 `graphon`（`api/core/workflow/node_factory.py` 从 `graphon.enums` 引入 `BuiltinNodeTypes` / `NodeType`）。

**Dify Agent 运行时**：`dify-agent` 运行 Pydantic AI 并提供 `dify-agent config prompt pull/push` 等 CLI；`dify-agent-runtime` 的 `shellctl serve` 在沙箱内用 tmux PTY/stdio 执行作业，支持 `/input` 交互与 output/stderr 分离、状态落盘；对应 Compose 的 `agent_backend`。

**CLI/开发者体验**：`difyctl` 采用浏览器设备码登录，服务端动态发布操作目录（`difyctl get console_app`、`difyctl run console_app workflow --app-id ... --inputs @vars.json --stream`），并附带 Agent skill（`skills/difyctl/SKILL.md`）教编码 Agent 发现与调用操作。

### 3.10 体验与交互亮点

- `⌘K / Ctrl+K` 全局搜索 **Go to Anything**：`@app / @kb / @plugin / @agents / @node` 前缀分类搜索；`/create` 用一句话让 AI 生成 Workflow/Chatflow、`/refine` 就地修改当前画布、`/go` 快捷跳转。
- 节点变量 `/` 选择器统一引用上游输出；Agent 任务中 `/` 新建声明输出。
- 构建模式：与 Agent 对话让它自己编写提示词/创建 Skill/保存文件。
- 工作流 Web 应用批处理（CSV 模板 → 批量运行 → 结果管理/生成变体）。
- 模板市场与「模板试用不消耗额度、不使用 API Key」。

---

## 4. 与本应用 Working Plane（Apollo B/S）的差别

### 4.1 一句话定位差异

- **Dify**：面向「构建并发布生产级 LLM 应用/Agentic 工作流」的低代码平台——把模型、知识库、工具编排成可交付的 AI 应用（聊天机器人、批量工作流、API/MCP 服务）。
- **Working Plane**：面向「Human + Agent 多角色协同完成任务」的工作平面——以 Task Card 为交接单元，用 Proposal / Activity / Review / Acceptance / Inbox / Expert / Memory / Context Links 把任务生命周期与知识沉淀下来。

### 4.2 总览对比表

| 维度 | Dify（v1.18） | Working Plane（Apollo B/S） |
| --- | --- | --- |
| 核心对象 | Workspace → App / Agent / Knowledge / Integration | Workspace → Area / Project → Task Card / Proposal / Activity / Expert |
| 主要使用者 | 应用构建者（Prompt/工作流工程师）、终端用户、API 调用方 | 团队 Human 成员、Agents（作为队友）、项目负责人 |
| 工作单元 | 应用运行（Workflow Run / Conversation） | Task Card（状态机 open → in_progress → review → completed）+ 认领/依赖/负责人 |
| 流程编排 | 图形化工作流 DAG：串/并行、条件分支、迭代/循环、Snippet、错误处理、触发器、人工介入节点 | 固定角色流水线（plan → coding → test → reviewer）+ Team 角色配置；Automations（cron/任务事件/webhook）与 Triage |
| Agent | Dify Agent（独立沙箱 20 GB + Skills/文件/工具/知识库，可对话式构建）+ 外部 A2A Agent + 经典 Agent 节点 | 服务端 Mastra 多角色 Agent（5 个角色）+ 工作区级 Experts（收窄工具/模型/审批）+ 外部 Agent 经 MCP/Agent Token 认领任务 |
| 知识管理 | 两代知识库、RAG 流水线、向量检索、引用/评测、知识库 API/MCP | Documents + Research/Stage/Memo + Context Links 反链 + Agent Memory（关键词检索与预算注入）；无向量检索/RAG 流水线 |
| 模型接入 | 工作空间级多供应商插件、AI 额度 + BYOK 优先级、多 Key 负载均衡、自定义模型 | 服务端 `config.yml` 多模型/多角色（provider/model/roles/allowlist），密钥仅服务端读取，无 GUI 供应商管理/多 Key 均衡 |
| 工具/集成 | Marketplace 插件、Swagger/OpenAPI、工作流即工具、MCP 客户端/服务器、自定义端点、触发器集成 | MCP connectors（白名单/审批/审计）、本地 CLI 转发工具、Apollo MCP Server 操作目录、`/agent-mcp`、远程 `/mcp` |
| 人工介入 | Human Input 节点（Webapp/Email 表单、动作路由、超时） | Review / Acceptance / Inbox / 任务 `review` 状态 / Agent `waiting_input` / `waiting_approval` |
| 发布/交付 | Web App、网站嵌入、Service API、MCP 服务器、Marketplace 模板、触发器 | Web SPA 自托管、GraphQL API、Apollo MCP Server、Agent MCP 通道；无「对外发布 AI 应用」概念 |
| 版本化/复用 | 工作流草稿/发布/历史/恢复、DSL/ifpkg 导入导出、Snippet、模板市场 | 实体 `version` 乐观锁/快照式版本（专家/文档版本等），无草稿/发布/回滚/导入导出包 |
| 实时协作 | 画布多人实时协同编辑、画布评论 @ 提及（Pro/Team） | GraphQL Subscriptions 实时刷新；Task/Proposal/Memo/Review 评论与时间轴；无协同编辑/光标/行内评论 |
| 多用户/权限 | Owner/Admin/Editor/Normal + 知识库权限 + Enterprise 自定义角色/多工作空间/SSO/审计 | 实例治理角色 + Workspace owner/admin/member + Task private 可见性 + Agent Token 7 Scope + 完整审计/Fleet 治理 |
| 可观测/成本 | 仪表盘（消息/活跃/调用/费用）、运行日志、标注回复、Langfuse/LangSmith/OTel 等追踪 | Usage ledger（元数据/可选定价估算/CSV 导出）、Agent Run 生命周期/Trace/事件重放、Inbox、Runs 面板 |
| 扩展生态 | Marketplace（数百模型/工具/插件/模板）、插件 daemon、GitHub/本地包 | 6 个静态专家模板、MCP connectors、无第三方插件运行时/市场 |
| 存储 | PostgreSQL + Redis + 对象存储 + 向量库 + 知识文件系统 | 每工作区文件存储：JSON 索引 + Markdown 正文 + 各类 JSON 索引文件（原子写/单进程串行） |
| 部署 | 多容器 Compose（api/worker/web/sandbox/plugin_daemon/knowledge_fs/agent_backend/向量库…） | 单端口 Node 进程（Apollo Server + 静态站点 + Mastra Agent），Docker 单镜像，可选 Redis PubSub |
| 许可证 | 修改版 Apache 2.0（多租户需商业授权，保留前端品牌） | 仓库自有项目（见本仓库 LICENSE/说明） |

### 4.3 相同点（可互相理解的语言）

- 都以 **Workspace** 做资源隔离边界，都有成员/角色/权限概念。
- 都把 **模型密钥与服务端调用** 作为安全边界（浏览器不接触 Key）。
- 都有 **多角色/多 Agent 协作** 思路（Dify 的 Agent 节点/外部 Agent vs Working Plane 的 Team/Experts/委派）。
- 都支持 **MCP**（Dify 既做 MCP 客户端也把应用发布为 MCP 服务器；Working Plane 有 Apollo MCP Server、`/agent-mcp`、远程 `/mcp`）。
- 都强调 **人在环中**（Dify Human Input / Working Plane review & acceptance & approval）。
- 都有 **触发式自动化**（Dify 定时/Webhook/插件触发器 vs Working Plane Automations 的 cron/任务事件/webhook）。
- 都有 **用量/成本可观测** 与 **版本/审计** 意识。
- 都有 **全球搜索/命令面板**（Dify ⌘K Go to Anything `/create /refine` vs Working Plane ⌘K 命令面板与全局搜索）。

### 4.4 关键差异详解

1. **产品目标不同，不是直接竞品**：Dify 优化的是「模型应用上线」——输入端是提示词/节点/知识库，输出端是 Web/API/MCP 应用；Working Plane 优化的是「人与 Agent 共同推进工作」——输入端是任务卡与上下文，输出端是评审通过的成果与可追溯活动。把 Dify 当竞品全面对标（插件市场/计费/嵌入组件/TTS 等）会偏离 Working Plane 的协作平面定位。
2. **编排能力差距最大**：Dify 的工作流是图灵完备倾向的节点图（分支/循环/迭代/错误处理/Snippet/触发器）；Working Plane 目前是「按 Team 角色顺序跑固定流水线」，缺少任意结构流程、条件路由与可复用的节点编排。这是最值得借鉴的核心结构能力。
3. **知识层能力差距第二大**：Dify 的知识库是可检索、可评测、可同步、可多模态、可通过 API/MCP 被编码 Agent 访问的 RAG 资产；Working Plane 有很好的「文档-链接-反链-记忆」结构，但检索仍以关键词/人工阅读为主，缺向量化与引用溯源。
4. **Agent 运行形态不同**：Dify Agent 是「有 20 GB 沙箱与 Skills 的自治员工」，可构建、发布、复用并供工作流调用；Working Plane 的 Agent 更像「受服务端约束的角色 + 工具白名单 + 审批策略」，优势是安全可控、与任务状态机/证据门禁强绑定，但开放式执行（装工具、跑命令、长任务文件产物）仍需依赖外部 Agent 或本地 CLI 转发。
5. **协作对象不同**：Dify 有画布协同编辑与画布评论，但**没有**任务分配、认领、优先级、依赖、提案、评审验收、里程碑、Inbox 等团队工作管理概念；Working Plane 在这些方面明显更完整。
6. **发布与生态不同**：Dify 的交付物是「可被终端用户/外部系统调用的 AI 应用」（Web/API/MCP/嵌入/Marketplace）；Working Plane 的交付物是工作成果与知识资产（但已具备把能力暴露为 MCP 的基础，可进一步做「按专家/流程发布 MCP 端点」）。

### 4.5 本应用已有差异化优势（对标时不要丢掉）

- **任务卡即上下文交接单元**：`notes` 直接承载上下文 + 验收标准；Agent Token 与 Task 状态机/证据门禁（Memo/Submission 才能进 review、Agent 不可置 completed）保证过程可审计。
- **独立验收结构**：`reviewStatus` + `TaskAcceptance` 与普通评论分离，带 commit/证据/审查者。
- **协作闭环完整**：Proposal 聚合进度、Saved Views、Milestones/Project Updates、Inbox、Triage、Task Relations、Automations、Documents、Retro、References。
- **上下文链接/反链体系**：全实体稳定 `workingplane://` URI + 自动链接图 + 一跳相关上下文注入，是 Dify 不具备的协作知识图谱。
- **专家/长期记忆/用量成本**：工作区级 Expert 可收窄工具与审批、Memory 带来源 URI 与可见性过滤、Usage ledger 仅元数据且可估算费用。
- **治理**：实例级账号治理、审计、Agent Fleet 吊销、7 个 Scope 的 Agent Token、工作区隔离。
- **部署轻**：单端口 Node 进程 + Docker；对比 Dify 十余个容器服务 + 向量库/插件 daemon/沙箱，运维成本与资源占用更低。
- **Human-Agent 协作语义**：负责人/委派/Team/认领/private 可见性，天然适合多 Human 项目；Dify 在这方面几乎是空白。

### 4.6 差距清单（按主题）

| 主题 | Dify 有 / Working Plane 缺 | 影响 |
| --- | --- | --- |
| 流程编排 | 可视化 DAG、条件分支、并行、迭代/循环、Snippet、节点级错误处理 | 复杂任务只能靠固定 4 步流水线或外部 Agent，无法可靠编排 |
| 人工介入 | 表单字段/动作路由/超时/邮件送达 | 只有批准/驳回式 Review，缺结构化收集输入后继续执行的暂停/恢复协议 |
| 知识检索 | 向量/混合检索、重排、引用、评测、多模态、知识流水线 | 长文档/多文档场景 Agent 依赖人工喂上下文；无法验证检索质量 |
| 发布渠道 | Web/API/MCP/嵌入、IP 控制、模板市场 | 能力可被外部调用但缺「按流程/专家对外发布与限流」的产品化入口 |
| 版本与迁移 | 草稿/发布/历史/恢复、DSL/ifpkg 导入导出 | 专家/流程/模板难以安全迭代、回滚、分享 |
| 可观测 | 仪表盘、标注、追踪供应商、运行日志导出 | 已有数据基础（usage/runs/trace）但缺面向项目视图的聚合仪表盘与标注闭环 |
| 集成生态 | 数百插件、模型多供应商管理、多 Key 均衡 | 模型/工具扩展依赖改代码与服务端配置 |
| Agent 自治 | 独立沙箱、Skills 包、工具调用上限、构建模式 | 执行开放任务能力弱；但应与已有沙箱 backlog 合并评估 |

---

## 5. 可以吸纳的地方：优先级与落地建议（仅建议，待 Human 同意后再实施）

> 原则：只吸纳能强化 Working Plane「Human + Agent 协作平面」定位的能力；每一项先做最小切片与可行性评估，不照搬 Dify 的平台化摊子；与现有 backlog（并行执行体验、多端 PWA 与自动化调度、按工作区沙箱）先去重。

### 5.1 P0（优先：复用现有 Apollo/GraphQL/文件存储/Agent 运行时即可做，收益直接）

#### P0-1 声明式工作流编排（从固定 Team 流水线到可配置节点图）

- **借鉴点**：Dify 的串/并行、条件分支、迭代、Snippet、节点错误处理；但不必一开始做完整拖拽画布。
- **本应用落点**：`Task.team[]` + `agent/team.ts` + `agent/pipeline.ts` 目前是线性角色序列；引入 `workflows.json`（或项目级配置）+ 纯函数图定义（节点类型：role/agent、condition、parallel、loop、tool、human_input、knowledge），执行器仍复用现有 Mastra run/事件流/取消/重试/失败分类；GraphQL/MCP 暴露 `workflow` 定义 CRUD 与 `dryRun`。
- **最小切片**：线性（已有）→ 条件分支（基于任务字段/变量）→ 并行分组（汇合再汇总）→ 可保存为 Expert/Proposal 模板；前端先用只读 DAG 视图（可参考现有 Runs/Trace UI）。
- **验收**：不破坏现有 `runTeamPipeline` 与 `Task.team` 语义；每次运行仍写回 Memo/Submission/Review；private 可见性与审批策略不降低；支持版本快照与审计。
- **风险**：图执行/变量传递/错误处理复杂度高；不要在后端长出第二套 Agent 运行时。若需要可视化拖拽编辑器，评估成本后再决定。

#### P0-2 Human-in-the-loop 结构化表单节点

- **借鉴点**：Dify Human Input 的「暂停 → 表单（Markdown + 变量 + 段落/下拉/文件字段）→ 动作按钮路由 → 超时分支 → 下游变量」协议；提交渠道 Webapp + Email。
- **本应用落点**：已有 AgentRun `waiting_input` / `waiting_approval` 状态、Inbox 通知、`taskAcceptances` 独立验收、Task `review` 状态、GraphQL Subscriptions、MCP。可新增「Task 表单请求」：定义 `formSchema`（字段类型、必填、选项、文件引用）、`actions[]`（如 approve / revise / reject）、`timeout` 与默认走向；响应写入 Activity（或独立 `form-responses.json`）并可驱动任务状态/工作流继续；通知走 Inbox（+可选 webhook/邮件），private 任务仅通知参与者；MCP 增加 `GetPendingInput / SubmitInput`。
- **最小切片**：先做「approve / changes_requested + 一段反馈」的显式表单响应（复用验收），再扩展到下拉/文件字段与超时自动动作。
- **验收**：权限/private 过滤；幂等（首个响应关闭请求）；Audit 记录；不绕过 Agent 证据门禁。

#### P0-3 基于现有知识资产的 RAG 检索与引用溯源

- **借鉴点**：Dify 两代知识库、检索测试/参考问题、引用与归属、内容体检（重复/矛盾）、知识 API/MCP 访问。
- **本应用落点**：已有 `Documents`、`Research`、`Stage`、`Memo`、`Context Links`、`Attachments`。新增可插拔索引层（先本地嵌入/关键词混合检索，向量存储可先用轻量本地索引并保持适配器接口），对文档分段/摘要/元数据；GraphQL/MCP/CLI 暴露 `searchKnowledge(query, scope)`；Agent 上下文注入带来源 URI 的片段并在回答/Memo 中标注引用；增加「检索测试」页签与参考问题集。
- **最小切片**：先索引 Documents/Research（Markdown 标题感知分段）+ 关键词/向量混合检索 + 引用到 `workingplane://` URI（复用 links/backlinks 面板）；再扩展 Stage/Memo/Attachments。
- **验收**：private 任务/专家可见性过滤；不把密钥/无权内容写入索引；检索结果可复现与可评测；与现有 Context Links 去重不冲突。
- **风险**：嵌入模型/向量库选型与成本；文件存储单机写入；索引更新与删除一致性（需增量/重建策略）。

#### P0-4 版本控制 + 工作流/专家包导入导出

- **借鉴点**：Dify 草稿（仅自己可见）→ 发布（Latest）→ 历史版本（命名/说明/恢复/删除/导出）与 `.ifpkg`/DSL（排除密钥、日志、知识数据）。
- **本应用落点**：专家、工作流定义、Snippet/模板、Documents 模板等已有部分版本字段，可统一成 draft/published/history 语义：发布前仅创建者可见，发布生成不可变版本快照并递增版本号；支持从历史恢复为新草稿；导出为 JSON/YAML 包（不含 Agent Token、模型 Key、private 任务内容、工作区私有附件），导入时预检依赖（模型 allowlist、专家引用、工具 connector 是否存在）。
- **最小切片**：先给 Expert 与 P0-1 工作流定义加「版本历史 + 导出/导入 JSON」；不碰核心 Task 状态枚举（沿用 Linear 报告风险 #3 的结论）。
- **验收**：密钥永不落包；导入有 dryRun/冲突报告；权限与审计。

#### P0-5 项目/运行级可观测仪表盘与 Trace 聚合

- **借鉴点**：Dify 仪表盘四指标（消息/活跃用户/平均调用/费用）、运行日志检索与导出、追踪数据采集开关、标注闭环。
- **本应用落点**：已有 usage ledger（元数据/定价估算/CSV）、AgentRun 生命周期/迁移/Trace/事件流、Inbox；新增 GraphQL `projectInsights` 或复用现有 Insights：按项目/专家/角色/模型聚合运行次数、成功率、等待人工时长、平均时长、token/费用趋势、失败分类 Top N；可导出 CSV；前端项目页增加「Insights」卡片；Trace 已有，补「外部追踪导出（OTel）」作为可选适配器（默认关闭，敏感内容开关）。
- **最小切片**：先做只读聚合查询 + 项目页图表 + CSV 导出（不新增埋点，复用现有事件/账本）；再评估 OTel/Langfuse 导出。
- **验收**：private 任务不泄漏统计细节（或明确聚合口径）；不记录正文到用量账本；性能（避免全量扫描大 JSON，必要时预聚合/缓存）。

### 5.2 P1（结构增强，价值高但需设计/拆步）

| 项 | 借鉴 Dify 的点 | 本应用落点与注意 |
| --- | --- | --- |
| P1-1 Agent 沙箱与 Skills 包 | Dify Agent 独立沙箱（20 GB，命令/安装/文件）、`.zip/.skill` + `SKILL.md`（≤50MB）、构建模式 | 与 backlog「按工作区沙箱」提案合并；先做 Skill 包（Markdown/脚本规范）解析与专家绑定、只读/工作区目录受限执行；危险命令与出网需审批/审计；不新建第二套沙箱实现 |
| P1-2 工具调用配额 | Dify 每工具「单次运行调用上限」，超限告知 Agent | 在 Expert 工具策略/run policy 上增加 `maxCallsPerRun`，事件记录未执行调用；防止 Agent 循环调用高成本工具 |
| P1-3 外部 Agent 的 A2A 接入 | A2A Agent Card 发现 + Bearer Token + 追踪 | 现有外部 Agent 走 MCP/Token 认领任务；可加 A2A 适配器（对外发布 Agent Card / 调外部 Agent），保持常规 Agent Token 权限模型 |
| P1-4 按专家/流程发布为 MCP 服务 | Dify 应用级 MCP Server URL（含凭据、可重新生成） | 现有远程 `/mcp` 与只读 `/readonly/mcp` 以工作区 Token 为主；可加「按 Expert/Workflow 生成独立端点 + 独立凭据」，便于外部客户端只调用单一能力 |
| P1-5 批处理运行与结果管理 | Workflow Web 的 CSV 批量输入/结果保存/生成变体 | 复用 BatchUpdateTasks/任务模板：从 CSV/表格批量建 Task 或批量调用专家；结果落 Documents/附件并可导出；注意速率限制与运行队列 |
| P1-6 标注回复 / 金标回答 | 相似度匹配的策展答案库、命中统计 | 与 Memory/Documents 合并：已批准结论作为「高置信答案」快路径，命中需引用来源并记录命中次数；避免绕过 Agent 证据链时必须有显式策略 |
| P1-7 协作文档/评论与 @ 提及 | 画布评论跨版本保留、@成员通知、多人实时协同（最后写入生效） | Working Plane 已有 Memo/Review 评论与 Inbox；可给 Proposal/Document/Workflow 加行内评论与 @mention 通知（复用 Inbox），实时协同编辑优先级低（文件存储单机写入限制） |
| P1-8 知识流水线与外部知识库 API | 数据源 → 提取 → 处理 → 索引可视化；外部知识库 API 规范 | 在 P0-3 检索层稳定后再做；先支持 Notion/网页/本地上传的简单摄取；外部知识库 API 可作为企业集成预留 |
| P1-9 工作空间模型供应商管理 | 工作空间级 Provider 管理、AI 额度 vs BYOK 优先级、多 Key 负载均衡 | 本应用当前模型配置集中在服务端 `config.yml`（安全优势）；可在不改安全边界前提下增加工作区级模型 allowlist/优先级/多 Key 轮询（加密存储、审计），或保持中心化并只读展示可用模型 |
| P1-10 模板/专家市场扩展 | Marketplace 模板审核、应用包、试用不消耗额度 | 现有 6 个静态专家模板可扩展为可分享/导入的专家与工作流模板包（复用 P0-4），做工作区级模板库即可，不必做公共交易市场 |

### 5.3 P2（成本高/偏离定位，按业务需求再评估）

1. **插件化集成运行时（进程外 plugin daemon）**：Dify 用独立 Go 守护进程支持第三方模型/工具/数据源/触发器热插拔；若 Working Plane 真要第三方生态再考虑，当前 MCP connectors + Apollo MCP 工具目录已能覆盖大部分外部集成。
2. **应用工具箱（TTS/STT/文件上传/内容审核/引用归属/开场白/下一步建议）**：多数是面向终端用户聊天产品的功能；Working Plane 可只取「文件上传 + 引用归属」，其余与定位不符。
3. **多租户 SaaS 计费、SSO/SAML、自定义角色、多工作空间（Enterprise 套件）**：Working Plane 已有较完整实例治理与工作区隔离；如未来做企业版可补 OIDC/SSO 与计费配额，但不必照搬 Dify 的 SaaS 结构。
4. **完整拖拽式工作流画布 + 团队实时协同编辑**：开发与维护成本高（Dify 有专门画布/协同/版本工程投入）；先做好 P0-1 的「声明式 + 只读可视化」，有強需求再升级画布。

### 5.4 建议的最小落地顺序（均需 Human 同意后逐项实施，一步一确认）

| 顺序 | 切片 | 交付物 | 为什么先做 | 验收/风险 |
| --- | --- | --- | --- | --- |
| 1 | **P0-5 可观测聚合** | 只读项目 Insights GraphQL + 项目页卡片 + CSV | 复用现有 usage/runs/事件，改动小、立刻可视化价值，也为后续工作流执行提供度量 | private 可见性；避免全量大 JSON 扫描；与现有 usageAnalytics 去重 |
| 2 | **P0-2 结构化人工表单** | Form schema + GraphQL/MCP `pendingInput/submitInput` + Inbox 通知 + 任务详情表单卡片 | 补强现有 Review/Acceptance 的结构化输入与暂停/恢复，直接服务 Human-Agent 协作闭环 | 幂等关闭；超时默认动作；private 权限；审计 |
| 3 | **P0-1 最小工作流编排** | 线性/条件分支/并行执行器 + 定义存储 + 只读 DAG 视图 + MCP/GraphQL CRUD | 把固定 Team 流水线升级为可配置流程；先跑通最小图，不立即做拖拽编辑器 | 兼容 `Task.team` / `runTeamPipeline`；每次运行落 Activity 证据；版本快照 |
| 4 | **P0-3 知识检索 MVP** | 文档分段 + 混合检索 + `searchKnowledge` + 引用溯源 UI/MCP | 让 Documents/Research/Stage/Memo 可被 Agent 检索，直接提升任务上下文质量 | 索引与删除一致性；可见性过滤；引用 URI 去重；评测集 |
| 5 | **P0-4 版本化与导出包** | Expert/工作流定义的 draft/publish/history + JSON/YAML 导入导出（dryRun） | 让专家/流程可安全迭代、回滚、分享；为模板库打基础 | 排除密钥/token/private 内容；导入冲突报告；审计 |
| 后续 | P1-1/1-2… | 与 `ListProposals` 中已有「按工作区沙箱 / 并行执行 / 多端 PWA 与自动化调度」去重后逐项立项 | 按 Human 优先级选择 1–2 项 | 每项独立提案与可行性评估 |

---

## 6. 风险与开放问题

| # | 风险 / 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| 1 | 把 Dify 当竞品全面对标 | 资源被拖入插件市场/画布编辑器/计费/嵌入组件等重投入，偏离协作平面定位 | 坚持「只吸纳强化协作闭环的能力」；P2 清单默认不做，按业务需求再评估 |
| 2 | 工作流编排复杂度失控 | 第二套执行引擎、变量系统、错误处理与现有 Mastra/lifecycle 冲突 | 复用现有运行生命周期/事件/证据门禁；先声明式最小节点集；每步评估可行性，不可行即提出终止请求（AGENTS 要求） |
| 3 | RAG 索引与文件存储一致性 | 向量索引与 Markdown/JSON 内容漂移；删除/重命名/private 权限泄漏 | 索引可由内容重建（增量+全量）；索引记录来源 URI 与可见性；测试覆盖删除/改权限/private |
| 4 | Human Input 绕过证据链/审批 | 表单响应被伪造或跳过验收；超时自动动作误推进任务 | 复用 Agent 状态机与审批策略；响应者身份与权限校验；首响应关闭幂等；审计 |
| 5 | 版本化/导出包含敏感信息 | Agent Token、模型 Key、private 内容进入导出包/模板 | 导出白名单字段 + secret 排除 + dryRun；测试脱敏；与现有 `.gitignore`/密钥规范一致 |
| 6 | 功能蔓延导致 UI/维护膨胀 | Working Plane 已有大量页签与设置项，新增能力增加认知负担 | 新功能按需启用/默认关闭；复用现有页签（Runs、Documents、Settings）；领域纯函数 + 单测；每步增量可回滚 |
| 7 | 许可证与品牌 | 参考 Dify 代码/前端/交互实现可能触碰多租户限制与品牌条款 | 仅学习概念与公开文档描述，独立实现；不复制其前端资源/LOGO/代码；如需代码级复用先做法务确认 |
| 8 | 模型/嵌入成本与外部依赖 | RAG/沙箱/多模型管理引入额外费用与出网风险 | 默认关闭/本地优先；配额与审计；密钥仅服务端存储；用量账本覆盖新调用类型 |

---

## 7. 证据与来源

### 7.1 官方文档（2026-12-28 通过 docs.dify.ai 中文 `.md` 直链抓取并核对）

- 索引：<https://docs.dify.ai/llms.txt>、<https://docs.dify.ai/_llms/zh/cloud.txt>
- 入门：`/zh/cloud/use-dify/getting-started/introduction.md`、`/zh/learn/key-concepts.md`
- 编排：`/zh/cloud/use-dify/build/workflow-chatflow.md`、`orchestrate-node.md`、`version-control.md`、`workflow-collaboration.md`、`additional-features.md`、`goto-anything.md`、`predefined-error-handling-logic.md`
- 节点：`/zh/cloud/use-dify/nodes/llm.md`、`agent.md`、`human-input.md`、`variable-assigner.md`、`trigger/overview.md`
- Agent：`/zh/cloud/use-dify/build/new-agent/overview.md`、`build.md`、`external-agents.md`
- 知识库：`/zh/cloud/use-dify/knowledge/overview.md`、`/knowledge-base/overview.md`、`/knowledge/create-knowledge/introduction.md`、`/knowledge/knowledge-pipeline/readme.md`
- 发布/监控：`/publish/README.md`、`/publish/publish-mcp.md`、`/publish/publish-to-marketplace.md`、`/publish/webapp/workflow-webapp.md`、`/monitor/analysis.md`、`/monitor/logs.md`、`/monitor/annotation-reply.md`
- 工作空间/集成：`/workspace/readme.md`、`plugins.md`、`model-providers.md`、`tools.md`、`team-members-management.md`、`subscription-management.md`、`export-import-apps.md`
- 调试：`/debug/history-and-logs.md`；定价：<https://dify.ai/pricing>

### 7.2 本地源码证据（`/Users/mac/Programming/Temp/dify`，v1.18.0，commit `dca4024e5777f44a8cc4937f898483c11ecbd62d`，只读核对）

- 项目说明/许可：`README.md`、`AGENTS.md`、`LICENSE`、`docs/BACKEND_ARCHITECTURE.md`
- 版本/依赖：`api/pyproject.toml`（dify-api 1.18.0，Python ~=3.13.0，Flask/Celery/graphon/opentelemetry…）、`web/package.json`（dify-web 1.18.0）、`pnpm-workspace.yaml`（Next 16.4.3 / React 19.3.1 / Tailwind 4.3.3）
- 部署：`docker/docker-compose.yaml`（api/api_websocket/worker/worker_beat/web/sandbox/plugin_daemon/knowledge_fs*/agent_backend/ssrf_proxy/nginx/db_postgres/redis + 可选向量库 profile）、`docker/envs/`
- 后端结构：`api/controllers/`（322 个 py 文件，console/service_api/web/openapi/mcp/trigger/inner_api）、`api/core/workflow/` + `api/core/workflow/nodes/`、`api/core/mcp/`、`api/core/trigger/`、`api/core/plugin/`、`api/services/`、`api/models/`（36 模块）、`api/migrations/versions/`（246 个迁移）、`api/tests/`（1643 个 test_*.py）
- Agent/CLI：`dify-agent/README.md`（Pydantic AI）、`dify-agent-runtime/README.md`（Go shellctl/tmux、pty/stdio 模式）、`cli/README.md`（difyctl 设备码登录 + 服务端操作目录）、`skills/difyctl/SKILL.md`、`sdks/`（nodejs-client、php-client）
- 工程规模：`git ls-files` 15,805 个文件；各顶层目录文件计数见 3.9

### 7.3 本应用（Working Plane Apollo）证据

- `README.md`（特性列表/模型配置/MCP/部署）、`docs/architecture.md`（运行时拓扑、GraphQL schema、Task/Proposal/Activity/Expert/Memory/Context Links/SavedView/Milestone/Inbox/Agent Runtime/MCP/存储与边界）、`docs/agent-guide.md`、`docs/linear-p1.md`
- 相关既有调研：`.agentworkingplane/Research/research-linear-app.md`、`research-mira-app.md`（对比口径与优先级格式参考）

---

## 8. 局限与待核实

1. **未实际登录 Dify Cloud 操作 Studio**：受限于无账号与无 mcp-safari 工具，本报告关于产品交互的描述来自官方文档与源码静态阅读；Cloud 当前 UI 与自部署 1.18.0 可能存在差异，实施前如需精确复刻交互应做一次真实浏览器走查。
2. **Dify 版本时点**：本地源码为 2026-10-30 的 1.18.0 快照，官方文档为 2026-12-28 在线版本；如果文档对应更新版本，个别功能细节可能已变化。
3. **第三方集成/市场数量与质量**：未逐一核实 Marketplace 插件数量、权限模型与安全审计；若要做插件生态需另做安全评估。
4. **性能/成本**：未做 RAG 检索效果、沙箱资源占用、多模型计费对比实测；P0-3/P1-1 立项前建议先做小规模基准。
5. **本报告的建议均未实施**：所有 P0/P1/P2 仅为调研结论与候选方案，后续每一步实现需等待 Human 明确同意，并按 AGENTS.md 要求每一步评估可行性（可行则继续，不可行即提出终止请求）。
