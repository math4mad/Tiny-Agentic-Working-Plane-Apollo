/**
 * 项目默认视图偏好（localStorage，按项目 id 保存；Asana P0-7）。
 */
import { useCallback, useEffect, useState } from 'react'
import {
  normalizeProjectDefaultView,
  type ProjectDefaultViewId,
} from '@/domain/projectTabs'

const STORAGE_KEY = 'working-plane.project-default-view.v1'
const GUIDE_SEEN_KEY = 'working-plane.project-view-guide-seen.v1'

function readMap(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const result: Record<string, string> = {}
    for (const [projectId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') result[projectId] = value
    }
    return result
  } catch {
    return {}
  }
}

function writeMap(key: string, map: Record<string, string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(map))
  } catch {
    // localStorage 不可用时保持内存态。
  }
}

export interface ProjectDefaultViewState {
  defaultView: ProjectDefaultViewId | null
  guideSeen: boolean
  setDefaultView: (view: ProjectDefaultViewId) => void
  markGuideSeen: () => void
}

/** 读取 / 保存项目默认视图与首次引导状态。 */
export function useProjectDefaultView(projectId: string): ProjectDefaultViewState {
  const [defaultView, setDefaultViewState] = useState<ProjectDefaultViewId | null>(() =>
    normalizeProjectDefaultView(readMap(STORAGE_KEY)[projectId]),
  )
  const [guideSeen, setGuideSeen] = useState<boolean>(() => readMap(GUIDE_SEEN_KEY)[projectId] === '1')

  useEffect(() => {
    setDefaultViewState(normalizeProjectDefaultView(readMap(STORAGE_KEY)[projectId]))
    setGuideSeen(readMap(GUIDE_SEEN_KEY)[projectId] === '1')
  }, [projectId])

  const setDefaultView = useCallback(
    (view: ProjectDefaultViewId) => {
      const next = readMap(STORAGE_KEY)
      next[projectId] = view
      writeMap(STORAGE_KEY, next)
      setDefaultViewState(view)
    },
    [projectId],
  )

  const markGuideSeen = useCallback(() => {
    const next = readMap(GUIDE_SEEN_KEY)
    next[projectId] = '1'
    writeMap(GUIDE_SEEN_KEY, next)
    setGuideSeen(true)
  }, [projectId])

  return { defaultView, guideSeen, setDefaultView, markGuideSeen }
}
