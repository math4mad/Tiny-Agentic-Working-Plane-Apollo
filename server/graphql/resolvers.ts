import { GraphQLError } from 'graphql'
import GraphQLUpload from 'graphql-upload/GraphQLUpload.mjs'
import { emptyTaskEngagement, type Task, type TaskEngagement } from '../../src/domain/task'
import type { TaskDraft } from '../../src/domain/task'
import {
  findUserByUsername,
  forceLogoutUser,
  listUsers,
  login,
  logout,
  register,
  resetUserPassword,
  setUserDisabled,
  updateUserRole,
  type UserRole,
} from '../auth'
import {
  createAgentToken,
  listAgents,
  revokeAgentToken,
} from '../agents'
import { appendAuditEvent, auditActorFromUser, listAuditEvents } from '../audit'
import type { GraphQLContext } from '../context'
import {
  appendDoneForTaskSafe,
  createMemory,
  deleteMemory,
  getMemoryById,
  readAllMemoryEntries,
  setMemoryEnabled,
  updateMemory,
  type MemoryWriteActor,
} from '../agentMemory'
import { filterMemoryEntries, searchMemoryEntries } from '../../src/domain/memory'
import type {
  MemoryDraft,
  MemoryEntry,
  MemoryKind,
  MemoryScope,
} from '../../src/domain/memory'
import { listExpertTemplates } from '../expertTemplates'
import {
  addExpertFromTemplate,
  canEditExpertByRole,
  canUseExpertByRole,
  checkExpertModelAvailability,
  createExpert,
  deleteExpert,
  getExpertById,
  getExpertForRole,
  getUsableExpertForRun,
  listExpertsForRole,
  readAllExperts,
  resolveExpertWorkspaceRole,
  setExpertEnabled,
  updateExpert,
  type ExpertActor,
  type ExpertRunActor,
} from '../experts'
import type { Expert, ExpertDraft, ExpertPatch } from '../../src/domain/expert'
import {
  getInstanceAgentTokens,
  getInstanceAuditLog,
  getInstanceOverview,
  getInstanceUsers,
  getInstanceWorkspaces,
  revokeInstanceAgentToken,
} from '../instance'
import {
  getInstanceSettings,
  updateInstanceSettings,
  type RegistrationMode,
} from '../instanceSettings'
import {
  ACTIVITY_CHANGED,
  TASK_CHANGED,
  WORKSPACE_ORG_CHANGED,
  isInstanceAdminRole,
  publishActivityChange,
  publishTaskChange,
  publishWorkspaceOrgChange,
  requireAccount,
  requireHttp,
  requireInstanceAdmin,
  requireInstanceOwner,
  requirePrincipal,
  requireUser,
  requireVisibleProject,
  requireVisibleTarget,
  requireVisibleTask,
  requireWorkspaceAdminView,
  requireWorkspaceManager,
  toListQuery,
  type ActivityChangePayload,
  type TasksArgs,
  type TaskChangePayload,
  type UpdateTaskInput,
  type WorkspaceOrgChangePayload,
} from './resolverHelpers'
import {
  activityTaskId,
  createMemo,
  createReview,
  createSubmission,
  deleteActivity,
  listActivity,
  readMemoBody,
  readReviewBody,
  updateMemo,
} from '../activity'
import {
  deleteAttachment,
  listAttachments,
  saveAttachment,
  type UploadedFile,
} from '../attachments'
import {
  createProposal,
  deleteProposal,
  getProposal,
  listProposals,
  updateProposal,
} from '../proposals'
import {
  proposalUri,
  type Proposal,
  type ProposalPatch,
  type ProposalStatus,
} from '../../src/domain/proposal'
import { rebuildContextMap } from '../contextMap'
import { filterAsyncIterable, publish, subscribe } from '../pubsub'
import { gitTree, listStage, readReadme, readStage } from '../repo'
import { createResearch, getResearch, listResearch, readResearchBody } from '../research'
import { researchUri } from '../../src/domain/research'
import {
  createArea,
  createProject,
  getWorkspaceOrg,
  updateProjectOverview,
} from '../workspaceOrg'
import {
  addMemberByUsername,
  canManageWorkspace,
  createWorkspace,
  getWorkspaceMemberIds,
  getWorkspaceRecord,
  joinDefaultWorkspace,
  listWorkspacesForUser,
  removeWorkspaceMember,
  setWorkspaceArchived,
  transferWorkspaceOwnership,
  updateWorkspaceMemberRole,
  type WorkspaceRecord,
} from '../workspaces'
import {
  blockersForTask,
  claimTask,
  createTask,
  deleteTask,
  getTask,
  listTasks,
  releaseTask,
  updateTask,
} from '../tasks'
import {
  emitTaskStatusChange,
  TASK_STATUS_CHANGED,
  type TaskStatusChangePayload,
} from '../taskHooks'
import { canViewTask } from '../taskAccess'
import { isAgentRole, listAgentRoleInfos, type AgentRole } from '../agent/config'
import {
  AGENT_RUN_EVENT,
  buildAgentRunResyncPayload,
  type AgentRunEventPayload,
} from '../agent/events'
import { listDurableRunEvents } from '../agent/eventStore'
import { runTeamPipeline } from '../agent/pipeline'
import {
  getAgentRunTaskId,
  getAgentRunTrace,
  listAgentRunRecords,
  requestCancelAgentRun,
  runAgent,
  runPlanAgent,
} from '../agent/runtime'
import {
  assertAgentRunRetryable,
  getAgentRunRecord,
  getAgentRunRetriedBy,
  isAgentRunRetryable,
  listAllAgentRunRecordsFiltered,
  type AgentRunListFilter,
} from '../agent/runs'
import { instanceEnvApprovedTools } from '../agent/approval'
import {
  getWorkspaceAgentPolicyState,
  updateWorkspaceAgentPolicy,
  type WorkspaceAgentPolicy,
  type WorkspaceAgentPolicyInput,
} from '../agent/policy'
import { getWorkspaceAgentStats } from '../agent/stats'
import { validateTeamInput } from '../agent/team'
import { readTasks, workspaceInfo } from '../storage'
import {
  getUsageLedgerMeta,
  listUsageRecordsResolved,
  resolveUsageFilter,
  type ModelUsageRecord,
  type NormalizedUsageFilter,
  type UsageFilter,
} from '../usage'
import {
  breakdownUsage,
  buildUsageSeries,
  formatUsageCsv,
  summarizeUsage,
  type UsageDimension,
} from '../usageAnalytics'
import {
  getTaskEngagement,
  incrementTaskEngagement,
  readTaskEngagementMap,
  TASK_ENGAGEMENT_CHANGED,
  type TaskEngagementActorKind,
  type TaskEngagementChangePayload,
  type TaskEngagementDelta,
  type TaskEngagementEvent,
} from '../taskEngagement'

/** 把内部工作区记录映射为 GraphQL WorkspaceSummary。 */
function toWorkspaceSummary(record: WorkspaceRecord) {
  return {
    id: record.id,
    name: record.name,
    isDefault: record.isDefault,
    ownerId: record.ownerId,
    createdAt: record.createdAt,
    admins: record.admins,
    archivedAt: record.archivedAt,
  }
}

/** 把内部工作区 Agent 策略映射为 GraphQL WorkspaceAgentPolicy。 */
function toGraphQLAgentPolicy(exists: boolean, policy: WorkspaceAgentPolicy) {
  return {
    exists,
    allowedModels: policy.allowedModels,
    defaultModel: policy.defaultModel,
    roleModels: Object.entries(policy.roleModels).map(([role, model]) => ({
      role,
      model: model ?? '',
    })),
    roleMaxSteps: Object.entries(policy.roleMaxSteps).map(([role, maxSteps]) => ({
      role,
      maxSteps: maxSteps ?? 0,
    })),
    disabledRoles: policy.disabledRoles,
    approvedTools: policy.approval.approvedTools,
    perRoleApprovedTools: Object.entries(policy.approval.perRole).map(([role, tools]) => ({
      role,
      tools: tools ?? [],
    })),
    instanceApprovedTools: [...instanceEnvApprovedTools()].sort(),
  }
}

/** 校验任务 Team 输入（模型 provider + Agent 显示名不得与人类重名）。 */
async function assertTaskTeamValid(team: TaskDraft['team'] | null | undefined): Promise<void> {
  if (team === undefined || team === null || !Array.isArray(team)) return
  const humans = await listUsers()
  const normalized = team.map((entry) => ({
    role: entry.role,
    assignee: entry.assignee,
    kind: entry.kind ?? 'human',
    modelId: entry.modelId ?? null,
  }))
  try {
    validateTeamInput(normalized, humans)
  } catch (cause) {
    throw new GraphQLError(cause instanceof Error ? cause.message : String(cause), {
      extensions: { code: 'BAD_USER_INPUT' },
    })
  }
}

/** 把服务层校验错误包装为 GraphQL 错误，保留可读消息。 */
function toGraphQLError(cause: unknown, code = 'BAD_USER_INPUT'): GraphQLError {
  if (cause instanceof GraphQLError) return cause
  return new GraphQLError(cause instanceof Error ? cause.message : String(cause), {
    extensions: { code },
  })
}

interface UsageQueryContext {
  filter: NormalizedUsageFilter
  /** 已按当前用户任务可见性过滤后的账本记录。 */
  records: ModelUsageRecord[]
  projectNames: Map<string, string>
  taskTitles: Map<string, string>
}

/**
 * 读取用量查询上下文：
 * - 校验 TASKS_READ；
 * - 解析时间/字段过滤；
 * - 按 private 任务可见性过滤（已删除任务的历史记录同样不返回）；
 * - 提供项目/任务显示名映射（仅可见记录对应的任务）。
 */
async function loadUsageQueryContext(
  context: GraphQLContext,
  rawFilter: UsageFilter | null | undefined,
): Promise<UsageQueryContext> {
  requirePrincipal(context, 'TASKS_READ')
  try {
    const filter = resolveUsageFilter(rawFilter ?? null)
    const allRecords = await listUsageRecordsResolved(filter)
    const uniqueTaskIds = [
      ...new Set(
        allRecords
          .map((record) => record.taskId)
          .filter((id): id is string => id !== null),
      ),
    ]
    const taskMap = new Map<string, Task>()
    if (uniqueTaskIds.length > 0) {
      const wanted = new Set(uniqueTaskIds)
      const tasks = await readTasks()
      for (const task of tasks) {
        if (wanted.has(task.id)) taskMap.set(task.id, task)
      }
    }
    const records = allRecords.filter((record) => {
      if (record.taskId === null) return true
      const task = taskMap.get(record.taskId)
      return task !== undefined && canViewTask(task, context)
    })
    const taskTitles = new Map<string, string>()
    for (const record of records) {
      if (record.taskId === null) continue
      const task = taskMap.get(record.taskId)
      if (task !== undefined && !taskTitles.has(record.taskId)) {
        taskTitles.set(record.taskId, task.title)
      }
    }
    const org = await getWorkspaceOrg()
    return {
      filter,
      records,
      projectNames: new Map(org.projects.map((project) => [project.id, project.name])),
      taskTitles,
    }
  } catch (cause) {
    throw toGraphQLError(cause, 'BAD_USER_INPUT')
  }
}

function usageRowLabel(query: UsageQueryContext, dimension: UsageDimension, key: string): string {
  if (dimension === 'project') {
    return key.length === 0 ? '未归属项目' : (query.projectNames.get(key) ?? key)
  }
  if (dimension === 'task') {
    return key.length === 0 ? '项目对话' : (query.taskTitles.get(key) ?? key)
  }
  return key.length === 0 ? 'unknown' : key
}

function usageBreakdownRows(query: UsageQueryContext, dimension: UsageDimension) {
  return breakdownUsage(query.records, dimension).map((row) => ({
    key: row.key,
    label: usageRowLabel(query, dimension, row.key),
    bucket: row.bucket,
  }))
}

/** 递增任务卡互动计数并广播变化事件（用于卡片上 Human 点击数的实时刷新）。 */
async function recordTaskEngagementEvent(
  context: GraphQLContext,
  task: Task,
  actorKind: TaskEngagementActorKind,
  delta: TaskEngagementDelta,
  event: TaskEngagementEvent,
): Promise<TaskEngagement> {
  const engagement = await incrementTaskEngagement(task.id, actorKind, delta)
  const payload: TaskEngagementChangePayload = {
    workspaceId: context.workspaceId,
    task,
    engagement,
    actorKind,
    event,
    at: new Date().toISOString(),
  }
  publish(TASK_ENGAGEMENT_CHANGED, payload)
  return engagement
}

/** Agent 自动计数：失败只打印诊断日志，不影响主查询/运行结果。 */
async function trackAgentTaskEngagementSafe(
  context: GraphQLContext,
  task: Task,
  delta: TaskEngagementDelta,
  event: TaskEngagementEvent,
): Promise<TaskEngagement> {
  if (context.agent === null) return getTaskEngagement(task.id)
  try {
    return await recordTaskEngagementEvent(context, task, 'agent', delta, event)
  } catch (cause) {
    console.warn(
      `[task-engagement] Agent 计数写入失败（task ${task.id}）:`,
      cause instanceof Error ? cause.message : String(cause),
    )
    return getTaskEngagement(task.id)
  }
}

function clampUsageLimit(raw: number | null | undefined): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw)) return 20
  return Math.min(200, Math.max(1, Math.trunc(raw)))
}

function clampRunListLimit(raw: number | null | undefined): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw)) return 50
  return Math.min(200, Math.max(1, Math.trunc(raw)))
}

function clampRunListOffset(raw: number | null | undefined): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw)) return 0
  return Math.max(0, Math.trunc(raw))
}

/**
 * 运行记录可见性：真实 taskId 需要任务仍存在且当前主体可见；项目运行 `project:<id>`
 * 需要项目仍在当前工作区组织中。用于列表/详情/Trace/重试的统一权限过滤。
 */
async function isAgentRunVisible(taskId: string, context: GraphQLContext): Promise<boolean> {
  if (taskId.startsWith('project:')) {
    const projectId = taskId.slice('project:'.length)
    const org = await getWorkspaceOrg()
    return org.projects.some((project) => project.id === projectId)
  }
  const task = await getTask(taskId)
  return task !== null && canViewTask(task, context)
}

function clampUsageOffset(raw: number | null | undefined): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw)) return 0
  return Math.max(0, Math.trunc(raw))
}

function toExpertGraphQLError(cause: unknown): GraphQLError {
  if (cause instanceof GraphQLError) return cause
  const message = cause instanceof Error ? cause.message : String(cause)
  let code = 'BAD_USER_INPUT'
  if (/权限|只有工作区所有者或管理员|Agent Token 不能|Agent Token 只能写入/.test(message)) {
    code = 'FORBIDDEN'
  }
  else if (/版本冲突/.test(message)) code = 'CONFLICT'
  return new GraphQLError(message, { extensions: { code } })
}

/** 记忆 / 规则写操作（更新 / 删除 / 启停）仅限当前工作区 Human 成员。 */
async function requireMemoryHumanActor(
  context: GraphQLContext,
): Promise<Extract<MemoryWriteActor, { kind: 'human' }>> {
  if (context.user === null) {
    if (context.agent !== null) {
      throw new GraphQLError('长期记忆管理仅支持 Human 登录用户', {
        extensions: { code: 'FORBIDDEN' },
      })
    }
    throw new GraphQLError('请先登录', { extensions: { code: 'UNAUTHENTICATED' } })
  }
  const role = await resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
  if (role === null) {
    throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
  }
  return {
    kind: 'human',
    userId: context.user.id,
    role,
    auditActor: auditActorFromUser(context.user),
  }
}

/** 创建记忆支持 Human（按权限）与 Agent Token（受控带来源 lesson / background）。 */
async function memoryWriteActorFromContext(context: GraphQLContext): Promise<MemoryWriteActor> {
  if (context.user !== null) return requireMemoryHumanActor(context)
  if (context.agent !== null) {
    return {
      kind: 'agent',
      agentId: context.agent.id,
      name: context.agent.name,
      modelId: context.agent.modelId ?? null,
      auditActor: { id: context.agent.id, name: context.agent.name, kind: 'agent' },
    }
  }
  throw new GraphQLError('请先登录或提供有效的 Agent Token', {
    extensions: { code: 'UNAUTHENTICATED' },
  })
}

function toMemoryProvenanceInput(
  raw:
    | {
        sourceType?: string | null
        sourceTaskId?: string | null
        sourceRunId?: string | null
        sourceActivityId?: string | null
        sourceUri?: string | null
      }
    | null
    | undefined,
): MemoryDraft['provenance'] {
  if (raw === undefined || raw === null) return undefined
  const result: NonNullable<MemoryDraft['provenance']> = {}
  if (raw.sourceType !== undefined && raw.sourceType !== null) {
    result.sourceType = raw.sourceType as NonNullable<MemoryDraft['provenance']>['sourceType']
  }
  if (raw.sourceTaskId !== undefined) result.sourceTaskId = raw.sourceTaskId
  if (raw.sourceRunId !== undefined) result.sourceRunId = raw.sourceRunId
  if (raw.sourceActivityId !== undefined) result.sourceActivityId = raw.sourceActivityId
  if (raw.sourceUri !== undefined) result.sourceUri = raw.sourceUri
  return result
}

/** 按当前主体过滤可见记忆：专家可见性 + 来源 private 任务可见性 + 工作区隔离。 */
async function filterVisibleMemories(
  context: GraphQLContext,
  entries: readonly MemoryEntry[],
): Promise<MemoryEntry[]> {
  const tasks = await readTasks()
  const taskMap = new Map(tasks.map((task) => [task.id, task]))
  const role =
    context.user !== null
      ? await resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
      : null
  const expertCache = new Map<string, Expert | null>()
  const loadExpert = async (id: string): Promise<Expert | null> => {
    if (expertCache.has(id)) return expertCache.get(id) ?? null
    const expert = await getExpertById(id)
    expertCache.set(id, expert)
    return expert
  }
  const visible: MemoryEntry[] = []
  for (const entry of entries) {
    const sourceTaskId = entry.provenance.sourceTaskId
    if (sourceTaskId !== null) {
      const task = taskMap.get(sourceTaskId)
      if (task === undefined || !canViewTask(task, context)) continue
    }
    if (entry.scope === 'expert') {
      if (entry.expertId === null) continue
      const expert = await loadExpert(entry.expertId)
      if (expert === null) continue
      if (context.agent === null) {
        if (role === null) continue
        if (role !== 'owner' && role !== 'admin' && !canUseExpertByRole(expert, role)) continue
      }
    }
    visible.push(entry)
  }
  return visible
}

/** 专家写操作必须是当前工作区的 Human 成员；Agent Token 一律拒绝。 */
async function requireExpertHumanActor(context: GraphQLContext): Promise<ExpertActor> {
  if (context.user === null) {
    if (context.agent !== null) {
      throw new GraphQLError('专家管理仅支持 Human 登录用户', {
        extensions: { code: 'FORBIDDEN' },
      })
    }
    throw new GraphQLError('请先登录', { extensions: { code: 'UNAUTHENTICATED' } })
  }
  const role = await resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
  if (role === null) {
    throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
  }
  return { userId: context.user.id, role, auditActor: auditActorFromUser(context.user) }
}

async function requireExpertReader(
  context: GraphQLContext,
): Promise<{ kind: 'agent' } | { kind: 'human'; role: NonNullable<ExpertActor['role']> }> {
  requirePrincipal(context, 'TASKS_READ')
  if (context.agent !== null) return { kind: 'agent' }
  if (context.user === null) {
    throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
  }
  const role = await resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
  if (role === null) {
    throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
  }
  return { kind: 'human', role }
}

async function currentHumanExpertRole(
  context: GraphQLContext,
): Promise<NonNullable<ExpertActor['role']> | null> {
  if (context.user === null) return null
  return resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
}

/** 解析运行时使用的专家：必须存在、已启用且当前主体有权使用；可选校验预期角色。 */
async function resolveRunExpert(
  context: GraphQLContext,
  raw: string | null | undefined,
  expectedRole?: string,
): Promise<Expert | null> {
  if (raw === undefined || raw === null || raw.trim().length === 0) return null
  const expertId = raw.trim()
  let runActor: ExpertRunActor
  if (context.agent !== null) {
    runActor = { kind: 'agent' }
  } else if (context.user !== null) {
    const role = await resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
    if (role === null) {
      throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
    }
    runActor = { kind: 'human', role }
  } else {
    throw new GraphQLError('请先登录或提供有效的 Agent Token', {
      extensions: { code: 'UNAUTHENTICATED' },
    })
  }
  let expert: Expert
  try {
    expert = await getUsableExpertForRun(expertId, runActor)
  } catch (cause) {
    throw toExpertGraphQLError(cause)
  }
  if (expectedRole !== undefined && expert.baseRole !== expectedRole) {
    throw new GraphQLError(
      `专家「${expert.name}」的基础角色为 ${expert.baseRole}，不能以 ${expectedRole} 运行`,
      { extensions: { code: 'BAD_USER_INPUT' } },
    )
  }
  return expert
}

function toExpertPermissionsInput(
  raw: { editRoles?: string[] | null; useRoles?: string[] | null } | null | undefined,
): ExpertDraft['permissions'] {
  if (raw === undefined || raw === null) return undefined
  const out: NonNullable<ExpertDraft['permissions']> = {}
  if (raw.editRoles !== undefined && raw.editRoles !== null) {
    out.editRoles = raw.editRoles as NonNullable<ExpertDraft['permissions']>['editRoles']
  }
  if (raw.useRoles !== undefined && raw.useRoles !== null) {
    out.useRoles = raw.useRoles as NonNullable<ExpertDraft['permissions']>['useRoles']
  }
  return out
}

export const resolvers = {
  Upload: GraphQLUpload,
  User: {
    isInstanceAdmin: (user: { role?: UserRole | null; isInstanceAdmin?: boolean }) =>
      typeof user.isInstanceAdmin === 'boolean'
        ? user.isInstanceAdmin
        : isInstanceAdminRole(user.role),
  },
  Agent: {
    ownerless: (agent: { ownerless?: boolean }) => agent.ownerless === true,
  },
  AgentRunRecord: {
    policySnapshot: (record: { policySnapshot?: Record<string, unknown> | null }) =>
      record.policySnapshot === undefined || record.policySnapshot === null
        ? null
        : JSON.stringify(record.policySnapshot),
    retriedBy: (record: { runId: string }) => getAgentRunRetriedBy(record.runId),
    retryable: (record: { lifecycleState: Parameters<typeof isAgentRunRetryable>[0]['lifecycleState'] }) =>
      isAgentRunRetryable(record),
  },
  ContextEntry: {
    // 领域层的 'task-note' 映射为合法 GraphQL 枚举值 task_note。
    kind: (entry: { kind: string }) =>
      entry.kind === 'task-note' ? 'task_note' : entry.kind,
  },
  Task: {
    blockers: (task: Task) =>
      typeof task.blockers === 'number' ? task.blockers : blockersForTask(task),
    engagement: (task: Task & { engagement?: TaskEngagement }) =>
      task.engagement ?? getTaskEngagement(task.id),
  },
  Expert: {
    canEdit: async (expert: Expert, _args: unknown, context: GraphQLContext) => {
      const role = await currentHumanExpertRole(context)
      return role !== null && canEditExpertByRole(expert, role)
    },
    canUse: async (expert: Expert, _args: unknown, context: GraphQLContext) => {
      if (context.agent !== null) return expert.enabled
      const role = await currentHumanExpertRole(context)
      return role !== null && canUseExpertByRole(expert, role)
    },
  },
  MemoryEntry: {
    canEdit: async (entry: MemoryEntry, _args: unknown, context: GraphQLContext) => {
      if (context.agent !== null || context.user === null) return false
      const role = await currentHumanExpertRole(context)
      if (role === null) return false
      if (entry.scope === 'workspace') return role === 'owner' || role === 'admin'
      if (entry.expertId === null) return false
      const expert = await getExpertById(entry.expertId)
      return expert !== null && canEditExpertByRole(expert, role)
    },
  },
  Proposal: {
    // 稳定 URI 由当前工作区 + 提案 id 推导，不写入 proposals.json 存储。
    uri: (proposal: Proposal, _args: unknown, context: GraphQLContext) =>
      proposalUri(context.workspaceId, proposal.id),
  },
  ResearchReport: {
    // 旧 Research 报告 / Research 附件共用同一稳定 URI 形式。
    uri: (report: { id: string }, _args: unknown, context: GraphQLContext) =>
      researchUri(context.workspaceId, report.id),
    bodyUrl: (report: { bodyUrl?: string | null }) => report.bodyUrl ?? null,
  },
  Attachment: {
    // 仅 Research 附件（kind=research）带稳定研究 URI；其他附件为 null。
    researchUri: (
      attachment: { id: string; kind: string },
      _args: unknown,
      context: GraphQLContext,
    ) =>
      attachment.kind === 'research'
        ? researchUri(context.workspaceId, attachment.id)
        : null,
  },
  Query: {
    me: (_parent: unknown, _args: unknown, context: GraphQLContext) => context.account,
    users: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const [allUsers, memberIds] = await Promise.all([
        listUsers(),
        getWorkspaceMemberIds(context.workspaceId),
      ])
      return allUsers.filter((user) => memberIds.includes(user.id))
    },
    agents: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requireUser(context)
      const [agents, record, allUsers] = await Promise.all([
        listAgents(),
        getWorkspaceRecord(context.workspaceId),
        listUsers(),
      ])
      const usersById = new Map(allUsers.map((user) => [user.id, user]))
      return agents.map((agent) => {
        const creator = usersById.get(agent.createdBy)
        const ownerless =
          record === null ||
          !record.members.includes(agent.createdBy) ||
          creator === undefined ||
          creator.disabledAt !== null
        return { ...agent, ownerless }
      })
    },
    myWorkspaces: async (
      _parent: unknown,
      args: { includeArchived?: boolean | null },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      const records = await listWorkspacesForUser(user.id, {
        includeArchived: args.includeArchived === true,
      })
      return records.map(toWorkspaceSummary)
    },
    workspaceOrg: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return getWorkspaceOrg()
    },
    tasks: async (_parent: unknown, args: TasksArgs, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      const [tasks, engagementMap] = await Promise.all([
        listTasks(toListQuery(args)),
        readTaskEngagementMap(),
      ])
      return tasks
        .filter((task) => canViewTask(task, context))
        .map((task) => ({
          ...task,
          engagement: engagementMap[task.id] ?? emptyTaskEngagement(),
        }))
    },
    task: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_READ')
      const task = await getTask(args.id)
      if (task === null || !canViewTask(task, context)) return null
      // Agent 获取单个任务卡 = 打开卡片（点击）并查看内容（阅读）；Human 由 UI 显式调用记录 mutation。
      const engagement =
        principal.kind === 'agent'
          ? await trackAgentTaskEngagementSafe(
              context,
              task,
              { clicks: 1, reads: 1 },
              'click+read',
            )
          : await getTaskEngagement(task.id)
      return { ...task, engagement }
    },
    activity: async (_parent: unknown, args: { taskId: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'ACTIVITY_READ')
      const task = await requireVisibleTask(args.taskId, context)
      if (principal.kind === 'agent') {
        await trackAgentTaskEngagementSafe(context, task, { reads: 1 }, 'read')
      }
      return listActivity(args.taskId)
    },
    memoBody: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'ACTIVITY_READ')
      const taskId = await activityTaskId('memo', args.id)
      if (taskId === null) throw new Error('备忘录不存在或已被删除')
      const task = await requireVisibleTask(taskId, context)
      if (principal.kind === 'agent') {
        await trackAgentTaskEngagementSafe(context, task, { reads: 1 }, 'read')
      }
      return readMemoBody(args.id)
    },
    reviewBody: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'ACTIVITY_READ')
      const taskId = await activityTaskId('review', args.id)
      if (taskId === null) throw new Error('评论不存在或已被删除')
      const task = await requireVisibleTask(taskId, context)
      if (principal.kind === 'agent') {
        await trackAgentTaskEngagementSafe(context, task, { reads: 1 }, 'read')
      }
      return readReviewBody(args.id)
    },
    workspace: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return workspaceInfo()
    },
    contextMap: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return rebuildContextMap()
    },
    researchReports: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listResearch()
    },
    researchReport: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const legacy = await getResearch(args.id)
      if (legacy !== null) return legacy
      const researchAttachments = await listAttachments(null, 'research')
      const attachment = researchAttachments.find((item) => item.id === args.id)
      if (attachment === undefined) return null
      return {
        id: attachment.id,
        title: attachment.title || attachment.filename,
        summary: attachment.summary,
        file: `Attachments/${attachment.id}.bin`,
        createdAt: attachment.createdAt,
        bodyUrl: attachment.url,
      }
    },
    researchBody: (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return readResearchBody(args.id)
    },
    stages: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      return listStage()
    },
    stageBody: (_parent: unknown, args: { name: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      return readStage(args.name)
    },
    gitTree: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      return gitTree()
    },
    readme: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      return readReadme()
    },
    attachments: async (
      _parent: unknown,
      args: { projectId?: string | null; kind?: 'general' | 'stage' | 'research' | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listAttachments(args.projectId ?? null, args.kind ?? null)
    },
    proposals: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listProposals(args.projectId ?? null)
    },
    proposal: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return getProposal(args.id)
    },
    agentRoles: (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      return listAgentRoleInfos()
    },
    agentRuns: async (
      _parent: unknown,
      args: { taskId?: string | null; limit?: number | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      if (args.taskId !== undefined && args.taskId !== null) {
        await requireVisibleTask(args.taskId, context)
        return listAgentRunRecords(args.taskId, args.limit ?? 20)
      }
      const records = await listAgentRunRecords(null, 100)
      // 未指定任务时按任务可见性过滤（避免私有任务的运行记录泄露）
      const visibility = new Map<string, boolean>()
      const result = []
      for (const record of records) {
        let visible = visibility.get(record.taskId)
        if (visible === undefined) {
          visible = await isAgentRunVisible(record.taskId, context)
          visibility.set(record.taskId, visible)
        }
        if (visible) result.push(record)
        if (result.length >= Math.min(Math.max(Math.trunc(args.limit ?? 20), 1), 100)) break
      }
      return result
    },
    agentRun: async (
      _parent: unknown,
      args: { runId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const record = await getAgentRunRecord(args.runId)
      if (record === null) return null
      if (!(await isAgentRunVisible(record.taskId, context))) return null
      return record
    },
    agentRunList: async (
      _parent: unknown,
      args: {
        filter?: AgentRunListFilter | null
        limit?: number | null
        offset?: number | null
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      let all: Awaited<ReturnType<typeof listAllAgentRunRecordsFiltered>>
      try {
        all = await listAllAgentRunRecordsFiltered(args.filter ?? {})
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      const visible: typeof all = []
      const visibilityCache = new Map<string, boolean>()
      for (const record of all) {
        let visibleRecord = visibilityCache.get(record.taskId)
        if (visibleRecord === undefined) {
          visibleRecord = await isAgentRunVisible(record.taskId, context)
          visibilityCache.set(record.taskId, visibleRecord)
        }
        if (visibleRecord) visible.push(record)
      }
      const limit = clampRunListLimit(args.limit)
      const offset = clampRunListOffset(args.offset)
      return {
        total: visible.length,
        limit,
        offset,
        records: visible.slice(offset, offset + limit),
      }
    },
    agentRunTrace: async (
      _parent: unknown,
      args: { runId: string; limit?: number | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const record = await getAgentRunRecord(args.runId)
      if (record === null) return null
      if (!(await isAgentRunVisible(record.taskId, context))) return null
      return getAgentRunTrace(args.runId, { limit: args.limit ?? null })
    },
    // —— 持久化专家 / 助手 ——
    experts: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const reader = await requireExpertReader(context)
      if (reader.kind === 'agent') return readAllExperts()
      return listExpertsForRole(reader.role)
    },
    expert: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const reader = await requireExpertReader(context)
      if (reader.kind === 'agent') return getExpertById(args.id)
      return getExpertForRole(args.id, reader.role)
    },
    expertTemplates: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      await requireExpertReader(context)
      return listExpertTemplates()
    },
    checkExpertModel: async (
      _parent: unknown,
      args: { model: string },
      context: GraphQLContext,
    ) => {
      await requireExpertReader(context)
      try {
        return await checkExpertModelAvailability(args.model)
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    memories: async (
      _parent: unknown,
      args: {
        filter?: {
          scope?: string | null
          expertId?: string | null
          kind?: string | null
          enabled?: boolean | null
          search?: string | null
          limit?: number | null
        } | null
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      if (context.user === null && context.agent === null) return []
      if (context.user !== null) {
        const role = await resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
        if (role === null) return []
      }
      const all = await readAllMemoryEntries()
      const visible = await filterVisibleMemories(context, all)
      const filter = args.filter ?? {}
      const base = filterMemoryEntries(visible, {
        scope: (filter.scope ?? null) as MemoryScope | null,
        expertId: filter.expertId,
        kind: (filter.kind ?? null) as MemoryKind | null,
        enabled: filter.enabled ?? null,
      })
      const limit =
        filter.limit !== undefined && filter.limit !== null && Number.isFinite(filter.limit)
          ? Math.max(1, Math.min(500, Math.trunc(filter.limit)))
          : 200
      const search = typeof filter.search === 'string' ? filter.search.trim() : ''
      if (search.length > 0) {
        return searchMemoryEntries(base, search, { includeDisabled: true, limit })
      }
      return [...base]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
        .slice(0, limit)
    },
    memory: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      if (context.user === null && context.agent === null) return null
      const raw = await getMemoryById(args.id)
      if (raw === null) return null
      const visible = await filterVisibleMemories(context, [raw])
      return visible[0] ?? null
    },
    // —— 实例管理（实例所有者 / 实例管理员） ——
    instanceOverview: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requireInstanceAdmin(context)
      return getInstanceOverview()
    },
    instanceUsers: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requireInstanceAdmin(context)
      return getInstanceUsers()
    },
    instanceWorkspaces: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requireInstanceAdmin(context)
      return getInstanceWorkspaces()
    },
    instanceAgentTokens: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requireInstanceAdmin(context)
      return getInstanceAgentTokens()
    },
    instanceAuditLog: async (
      _parent: unknown,
      args: {
        action?: string | null
        workspaceId?: string | null
        targetId?: string | null
        limit?: number | null
        offset?: number | null
      },
      context: GraphQLContext,
    ) => {
      requireInstanceAdmin(context)
      return getInstanceAuditLog({
        action: args.action ?? null,
        workspaceId: args.workspaceId ?? null,
        targetId: args.targetId ?? null,
        limit: args.limit ?? null,
        offset: args.offset ?? null,
      })
    },
    instanceSettings: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requireInstanceAdmin(context)
      return getInstanceSettings()
    },
    // —— 工作区 Agent 策略 / 看板 / 审计 ——
    workspaceAgentPolicy: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      await requireWorkspaceAdminView(context)
      const state = await getWorkspaceAgentPolicyState()
      return toGraphQLAgentPolicy(state.exists, state.policy)
    },
    workspaceAgentStats: async (
      _parent: unknown,
      args: { days?: number | null },
      context: GraphQLContext,
    ) => {
      await requireWorkspaceAdminView(context)
      const [stats, recentRuns] = await Promise.all([
        getWorkspaceAgentStats({ days: args.days ?? null }),
        listAgentRunRecords(null, 20),
      ])
      return { ...stats, recentRuns }
    },
    workspaceAuditLog: async (
      _parent: unknown,
      args: { action?: string | null; limit?: number | null; offset?: number | null },
      context: GraphQLContext,
    ) => {
      await requireWorkspaceAdminView(context)
      return listAuditEvents({
        action: args.action ?? null,
        workspaceId: context.workspaceId,
        limit: args.limit ?? null,
        offset: args.offset ?? null,
      })
    },
    // —— 模型调用用量账本（Usage Ledger） ——
    usageSummary: async (
      _parent: unknown,
      args: { filter?: UsageFilter | null },
      context: GraphQLContext,
    ) => {
      const query = await loadUsageQueryContext(context, args.filter ?? null)
      return {
        totals: summarizeUsage(query.records),
        byProject: usageBreakdownRows(query, 'project'),
        byTask: usageBreakdownRows(query, 'task'),
        byRole: usageBreakdownRows(query, 'role'),
        byModel: usageBreakdownRows(query, 'model'),
        byProvider: usageBreakdownRows(query, 'provider'),
      }
    },
    usageBreakdown: async (
      _parent: unknown,
      args: { filter?: UsageFilter | null; dimension: UsageDimension },
      context: GraphQLContext,
    ) => {
      const query = await loadUsageQueryContext(context, args.filter ?? null)
      return usageBreakdownRows(query, args.dimension)
    },
    usageSeries: async (
      _parent: unknown,
      args: { filter?: UsageFilter | null },
      context: GraphQLContext,
    ) => {
      const query = await loadUsageQueryContext(context, args.filter ?? null)
      return {
        points: buildUsageSeries(query.records, query.filter.fromMs, query.filter.toMs),
      }
    },
    usageCalls: async (
      _parent: unknown,
      args: { filter?: UsageFilter | null; limit?: number | null; offset?: number | null },
      context: GraphQLContext,
    ) => {
      const query = await loadUsageQueryContext(context, args.filter ?? null)
      const limit = clampUsageLimit(args.limit)
      const offset = clampUsageOffset(args.offset)
      return {
        total: query.records.length,
        limit,
        offset,
        records: query.records.slice(offset, offset + limit),
      }
    },
    exportUsageCsv: async (
      _parent: unknown,
      args: { filter?: UsageFilter | null },
      context: GraphQLContext,
    ) => {
      const query = await loadUsageQueryContext(context, args.filter ?? null)
      return formatUsageCsv(query.records, {
        projectName: (projectId) => query.projectNames.get(projectId) ?? projectId,
        taskTitle: (taskId) => query.taskTitles.get(taskId) ?? taskId,
      })
    },
    usageMeta: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      try {
        const meta = await getUsageLedgerMeta()
        return {
          pricingVersion: meta.pricingVersion,
          pricingConfigured: meta.pricingConfigured,
          currency: meta.currency,
          retentionDays: meta.retentionDays,
          maxRecords: meta.maxRecords,
        }
      } catch (cause) {
        throw toGraphQLError(cause, 'INTERNAL_SERVER_ERROR')
      }
    },
  },
  Mutation: {
    register: async (
      _parent: unknown,
      args: { input: { username: string; password: string; name?: string | null } },
      context: GraphQLContext,
    ) => {
      const { res } = requireHttp(context)
      const user = await register(args.input, res)
      const settings = await getInstanceSettings()
      if (settings.autoJoinDefaultWorkspace) await joinDefaultWorkspace(user.id)
      await appendAuditEvent({
        actor: auditActorFromUser(user),
        action: 'user.registered',
        targetType: 'user',
        targetId: user.id,
        detail: `注册账号 ${user.username}`,
      })
      return { user }
    },
    login: async (
      _parent: unknown,
      args: { input: { username: string; password: string } },
      context: GraphQLContext,
    ) => {
      const { res } = requireHttp(context)
      const user = await login(args.input, res)
      const settings = await getInstanceSettings()
      if (settings.autoJoinDefaultWorkspace) await joinDefaultWorkspace(user.id)
      return { user }
    },
    logout: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const { req, res } = requireHttp(context)
      return logout(req, res)
    },
    createAgentToken: async (
      _parent: unknown,
      args: {
        input: {
          name: string
          modelId?: string | null
          description?: string | null
          scopes?: string[] | null
        }
      },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const record = await getWorkspaceRecord(context.workspaceId)
      if (!record || !canManageWorkspace(record, account.id)) {
        throw new GraphQLError('只有工作区所有者或管理员可以创建 Agent Token', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      const payload = await createAgentToken(args.input, account.id)
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'agent_token.created',
        targetType: 'agent_token',
        targetId: payload.agent.id,
        workspaceId: context.workspaceId,
        detail: `name=${payload.agent.name}; scopes=${payload.agent.scopes.join(',')}`,
      })
      return { ...payload, agent: { ...payload.agent, ownerless: false } }
    },
    revokeAgentToken: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const record = await getWorkspaceRecord(context.workspaceId)
      const canManage = record !== null && canManageWorkspace(record, account.id)
      if (!canManage && !isInstanceAdminRole(account.role)) {
        throw new GraphQLError('只有工作区所有者、管理员或实例管理员可以吊销 Agent Token', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      const revoked = await revokeAgentToken(args.id)
      if (revoked) {
        await appendAuditEvent({
          actor: auditActorFromUser(account),
          action: 'agent_token.revoked',
          targetType: 'agent_token',
          targetId: args.id,
          workspaceId: context.workspaceId,
          detail: canManage ? '工作区管理者吊销 Agent Token' : '实例管理员应急吊销 Agent Token',
        })
      }
      return revoked
    },
    createTask: async (
      _parent: unknown,
      args: { input: TaskDraft },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      await assertTaskTeamValid(args.input.team)
      const task = await createTask(
        {
          ...args.input,
          // Agent 创建的任务默认工作区可见，避免 reporterId 为空导致创建者不可见。
          visibility: args.input.visibility ?? 'workspace',
        },
        context.user?.id ?? null,
      )
      await publishTaskChange('CREATED', task)
      return task
    },
    updateTask: async (
      _parent: unknown,
      args: { input: UpdateTaskInput },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      await assertTaskTeamValid(patch.team)
      const previous = await requireVisibleTask(id, context)
      const task = await updateTask(id, patch, { expectedVersion: expectedVersion ?? undefined })
      if (previous.status !== task.status) {
        await emitTaskStatusChange({
          task,
          from: previous.status,
          to: task.status,
          reason: 'update',
          actor: {
            id: principal.id,
            kind: principal.kind,
            name: context.actor.name || principal.id,
          },
        })
      }
      if (task.status === 'completed' && previous.status !== 'completed') {
        await appendDoneForTaskSafe(task, {
          actor: context.actor,
          createdBy: principal.id,
          auditActor:
            context.user !== null
              ? auditActorFromUser(context.user)
              : { id: principal.id, name: context.actor.name || principal.id, kind: 'agent' },
        })
      }
      await publishTaskChange('UPDATED', task)
      return task
    },
    claimTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const previous = await requireVisibleTask(args.id, context)
      const task = await claimTask(args.id, principal.id)
      if (previous.status !== task.status) {
        await emitTaskStatusChange({
          task,
          from: previous.status,
          to: task.status,
          reason: 'claim',
          actor: {
            id: principal.id,
            kind: principal.kind,
            name: context.actor.name || principal.id,
          },
        })
      }
      // Agent 接收 / 认领任务时：除自动进入进行中外，再写入一条「接收信息」提交记录。
      const isNewClaim =
        previous.claimedBy !== task.claimedBy || previous.claimedAt !== task.claimedAt
      if (principal.kind === 'agent' && isNewClaim) {
        await createSubmission({
          taskId: task.id,
          actor: context.actor,
          hash: '',
          machine: `Agent ${context.actor.name || principal.id}${context.actor.modelId ? ` · ${context.actor.modelId}` : ''}`,
          note: `接收任务「${task.title}」并开始处理（状态 ${previous.status} → ${task.status}）`,
        })
        await publishActivityChange('SUBMISSION_CREATED', task.id)
      }
      await publishTaskChange('CLAIMED', task)
      return task
    },
    recordTaskClick: async (
      _parent: unknown,
      args: { taskId: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_READ')
      const task = await requireVisibleTask(args.taskId, context)
      return recordTaskEngagementEvent(context, task, principal.kind, { clicks: 1 }, 'click')
    },
    recordTaskRead: async (
      _parent: unknown,
      args: { taskId: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_READ')
      const task = await requireVisibleTask(args.taskId, context)
      return recordTaskEngagementEvent(context, task, principal.kind, { reads: 1 }, 'read')
    },
    releaseTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      await requireVisibleTask(args.id, context)
      const task = await releaseTask(args.id, principal.id)
      await publishTaskChange('RELEASED', task)
      return task
    },
    deleteTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const snapshot = await getTask(args.id)
      if (snapshot !== null) {
        if (!canViewTask(snapshot, context)) {
          throw new GraphQLError('任务不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
        }
        await deleteTask(args.id)
        await publishTaskChange('DELETED', snapshot)
      } else {
        await deleteTask(args.id)
      }
      return true
    },
    createMemo: async (
      _parent: unknown,
      args: { input: { taskId: string; title: string; body: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      await requireVisibleTask(args.input.taskId, context)
      const memo = await createMemo({ ...args.input, actor: context.actor })
      await publishActivityChange('MEMO_CREATED', memo.taskId)
      return memo
    },
    updateMemo: async (
      _parent: unknown,
      args: { input: { id: string; title: string; body: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const taskId = await activityTaskId('memo', args.input.id)
      if (taskId === null) throw new Error('备忘录不存在或已被删除')
      await requireVisibleTask(taskId, context)
      const memo = await updateMemo(args.input)
      await publishActivityChange('MEMO_UPDATED', memo.taskId)
      return memo
    },
    createSubmission: async (
      _parent: unknown,
      args: { input: { taskId: string; hash: string; machine: string; note: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      await requireVisibleTask(args.input.taskId, context)
      const submission = await createSubmission({ ...args.input, actor: context.actor })
      await publishActivityChange('SUBMISSION_CREATED', submission.taskId)
      return submission
    },
    createReview: async (
      _parent: unknown,
      args: {
        input: { taskId: string; body: string; kind: 'short' | 'detail'; rating: number }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      await requireVisibleTask(args.input.taskId, context)
      const review = await createReview({ ...args.input, actor: context.actor })
      await publishActivityChange('REVIEW_CREATED', review.taskId)
      return review
    },
    deleteActivity: async (
      _parent: unknown,
      args: { kind: 'memo' | 'submission' | 'review'; id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const ownerTaskId = await activityTaskId(args.kind, args.id)
      if (ownerTaskId === null) throw new Error('协作记录不存在或已被删除')
      await requireVisibleTask(ownerTaskId, context)
      const taskId = await deleteActivity(args.kind, args.id)
      await publishActivityChange('ACTIVITY_DELETED', taskId)
      return true
    },
    createWorkspace: async (
      _parent: unknown,
      args: { input: { name: string } },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const record = await createWorkspace(args.input, account.id)
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'workspace.created',
        targetType: 'workspace',
        targetId: record.id,
        workspaceId: record.id,
        detail: `name=${record.name}`,
      })
      return toWorkspaceSummary(record)
    },
    addWorkspaceMember: async (
      _parent: unknown,
      args: { workspaceId: string; username: string },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const target = await findUserByUsername(args.username)
      const record = await addMemberByUsername(args.workspaceId, account.id, target?.id ?? null)
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'workspace.member_added',
        targetType: 'workspace_member',
        targetId: target?.id ?? args.username,
        workspaceId: args.workspaceId,
        detail: `添加成员 ${args.username}`,
      })
      return toWorkspaceSummary(record)
    },
    updateWorkspaceMemberRole: async (
      _parent: unknown,
      args: { workspaceId: string; userId: string; role: 'admin' | 'member' },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const record = await updateWorkspaceMemberRole(
        args.workspaceId,
        account.id,
        args.userId,
        args.role,
      )
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'workspace.member_role_changed',
        targetType: 'workspace_member',
        targetId: args.userId,
        workspaceId: args.workspaceId,
        detail: `成员角色设置为 ${args.role}`,
      })
      return toWorkspaceSummary(record)
    },
    removeWorkspaceMember: async (
      _parent: unknown,
      args: { workspaceId: string; userId: string },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const record = await removeWorkspaceMember(args.workspaceId, account.id, args.userId)
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'workspace.member_removed',
        targetType: 'workspace_member',
        targetId: args.userId,
        workspaceId: args.workspaceId,
        detail: `移除成员 ${args.userId}`,
      })
      return toWorkspaceSummary(record)
    },
    transferWorkspaceOwnership: async (
      _parent: unknown,
      args: { workspaceId: string; newOwnerId: string },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const record = await transferWorkspaceOwnership(
        args.workspaceId,
        account.id,
        args.newOwnerId,
      )
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'workspace.ownership_transferred',
        targetType: 'workspace',
        targetId: args.workspaceId,
        workspaceId: args.workspaceId,
        detail: `所有权转让给 ${args.newOwnerId}`,
      })
      return toWorkspaceSummary(record)
    },
    archiveWorkspace: async (
      _parent: unknown,
      args: { workspaceId: string },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const record = await setWorkspaceArchived(
        args.workspaceId,
        { id: account.id, isInstanceAdmin: isInstanceAdminRole(account.role) },
        true,
      )
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'workspace.archived',
        targetType: 'workspace',
        targetId: args.workspaceId,
        workspaceId: args.workspaceId,
        detail: `归档工作区 ${record.name}`,
      })
      return toWorkspaceSummary(record)
    },
    restoreWorkspace: async (
      _parent: unknown,
      args: { workspaceId: string },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const record = await setWorkspaceArchived(
        args.workspaceId,
        { id: account.id, isInstanceAdmin: isInstanceAdminRole(account.role) },
        false,
      )
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'workspace.restored',
        targetType: 'workspace',
        targetId: args.workspaceId,
        workspaceId: args.workspaceId,
        detail: `恢复工作区 ${record.name}`,
      })
      return toWorkspaceSummary(record)
    },
    // —— 实例管理变更 ——
    setUserRole: async (
      _parent: unknown,
      args: { userId: string; role: UserRole },
      context: GraphQLContext,
    ) => {
      const account = requireInstanceOwner(context)
      try {
        return await updateUserRole(account, args.userId, args.role)
      } catch (cause) {
        throw toGraphQLError(cause)
      }
    },
    setUserDisabled: async (
      _parent: unknown,
      args: { userId: string; disabled: boolean },
      context: GraphQLContext,
    ) => {
      const account = requireInstanceAdmin(context)
      try {
        return await setUserDisabled(account, args.userId, args.disabled)
      } catch (cause) {
        throw toGraphQLError(cause, 'FORBIDDEN')
      }
    },
    forceLogoutUser: async (
      _parent: unknown,
      args: { userId: string },
      context: GraphQLContext,
    ) => {
      const account = requireInstanceAdmin(context)
      try {
        return await forceLogoutUser(account, args.userId)
      } catch (cause) {
        throw toGraphQLError(cause, 'FORBIDDEN')
      }
    },
    resetUserPassword: async (
      _parent: unknown,
      args: { userId: string },
      context: GraphQLContext,
    ) => {
      const account = requireInstanceAdmin(context)
      try {
        const result = await resetUserPassword(account, args.userId)
        return result.temporaryPassword
      } catch (cause) {
        throw toGraphQLError(cause, 'FORBIDDEN')
      }
    },
    revokeAgentTokenAsAdmin: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const account = requireInstanceAdmin(context)
      try {
        return await revokeInstanceAgentToken(account, args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'FORBIDDEN')
      }
    },
    updateInstanceSettings: async (
      _parent: unknown,
      args: {
        input: { registration?: RegistrationMode | null; autoJoinDefaultWorkspace?: boolean | null }
      },
      context: GraphQLContext,
    ) => {
      const account = requireInstanceOwner(context)
      try {
        return await updateInstanceSettings(
          {
            registration: args.input.registration ?? null,
            autoJoinDefaultWorkspace: args.input.autoJoinDefaultWorkspace ?? null,
          },
          account,
        )
      } catch (cause) {
        throw toGraphQLError(cause)
      }
    },
    updateWorkspaceAgentPolicy: async (
      _parent: unknown,
      args: {
        input: {
          allowedModels?: string[] | null
          defaultModel?: string | null
          roleModels?: Array<{ role: string; model: string }> | null
          roleMaxSteps?: Array<{ role: string; maxSteps: number }> | null
          disabledRoles?: string[] | null
          approvedTools?: string[] | null
          perRoleApprovedTools?: Array<{ role: string; tools: string[] }> | null
        }
      },
      context: GraphQLContext,
    ) => {
      const account = await requireWorkspaceManager(context)
      const raw = args.input
      const input: WorkspaceAgentPolicyInput = {}
      if (raw.allowedModels !== undefined) input.allowedModels = raw.allowedModels
      if (raw.defaultModel !== undefined) input.defaultModel = raw.defaultModel
      if (raw.roleModels !== undefined) input.roleModels = raw.roleModels
      if (raw.roleMaxSteps !== undefined) input.roleMaxSteps = raw.roleMaxSteps
      if (raw.disabledRoles !== undefined) input.disabledRoles = raw.disabledRoles
      if (raw.approvedTools !== undefined) input.approvedTools = raw.approvedTools
      if (raw.perRoleApprovedTools !== undefined) {
        input.perRoleApprovedTools = raw.perRoleApprovedTools
      }
      try {
        const policy = await updateWorkspaceAgentPolicy(account, input)
        return toGraphQLAgentPolicy(true, policy)
      } catch (cause) {
        throw toGraphQLError(cause)
      }
    },
    createExpert: async (
      _parent: unknown,
      args: { input: Record<string, unknown> },
      context: GraphQLContext,
    ) => {
      const actor = await requireExpertHumanActor(context)
      const raw = args.input as {
        name: string
        avatar?: string | null
        description?: string | null
        job: string
        baseRole: string
        model?: string | null
        effort?: string | null
        tools?: string[] | null
        approvalPolicy?: 'inherit' | 'deny_high_risk' | null
        skills?: string[] | null
        defaultProjectId?: string | null
        defaultWorkdir?: string | null
        permissions?: { editRoles?: string[] | null; useRoles?: string[] | null } | null
        canCallExpertIds?: string[] | null
        enabled?: boolean | null
        templateId?: string | null
      }
      const draft: ExpertDraft = {
        name: raw.name,
        avatar: raw.avatar ?? undefined,
        description: raw.description ?? undefined,
        job: raw.job,
        baseRole: raw.baseRole as ExpertDraft['baseRole'],
        model: raw.model ?? null,
        effort: raw.effort ?? null,
        tools: raw.tools ?? undefined,
        approvalPolicy: raw.approvalPolicy ?? undefined,
        skills: raw.skills ?? undefined,
        defaultProjectId: raw.defaultProjectId ?? null,
        defaultWorkdir: raw.defaultWorkdir ?? null,
        permissions: toExpertPermissionsInput(raw.permissions),
        canCallExpertIds: raw.canCallExpertIds ?? undefined,
        enabled: raw.enabled ?? undefined,
        templateId: raw.templateId ?? null,
      }
      try {
        return await createExpert(draft, actor, context.workspaceId)
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    updateExpert: async (
      _parent: unknown,
      args: { input: Record<string, unknown> },
      context: GraphQLContext,
    ) => {
      const actor = await requireExpertHumanActor(context)
      const raw = args.input as {
        id: string
        expectedVersion?: number | null
        name?: string | null
        avatar?: string | null
        description?: string | null
        job?: string | null
        baseRole?: string | null
        model?: string | null
        effort?: string | null
        tools?: string[] | null
        approvalPolicy?: 'inherit' | 'deny_high_risk' | null
        skills?: string[] | null
        defaultProjectId?: string | null
        defaultWorkdir?: string | null
        permissions?: { editRoles?: string[] | null; useRoles?: string[] | null } | null
        canCallExpertIds?: string[] | null
        enabled?: boolean | null
        templateId?: string | null
      }
      const patch: ExpertPatch = {}
      if (raw.name !== undefined) patch.name = raw.name ?? undefined
      if (raw.avatar !== undefined) patch.avatar = raw.avatar ?? undefined
      if (raw.description !== undefined) patch.description = raw.description ?? undefined
      if (raw.job !== undefined) patch.job = raw.job ?? undefined
      if (raw.baseRole !== undefined) {
        patch.baseRole = (raw.baseRole ?? undefined) as ExpertDraft['baseRole'] | undefined
      }
      if (raw.model !== undefined) patch.model = raw.model
      if (raw.effort !== undefined) patch.effort = raw.effort
      if (raw.tools !== undefined) patch.tools = raw.tools ?? undefined
      if (raw.approvalPolicy !== undefined) {
        patch.approvalPolicy = raw.approvalPolicy ?? undefined
      }
      if (raw.skills !== undefined) patch.skills = raw.skills ?? undefined
      if (raw.defaultProjectId !== undefined) patch.defaultProjectId = raw.defaultProjectId
      if (raw.defaultWorkdir !== undefined) patch.defaultWorkdir = raw.defaultWorkdir
      if (raw.permissions !== undefined) {
        patch.permissions = toExpertPermissionsInput(raw.permissions)
      }
      if (raw.canCallExpertIds !== undefined) {
        patch.canCallExpertIds = raw.canCallExpertIds ?? undefined
      }
      if (raw.enabled !== undefined) patch.enabled = raw.enabled ?? undefined
      if (raw.templateId !== undefined) patch.templateId = raw.templateId
      const expectedVersion =
        raw.expectedVersion !== undefined && raw.expectedVersion !== null
          ? raw.expectedVersion
          : undefined
      try {
        return await updateExpert(raw.id, patch, actor, context.workspaceId, { expectedVersion })
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    setExpertEnabled: async (
      _parent: unknown,
      args: { id: string; enabled: boolean; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const actor = await requireExpertHumanActor(context)
      try {
        return await setExpertEnabled(args.id, args.enabled, actor, context.workspaceId, {
          expectedVersion:
            args.expectedVersion !== undefined && args.expectedVersion !== null
              ? args.expectedVersion
              : undefined,
        })
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    deleteExpert: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const actor = await requireExpertHumanActor(context)
      try {
        await deleteExpert(args.id, actor, context.workspaceId)
        return true
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    addExpertFromTemplate: async (
      _parent: unknown,
      args: {
        input: {
          templateId: string
          name?: string | null
          avatar?: string | null
          description?: string | null
          model?: string | null
          effort?: string | null
          enabled?: boolean | null
        }
      },
      context: GraphQLContext,
    ) => {
      const actor = await requireExpertHumanActor(context)
      const overrides: Parameters<typeof addExpertFromTemplate>[1] = {}
      if (args.input.name !== undefined && args.input.name !== null) {
        overrides.name = args.input.name
      }
      if (args.input.avatar !== undefined && args.input.avatar !== null) {
        overrides.avatar = args.input.avatar
      }
      if (args.input.description !== undefined && args.input.description !== null) {
        overrides.description = args.input.description
      }
      if (args.input.model !== undefined) overrides.model = args.input.model
      if (args.input.effort !== undefined) overrides.effort = args.input.effort
      if (args.input.enabled !== undefined && args.input.enabled !== null) {
        overrides.enabled = args.input.enabled
      }
      try {
        return await addExpertFromTemplate(args.input.templateId, overrides, actor, context.workspaceId)
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    createMemory: async (
      _parent: unknown,
      args: {
        input: {
          scope: string
          expertId?: string | null
          kind: string
          content: string
          enabled?: boolean | null
          alwaysInject?: boolean | null
          provenance?: {
            sourceType?: string | null
            sourceTaskId?: string | null
            sourceRunId?: string | null
            sourceActivityId?: string | null
            sourceUri?: string | null
          } | null
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const actor = await memoryWriteActorFromContext(context)
      const raw = args.input
      try {
        return await createMemory(
          {
            scope: raw.scope as MemoryScope,
            expertId: raw.expertId ?? null,
            kind: raw.kind as MemoryKind,
            content: raw.content,
            enabled: raw.enabled ?? undefined,
            alwaysInject: raw.alwaysInject ?? undefined,
            provenance: toMemoryProvenanceInput(raw.provenance),
          },
          actor,
        )
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    rememberMemory: async (
      _parent: unknown,
      args: {
        input: {
          scope: string
          expertId?: string | null
          kind?: string | null
          content: string
          alwaysInject?: boolean | null
          provenance?: {
            sourceType?: string | null
            sourceTaskId?: string | null
            sourceRunId?: string | null
            sourceActivityId?: string | null
            sourceUri?: string | null
          } | null
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const actor = await memoryWriteActorFromContext(context)
      const raw = args.input
      try {
        return await createMemory(
          {
            scope: raw.scope as MemoryScope,
            expertId: raw.expertId ?? null,
            kind: (raw.kind ?? 'lesson') as MemoryKind,
            content: raw.content,
            enabled: true,
            alwaysInject: raw.alwaysInject ?? undefined,
            provenance: toMemoryProvenanceInput(raw.provenance),
          },
          actor,
        )
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    updateMemory: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          expectedVersion?: number | null
          content?: string | null
          kind?: string | null
          enabled?: boolean | null
          alwaysInject?: boolean | null
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const actor = await requireMemoryHumanActor(context)
      const raw = args.input
      const patch: {
        content?: string
        kind?: MemoryKind
        enabled?: boolean
        alwaysInject?: boolean
      } = {}
      if (raw.content !== undefined && raw.content !== null) patch.content = raw.content
      if (raw.kind !== undefined && raw.kind !== null) patch.kind = raw.kind as MemoryKind
      if (raw.enabled !== undefined && raw.enabled !== null) patch.enabled = raw.enabled
      if (raw.alwaysInject !== undefined && raw.alwaysInject !== null) {
        patch.alwaysInject = raw.alwaysInject
      }
      try {
        return await updateMemory(raw.id, patch, actor, {
          expectedVersion:
            raw.expectedVersion !== undefined && raw.expectedVersion !== null
              ? raw.expectedVersion
              : undefined,
        })
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    setMemoryEnabled: async (
      _parent: unknown,
      args: { id: string; enabled: boolean; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const actor = await requireMemoryHumanActor(context)
      try {
        return await setMemoryEnabled(args.id, args.enabled, actor, {
          expectedVersion:
            args.expectedVersion !== undefined && args.expectedVersion !== null
              ? args.expectedVersion
              : undefined,
        })
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    deleteMemory: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const actor = await requireMemoryHumanActor(context)
      try {
        await deleteMemory(args.id, actor)
        return true
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    createArea: async (
      _parent: unknown,
      args: { name: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const area = await createArea(args.name)
      await publishWorkspaceOrgChange()
      return area
    },
    createProject: async (
      _parent: unknown,
      args: { input: { name: string; areaId?: string | null; description?: string | null } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const project = await createProject(args.input)
      await publishWorkspaceOrgChange()
      return project
    },
    updateProjectOverview: async (
      _parent: unknown,
      args: { projectId: string; overview: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const project = await updateProjectOverview(args.projectId, args.overview)
      await publishWorkspaceOrgChange()
      return project
    },
    createProposal: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          title: string
          goal?: string | null
          status?: ProposalStatus | null
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      return createProposal(args.input)
    },
    updateProposal: async (
      _parent: unknown,
      args: { input: ProposalPatch & { id: string; expectedVersion?: number | null } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      return updateProposal(id, patch, { expectedVersion: expectedVersion ?? undefined })
    },
    deleteProposal: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      await deleteProposal(args.id)
      return true
    },
    createResearch: (
      _parent: unknown,
      args: { input: { title: string; body: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      return createResearch(args.input)
    },
    uploadAttachment: async (
      _parent: unknown,
      args: {
        projectId: string
        file: Promise<UploadedFile>
        kind?: 'general' | 'stage' | 'research' | null
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const file = await args.file
      return saveAttachment(
        args.projectId,
        file,
        context.actor.name || principal.id,
        args.kind ?? 'general',
      )
    },
    deleteAttachment: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      await deleteAttachment(args.id)
      return true
    },
    runPlanAgent: async (
      _parent: unknown,
      args: {
        input: {
          taskId: string
          extraInstructions?: string | null
          expertId?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireVisibleTask(args.input.taskId, context)
      if (principal.kind === 'agent') {
        await trackAgentTaskEngagementSafe(context, task, { reads: 1 }, 'read')
      }
      const expert = await resolveRunExpert(context, args.input.expertId, 'plan')
      const result = await runPlanAgent({
        taskId: task.id,
        extraInstructions: args.input.extraInstructions ?? null,
        expertId: expert?.id ?? null,
      })
      if (result.memo !== null) await publishActivityChange('MEMO_CREATED', task.id)
      return result
    },
    runAgent: async (
      _parent: unknown,
      args: {
        input: {
          taskId?: string | null
          projectId?: string | null
          role: string
          extraInstructions?: string | null
          expertId?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const taskId =
        args.input.taskId !== undefined && args.input.taskId !== null && args.input.taskId.trim().length > 0
          ? args.input.taskId.trim()
          : null
      const projectId =
        args.input.projectId !== undefined && args.input.projectId !== null && args.input.projectId.trim().length > 0
          ? args.input.projectId.trim()
          : null
      if (taskId === null && projectId === null) {
        throw new GraphQLError('请提供 taskId 或 projectId', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const task = taskId !== null ? await requireVisibleTask(taskId, context) : null
      if (task === null && projectId !== null) await requireVisibleProject(projectId)
      const role = args.input.role.trim().toLowerCase()
      if (!isAgentRole(role)) {
        throw new GraphQLError(`未知 Agent 角色：${role}（可用：plan / coding / test / reviewer / research）`, {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const expert = await resolveRunExpert(context, args.input.expertId, role)
      if (principal.kind === 'agent' && task !== null) {
        await trackAgentTaskEngagementSafe(context, task, { reads: 1 }, 'read')
      }
      const result = await runAgent({
        taskId: task?.id ?? null,
        projectId: task === null ? projectId : null,
        role,
        extraInstructions: args.input.extraInstructions ?? null,
        expertId: expert?.id ?? null,
      })
      if (task !== null) {
        if (result.memo !== null) await publishActivityChange('MEMO_CREATED', task.id)
        if (result.submission !== null) {
          await publishActivityChange('SUBMISSION_CREATED', task.id)
        }
        if (result.review !== null) await publishActivityChange('REVIEW_CREATED', task.id)
      }
      return result
    },
    runTeamPipeline: async (
      _parent: unknown,
      args: {
        input: {
          taskId?: string | null
          projectId?: string | null
          roles?: string[] | null
          extraInstructions?: string | null
          expertId?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const taskId =
        args.input.taskId !== undefined && args.input.taskId !== null && args.input.taskId.trim().length > 0
          ? args.input.taskId.trim()
          : null
      const projectId =
        args.input.projectId !== undefined && args.input.projectId !== null && args.input.projectId.trim().length > 0
          ? args.input.projectId.trim()
          : null
      if (taskId === null && projectId === null) {
        throw new GraphQLError('请提供 taskId 或 projectId', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const task = taskId !== null ? await requireVisibleTask(taskId, context) : null
      if (task === null && projectId !== null) await requireVisibleProject(projectId)
      let roles: AgentRole[] | undefined
      if (args.input.roles !== undefined && args.input.roles !== null && args.input.roles.length > 0) {
        const parsed: AgentRole[] = []
        for (const raw of args.input.roles) {
          const role = raw.trim().toLowerCase()
          if (!isAgentRole(role)) {
            throw new GraphQLError(
              `未知 Agent 角色：${role}（可用：plan / coding / test / reviewer / research）`,
              { extensions: { code: 'BAD_USER_INPUT' } },
            )
          }
          parsed.push(role)
        }
        roles = parsed
      }
      const expert = await resolveRunExpert(context, args.input.expertId)
      if (
        expert !== null &&
        roles !== undefined &&
        (roles.length !== 1 || roles[0] !== expert.baseRole)
      ) {
        throw new GraphQLError(
          `指定专家时运行角色只能是专家基础角色 ${expert.baseRole}，不能运行：${roles.join(', ')}`,
          { extensions: { code: 'BAD_USER_INPUT' } },
        )
      }
      if (principal.kind === 'agent' && task !== null) {
        await trackAgentTaskEngagementSafe(context, task, { reads: 1 }, 'read')
      }
      const result = await runTeamPipeline({
        taskId: task?.id ?? null,
        projectId: task === null ? projectId : null,
        roles,
        extraInstructions: args.input.extraInstructions ?? null,
        expertId: expert?.id ?? null,
      })
      if (task !== null) {
        if (result.runs.some((run) => run.memo !== null)) {
          await publishActivityChange('MEMO_CREATED', task.id)
        }
        if (result.runs.some((run) => run.submission !== null)) {
          await publishActivityChange('SUBMISSION_CREATED', task.id)
        }
        if (result.runs.some((run) => run.review !== null)) {
          await publishActivityChange('REVIEW_CREATED', task.id)
        }
      }
      return result
    },
    cancelAgentRun: async (
      _parent: unknown,
      args: { runId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const taskId = getAgentRunTaskId(args.runId)
      if (taskId === null) return false
      await requireVisibleTarget(taskId, context)
      return requestCancelAgentRun(args.runId)
    },
    retryAgentRun: async (
      _parent: unknown,
      args: { runId: string; extraInstructions?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const source = await getAgentRunRecord(args.runId)
      if (source === null) {
        throw new GraphQLError('运行记录不存在', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await requireVisibleTarget(source.taskId, context)
      try {
        assertAgentRunRetryable(source)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      const role = source.role.trim().toLowerCase()
      if (!isAgentRole(role)) {
        throw new GraphQLError(`原运行角色不合法，无法重试：${source.role}`, {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const isProjectRun = source.taskId.startsWith('project:')
      const taskId = isProjectRun ? null : source.taskId
      const projectId = isProjectRun ? source.taskId.slice('project:'.length) : null
      const expert = await resolveRunExpert(context, source.expertId ?? null, role)
      const result = await runAgent({
        taskId,
        projectId,
        role,
        extraInstructions: args.extraInstructions ?? null,
        previousRunId: source.runId,
        expertId: expert?.id ?? null,
      })
      if (taskId !== null) {
        if (result.memo !== null) await publishActivityChange('MEMO_CREATED', taskId)
        if (result.submission !== null) {
          await publishActivityChange('SUBMISSION_CREATED', taskId)
        }
        if (result.review !== null) await publishActivityChange('REVIEW_CREATED', taskId)
      }
      return result
    },
  },
  Subscription: {
    agentRunEvent: {
      subscribe: async (
        _parent: unknown,
        args: { taskId: string; runId?: string | null; afterSeq?: number | null },
        context: GraphQLContext,
      ) => {
        requirePrincipal(context, 'TASKS_READ')
        await requireVisibleTarget(args.taskId, context)
        const taskId = args.taskId
        const replayRunId = args.runId ?? null
        const afterSeq = args.afterSeq ?? null
        if (afterSeq !== null && replayRunId === null) {
          throw new GraphQLError('afterSeq 需要同时提供 runId', {
            extensions: { code: 'BAD_USER_INPUT' },
          })
        }
        const source = subscribe<AgentRunEventPayload>(AGENT_RUN_EVENT)
        let replayEvents: AgentRunEventPayload[] = []
        let lastReplaySeq = 0
        if (replayRunId !== null && afterSeq !== null) {
          const replay = await listDurableRunEvents(replayRunId, afterSeq)
          const record = await getAgentRunRecord(replayRunId)
          lastReplaySeq = replay.lastSeq
          if (replay.resyncRequired) {
            replayEvents = [
              buildAgentRunResyncPayload({
                workspaceId: context.workspaceId,
                runId: replayRunId,
                taskId: record?.taskId ?? taskId,
                role: record?.role ?? '',
                model: record?.model ?? '',
                seq: replay.prunedBefore,
                reason: 'event_history_window_exceeded',
              }),
            ]
          } else {
            replayEvents = replay.events
              .filter((event) => event.taskId === taskId)
              .map((event) => ({
                workspaceId: event.workspaceId,
                runId: event.runId,
                taskId: event.taskId,
                role: event.role,
                type: event.type as AgentRunEventPayload['type'],
                model: event.model,
                delta: null,
                error: event.error,
                inputTokens: event.inputTokens,
                outputTokens: event.outputTokens,
                durationMs: event.durationMs,
                seq: event.seq,
                durable: true,
                resyncRequired: false,
                stepIndex: event.stepIndex,
                toolName: event.toolName,
                lifecycleState: event.lifecycleState,
                reason: event.reason,
                createdAt: event.at,
              }))
          }
        }
        const live = filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId &&
            payload.taskId === taskId &&
            (context.user !== null || context.agent !== null) &&
            (replayRunId === null || payload.runId === replayRunId),
        )
        return (async function* stream(): AsyncIterableIterator<AgentRunEventPayload> {
          for (const event of replayEvents) {
            yield event
          }
          for await (const payload of live) {
            // 重放/重连模式：跳过已包含在重放区间内的实时事件（按 runId + seq 去重）。
            if (
              replayRunId !== null &&
              afterSeq !== null &&
              payload.runId === replayRunId &&
              payload.seq <= lastReplaySeq
            ) {
              continue
            }
            yield payload
          }
        })()
      },
      resolve: (payload: AgentRunEventPayload) => ({
        runId: payload.runId,
        taskId: payload.taskId,
        role: payload.role,
        type: payload.type,
        model: payload.model,
        delta: payload.delta,
        error: payload.error,
        inputTokens: payload.inputTokens,
        outputTokens: payload.outputTokens,
        durationMs: payload.durationMs,
        seq: payload.seq,
        durable: payload.durable,
        resyncRequired: payload.resyncRequired,
        stepIndex: payload.stepIndex,
        toolName: payload.toolName,
        lifecycleState: payload.lifecycleState,
        reason: payload.reason,
        createdAt: payload.createdAt,
      }),
    },
    taskChanged: {
      subscribe: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
        requirePrincipal(context, 'TASKS_READ')
        const source = subscribe<TaskChangePayload>(TASK_CHANGED)
        return filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId && canViewTask(payload.task, context),
        )
      },
      resolve: (payload: TaskChangePayload) => payload,
    },
    taskStatusChanged: {
      subscribe: (
        _parent: unknown,
        args: {
          projectId?: string | null
          from?: string | null
          to?: string | null
          reason?: string | null
        },
        context: GraphQLContext,
      ) => {
        requirePrincipal(context, 'TASKS_READ')
        const source = subscribe<TaskStatusChangePayload>(TASK_STATUS_CHANGED)
        return filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId &&
            canViewTask(payload.task, context) &&
            (args.projectId === undefined ||
              args.projectId === null ||
              payload.projectId === args.projectId) &&
            (args.from === undefined || args.from === null || payload.from === args.from) &&
            (args.to === undefined || args.to === null || payload.to === args.to) &&
            (args.reason === undefined ||
              args.reason === null ||
              payload.reason === args.reason),
        )
      },
      resolve: (payload: TaskStatusChangePayload) => ({
        taskId: payload.taskId,
        projectId: payload.projectId,
        from: payload.from,
        to: payload.to,
        transition: payload.transition,
        reason: payload.reason,
        task: payload.task,
        actorKind: payload.actor.kind,
        actorId: payload.actor.id,
        actorName: payload.actor.name,
        at: payload.at,
      }),
    },
    activityChanged: {
      subscribe: (
        _parent: unknown,
        args: { taskId?: string | null },
        context: GraphQLContext,
      ) => {
        requirePrincipal(context, 'ACTIVITY_READ')
        const source = subscribe<ActivityChangePayload>(ACTIVITY_CHANGED)
        const taskId = args.taskId ?? null
        return filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId &&
            payload.task !== null &&
            canViewTask(payload.task, context) &&
            (taskId === null || payload.taskId === taskId),
        )
      },
      resolve: (payload: ActivityChangePayload) => payload,
    },
    workspaceOrgChanged: {
      subscribe: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
        requirePrincipal(context, 'WORKSPACE_READ')
        const source = subscribe<WorkspaceOrgChangePayload>(WORKSPACE_ORG_CHANGED)
        return filterAsyncIterable(
          source,
          (payload) => payload.workspaceId === context.workspaceId,
        )
      },
      resolve: (payload: WorkspaceOrgChangePayload) => payload.org,
    },
    taskEngagementChanged: {
      subscribe: (
        _parent: unknown,
        args: { taskId?: string | null },
        context: GraphQLContext,
      ) => {
        requirePrincipal(context, 'TASKS_READ')
        const taskId = args.taskId ?? null
        const source = subscribe<TaskEngagementChangePayload>(TASK_ENGAGEMENT_CHANGED)
        return filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId &&
            canViewTask(payload.task, context) &&
            (taskId === null || payload.task.id === taskId),
        )
      },
      resolve: (payload: TaskEngagementChangePayload) => ({
        taskId: payload.task.id,
        engagement: payload.engagement,
        actorKind: payload.actorKind,
        event: payload.event,
        at: payload.at,
      }),
    },
  },
}
