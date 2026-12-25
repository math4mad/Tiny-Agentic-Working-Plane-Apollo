/**
 * 日历视图的纯日期工具：工作周（周一至周五）月历网格计算。
 */
import { toIsoDate, type IsoDate } from './date'

/** 某天所在周的周一（本地正午时间）。 */
export function mondayOfDate(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0)
  const offset = (copy.getDay() + 6) % 7 // 周一 = 0 ... 周日 = 6
  copy.setDate(copy.getDate() - offset)
  return copy
}

/**
 * 生成覆盖指定月份的 5 列工作周网格（每周一至周五）。
 *
 * - 当月初落在周六 / 周日时跳到下周一，避免出现整周没有当月日期的空行；
 * - 网格包含月初 / 月末所在周的相邻月份工作日（与 Jira 日历视图一致）。
 */
export function buildWorkweekGrid(year: number, month: number): IsoDate[][] {
  const first = new Date(year, month, 1, 12)
  const last = new Date(year, month + 1, 0, 12)
  const cursor = mondayOfDate(first)
  const friday = new Date(cursor)
  friday.setDate(friday.getDate() + 4)
  if (friday < first) cursor.setDate(cursor.getDate() + 7)

  const weeks: IsoDate[][] = []
  while (cursor <= last) {
    const week: IsoDate[] = []
    for (let index = 0; index < 5; index += 1) {
      week.push(toIsoDate(cursor))
      cursor.setDate(cursor.getDate() + 1)
    }
    // 跳过周六、周日（周五后 cursor 为周六，+2 回到周一）。
    cursor.setDate(cursor.getDate() + 2)
    weeks.push(week)
  }
  return weeks
}
