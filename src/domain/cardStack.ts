/**
 * 关联卡片堆（Wallet stack）纯函数：
 *
 * - 任务卡 / 提案卡通过 `parentId` 形成树状关联（父卡 + 若干子卡 / 孙卡）；
 * - 展示时把同一列表（如同一看板列或提案分区）内的卡片按父子关系归并为
 *   `CardStack`：`root` 是父卡（或父卡不在列表中的顶层卡），`children` 是按
 *   深度优先展开的全部后代卡；
 * - 父卡不在当前列表中的卡片会降级为顶层卡，避免子卡"消失"。
 */

import type { TaskStatus } from './task'

/** 可关联卡片的最小形状。 */
export interface StackableCard {
  id: string
  parentId: string | null
}

/** 一张父卡与其后代卡组成的展示堆。 */
export interface CardStack<T extends StackableCard> {
  root: T
  children: T[]
}

/**
 * 将卡片列表按父子关系归并为卡片堆（保持输入顺序作为顶层顺序）。
 *
 * - 输入中找不到父卡的卡片视为顶层卡片；
 * - 子卡按父卡在输入中的出现顺序挂载，同层按输入顺序排列；
 * - 对异常数据中的环做兜底：环内卡片作为顶层卡片处理，不会无限递归。
 */
export function groupIntoStacks<T extends StackableCard>(items: readonly T[]): CardStack<T>[] {
  const byId = new Map<string, T>()
  for (const item of items) byId.set(item.id, item)

  const childrenByParent = new Map<string, T[]>()
  const roots: T[] = []
  for (const item of items) {
    const parent =
      item.parentId !== null && item.parentId !== item.id ? byId.get(item.parentId) : undefined
    if (parent === undefined) {
      roots.push(item)
      continue
    }
    const siblings = childrenByParent.get(parent.id)
    if (siblings === undefined) childrenByParent.set(parent.id, [item])
    else siblings.push(item)
  }

  const result: CardStack<T>[] = []
  const visited = new Set<string>()

  const pushStack = (root: T): void => {
    if (visited.has(root.id)) return
    visited.add(root.id)
    const children: T[] = []
    const collect = (parentId: string): void => {
      for (const child of childrenByParent.get(parentId) ?? []) {
        if (visited.has(child.id)) continue
        visited.add(child.id)
        children.push(child)
        collect(child.id)
      }
    }
    collect(root.id)
    result.push({ root, children })
  }

  for (const root of roots) pushStack(root)
  // 兜底：仅由环组成的卡片没有顶层入口，逐个提升为顶层堆。
  for (const item of items) {
    if (!visited.has(item.id)) pushStack(item)
  }
  return result
}

/**
 * 找到某个卡片所在卡片堆的顶层卡片（沿 parentId 一直向上）。
 * 卡片不在列表中或没有父卡时返回自身；遇到环时中止并返回当前节点。
 */
export function stackRootOf<T extends StackableCard>(
  items: readonly T[],
  id: string,
): T | null {
  const byId = new Map(items.map((item) => [item.id, item]))
  let current = byId.get(id)
  if (current === undefined) return null
  const seen = new Set<string>([current.id])
  while (current.parentId !== null && current.parentId.length > 0) {
    const parent = byId.get(current.parentId)
    if (parent === undefined || seen.has(parent.id)) break
    seen.add(parent.id)
    current = parent
  }
  return current
}

// —— 方案一：看板关联卡组容器（组聚合状态） ——


export const BOARD_STATUSES: readonly TaskStatus[] = ['open', 'in_progress', 'review', 'completed']

export interface CardGroupStats {
  total: number
  completed: number
  byStatus: Record<TaskStatus, number>
}

/**
 * 关联卡组聚合状态（容器列归属）：
 * - 全部完成 → completed（只有全部完成才归档）；
 * - 否则按 进行中 > 待评审 > 待办 的优先级取存在的最高状态；
 * - 空组回退 open。
 */
export function aggregateCardGroupStatus(
  tasks: readonly { status: TaskStatus }[],
): TaskStatus {
  if (tasks.length === 0) return 'open'
  if (tasks.every((task) => task.status === 'completed')) return 'completed'
  if (tasks.some((task) => task.status === 'in_progress')) return 'in_progress'
  if (tasks.some((task) => task.status === 'review')) return 'review'
  return 'open'
}

export function cardGroupStats(tasks: readonly { status: TaskStatus }[]): CardGroupStats {
  const byStatus: Record<TaskStatus, number> = {
    open: 0,
    in_progress: 0,
    review: 0,
    completed: 0,
  }
  for (const task of tasks) byStatus[task.status] += 1
  return { total: tasks.length, completed: byStatus.completed, byStatus }
}

export interface StatusCardStack<T extends StackableCard & { status: TaskStatus }>
  extends CardStack<T> {
  aggregateStatus: TaskStatus
  stats: CardGroupStats
}

/** 跨状态归并关联卡组：整组按聚合状态归属到看板列，不再按子卡状态拆散。 */
export function groupIntoStatusStacks<T extends StackableCard & { status: TaskStatus }>(
  items: readonly T[],
): StatusCardStack<T>[] {
  return groupIntoStacks(items).map((stack) => {
    const all = [stack.root, ...stack.children]
    return {
      ...stack,
      aggregateStatus: aggregateCardGroupStatus(all),
      stats: cardGroupStats(all),
    }
  })
}

/** 将跨状态卡组按聚合状态分列（列内保持输入顺序）。 */
export function groupStatusStacksByStatus<T extends StackableCard & { status: TaskStatus }>(
  items: readonly T[],
): Record<TaskStatus, StatusCardStack<T>[]> {
  const columns: Record<TaskStatus, StatusCardStack<T>[]> = {
    open: [],
    in_progress: [],
    review: [],
    completed: [],
  }
  for (const stack of groupIntoStatusStacks(items)) {
    columns[stack.aggregateStatus].push(stack)
  }
  return columns
}
