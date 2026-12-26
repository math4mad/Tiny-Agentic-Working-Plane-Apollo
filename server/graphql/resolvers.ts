import { GraphQLError } from 'graphql'
import GraphQLUpload from 'graphql-upload/GraphQLUpload.mjs'
import type { Task } from '../../src/domain/task'
import type { TaskDraft } from '../../src/domain/task'
import {
  findUserByUsername,
  listUsers,
  login,
  logout,
  register,
} from '../auth'
import {
  createAgentToken,
  listAgents,
  revokeAgentToken,
} from '../agents'
import type { GraphQLContext } from '../context'
import {
  ACTIVITY_CHANGED,
  TASK_CHANGED,
  WORKSPACE_ORG_CHANGED,
  publishActivityChange,
  publishTaskChange,
  publishWorkspaceOrgChange,
  requireHttp,
  requirePrincipal,
  requireUser,
  requireVisibleProject,
  requireVisibleTarget,
  requireVisibleTask,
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
  createWorkspace,
  getWorkspaceMemberIds,
  joinDefaultWorkspace,
  listWorkspacesForUser,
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

export const resolvers = {
  Upload: GraphQLUpload,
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
    me: (_parent: unknown, _args: unknown, context: GraphQLContext) => context.user,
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
      return listAgents()
    },
    myWorkspaces: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const user = requireUser(context)
      const records = await listWorkspacesForUser(user.id)
      return records.map((record) => ({
        id: record.id,
        name: record.name,
        isDefault: record.isDefault,
        ownerId: record.ownerId,
        createdAt: record.createdAt,
      }))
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
  },
  Mutation: {
    register: async (
      _parent: unknown,
      args: { input: { username: string; password: string; name?: string | null } },
      context: GraphQLContext,
    ) => {
      const { res } = requireHttp(context)
      const user = await register(args.input, res)
      await joinDefaultWorkspace(user.id)
      return { user }
    },
    login: async (
      _parent: unknown,
      args: { input: { username: string; password: string } },
      context: GraphQLContext,
    ) => {
      const { res } = requireHttp(context)
      const user = await login(args.input, res)
      await joinDefaultWorkspace(user.id)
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
      const user = requireUser(context)
      return createAgentToken(args.input, user.id)
    },
    revokeAgentToken: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requireUser(context)
      return revokeAgentToken(args.id)
    },
    createTask: async (
      _parent: unknown,
      args: { input: TaskDraft },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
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
      const user = requireUser(context)
      const record = await createWorkspace(args.input, user.id)
      return {
        id: record.id,
        name: record.name,
        isDefault: record.isDefault,
        ownerId: record.ownerId,
        createdAt: record.createdAt,
      }
    },
    addWorkspaceMember: async (
      _parent: unknown,
      args: { workspaceId: string; username: string },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      const target = await findUserByUsername(args.username)
      const record = await addMemberByUsername(args.workspaceId, user.id, target?.id ?? null)
      return {
        id: record.id,
        name: record.name,
        isDefault: record.isDefault,
        ownerId: record.ownerId,
        createdAt: record.createdAt,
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
