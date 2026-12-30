/**
 * 设置面板的分区注册表：导航与搜索都从这里读取，新增分区只需追加一项。
 */
import { BarChart3, BookOpen, Bot, Cable, FileText, Languages, MonitorCog, Plug, ScrollText, Server, Settings2, ShieldCheck, type LucideIcon } from 'lucide-react'
import type { TranslateTextFn } from '@/i18n'
import type { SettingsSectionId } from '@/store/uiSlice'

/** 设置分区的分组 id。 */
export type SettingsGroupId = 'preferences' | 'workspace' | 'integration' | 'instance'

/** 导航分组定义。 */
export interface SettingsGroupDef {
  id: SettingsGroupId
  label: string
}

/** 单个设置分区定义。 */
export interface SettingsSectionDef {
  id: SettingsSectionId
  label: string
  group: SettingsGroupId
  hint: string
  icon: LucideIcon
  /** 搜索命中的补充关键词（例如「深色」「主题」「MCP」）。 */
  keywords: string[]
  /** 仅实例所有者 / 实例管理员可见。 */
  adminOnly?: boolean
}

/** 导航分组顺序。 */
export const SETTINGS_GROUPS: ReadonlyArray<SettingsGroupDef> = [
  { id: 'preferences', label: '偏好' },
  { id: 'workspace', label: '工作区' },
  { id: 'integration', label: '集成' },
  { id: 'instance', label: '实例' },
]

/** 全部设置分区。 */
export const SETTINGS_SECTIONS: ReadonlyArray<SettingsSectionDef> = [
  {
    id: 'appearance',
    label: '外观',
    group: 'preferences',
    hint: '主题、配色、字号与对比度',
    icon: MonitorCog,
    keywords: ['主题', '配色', '调色板', '字号', '对比度', '深色', '浅色', 'theme', 'palette', 'appearance'],
  },
  {
    id: 'markdown',
    label: 'Markdown 样式',
    group: 'preferences',
    hint: 'Markdown 文件的字体、间距与版式预设',
    icon: FileText,
    keywords: [
      'Markdown',
      'markdown',
      'md',
      '样式',
      '预设',
      '排版',
      '字体',
      '阅读',
      'T3',
      'T3 Code',
      'preview',
      'style',
      'preset',
    ],
  },
  {
    id: 'language',
    label: '语言',
    group: 'preferences',
    hint: '只翻译应用界面，你写的内容保持原文。',
    icon: Languages,
    keywords: ['中文', '英文', '语言', '界面', '翻译', 'language', 'english', 'chinese', 'locale'],
  },
  {
    id: 'workspace',
    label: '工作区',
    group: 'workspace',
    hint: '工作区成员、上下文地图与研究报告',
    icon: Settings2,
    keywords: ['目录', '仓库', '上下文', '地图', 'Research', '路径', 'workspace'],
  },
  {
    id: 'experts',
    label: '专家与助手',
    group: 'workspace',
    hint: '持久化专家配置、助手市场模板与模型可用性检查',
    icon: Bot,
    keywords: [
      '专家',
      '助手',
      'Assistant',
      'Expert',
      '模板',
      '市场',
      'Job',
      '技能',
      '模型',
      '审批',
      'experts',
      'assistant',
      'template',
    ],
  },
  {
    id: 'memory',
    label: '记忆与规则',
    group: 'workspace',
    hint: '工作区共享规则与专家 Notes（Background / Lessons / Done）',
    icon: BookOpen,
    keywords: [
      '记忆',
      '规则',
      'Notes',
      'Background',
      'Lessons',
      'Done',
      '常驻',
      '经验',
      '完成记录',
      'memory',
      'rules',
      'lesson',
    ],
  },
  {
    id: 'agent',
    label: 'Agent 连接',
    group: 'integration',
    hint: 'Agent API Token 与权限范围',
    icon: Plug,
    keywords: ['MCP', 'Agent', 'Token', '连接', '工具', '权限', 'scope', '配置', '调用'],
  },
  {
    id: 'localRuntimes',
    label: '本地 Runtime',
    group: 'integration',
    hint: '本地 CLI daemon（pi / opencode）、daemon Token、项目仓库绑定',
    icon: Server,
    keywords: [
      '本地',
      'Runtime',
      'Runtime',
      'daemon',
      'CLI',
      'pi',
      'opencode',
      'worktree',
      '仓库',
      'GitHub',
      'Token',
      '本地 Agent',
    ],
  },
  {
    id: 'guidance',
    label: 'Agent guidance',
    group: 'workspace',
    hint: '工作区 / 项目级 Agent 指引与版本历史（项目覆盖工作区）',
    icon: ScrollText,
    keywords: ['guidance', '指引', '规则', '提示词', '项目', '工作区', '版本'],
  },
  {
    id: 'connectors',
    label: 'MCP connectors',
    group: 'integration',
    hint: '外部 MCP Server 白名单、工具白名单、只读与审批策略',
    icon: Cable,
    keywords: ['MCP', 'connector', '工具', '外部', '白名单', '审计', 'approval'],
  },
  {
    id: 'usage',
    label: '用量与成本',
    group: 'workspace',
    hint: '模型调用账本、每日趋势与估算费用',
    icon: BarChart3,
    keywords: [
      '用量',
      '成本',
      '费用',
      'Token',
      'token',
      '调用',
      '账本',
      'usage',
      'cost',
      'ledger',
      '模型',
    ],
  },
  {
    id: 'instance',
    label: '实例管理',
    group: 'instance',
    hint: '账号、工作区、Agent Fleet、审计与实例设置',
    icon: ShieldCheck,
    keywords: [
      '实例',
      '管理员',
      '所有者',
      '账号',
      '用户',
      '禁用',
      '审计',
      'Fleet',
      'Token',
      '注册',
      'instance',
      'admin',
      'audit',
    ],
    adminOnly: true,
  },
]

/** 按权限过滤可见分区。 */
export function visibleSettingsSections(canAdmin: boolean): SettingsSectionDef[] {
  return SETTINGS_SECTIONS.filter((section) => section.adminOnly !== true || canAdmin)
}

/** 按关键词过滤设置分区；空查询返回全部分区（按当前语言翻译后匹配）。 */
export function filterSettingsSections(
  query: string,
  t: TranslateTextFn,
  sections: ReadonlyArray<SettingsSectionDef> = SETTINGS_SECTIONS,
): SettingsSectionDef[] {
  const keyword = query.trim().toLowerCase()
  if (keyword.length === 0) return [...sections]
  return sections.filter((section) => {
    const haystack = [section.label, section.hint, ...section.keywords]
      .map((text) => t(text))
      .join(' ')
      .toLowerCase()
    return haystack.includes(keyword)
  })
}
