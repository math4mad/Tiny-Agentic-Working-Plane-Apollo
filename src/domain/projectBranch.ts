/**
 * 项目分支（Project Branch）领域模型与纯函数（阶段 1：分支容器）。
 *
 * 设计草稿见 `docs/project-branches.md`：
 * - Branch 仍然是一条 Project 记录（kind='branch'），复用现有 projectId 外键、
 *   项目视图、任务卡、权限与 Agent Token 作用域；
 * - `parentProjectId` 指向 main 项目；`branch` 保存分支元信息与 base revision；
 * - `ProjectRevision` 记录分支创建 / 合并 / 回滚快照点（本阶段仅 branch_created）。
 */

export const PROJECT_KINDS = ['main', 'branch'] as const
export type ProjectKind = (typeof PROJECT_KINDS)[number]

export const PROJECT_BRANCH_STATUSES = [
  'active',
  'merge_requested',
  'merged',
  'reverted',
  'abandoned',
] as const
export type ProjectBranchStatus = (typeof PROJECT_BRANCH_STATUSES)[number]

export const PROJECT_REVISION_SOURCES = [
  'branch_created',
  'merge',
  'rollback',
  'manual_checkpoint',
] as const
export type ProjectRevisionSource = (typeof PROJECT_REVISION_SOURCES)[number]

/** 分支继承配置的 id 映射（分支侧 id → main 侧 id）。 */
export interface ProjectBranchConfigMapping {
  taskTypeIds: Record<string, string>
  customFieldIds: Record<string, string>
}

/** 分支项目元信息（存储于 Project.branch）。 */
export interface ProjectBranchMeta {
  name: string
  slug: string
  baseRevisionId: string
  baseRevisionHash: string
  status: ProjectBranchStatus
  purpose: string
  createdBy: string
  createdAt: string
  updatedAt: string
  mergedRevisionId: string | null
  lastMergeId: string | null
  revertedAt: string | null
  reopenedCount: number
  previousMergeId: string | null
  lastRollbackId: string | null
  configMapping: ProjectBranchConfigMapping
}

/** 项目版本快照（ProjectRevision）。 */
export interface ProjectRevision {
  id: string
  projectId: string
  parentRevisionId: string | null
  source: ProjectRevisionSource
  summary: string
  hash: string
  createdBy: string | null
  createdAt: string
  /** 快照任务（base 状态；任务 id 与快照所属项目语义一致）。 */
  snapshot: {
    tasks: unknown[]
  }
}

export const MAX_BRANCH_NAME_LENGTH = 64
export const MAX_BRANCH_PURPOSE_LENGTH = 1000

export function isProjectKind(value: unknown): value is ProjectKind {
  return typeof value === 'string' && (PROJECT_KINDS as readonly string[]).includes(value)
}

export function normalizeProjectKind(value: unknown): ProjectKind {
  return isProjectKind(value) ? value : 'main'
}

export function isProjectBranchStatus(value: unknown): value is ProjectBranchStatus {
  return (
    typeof value === 'string' &&
    (PROJECT_BRANCH_STATUSES as readonly string[]).includes(value)
  )
}

export function normalizeProjectBranchStatus(value: unknown): ProjectBranchStatus {
  return isProjectBranchStatus(value) ? value : 'active'
}

export function isProjectRevisionSource(value: unknown): value is ProjectRevisionSource {
  return (
    typeof value === 'string' &&
    (PROJECT_REVISION_SOURCES as readonly string[]).includes(value)
  )
}

function normalizedStringRecord(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof key === 'string' && key.length > 0 && typeof item === 'string' && item.length > 0) {
      out[key] = item
    }
  }
  return out
}

export function normalizeBranchConfigMapping(raw: unknown): ProjectBranchConfigMapping {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { taskTypeIds: {}, customFieldIds: {} }
  }
  const item = raw as Record<string, unknown>
  return {
    taskTypeIds: normalizedStringRecord(item.taskTypeIds),
    customFieldIds: normalizedStringRecord(item.customFieldIds),
  }
}

/** 归一化 Project.branch；缺失/非法返回 null。 */
export function normalizeProjectBranchMeta(raw: unknown): ProjectBranchMeta | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.name !== 'string' ||
    item.name.trim().length === 0 ||
    typeof item.baseRevisionId !== 'string' ||
    item.baseRevisionId.length === 0
  ) {
    return null
  }
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.length > 0
      ? item.createdAt
      : new Date(0).toISOString()
  const updatedAt =
    typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : createdAt
  const name = item.name.trim()
  return {
    name,
    slug:
      typeof item.slug === 'string' && item.slug.trim().length > 0
        ? item.slug.trim()
        : slugifyBranchName(name),
    baseRevisionId: item.baseRevisionId,
    baseRevisionHash: typeof item.baseRevisionHash === 'string' ? item.baseRevisionHash : '',
    status: normalizeProjectBranchStatus(item.status),
    purpose: typeof item.purpose === 'string' ? item.purpose : '',
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    createdAt,
    updatedAt,
    mergedRevisionId:
      typeof item.mergedRevisionId === 'string' && item.mergedRevisionId.length > 0
        ? item.mergedRevisionId
        : null,
    lastMergeId:
      typeof item.lastMergeId === 'string' && item.lastMergeId.length > 0
        ? item.lastMergeId
        : null,
    revertedAt:
      typeof item.revertedAt === 'string' && item.revertedAt.length > 0
        ? item.revertedAt
        : null,
    reopenedCount:
      typeof item.reopenedCount === 'number' && Number.isFinite(item.reopenedCount)
        ? Math.max(0, Math.trunc(item.reopenedCount))
        : 0,
    previousMergeId:
      typeof item.previousMergeId === 'string' && item.previousMergeId.length > 0
        ? item.previousMergeId
        : null,
    lastRollbackId:
      typeof item.lastRollbackId === 'string' && item.lastRollbackId.length > 0
        ? item.lastRollbackId
        : null,
    configMapping: normalizeBranchConfigMapping(item.configMapping),
  }
}

/** 验证并归一化分支名称：1–64 字符。 */
export function validateBranchName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('分支名称不能为空')
  const name = raw.trim()
  if (name.length === 0) throw new Error('分支名称不能为空')
  if (name.length > MAX_BRANCH_NAME_LENGTH) {
    throw new Error(`分支名称不能超过 ${MAX_BRANCH_NAME_LENGTH} 个字符`)
  }
  return name
}

/** 验证并归一化分支用途：≤1000 字符。 */
export function validateBranchPurpose(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') throw new Error('分支用途不合法')
  const purpose = raw.trim()
  if (purpose.length > MAX_BRANCH_PURPOSE_LENGTH) {
    throw new Error(`分支用途不能超过 ${MAX_BRANCH_PURPOSE_LENGTH} 个字符`)
  }
  return purpose
}

/** 把分支名称转为 URL / 查找友好 slug（保留 Unicode 字母数字，其余折叠为连字符）。 */
export function slugifyBranchName(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug.length > 0 ? slug : 'branch'
}

/** 归一化 revision（供存储读取时兼容旧数据）。 */
export function normalizeProjectRevision(raw: unknown): ProjectRevision | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.id !== 'string' ||
    item.id.length === 0 ||
    typeof item.projectId !== 'string' ||
    item.projectId.length === 0 ||
    typeof item.hash !== 'string'
  ) {
    return null
  }
  const snapshotRaw = item.snapshot
  const snapshot =
    typeof snapshotRaw === 'object' && snapshotRaw !== null && !Array.isArray(snapshotRaw)
      ? (snapshotRaw as Record<string, unknown>)
      : {}
  return {
    id: item.id,
    projectId: item.projectId,
    parentRevisionId:
      typeof item.parentRevisionId === 'string' && item.parentRevisionId.length > 0
        ? item.parentRevisionId
        : null,
    source: isProjectRevisionSource(item.source) ? item.source : 'manual_checkpoint',
    summary: typeof item.summary === 'string' ? item.summary : '',
    hash: item.hash,
    createdBy:
      typeof item.createdBy === 'string' && item.createdBy.length > 0 ? item.createdBy : null,
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt.length > 0
        ? item.createdAt
        : new Date(0).toISOString(),
    snapshot: {
      tasks: Array.isArray(snapshot.tasks) ? snapshot.tasks : [],
    },
  }
}
