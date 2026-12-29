/**
 * Asana 吸纳 P1-9：Goals / OKR 轻量实体服务（`<dataDir>/goals.json`）。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  computeGoalProgress,
  isValidGoalPriority,
  isValidGoalStatus,
  normalizeGoalDescription,
  normalizeGoalIds,
  normalizeGoalPeriod,
  normalizeGoalStored,
  normalizeKeyResults,
  validateGoalTitle,
  type Goal,
  type GoalDraft,
  type GoalPatch,
} from '../src/domain/goal'
import { enqueue, getDataDir, readJsonOrNull, writeTextAtomic } from './storage'
import { getWorkspaceOrg } from './workspaceOrg'

const GOALS_FILE = 'goals.json'

interface GoalsIndex {
  goals: Goal[]
}

function goalsPath(): string {
  return join(getDataDir(), GOALS_FILE)
}

async function readIndex(): Promise<GoalsIndex> {
  const parsed = (await readJsonOrNull(goalsPath())) as Partial<GoalsIndex> | null
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.goals)) {
    return { goals: [] }
  }
  return {
    goals: parsed.goals
      .map(normalizeGoalStored)
      .filter((goal): goal is Goal => goal !== null),
  }
}

async function writeIndex(index: GoalsIndex): Promise<void> {
  await writeTextAtomic(goalsPath(), `${JSON.stringify(index, null, 2)}\n`)
}

export async function listGoals(): Promise<Goal[]> {
  const index = await readIndex()
  return [...index.goals].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title),
  )
}

export async function getGoal(id: string): Promise<Goal | null> {
  const goalId = id.trim()
  if (goalId.length === 0) return null
  return (await readIndex()).goals.find((goal) => goal.id === goalId) ?? null
}

async function assertReferences(input: {
  parentId: string | null
  projectIds: string[]
  cycleSelfId?: string
}) {
  if (input.parentId !== null) {
    const parent = await getGoal(input.parentId)
    if (parent === null) throw new Error('父 Goal 不存在')
    if (input.cycleSelfId !== undefined) {
      let cursor: Goal | null = parent
      const seen = new Set<string>([input.cycleSelfId])
      while (cursor !== null) {
        if (seen.has(cursor.id)) throw new Error('Goal 父子关系不能形成循环')
        seen.add(cursor.id)
        cursor = cursor.parentId !== null ? await getGoal(cursor.parentId) : null
      }
    }
  }
  if (input.projectIds.length > 0) {
    const org = await getWorkspaceOrg()
    const known = new Set(org.projects.map((project) => project.id))
    for (const projectId of input.projectIds) {
      if (!known.has(projectId)) throw new Error('关联项目不存在或无权访问')
    }
  }
}

export async function createGoal(draft: GoalDraft, actorId: string): Promise<Goal> {
  const title = validateGoalTitle(draft.title)
  const description = normalizeGoalDescription(draft.description)
  const status = draft.status === undefined || draft.status === null ? 'draft' : draft.status
  if (!isValidGoalStatus(status)) throw new Error('Goal 状态不合法')
  const priority = draft.priority === undefined || draft.priority === null ? 'medium' : draft.priority
  if (!isValidGoalPriority(priority)) throw new Error('Goal 优先级不合法')
  const period = normalizeGoalPeriod(draft.periodStart, draft.periodEnd)
  const ids = normalizeGoalIds(draft)
  const parentId =
    typeof draft.parentId === 'string' && draft.parentId.trim().length > 0 ? draft.parentId.trim() : null
  await assertReferences({ parentId, projectIds: ids.projectIds })
  const keyResults = normalizeKeyResults(draft.keyResults)
  return enqueue(async () => {
    const index = await readIndex()
    const now = new Date().toISOString()
    const goal: Goal = {
      id: randomUUID(),
      title,
      description,
      status,
      priority,
      ownerId: typeof draft.ownerId === 'string' && draft.ownerId.trim().length > 0 ? draft.ownerId.trim() : null,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      parentId,
      ...ids,
      keyResults,
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
      version: 1,
    }
    index.goals.push(goal)
    await writeIndex(index)
    return goal
  })
}

export async function updateGoal(
  id: string,
  patch: GoalPatch,
  options: { expectedVersion?: number } = {},
): Promise<Goal> {
  const goalId = id.trim()
  const title = patch.title !== undefined && patch.title !== null ? validateGoalTitle(patch.title) : undefined
  const description =
    patch.description !== undefined ? normalizeGoalDescription(patch.description) : undefined
  if (patch.status !== undefined && patch.status !== null && !isValidGoalStatus(patch.status)) {
    throw new Error('Goal 状态不合法')
  }
  if (patch.priority !== undefined && patch.priority !== null && !isValidGoalPriority(patch.priority)) {
    throw new Error('Goal 优先级不合法')
  }
  return enqueue(async () => {
    const index = await readIndex()
    const current = index.goals.find((goal) => goal.id === goalId)
    if (current === undefined) throw new Error('Goal 不存在或已被删除')
    if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) {
      throw new Error(`Goal 版本冲突：当前版本为 ${current.version}，请刷新后重试`)
    }
    const period =
      patch.periodStart !== undefined || patch.periodEnd !== undefined
        ? normalizeGoalPeriod(
            patch.periodStart !== undefined ? patch.periodStart : current.periodStart,
            patch.periodEnd !== undefined ? patch.periodEnd : current.periodEnd,
          )
        : { periodStart: current.periodStart, periodEnd: current.periodEnd }
    const ids =
      patch.projectIds !== undefined || patch.milestoneIds !== undefined || patch.initiativeIds !== undefined
        ? normalizeGoalIds({
            projectIds: patch.projectIds !== undefined ? patch.projectIds : current.projectIds,
            milestoneIds: patch.milestoneIds !== undefined ? patch.milestoneIds : current.milestoneIds,
            initiativeIds: patch.initiativeIds !== undefined ? patch.initiativeIds : current.initiativeIds,
          })
        : { projectIds: current.projectIds, milestoneIds: current.milestoneIds, initiativeIds: current.initiativeIds }
    const parentId =
      patch.parentId !== undefined
        ? typeof patch.parentId === 'string' && patch.parentId.trim().length > 0
          ? patch.parentId.trim()
          : null
        : current.parentId
    if (parentId !== current.parentId) {
      await assertReferences({ parentId, projectIds: ids.projectIds, cycleSelfId: current.id })
    } else if (patch.projectIds !== undefined) {
      await assertReferences({ parentId: null, projectIds: ids.projectIds })
    }
    const keyResults =
      patch.keyResults !== undefined ? normalizeKeyResults(patch.keyResults) : current.keyResults
    const updated: Goal = {
      ...current,
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(patch.status !== undefined && patch.status !== null && isValidGoalStatus(patch.status)
        ? { status: patch.status }
        : {}),
      ...(patch.priority !== undefined && patch.priority !== null && isValidGoalPriority(patch.priority)
        ? { priority: patch.priority }
        : {}),
      ...(patch.ownerId !== undefined
        ? {
            ownerId:
              typeof patch.ownerId === 'string' && patch.ownerId.trim().length > 0
                ? patch.ownerId.trim()
                : null,
          }
        : {}),
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      parentId,
      ...ids,
      keyResults,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    index.goals = index.goals.map((goal) => (goal.id === goalId ? updated : goal))
    await writeIndex(index)
    return updated
  })
}

export async function deleteGoal(id: string): Promise<boolean> {
  const goalId = id.trim()
  return enqueue(async () => {
    const index = await readIndex()
    if (!index.goals.some((goal) => goal.id === goalId)) throw new Error('Goal 不存在或已被删除')
    index.goals = index.goals
      .filter((goal) => goal.id !== goalId)
      .map((goal) => (goal.parentId === goalId ? { ...goal, parentId: null } : goal))
    await writeIndex(index)
    return true
  })
}

export { computeGoalProgress }
