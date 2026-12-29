/**
 * 项目分支（Project Branch）服务（阶段 1：分支容器）。
 *
 * 存储：
 * - 分支项目与 main 项目共用 `<dataDir>/projects.json`（Project.kind='branch'、
 *   parentProjectId 指向 main、branch 保存分支元信息与 base revision）；
 * - 版本快照存于 `<dataDir>/project-branches.json`：`{ revisions: ProjectRevision[] }`；
 * - 分支任务仍存于 `<dataDir>/tasks.json`，通过 `Task.branchMeta.originTaskId` 溯源。
 */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Project } from '../src/domain/workspace'
import type { Task, TaskBranchMeta } from '../src/domain/task'
import { normalizeTask, normalizeTaskBranchMeta } from '../src/domain/task'
import { normalizeTaskCustomFields } from '../src/domain/customField'
import {
  normalizeMergeRecord,
  normalizeMergeRequest,
  normalizeProjectBranchMeta,
  normalizeProjectRevision,
  normalizeRollbackRecord,
  slugifyBranchName,
  validateBranchName,
  validateBranchPurpose,
  type MergeRecord,
  type MergeRequest,
  type ProjectBranchConfigMapping,
  type ProjectRevision,
  type RollbackRecord,
} from '../src/domain/projectBranch'
import { cloneProjectTaskConfig } from './customFields'
import { getProposal } from './proposals'
import {
  enqueue,
  getDataDir,
  readJsonOrNull,
  readTasks,
  writeTasks,
  writeTextAtomic,
} from './storage'
import {
  getProjectWorkflowSettings,
  updateProjectWorkflowSettings,
} from './workflowSettings'
import {
  readWorkspaceOrgFile,
  writeWorkspaceOrgFile,
} from './workspaceOrg'

const BRANCHES_FILE = 'project-branches.json'

export interface ProjectBranchStore {
  revisions: ProjectRevision[]
  mergeRequests: MergeRequest[]
  mergeRecords: MergeRecord[]
  rollbackRecords: RollbackRecord[]
}

function storePath(): string {
  return join(getDataDir(), BRANCHES_FILE)
}

async function readStore(): Promise<ProjectBranchStore> {
  const parsed = (await readJsonOrNull(storePath())) as Partial<ProjectBranchStore> | null
  if (parsed === null || typeof parsed !== 'object') {
    return { revisions: [], mergeRequests: [], mergeRecords: [], rollbackRecords: [] }
  }
  return {
    revisions: Array.isArray(parsed.revisions)
      ? parsed.revisions
          .map(normalizeProjectRevision)
          .filter((revision): revision is ProjectRevision => revision !== null)
      : [],
    mergeRequests: Array.isArray(parsed.mergeRequests)
      ? parsed.mergeRequests
          .map(normalizeMergeRequest)
          .filter((request): request is MergeRequest => request !== null)
      : [],
    mergeRecords: Array.isArray(parsed.mergeRecords)
      ? parsed.mergeRecords
          .map(normalizeMergeRecord)
          .filter((record): record is MergeRecord => record !== null)
      : [],
    rollbackRecords: Array.isArray(parsed.rollbackRecords)
      ? parsed.rollbackRecords
          .map(normalizeRollbackRecord)
          .filter((record): record is RollbackRecord => record !== null)
      : [],
  }
}

async function writeStore(store: ProjectBranchStore): Promise<void> {
  await writeTextAtomic(storePath(), `${JSON.stringify(store, null, 2)}\n`)
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`
}

function hashSnapshot(snapshot: unknown): string {
  const digest = createHash('sha256').update(stableStringify(snapshot)).digest('hex')
  return `sha256:${digest}`
}

function invertRecord(map: Record<string, string>): Record<string, string> {
  const inverted: Record<string, string> = {}
  for (const [key, value] of Object.entries(map)) inverted[value] = key
  return inverted
}

function emptyBranchMetaMapping(): ProjectBranchConfigMapping {
  return { taskTypeIds: {}, customFieldIds: {} }
}

/** 列表：main 项目下的全部分支项目（按创建时间升序）。 */
export async function listProjectBranches(mainProjectId: string): Promise<Project[]> {
  const org = await readWorkspaceOrgFile()
  return org.projects
    .filter(
      (project) =>
        project.kind === 'branch' &&
        project.parentProjectId === mainProjectId &&
        project.branch !== null,
    )
    .sort((a, b) => (a.branch?.createdAt ?? a.createdAt).localeCompare(b.branch?.createdAt ?? b.createdAt))
}

/** 列表：项目的版本快照（新 → 旧）。 */
export async function listProjectRevisions(projectId: string): Promise<ProjectRevision[]> {
  const store = await readStore()
  return store.revisions
    .filter((revision) => revision.projectId === projectId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export interface CreateProjectBranchInput {
  /** main 项目 id。 */
  projectId: string
  name: string
  purpose?: string | null
  /** 关联的 Proposal id（可选；从 Proposal 创建分支并回写合并结果）。 */
  proposalId?: string | null
  /** 是否复制任务（默认 true，复制全部 main 任务 / Proposal 任务）。 */
  copyTasks?: boolean | null
  /** 只复制指定 main 任务 id 列表（非空时优先于 copyTasks）。 */
  taskIds?: string[] | null
}

/**
 * 从 main 项目创建分支：
 * 1. 创建 branch Project（继承项目元信息）；
 * 2. 克隆任务类型 / 自定义字段 / 工作流设置；
 * 3. 按范围复制任务（保留 originTaskId/baseVersion 溯源）并写入 base revision 快照。
 */
export async function createProjectBranch(
  input: CreateProjectBranchInput,
  actorId: string,
): Promise<Project> {
  const mainProjectId = input.projectId.trim()
  if (mainProjectId.length === 0) throw new Error('项目不存在或无权访问')
  const name = validateBranchName(input.name)
  const purpose = validateBranchPurpose(input.purpose)
  const requestedProposalId =
    typeof input.proposalId === 'string' && input.proposalId.trim().length > 0
      ? input.proposalId.trim()
      : null
  const selectedIds =
    Array.isArray(input.taskIds) && input.taskIds.length > 0
      ? [...new Set(input.taskIds.map((id) => id.trim()).filter((id) => id.length > 0))]
      : null
  const copyTasks = selectedIds !== null ? true : input.copyTasks !== false

  // 预读取并校验 main / 任务（clone 配置前先确保项目存在且不是分支）。
  const [orgBefore, allTasksBefore] = await Promise.all([readWorkspaceOrgFile(), readTasks()])
  const mainProject = orgBefore.projects.find((project) => project.id === mainProjectId)
  if (mainProject === undefined) throw new Error('项目不存在或无权访问')
  if ((mainProject.kind ?? 'main') !== 'main') {
    throw new Error('只能在 main 项目上创建分支（当前不支持分支嵌套）')
  }
  const mainTasks = allTasksBefore.filter((task) => task.projectId === mainProjectId)
  const mainTaskIds = new Set(mainTasks.map((task) => task.id))
  if (selectedIds !== null) {
    const missing = selectedIds.find((id) => !mainTaskIds.has(id))
    if (missing !== undefined) throw new Error('taskIds 包含不属于当前项目或已不存在的任务')
  }
  const slugs = new Set(
    orgBefore.projects
      .filter((project) => project.kind === 'branch' && project.parentProjectId === mainProjectId)
      .map((project) => project.branch?.slug ?? ''),
  )
  if (slugs.has(slugifyBranchName(name))) {
    throw new Error('该主项目下已存在同名分支')
  }
  if (requestedProposalId !== null) {
    const proposal = await getProposal(requestedProposalId)
    if (proposal === null || proposal.projectId !== mainProjectId) {
      throw new Error('Proposal 不存在或不属于当前主项目')
    }
  }

  const now = new Date().toISOString()
  const branchProjectId = crypto.randomUUID()
  const revisionId = crypto.randomUUID()
  const initialBranch = normalizeProjectBranchMeta({
    name,
    slug: slugifyBranchName(name),
    baseRevisionId: revisionId,
    baseRevisionHash: '',
    status: 'active',
    purpose,
    proposalId: requestedProposalId,
    createdBy: actorId,
    createdAt: now,
    updatedAt: now,
    mergedRevisionId: null,
    lastMergeId: null,
    revertedAt: null,
    reopenedCount: 0,
    previousMergeId: null,
    lastRollbackId: null,
    configMapping: emptyBranchMetaMapping(),
  })
  if (initialBranch === null) throw new Error('创建分支失败')

  // 1) 先写入 branch Project 行（后续克隆配置/任务需要 target 项目存在）。
  await enqueue(async () => {
    const org = await readWorkspaceOrgFile()
    if (org.projects.some((project) => project.id === branchProjectId)) {
      throw new Error('创建分支失败：项目 id 冲突')
    }
    const branchProject: Project = {
      id: branchProjectId,
      name,
      areaId: mainProject.areaId,
      description: purpose.length > 0 ? purpose.slice(0, 200) : mainProject.description,
      overview: mainProject.overview,
      estimateSystem: mainProject.estimateSystem,
      kind: 'branch',
      parentProjectId: mainProjectId,
      branch: initialBranch,
      createdAt: now,
    }
    org.projects.push(branchProject)
    await writeWorkspaceOrgFile(org)
  })

  // 2) 克隆项目配置（任务类型 / 自定义字段 / 工作流设置）；失败时仍保留空分支容器，
  //    但映射保持空，不影响后续任务复制。
  let mapping: ProjectBranchConfigMapping = emptyBranchMetaMapping()
  try {
    mapping = await cloneProjectTaskConfig(mainProjectId, branchProjectId)
  } catch {
    mapping = emptyBranchMetaMapping()
  }
  try {
    const settings = await getProjectWorkflowSettings(mainProjectId)
    await updateProjectWorkflowSettings(branchProjectId, {
      triageEnabled: settings.triageEnabled,
      autoCompleteChildrenOnParentDone: settings.autoCompleteChildrenOnParentDone,
      autoCompleteParentOnAllChildrenDone: settings.autoCompleteParentOnAllChildrenDone,
      timeTrackingEnabled: settings.timeTrackingEnabled,
      statusDisplay: settings.statusDisplay,
    })
  } catch {
    // 工作流设置复制失败不阻塞分支创建（使用默认设置）。
  }

  // 3) 复制任务 + 生成 base revision 快照，并回写分支元信息（hash + mapping）。
  return enqueue(async () => {
    const [org, allTasks, store] = await Promise.all([
      readWorkspaceOrgFile(),
      readTasks(),
      readStore(),
    ])
    const branchProject = org.projects.find((project) => project.id === branchProjectId)
    if (branchProject === undefined || branchProject.branch === null) {
      throw new Error('创建分支失败：分支项目不存在')
    }
    const currentMainTasks = allTasks.filter((task) => task.projectId === mainProjectId)
    let sourceTasks: Task[]
    if (selectedIds !== null) {
      const selectedSet = new Set(selectedIds)
      sourceTasks = currentMainTasks.filter((task) => selectedSet.has(task.id))
    } else if (copyTasks) {
      sourceTasks =
        requestedProposalId !== null
          ? currentMainTasks.filter((task) => task.proposalId === requestedProposalId)
          : currentMainTasks
    } else {
      sourceTasks = []
    }
    // 保持稳定顺序（按任务创建 / 原数组顺序）便于测试与快照 hash 可复现。
    const taskIdMap = new Map<string, string>()
    for (const source of sourceTasks) taskIdMap.set(source.id, crypto.randomUUID())
    const mainToBranchType = invertRecord(mapping.taskTypeIds)
    const mainToBranchField = invertRecord(mapping.customFieldIds)
    const copiedAt = new Date().toISOString()
    const copiedTasks: Task[] = sourceTasks.map((source) => {
      const newId = taskIdMap.get(source.id) as string
      const mappedCustomFields = normalizeTaskCustomFields(
        Object.fromEntries(
          Object.entries(source.customFields ?? {})
            .map(([fieldId, value]) => [mainToBranchField[fieldId], value] as const)
            .filter(([fieldId]) => typeof fieldId === 'string' && fieldId.length > 0),
        ),
      )
      const mappedTypeId =
        source.typeId !== null && mainToBranchType[source.typeId] !== undefined
          ? mainToBranchType[source.typeId]
          : null
      const branchMeta: TaskBranchMeta = {
        originTaskId: source.id,
        baseVersion: source.version,
        mergedFromBranchId: null,
        mergedFromTaskId: null,
        mergedIntoTaskId: null,
        mergedRevisionId: null,
        rolledBackBy: null,
      }
      const mappedParentId =
        source.parentId !== null && taskIdMap.has(source.parentId)
          ? (taskIdMap.get(source.parentId) as string)
          : null
      const mappedBlockedBy = source.blockedBy
        .map((id) => taskIdMap.get(id))
        .filter((id): id is string => typeof id === 'string')
      return normalizeTask({
        ...source,
        id: newId,
        projectId: branchProjectId,
        proposalId: null,
        parentId: mappedParentId,
        milestoneId: null,
        cycleId: null,
        moduleIds: [],
        typeId: mappedTypeId,
        customFields: mappedCustomFields,
        blockedBy: mappedBlockedBy,
        duplicateOf: null,
        triageReason: null,
        triageSnoozedUntil: null,
        branchMeta,
        claimedBy: null,
        claimedAt: null,
        createdAt: copiedAt,
        updatedAt: copiedAt,
        version: 1,
      })
    })
    // base 快照以 originTaskId 为键（id 写回 main 原任务 id），代表分支复制时的初始状态。
    const baseSnapshotTasks = copiedTasks.map((task) => ({
      ...task,
      id: task.branchMeta?.originTaskId ?? task.id,
      projectId: mainProjectId,
    }))
    const baseHash = hashSnapshot({ tasks: baseSnapshotTasks })
    const previousRevisions = store.revisions
      .filter((revision) => revision.projectId === mainProjectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const revision: ProjectRevision = {
      id: revisionId,
      projectId: mainProjectId,
      parentRevisionId: previousRevisions[0]?.id ?? null,
      source: 'branch_created',
      summary: `Branch ${name} created`,
      hash: baseHash,
      createdBy: actorId,
      createdAt: now,
      snapshot: { tasks: baseSnapshotTasks },
    }
    store.revisions.push(revision)
    await writeStore(store)

    const updatedBranch = normalizeProjectBranchMeta({
      ...branchProject.branch,
      baseRevisionHash: baseHash,
      updatedAt: copiedAt,
      configMapping: mapping,
    })
    if (updatedBranch === null) throw new Error('创建分支失败：分支元信息不合法')
    const updatedProject: Project = { ...branchProject, branch: updatedBranch }
    org.projects = org.projects.map((project) =>
      project.id === branchProjectId ? updatedProject : project,
    )
    await writeWorkspaceOrgFile(org)
    if (copiedTasks.length > 0) {
      await writeTasks([...copiedTasks, ...allTasks])
    }
    return updatedProject
  })
}

/** 放弃分支：active / merge_requested → abandoned（只读归档，不影响 main）。 */
export async function abandonProjectBranch(branchProjectId: string): Promise<Project> {
  const id = branchProjectId.trim()
  if (id.length === 0) throw new Error('分支不存在或无权访问')
  return enqueue(async () => {
    const org = await readWorkspaceOrgFile()
    const project = org.projects.find((item) => item.id === id)
    if (project === undefined || project.kind !== 'branch' || project.branch === null) {
      throw new Error('分支不存在或无权访问')
    }
    const status = project.branch.status
    if (status === 'merged' || status === 'reverted') {
      throw new Error('已合并或已回滚的分支不能直接放弃')
    }
    if (status === 'abandoned') return project
    const now = new Date().toISOString()
    const updatedBranch = normalizeProjectBranchMeta({
      ...project.branch,
      status: 'abandoned',
      updatedAt: now,
    })
    if (updatedBranch === null) throw new Error('放弃分支失败')
    const updated: Project = { ...project, branch: updatedBranch }
    org.projects = org.projects.map((item) => (item.id === id ? updated : item))
    await writeWorkspaceOrgFile(org)
    return updated
  })
}

/** 读取单个分支项目（main 或 branch 均可；不存在返回 null）。 */
export async function getProject(projectId: string): Promise<Project | null> {
  const org = await readWorkspaceOrgFile()
  return org.projects.find((project) => project.id === projectId) ?? null
}

/** 读取项目的分支元信息（非分支返回 null）。 */
export function branchMetaOf(project: Project) {
  return project.kind === 'branch' ? normalizeProjectBranchMeta(project.branch) : null
}

/** 读取 main 项目最新 revision id（无则 null）。 */
export async function latestRevisionId(projectId: string): Promise<string | null> {
  const revisions = await listProjectRevisions(projectId)
  return revisions[0]?.id ?? null
}

// 保留内部工具导出，供阶段 2（合并/回滚）复用。
export const projectBranchInternals = {
  readStore,
  writeStore,
  hashSnapshot,
  stableStringify,
  invertRecord,
  normalizeTaskBranchMeta,
}

/** 已合并 / 已回滚 / 已放弃的分支为只读快照，禁止再修改其任务或项目数据。 */
export async function assertProjectBranchWritable(
  projectId: string | null | undefined,
): Promise<void> {
  if (typeof projectId !== 'string' || projectId.trim().length === 0) return
  const org = await readWorkspaceOrgFile()
  const project = org.projects.find((item) => item.id === projectId)
  if (project === undefined || project.kind !== 'branch' || project.branch === null) return
  const status = project.branch.status
  if (status === 'merged' || status === 'reverted' || status === 'abandoned') {
    throw new Error('分支已合并/已回滚/已放弃，为只读快照，不能修改其任务')
  }
}
