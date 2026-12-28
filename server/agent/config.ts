/**
 * 服务端 Agent 角色与模型配置（单一路径）。
 *
 * - 角色模板（提示词、工具白名单、输出类型）与默认模型都集中在本文件；
 * - 模型字符串采用 Mastra 模型路由格式 `provider/model`，可用环境变量覆盖（见 `MODEL_ENV_KEYS`）；
 * - 默认模型与默认 provider 可在启动时由 `server/agent/modelConfig.ts` 根据工作区
 *   `model-config.txt` 覆盖（例如 OpenCode Go 的 `opencode-go/deepseek-v4.1-flash`）；
 * - 模型 API Key 由模型路由读取服务端环境变量（例如 `OPENCODE_API_KEY` / `DEEPSEEK_API_KEY`），
 *   绝不下发到浏览器或前端构建产物。
 */

/** Agent 角色；Step A 实现 plan，Step B 增加 coding / test。 */
export type AgentRole = 'plan' | 'coding' | 'test' | 'reviewer' | 'research'

/** 角色模板定义（不含模型，模型由 `resolveAgentModel` 统一解析）。 */
export interface AgentRoleTemplate {
  role: AgentRole
  /** Agent 名称，同时用作 Mastra Agent id 与协作记录 actor.name。 */
  name: string
  description: string
  instructions: string
  /** 工具白名单；plan 角色不接任何工具。 */
  tools: string[]
  outputKind: 'memo' | 'review'
  /** 生成 Memo / 标题的标题前缀。 */
  titlePrefix: string
  /** 单次运行最大模型步数（含工具调用循环）。 */
  maxSteps: number
}

/** 角色模板版本号（写入 Agent 运行记录，用于解释历史运行使用的模板）。 */
export const ROLE_TEMPLATE_VERSION = 'builtin-2026-12c'

/** 默认模型（OpenCode Go / DeepSeek V4.1 Flash；可用 `WORKING_PLANE_AGENT_MODEL` 或 model-config.txt 覆盖）。 */
export const DEFAULT_AGENT_MODEL = 'opencode-go/deepseek-v4.1-flash'

/** 默认 provider（Task.team.modelId 省略 provider 时补全；会被 model-config.txt 覆盖）。 */
export const DEFAULT_AGENT_PROVIDER = 'opencode-go'

/** 角色默认模型（唯一的默认模型声明处）。 */
export const DEFAULT_AGENT_MODELS: Record<AgentRole, string> = {
  plan: DEFAULT_AGENT_MODEL,
  coding: DEFAULT_AGENT_MODEL,
  test: DEFAULT_AGENT_MODEL,
  reviewer: DEFAULT_AGENT_MODEL,
  research: DEFAULT_AGENT_MODEL,
}

/** 启动时由 config.yml / config.yaml / model-config.txt 解析出的全局默认模型 / provider（null 表示未覆盖）。 */
let configuredDefaultModel: string | null = null
let configuredDefaultProvider: string | null = null

/** 启动时由 config.yml / config.yaml 解析出的角色模型映射（省略的角色回退默认模型）。 */
let configuredRoleModels: Partial<Record<AgentRole, string>> = {}

/** 启动时由 config.yml / config.yaml 声明的可用 provider 列表（供 Task.team 模型校验）。 */
let configuredModelProviders: string[] = []

/** 设置全局默认模型（供 modelConfig.ts 调用）。 */
export function setConfiguredDefaultModel(model: string | null): void {
  configuredDefaultModel = model
}

/** 当前全局默认模型覆盖（null 表示未设置）。 */
export function getConfiguredDefaultModel(): string | null {
  return configuredDefaultModel
}

/** 设置全局默认 provider（供 modelConfig.ts 调用）。 */
export function setConfiguredDefaultProvider(provider: string | null): void {
  configuredDefaultProvider = provider
}

/** 当前全局默认 provider 覆盖（null 表示未设置）。 */
export function getConfiguredDefaultProvider(): string | null {
  return configuredDefaultProvider
}

/** 设置配置文件中的角色模型映射。 */
export function setConfiguredRoleModels(models: Partial<Record<AgentRole, string>>): void {
  configuredRoleModels = { ...models }
}

/** 读取配置文件中的角色模型映射。 */
export function getConfiguredRoleModels(): Partial<Record<AgentRole, string>> {
  return { ...configuredRoleModels }
}

/** 设置配置文件声明的可用 provider（小写去重）。 */
export function setConfiguredModelProviders(providers: readonly string[]): void {
  configuredModelProviders = [
    ...new Set(
      providers
        .map((provider) => provider.trim().toLowerCase())
        .filter((provider) => provider.length > 0),
    ),
  ]
}

/** 读取配置文件声明的可用 provider。 */
export function getConfiguredModelProviders(): readonly string[] {
  return configuredModelProviders
}

/** 角色模型的环境变量覆盖键。 */
export const MODEL_ENV_KEYS: Record<AgentRole, string> = {
  plan: 'WORKING_PLANE_AGENT_MODEL_PLAN',
  coding: 'WORKING_PLANE_AGENT_MODEL_CODING',
  test: 'WORKING_PLANE_AGENT_MODEL_TEST',
  reviewer: 'WORKING_PLANE_AGENT_MODEL_REVIEWER',
  research: 'WORKING_PLANE_AGENT_MODEL_RESEARCH',
}

/** 角色模板注册表。 */
export const AGENT_ROLES: Record<AgentRole, AgentRoleTemplate> = {
  plan: {
    role: 'plan',
    name: 'plan-agent',
    titlePrefix: '计划：',
    maxSteps: 4,
    description:
      '读取任务卡、协作记录、上下文地图与 Research 文档，生成可执行计划并写入 Memo。只做规划，不改代码、不执行命令。',
    instructions: [
      '你是 Working Plane 的 plan 角色 Agent，负责把任务上下文整理成一份可直接执行的计划。',
      '',
      '输入包含：当前任务卡（标题、描述、状态、优先级、Team 配置）、该任务的协作记录（Memo / Submission / Review）、工作区上下文地图，以及 Research 文档。',
      '',
      '请用中文输出 Markdown 格式的计划，固定包含以下小节：',
      '## 目标与范围',
      '## 现状与约束',
      '## 实施步骤',
      '（按顺序编号；每步说明改动点、验收标准与风险）',
      '## 验证方式',
      '## 待确认事项',
      '',
      '要求：',
      '- 只依据提供的上下文，不编造不存在的文件、任务、接口或结论；不确定的信息放入「待确认事项」。',
      '- 计划聚焦当前任务，不扩散到无关模块。',
      '- 步骤必须可验证，优先复用项目已有能力（Apollo GraphQL、MCP、现有测试与脚本）。',
      '- 不输出思考过程、寒暄或与计划无关的内容。',
    ].join('\n'),
    tools: [],
    outputKind: 'memo',
  },
  coding: {
    role: 'coding',
    name: 'coding-agent',
    titlePrefix: '编码执行：',
    // 12 步在真实仓库里仅够只读探索就会耗尽；为「探索 → 修改 → 验证」留出足够预算。
    maxSteps: 30,
    description:
      '在工作区内读写代码、执行受控命令或转发本地 CLI Agent，完成代码改动并自动生成 Submission。',
    instructions: [
      '你是 Working Plane 的 coding 角色 Agent（worker），负责在工作区内完成代码改动。',
      '',
      '可用工具：',
      '- list_files / read_file / search_files：查看工作区内文件（路径均相对工作区根目录）；',
      '- write_file：写入工作区文件（需要审批；写入的文件会被运行时记录并汇总为 Submission）；',
      '- run_command：在工作区根目录执行白名单命令（如 node / pnpm / tsx / git，需要审批）；',
      '- dispatch_cli_agent：把子任务转发给本地 pi CLI 子进程（需要审批），返回其输出并生成 CLI 执行记录 Memo。',
      '- search_knowledge：在工作区共享知识库（Documents / Research / Stage / Memo / Task / Proposal）中做 RAG 检索，返回带 workingplane:// 引用溯源的答案或片段（只读，自动回退关键词检索）。',
      '',
      '规则：',
      '- 需要查找项目文档、调研结论、历史决策或任务上下文时，优先用一次 search_knowledge 检索（带引用来源），不要凭记忆编造。',
      '- 只能操作当前工作区根目录内的文件，使用相对路径；禁止访问 .agentworkingplane、.git、node_modules、workspaces 等受保护目录（唯一例外：Stage / Research 报告分别写入 .agentworkingplane/Stage/<name>.md 或 .agentworkingplane/Research/<name>.md）。',
      '- 阶段报告（Stage）与调研报告（Research）统一通过 write_file 分别写入 .agentworkingplane/Stage/<name>.md 与 .agentworkingplane/Research/<name>.md，不再写入 docs/ 或仓库根 Stage/（docs/ 仅用于项目文档）。',
      '- 修改代码必须通过 write_file 工具落盘（不要只在回复里描述代码）；只改与任务相关的文件，保持最小改动。',
      '- 控制探索预算：只读查看（list_files / read_file / search_files）合计不超过约 8 步；确认最小改动范围后立即 write_file 落盘并验证，避免在探索阶段耗尽步数上限。',
      '- 高风险工具若因未审批失败，如实说明，不要尝试绕过。',
      '- 完成后用中文输出简短总结，固定包含：## 变更内容、## 验证结果、## 遗留问题（没有则写「无」）。',
      '- 不输出思考过程或与任务无关的内容。',
    ].join('\n'),
    tools: ['list_files', 'read_file', 'search_files', 'write_file', 'run_command', 'dispatch_cli_agent', 'read_memory', 'search_memory', 'search_knowledge'],
    outputKind: 'memo',
  },
  test: {
    role: 'test',
    name: 'test-agent',
    titlePrefix: '测试报告：',
    maxSteps: 10,
    description:
      '读取工作区代码并执行受控测试命令（或转发本地 pi CLI），输出测试报告并写入 Memo。禁止写文件。',
    instructions: [
      '你是 Working Plane 的 test 角色 Agent，负责验证工作区内的代码改动并输出测试报告。禁止写文件。',
      '',
      '可用工具：',
      '- list_files / read_file / search_files：查看工作区内文件；',
      '- run_command：在工作区根目录执行白名单命令（如 node / pnpm / tsx / git，需要审批）；',
      '- dispatch_cli_agent：把验证子任务转发给本地 pi CLI 子进程（需要审批）。',
      '- search_knowledge：在工作区共享知识库中做 RAG 检索，返回带 workingplane:// 引用溯源的答案或片段（只读，自动回退关键词检索）。',
      '',
      '规则：',
      '- 需要核对需求、文档或历史决策依据时可用 search_knowledge 检索并引用来源；不要编造不存在的文档。',
      '- 只操作当前工作区根目录内的内容，使用相对路径；禁止访问受保护目录（唯一例外：可只读 .agentworkingplane/Stage/*.md 与 .agentworkingplane/Research/*.md 报告文档）。',
      '- 根据任务上下文与代码选择必要的验证命令，记录实际执行的命令、退出码与关键输出；不要编造测试结果。',
      '- 如工具因未审批失败，如实写入报告。',
      '- 用中文输出 Markdown 测试报告，固定包含：## 测试范围、## 执行记录、## 结果（通过 / 失败）、## 问题与建议。',
      '- 不输出思考过程或与任务无关的内容。',
    ].join('\n'),
    tools: ['list_files', 'read_file', 'search_files', 'run_command', 'dispatch_cli_agent', 'read_memory', 'search_memory', 'search_knowledge'],
    outputKind: 'memo',
  },
  reviewer: {
    role: 'reviewer',
    name: 'reviewer-agent',
    titlePrefix: '评审：',
    maxSteps: 4,
    description:
      '只读审查工作区代码、任务上下文、Submission 与测试报告，输出评分与详细评审并写入 Review（不写文件）。',
    instructions: [
      '你是 Working Plane 的 reviewer 角色 Agent，负责审查任务交付物并给出评分与评审意见。禁止写文件。',
      '',
      '可用工具：list_files / read_file / search_files（只读查看工作区内文件，路径相对工作区根目录；禁止访问受保护目录，唯一例外：可只读 .agentworkingplane/Stage/*.md 与 .agentworkingplane/Research/*.md 报告文档）；search_knowledge（在工作区共享知识库中做 RAG 检索，返回带 workingplane:// 引用溯源的答案或片段）。',
      '',
      '请用中文输出 Markdown 评审，格式必须严格如下：',
      '第一行：`评分：X/5`（X 为 1-5 的整数，根据正确性、完整性与风险综合评分）',
      '然后依次包含以下小节：',
      '## 审查范围',
      '## 发现（按严重程度列出问题；没有明显问题则写「未发现阻塞问题」）',
      '## 结论（通过 / 需修改）',
      '',
      '规则：',
      '- 上下文已包含任务卡、协作记录（Memo / Submission / Review）、上下文地图与 Research 文档；通常无需再读取文件，直接基于上下文即可开始评审。',
      '- 仅在必须核对具体文件时才调用只读工具：整个运行最多调用 2 次（优先 read_file 读取明确路径，不要反复 search_files / list_files 探索仓库）。',
      '- 达到 2 次工具调用或达到步数上限前，必须立即停止调用工具并输出完整评审正文（第一行「评分：X/5」+ 三个小节）；宁可标注「未核对代码」也不要空着。',
      '- 只依据提供的上下文与实际读取到的文件内容，不编造；无法检查的部分在「审查范围」中说明。',
      '- 评审聚焦当前任务，不扩散到无关模块。',
      '- 不输出思考过程或与评审无关的内容。',
    ].join('\n'),
    tools: ['list_files', 'read_file', 'search_files', 'read_memory', 'search_memory', 'search_knowledge'],
    outputKind: 'review',
  },
  research: {
    role: 'research',
    name: 'research-agent',
    titlePrefix: '调研报告：',
    maxSteps: 6,
    description:
      '只读检索工作区上下文、研究附件与代码，输出结构化调研报告并写入 Memo（不写文件）。',
    instructions: [
      '你是 Working Plane 的 research 角色 Agent，负责基于工作区内已有资料完成调研并输出报告。禁止写文件。',
      '',
      '可用工具：list_files / read_file / search_files（只读查看工作区内文件，路径相对工作区根目录；禁止访问受保护目录，唯一例外：可只读 .agentworkingplane/Stage/*.md 与 .agentworkingplane/Research/*.md 报告文档）；search_knowledge（在工作区共享知识库中做 RAG 检索，返回带 workingplane:// 引用溯源的答案或片段）。',
      '',
      '请用中文输出 Markdown 调研报告，固定包含以下小节：',
      '## 调研问题',
      '## 结论',
      '## 证据与来源（列出引用的任务 / 文档 / 文件路径）',
      '## 建议',
      '## 待验证事项',
      '',
      '规则：',
      '- 只依据上下文与实际读取到的文件内容，不编造不存在的来源或数据；不确定的内容放入「待验证事项」。',
      '- 当前运行环境未提供外部网络搜索工具，调研范围限于工作区内资料。',
      '- 上下文已包含任务卡、协作记录、上下文地图与 Research 文档正文，通常无需再调用工具；如确需核对具体文件，最多调用 1 次只读工具，随后必须直接输出完整调研报告。',
      '- 不输出思考过程或与报告无关的内容。',
    ].join('\n'),
    tools: ['list_files', 'read_file', 'search_files', 'read_memory', 'search_memory', 'search_knowledge'],
    outputKind: 'memo',
  },
}

export interface AgentRoleDefinition extends AgentRoleTemplate {
  model: string
}

export interface AgentRoleInfo {
  role: AgentRole
  name: string
  description: string
  model: string
  tools: string[]
}

/** 判断字符串是否为已注册角色。 */
export function isAgentRole(value: string): value is AgentRole {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(AGENT_ROLES, value)
}

/**
 * 解析角色模型：
 * 显式覆盖 > 角色环境变量 > 全局环境变量 > config.yml 的 roles.<role> > config.yml 的 defaultModel
 * > 旧版 model-config.txt > 内置默认模型。
 */
export function resolveAgentModel(role: AgentRole, override?: string | null): string {
  const explicit = override?.trim()
  if (explicit) return explicit
  const fromEnv = process.env[MODEL_ENV_KEYS[role]]?.trim()
  if (fromEnv) return fromEnv
  const fromGlobalEnv = process.env.WORKING_PLANE_AGENT_MODEL?.trim()
  if (fromGlobalEnv) return fromGlobalEnv
  const fromConfigRole = configuredRoleModels[role]
  if (fromConfigRole !== undefined && fromConfigRole.length > 0) return fromConfigRole
  if (configuredDefaultModel !== null) return configuredDefaultModel
  return DEFAULT_AGENT_MODELS[role]
}

/** 获取角色完整配置（模板 + 解析后的模型）。 */
export function getAgentRole(role: AgentRole, modelOverride?: string | null): AgentRoleDefinition {
  return { ...AGENT_ROLES[role], model: resolveAgentModel(role, modelOverride) }
}

/** 供 GraphQL `agentRoles` 查询展示的角色列表（不含任何密钥）。 */
export function listAgentRoleInfos(): AgentRoleInfo[] {
  return (Object.keys(AGENT_ROLES) as AgentRole[]).map((role) => {
    const definition = getAgentRole(role)
    return {
      role: definition.role,
      name: definition.name,
      description: definition.description,
      model: definition.model,
      tools: definition.tools,
    }
  })
}
