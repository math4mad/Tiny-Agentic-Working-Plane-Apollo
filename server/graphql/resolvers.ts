import { GraphQLError } from 'graphql'
import GraphQLUpload from 'graphql-upload/GraphQLUpload.mjs'
import type { Task } from '../../src/domain/task'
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
import { filterAsyncIterable, subscribe } from '../pubsub'
import { gitTree, listStage, readReadme, readStage } from '../repo'
import { createResearch, getResearch, listResearch, readResearchBody } from '../research'
import { researchUri } from '../../src/domain/research'
import {
  createArea,
  createProject,
  getWorkspaceOrg,
  updateProjectOverview,
} from '../workspaceOrg'
import { workspaceInfo } from '../storage'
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
import { AGENT_RUN_EVENT, type AgentRunEventPayload } from '../agent/events'
import { runTeamPipeline } from '../agent/pipeline'
import {
  getAgentRunTaskId,
  getAgentRunTrace,
  listAgentRunRecords,
  requestCancelAgentRun,
  runAgent,
  runPlanAgent,
} from '../agent/runtime'
import { getAgentRunRecord } from '../agent/runs'
import { instanceEnvApprovedTools } from '../agent/approval'
import {
  getWorkspaceAgentPolicyState,
  updateWorkspaceAgentPolicy,
  type WorkspaceAgentPolicy,
  type WorkspaceAgentPolicyInput,
} from '../agent/policy'
import { getWorkspaceAgentStats } from '../agent/stats'
import { validateTeamInput } from '../agent/team'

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
  },
  ContextEntry: {
    // 领域层的 'task-note' 映射为合法 GraphQL 枚举值 task_note。
    kind: (entry: { kind: string }) =>
      entry.kind === 'task-note' ? 'task_note' : entry.kind,
  },
  Task: {
    blockers: (task: Task) =>
      typeof task.blockers === 'number' ? task.blockers : blockersForTask(task),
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
      const tasks = await listTasks(toListQuery(args))
      return tasks.filter((task) => canViewTask(task, context))
    },
    task: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      const task = await getTask(args.id)
      return task !== null && canViewTask(task, context) ? task : null
    },
    activity: async (_parent: unknown, args: { taskId: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      await requireVisibleTask(args.taskId, context)
      return listActivity(args.taskId)
    },
    memoBody: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      const taskId = await activityTaskId('memo', args.id)
      if (taskId === null) throw new Error('备忘录不存在或已被删除')
      await requireVisibleTask(taskId, context)
      return readMemoBody(args.id)
    },
    reviewBody: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      const taskId = await activityTaskId('review', args.id)
      if (taskId === null) throw new Error('评论不存在或已被删除')
      await requireVisibleTask(taskId, context)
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
          const task = await getTask(record.taskId)
          visible = task !== null && canViewTask(task, context)
          visibility.set(record.taskId, visible)
        }
        if (visible) result.push(record)
        if (result.length >= Math.min(Math.max(Math.trunc(args.limit ?? 20), 1), 100)) break
      }
      return result
    },
    agentRunTrace: async (
      _parent: unknown,
      args: { runId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const record = await getAgentRunRecord(args.runId)
      if (record === null) return null
      await requireVisibleTarget(record.taskId, context)
      return getAgentRunTrace(args.runId)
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
      args: { input: { taskId: string; extraInstructions?: string | null } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireVisibleTask(args.input.taskId, context)
      const result = await runPlanAgent({
        taskId: task.id,
        extraInstructions: args.input.extraInstructions ?? null,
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
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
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
      const result = await runAgent({
        taskId: task?.id ?? null,
        projectId: task === null ? projectId : null,
        role,
        extraInstructions: args.input.extraInstructions ?? null,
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
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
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
      const result = await runTeamPipeline({
        taskId: task?.id ?? null,
        projectId: task === null ? projectId : null,
        roles,
        extraInstructions: args.input.extraInstructions ?? null,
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
  },
  Subscription: {
    agentRunEvent: {
      subscribe: async (
        _parent: unknown,
        args: { taskId: string },
        context: GraphQLContext,
      ) => {
        requirePrincipal(context, 'TASKS_READ')
        await requireVisibleTarget(args.taskId, context)
        const taskId = args.taskId
        const source = subscribe<AgentRunEventPayload>(AGENT_RUN_EVENT)
        return filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId &&
            payload.taskId === taskId &&
            (context.user !== null || context.agent !== null),
        )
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
  },
}
