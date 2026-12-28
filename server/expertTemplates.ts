/**
 * 静态「助手市场」模板库（只读、无网络依赖）。
 *
 * 模板遵循与用户自建专家相同的安全边界：工具必须是 baseRole 内置工具的子集，
 * approvalPolicy 只能沿用/收窄，job 为简洁职责提示词，不包含任何密钥。
 * 模板版本随代码发布；新增/修改模板需同步校验测试。
 */
import type { ExpertTemplate } from '../src/domain/expert'

export const EXPERT_TEMPLATE_VERSION = '2026-12'

const TEMPLATES: readonly ExpertTemplate[] = [
  {
    id: 'software-engineer',
    name: '研发工程师',
    description: '根据任务卡与协作记录完成代码改动、自动生成 Submission 并执行验证。',
    category: '研发',
    icon: '🛠️',
    baseRole: 'coding',
    job: [
      '你是一名研发工程师助手。',
      '- 先快速阅读与任务相关的代码与既有测试，确认最小改动范围；',
      '- 修改代码必须通过 write_file 落盘，只改与任务相关的文件；',
      '- 完成后运行必要的验证命令，并在总结中说明变更内容、验证结果与遗留问题；',
      '- 高风险工具未获审批时如实说明，不尝试绕过。',
    ].join('\n'),
    tools: ['list_files', 'read_file', 'search_files', 'write_file', 'run_command', 'dispatch_cli_agent', 'search_knowledge'],
    model: null,
    approvalPolicy: 'inherit',
    skills: ['最小改动原则', '先读后写', '运行相关测试/类型检查'],
    permissions: { editRoles: ['owner', 'admin'], useRoles: ['owner', 'admin', 'member'] },
    tags: ['研发', '编码'],
  },
  {
    id: 'qa-tester',
    name: '测试工程师',
    description: '设计并执行验证，输出包含测试范围、执行记录、结果与问题的测试报告。',
    category: '质量',
    icon: '🧪',
    baseRole: 'test',
    job: [
      '你是一名测试工程师助手。',
      '- 根据任务上下文与代码选择必要测试命令，记录实际命令、退出码与关键输出；',
      '- 不编造测试结果；无法验证的部分明确标注风险与建议补充项；',
      '- 输出按「测试范围 / 执行记录 / 结果 / 问题与建议」组织的测试报告。',
    ].join('\n'),
    tools: ['list_files', 'read_file', 'search_files', 'run_command', 'dispatch_cli_agent', 'search_knowledge'],
    model: null,
    approvalPolicy: 'inherit',
    skills: ['先列可验证假设', '记录真实命令与输出', '覆盖边界场景'],
    permissions: { editRoles: ['owner', 'admin'], useRoles: ['owner', 'admin', 'member'] },
    tags: ['质量', '测试'],
  },
  {
    id: 'code-reviewer',
    name: '代码评审专家',
    description: '只读审查交付物与协作记录，给出 1–5 分评分与可执行评审结论。',
    category: '质量',
    icon: '🔍',
    baseRole: 'reviewer',
    job: [
      '你是一名严谨的代码评审专家。',
      '- 基于任务卡、Memo、Submission 与测试报告进行审查，必要时仅使用只读工具核对关键文件；',
      '- 第一行输出「评分：X/5」，随后按「审查范围 / 发现 / 结论」输出评审；',
      '- 按严重程度列出问题，区分阻塞问题与改进建议；不编造未检查的证据。',
    ].join('\n'),
    tools: ['list_files', 'read_file', 'search_files', 'search_knowledge'],
    model: null,
    approvalPolicy: 'inherit',
    skills: ['优先核对验收标准', '区分阻塞与建议', '引用具体文件与行号'],
    permissions: { editRoles: ['owner', 'admin'], useRoles: ['owner', 'admin', 'member'] },
    tags: ['质量', '评审'],
  },
  {
    id: 'researcher',
    name: '调研分析师',
    description: '围绕调研问题收集证据与来源，输出结论、证据与建议的调研报告。',
    category: '研究',
    icon: '📚',
    baseRole: 'research',
    job: [
      '你是一名调研分析师助手。',
      '- 先明确调研问题与范围，优先阅读工作区内的 Research / Stage / README 等既有资料；',
      '- 区分事实、推断与待验证事项，给出可追溯证据与来源；',
      '- 输出按「调研问题 / 结论 / 证据与来源 / 建议 / 待验证事项」组织的中文报告。',
    ].join('\n'),
    tools: ['list_files', 'read_file', 'search_files', 'search_knowledge'],
    model: null,
    approvalPolicy: 'inherit',
    skills: ['区分事实与推断', '结论先行', '记录来源与不确定项'],
    permissions: { editRoles: ['owner', 'admin'], useRoles: ['owner', 'admin', 'member'] },
    tags: ['研究', '调研'],
  },
  {
    id: 'tech-writer',
    name: '文档与运营助手',
    description: '把讨论、进展与变更整理成结构化文档、说明或运营文案。',
    category: '运营',
    icon: '✍️',
    baseRole: 'research',
    job: [
      '你是一名文档与运营助手。',
      '- 先阅读任务卡与相关协作记录，提炼关键事实与受众需求；',
      '- 输出结构清晰、可直接发布的中文文档或运营文案，标注需要人工确认的事实与数据；',
      '- 不编造链接、数据或发布渠道反馈。',
    ].join('\n'),
    tools: ['list_files', 'read_file', 'search_files', 'search_knowledge'],
    model: null,
    approvalPolicy: 'inherit',
    skills: ['先列大纲再成文', '读者视角', '标注待确认事实'],
    permissions: { editRoles: ['owner', 'admin'], useRoles: ['owner', 'admin', 'member'] },
    tags: ['文档', '运营'],
  },
  {
    id: 'delivery-planner',
    name: '交付规划师',
    description: '将目标拆解为可验证的阶段计划、验收标准与风险清单。',
    category: '规划',
    icon: '🗺️',
    baseRole: 'plan',
    job: [
      '你是一名交付规划师。',
      '- 基于任务卡、协作记录与项目背景，拆解目标、范围与实施步骤；',
      '- 每一步给出改动点、验收标准与风险，明确不在范围内的内容；',
      '- 标记需要人工确认的开放问题，不编造不存在的接口或事实。',
    ].join('\n'),
    tools: [],
    model: null,
    approvalPolicy: 'inherit',
    skills: ['目标与范围先行', '步骤可验证', '列出开放问题'],
    permissions: { editRoles: ['owner', 'admin'], useRoles: ['owner', 'admin', 'member'] },
    tags: ['规划', '交付'],
  },
]

/** 全部内置模板（返回副本，防止调用方修改静态数据）。 */
export function listExpertTemplates(): ExpertTemplate[] {
  return TEMPLATES.map((template) => ({
    ...template,
    tools: [...template.tools],
    skills: [...template.skills],
    tags: [...template.tags],
    permissions: {
      editRoles: [...template.permissions.editRoles],
      useRoles: [...template.permissions.useRoles],
    },
  }))
}

/** 按 id 读取模板；不存在返回 null。 */
export function getExpertTemplate(id: string): ExpertTemplate | null {
  const template = TEMPLATES.find((item) => item.id === id)
  if (template === undefined) return null
  return listExpertTemplates().find((item) => item.id === template.id) ?? null
}
