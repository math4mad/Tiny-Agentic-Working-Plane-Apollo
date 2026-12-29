/**
 * Project 页签的展示元数据：图标、标题与「添加视图」预览说明。
 */
import {
  Activity,
  Archive,
  BarChart3,
  BookMarked,
  CalendarDays,
  ClipboardCheck,
  Clock3,
  FileText,
  FolderOpen,
  Inbox,
  BrainCircuit,
  Workflow,
  GitCommitHorizontal,
  Layers,
  LayoutDashboard,
  Lightbulb,
  List,
  MessageSquare,
  Package,
  Paperclip,
  ScrollText,
  SquareKanban,
  type LucideIcon,
} from 'lucide-react'
import type { ProjectTabId } from '@/domain/projectTabs'

/** 单个 Project 页签定义。 */
export interface ProjectTabDef {
  id: ProjectTabId
  label: string
  hint: string
  icon: LucideIcon
}

/** 全部页签元数据；数组顺序同时作为「添加视图」选择器的展示顺序。 */
export const PROJECT_TAB_DEFS: ReadonlyArray<ProjectTabDef> = [
  {
    id: 'overview',
    label: '项目总览',
    hint: '项目 README 与概览',
    icon: LayoutDashboard,
  },
  {
    id: 'board',
    label: '看板',
    hint: '按状态查看任务卡与拖拽换列',
    icon: SquareKanban,
  },
  {
    id: 'chat',
    label: '对话',
    hint: '与服务端 Agent 围绕项目任务对话',
    icon: MessageSquare,
  },
  {
    id: 'runs',
    label: '运行',
    hint: 'Agent 运行生命周期、失败诊断与 Trace 面板',
    icon: Activity,
  },
  {
    id: 'calendar',
    label: '日历',
    hint: '按月查看任务到期日，拖拽安排日期',
    icon: CalendarDays,
  },
  {
    id: 'forms',
    label: '表单',
    hint: '按模板添加任务，大弹窗创建 / 编辑任务表单',
    icon: FileText,
  },
  {
    id: 'proposals',
    label: '提案',
    hint: '把复杂任务聚合成总卡片，实时聚合进度',
    icon: Layers,
  },
  {
    id: 'modules',
    label: '模块',
    hint: '按交付范围与时间边界组织任务，查看模块实时进度',
    icon: Package,
  },
  {
    id: 'attachments',
    label: '附件',
    hint: '上传、浏览、插入文档与导出项目附件',
    icon: Paperclip,
  },
  {
    id: 'local',
    label: '本地文件',
    hint: '选择本地文件夹或文件，直接浏览并导入为项目附件',
    icon: FolderOpen,
  },
  {
    id: 'list',
    label: '列表',
    hint: '按状态筛选并快速添加任务',
    icon: List,
  },
  {
    id: 'pending',
    label: '暂缓',
    hint: '提出了但现在不需要执行的任务',
    icon: Clock3,
  },
  {
    id: 'archive',
    label: '归档完成',
    hint: '已完成并归档的任务记录',
    icon: Archive,
  },
  {
    id: 'timeline',
    label: '时间线',
    hint: '项目时间线（暂留）',
    icon: ScrollText,
  },
  {
    id: 'stage',
    label: '阶段总结',
    hint: '读取 .agentworkingplane/Stage/*.md 阶段文档',
    icon: ScrollText,
  },
  {
    id: 'git',
    label: '代码树',
    hint: '查看仓库提交与 worktree',
    icon: GitCommitHorizontal,
  },
  {
    id: 'research',
    label: '调研文档',
    hint: '读取 .agentworkingplane/Research 研究报告',
    icon: FileText,
  },
  {
    id: 'references',
    label: '参考资料',
    hint: '外部网页 / 书籍 / 工具链接索引与阅读备注',
    icon: BookMarked,
  },
  {
    id: 'retro',
    label: '复盘沉淀',
    hint: '跨阶段的踩坑教训、最佳实践与可复用规则',
    icon: Lightbulb,
  },
  {
    id: 'triage',
    label: '分诊',
    hint: '待分诊队列、接受/拒绝/重复/稍后与规则、父子自动规则',
    icon: Inbox,
  },
  {
    id: 'automations',
    label: '自动化',
    hint: '定时 / 任务事件 / webhook 触发 Agent 工作流与运行历史',
    icon: Workflow,
  },
  {
    id: 'insights',
    label: '洞察',
    hint: '完成率、Lead/Cycle Time、Review 等待与按委派者度量',
    icon: BarChart3,
  },
  {
    id: 'documents',
    label: '文档',
    hint: '项目知识库：模板、嵌套、版本历史、评论与分享链接',
    icon: FileText,
  },
  {
    id: 'rag',
    label: '知识检索',
    hint: 'RAG（LightRAG）：同步工作区共享知识，语义检索并溯源引用',
    icon: BrainCircuit,
  },
  {
    id: 'review',
    label: '评审队列',
    hint: '待人工评审 / Agent 审阅中 / 已通过 + PR/commit/branch 关联',
    icon: ClipboardCheck,
  },
]

/** 按 id 索引的页签元数据。 */
export const PROJECT_TAB_META: Record<ProjectTabId, ProjectTabDef> = Object.fromEntries(
  PROJECT_TAB_DEFS.map((def) => [def.id, def]),
) as Record<ProjectTabId, ProjectTabDef>
