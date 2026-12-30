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
  'rebase',
  'restore_snapshot',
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
  /** 分支来源 / 关联的 Proposal id（可选；用于从 Proposal 创建分支与合并回写）。 */
  proposalId: string | null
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
    proposalId:
      typeof item.proposalId === 'string' && item.proposalId.length > 0
        ? item.proposalId
        : null,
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

/* --------------------------- 阶段 2：合并与回滚模型 --------------------------- */

export const MERGE_REQUEST_STATUSES = [
  'draft',
  'open',
  'approved',
  'merged',
  'rejected',
  'closed',
] as const
export type MergeRequestStatus = (typeof MERGE_REQUEST_STATUSES)[number]

export const MERGE_CONFLICT_CHOICES = ['main', 'branch', 'manual'] as const
export type MergeConflictChoice = (typeof MERGE_CONFLICT_CHOICES)[number]

export const ROLLBACK_MODES = [
  'revert_merge',
  'restore_snapshot',
  'revert_task',
  'revert_field',
] as const
export type RollbackMode = (typeof ROLLBACK_MODES)[number]

/** 可合并的任务字段（三方 diff / 合并应用 / 回滚恢复共用）。 */
export const MERGEABLE_TASK_FIELDS = [
  'title',
  'notes',
  'priority',
  'bucket',
  'status',
  'dueDate',
  'tags',
  'assigneeId',
  'estimate',
  'delegate',
  'typeId',
  'customFields',
  'blockedBy',
] as const
export type MergeableTaskField = (typeof MERGEABLE_TASK_FIELDS)[number]

/** 单个任务字段的三方差异值。 */
export interface TaskFieldDiff {
  field: MergeableTaskField
  baseValue: unknown
  mainValue: unknown
  branchValue: unknown
}

/** 分支任务在 diff 中的变更摘要。 */
export interface MergeTaskChange {
  taskId: string
  originTaskId: string | null
  title: string
  fields: TaskFieldDiff[]
}

/** 某任务某字段的冲突（三方值不同）。 */
export interface MergeConflict {
  taskId: string
  originTaskId: string | null
  title: string
  field: string
  baseValue: unknown
  mainValue: unknown
  branchValue: unknown
  /** 只读派生：是否已由 resolution 解决（存储 diff 时不落盘）。 */
  resolved?: boolean
  resolution?: MergeConflictChoice | null
  resolutionValue?: unknown
}

/** 冲突解决记录（与 MergeConflict 以 taskId + field 对应）。 */
export interface MergeConflictResolution {
  taskId: string
  field: string
  choice: MergeConflictChoice
  value?: unknown
  resolvedBy: string
  resolvedAt: string
}

/** MergeRequest 上保存的 diff 快照（创建/刷新/解决冲突时重算）。 */
export interface MergeDiffSnapshot {
  addedTasks: MergeTaskChange[]
  modifiedTasks: MergeTaskChange[]
  removedTasks: string[]
  conflicts: MergeConflict[]
}

export interface MergeApproval {
  actorId: string
  at: string
  comment: string
}

/** Cherry-pick 选择范围：null 表示不限制（全部）。 */
export interface MergeSelection {
  addedTaskIds: string[] | null
  /** taskId -> 选中的字段列表（空数组/未列出的任务不纳入；键存在表示选中该任务）。 */
  modified: Record<string, string[]> | null
}

export function emptyMergeSelection(): MergeSelection {
  return { addedTaskIds: null, modified: null }
}

export function normalizeMergeSelection(raw: unknown): MergeSelection {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return emptyMergeSelection()
  const item = raw as Record<string, unknown>
  const addedTaskIds =
    item.addedTaskIds === null || item.addedTaskIds === undefined
      ? null
      : Array.isArray(item.addedTaskIds)
        ? item.addedTaskIds.filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          )
        : null
  let modified: Record<string, string[]> | null = null
  if (item.modified !== null && item.modified !== undefined && typeof item.modified === 'object' && !Array.isArray(item.modified)) {
    modified = {}
    for (const [taskId, fields] of Object.entries(item.modified as Record<string, unknown>)) {
      if (taskId.length === 0) continue
      modified[taskId] = Array.isArray(fields)
        ? fields.filter((field): field is string => typeof field === 'string' && field.length > 0)
        : []
    }
  }
  return { addedTaskIds, modified }
}

export interface MergeRequest {
  id: string
  sourceBranchId: string
  targetProjectId: string
  title: string
  description: string
  baseRevisionId: string
  targetRevisionId: string | null
  /** main 任务合并相关字段的状态 hash（检测 main 是否在 MR 创建后变化）。 */
  targetStateHash: string
  /** 分支任务合并相关字段的状态 hash（检测分支是否在 MR 创建后变化）。 */
  sourceStateHash: string
  status: MergeRequestStatus
  createdBy: string
  reviewers: string[]
  approvals: MergeApproval[]
  diff: MergeDiffSnapshot
  selection: MergeSelection
  resolutions: MergeConflictResolution[]
  mergedBy: string | null
  mergedAt: string | null
  rejectedBy: string | null
  rejectedAt: string | null
  rejectReason: string | null
  version: number
  createdAt: string
  updatedAt: string
}

export interface MergeAppliedChangeCreated {
  mainTaskId: string
  branchTaskId: string
  title: string
  after: Record<string, unknown>
}

export interface MergeAppliedChangeUpdated {
  taskId: string
  branchTaskId: string
  fields: string[]
  before: Record<string, unknown>
  after: Record<string, unknown>
}

export interface MergeRecord {
  id: string
  sourceBranchId: string
  targetProjectId: string
  baseRevisionId: string
  targetRevisionId: string | null
  mergedRevisionId: string
  /** 冲销 / 回写的关联 Proposal id（来自分支 meta.proposalId）。 */
  proposalId: string | null
  appliedChanges: {
    tasksCreated: MergeAppliedChangeCreated[]
    tasksUpdated: MergeAppliedChangeUpdated[]
    tasksRemoved: string[]
    evidenceLinked: string[]
  }
  approvedBy: string
  mergedBy: string
  mergedAt: string
  previousMergeId: string | null
}

export interface RollbackConflict {
  taskId: string
  field: string
  kind: 'task_modified_after_merge' | 'field_modified_after_merge'
  currentValue: unknown
  mergedValue: unknown
  restoreValue: unknown
}

export interface RollbackRecord {
  id: string
  targetProjectId: string
  targetMergeId: string
  targetRevisionId: string | null
  mode: RollbackMode
  inverseChanges: {
    tasksDeleted: Array<{ taskId: string; branchTaskId: string | null; title: string }>
    fieldsRestored: Array<{ taskId: string; field: string; from: unknown; to: unknown }>
  }
  conflicts: RollbackConflict[]
  forced: boolean
  reason: string
  requestedBy: string
  approvedBy: string
  appliedBy: string
  appliedAt: string
  resultRevisionId: string
}

export function isMergeRequestStatus(value: unknown): value is MergeRequestStatus {
  return (
    typeof value === 'string' &&
    (MERGE_REQUEST_STATUSES as readonly string[]).includes(value)
  )
}

export function isMergeConflictChoice(value: unknown): value is MergeConflictChoice {
  return (
    typeof value === 'string' &&
    (MERGE_CONFLICT_CHOICES as readonly string[]).includes(value)
  )
}

export function isRollbackMode(value: unknown): value is RollbackMode {
  return typeof value === 'string' && (ROLLBACK_MODES as readonly string[]).includes(value)
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item.length > 0)
}

function normalizeTaskFieldDiff(raw: unknown): TaskFieldDiff | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.field !== 'string' ||
    !(MERGEABLE_TASK_FIELDS as readonly string[]).includes(item.field)
  ) {
    return null
  }
  return {
    field: item.field as MergeableTaskField,
    baseValue: item.baseValue ?? null,
    mainValue: item.mainValue ?? null,
    branchValue: item.branchValue ?? null,
  }
}

function normalizeMergeTaskChange(raw: unknown): MergeTaskChange | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (typeof item.taskId !== 'string' || typeof item.title !== 'string') return null
  const fields = Array.isArray(item.fields)
    ? item.fields
        .map(normalizeTaskFieldDiff)
        .filter((field): field is TaskFieldDiff => field !== null)
    : []
  return {
    taskId: item.taskId,
    originTaskId:
      typeof item.originTaskId === 'string' && item.originTaskId.length > 0
        ? item.originTaskId
        : null,
    title: item.title,
    fields,
  }
}

function normalizeMergeConflict(raw: unknown): MergeConflict | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.taskId !== 'string' ||
    typeof item.title !== 'string' ||
    typeof item.field !== 'string'
  ) {
    return null
  }
  return {
    taskId: item.taskId,
    originTaskId:
      typeof item.originTaskId === 'string' && item.originTaskId.length > 0
        ? item.originTaskId
        : null,
    title: item.title,
    field: item.field,
    baseValue: item.baseValue ?? null,
    mainValue: item.mainValue ?? null,
    branchValue: item.branchValue ?? null,
  }
}

function normalizeConflictResolution(raw: unknown): MergeConflictResolution | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.taskId !== 'string' ||
    typeof item.field !== 'string' ||
    !isMergeConflictChoice(item.choice)
  ) {
    return null
  }
  return {
    taskId: item.taskId,
    field: item.field,
    choice: item.choice,
    ...(item.value !== undefined ? { value: item.value } : {}),
    resolvedBy: typeof item.resolvedBy === 'string' ? item.resolvedBy : '',
    resolvedAt:
      typeof item.resolvedAt === 'string' && item.resolvedAt.length > 0
        ? item.resolvedAt
        : new Date(0).toISOString(),
  }
}

function normalizeApproval(raw: unknown): MergeApproval | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (typeof item.actorId !== 'string' || item.actorId.length === 0) return null
  return {
    actorId: item.actorId,
    at: typeof item.at === 'string' ? item.at : new Date(0).toISOString(),
    comment: typeof item.comment === 'string' ? item.comment : '',
  }
}

export function normalizeMergeRequest(raw: unknown): MergeRequest | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.id !== 'string' ||
    typeof item.sourceBranchId !== 'string' ||
    typeof item.targetProjectId !== 'string'
  ) {
    return null
  }
  const diffRaw =
    typeof item.diff === 'object' && item.diff !== null && !Array.isArray(item.diff)
      ? (item.diff as Record<string, unknown>)
      : {}
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.length > 0
      ? item.createdAt
      : new Date(0).toISOString()
  const updatedAt =
    typeof item.updatedAt === 'string' && item.updatedAt.length > 0 ? item.updatedAt : createdAt
  return {
    id: item.id,
    sourceBranchId: item.sourceBranchId,
    targetProjectId: item.targetProjectId,
    title: typeof item.title === 'string' ? item.title : '',
    description: typeof item.description === 'string' ? item.description : '',
    baseRevisionId: typeof item.baseRevisionId === 'string' ? item.baseRevisionId : '',
    targetRevisionId:
      typeof item.targetRevisionId === 'string' && item.targetRevisionId.length > 0
        ? item.targetRevisionId
        : null,
    targetStateHash: typeof item.targetStateHash === 'string' ? item.targetStateHash : '',
    sourceStateHash: typeof item.sourceStateHash === 'string' ? item.sourceStateHash : '',
    status: isMergeRequestStatus(item.status) ? item.status : 'open',
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    reviewers: normalizeStringArray(item.reviewers),
    approvals: Array.isArray(item.approvals)
      ? item.approvals
          .map(normalizeApproval)
          .filter((approval): approval is MergeApproval => approval !== null)
      : [],
    diff: {
      addedTasks: Array.isArray(diffRaw.addedTasks)
        ? diffRaw.addedTasks
            .map(normalizeMergeTaskChange)
            .filter((change): change is MergeTaskChange => change !== null)
        : [],
      modifiedTasks: Array.isArray(diffRaw.modifiedTasks)
        ? diffRaw.modifiedTasks
            .map(normalizeMergeTaskChange)
            .filter((change): change is MergeTaskChange => change !== null)
        : [],
      removedTasks: normalizeStringArray(diffRaw.removedTasks),
      conflicts: Array.isArray(diffRaw.conflicts)
        ? diffRaw.conflicts
            .map(normalizeMergeConflict)
            .filter((conflict): conflict is MergeConflict => conflict !== null)
        : [],
    },
    selection: normalizeMergeSelection(item.selection),
    resolutions: Array.isArray(item.resolutions)
      ? item.resolutions
          .map(normalizeConflictResolution)
          .filter((resolution): resolution is MergeConflictResolution => resolution !== null)
      : [],
    mergedBy:
      typeof item.mergedBy === 'string' && item.mergedBy.length > 0 ? item.mergedBy : null,
    mergedAt:
      typeof item.mergedAt === 'string' && item.mergedAt.length > 0 ? item.mergedAt : null,
    rejectedBy:
      typeof item.rejectedBy === 'string' && item.rejectedBy.length > 0 ? item.rejectedBy : null,
    rejectedAt:
      typeof item.rejectedAt === 'string' && item.rejectedAt.length > 0 ? item.rejectedAt : null,
    rejectReason:
      typeof item.rejectReason === 'string' && item.rejectReason.length > 0
        ? item.rejectReason
        : null,
    version: typeof item.version === 'number' && item.version > 0 ? Math.trunc(item.version) : 1,
    createdAt,
    updatedAt,
  }
}

function normalizeRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

export function normalizeMergeRecord(raw: unknown): MergeRecord | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.id !== 'string' ||
    typeof item.sourceBranchId !== 'string' ||
    typeof item.targetProjectId !== 'string' ||
    typeof item.mergedRevisionId !== 'string'
  ) {
    return null
  }
  const applied = normalizeRecord(item.appliedChanges)
  const tasksCreated = Array.isArray(applied.tasksCreated)
    ? applied.tasksCreated
        .map((entry) => {
          const value = normalizeRecord(entry)
          if (typeof value.mainTaskId !== 'string') return null
          return {
            mainTaskId: value.mainTaskId,
            branchTaskId: typeof value.branchTaskId === 'string' ? value.branchTaskId : '',
            title: typeof value.title === 'string' ? value.title : '',
            after: normalizeRecord(value.after),
          } satisfies MergeAppliedChangeCreated
        })
        .filter((entry): entry is MergeAppliedChangeCreated => entry !== null)
    : []
  const tasksUpdated = Array.isArray(applied.tasksUpdated)
    ? applied.tasksUpdated
        .map((entry) => {
          const value = normalizeRecord(entry)
          if (typeof value.taskId !== 'string') return null
          return {
            taskId: value.taskId,
            branchTaskId: typeof value.branchTaskId === 'string' ? value.branchTaskId : '',
            fields: normalizeStringArray(value.fields),
            before: normalizeRecord(value.before),
            after: normalizeRecord(value.after),
          } satisfies MergeAppliedChangeUpdated
        })
        .filter((entry): entry is MergeAppliedChangeUpdated => entry !== null)
    : []
  return {
    id: item.id,
    sourceBranchId: item.sourceBranchId,
    targetProjectId: item.targetProjectId,
    baseRevisionId: typeof item.baseRevisionId === 'string' ? item.baseRevisionId : '',
    targetRevisionId:
      typeof item.targetRevisionId === 'string' && item.targetRevisionId.length > 0
        ? item.targetRevisionId
        : null,
    mergedRevisionId: item.mergedRevisionId,
    proposalId:
      typeof item.proposalId === 'string' && item.proposalId.length > 0
        ? item.proposalId
        : null,
    appliedChanges: {
      tasksCreated,
      tasksUpdated,
      tasksRemoved: normalizeStringArray(applied.tasksRemoved),
      evidenceLinked: normalizeStringArray(applied.evidenceLinked),
    },
    approvedBy: typeof item.approvedBy === 'string' ? item.approvedBy : '',
    mergedBy: typeof item.mergedBy === 'string' ? item.mergedBy : '',
    mergedAt:
      typeof item.mergedAt === 'string' && item.mergedAt.length > 0
        ? item.mergedAt
        : new Date(0).toISOString(),
    previousMergeId:
      typeof item.previousMergeId === 'string' && item.previousMergeId.length > 0
        ? item.previousMergeId
        : null,
  }
}

export function normalizeRollbackRecord(raw: unknown): RollbackRecord | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (
    typeof item.id !== 'string' ||
    typeof item.targetProjectId !== 'string' ||
    typeof item.targetMergeId !== 'string' ||
    typeof item.resultRevisionId !== 'string'
  ) {
    return null
  }
  const inverse = normalizeRecord(item.inverseChanges)
  const tasksDeleted = Array.isArray(inverse.tasksDeleted)
    ? inverse.tasksDeleted
        .map((entry) => {
          const value = normalizeRecord(entry)
          if (typeof value.taskId !== 'string') return null
          return {
            taskId: value.taskId,
            branchTaskId:
              typeof value.branchTaskId === 'string' && value.branchTaskId.length > 0
                ? value.branchTaskId
                : null,
            title: typeof value.title === 'string' ? value.title : '',
          }
        })
        .filter(
          (entry): entry is { taskId: string; branchTaskId: string | null; title: string } =>
            entry !== null,
        )
    : []
  const fieldsRestored = Array.isArray(inverse.fieldsRestored)
    ? inverse.fieldsRestored
        .map((entry): { taskId: string; field: string; from: unknown; to: unknown } | null => {
          const value = normalizeRecord(entry)
          if (typeof value.taskId !== 'string' || typeof value.field !== 'string') return null
          return {
            taskId: value.taskId,
            field: value.field,
            from: value.from ?? null,
            to: value.to ?? null,
          }
        })
        .filter(
          (
            entry,
          ): entry is { taskId: string; field: string; from: unknown; to: unknown } =>
            entry !== null,
        )
    : []
  const conflicts = Array.isArray(item.conflicts)
    ? item.conflicts
        .map((entry): RollbackConflict | null => {
          const value = normalizeRecord(entry)
          if (
            typeof value.taskId !== 'string' ||
            typeof value.field !== 'string' ||
            typeof value.kind !== 'string'
          ) {
            return null
          }
          return {
            taskId: value.taskId,
            field: value.field,
            kind: value.kind as RollbackConflict['kind'],
            currentValue: value.currentValue ?? null,
            mergedValue: value.mergedValue ?? null,
            restoreValue: value.restoreValue ?? null,
          }
        })
        .filter((entry): entry is RollbackConflict => entry !== null)
    : []
  const appliedAt =
    typeof item.appliedAt === 'string' && item.appliedAt.length > 0
      ? item.appliedAt
      : new Date(0).toISOString()
  return {
    id: item.id,
    targetProjectId: item.targetProjectId,
    targetMergeId: item.targetMergeId,
    targetRevisionId:
      typeof item.targetRevisionId === 'string' && item.targetRevisionId.length > 0
        ? item.targetRevisionId
        : null,
    mode: isRollbackMode(item.mode) ? item.mode : 'revert_merge',
    inverseChanges: { tasksDeleted, fieldsRestored },
    conflicts,
    forced: item.forced === true,
    reason: typeof item.reason === 'string' ? item.reason : '',
    requestedBy: typeof item.requestedBy === 'string' ? item.requestedBy : '',
    approvedBy: typeof item.approvedBy === 'string' ? item.approvedBy : '',
    appliedBy: typeof item.appliedBy === 'string' ? item.appliedBy : '',
    appliedAt,
    resultRevisionId: item.resultRevisionId,
  }
}

/** 对外解析结果（ResolveEntity / LinkEntity / Agent prompt）使用的 Project Branch 元信息。 */
export interface ProjectBranchInfo {
  /** 分支项目 id（Project.id；与 branchId 相同）。 */
  projectId: string
  /** 主线（main）项目 id。 */
  mainProjectId: string
  /** 分支项目 id（语义别名；等价于 projectId）。 */
  branchId: string
  /** 分支名称（例如 feature/Asana）。 */
  name: string
  /** 分支 slug。 */
  slug: string
  /** 分支状态。 */
  status: string
  /** 建议对齐的 git 分支名（与分支名称相同）。 */
  gitBranch: string
}

export interface ProjectBranchInfoProject {
  id: string
  kind?: string | null
  parentProjectId?: string | null
  branch?: { name: string; slug: string; status: string } | null
}

/** 从项目元数据推导 Project Branch 信息；main 项目返回 null。 */
export function projectBranchInfoFromProject(
  project: ProjectBranchInfoProject | null | undefined,
): ProjectBranchInfo | null {
  if (
    project === null ||
    project === undefined ||
    project.kind !== 'branch' ||
    typeof project.parentProjectId !== 'string' ||
    project.parentProjectId.length === 0 ||
    project.branch === null ||
    project.branch === undefined
  ) {
    return null
  }
  return {
    projectId: project.id,
    mainProjectId: project.parentProjectId,
    branchId: project.id,
    name: project.branch.name,
    slug: project.branch.slug,
    status: project.branch.status,
    gitBranch: project.branch.name,
  }
}

/** 统一的分支对齐系统规则（AGENTS.md / taskAgentPrompt / Agent context 共用）。 */
export const PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE =
  '访问 workingplane 资源时，以解析结果中的 projectBranch 为唯一依据：若当前 git 工作区不在该分支，先对齐再继续——该分支已有 worktree 则进入其目录，否则 checkout（不存在则从默认分支创建）。不要用 git 现状反推或质疑项目分支；git 只是项目分支的执行态投影。'

/** 生成 Agent prompt 中的 Project Branch 段落行（main 项目返回空数组）。 */
export function projectBranchPromptLines(info: ProjectBranchInfo | null | undefined): string[] {
  if (info === null || info === undefined) return []
  return [
    `- Project Branch: ${info.name}（${info.status}）`,
    `- Main Project ID: ${info.mainProjectId}`,
    `- Branch Project ID: ${info.branchId}`,
    `- Git Branch: ${info.gitBranch}`,
    `- Branch Rule: ${PROJECT_BRANCH_SOURCE_OF_TRUTH_RULE}`,
  ]
}
