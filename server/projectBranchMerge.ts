/**
 * 项目分支合并与回滚服务（阶段 2：MergeRequest / MergeRecord / RollbackRecord）。
 *
 * - 三方 diff：base=分支创建快照，main=当前 main 任务，branch=当前分支任务；
 * - 字段级合并：分支变更自动应用；main 与分支同字段均改且不同则冲突，需
 *   resolution(main / branch / manual) 后才允许批准/合并；
 * - 合并：Human 审批 + 无未解决冲突 + main/branch 状态未在 MR 后变化；
 *   新增分支任务 → main 新任务（记录 mergedFrom）；派生任务字段更新；证据不覆盖；
 * - 回滚：revert_merge 撤销整次合并（删除本次合入的新增 main 任务，恢复字段合并前值）；
 *   合并后 main 再修改则产生冲突，需 force 才强制恢复。
 */
import type { Project } from '../src/domain/workspace'
import {
  applyTaskPatch,
  normalizeTask,
  normalizeTaskBranchMeta,
  type Task,
  type TaskBranchMeta,
  type TaskPatch,
} from '../src/domain/task'
import {
  normalizeTaskCustomFields,
  type CustomFieldValues,
} from '../src/domain/customField'
import {
  MERGEABLE_TASK_FIELDS,
  isMergeConflictChoice,
  normalizeMergeRequest,
  normalizeMergeSelection,
  type MergeConflict,
  type MergeConflictChoice,
  type MergeConflictResolution,
  type MergeRecord,
  type MergeRequest,
  type MergeSelection,
  type MergeTaskChange,
  type ProjectBranchConfigMapping,
  type ProjectRevision,
  type RollbackConflict,
  type RollbackRecord,
  type TaskFieldDiff,
} from '../src/domain/projectBranch'
import { enqueue, readTasks, writeTasks } from './storage'
import { readWorkspaceOrgFile, writeWorkspaceOrgFile } from './workspaceOrg'
import { projectBranchInternals, type ProjectBranchStore } from './projectBranches'

const { readStore, writeStore, stableStringify, hashSnapshot } = projectBranchInternals

type FieldValues = Record<string, unknown>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function deepEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b)
}

function emptyMapping(): ProjectBranchConfigMapping {
  return { taskTypeIds: {}, customFieldIds: {} }
}

function branchMapping(project: Project): ProjectBranchConfigMapping {
  return project.branch?.configMapping ?? emptyMapping()
}

function normalizeBranchCustomFields(
  raw: unknown,
  mapping: ProjectBranchConfigMapping,
): CustomFieldValues {
  const source = normalizeTaskCustomFields(raw)
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(source)) {
    const mainKey = mapping.customFieldIds[key]
    if (typeof mainKey === 'string' && mainKey.length > 0) out[mainKey] = value
  }
  return normalizeTaskCustomFields(out)
}

function normalizeBranchBlockedBy(
  task: Task,
  branchTaskById: Map<string, Task>,
): string[] {
  const mapped: string[] = []
  for (const id of task.blockedBy) {
    if (branchTaskById.has(id)) {
      const target = branchTaskById.get(id) as Task
      mapped.push(target.branchMeta?.originTaskId ?? `branch:${id}`)
    } else {
      mapped.push(id)
    }
  }
  return [...new Set(mapped)].sort()
}

/** 把任务字段投影到 main 归一化空间（用于 diff / 合并 / 回滚比较）。 */
function extractFields(
  task: Task,
  side: 'main' | 'branch',
  mapping: ProjectBranchConfigMapping,
  branchTaskById: Map<string, Task>,
): FieldValues {
  const base: FieldValues = {
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    bucket: task.bucket,
    status: task.status,
    dueDate: task.dueDate,
    tags: [...task.tags].sort(),
    assigneeId: task.assigneeId,
    estimate: task.estimate,
    delegate: task.delegate === null ? null : { ...task.delegate },
  }
  if (side === 'main') {
    return {
      ...base,
      typeId: task.typeId,
      customFields: normalizeTaskCustomFields(task.customFields ?? {}),
      blockedBy: [...new Set(task.blockedBy)].sort(),
    }
  }
  return {
    ...base,
    typeId:
      task.typeId !== null && mapping.taskTypeIds[task.typeId] !== undefined
        ? mapping.taskTypeIds[task.typeId]
        : null,
    customFields: normalizeBranchCustomFields(task.customFields, mapping),
    blockedBy: normalizeBranchBlockedBy(task, branchTaskById),
  }
}

function convertValueForMain(
  field: string,
  value: unknown,
  createdIdByBranchId: Map<string, string>,
): unknown {
  if (field !== 'blockedBy' || !Array.isArray(value)) return value
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    if (item.startsWith('branch:')) {
      const mapped = createdIdByBranchId.get(item.slice('branch:'.length))
      if (mapped !== undefined) out.push(mapped)
    } else if (item.length > 0) {
      out.push(item)
    }
  }
  return [...new Set(out)].sort()
}

function taskStateHash(
  tasks: readonly Task[],
  projectId: string,
  side: 'main' | 'branch',
  mapping: ProjectBranchConfigMapping,
  branchTaskById: Map<string, Task>,
): string {
  const entries = tasks
    .filter((task) => task.projectId === projectId)
    .map((task) => ({
      id: task.id,
      fields: extractFields(task, side, mapping, branchTaskById),
    }))
    .sort((a, b) => a.id.localeCompare(b.id))
  return hashSnapshot(entries)
}

function baseTasksOfRevision(
  store: ProjectBranchStore,
  revisionId: string | undefined,
): Map<string, Task> {
  const revision = store.revisions.find((item) => item.id === revisionId)
  const map = new Map<string, Task>()
  if (revision === undefined) return map
  for (const raw of revision.snapshot.tasks) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string') continue
    const task = normalizeTask(raw as unknown as Task)
    map.set(task.id, task)
  }
  return map
}

function computeMergeDiff(params: {
  branchProject: Project
  mainProjectId: string
  tasks: readonly Task[]
  store: ProjectBranchStore
}): {
  diff: MergeRequest['diff']
  branchTaskById: Map<string, Task>
  mapping: ProjectBranchConfigMapping
} {
  const { branchProject, mainProjectId, tasks, store } = params
  const branchId = branchProject.id
  const mapping = branchMapping(branchProject)
  const branchTasks = tasks.filter((task) => task.projectId === branchId)
  const mainTasks = tasks.filter((task) => task.projectId === mainProjectId)
  const branchTaskById = new Map(branchTasks.map((task) => [task.id, task]))
  const mainById = new Map(mainTasks.map((task) => [task.id, task]))
  const baseById = baseTasksOfRevision(
    store,
    branchProject.branch?.baseRevisionId,
  )
  const addedTasks: MergeTaskChange[] = []
  const modifiedTasks: MergeTaskChange[] = []
  const conflicts: MergeConflict[] = []

  for (const branchTask of branchTasks) {
    const meta = branchTask.branchMeta
    // 已合并且未被回滚的分支新增任务：跳过，避免 reopen 后重复合并。
    if (
      meta !== null &&
      meta.originTaskId === null &&
      meta.mergedIntoTaskId !== null &&
      meta.rolledBackBy === null &&
      mainById.has(meta.mergedIntoTaskId)
    ) {
      continue
    }
    const originId = meta?.originTaskId ?? null
    if (originId === null) {
      addedTasks.push({
        taskId: branchTask.id,
        originTaskId: null,
        title: branchTask.title,
        fields: [],
      })
      continue
    }
    const baseTask = baseById.get(originId)
    const mainTask = mainById.get(originId)
    if (baseTask === undefined) continue
    if (mainTask === undefined) {
      conflicts.push({
        taskId: branchTask.id,
        originTaskId: originId,
        title: branchTask.title,
        field: '__missingInMain',
        baseValue: true,
        mainValue: false,
        branchValue: true,
      })
      modifiedTasks.push({
        taskId: branchTask.id,
        originTaskId: originId,
        title: branchTask.title,
        fields: [],
      })
      continue
    }
    const baseFields = extractFields(baseTask, 'branch', mapping, branchTaskById)
    const mainFields = extractFields(mainTask, 'main', mapping, branchTaskById)
    const branchFields = extractFields(branchTask, 'branch', mapping, branchTaskById)
    const changedFields: TaskFieldDiff[] = []
    for (const field of MERGEABLE_TASK_FIELDS) {
      const baseValue = baseFields[field]
      const mainValue = mainFields[field]
      const branchValue = branchFields[field]
      if (deepEqual(branchValue, baseValue)) continue
      if (deepEqual(mainValue, branchValue)) continue
      changedFields.push({ field, baseValue, mainValue, branchValue })
      if (!deepEqual(mainValue, baseValue)) {
        conflicts.push({
          taskId: branchTask.id,
          originTaskId: originId,
          title: branchTask.title,
          field,
          baseValue,
          mainValue,
          branchValue,
        })
      }
    }
    if (changedFields.length > 0) {
      modifiedTasks.push({
        taskId: branchTask.id,
        originTaskId: originId,
        title: branchTask.title,
        fields: changedFields,
      })
    }
  }
  addedTasks.sort((a, b) => a.title.localeCompare(b.title) || a.taskId.localeCompare(b.taskId))
  modifiedTasks.sort((a, b) => a.title.localeCompare(b.title) || a.taskId.localeCompare(b.taskId))
  conflicts.sort(
    (a, b) =>
      a.title.localeCompare(b.title) ||
      a.field.localeCompare(b.field) ||
      a.taskId.localeCompare(b.taskId),
  )
  return {
    diff: { addedTasks, modifiedTasks, removedTasks: [], conflicts },
    branchTaskById,
    mapping,
  }
}

/** 将 resolution 视图附到 MergeRequest 的 conflicts 上（只读派生）。 */
export function enrichMergeRequest(mr: MergeRequest): MergeRequest {
  const resolutionMap = new Map(
    mr.resolutions.map((item) => [`${item.taskId}:${item.field}`, item]),
  )
  return {
    ...mr,
    diff: {
      ...mr.diff,
      conflicts: mr.diff.conflicts.map((conflict) => {
        const resolution = resolutionMap.get(`${conflict.taskId}:${conflict.field}`)
        return {
          ...conflict,
          resolved: resolution !== undefined,
          resolution: resolution?.choice ?? null,
          resolutionValue: resolution?.value,
        }
      }),
    },
  }
}

function unresolvedConflicts(mr: MergeRequest): MergeConflict[] {
  const resolutionMap = new Map(
    mr.resolutions.map((item) => [`${item.taskId}:${item.field}`, item]),
  )
  return mr.diff.conflicts.filter(
    (conflict) => !resolutionMap.has(`${conflict.taskId}:${conflict.field}`),
  )
}

/** 应用 cherry-pick 选择范围到完整 diff（null 不限制）。 */
function filterDiffBySelection(
  diff: MergeRequest['diff'],
  selection: MergeSelection,
): MergeRequest['diff'] {
  const addedAllowed =
    selection.addedTaskIds === null ? null : new Set(selection.addedTaskIds)
  const addedTasks =
    addedAllowed === null
      ? diff.addedTasks
      : diff.addedTasks.filter((task) => addedAllowed.has(task.taskId))
  let modifiedTasks = diff.modifiedTasks
  const allowedFieldByTask = new Map<string, Set<string> | null>()
  if (selection.modified !== null) {
    modifiedTasks = []
    for (const change of diff.modifiedTasks) {
      if (!(change.taskId in selection.modified)) continue
      const fields = selection.modified[change.taskId]
      if (fields.length === 0) continue
      const fieldSet = new Set(fields)
      allowedFieldByTask.set(change.taskId, fieldSet)
      const filteredFields = change.fields.filter((field) => fieldSet.has(field.field))
      modifiedTasks.push({ ...change, fields: filteredFields })
    }
  }
  const conflicts = diff.conflicts.filter((conflict) => {
    // 新增任务不产生冲突；冲突只看对应修改任务是否被选中。
    if (selection.modified === null) return true
    if (!(conflict.taskId in selection.modified)) return false
    const fieldSet = allowedFieldByTask.get(conflict.taskId)
    if (fieldSet === null || fieldSet === undefined) return true
    return conflict.field === '__missingInMain' || fieldSet.has(conflict.field)
  })
  return { addedTasks, modifiedTasks, removedTasks: diff.removedTasks, conflicts }
}

function latestRevisionFor(store: ProjectBranchStore, projectId: string): ProjectRevision | null {
  const list = store.revisions.filter((revision) => revision.projectId === projectId)
  if (list.length === 0) return null
  return [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[list.length - 1] ?? null
}

function latestRevisionIdFor(store: ProjectBranchStore, projectId: string): string | null {
  return latestRevisionFor(store, projectId)?.id ?? null
}

/** 列表：MergeRequest（target 或 source 为指定项目），按更新时间倒序。 */
export async function listMergeRequests(projectId: string): Promise<MergeRequest[]> {
  const store = await readStore()
  return store.mergeRequests
    .filter((mr) => mr.targetProjectId === projectId || mr.sourceBranchId === projectId)
    .map(enrichMergeRequest)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** 按 id 读取 MergeRequest。 */
export async function getMergeRequest(id: string): Promise<MergeRequest | null> {
  const store = await readStore()
  const mr = store.mergeRequests.find((item) => item.id === id)
  return mr === undefined ? null : enrichMergeRequest(mr)
}

/** 列表：MergeRecord（target 项目），按合并时间倒序。 */
export async function listMergeRecords(projectId: string): Promise<MergeRecord[]> {
  const store = await readStore()
  return store.mergeRecords
    .filter((record) => record.targetProjectId === projectId)
    .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))
}

/** 按 id 读取 MergeRecord。 */
export async function getMergeRecord(id: string): Promise<MergeRecord | null> {
  const store = await readStore()
  return store.mergeRecords.find((record) => record.id === id) ?? null
}

/** 列表：RollbackRecord（target 项目），按应用时间倒序。 */
export async function listRollbackRecords(projectId: string): Promise<RollbackRecord[]> {
  const store = await readStore()
  return store.rollbackRecords
    .filter((record) => record.targetProjectId === projectId)
    .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
}

export interface CreateMergeRequestInput {
  sourceBranchId: string
  title?: string | null
  description?: string | null
  /** Cherry-pick 选择范围（可选；默认全部变更）。 */
  selection?: MergeSelection | null
}

/** 创建 MergeRequest（打开 CR）：计算三方 diff 与冲突，分支状态置 merge_requested。 */
export async function createMergeRequest(
  input: CreateMergeRequestInput,
  actorId: string,
): Promise<MergeRequest> {
  const branchId = input.sourceBranchId.trim()
  if (branchId.length === 0) throw new Error('分支不存在或无权访问')
  return enqueue(async () => {
    const [org, tasks, store] = await Promise.all([
      readWorkspaceOrgFile(),
      readTasks(),
      readStore(),
    ])
    const branchProject = org.projects.find((project) => project.id === branchId)
    if (branchProject === undefined || branchProject.kind !== 'branch' || branchProject.branch === null) {
      throw new Error('分支不存在或无权访问')
    }
    const mainProjectId = branchProject.parentProjectId
    if (mainProjectId === null) throw new Error('分支缺少所属主项目')
    const mainProject = org.projects.find((project) => project.id === mainProjectId)
    if (mainProject === undefined) throw new Error('主项目不存在或无权访问')
    const status = branchProject.branch.status
    if (status !== 'active' && status !== 'merge_requested') {
      throw new Error('当前分支状态不能创建合并请求（仅 active / merge_requested）')
    }
    const existing = store.mergeRequests.find(
      (mr) =>
        mr.sourceBranchId === branchId &&
        (mr.status === 'open' || mr.status === 'approved' || mr.status === 'draft'),
    )
    if (existing !== undefined) {
      throw new Error('该分支已存在进行中的合并请求，请先处理或刷新')
    }
    const { diff: fullDiff, branchTaskById, mapping } = computeMergeDiff({
      branchProject,
      mainProjectId,
      tasks,
      store,
    })
    const selection = normalizeMergeSelection(input.selection ?? null)
    const diff = filterDiffBySelection(fullDiff, selection)
    const now = new Date().toISOString()
    const targetStateHash = taskStateHash(tasks, mainProjectId, 'main', mapping, branchTaskById)
    const sourceStateHash = taskStateHash(tasks, branchId, 'branch', mapping, branchTaskById)
    const title =
      typeof input.title === 'string' && input.title.trim().length > 0
        ? input.title.trim()
        : `Merge ${branchProject.branch.name} into ${mainProject.name}`
    const description =
      typeof input.description === 'string' ? input.description.trim() : ''
    const mr: MergeRequest = {
      id: crypto.randomUUID(),
      sourceBranchId: branchId,
      targetProjectId: mainProjectId,
      title,
      description,
      baseRevisionId: branchProject.branch.baseRevisionId,
      targetRevisionId: latestRevisionIdFor(store, mainProjectId),
      targetStateHash,
      sourceStateHash,
      status: 'open',
      createdBy: actorId,
      reviewers: [],
      approvals: [],
      diff,
      selection,
      resolutions: [],
      mergedBy: null,
      mergedAt: null,
      rejectedBy: null,
      rejectedAt: null,
      rejectReason: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    }
    store.mergeRequests.push(mr)
    const updatedBranch: Project = {
      ...branchProject,
      branch: {
        ...branchProject.branch,
        status: 'merge_requested',
        updatedAt: now,
      },
    }
    org.projects = org.projects.map((project) =>
      project.id === branchId ? updatedBranch : project,
    )
    await writeStore(store)
    await writeWorkspaceOrgFile(org)
    return enrichMergeRequest(mr)
  })
}

/** 重新计算 MergeRequest diff（main 前进后刷新；清空已解决的冲突与审批，回到 open）。 */
export async function refreshMergeRequest(
  id: string,
  options: { expectedVersion?: number | null } = {},
): Promise<MergeRequest> {
  return enqueue(async () => {
    const [org, tasks, store] = await Promise.all([
      readWorkspaceOrgFile(),
      readTasks(),
      readStore(),
    ])
    const index = store.mergeRequests.findIndex((mr) => mr.id === id)
    if (index < 0) throw new Error('合并请求不存在')
    const mr = store.mergeRequests[index]
    if (mr.status !== 'open' && mr.status !== 'approved') {
      throw new Error('当前合并请求状态不能刷新')
    }
    if (options.expectedVersion !== undefined && options.expectedVersion !== mr.version) {
      throw new Error(`合并请求版本冲突：当前版本为 ${mr.version}，请刷新后重试`)
    }
    const branchProject = org.projects.find((project) => project.id === mr.sourceBranchId)
    if (branchProject === undefined || branchProject.branch === null) {
      throw new Error('分支不存在或无权访问')
    }
    const { diff: fullDiff, branchTaskById, mapping } = computeMergeDiff({
      branchProject,
      mainProjectId: mr.targetProjectId,
      tasks,
      store,
    })
    const diff = filterDiffBySelection(fullDiff, mr.selection)
    const now = new Date().toISOString()
    const updated: MergeRequest = {
      ...mr,
      targetRevisionId: latestRevisionIdFor(store, mr.targetProjectId),
      targetStateHash: taskStateHash(
        tasks,
        mr.targetProjectId,
        'main',
        mapping,
        branchTaskById,
      ),
      sourceStateHash: taskStateHash(
        tasks,
        mr.sourceBranchId,
        'branch',
        mapping,
        branchTaskById,
      ),
      diff,
      resolutions: [],
      approvals: [],
      status: 'open',
      version: mr.version + 1,
      updatedAt: now,
    }
    store.mergeRequests[index] = updated
    await writeStore(store)
    return enrichMergeRequest(updated)
  })
}

/** 更新 cherry-pick 选择范围并重算 diff（清空冲突解决与审批，回到 open）。 */
export async function updateMergeSelection(
  id: string,
  selectionInput: unknown,
  options: { expectedVersion?: number | null } = {},
): Promise<MergeRequest> {
  return enqueue(async () => {
    const [org, tasks, store] = await Promise.all([
      readWorkspaceOrgFile(),
      readTasks(),
      readStore(),
    ])
    const index = store.mergeRequests.findIndex((mr) => mr.id === id)
    if (index < 0) throw new Error('合并请求不存在')
    const mr = store.mergeRequests[index]
    if (mr.status !== 'open' && mr.status !== 'approved') {
      throw new Error('当前合并请求状态不能修改选择范围')
    }
    if (options.expectedVersion !== undefined && options.expectedVersion !== null && options.expectedVersion !== mr.version) {
      throw new Error(`合并请求版本冲突：当前版本为 ${mr.version}，请刷新后重试`)
    }
    const branchProject = org.projects.find((project) => project.id === mr.sourceBranchId)
    if (branchProject === undefined || branchProject.branch === null) {
      throw new Error('分支不存在或无权访问')
    }
    const { diff: fullDiff, branchTaskById, mapping } = computeMergeDiff({
      branchProject,
      mainProjectId: mr.targetProjectId,
      tasks,
      store,
    })
    const selection = normalizeMergeSelection(selectionInput)
    const now = new Date().toISOString()
    const updated: MergeRequest = {
      ...mr,
      selection,
      diff: filterDiffBySelection(fullDiff, selection),
      targetRevisionId: latestRevisionIdFor(store, mr.targetProjectId),
      targetStateHash: taskStateHash(tasks, mr.targetProjectId, 'main', mapping, branchTaskById),
      sourceStateHash: taskStateHash(tasks, mr.sourceBranchId, 'branch', mapping, branchTaskById),
      resolutions: [],
      approvals: [],
      status: 'open',
      version: mr.version + 1,
      updatedAt: now,
    }
    store.mergeRequests[index] = updated
    await writeStore(store)
    return enrichMergeRequest(updated)
  })
}

/** 预览分支相对 main 的完整 diff（创建 MR 前对比视图用）。 */
export async function getBranchDiffPreview(
  branchId: string,
): Promise<MergeRequest['diff']> {
  const [org, tasks, store] = await Promise.all([
    readWorkspaceOrgFile(),
    readTasks(),
    readStore(),
  ])
  const branchProject = org.projects.find((project) => project.id === branchId)
  if (branchProject === undefined || branchProject.kind !== 'branch' || branchProject.parentProjectId === null) {
    throw new Error('分支不存在或无权访问')
  }
  const { diff } = computeMergeDiff({
    branchProject,
    mainProjectId: branchProject.parentProjectId,
    tasks,
    store,
  })
  return {
    ...diff,
    conflicts: diff.conflicts.map((conflict) => ({
      ...conflict,
      resolved: false,
      resolution: null,
    })),
  }
}

export interface ResolveMergeConflictInput {
  mergeRequestId: string
  taskId: string
  field: string
  choice: string
  value?: unknown
}

/** 解决一个冲突（main / branch / manual）；已批准的 MR 回到 open 并清空审批。 */
export async function resolveMergeConflict(
  input: ResolveMergeConflictInput,
  actorId: string,
): Promise<MergeRequest> {
  if (!isMergeConflictChoice(input.choice)) {
    throw new Error('冲突解决方式不合法（可用：main / branch / manual）')
  }
  return enqueue(async () => {
    const store = await readStore()
    const index = store.mergeRequests.findIndex((mr) => mr.id === input.mergeRequestId)
    if (index < 0) throw new Error('合并请求不存在')
    const mr = store.mergeRequests[index]
    if (mr.status !== 'open' && mr.status !== 'approved') {
      throw new Error('当前合并请求状态不能解决冲突')
    }
    const conflict = mr.diff.conflicts.find(
      (item) => item.taskId === input.taskId && item.field === input.field,
    )
    if (conflict === undefined) throw new Error('冲突不存在或已变化，请刷新合并请求')
    const choice = input.choice as MergeConflictChoice
    if (choice === 'manual' && input.value === undefined) {
      throw new Error('手动解决冲突需要提供 value')
    }
    const now = new Date().toISOString()
    const resolutions = mr.resolutions.filter(
      (item) => !(item.taskId === input.taskId && item.field === input.field),
    )
    const resolution: MergeConflictResolution = {
      taskId: input.taskId,
      field: input.field,
      choice,
      ...(choice === 'manual' ? { value: input.value } : {}),
      resolvedBy: actorId,
      resolvedAt: now,
    }
    resolutions.push(resolution)
    const updated: MergeRequest = {
      ...mr,
      resolutions,
      status: 'open',
      approvals: [],
      version: mr.version + 1,
      updatedAt: now,
    }
    store.mergeRequests[index] = updated
    await writeStore(store)
    return enrichMergeRequest(updated)
  })
}

/** 批准合并请求（Human 审批门禁由 resolver 负责；要求无未解决冲突且 main/branch 未变化）。 */
export async function approveMergeRequest(
  id: string,
  actorId: string,
  comment: string | null | undefined,
): Promise<MergeRequest> {
  return enqueue(async () => {
    const [org, tasks, store] = await Promise.all([
      readWorkspaceOrgFile(),
      readTasks(),
      readStore(),
    ])
    const index = store.mergeRequests.findIndex((mr) => mr.id === id)
    if (index < 0) throw new Error('合并请求不存在')
    const mr = store.mergeRequests[index]
    if (mr.status !== 'open' && mr.status !== 'approved') {
      throw new Error('当前合并请求状态不能批准')
    }
    const unresolved = unresolvedConflicts(mr)
    if (unresolved.length > 0) {
      throw new Error(`存在 ${unresolved.length} 个未解决冲突，不能批准`)
    }
    const branchProject = org.projects.find((project) => project.id === mr.sourceBranchId)
    if (branchProject === undefined || branchProject.branch === null) {
      throw new Error('分支不存在或无权访问')
    }
    const { branchTaskById, mapping } = computeMergeDiff({
      branchProject,
      mainProjectId: mr.targetProjectId,
      tasks,
      store,
    })
    if (
      taskStateHash(tasks, mr.targetProjectId, 'main', mapping, branchTaskById) !==
      mr.targetStateHash
    ) {
      throw new Error('main 已更新，请先刷新合并请求')
    }
    if (
      taskStateHash(tasks, mr.sourceBranchId, 'branch', mapping, branchTaskById) !==
      mr.sourceStateHash
    ) {
      throw new Error('分支已更新，请先刷新合并请求')
    }
    const now = new Date().toISOString()
    const updated: MergeRequest = {
      ...mr,
      status: 'approved',
      approvals: [
        ...mr.approvals,
        { actorId, at: now, comment: typeof comment === 'string' ? comment.trim() : '' },
      ],
      version: mr.version + 1,
      updatedAt: now,
    }
    store.mergeRequests[index] = updated
    await writeStore(store)
    return enrichMergeRequest(updated)
  })
}

/** 拒绝合并请求：状态置 rejected，分支回到 active。 */
export async function rejectMergeRequest(
  id: string,
  actorId: string,
  reason: string | null | undefined,
): Promise<MergeRequest> {
  return enqueue(async () => {
    const [org, store] = await Promise.all([readWorkspaceOrgFile(), readStore()])
    const index = store.mergeRequests.findIndex((mr) => mr.id === id)
    if (index < 0) throw new Error('合并请求不存在')
    const mr = store.mergeRequests[index]
    if (mr.status !== 'open' && mr.status !== 'approved') {
      throw new Error('当前合并请求状态不能拒绝')
    }
    const now = new Date().toISOString()
    const updated: MergeRequest = {
      ...mr,
      status: 'rejected',
      rejectedBy: actorId,
      rejectedAt: now,
      rejectReason: typeof reason === 'string' && reason.trim().length > 0 ? reason.trim() : null,
      version: mr.version + 1,
      updatedAt: now,
    }
    store.mergeRequests[index] = updated
    const branchProject = org.projects.find((project) => project.id === mr.sourceBranchId)
    if (branchProject !== undefined && branchProject.branch !== null && branchProject.branch.status === 'merge_requested') {
      org.projects = org.projects.map((project) =>
        project.id === branchProject.id
          ? {
              ...branchProject,
              branch: { ...branchProject.branch!, status: 'active', updatedAt: now },
            }
          : project,
      )
      await writeWorkspaceOrgFile(org)
    }
    await writeStore(store)
    return enrichMergeRequest(updated)
  })
}

function branchRefToMainId(
  branchTaskId: string,
  branchTaskById: Map<string, Task>,
  createdIdByBranchId: Map<string, string>,
): string | null {
  const task = branchTaskById.get(branchTaskId)
  if (task === undefined) return null
  return (
    task.branchMeta?.originTaskId ??
    createdIdByBranchId.get(branchTaskId) ??
    task.branchMeta?.mergedIntoTaskId ??
    null
  )
}

export interface MergeProjectBranchResult {
  mergeRequest: MergeRequest
  mergeRecord: MergeRecord
  revision: ProjectRevision
}

/** 执行合并（要求已批准、无未解决冲突、main/branch 未在 MR 后变化）。 */
export async function mergeProjectBranch(
  id: string,
  actorId: string,
  options: { expectedVersion?: number | null } = {},
): Promise<MergeProjectBranchResult> {
  return enqueue(async () => {
    const [org, tasks, store] = await Promise.all([
      readWorkspaceOrgFile(),
      readTasks(),
      readStore(),
    ])
    const index = store.mergeRequests.findIndex((mr) => mr.id === id)
    if (index < 0) throw new Error('合并请求不存在')
    const mr = store.mergeRequests[index]
    if (mr.status !== 'approved') {
      throw new Error('合并请求尚未批准或状态不可合并（需要 approved）')
    }
    if (options.expectedVersion !== undefined && options.expectedVersion !== mr.version) {
      throw new Error(`合并请求版本冲突：当前版本为 ${mr.version}，请刷新后重试`)
    }
    const branchProject = org.projects.find((project) => project.id === mr.sourceBranchId)
    if (branchProject === undefined || branchProject.branch === null) {
      throw new Error('分支不存在或无权访问')
    }
    const branchId = branchProject.id
    const mainProjectId = mr.targetProjectId
    const linkedProposalId = branchProject.branch.proposalId ?? null
    const { diff: fullDiff, branchTaskById, mapping } = computeMergeDiff({
      branchProject,
      mainProjectId,
      tasks,
      store,
    })
    const diff = filterDiffBySelection(fullDiff, mr.selection)
    if (
      taskStateHash(tasks, mainProjectId, 'main', mapping, branchTaskById) !==
      mr.targetStateHash
    ) {
      throw new Error('main 已更新，请先刷新合并请求')
    }
    if (
      taskStateHash(tasks, branchId, 'branch', mapping, branchTaskById) !== mr.sourceStateHash
    ) {
      throw new Error('分支已更新，请先刷新合并请求')
    }
    const resolutionMap = new Map(
      mr.resolutions.map((item) => [`${item.taskId}:${item.field}`, item]),
    )
    const unresolved = diff.conflicts.filter(
      (conflict) => !resolutionMap.has(`${conflict.taskId}:${conflict.field}`),
    )
    if (unresolved.length > 0) {
      throw new Error(`存在 ${unresolved.length} 个未解决冲突，不能合并`)
    }
    const now = new Date().toISOString()
    const newRevId = crypto.randomUUID()
    const updatedTaskById = new Map<string, Task>()
    const newMainTasks: Task[] = []
    const createdIdByBranchId = new Map<string, string>()
    const createdChanges: MergeRecord['appliedChanges']['tasksCreated'] = []
    const updatedChanges: MergeRecord['appliedChanges']['tasksUpdated'] = []

    // 预分配新增任务（含 main 缺失但选择 branch 重建的任务）的 main 任务 id。
    for (const change of diff.addedTasks) {
      createdIdByBranchId.set(change.taskId, crypto.randomUUID())
    }
    for (const change of diff.modifiedTasks) {
      if (change.originTaskId === null) continue
      const mainExists = tasks.some(
        (task) => task.projectId === mainProjectId && task.id === change.originTaskId,
      )
      if (mainExists) continue
      const conflict = diff.conflicts.find(
        (item) => item.taskId === change.taskId && item.field === '__missingInMain',
      )
      if (conflict === undefined) continue
      const resolution = resolutionMap.get(`${change.taskId}:__missingInMain`)
      if (resolution?.choice === 'branch') {
        createdIdByBranchId.set(change.taskId, crypto.randomUUID())
      }
    }

    const createMainTaskFromBranch = (
      branchTask: Task,
      originTaskId: string | null,
    ): Task => {
      const mappingUsed = mapping
      const fields = extractFields(branchTask, 'branch', mappingUsed, branchTaskById)
      const newId = createdIdByBranchId.get(branchTask.id) as string
      const blockedBy = convertValueForMain('blockedBy', fields.blockedBy, createdIdByBranchId) as string[]
      const parentId =
        branchTask.parentId !== null
          ? branchRefToMainId(branchTask.parentId, branchTaskById, createdIdByBranchId)
          : null
      const meta: TaskBranchMeta = {
        originTaskId,
        baseVersion: null,
        mergedFromBranchId: branchId,
        mergedFromTaskId: branchTask.id,
        mergedIntoTaskId: null,
        mergedRevisionId: newRevId,
        rolledBackBy: null,
      }
      const status = fields.status as Task['status']
      const created = normalizeTask({
        ...branchTask,
        id: newId,
        projectId: mainProjectId,
        title: fields.title as string,
        notes: fields.notes as string,
        priority: fields.priority as Task['priority'],
        bucket: fields.bucket as Task['bucket'],
        status,
        dueDate: fields.dueDate as string | null,
        tags: fields.tags as string[],
        assigneeId: fields.assigneeId as string | null,
        estimate: fields.estimate as string | null,
        delegate: fields.delegate as Task['delegate'],
        typeId: fields.typeId as string | null,
        customFields: fields.customFields as CustomFieldValues,
        blockedBy,
        proposalId: linkedProposalId,
        parentId,
        milestoneId: null,
        cycleId: null,
        moduleIds: [],
        duplicateOf: null,
        branchMeta: meta,
        createdAt: now,
        updatedAt: now,
        completedAt: status === 'completed' ? (branchTask.completedAt ?? now) : null,
        version: 1,
        claimedBy: null,
        claimedAt: null,
      })
      newMainTasks.push(created)
      createdChanges.push({
        mainTaskId: newId,
        branchTaskId: branchTask.id,
        title: created.title,
        after: extractFields(created, 'main', mappingUsed, branchTaskById),
      })
      const branchMeta = normalizeTaskBranchMeta({
        ...(branchTask.branchMeta ?? {
          originTaskId: null,
          baseVersion: null,
          mergedFromBranchId: null,
          mergedFromTaskId: null,
          mergedIntoTaskId: null,
          mergedRevisionId: null,
          rolledBackBy: null,
        }),
        mergedIntoTaskId: newId,
        mergedRevisionId: newRevId,
        rolledBackBy: null,
      })
      updatedTaskById.set(branchTask.id, {
        ...branchTask,
        branchMeta,
        version: branchTask.version + 1,
        updatedAt: now,
      })
      return created
    }

    // 1) 新增任务
    for (const change of diff.addedTasks) {
      const branchTask = branchTaskById.get(change.taskId)
      if (branchTask === undefined) continue
      createMainTaskFromBranch(branchTask, null)
    }

    // 2) 派生任务字段合并
    const mainTasks = tasks.filter((task) => task.projectId === mainProjectId)
    const mainById = new Map(mainTasks.map((task) => [task.id, task]))
    for (const change of diff.modifiedTasks) {
      const branchTask = branchTaskById.get(change.taskId)
      if (branchTask === undefined || change.originTaskId === null) continue
      const mainTask = mainById.get(change.originTaskId)
      if (mainTask === undefined) {
        const resolution = resolutionMap.get(`${change.taskId}:__missingInMain`)
        if (resolution?.choice === 'branch') {
          const recreated = createMainTaskFromBranch(branchTask, change.originTaskId)
          mainById.set(recreated.id, recreated)
        }
        continue
      }
      const baseTask = baseTasksOfRevision(store, branchProject.branch.baseRevisionId).get(
        change.originTaskId,
      )
      if (baseTask === undefined) continue
      const baseFields = extractFields(baseTask, 'branch', mapping, branchTaskById)
      const mainFields = extractFields(mainTask, 'main', mapping, branchTaskById)
      const branchFields = extractFields(branchTask, 'branch', mapping, branchTaskById)
      const patch: TaskPatch = {}
      const before: Record<string, unknown> = {}
      const after: Record<string, unknown> = {}
      const changedFields: string[] = []
      for (const fieldDiff of change.fields) {
        const field = fieldDiff.field
        const baseValue = baseFields[field]
        const mainValue = mainFields[field]
        const branchValue = branchFields[field]
        let finalValue: unknown
        if (deepEqual(mainValue, branchValue)) {
          finalValue = branchValue
        } else if (deepEqual(mainValue, baseValue)) {
          finalValue = branchValue
        } else {
          const resolution = resolutionMap.get(`${change.taskId}:${field}`)
          if (resolution === undefined) {
            throw new Error(`存在未解决冲突（${change.title} · ${field}），不能合并`)
          }
          if (resolution.choice === 'main') finalValue = mainValue
          else if (resolution.choice === 'branch') finalValue = branchValue
          else finalValue = resolution.value
        }
        const converted = convertValueForMain(field, finalValue, createdIdByBranchId)
        if (deepEqual(converted, mainValue)) continue
        patch[field as keyof TaskPatch] = converted as never
        before[field] = mainValue
        after[field] = converted
        changedFields.push(field)
      }
      if (changedFields.length === 0) continue
      const existingMeta = mainTask.branchMeta ?? {
        originTaskId: null,
        baseVersion: null,
        mergedFromBranchId: null,
        mergedFromTaskId: null,
        mergedIntoTaskId: null,
        mergedRevisionId: null,
        rolledBackBy: null,
      }
      patch.branchMeta = normalizeTaskBranchMeta({
        ...existingMeta,
        mergedFromBranchId: branchId,
        mergedFromTaskId: branchTask.id,
        mergedRevisionId: newRevId,
        rolledBackBy: null,
      })
      const patched = applyTaskPatch(mainTask, patch, new Date(now))
      updatedTaskById.set(mainTask.id, patched)
      mainById.set(mainTask.id, patched)
      updatedChanges.push({
        taskId: mainTask.id,
        branchTaskId: branchTask.id,
        fields: changedFields,
        before,
        after,
      })
      const branchMeta = normalizeTaskBranchMeta({
        ...(branchTask.branchMeta ?? {
          originTaskId: null,
          baseVersion: null,
          mergedFromBranchId: null,
          mergedFromTaskId: null,
          mergedIntoTaskId: null,
          mergedRevisionId: null,
          rolledBackBy: null,
        }),
        mergedIntoTaskId: mainTask.id,
        mergedRevisionId: newRevId,
        rolledBackBy: null,
      })
      updatedTaskById.set(branchTask.id, {
        ...branchTask,
        branchMeta,
        version: branchTask.version + 1,
        updatedAt: now,
      })
    }

    const nextTasks: Task[] = tasks
      .map((task) => updatedTaskById.get(task.id) ?? task)
      .concat(newMainTasks)
    const mainTasksAfter = nextTasks.filter((task) => task.projectId === mainProjectId)
    const nextStore: ProjectBranchStore = {
      ...store,
      revisions: store.revisions.filter((revision) => revision.id !== newRevId),
    }
    const revision: ProjectRevision = {
      id: newRevId,
      projectId: mainProjectId,
      parentRevisionId: latestRevisionIdFor(store, mainProjectId),
      source: 'merge',
      summary: `Merge ${branchProject.branch.name}: ${mr.title}`,
      hash: hashSnapshot({ tasks: mainTasksAfter }),
      createdBy: actorId,
      createdAt: now,
      snapshot: { tasks: mainTasksAfter },
    }
    nextStore.revisions.push(revision)
    const mergeRecord: MergeRecord = {
      id: mr.id,
      sourceBranchId: branchId,
      targetProjectId: mainProjectId,
      baseRevisionId: mr.baseRevisionId,
      targetRevisionId: mr.targetRevisionId,
      mergedRevisionId: newRevId,
      proposalId: linkedProposalId,
      appliedChanges: {
        tasksCreated: createdChanges,
        tasksUpdated: updatedChanges,
        tasksRemoved: [],
        evidenceLinked: [],
      },
      approvedBy: mr.approvals[mr.approvals.length - 1]?.actorId ?? actorId,
      mergedBy: actorId,
      mergedAt: now,
      previousMergeId: branchProject.branch.lastMergeId,
    }
    nextStore.mergeRecords = [
      ...nextStore.mergeRecords.filter((record) => record.id !== mergeRecord.id),
      mergeRecord,
    ]
    const updatedMr: MergeRequest = {
      ...mr,
      status: 'merged',
      mergedBy: actorId,
      mergedAt: now,
      version: mr.version + 1,
      updatedAt: now,
    }
    nextStore.mergeRequests = nextStore.mergeRequests.map((item) =>
      item.id === mr.id ? updatedMr : item,
    )
    const updatedBranch: Project = {
      ...branchProject,
      branch: {
        ...branchProject.branch,
        status: 'merged',
        mergedRevisionId: newRevId,
        lastMergeId: mr.id,
        revertedAt: null,
        updatedAt: now,
      },
    }
    org.projects = org.projects.map((project) =>
      project.id === branchId ? updatedBranch : project,
    )
    await writeTasks(nextTasks)
    await writeStore(nextStore)
    await writeWorkspaceOrgFile(org)
    return {
      mergeRequest: enrichMergeRequest(updatedMr),
      mergeRecord,
      revision,
    }
  })
}

export interface RollbackProjectMergeInput {
  reason?: string | null
  force?: boolean | null
  /** 回滚模式：revert_merge（默认整次）/ revert_task / revert_field。 */
  mode?: string | null
  /** 局部回滚目标：taskId 可为主任务 id 或分支任务 id；fields 仅 revert_field 使用。 */
  targets?: Array<{ taskId: string; fields?: string[] | null }> | null
}

export interface RollbackProjectMergeResult {
  rollbackRecord: RollbackRecord
  revision: ProjectRevision
  branch: Project
  mergeRequest: MergeRequest | null
}

/** 撤销合并（整次 revert_merge 或 cherry-revert：revert_task / revert_field）。 */
export async function rollbackProjectMerge(
  mergeId: string,
  input: RollbackProjectMergeInput,
  actorId: string,
): Promise<RollbackProjectMergeResult> {
  const force = input.force === true
  const mode =
    input.mode === 'revert_task' || input.mode === 'revert_field' ? input.mode : 'revert_merge'
  return enqueue(async () => {
    const [org, tasks, store] = await Promise.all([
      readWorkspaceOrgFile(),
      readTasks(),
      readStore(),
    ])
    const record = store.mergeRecords.find((item) => item.id === mergeId)
    if (record === undefined) throw new Error('合并记录不存在')
    const existingRollbacks = store.rollbackRecords.filter(
      (item) => item.targetMergeId === mergeId,
    )
    if (existingRollbacks.some((item) => item.mode === 'revert_merge')) {
      throw new Error('该合并已经回滚过，不能重复回滚')
    }
    const targetTaskIds = new Set<string>()
    const targetFieldsByTask = new Map<string, Set<string>>()
    if (mode !== 'revert_merge') {
      const targets = Array.isArray(input.targets) ? input.targets : []
      if (targets.length === 0) throw new Error('局部回滚需要提供 targets')
      for (const target of targets) {
        const taskId = typeof target.taskId === 'string' ? target.taskId.trim() : ''
        if (taskId.length === 0) continue
        targetTaskIds.add(taskId)
        if (mode === 'revert_field') {
          const fields = Array.isArray(target.fields)
            ? target.fields.filter((field): field is string => typeof field === 'string' && field.length > 0)
            : []
          if (fields.length > 0) targetFieldsByTask.set(taskId, new Set(fields))
        }
      }
      if (targetTaskIds.size === 0) throw new Error('局部回滚需要提供有效 targets')
      if (mode === 'revert_field' && targetFieldsByTask.size === 0) {
        throw new Error('revert_field 需要为每个目标任务指定 fields')
      }
    }
    const mrIndex = store.mergeRequests.findIndex((item) => item.id === mergeId)
    const mr = mrIndex >= 0 ? store.mergeRequests[mrIndex] : null
    const branchProject = org.projects.find((project) => project.id === record.sourceBranchId)
    if (branchProject === undefined || branchProject.branch === null) {
      throw new Error('分支不存在或无权访问')
    }
    const mainProjectId = record.targetProjectId
    const now = new Date().toISOString()
    const rollbackId = crypto.randomUUID()
    const resultRevId = crypto.randomUUID()
    const tasksById = new Map(tasks.map((task) => [task.id, task]))
    const branchTasks = tasks.filter((task) => task.projectId === branchProject.id)
    const branchTaskById = new Map(branchTasks.map((task) => [task.id, task]))
    const updatedById = new Map<string, Task>()
    const deletedIds = new Set<string>()
    const inverseChanges: RollbackRecord['inverseChanges'] = {
      tasksDeleted: [],
      fieldsRestored: [],
    }
    const conflicts: RollbackConflict[] = []
    let matchedCreated = 0
    let matchedUpdated = 0

    // 1) 撤销本次合入 main 的新增任务（整次回滚或选中任务）
    for (const created of record.appliedChanges.tasksCreated) {
      const matchesTask =
        mode === 'revert_merge' ||
        (mode === 'revert_task' &&
          (targetTaskIds.has(created.mainTaskId) || targetTaskIds.has(created.branchTaskId)))
      if (!matchesTask) continue
      matchedCreated += 1
      const current = tasksById.get(created.mainTaskId)
      if (current === undefined) continue
      const currentFields = extractFields(current, 'main', emptyMapping(), branchTaskById)
      const conflictFields = Object.keys(created.after).filter(
        (field) => !deepEqual(currentFields[field], created.after[field]),
      )
      if (conflictFields.length > 0 && !force) {
        for (const field of conflictFields) {
          conflicts.push({
            taskId: current.id,
            field,
            kind: 'task_modified_after_merge',
            currentValue: currentFields[field],
            mergedValue: created.after[field],
            restoreValue: null,
          })
        }
        continue
      }
      deletedIds.add(current.id)
      inverseChanges.tasksDeleted.push({
        taskId: current.id,
        branchTaskId: created.branchTaskId || null,
        title: current.title,
      })
      if (created.branchTaskId.length > 0) {
        const branchTask = branchTaskById.get(created.branchTaskId)
        if (branchTask !== undefined) {
          updatedById.set(branchTask.id, {
            ...branchTask,
            branchMeta: normalizeTaskBranchMeta({
              ...(branchTask.branchMeta ?? {
                originTaskId: null,
                baseVersion: null,
                mergedFromBranchId: null,
                mergedFromTaskId: null,
                mergedIntoTaskId: null,
                mergedRevisionId: null,
                rolledBackBy: null,
              }),
              mergedIntoTaskId: null,
              rolledBackBy: rollbackId,
            }),
            version: branchTask.version + 1,
            updatedAt: now,
          })
        }
      }
    }

    // 2) 恢复派生任务在合并前的字段值（整次回滚 / 任务回滚 / 字段回滚）
    for (const change of record.appliedChanges.tasksUpdated) {
      const matchesTask =
        mode === 'revert_merge' ||
        (mode === 'revert_task' &&
          (targetTaskIds.has(change.taskId) || targetTaskIds.has(change.branchTaskId))) ||
        (mode === 'revert_field' &&
          (targetTaskIds.has(change.taskId) || targetTaskIds.has(change.branchTaskId)))
      if (!matchesTask) continue
      let fieldsToProcess = change.fields
      if (mode === 'revert_field') {
        const fieldSet =
          targetFieldsByTask.get(change.taskId) ?? targetFieldsByTask.get(change.branchTaskId)
        if (fieldSet === undefined) continue
        fieldsToProcess = change.fields.filter((field) => fieldSet.has(field))
        if (fieldsToProcess.length === 0) continue
      }
      matchedUpdated += 1
      const current = tasksById.get(change.taskId)
      if (current === undefined) continue
      const currentFields = extractFields(current, 'main', emptyMapping(), branchTaskById)
      const patch: TaskPatch = {}
      const changedFields: string[] = []
      for (const field of fieldsToProcess) {
        const mergedValue = change.after[field]
        const restoreValue = change.before[field]
        const currentValue = currentFields[field]
        if (deepEqual(currentValue, restoreValue)) continue
        if (!deepEqual(currentValue, mergedValue)) {
          conflicts.push({
            taskId: current.id,
            field,
            kind: 'field_modified_after_merge',
            currentValue,
            mergedValue,
            restoreValue,
          })
          if (!force) continue
        }
        patch[field as keyof TaskPatch] = restoreValue as never
        changedFields.push(field)
        inverseChanges.fieldsRestored.push({
          taskId: current.id,
          field,
          from: currentValue,
          to: restoreValue,
        })
      }
      if (changedFields.length > 0) {
        const existingMeta = current.branchMeta ?? {
          originTaskId: null,
          baseVersion: null,
          mergedFromBranchId: null,
          mergedFromTaskId: null,
          mergedIntoTaskId: null,
          mergedRevisionId: null,
          rolledBackBy: null,
        }
        patch.branchMeta = normalizeTaskBranchMeta({
          ...existingMeta,
          rolledBackBy: rollbackId,
        })
        updatedById.set(current.id, applyTaskPatch(current, patch, new Date(now)))
      }
      if (change.branchTaskId.length > 0) {
        const branchTask = branchTaskById.get(change.branchTaskId)
        if (branchTask !== undefined) {
          updatedById.set(branchTask.id, {
            ...branchTask,
            branchMeta: normalizeTaskBranchMeta({
              ...(branchTask.branchMeta ?? {
                originTaskId: null,
                baseVersion: null,
                mergedFromBranchId: null,
                mergedFromTaskId: null,
                mergedIntoTaskId: null,
                mergedRevisionId: null,
                rolledBackBy: null,
              }),
              rolledBackBy: rollbackId,
            }),
            version: branchTask.version + 1,
            updatedAt: now,
          })
        }
      }
    }

    if (mode !== 'revert_merge' && matchedCreated === 0 && matchedUpdated === 0) {
      throw new Error('没有匹配的可回滚变更（请检查 targets）')
    }
    if (conflicts.length > 0 && !force) {
      throw new Error(
        `回滚存在冲突：${conflicts.length} 处合并后又被修改；请确认后使用 force 强制回滚`,
      )
    }

    const nextTasks = tasks
      .filter((task) => !deletedIds.has(task.id))
      .map((task) => updatedById.get(task.id) ?? task)
    const mainTasksAfter = nextTasks.filter((task) => task.projectId === mainProjectId)
    const revision: ProjectRevision = {
      id: resultRevId,
      projectId: mainProjectId,
      parentRevisionId: latestRevisionIdFor(store, mainProjectId),
      source: 'rollback',
      summary:
        mode === 'revert_merge'
          ? `Rollback merge ${mergeId}`
          : `Rollback(${mode}) merge ${mergeId}`,
      hash: hashSnapshot({ tasks: mainTasksAfter }),
      createdBy: actorId,
      createdAt: now,
      snapshot: { tasks: mainTasksAfter },
    }
    const rollbackRecord: RollbackRecord = {
      id: rollbackId,
      targetProjectId: mainProjectId,
      targetMergeId: mergeId,
      targetRevisionId: record.targetRevisionId,
      mode,
      inverseChanges,
      conflicts,
      forced: force,
      reason: typeof input.reason === 'string' ? input.reason.trim() : '',
      requestedBy: actorId,
      approvedBy: actorId,
      appliedBy: actorId,
      appliedAt: now,
      resultRevisionId: resultRevId,
    }
    const updatedBranch: Project = {
      ...branchProject,
      branch:
        mode === 'revert_merge'
          ? {
              ...branchProject.branch,
              status: 'reverted',
              revertedAt: now,
              lastRollbackId: rollbackId,
              updatedAt: now,
            }
          : {
              ...branchProject.branch,
              lastRollbackId: rollbackId,
              updatedAt: now,
            },
    }
    org.projects = org.projects.map((project) =>
      project.id === branchProject.id ? updatedBranch : project,
    )
    store.revisions.push(revision)
    store.rollbackRecords.push(rollbackRecord)
    await writeTasks(nextTasks)
    await writeStore(store)
    await writeWorkspaceOrgFile(org)
    return {
      rollbackRecord,
      revision,
      branch: updatedBranch,
      mergeRequest: mr === null ? null : enrichMergeRequest(mr),
    }
  })
}

/** 重新打开分支（merged / reverted → active，reopenedCount++，记录 previousMergeId）。 */
export async function reopenProjectBranch(
  branchProjectId: string,
): Promise<Project> {
  const id = branchProjectId.trim()
  if (id.length === 0) throw new Error('分支不存在或无权访问')
  return enqueue(async () => {
    const org = await readWorkspaceOrgFile()
    const project = org.projects.find((item) => item.id === id)
    if (project === undefined || project.kind !== 'branch' || project.branch === null) {
      throw new Error('分支不存在或无权访问')
    }
    if (project.branch.status !== 'merged' && project.branch.status !== 'reverted') {
      throw new Error('只有已合并或已回滚的分支可以重新打开')
    }
    const now = new Date().toISOString()
    const updated: Project = {
      ...project,
      branch: {
        ...project.branch,
        status: 'active',
        reopenedCount: project.branch.reopenedCount + 1,
        previousMergeId: project.branch.lastMergeId ?? project.branch.previousMergeId,
        updatedAt: now,
      },
    }
    org.projects = org.projects.map((item) => (item.id === id ? updated : item))
    await writeWorkspaceOrgFile(org)
    return updated
  })
}

/** 读取当前 main/branch 状态 hash（供测试 / 调试）。 */
export function mergeRequestStateHash(
  tasks: readonly Task[],
  projectId: string,
  branchProject: Project,
  side: 'main' | 'branch',
): string {
  const branchTasks = tasks.filter((task) => task.projectId === branchProject.id)
  return taskStateHash(
    tasks,
    projectId,
    side,
    branchMapping(branchProject),
    new Map(branchTasks.map((task) => [task.id, task])),
  )
}

export { normalizeMergeRequest }

/* --------------------------- 阶段 3：精细控制 --------------------------- */

export interface RebaseProjectBranchResult {
  branch: Project
  revision: ProjectRevision
  appliedTasks: number
  appliedFields: number
}

/**
 * Rebase / sync：把 main 自 base 以来的变更同步进分支（仅应用 main 单边修改的字段；
 * 双方都改且不同则报冲突并中止，不写入）；随后将分支 base revision 更新为当前 main 快照。
 */
export async function rebaseProjectBranch(
  branchId: string,
  actorId: string,
): Promise<RebaseProjectBranchResult> {
  const id = branchId.trim()
  return enqueue(async () => {
    const [org, tasks, store] = await Promise.all([
      readWorkspaceOrgFile(),
      readTasks(),
      readStore(),
    ])
    const branchProject = org.projects.find((project) => project.id === id)
    if (branchProject === undefined || branchProject.kind !== 'branch' || branchProject.branch === null) {
      throw new Error('分支不存在或无权访问')
    }
    if (branchProject.parentProjectId === null) throw new Error('分支缺少所属主项目')
    const mainProjectId = branchProject.parentProjectId
    const status = branchProject.branch.status
    if (status !== 'active' && status !== 'merge_requested') {
      throw new Error('当前分支状态不能 rebase（仅 active / merge_requested）')
    }
    const mapping = branchMapping(branchProject)
    const branchTasks = tasks.filter((task) => task.projectId === id)
    const branchTaskById = new Map(branchTasks.map((task) => [task.id, task]))
    const mainTasks = tasks.filter((task) => task.projectId === mainProjectId)
    const mainById = new Map(mainTasks.map((task) => [task.id, task]))
    const baseById = baseTasksOfRevision(store, branchProject.branch.baseRevisionId)
    const invType = projectBranchInternals.invertRecord(mapping.taskTypeIds)
    const invField = projectBranchInternals.invertRecord(mapping.customFieldIds)
    const originToBranchTaskId = new Map<string, string>()
    for (const task of branchTasks) {
      if (task.branchMeta?.originTaskId !== null && task.branchMeta?.originTaskId !== undefined) {
        originToBranchTaskId.set(task.branchMeta.originTaskId, task.id)
      }
    }
    const convertMainValueToBranch = (field: string, value: unknown): unknown => {
      if (field === 'typeId') {
        return typeof value === 'string' && invType[value] !== undefined ? invType[value] : null
      }
      if (field === 'customFields') {
        const source = normalizeTaskCustomFields(value ?? {})
        const out: Record<string, unknown> = {}
        for (const [key, item] of Object.entries(source)) {
          const branchKey = invField[key]
          if (typeof branchKey === 'string' && branchKey.length > 0) out[branchKey] = item
        }
        return normalizeTaskCustomFields(out)
      }
      if (field === 'blockedBy' && Array.isArray(value)) {
        const mapped: string[] = []
        for (const item of value) {
          if (typeof item !== 'string') continue
          mapped.push(originToBranchTaskId.get(item) ?? item)
        }
        return [...new Set(mapped)].sort()
      }
      return value
    }
    const conflicts: MergeConflict[] = []
    const patches = new Map<string, TaskPatch>()
    let appliedFields = 0
    for (const branchTask of branchTasks) {
      const originId = branchTask.branchMeta?.originTaskId ?? null
      if (originId === null) continue
      const baseTask = baseById.get(originId)
      const mainTask = mainById.get(originId)
      if (baseTask === undefined) continue
      if (mainTask === undefined) {
        conflicts.push({
          taskId: branchTask.id,
          originTaskId: originId,
          title: branchTask.title,
          field: '__missingInMain',
          baseValue: true,
          mainValue: false,
          branchValue: true,
        })
        continue
      }
      const baseFields = extractFields(baseTask, 'branch', mapping, branchTaskById)
      const mainFields = extractFields(mainTask, 'main', mapping, branchTaskById)
      const branchFields = extractFields(branchTask, 'branch', mapping, branchTaskById)
      const patch: TaskPatch = {}
      for (const field of MERGEABLE_TASK_FIELDS) {
        const baseValue = baseFields[field]
        const mainValue = mainFields[field]
        const branchValue = branchFields[field]
        if (deepEqual(mainValue, baseValue)) continue
        if (deepEqual(branchValue, mainValue)) continue
        if (deepEqual(branchValue, baseValue)) {
          const converted = convertMainValueToBranch(field, mainValue)
          patch[field as keyof TaskPatch] = converted as never
          appliedFields += 1
        } else {
          conflicts.push({
            taskId: branchTask.id,
            originTaskId: originId,
            title: branchTask.title,
            field,
            baseValue,
            mainValue,
            branchValue,
          })
        }
      }
      if (Object.keys(patch).length > 0) patches.set(branchTask.id, patch)
    }
    if (conflicts.length > 0) {
      const sample = conflicts
        .slice(0, 3)
        .map((item) => `${item.title}·${item.field}`)
        .join('，')
      throw new Error(
        `rebase 存在冲突：${conflicts.length} 处（${sample}${conflicts.length > 3 ? ' 等' : ''}），请先处理后再 rebase`,
      )
    }
    const now = new Date().toISOString()
    const updatedById = new Map<string, Task>()
    for (const [taskId, patch] of patches.entries()) {
      const branchTask = branchTaskById.get(taskId)
      if (branchTask === undefined) continue
      updatedById.set(taskId, applyTaskPatch(branchTask, patch, new Date(now)))
    }
    const nextTasks = tasks.map((task) => updatedById.get(task.id) ?? task)
    // 新 base 快照：把当前 main 任务投影到分支空间（key = main task id）。
    const baseSnapshotTasks = mainTasks.map((mainTask) => {
      const mainFields = extractFields(mainTask, 'main', mapping, branchTaskById)
      return normalizeTask({
        ...mainTask,
        id: mainTask.id,
        projectId: mainProjectId,
        typeId: convertMainValueToBranch('typeId', mainFields.typeId) as string | null,
        customFields: convertMainValueToBranch(
          'customFields',
          mainFields.customFields,
        ) as CustomFieldValues,
        blockedBy: convertMainValueToBranch('blockedBy', mainFields.blockedBy) as string[],
      })
    })
    const hash = hashSnapshot({ tasks: baseSnapshotTasks })
    const revision: ProjectRevision = {
      id: crypto.randomUUID(),
      projectId: id,
      parentRevisionId: branchProject.branch.baseRevisionId,
      source: 'rebase',
      summary: `Rebase ${branchProject.branch.name} onto main`,
      hash,
      createdBy: actorId,
      createdAt: now,
      snapshot: { tasks: baseSnapshotTasks },
    }
    const updatedBranch: Project = {
      ...branchProject,
      branch: {
        ...branchProject.branch,
        baseRevisionId: revision.id,
        baseRevisionHash: hash,
        updatedAt: now,
      },
    }
    org.projects = org.projects.map((project) =>
      project.id === id ? updatedBranch : project,
    )
    store.revisions.push(revision)
    await writeTasks(nextTasks)
    await writeStore(store)
    await writeWorkspaceOrgFile(org)
    return {
      branch: updatedBranch,
      revision,
      appliedTasks: patches.size,
      appliedFields,
    }
  })
}

/** 恢复 main 项目到指定历史 revision（作为新 revision 应用，保留全部历史；不改证据/其他项目）。 */
export async function restoreProjectSnapshot(
  projectId: string,
  revisionId: string,
  actorId: string,
): Promise<ProjectRevision> {
  const pid = projectId.trim()
  const rid = revisionId.trim()
  return enqueue(async () => {
    const [org, tasks, store] = await Promise.all([
      readWorkspaceOrgFile(),
      readTasks(),
      readStore(),
    ])
    const project = org.projects.find((item) => item.id === pid)
    if (project === undefined) throw new Error('项目不存在或无权访问')
    if ((project.kind ?? 'main') !== 'main') {
      throw new Error('仅支持对 main 项目恢复历史快照')
    }
    const target = store.revisions.find(
      (revision) => revision.id === rid && revision.projectId === pid,
    )
    if (target === undefined) throw new Error('目标快照不存在或不属于当前项目')
    const now = new Date().toISOString()
    const currentMain = tasks.filter((task) => task.projectId === pid)
    const currentById = new Map(currentMain.map((task) => [task.id, task]))
    const snapshotById = new Map<string, Task>()
    for (const raw of target.snapshot.tasks) {
      if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string') continue
      snapshotById.set(raw.id, normalizeTask(raw as unknown as Task))
    }
    const restoredMain: Task[] = []
    for (const [taskId, snapshotTask] of snapshotById.entries()) {
      const current = currentById.get(taskId)
      restoredMain.push(
        normalizeTask({
          ...snapshotTask,
          id: taskId,
          projectId: pid,
          version: current !== undefined ? current.version + 1 : snapshotTask.version,
          updatedAt: now,
          createdAt:
            current !== undefined
              ? current.createdAt
              : (snapshotTask.createdAt ?? now),
        }),
      )
    }
    const otherTasks = tasks.filter((task) => task.projectId !== pid)
    const nextTasks = [...restoredMain, ...otherTasks]
    const revision: ProjectRevision = {
      id: crypto.randomUUID(),
      projectId: pid,
      parentRevisionId: latestRevisionIdFor(store, pid),
      source: 'restore_snapshot',
      summary: `Restore snapshot ${rid}`,
      hash: hashSnapshot({ tasks: restoredMain }),
      createdBy: actorId,
      createdAt: now,
      snapshot: { tasks: restoredMain },
    }
    store.revisions.push(revision)
    await writeTasks(nextTasks)
    await writeStore(store)
    return revision
  })
}
