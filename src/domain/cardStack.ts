/**
 * 关联卡片堆（Wallet stack）纯函数：
 *
 * - 任务卡 / 提案卡通过 `parentId` 形成树状关联（父卡 + 若干子卡 / 孙卡）；
 * - 展示时把同一列表（如同一看板列或提案分区）内的卡片按父子关系归并为
 *   `CardStack`：`root` 是父卡（或父卡不在列表中的顶层卡），`children` 是按
 *   深度优先展开的全部后代卡；
 * - 父卡不在当前列表中的卡片会降级为顶层卡，避免子卡"消失"。
 */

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
