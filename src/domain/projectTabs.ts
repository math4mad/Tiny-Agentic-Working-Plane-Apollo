/**
 * Project 视图页签配置：默认只显示总览与看板，其余页面通过「+」手动添加，
 * 顺序与显示列表按项目持久化到 localStorage。
 */

/** 全部可选的项目页签 id。 */
export const PROJECT_TAB_IDS = [
  'overview',
  'board',
  'chat',
  'runs',
  'calendar',
  'forms',
  'proposals',
  'modules',
  'attachments',
  'local',
  'list',
  'pending',
  'archive',
  'timeline',
  'stage',
  'git',
  'research',
  'references',
  'retro',
  'triage',
  'automations',
  'insights',
  'documents',
  'rag',
  'review',
] as const

/** 项目页签标识。 */
export type ProjectTabId = (typeof PROJECT_TAB_IDS)[number]

/** 项目页签分组（Asana P0-7 信息架构收敛：工作 / 协作与知识 / 自动化 / 治理）。 */
export const PROJECT_TAB_GROUPS = [
  {
    id: 'work',
    label: '工作',
    tabs: ['overview', 'list', 'board', 'calendar', 'timeline', 'pending', 'archive'],
  },
  {
    id: 'collaboration',
    label: '协作与知识',
    tabs: [
      'chat',
      'forms',
      'proposals',
      'modules',
      'attachments',
      'local',
      'documents',
      'references',
      'research',
      'stage',
      'retro',
      'rag',
    ],
  },
  {
    id: 'automation',
    label: '自动化',
    tabs: ['automations', 'triage', 'runs'],
  },
  {
    id: 'governance',
    label: '治理',
    tabs: ['insights', 'review', 'git'],
  },
] as const satisfies ReadonlyArray<{
  id: string
  label: string
  tabs: readonly ProjectTabId[]
}>

export type ProjectTabGroupId = (typeof PROJECT_TAB_GROUPS)[number]['id']

/** 返回页签所属分组。 */
export function getProjectTabGroup(id: ProjectTabId): (typeof PROJECT_TAB_GROUPS)[number] {
  return PROJECT_TAB_GROUPS.find((group) => (group.tabs as readonly ProjectTabId[]).includes(id)) ?? PROJECT_TAB_GROUPS[0]
}

/** 统一 View Switcher 支持的项目主视图（与项目页签 id 同名，保持 URL `?tab=` 兼容）。 */
export const PROJECT_SWITCHER_VIEWS = ['list', 'board', 'calendar', 'timeline'] as const
export type ProjectSwitcherViewId = (typeof PROJECT_SWITCHER_VIEWS)[number]

export function isProjectSwitcherView(value: unknown): value is ProjectSwitcherViewId {
  return typeof value === 'string' && (PROJECT_SWITCHER_VIEWS as readonly string[]).includes(value)
}

/** 项目默认视图（可选总览 / 列表 / 看板 / 日历 / 时间线）。 */
export const PROJECT_DEFAULT_VIEW_IDS = ['overview', 'list', 'board', 'calendar', 'timeline'] as const
export type ProjectDefaultViewId = (typeof PROJECT_DEFAULT_VIEW_IDS)[number]

export function normalizeProjectDefaultView(value: unknown): ProjectDefaultViewId | null {
  return typeof value === 'string' && (PROJECT_DEFAULT_VIEW_IDS as readonly string[]).includes(value)
    ? (value as ProjectDefaultViewId)
    : null
}

/** 新项目默认显示的页签（5 个主视图；其余通过「+ / 更多」按需添加）。 */
export const DEFAULT_PROJECT_TABS: readonly ProjectTabId[] = [
  'overview',
  'list',
  'board',
  'calendar',
  'timeline',
]

/** 类型守卫：任意字符串是否为合法页签。 */
export function isProjectTabId(value: unknown): value is ProjectTabId {
  return typeof value === 'string' && (PROJECT_TAB_IDS as readonly string[]).includes(value)
}

/**
 * 清洗持久化的页签列表：只保留合法且不重复的 id；为空或非法时返回 null，
 * 由调用方回退默认页签。
 */
export function normalizeProjectTabs(value: unknown): ProjectTabId[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<ProjectTabId>()
  const tabs: ProjectTabId[] = []
  for (const item of value) {
    if (!isProjectTabId(item) || seen.has(item)) continue
    seen.add(item)
    tabs.push(item)
  }
  return tabs.length > 0 ? tabs : null
}

/** 把页签向前 / 向后移动一位；越界或未命中时返回原顺序副本。 */
export function moveProjectTab(
  tabs: readonly ProjectTabId[],
  id: ProjectTabId,
  offset: -1 | 1,
): ProjectTabId[] {
  const from = tabs.indexOf(id)
  const to = from + offset
  if (from < 0 || to < 0 || to >= tabs.length) return [...tabs]
  const next = [...tabs]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** 把 `fromId` 拖动到 `toId` 所在位置；未命中或相同 id 时返回原顺序副本。 */
export function reorderProjectTabs(
  tabs: readonly ProjectTabId[],
  fromId: ProjectTabId,
  toId: ProjectTabId,
): ProjectTabId[] {
  if (fromId === toId) return [...tabs]
  const from = tabs.indexOf(fromId)
  const to = tabs.indexOf(toId)
  if (from < 0 || to < 0) return [...tabs]
  const next = [...tabs]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}
