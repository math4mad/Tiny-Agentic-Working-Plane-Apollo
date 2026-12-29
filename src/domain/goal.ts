/**
 * Asana 吸纳 P1-9：Goals / OKR 轻量实体领域模型与纯函数。
 *
 * - Objective（Goal）可设周期、负责人、父目标、关联项目 / 里程碑 / Initiative；
 * - KeyResult 为量化结果（current / target / unit），进度优先按 KR 平均，否则按关联项目完成率；
 * - 写权限复用 Human 工作区 owner/admin；读按项目可见性过滤（由服务 / resolver 执行）。
 */
import { isIsoDate, type IsoDate } from './date'

export const GOAL_STATUSES = ['draft', 'active', 'paused', 'completed'] as const
export type GoalStatus = (typeof GOAL_STATUSES)[number]

export const GOAL_PRIORITIES = ['high', 'medium', 'low'] as const
export type GoalPriority = (typeof GOAL_PRIORITIES)[number]

export const GOAL_MAX_KEY_RESULTS = 20
export const GOAL_MAX_TITLE_LENGTH = 160
export const GOAL_MAX_DESCRIPTION_LENGTH = 4000

export interface KeyResult {
  id: string
  title: string
  current: number
  target: number
  unit: string
}

export interface Goal {
  id: string
  title: string
  description: string
  status: GoalStatus
  priority: GoalPriority
  ownerId: string | null
  periodStart: IsoDate | null
  periodEnd: IsoDate | null
  parentId: string | null
  projectIds: string[]
  milestoneIds: string[]
  initiativeIds: string[]
  keyResults: KeyResult[]
  createdBy: string
  createdAt: string
  updatedAt: string
  version: number
}

export interface GoalDraft {
  title: string
  description?: string | null
  status?: GoalStatus | string | null
  priority?: GoalPriority | string | null
  ownerId?: string | null
  periodStart?: string | null
  periodEnd?: string | null
  parentId?: string | null
  projectIds?: string[] | null
  milestoneIds?: string[] | null
  initiativeIds?: string[] | null
  keyResults?: KeyResultDraft[] | null
}

export interface KeyResultDraft {
  id?: string | null
  title: string
  current?: number | null
  target: number
  unit?: string | null
}

export interface GoalPatch {
  title?: string | null
  description?: string | null
  status?: GoalStatus | string | null
  priority?: GoalPriority | string | null
  ownerId?: string | null
  periodStart?: string | null
  periodEnd?: string | null
  parentId?: string | null
  projectIds?: string[] | null
  milestoneIds?: string[] | null
  initiativeIds?: string[] | null
  keyResults?: KeyResultDraft[] | null
  expectedVersion?: number | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isValidGoalStatus(value: unknown): value is GoalStatus {
  return typeof value === 'string' && (GOAL_STATUSES as readonly string[]).includes(value)
}
export function isValidGoalPriority(value: unknown): value is GoalPriority {
  return typeof value === 'string' && (GOAL_PRIORITIES as readonly string[]).includes(value)
}

export function validateGoalTitle(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Goal 标题不能为空')
  const title = raw.replace(/\s+/g, ' ').trim()
  if (title.length === 0) throw new Error('Goal 标题不能为空')
  if (title.length > GOAL_MAX_TITLE_LENGTH) throw new Error(`Goal 标题不能超过 ${GOAL_MAX_TITLE_LENGTH} 个字符`)
  return title
}

export function normalizeGoalDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('Goal 描述不合法')
  const text = raw.trim()
  if (text.length > GOAL_MAX_DESCRIPTION_LENGTH) {
    throw new Error(`Goal 描述不能超过 ${GOAL_MAX_DESCRIPTION_LENGTH} 个字符`)
  }
  return text
}

function normalizePeriodDate(raw: unknown, label: string): IsoDate | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new Error(`${label}格式应为 yyyy-mm-dd`)
  const text = raw.trim()
  if (text.length === 0) return null
  if (!isIsoDate(text)) throw new Error(`${label}格式应为 yyyy-mm-dd`)
  return text
}

export function normalizeGoalPeriod(
  startRaw: unknown,
  endRaw: unknown,
): { periodStart: IsoDate | null; periodEnd: IsoDate | null } {
  const periodStart = normalizePeriodDate(startRaw, '开始日期')
  const periodEnd = normalizePeriodDate(endRaw, '结束日期')
  if ((periodStart === null) !== (periodEnd === null)) {
    throw new Error('Goal 周期需要同时设置开始和结束日期')
  }
  if (periodStart !== null && periodEnd !== null && periodStart > periodEnd) {
    throw new Error('Goal 周期开始日期不能晚于结束日期')
  }
  return { periodStart, periodEnd }
}

function normalizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const ids: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (id.length === 0 || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
    if (ids.length >= 100) break
  }
  return ids
}

export function normalizeGoalIds(raw: unknown): {
  projectIds: string[]
  milestoneIds: string[]
  initiativeIds: string[]
} {
  const record = isRecord(raw) ? raw : {}
  return {
    projectIds: normalizeIdList(record.projectIds),
    milestoneIds: normalizeIdList(record.milestoneIds),
    initiativeIds: normalizeIdList(record.initiativeIds),
  }
}

export function normalizeKeyResults(raw: unknown, idFactory: () => string = () => crypto.randomUUID()): KeyResult[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error('Key Results 必须为数组')
  if (raw.length > GOAL_MAX_KEY_RESULTS) throw new Error(`Key Results 最多 ${GOAL_MAX_KEY_RESULTS} 个`)
  const result: KeyResult[] = []
  const seenIds = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item)) throw new Error('Key Result 必须为对象')
    if (typeof item.title !== 'string' || item.title.trim().length === 0) {
      throw new Error('Key Result 标题不能为空')
    }
    const title = item.title.replace(/\s+/g, ' ').trim()
    if (title.length > 200) throw new Error('Key Result 标题不能超过 200 个字符')
    const target = typeof item.target === 'number' ? item.target : Number(item.target)
    if (!Number.isFinite(target) || target === 0) throw new Error('Key Result target 必须为非零数字')
    const currentRaw = item.current === undefined || item.current === null ? 0 : item.current
    const current = typeof currentRaw === 'number' ? currentRaw : Number(currentRaw)
    if (!Number.isFinite(current)) throw new Error('Key Result current 必须为数字')
    const unit = typeof item.unit === 'string' ? item.unit.trim().slice(0, 20) : ''
    let id = typeof item.id === 'string' && item.id.trim().length > 0 ? item.id.trim() : idFactory()
    while (seenIds.has(id)) id = idFactory()
    seenIds.add(id)
    result.push({ id, title, current, target, unit })
  }
  return result
}

/** 单个 Key Result 的完成百分比（0–100，支持反向指标 current/target 同号；target 为负时按起点 0 计算）。 */
export function keyResultPercent(keyResult: Pick<KeyResult, 'current' | 'target'>): number {
  if (keyResult.target === 0) return 0
  const value =
    keyResult.target > 0
      ? (keyResult.current / keyResult.target) * 100
      : ((keyResult.target - keyResult.current) / keyResult.target) * 100
  return Math.max(0, Math.min(100, Math.round(value)))
}

/** 自动进度：优先 Key Result 平均；否则使用关联项目完成率映射平均；都没有返回 0。 */
export function computeGoalProgress(
  goal: Pick<Goal, 'keyResults' | 'projectIds'>,
  projectProgressByProject: ReadonlyMap<string, number> | Record<string, number> = new Map(),
): number {
  if (goal.keyResults.length > 0) {
    const total = goal.keyResults.reduce((sum, item) => sum + keyResultPercent(item), 0)
    return Math.round(total / goal.keyResults.length)
  }
  const getProgress = (projectId: string): number | undefined => {
    if (projectProgressByProject instanceof Map) return projectProgressByProject.get(projectId)
    return (projectProgressByProject as Record<string, number>)[projectId]
  }
  const values = goal.projectIds
    .map((id) => getProgress(id))
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  if (values.length === 0) return 0
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
}

export function normalizeGoalStored(raw: unknown): Goal | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null
  if (typeof raw.createdAt !== 'string' || raw.createdAt.length === 0) return null
  let keyResults: KeyResult[] = []
  try {
    keyResults = normalizeKeyResults(raw.keyResults)
  } catch {
    keyResults = []
  }
  const ids = normalizeGoalIds(raw)
  let periodStart: IsoDate | null = null
  let periodEnd: IsoDate | null = null
  try {
    const period = normalizeGoalPeriod(raw.periodStart, raw.periodEnd)
    periodStart = period.periodStart
    periodEnd = period.periodEnd
  } catch {
    periodStart = null
    periodEnd = null
  }
  return {
    id: raw.id,
    title: raw.title.trim(),
    description: typeof raw.description === 'string' ? raw.description : '',
    status: isValidGoalStatus(raw.status) ? raw.status : 'draft',
    priority: isValidGoalPriority(raw.priority) ? raw.priority : 'medium',
    ownerId: typeof raw.ownerId === 'string' && raw.ownerId.length > 0 ? raw.ownerId : null,
    periodStart,
    periodEnd,
    parentId: typeof raw.parentId === 'string' && raw.parentId.length > 0 ? raw.parentId : null,
    projectIds: ids.projectIds,
    milestoneIds: ids.milestoneIds,
    initiativeIds: ids.initiativeIds,
    keyResults,
    createdBy: typeof raw.createdBy === 'string' ? raw.createdBy : '',
    createdAt: raw.createdAt,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0 ? raw.updatedAt : raw.createdAt,
    version: typeof raw.version === 'number' && raw.version >= 1 ? Math.trunc(raw.version) : 1,
  }
}
