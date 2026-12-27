/**
 * 「添加关联卡」图标：加号 + 右下角的小层叠角标，
 * 用于区分普通「新建」加号，明确表达「给当前卡片关联 / 补充一张子卡」。
 */
import { cn } from '@/lib/utils'

/** 添加关联卡图标（纯装饰，按钮需自行提供 aria-label / title）。 */
export function AddLinkedIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('size-4 shrink-0', className)}
    >
      {/* 主加号（略偏左上，为右下角层叠角标留出空间） */}
      <path d="M6.25 2.25v7.5M2.5 6h7.5" />
      {/* 层叠角标：后面一张小卡 + 前面一张小卡 */}
      <rect x="10" y="8.25" width="4.25" height="3.25" rx="1" opacity="0.45" />
      <rect x="8.75" y="10" width="4.25" height="3.25" rx="1" fill="currentColor" fillOpacity="0.12" />
    </svg>
  )
}
