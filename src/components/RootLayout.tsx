/**
 * 根布局：一屏高度的左右分栏骨架。
 */
import { useEffect } from 'react'
import { Outlet } from '@tanstack/react-router'
import { CommandPalette } from '@/components/CommandPalette'
import { Sidebar } from '@/components/Sidebar'
import { SettingsPanel } from '@/components/settings/SettingsPanel'
import { fetchWorkspaceOrg } from '@/api/workspaceOrg'
import { useAppearance } from '@/hooks/useAppearance'
import { useRealtimeSync } from '@/hooks/useRealtimeSync'
import { useAppDispatch } from '@/store/hooks'
import { todoActions } from '@/store/todoSlice'
import { uiActions } from '@/store/uiSlice'
import { workspaceActions } from '@/store/workspaceSlice'

/**
 * 根布局：左侧导航 + 右侧内容出口。
 * 整个应用固定为一屏高度，滚动只发生在内部列表区域。
 */
export function RootLayout() {
  const dispatch = useAppDispatch()
  useAppearance()
  useRealtimeSync()

  // 应用启动即加载任务；StrictMode 下的重复请求由 takeLatest 合并。
  useEffect(() => {
    dispatch(todoActions.loadRequested())
  }, [dispatch])

  // 加载当前工作区身份与 Area / Project 组织信息（服务端共享数据）。
  useEffect(() => {
    let alive = true
    void fetchWorkspaceOrg()
      .then((org) => {
        if (alive) dispatch(workspaceActions.orgLoaded(org))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [dispatch])

  // ⌘, / Ctrl+, 打开设置面板。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        dispatch(uiActions.settingsOpened())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dispatch])

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <Sidebar />
      <Outlet />
      <SettingsPanel />
      <CommandPalette />
    </div>
  )
}
