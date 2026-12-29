/**
 * Asana 吸纳 P0-4：Project Templates / Workflow Bundles 画廊的内置模板包。
 *
 * 每个模板都是合法的 Project Config 包（schemaVersion 1 / kind workingplane.project-config），
 * 创建项目后复用 importProjectConfig 导入工作流、SavedView、Skill、Agent guidance 与 starter tasks。
 */
import type {
  ProjectConfigPackage,
  ProjectConfigSavedView,
  ProjectConfigSkill,
  ProjectConfigStarterTask,
  ProjectConfigWorkflow,
} from './projectConfig'
import { CONFIG_KIND, CONFIG_SCHEMA_VERSION } from './projectConfig'
import { normalizeStatusDisplayMap } from './workflowSettings'
import { TASK_TEMPLATES } from './taskTemplates'
import type { EstimateSystem } from './estimate'

export interface ProjectTemplateDef {
  id: string
  name: string
  category: string
  icon: string
  description: string
  highlights: string[]
  estimateSystem: EstimateSystem
  workflow: {
    triageEnabled?: boolean
    autoCompleteChildrenOnParentDone?: boolean
    autoCompleteParentOnAllChildrenDone?: boolean
    timeTrackingEnabled?: boolean
  }
  overview: string
  agentGuidance: string
  savedViews: ProjectConfigSavedView[]
  skills: ProjectConfigSkill[]
  starterTasks: ProjectConfigStarterTask[]
}

function defaultWorkflow(overrides: ProjectTemplateDef['workflow'] = {}): ProjectConfigWorkflow {
  return {
    triageEnabled: overrides.triageEnabled === true,
    autoCompleteChildrenOnParentDone: overrides.autoCompleteChildrenOnParentDone === true,
    autoCompleteParentOnAllChildrenDone: overrides.autoCompleteParentOnAllChildrenDone === true,
    timeTrackingEnabled: overrides.timeTrackingEnabled === true,
    statusDisplay: normalizeStatusDisplayMap(undefined),
  }
}

function view(
  name: string,
  description: string,
  filters: Record<string, unknown>,
  overrides: Partial<ProjectConfigSavedView> = {},
): ProjectConfigSavedView {
  return {
    name,
    description,
    filters,
    groupBy: 'status',
    sortBy: 'updatedAt',
    sortDirection: 'desc',
    layout: 'list',
    visibleFields: [],
    isShared: true,
    pinned: false,
    ...overrides,
  }
}

function skill(name: string, description: string, instructions: string): ProjectConfigSkill {
  return { name, description, instructions, projectScoped: true, enabled: true }
}

function task(title: string, notes: string, priority: 'high' | 'medium' | 'low', tags: string[] = []): ProjectConfigStarterTask {
  return { title, notes, priority, bucket: 'inbox', tags }
}

/** 内置 5 个领域模板包。 */
export const PROJECT_TEMPLATES: readonly ProjectTemplateDef[] = [
  {
    id: 'software-delivery',
    name: '研发交付',
    category: 'Engineering',
    icon: '🚀',
    description: '从需求、设计、开发、测试到发布的端到端研发交付模板，含交付检查与验收视图。',
    highlights: ['需求 → 开发 → 测试 → 发布 starter tasks', '高优 / 待评审 SavedView', '交付验收 Skill 与 Agent guidance'],
    estimateSystem: 'points',
    workflow: {
      autoCompleteParentOnAllChildrenDone: true,
      timeTrackingEnabled: true,
    },
    overview: '# 研发交付\n\n按阶段推进需求交付，所有验收证据写回任务卡 Memo / Submission。',
    agentGuidance: '所有代码变更需附 commit 与测试结果；进入 review 前确保已有 Memo 或 Submission 证据。',
    savedViews: [
      view('高优待办', '高优先级未完成任务', { priorities: ['high'], statuses: ['open', 'in_progress'] }, { pinned: true }),
      view('待评审', '等待 Human 评审的任务', { statuses: ['review'] }, { layout: 'board', groupBy: 'priority' }),
      view('本周到期', '未来 7 天内到期', { due: 'week' }, { sortBy: 'dueDate', sortDirection: 'asc' }),
    ],
    skills: [
      skill(
        '交付验收检查',
        '研发任务进入 review 前的自检清单',
        '1. 验收标准逐条对照；2. 列出修改文件与 commit；3. 运行测试 / typecheck 并记录结果；4. 标注风险与未完成项。',
      ),
    ],
    starterTasks: [
      task('明确需求与验收标准', '记录背景、目标用户、成功指标与可验证的验收标准。', 'high'),
      task('完成技术设计与评审', '列出方案、备选方案、数据模型 / API 变更与风险。', 'medium'),
      task('开发与单元测试', '实现功能并补充自动化测试，确保现有检查通过。', 'high'),
      task('集成测试与缺陷修复', '执行回归验证并修复发现的问题。', 'medium'),
      task('发布与上线回顾', '记录发布步骤、观察指标与后续改进项。', 'low'),
    ],
  },
  {
    id: 'marketing-campaign',
    name: '营销活动',
    category: 'Marketing',
    icon: '📣',
    description: '活动策划、内容制作、渠道投放与复盘的一体化营销活动模板。',
    highlights: ['活动策划 → 内容 → 投放 → 复盘 starter tasks', '按标签筛选内容视图', '品牌语气 Skill'],
    estimateSystem: 'categories',
    workflow: { triageEnabled: false },
    overview: '# 营销活动\n\n从目标人群与核心信息出发，统一管理内容、渠道与上线节奏。',
    agentGuidance: '文案与视觉物料必须符合品牌语气指南；对外发布前需要 Human 确认。',
    savedViews: [
      view('内容制作', '按内容标签筛选', { tag: 'content', statuses: ['open', 'in_progress'] }, { layout: 'board' }),
      view('本周上线', '即将到期的活动任务', { due: 'week' }, { sortBy: 'dueDate', sortDirection: 'asc' }),
    ],
    skills: [
      skill(
        '品牌语气指南',
        '活动文案与对外沟通的语气规范',
        '文案简洁、以用户收益开头；避免夸大承诺；每个渠道提供一句行动号召（CTA）；对外物料列明审批人。',
      ),
    ],
    starterTasks: [
      task('明确活动目标与受众', '定义核心人群、预算、周期与可衡量成功指标。', 'high', ['strategy']),
      task('制定内容日历', '列出渠道、主题、负责人和发布时间。', 'medium', ['content']),
      task('制作核心内容素材', '完成文案、图片与落地页，并经过品牌检查。', 'medium', ['content']),
      task('渠道投放与监控', '按计划上线并记录关键指标与异常。', 'high', ['launch']),
      task('活动复盘', '汇总数据、有效做法与下次改进项。', 'low', ['retro']),
    ],
  },
  {
    id: 'ops-pmo',
    name: '运营 PMO',
    category: 'Operations',
    icon: '📊',
    description: '跨部门项目跟踪、里程碑、风险与周报节奏的运营 / PMO 模板。',
    highlights: ['里程碑 / 风险 / 周报 starter tasks', '工时与逾期视图', 'PMO 周报 Skill'],
    estimateSystem: 'time',
    workflow: {
      timeTrackingEnabled: true,
      autoCompleteParentOnAllChildrenDone: true,
    },
    overview: '# 运营 PMO\n\n以里程碑和风险为抓手的跨团队推进方式，保持周报节奏和决策留痕。',
    agentGuidance: '关注阻塞与逾期任务；周报仅汇总可见任务，引用任务 ID 和证据链接。',
    savedViews: [
      view('逾期风险', '已逾期任务', { due: 'overdue' }, { groupBy: 'priority', pinned: true }),
      view('进行中', '当前推进中的事项', { statuses: ['in_progress'] }, { layout: 'board' }),
      view('无负责人', '待分配任务', { assigneeId: 'unassigned' }, { groupBy: 'project' }),
    ],
    skills: [
      skill(
        'PMO 周报',
        '生成项目周报的结构化提示',
        '结构：本周完成 / 进行中 / 阻塞与风险 / 下周计划 / 需决策事项；每条需引用任务标题与负责人。',
      ),
    ],
    starterTasks: [
      task('确认项目范围与里程碑', '列出关键交付物、时间点与责任人。', 'high'),
      task('识别风险与依赖', '登记跨团队依赖、风险等级与缓解措施。', 'high'),
      task('建立周会与周报节奏', '约定同步频率、模板与信息归档位置。', 'medium'),
      task('跟踪执行与变更', '更新任务状态、工时与范围变更记录。', 'medium'),
      task('阶段验收与复盘', '对照里程碑验收并沉淀改进项。', 'low'),
    ],
  },
  {
    id: 'internal-service',
    name: '内部服务请求',
    category: 'Service',
    icon: '🛎️',
    description: 'IT / HR / 行政等内部请求受理与分诊模板，配合 Intake Form 与 Triage 使用。',
    highlights: ['Triage 分诊开启', '受理 → 处理 → 关闭 starter tasks', '服务台响应 Skill'],
    estimateSystem: 'none',
    workflow: { triageEnabled: true },
    overview: '# 内部服务请求\n\n统一收集内部请求、分诊优先级并记录处理过程与回访。',
    agentGuidance: '处理请求时先确认影响范围与紧急程度；涉及敏感数据时不要写入任务正文。',
    savedViews: [
      view('待分诊', '等待分诊的请求', { query: '' }, { layout: 'board' }),
      view('高优请求', '高优先级服务请求', { priorities: ['high'] }, { pinned: true }),
    ],
    skills: [
      skill(
        '服务台响应',
        '内部请求受理与升级规范',
        '首次响应说明受理人、预计时间与需要补充的信息；超时或高影响请求升级给负责人；关闭前确认请求人满意。',
      ),
    ],
    starterTasks: [
      task('登记请求信息', '记录请求人、影响范围、期望完成时间与复现步骤。', 'high'),
      task('分诊与分配', '确认优先级、类别与处理人。', 'high'),
      task('处理并记录进展', '记录操作步骤、临时方案与依赖。', 'medium'),
      task('回访与关闭', '确认问题解决并沉淀常见问题条目。', 'low'),
    ],
  },
  {
    id: 'personal-research',
    name: '个人研究',
    category: 'Research',
    icon: '🔬',
    description: '个人调研、资料收集、结论沉淀与分享的轻量研究模板。',
    highlights: ['问题 → 资料 → 结论 starter tasks', '资料 / 待读视图', '研究笔记 Skill'],
    estimateSystem: 'none',
    workflow: {},
    overview: '# 个人研究\n\n以问题驱动调研，保留来源证据与可复用的结论。',
    agentGuidance: '所有结论附来源链接或可复现证据；区分事实、推断与未解决问题。',
    savedViews: [
      view('资料收集', '带 research 标签的任务', { tag: 'research' }, { layout: 'board' }),
      view('待读', '未完成的研究事项', { statuses: ['open'] }, { sortBy: 'priority', sortDirection: 'desc' }),
    ],
    skills: [
      skill(
        '研究笔记',
        '调研记录与结论结构',
        '记录研究问题、假设、来源清单、关键发现、反例与下一步实验；引用需可追溯。',
      ),
    ],
    starterTasks: [
      task('定义研究问题', '写下要回答的核心问题、范围与判断标准。', 'high', ['research']),
      task('收集与整理资料', '记录来源、摘要与可信度评估。', 'medium', ['research']),
      task('形成结论与建议', '区分事实与推断，列出未决问题。', 'medium'),
      task('整理分享报告', '输出可复用的 Markdown 报告并归档链接。', 'low'),
    ],
  },
]

export function listProjectTemplateDefs(): readonly ProjectTemplateDef[] {
  return PROJECT_TEMPLATES
}

export function getProjectTemplateDef(id: string): ProjectTemplateDef | null {
  const normalized = id.trim()
  return PROJECT_TEMPLATES.find((template) => template.id === normalized) ?? null
}

/** 把模板定义构建为完整 Project Config 包（可直接交给 importProjectConfig）。 */
export function buildProjectTemplatePackage(
  template: ProjectTemplateDef,
  overrides: { projectName?: string | null } = {},
): ProjectConfigPackage {
  const projectName =
    typeof overrides.projectName === 'string' && overrides.projectName.trim().length > 0
      ? overrides.projectName.trim()
      : template.name
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    kind: CONFIG_KIND,
    exportedAt: '2026-12-29T00:00:00.000Z',
    source: { projectId: `template:${template.id}`, projectName },
    project: {
      name: projectName,
      description: template.description,
      overview: template.overview,
      estimateSystem: template.estimateSystem,
      workflow: defaultWorkflow(template.workflow),
      agentGuidance: template.agentGuidance,
    },
    savedViews: template.savedViews.map((item) => ({ ...item, filters: { ...item.filters }, visibleFields: [...item.visibleFields] })),
    triageRules: [],
    automations: [],
    experts: [],
    skills: template.skills.map((item) => ({ ...item })),
    taskTemplates: TASK_TEMPLATES.map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      category: item.category,
      defaultPriority: item.defaultPriority,
      defaultTags: [...item.defaultTags],
    })),
    starterTasks: template.starterTasks.map((item) => ({ ...item, tags: item.tags ? [...item.tags] : [] })),
  }
}

export function summarizeProjectTemplate(template: ProjectTemplateDef) {
  return {
    id: template.id,
    name: template.name,
    category: template.category,
    icon: template.icon,
    description: template.description,
    highlights: [...template.highlights],
    estimateSystem: template.estimateSystem,
    starterTaskCount: template.starterTasks.length,
    savedViewCount: template.savedViews.length,
    skillCount: template.skills.length,
    workflowSummary: [
      template.workflow.triageEnabled ? 'Triage' : null,
      template.workflow.timeTrackingEnabled ? 'Time Tracking' : null,
      template.workflow.autoCompleteParentOnAllChildrenDone ? '父子自动完成' : null,
    ]
      .filter((item): item is string => item !== null)
      .join(' · '),
  }
}
