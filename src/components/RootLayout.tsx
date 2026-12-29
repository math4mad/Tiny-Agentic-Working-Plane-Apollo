/**
 * 根布局：一屏高度的左右分栏骨架。
 */
import { useEffect, useState } from 'react'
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
import { useT } from '@/i18n'

/**
 * 根布局：左侧导航 + 右侧内容出口。
 * 整个应用固定为一屏高度，滚动只发生在内部列表区域。
 */
export function RootLayout() {
  const { t } = useT()
  const dispatch = useAppDispatch()
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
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

  // ⌘, / Ctrl+, 打开设置面板；? 打开快捷键帮助；Esc 关闭帮助。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        dispatch(uiActions.settingsOpened())
        return
      }
      if (event.key === 'Escape' && shortcutsOpen) {
        setShortcutsOpen(false)
        return
      }
      if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      setShortcutsOpen((value) => !value)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dispatch, shortcutsOpen])

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <Sidebar />
      <Outlet />
      <SettingsPanel />
      <CommandPalette />
      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('快捷键帮助')}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShortcutsOpen(false)
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[14px] font-semibold">{t('快捷键帮助')}</h2>
              <button
                type="button"
                className="rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent/60"
                onClick={() => setShortcutsOpen(false)}
              >
                Esc
              </button>
            </div>
            <ul className="flex flex-col gap-2 text-[12px]">
              {[
                ['⌘/Ctrl + K', t('命令面板')],
                ['⌘/Ctrl + ,', t('打开设置')],
                ['?', t('显示快捷键帮助')],
                ['⌘/Ctrl + Enter', t('快速添加任务保存')],
                ['Esc', t('关闭弹窗或面板')],
              ].map(([keys, label]) => (
                <li key={keys} className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">{label}</span>
                  <kbd className="rounded border border-border/70 bg-muted/40 px-1.5 py-0.5 font-sans text-[11px]">
                    {keys}
                  </kbd>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}
