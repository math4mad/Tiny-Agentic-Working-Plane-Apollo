/**
 * 轻量弹层：标题栏 + 内容 + 页脚，供协作记录编辑使用。
 */
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { cn } from '@/lib/utils'

/** 弹层属性。 */
export interface ModalProps {
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  /** 副标题是否为 URI（等宽、单行截断）。 */
  subtitleMono?: boolean
  /** 面板宽度类，默认 `max-w-md`。 */
  widthClass?: string
  /** 是否在标题栏显示全屏切换按钮（Markdown 阅读类弹窗使用）。 */
  fullscreenable?: boolean
}

/** 居中弹层；点击遮罩或按 Esc 关闭；开启 fullscreenable 后可扩展至全屏。 */
export function Modal({
  title,
  subtitle,
  subtitleMono,
  onClose,
  children,
  footer,
  widthClass,
  fullscreenable = false,
}: ModalProps) {
  const { t } = useT()
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      // 全屏时 Esc 先退出全屏，再按一次才关闭弹窗。
      if (fullscreenable && fullscreen) {
        setFullscreen(false)
        return
      }
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [fullscreen, fullscreenable, onClose])

  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-50 flex justify-center bg-black/35',
        fullscreen ? 'overflow-hidden p-0' : 'items-start overflow-y-auto p-6 pt-[8vh]',
      )}
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-fullscreen={fullscreen ? 'true' : undefined}
        className={cn(
          'group flex w-full flex-col rounded-xl border border-border bg-card shadow-xl',
          fullscreen
            ? 'fixed inset-0 z-10 h-screen w-screen max-w-none rounded-none border-0 shadow-none'
            : (widthClass ?? 'max-w-md'),
        )}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className={cn(
            'flex items-start justify-between gap-3 border-b border-border/70 px-4 py-3',
            fullscreen && 'px-6 py-4',
          )}
        >
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold">{title}</h2>
            {subtitle !== undefined && (
              <p
                className={cn(
                  'mt-0.5 text-[11px] text-muted-foreground',
                  subtitleMono === true && 'truncate font-mono text-[10px]',
                )}
                title={subtitle}
              >
                {subtitle}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {fullscreenable && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={fullscreen ? t('退出全屏') : t('全屏查看')}
                aria-pressed={fullscreen}
                title={fullscreen ? t('退出全屏') : t('全屏查看')}
                onClick={() => setFullscreen((value) => !value)}
              >
                {fullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </Button>
            )}
            <Button variant="ghost" size="icon-sm" aria-label={t('关闭')} onClick={onClose}>
              <X className="size-4" />
            </Button>
          </div>
        </div>

        <div
          className={cn(
            'px-4 py-3',
            fullscreen && 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4',
          )}
        >
          {children}
        </div>

        {footer !== undefined && (
          <div
            className={cn(
              'flex items-center justify-end gap-2 border-t border-border/70 px-4 py-2.5',
              fullscreen && 'px-6',
            )}
          >
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
