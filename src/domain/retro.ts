/**
 * Retro 复盘沉淀的领域元数据。
 */
import type { RetroKind } from '../shared/retroApi'

/** 复盘类型元数据：踩坑教训 / 最佳实践 / 决策记录 / Human-Agent 协作。 */
export const RETRO_KIND_OPTIONS: ReadonlyArray<{
  value: RetroKind
  label: string
  badgeClass: string
}> = [
  {
    value: 'lesson',
    label: '踩坑与教训',
    badgeClass: 'bg-rose-500/10 text-rose-700 dark:text-rose-400',
  },
  {
    value: 'practice',
    label: '最佳实践',
    badgeClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  },
  {
    value: 'decision',
    label: '关键决策',
    badgeClass: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  },
  {
    value: 'collaboration',
    label: 'Human-Agent 协作',
    badgeClass: 'bg-violet-500/10 text-violet-700 dark:text-violet-400',
  },
]
