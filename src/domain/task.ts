// FP: fp-ts (pipe, Ord, Array) - 任务视图归类与排序。
import { pipe } from 'fp-ts/function'
import * as A from 'fp-ts/Array'
import * as Ord from 'fp-ts/Ord'
import { compareIso, todayIso, type IsoDate } from './date'
import type { Actor } from './activity'
import {
  normalizeTaskCustomFields,
  type CustomFieldValues,
} from './customField'
import { normalizeTeam, type TeamRole, type TeamRoleDraft } from './team'

/** 任务标识（服务端/本地生成的 UUID）。 */
export type TaskId = string

/** 任务生命周期状态：待办（todo）、进行中（doing）、待评审（review）或已完成（done）。 */
export type TaskStatus = 'open' | 'in_progress' | 'review' | 'completed'

/** 独立验收/审查状态：待验收 / 通过 / 需修改（与任务生命周期状态分离）。 */
export const REVIEW_STATUSES = ['pending', 'approved', 'changes_requested'] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

/** 验收结论：只允许通过或需修改。 */
export const REVIEW_CONCLUSIONS = ['approved', 'changes_requested'] as const
export type ReviewConclusion = (typeof REVIEW_CONCLUSIONS)[number]

export function isReviewStatus(value: unknown): value is ReviewStatus {
  return typeof value === 'string' && (REVIEW_STATUSES as readonly string[]).includes(value)
}

export function isReviewConclusion(value: unknown): value is ReviewConclusion {
  return value === 'approved' || value === 'changes_requested'
}

/** 归一化验收/审查者 Actor；非法返回 null。 */
export function normalizeReviewActor(raw: unknown): Actor | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (
    (item.kind !== 'human' && item.kind !== 'agent') ||
    typeof item.name !== 'string' ||
    item.name.trim().length === 0
  ) {
    return null
  }
  return {
    kind: item.kind,
    name: item.name.trim(),
    modelId: typeof item.modelId === 'string' && item.modelId.length > 0 ? item.modelId : null,
  }
}

/** 任务归属清单的合法取值（收件箱 / 今天 / 随时 / 某天 / 暂缓）。 */
export const TASK_BUCKETS = ['inbox', 'today', 'anytime', 'someday', 'pending'] as const

/** 任务的归属清单：收件箱 / 今天 / 随时 / 某天 / 暂缓（提出了但暂不执行）。 */
export type TaskBucket = (typeof TASK_BUCKETS)[number]

/** 任务优先级，用于项目看板与列表的视觉强调。 */
export const TASK_PRIORITIES = ['high', 'medium', 'low'] as const

/** 优先级取值。 */
export type TaskPriority = (typeof TASK_PRIORITIES)[number]

/** 任务来源：手动创建 / Agent 创建 / 表单 / Webhook / 导入。 */
export const TASK_ORIGINS = ['manual', 'agent', 'form', 'webhook', 'import'] as const

/** 任务来源取值。 */
export type TaskOrigin = (typeof TASK_ORIGINS)[number]

/** Triage 分诊状态：未进入分诊 / 待分诊 / 已接受 / 已拒绝 / 重复 / 稍后。 */
export const TRIAGE_STATES = ['none', 'pending', 'accepted', 'declined', 'duplicate', 'snoozed'] as const

/** Triage 分诊状态取值。 */
export type TriageState = (typeof TRIAGE_STATES)[number]

/** 归一化任务来源（非法值回退 manual）。 */
export function normalizeTaskOrigin(value: unknown): TaskOrigin {
  return typeof value === 'string' && (TASK_ORIGINS as readonly string[]).includes(value)
    ? (value as TaskOrigin)
    : 'manual'
}

/** 归一化 Triage 分诊状态（非法值回退 none）。 */
export function normalizeTriageState(value: unknown): TriageState {
  return typeof value === 'string' && (TRIAGE_STATES as readonly string[]).includes(value)
    ? (value as TriageState)
    : 'none'
}

/** 任务可见性：工作区成员可见，或仅参与者 / 指定成员可见。 */
export const TASK_VISIBILITIES = ['workspace', 'private'] as const

/** 可见性取值。 */
export type TaskVisibility = (typeof TASK_VISIBILITIES)[number]

/**
 * 任务卡互动计数（Human / Agent 分别区分点击与阅读）。
 *
 * - 由独立存储 `<workspace dataDir>/task-engagement.json` 维护，不写入 tasks.json；
 * - 点击：Human 在 UI 点击任务卡（打开详情/卡片的显式操作）；Agent 显式获取单个任务卡（如 task(id)/GetTask）；
 * - 阅读：Human 打开任务详情或卡片浮层；Agent 读取任务详情、协作记录、正文或运行任务上下文；
 * - 展示约定：界面只显示 Human 点击次数（humanClicks），其余计数仅记录与经 API 返回。
 */
export interface TaskEngagement {
  humanClicks: number
  humanReads: number
  agentClicks: number
  agentReads: number
}

/** 空互动计数。 */
export function emptyTaskEngagement(): TaskEngagement {
  return { humanClicks: 0, humanReads: 0, agentClicks: 0, agentReads: 0 }
}

/** 把任意来源的互动计数归一化为非负整数；缺失/非法回退 0。 */
export function normalizeTaskEngagement(raw: unknown): TaskEngagement {
  const source =
    typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const count = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.trunc(value))
      : 0
  return {
    humanClicks: count(source.humanClicks),
    humanReads: count(source.humanReads),
    agentClicks: count(source.agentClicks),
    agentReads: count(source.agentReads),
  }
}

/**
 * 任务（Task Card 的最小实现）。
 *
 * 设计要点：`bucket` 表达“用户把它放在哪里”，`dueDate` 表达“什么时候到期”，
 * 两者分开后，视图归类（见 `views.ts`）就是纯函数，便于后续接入 Agent 工作流。
 * `projectId` 把任务挂到项目主页与看板，`priority` 用于排序与视觉强调。
 */
/** 被委派的执行者类型：工作区 Agent Token 或持久化专家（Expert）。 */
export type TaskDelegateKind = 'agent' | 'expert'

/** 任务级委派对象；与 Human 负责人 assigneeId 分离，不改变任务所有权。 */
export interface TaskDelegate {
  kind: TaskDelegateKind
  id: string
  name: string
  modelId: string | null
}

/** 任务的项目分支溯源信息（分支任务 / 合并来源 / 回滚标记）。 */
export interface TaskBranchMeta {
  /** 派生自 main 的任务 id；分支新增任务为 null。 */
  originTaskId: string | null
  /** 分支创建时 main 任务的 version（base 版本）。 */
  baseVersion: number | null
  /** 合并进 main 的来源分支项目 id。 */
  mergedFromBranchId: string | null
  /** 来源分支任务 id（main 任务侧溯源）。 */
  mergedFromTaskId: string | null
  /** 合并后对应的 main 任务 id（分支任务侧溯源）。 */
  mergedIntoTaskId: string | null
  /** 最近一次合并对应的 revision id。 */
  mergedRevisionId: string | null
  /** 最近一次回滚记录 id。 */
  rolledBackBy: string | null
}

export interface Task {
  id: TaskId
  title: string
  notes: string
  bucket: TaskBucket
  status: TaskStatus
  priority: TaskPriority
  projectId: string | null
  /** 归属的 Proposal（聚合总卡片）id；不属于任何提案为 null。 */
  proposalId: string | null
  /** 父任务（关联卡片 / 子卡挂靠的上级卡片）id；顶层卡片为 null。 */
  parentId: TaskId | null
  /** 所属里程碑 id（同项目）；无里程碑为 null。 */
  milestoneId: string | null
  /** 所属周期（Cycle）id（同项目，最多一个）；不属于任何周期为 null。 */
  cycleId: string | null
  /** 所属交付模块（Module）id 列表（同项目，可多个）；未加入模块为空数组。 */
  moduleIds: string[]
  /** 所属任务类型（TaskType）id（同项目，最多一个）；未指定为 null。 */
  typeId: string | null
  /** 项目自定义字段值（字段 id → JSON 值）；旧任务/未填为空对象。 */
  customFields: CustomFieldValues
  /** 可选估算值（由项目 estimateSystem 决定格式：points / categories / time）；未设置为 null。 */
  estimate: string | null
  /** 被委派的 Agent / 专家；与 Human 负责人 assigneeId 分离。 */
  delegate: TaskDelegate | null
  /** 独立验收/审查状态（与任务生命周期 status 分离）。 */
  reviewStatus: ReviewStatus
  /** 最近一次提交验收的审查者（Human / Agent）；无验收记录为 null。 */
  reviewedBy: Actor | null
  /** 最近一次验收时间（ISO）；无验收记录为 null。 */
  reviewedAt: string | null
  /** 最近一次验收关联的提交/commit（如 58fe8b5）；可为 null。 */
  reviewCommit: string | null
  dueDate: IsoDate | null
  tags: string[]
  /** 是否置顶：置顶任务排在同一状态分组的最前，参照 Tiny-Todo 的 Pin to top。 */
  pinned: boolean
  createdAt: string
  completedAt: string | null
  /** 任务卡上的多角色 Team 配置（plan / worker / reviewer 等）。 */
  team: TeamRole[]
  /** 负责人（User.id）；未分配为 null。 */
  assigneeId: string | null
  /** 创建人 / 上报人（User.id）；旧数据或脚本创建时可为 null。 */
  reporterId: string | null
  /** 业务版本号：每次成功更新递增，用于乐观并发控制与展示。 */
  version: number
  /** 最近更新时间（ISO 字符串）。 */
  updatedAt: string
  /** 当前认领人（User.id）；超过 CLAIM_TTL_MS 未活跃视为自动释放。 */
  claimedBy: string | null
  /** 认领时间（ISO 字符串），用于超时释放判断。 */
  claimedAt: string | null
  /** 前置依赖任务 id 列表；阻塞数由 blockerCount 动态计算，不落存储。 */
  blockedBy: TaskId[]
  /** 动态计算的阻塞数（GraphQL 字段；不参与持久化）。 */
  blockers?: number
  /** 任务来源（手动 / Agent / 表单 / Webhook / 导入）。 */
  origin: TaskOrigin
  /** Triage 分诊状态（none 表示未进入分诊队列）。 */
  triageState: TriageState
  /** Triage 拒绝 / 重复等操作的原因。 */
  triageReason: string | null
  /** 重复任务指向的主任务 id（triageState=duplicate 时）。 */
  duplicateOf: TaskId | null
  /** Triage 稍后提醒截止时间（ISO；到期后自动回到待分诊）。 */
  triageSnoozedUntil: string | null
  /** 任务可见性：workspace（工作区成员可见）或 private（仅参与者 / 指定成员可见）。 */
  visibility: TaskVisibility
  /** private 任务额外可见的用户 id 列表。 */
  visibleUserIds: string[]
  /** 项目分支溯源（旧任务/普通任务为 null）。 */
  branchMeta: TaskBranchMeta | null
  /**
   * 任务卡互动计数（只读派生字段，不落 tasks.json；GraphQL `Task.engagement` 总能返回）。
   * 由 `server/taskEngagement.ts` 依据 `<dataDir>/task-engagement.json` 附加。
   */
  engagement?: TaskEngagement
}

/** 新建任务时允许提交的字段（均为可选，缺省值由 `makeTask` 补齐）。 */
export interface TaskDraft {
  title: string
  notes?: string
  bucket?: TaskBucket
  priority?: TaskPriority
  projectId?: string | null
  proposalId?: string | null
  /** 关联到已有任务卡作为子卡：父任务 id（可选）。 */
  parentId?: TaskId | null
  /** 所属里程碑 id（可选）。 */
  milestoneId?: string | null
  /** 所属周期（Cycle）id（可选；同项目、最多一个）。 */
  cycleId?: string | null
  /** 所属交付模块（Module）id 列表（可选；同项目、可多个）。 */
  moduleIds?: string[]
  /** 所属任务类型（TaskType）id（可选；同项目）。 */
  typeId?: string | null
  /** 自定义字段值（可选；由 resolver 按项目字段校验）。 */
  customFields?: CustomFieldValues | null
  /** 可选估算值（可选；由项目 estimateSystem 校验）。 */
  estimate?: string | null
  /** 被委派的 Agent / 专家（可选）。 */
  delegate?: TaskDelegate | null
  /** 分支溯源（内部复制分支任务时写入；普通创建为 null）。 */
  branchMeta?: TaskBranchMeta | null
  dueDate?: IsoDate | null
  tags?: string[]
  pinned?: boolean
  team?: TeamRoleDraft[]
  assigneeId?: string | null
  reporterId?: string | null
  blockedBy?: TaskId[]
  visibility?: TaskVisibility
  visibleUserIds?: string[]
  origin?: TaskOrigin
  triageState?: TriageState
  triageReason?: string | null
  duplicateOf?: TaskId | null
  triageSnoozedUntil?: string | null
}

/** 局部更新任务的字段集合，未出现的字段保持不变。 */
export interface TaskPatch {
  title?: string
  notes?: string
  bucket?: TaskBucket
  status?: TaskStatus
  priority?: TaskPriority
  projectId?: string | null
  proposalId?: string | null
  /** 变更父任务（关联卡片）；传 null 可解除关联。 */
  parentId?: TaskId | null
  /** 变更里程碑；传 null 可解除关联。 */
  milestoneId?: string | null
  /** 变更所属周期；传 null 可解除关联。 */
  cycleId?: string | null
  /** 变更所属模块列表；传 [] 可解除全部模块关联。 */
  moduleIds?: string[]
  /** 变更任务类型；传 null 可清除类型。 */
  typeId?: string | null
  /** 变更自定义字段值（整体替换）；传 {} 可清空。 */
  customFields?: CustomFieldValues | null
  /** 变更可选估算值；传 null 可清空。 */
  estimate?: string | null
  /** 变更委派；传 null 可取消委派。 */
  delegate?: TaskDelegate | null
  /** 分支溯源（合并/回滚内部写入；API 不直接暴露）。 */
  branchMeta?: TaskBranchMeta | null
  dueDate?: IsoDate | null
  tags?: string[]
  pinned?: boolean
  team?: TeamRoleDraft[]
  assigneeId?: string | null
  blockedBy?: TaskId[]
  visibility?: TaskVisibility
  visibleUserIds?: string[]
  origin?: TaskOrigin
  triageState?: TriageState
  triageReason?: string | null
  duplicateOf?: TaskId | null
  triageSnoozedUntil?: string | null
}

/** 归一化模块 id 列表：去除首尾空白、去重、丢弃空值。 */
export function normalizeTaskModuleIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [
    ...new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ]
}

/** 归一化委派对象；缺失或非法返回 null。 */
export function normalizeTaskDelegate(raw: unknown): TaskDelegate | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  if (
    (item.kind !== 'agent' && item.kind !== 'expert') ||
    typeof item.id !== 'string' ||
    item.id.trim().length === 0 ||
    typeof item.name !== 'string' ||
    item.name.trim().length === 0
  ) {
    return null
  }
  return {
    kind: item.kind,
    id: item.id.trim(),
    name: item.name.trim(),
    modelId: typeof item.modelId === 'string' && item.modelId.length > 0 ? item.modelId : null,
  }
}

/** 归一化分支溯源信息；无有效字段返回 null。 */
export function normalizeTaskBranchMeta(raw: unknown): TaskBranchMeta | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  const str = (value: unknown): string | null =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
  const num = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? Math.trunc(value)
      : null
  const meta: TaskBranchMeta = {
    originTaskId: str(item.originTaskId),
    baseVersion: num(item.baseVersion),
    mergedFromBranchId: str(item.mergedFromBranchId),
    mergedFromTaskId: str(item.mergedFromTaskId),
    mergedIntoTaskId: str(item.mergedIntoTaskId),
    mergedRevisionId: str(item.mergedRevisionId),
    rolledBackBy: str(item.rolledBackBy),
  }
  const hasAny = Object.values(meta).some((value) => value !== null)
  return hasAny ? meta : null
}

/** 用草稿和当前时间构造一个完整任务；这是唯一允许创建 Task 字面量的地方。 */
export function makeTask(id: TaskId, draft: TaskDraft, now: Date = new Date()): Task {
  const bucket = draft.bucket ?? 'inbox'
  const createdAt = now.toISOString()
  return {
    id,
    title: draft.title.trim(),
    notes: draft.notes?.trim() ?? '',
    bucket,
    status: 'open',
    priority: draft.priority ?? 'medium',
    projectId: draft.projectId ?? null,
    proposalId:
      typeof draft.proposalId === 'string' && draft.proposalId.length > 0
        ? draft.proposalId
        : null,
    parentId:
      typeof draft.parentId === 'string' &&
      draft.parentId.length > 0 &&
      draft.parentId !== id
        ? draft.parentId
        : null,
    milestoneId:
      typeof draft.milestoneId === 'string' && draft.milestoneId.length > 0
        ? draft.milestoneId
        : null,
    cycleId:
      typeof draft.cycleId === 'string' && draft.cycleId.length > 0 ? draft.cycleId : null,
    moduleIds: normalizeTaskModuleIds(draft.moduleIds),
    typeId:
      typeof draft.typeId === 'string' && draft.typeId.length > 0 ? draft.typeId : null,
    customFields: normalizeTaskCustomFields(draft.customFields),
    estimate:
      typeof draft.estimate === 'string' && draft.estimate.trim().length > 0
        ? draft.estimate.trim()
        : null,
    delegate: normalizeTaskDelegate(draft.delegate),
    reviewStatus: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    reviewCommit: null,
    // Pending 暂缓任务不安排日期：统一在领域层归一化，外部 API / MCP 写入同样生效。
    dueDate: bucket === 'pending' ? null : (draft.dueDate ?? null),
    tags: draft.tags ?? [],
    pinned: draft.pinned ?? false,
    createdAt,
    completedAt: null,
    team: normalizeTeam(draft.team),
    assigneeId: draft.assigneeId ?? null,
    reporterId: draft.reporterId ?? null,
    version: 1,
    updatedAt: createdAt,
    claimedBy: null,
    claimedAt: null,
    blockedBy: Array.isArray(draft.blockedBy) ? [...new Set(draft.blockedBy.filter((dep) => typeof dep === 'string' && dep.length > 0 && dep !== id))] : [],
    visibility: draft.visibility === 'private' ? 'private' : 'workspace',
    visibleUserIds: Array.isArray(draft.visibleUserIds)
      ? [...new Set(draft.visibleUserIds.filter((uid) => typeof uid === 'string' && uid.length > 0))]
      : [],
    origin: normalizeTaskOrigin(draft.origin),
    triageState: normalizeTriageState(draft.triageState),
    triageReason:
      typeof draft.triageReason === 'string' && draft.triageReason.trim().length > 0
        ? draft.triageReason.trim()
        : null,
    duplicateOf:
      typeof draft.duplicateOf === 'string' && draft.duplicateOf.length > 0
        ? draft.duplicateOf
        : null,
    triageSnoozedUntil:
      typeof draft.triageSnoozedUntil === 'string' && draft.triageSnoozedUntil.length > 0
        ? draft.triageSnoozedUntil
        : null,
    branchMeta: normalizeTaskBranchMeta(draft.branchMeta),
  }
}

/** 应用局部更新，并维护 `completedAt` 与状态之间的一致性。 */
export function applyTaskPatch(task: Task, patch: TaskPatch, now: Date = new Date()): Task {
  // API / MCP 边界上可能带显式 undefined（JSON 里不存在该字段），
  // 合并前丢弃，避免把已有字段覆盖成 undefined。
  const defined = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as TaskPatch
  const { team } = defined
  const rest: Omit<TaskPatch, 'team' | 'customFields' | 'estimate'> = { ...defined }
  delete (rest as TaskPatch).team
  delete (rest as TaskPatch).customFields
  delete (rest as TaskPatch).estimate
  const next: Task = {
    ...task,
    team: task.team ?? [],
    ...rest,
    version: (task.version ?? 1) + 1,
    updatedAt: now.toISOString(),
  }
  if (team !== undefined) next.team = normalizeTeam(team)
  if (patch.proposalId !== undefined) {
    next.proposalId =
      typeof patch.proposalId === 'string' && patch.proposalId.length > 0
        ? patch.proposalId
        : null
  }
  if (patch.parentId !== undefined) {
    next.parentId =
      typeof patch.parentId === 'string' &&
      patch.parentId.length > 0 &&
      patch.parentId !== task.id
        ? patch.parentId
        : null
  }
  if (patch.milestoneId !== undefined) {
    next.milestoneId =
      typeof patch.milestoneId === 'string' && patch.milestoneId.length > 0
        ? patch.milestoneId
        : null
  }
  if (patch.cycleId !== undefined) {
    next.cycleId =
      typeof patch.cycleId === 'string' && patch.cycleId.length > 0 ? patch.cycleId : null
  }
  if (patch.moduleIds !== undefined) {
    next.moduleIds = normalizeTaskModuleIds(patch.moduleIds)
  }
  if (patch.typeId !== undefined) {
    next.typeId =
      typeof patch.typeId === 'string' && patch.typeId.length > 0 ? patch.typeId : null
  }
  if (patch.customFields !== undefined) {
    next.customFields = normalizeTaskCustomFields(patch.customFields)
  }
  if (patch.estimate !== undefined) {
    next.estimate =
      typeof patch.estimate === 'string' && patch.estimate.trim().length > 0
        ? patch.estimate.trim()
        : null
  }
  if (patch.delegate !== undefined) {
    next.delegate = normalizeTaskDelegate(patch.delegate)
  }
  if (patch.blockedBy !== undefined) {
    next.blockedBy = [...new Set(patch.blockedBy.filter((dep) => typeof dep === 'string' && dep.length > 0 && dep !== task.id))]
  }
  if (patch.visibleUserIds !== undefined) {
    next.visibleUserIds = [...new Set(patch.visibleUserIds.filter((uid) => typeof uid === 'string' && uid.length > 0))]
  }
  if (patch.visibility !== undefined) {
    next.visibility = patch.visibility === 'private' ? 'private' : 'workspace'
  }
  if (patch.origin !== undefined) next.origin = normalizeTaskOrigin(patch.origin)
  if (patch.triageState !== undefined) next.triageState = normalizeTriageState(patch.triageState)
  if (patch.triageReason !== undefined) {
    next.triageReason =
      typeof patch.triageReason === 'string' && patch.triageReason.trim().length > 0
        ? patch.triageReason.trim()
        : null
  }
  if (patch.duplicateOf !== undefined) {
    next.duplicateOf =
      typeof patch.duplicateOf === 'string' && patch.duplicateOf.length > 0
        ? patch.duplicateOf
        : null
  }
  if (patch.triageSnoozedUntil !== undefined) {
    next.triageSnoozedUntil =
      typeof patch.triageSnoozedUntil === 'string' && patch.triageSnoozedUntil.length > 0
        ? patch.triageSnoozedUntil
        : null
  }
  if (patch.branchMeta !== undefined) {
    next.branchMeta = normalizeTaskBranchMeta(patch.branchMeta)
  }
  // 移入（或更新后处于）Pending 时强制清空到期日，避免旧日期残留并在移出后复活。
  const normalized: Task = next.bucket === 'pending' ? { ...next, dueDate: null } : next
  if (!patch.status || patch.status === task.status) return normalized
  return {
    ...normalized,
    completedAt: patch.status === 'completed' ? now.toISOString() : null,
  }
}

/** 应用一次验收结论到任务：更新验收字段、递增 version 与 updatedAt（纯函数）。 */
export function applyTaskReviewResult(
  task: Task,
  input: {
    conclusion: ReviewConclusion
    reviewer: Actor
    at?: string
    commit?: string | null
  },
): Task {
  const at = input.at ?? new Date().toISOString()
  const commit = typeof input.commit === 'string' ? input.commit.trim() : ''
  return {
    ...task,
    reviewStatus: input.conclusion,
    reviewedBy: {
      kind: input.reviewer.kind,
      name: input.reviewer.name,
      modelId: input.reviewer.modelId,
    },
    reviewedAt: at,
    reviewCommit: commit.length > 0 ? commit : null,
    version: (task.version ?? 1) + 1,
    updatedAt: at,
  }
}

/** 把任意比较结果收敛为 fp-ts 的 Ordering（-1 / 0 / 1）。 */
const toOrdering = (value: number): -1 | 0 | 1 => (value < 0 ? -1 : value > 0 ? 1 : 0)

/** 任务的展示排序：未完成优先（进行中在前），同状态内置顶优先，其次按到期日升序（无日期靠后），最后按创建时间降序。 */
export const taskOrd: Ord.Ord<Task> = {
  equals: (a, b) => compareTaskOrder(a, b) === 0,
  compare: (a, b) => toOrdering(compareTaskOrder(a, b)),
}

/** 状态的排序权重：进行中 → 待评审 → 待办 → 已完成。 */
const STATUS_RANK: Record<TaskStatus, number> = {
  in_progress: 0,
  review: 1,
  open: 2,
  completed: 3,
}

/** 任务排序的核心比较函数。 */
function compareTaskOrder(a: Task, b: Task): number {
  if (a.status !== b.status) return STATUS_RANK[a.status] - STATUS_RANK[b.status]
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1

  if (a.status === 'completed') {
    return (b.completedAt ?? '').localeCompare(a.completedAt ?? '')
  }

  if (a.dueDate !== b.dueDate) {
    if (a.dueDate === null) return 1
    if (b.dueDate === null) return -1
    return compareIso(a.dueDate, b.dueDate)
  }

  return b.createdAt.localeCompare(a.createdAt)
}

/** 返回排序后的任务副本，绝不修改入参。 */
export function sortTasks(tasks: readonly Task[]): Task[] {
  return pipe([...tasks], A.sort(taskOrd))
}

/**
 * 兼容旧持久化数据：补齐 `priority` / `projectId` / `pinned` / Team 与多用户字段。
 * 非法优先级回退为 medium；缺失的版本号回退为 1。
 */
export function normalizeTask(task: Task): Task {
  const createdAt = typeof task.createdAt === 'string' ? task.createdAt : new Date(0).toISOString()
  return {
    ...task,
    priority: (TASK_PRIORITIES as readonly string[]).includes(task.priority)
      ? task.priority
      : 'medium',
    projectId: typeof task.projectId === 'string' ? task.projectId : null,
    proposalId:
      typeof task.proposalId === 'string' && task.proposalId.length > 0
        ? task.proposalId
        : null,
    parentId:
      typeof task.parentId === 'string' &&
      task.parentId.length > 0 &&
      task.parentId !== task.id
        ? task.parentId
        : null,
    milestoneId:
      typeof task.milestoneId === 'string' && task.milestoneId.length > 0
        ? task.milestoneId
        : null,
    cycleId:
      typeof task.cycleId === 'string' && task.cycleId.length > 0 ? task.cycleId : null,
    moduleIds: normalizeTaskModuleIds(task.moduleIds),
    typeId: typeof task.typeId === 'string' && task.typeId.length > 0 ? task.typeId : null,
    customFields: normalizeTaskCustomFields(task.customFields),
    estimate:
      typeof task.estimate === 'string' && task.estimate.trim().length > 0
        ? task.estimate.trim()
        : null,
    delegate: normalizeTaskDelegate(task.delegate),
    reviewStatus: isReviewStatus(task.reviewStatus) ? task.reviewStatus : 'pending',
    reviewedBy: normalizeReviewActor(task.reviewedBy),
    reviewedAt: typeof task.reviewedAt === 'string' && task.reviewedAt.length > 0 ? task.reviewedAt : null,
    reviewCommit:
      typeof task.reviewCommit === 'string' && task.reviewCommit.length > 0 ? task.reviewCommit : null,
    pinned: task.pinned === true,
    team: normalizeTeam(task.team),
    assigneeId: typeof task.assigneeId === 'string' ? task.assigneeId : null,
    reporterId: typeof task.reporterId === 'string' ? task.reporterId : null,
    version: typeof task.version === 'number' && task.version > 0 ? Math.floor(task.version) : 1,
    updatedAt: typeof task.updatedAt === 'string' ? task.updatedAt : createdAt,
    claimedBy: typeof task.claimedBy === 'string' ? task.claimedBy : null,
    claimedAt: typeof task.claimedAt === 'string' ? task.claimedAt : null,
    blockedBy: Array.isArray(task.blockedBy)
      ? task.blockedBy.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [],
    visibility: task.visibility === 'private' ? 'private' : 'workspace',
    visibleUserIds: Array.isArray(task.visibleUserIds)
      ? [...new Set(task.visibleUserIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
      : [],
    origin: normalizeTaskOrigin(task.origin),
    triageState: normalizeTriageState(task.triageState),
    triageReason:
      typeof task.triageReason === 'string' && task.triageReason.length > 0 ? task.triageReason : null,
    duplicateOf:
      typeof task.duplicateOf === 'string' && task.duplicateOf.length > 0 ? task.duplicateOf : null,
    triageSnoozedUntil:
      typeof task.triageSnoozedUntil === 'string' && task.triageSnoozedUntil.length > 0
        ? task.triageSnoozedUntil
        : null,
    branchMeta: normalizeTaskBranchMeta(task.branchMeta),
  }
}

/** 认领超时时间：默认 30 分钟未活跃后自动释放。 */
export const CLAIM_TTL_MS = 30 * 60 * 1000

/** 计算当前仍有效的认领；超过 CLAIM_TTL_MS 视为已释放。 */
export function activeClaim(
  task: Pick<Task, 'claimedBy' | 'claimedAt'>,
  now: Date = new Date(),
): { claimedBy: string; claimedAt: string } | null {
  if (task.claimedBy === null || task.claimedBy.length === 0) return null
  const claimedAt = task.claimedAt
  if (claimedAt === null) return null
  const at = Date.parse(claimedAt)
  if (Number.isNaN(at)) return null
  if (now.getTime() - at > CLAIM_TTL_MS) return null
  return { claimedBy: task.claimedBy, claimedAt }
}

/** 清理已过期的认领字段（读路径上的惰性释放，不改写持久化文件）。 */
export function clearExpiredClaim(task: Task, now: Date = new Date()): Task {
  if (task.claimedBy === null) return task
  if (activeClaim(task, now) !== null) return task
  return { ...task, claimedBy: null, claimedAt: null }
}

/** 动态计算阻塞数：`blockedBy` 中尚未完成（且仍存在）的前置任务数量。 */
export function blockerCount(task: Pick<Task, 'blockedBy'>, tasks: readonly Task[]): number {
  if (task.blockedBy.length === 0) return 0
  const byId = new Map(tasks.map((item) => [item.id, item]))
  return task.blockedBy.filter((id) => {
    const blocker = byId.get(id)
    return blocker !== undefined && blocker.status !== 'completed'
  }).length
}

/** 该任务是否已到期且尚未完成（用于“今天”视图的逾期提示）。 */
export function isOverdue(task: Task, now: Date = new Date()): boolean {
  return (
    task.status !== 'completed' &&
    task.bucket !== 'pending' &&
    task.dueDate !== null &&
    compareIso(task.dueDate, todayIso(now)) < 0
  )
}
