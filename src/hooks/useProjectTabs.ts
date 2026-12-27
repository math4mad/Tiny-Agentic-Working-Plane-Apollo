/**
 * 项目页签配置 Hook：按项目 id 读取 / 保存页签列表、顺序与增删移动。
 */
import { useCallback, useEffect, useState } from 'react'
import {
  DEFAULT_PROJECT_TABS,
  moveProjectTab,
  normalizeProjectTabs,
  reorderProjectTabs,
  type ProjectTabId,
} from '@/domain/projectTabs'

/** localStorage 键：`{ [projectId]: ProjectTabId[] }`。 */
const STORAGE_KEY = 'working-plane.project-tabs.v1'

type ProjectTabMap = Record<string, ProjectTabId[]>

/** 读取全部项目的页签配置；损坏时返回空表。 */
function readMap(): ProjectTabMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const result: ProjectTabMap = {}
    for (const [projectId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const normalized = normalizeProjectTabs(value)
      if (normalized !== null) result[projectId] = normalized
    }
    return result
  } catch {
    return {}
  }
}

/**
 * 一次性迁移：让已有项目页签配置自动补上新增页签（Attachments / Calendar），
 * 同时尊重用户之后主动移除（标记已迁移后不再追加）。
 */
function migrateTabOnce(
  projectId: string,
  stored: ProjectTabId[],
  tab: ProjectTabId,
): ProjectTabId[] {
  const key = `working-plane.project-tabs.${tab}-migrated.${projectId}`
  try {
    if (stored.includes(tab)) {
      localStorage.setItem(key, '1')
      return stored
    }
    if (localStorage.getItem(key) === '1') return stored
    const next = [...stored, tab]
    saveProjectTabs(projectId, next)
    localStorage.setItem(key, '1')
    return next
  } catch {
    // 存储不可用时保持原配置，不阻断界面。
    return stored
  }
}

/** 读取单个项目的页签；未配置时回退默认（总览 + 看板 + 日历 + 表单 + 附件）。 */
export function loadProjectTabs(projectId: string): ProjectTabId[] {
  const stored = readMap()[projectId]
  if (stored === undefined) return [...DEFAULT_PROJECT_TABS]
  let tabs = migrateTabOnce(projectId, stored, 'attachments')
  tabs = migrateTabOnce(projectId, tabs, 'calendar')
  tabs = migrateTabOnce(projectId, tabs, 'forms')
  tabs = migrateTabOnce(projectId, tabs, 'proposals')
  tabs = migrateTabOnce(projectId, tabs, 'chat')
  tabs = migrateTabOnce(projectId, tabs, 'runs')
  tabs = migrateTabOnce(projectId, tabs, 'local')
  tabs = migrateTabOnce(projectId, tabs, 'references')
  tabs = migrateTabOnce(projectId, tabs, 'retro')
  return tabs
}

/** 保存单个项目的页签配置。 */
function saveProjectTabs(projectId: string, tabs: ProjectTabId[]): void {
  try {
    const map = readMap()
    map[projectId] = tabs
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // 存储不可用时保持内存态，不阻断界面。
  }
}

/** 项目页签配置操作集合。 */
export interface ProjectTabsState {
  tabs: ProjectTabId[]
  addTab: (id: ProjectTabId) => void
  removeTab: (id: ProjectTabId) => void
  moveTab: (id: ProjectTabId, offset: -1 | 1) => void
  reorderTabs: (fromId: ProjectTabId, toId: ProjectTabId) => void
}

/** 管理当前项目的可见页签及顺序。 */
export function useProjectTabs(projectId: string): ProjectTabsState {
  const [tabs, setTabs] = useState<ProjectTabId[]>(() => loadProjectTabs(projectId))

  useEffect(() => {
    setTabs(loadProjectTabs(projectId))
  }, [projectId])

  const commit = useCallback(
    (next: ProjectTabId[]) => {
      setTabs(next)
      saveProjectTabs(projectId, next)
    },
    [projectId],
  )

  const addTab = useCallback(
    (id: ProjectTabId) => {
      if (tabs.includes(id)) return
      commit([...tabs, id])
    },
    [commit, tabs],
  )

  const removeTab = useCallback(
    (id: ProjectTabId) => {
      if (tabs.length <= 1) return
      commit(tabs.filter((tab) => tab !== id))
    },
    [commit, tabs],
  )

  const moveTab = useCallback(
    (id: ProjectTabId, offset: -1 | 1) => {
      const next = moveProjectTab(tabs, id, offset)
      if (next.every((tab, index) => tab === tabs[index])) return
      commit(next)
    },
    [commit, tabs],
  )

  const reorderTabs = useCallback(
    (fromId: ProjectTabId, toId: ProjectTabId) => {
      const next = reorderProjectTabs(tabs, fromId, toId)
      if (next.every((tab, index) => tab === tabs[index])) return
      commit(next)
    },
    [commit, tabs],
  )

  return { tabs, addTab, removeTab, moveTab, reorderTabs }
}
