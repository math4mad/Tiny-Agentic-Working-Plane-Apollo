/**
 * 任务表单模板（参照 Jira Forms）：用于「Forms 表单」页签的模板选择与
 * 大弹窗任务表单（TaskFormDialog）预填。
 *
 * 当前以「单个任务」工作流为主；后续 Proposals 与六步法可继续扩展模板定义。
 */
import type { TaskPriority } from './task'

/** 模板标识。 */
export type TaskTemplateId =
  | 'blank'
  | 'feature'
  | 'bug'
  | 'incident'
  | 'tech-review'
  | 'change-request'

/** 图标键：由界面映射到 lucide-react 组件。 */
export type TaskTemplateIcon = 'file' | 'sparkles' | 'bug' | 'alert' | 'search' | 'refresh'

/** 一个任务模板的元数据与预填内容。 */
export interface TaskTemplate {
  id: TaskTemplateId
  name: string
  description: string
  icon: TaskTemplateIcon
  /** 卡片 / 标签上显示的简短分类。 */
  category: string
  titlePlaceholder: string
  descriptionPlaceholder: string
  defaultTitle: string
  defaultNotes: string
  defaultPriority: TaskPriority
  defaultTags: string[]
}

/** 全部内置任务模板（顺序即模板选择器展示顺序）。 */
export const TASK_TEMPLATES: readonly TaskTemplate[] = [
  {
    id: 'blank',
    name: '空白表单',
    description: '从空白任务开始，自由填写标题、描述与宏信息。',
    icon: 'file',
    category: '任务',
    titlePlaceholder: '输入任务标题',
    descriptionPlaceholder: '描述任务背景、目标与验收标准…（支持 Markdown）',
    defaultTitle: '',
    defaultNotes: '',
    defaultPriority: 'medium',
    defaultTags: [],
  },
  {
    id: 'feature',
    name: '功能请求',
    description: '描述新功能的需求背景、预期价值与验收标准。',
    icon: 'sparkles',
    category: '功能',
    titlePlaceholder: '例如：为项目增加导出功能',
    descriptionPlaceholder: '说明功能用途、好处以及对当前工作流的影响…',
    defaultTitle: '',
    defaultNotes:
      '## 背景与目标\n\n\n## 功能描述\n\n\n## 验收标准\n\n- \n- \n',
    defaultPriority: 'medium',
    defaultTags: ['Feature'],
  },
  {
    id: 'bug',
    name: '缺陷报告',
    description: '记录可复现的问题、期望结果与实际结果。',
    icon: 'bug',
    category: '缺陷',
    titlePlaceholder: '例如：看板拖拽后状态未保存',
    descriptionPlaceholder: '描述问题现象、复现步骤与期望结果…',
    defaultTitle: '',
    defaultNotes:
      '## 问题描述\n\n\n## 复现步骤\n\n1. \n2. \n\n## 期望结果\n\n\n## 实际结果\n\n',
    defaultPriority: 'high',
    defaultTags: ['Fix-Bug'],
  },
  {
    id: 'incident',
    name: '事件报告',
    description: '记录线上事件的影响范围、处理进展与后续改进。',
    icon: 'alert',
    category: '事件',
    titlePlaceholder: '例如：服务中断事件复盘',
    descriptionPlaceholder: '描述事件经过、影响范围与处理措施…',
    defaultTitle: '',
    defaultNotes:
      '## 事件概述\n\n\n## 影响范围\n\n\n## 处理进展\n\n\n## 后续改进\n\n- \n',
    defaultPriority: 'high',
    defaultTags: [],
  },
  {
    id: 'tech-review',
    name: '技术审查',
    description: '发起方案或代码审查，明确审查范围与关注点。',
    icon: 'search',
    category: '审查',
    titlePlaceholder: '例如：附件上传方案技术审查',
    descriptionPlaceholder: '说明审查对象、范围与关注重点…',
    defaultTitle: '',
    defaultNotes:
      '## 审查范围\n\n\n## 关注点\n\n- \n- \n\n## 结论\n\n',
    defaultPriority: 'medium',
    defaultTags: ['Research'],
  },
  {
    id: 'change-request',
    name: '变更请求',
    description: '提出变更内容、影响评估与回滚方案。',
    icon: 'refresh',
    category: '变更',
    titlePlaceholder: '例如：调整任务状态流转规则',
    descriptionPlaceholder: '描述变更内容、影响范围与回滚方案…',
    defaultTitle: '',
    defaultNotes:
      '## 变更内容\n\n\n## 影响评估\n\n\n## 回滚方案\n\n',
    defaultPriority: 'medium',
    defaultTags: [],
  },
]

/** 按 id 取模板；未命中回退空白表单。 */
export function getTaskTemplate(id: TaskTemplateId): TaskTemplate {
  return TASK_TEMPLATES.find((template) => template.id === id) ?? TASK_TEMPLATES[0]
}
