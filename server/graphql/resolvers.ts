import { GraphQLError, GraphQLScalarType, Kind, type ValueNode } from 'graphql'
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore graphql-upload 18 仅带 JSDoc 类型；部分 TS 组合不会采用 vendor.d.ts 的 ambient 声明
import GraphQLUpload from 'graphql-upload/GraphQLUpload.mjs'
import { emptyTaskEngagement, type Task, type TaskEngagement } from '../../src/domain/task'
import {
  projectBranchInfoFromProject,
  type ProjectBranchInfo,
} from '../../src/domain/projectBranch'
import { detectGitBranchAlignment } from '../gitBranchAlignment'
import { isReviewConclusion } from '../../src/domain/task'
import type { TaskDraft, TaskPatch } from '../../src/domain/task'
import {
  TaskWorkflowError,
  type TaskTransitionActor,
} from '../../src/domain/taskWorkflow'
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
  updateAgentTokenBudget,
} from '../agents'
import { appendAuditEvent, auditActorFromUser, exportAuditEvents, listAuditEvents } from '../audit'
import { formatAuditCsv, formatAuditJson, redactAuditEvent } from '../../src/domain/auditLog'
import { listSensitiveRules } from '../../src/domain/sensitiveScan'
import {
  createInitiative,
  deleteInitiative,
  getInitiative,
  listInitiatives,
  updateInitiative,
} from '../initiatives'
import {
  getNotificationPreference,
  updateNotificationPreference,
} from '../notificationEmail'
import {
  createAuditForwarder,
  deleteAuditForwarder,
  listAuditForwardDeliveries,
  listAuditForwarders,
  updateAuditForwarder,
} from '../auditForward'
import { toAuditForwarderView } from '../../src/domain/auditForward'
import {
  getSensitiveScanAllowlist,
  getSensitiveScanResult,
  runSensitiveScan,
  updateSensitiveScanAllowlist,
} from '../sensitiveScan'
import { buildTaskAgentPrompt } from '../../src/domain/taskPrompt'
import {
  renderDocumentExportHtml,
  renderDocumentExportMarkdown,
} from '../../src/domain/documentDiff'
import { resolvePublicUrl } from '../publicUrl'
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
import {
  listBacklinks,
  listOutgoingLinks,
  rebuildLinksIndex,
  refreshLinksIndexSafe,
} from '../contextLinks'
import { linkKey, type EntityLink as ContextEntityLink } from '../../src/domain/link'
import {
  agentRunEntityUri,
  areaUri,
  attachmentEntityUri,
  expertEntityUri,
  formatEntityUri,
  memoryEntityUri,
  normalizeWorkingPlaneUri,
  parseWorkingPlaneUri,
  scopedProjectUri,
  scopedTaskUri,
  stageEntityUri,
  taskEntityUri,
  toWebPath,
  workspaceUri,
  type EntityUriKind,
} from '../../src/domain/workingPlaneUri'
import type { ContextMap } from '../../src/shared/workspaceApi'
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
  removeSkillFromExperts,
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
  TASK_COMMENT_CHANGED,
  WORKSPACE_ORG_CHANGED,
  isInstanceAdminRole,
  publishActivityChange,
  publishTaskChange,
  publishTaskCommentChange,
  publishWorkspaceOrgChange,
  requireAccount,
  requireHttp,
  requireInstanceAdmin,
  requireInstanceOwner,
  requirePrincipal,
  requireUser,
  requireVisibleProject,
  requireVisibleTarget,
  requireTaskCapability,
  requireVisibleTask,
  requireWorkspaceAdminView,
  requireWorkspaceManager,
  toListQuery,
  type ActivityChangePayload,
  type TasksArgs,
  type TaskChangePayload,
  type TaskCommentChangePayload,
  type UpdateTaskInput,
  type WorkspaceOrgChangePayload,
} from './resolverHelpers'
import {
  activityTaskId,
  createMemo,
  createReview,
  createSubmission,
  createTaskAcceptance,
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
  createReference,
  deleteReference,
  getReference,
  listReferences,
  updateReference,
} from '../references'
import { clipReference } from '../referenceClip'
import { requestOrigin } from '../content'
import { getRagStatus, searchRag, syncRagIndex } from '../rag'
import { contentAbsoluteUrl } from '../../src/domain/content'
import {
  createRetroEntry,
  deleteRetroEntry,
  listRetroEntries,
  updateRetroEntry,
} from '../retro'
import type {
  ReferenceCreateInput,
  ReferenceUpdateInput,
} from '../../src/shared/referencesApi'
import type { RetroCreateInput, RetroUpdateInput } from '../../src/shared/retroApi'
import {
  createProposal,
  deleteProposal,
  getProposal,
  listProposals,
  updateProposal,
} from '../proposals'
import {
  canManageSavedView,
  canViewSavedView,
  createSavedView,
  deleteSavedView,
  getSavedView,
  listSavedViews,
  updateSavedView,
} from '../savedViews'
import type { SavedViewDraft, SavedViewPatch } from '../../src/domain/savedView'
import {
  assertMilestoneForTask,
  createMilestone,
  createProjectUpdate,
  deleteMilestone,
  deleteProjectUpdate,
  listMilestones,
  listProjectUpdates,
  updateMilestone,
  updateProjectUpdate,
} from '../milestones'
import { milestoneProgress, type Milestone } from '../../src/domain/milestone'
import {
  assertCycleForTask,
  completeCycle,
  createCycle,
  cycleProgress,
  deleteCycle,
  getCycle,
  listCycleTasks,
  listCycles,
  updateCycle,
} from '../cycles'
import type { Cycle } from '../../src/domain/cycle'
import {
  assertModulesForTask,
  createModule,
  deleteModule,
  getModule,
  listModuleTasks,
  listModules,
  moduleProgress,
  updateModule,
} from '../modules'
import type { Module } from '../../src/domain/module'
import {
  createCustomField,
  createTaskType,
  deleteCustomField,
  deleteTaskType,
  getCustomField,
  getTaskType,
  listCustomFields,
  listTaskTypes,
  resolveCreateTaskTypeFields,
  resolveUpdatedTaskTypeFields,
  updateCustomField,
  updateTaskType,
} from '../customFields'
import { normalizeTaskCustomFields } from '../../src/domain/customField'
import { resolveTaskEstimate, resolveUpdatedTaskEstimate } from '../estimates'
import {
  createSkill,
  deleteSkill,
  getSkill,
  listApplicableSkills,
  listSkills,
  setSkillEnabled,
  updateSkill,
  type SkillActor,
} from '../skills'
import type { Skill } from '../../src/domain/skill'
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
  updateProjectEstimateSystem,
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
  recordTaskAcceptanceResult,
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
import { requestAgentInput, submitAgentInput } from '../agent/sessionInput'
import {
  createLocalDaemonToken,
  listLocalDaemonTokens,
  revokeLocalDaemonToken,
} from '../localDaemonTokens'
import {
  clearProjectRepository,
  getProjectRepository,
  listProjectRepositories,
  registerLocalRuntime as registerLocalRuntimeRecord,
  setProjectRepository,
} from '../localRuntimes'
import {
  appendLocalRunEvents,
  cancelLocalRun,
  claimLocalRun,
  completeLocalRun,
  failLocalRun,
  heartbeatLocalRuntime,
  listLocalRuntimesView,
  pollLocalRunCommands,
  startLocalRun,
  steerLocalRun,
} from '../localRuns'
import { normalizeAgentActivityType } from '../../src/domain/agentActivity'
import type { DurableAgentRunEvent } from '../agent/eventStore'
import { instanceEnvApprovedTools } from '../agent/approval'
import { emitAgentSessionWebhook } from '../agent/sessionWebhook'
import type { NotificationKind, NotificationPriority } from '../../src/domain/inbox'
import {
  INBOX_CHANGED,
  archiveAllNotifications,
  archiveNotification,
  bookmarkNotification,
  getInboxNotification,
  listInboxNotifications,
  listTaskSubscriptions,
  markAllNotificationsRead,
  markNotificationRead,
  notifyTaskEventSafe,
  snoozeNotification,
  subscribeTask,
  unsubscribeTask,
  type InboxChangePayload,
} from '../inbox'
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
import {
  countTaskComments,
  createTaskComment,
  deleteTaskComment,
  getTaskComment,
  listTaskComments,
  updateTaskComment,
} from '../taskComments'
import { resolveTaskCommentMentions } from '../taskCommentMentions'
import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  diffWebhookAttributes,
  emitWebhookEventSafe,
  getWebhookEndpoint,
  listWebhookDeliveries,
  listWebhookEndpoints,
  redeliverWebhookDelivery,
  rotateWebhookSecret,
  testWebhookEndpoint,
  updateWebhookEndpoint,
} from '../webhooks'
import {
  toWebhookDeliveryView,
  toWebhookEndpointView,
} from '../../src/domain/webhook'
import {
  createShareLink,
  listShareLinks,
  revokeShareLink,
  rotateShareLinkToken,
} from '../shareLinks'
import { toShareLinkView } from '../../src/domain/shareLink'
import {
  createIntakeForm,
  deleteIntakeForm,
  getIntakeForm,
  listIntakeForms,
  rotateIntakeFormToken,
  updateIntakeForm,
} from '../intakeForms'
import {
  acceptTriageTask,
  createTriageRule,
  declineTriageTask,
  deleteTriageRule,
  listTriageQueue,
  listTriageRules,
  markTriageDuplicate,
  snoozeTriageTask,
  updateTriageRule,
} from '../triage'
import {
  createTaskRelation,
  deleteTaskRelation,
  listTaskRelations,
  mergeDuplicateTasks,
} from '../taskRelations'
import {
  getProjectWorkflowSettings,
  updateProjectWorkflowSettings,
} from '../workflowSettings'
import {
  orderedTaskStatuses,
  type ProjectWorkflowSettingsPatch,
} from '../../src/domain/workflowSettings'
import { getTaskInsights } from '../insights'
import { createGoal, deleteGoal, getGoal, listGoals, updateGoal } from '../goals'
import { canViewDashboard, createDashboard, deleteDashboard, getDashboard, getDashboardData, listDashboards, updateDashboard } from '../dashboards'
import { getPortfolioTimeline, getProjectTimeline } from '../timeline'
import { createRecord, createRecordTable, deleteRecord, deleteRecordTable, getRecordTable, importRecordsCsv, listRecordTables, listRecords, updateRecord, updateRecordTable } from '../recordTables'
import { acceptMeetingSuggestions, createMeetingCapture, getMeetingCapture, listMeetingCaptures } from '../meetingCaptures'
import { createTaskRecurrence, deleteTaskRecurrence, getTaskRecurrence, listTaskRecurrences, runTaskRecurrence, updateTaskRecurrence } from '../taskRecurrences'
import { createRule, createRuleFromTemplate, deleteRule, getRule, listRuleRuns, listRules, updateRule, triggerTaskEventRules } from '../rules'
import { RULE_TEMPLATES } from '../../src/domain/rule'
import { createProofingAnnotation, decideTaskApproval, deleteProofingAnnotation, getApproval, getProofingAnnotation, listAttachmentAnnotations, listTaskApprovals, requestTaskApproval, updateProofingAnnotation } from '../approvals'
import { computeGoalProgress as computeGoalProgressPure, keyResultPercent } from '../../src/domain/goal'
import { getPortfolioReport } from '../portfolio'
import {
  generateProjectUpdateDraft,
  getProjectUpdateReminder,
  updateProjectUpdateReminder,
} from '../projectUpdateDraft'
import {
  createProjectFromTemplate,
  getProjectTemplatePreview,
  listProjectTemplates,
} from '../projectTemplates'
import {
  getWorkloadCapacity,
  getWorkloadReport,
  updateWorkloadCapacity,
} from '../workload'
import { listReviewQueue } from '../reviewQueue'
import {
  getTrashEntry,
  getTrashSettings,
  listTrashEntries,
  purgeExpiredTrash,
  purgeTrashEntry,
  restoreTrashedTask,
  toTaskTrashEntryView,
  trashTask,
  updateTrashSettings,
} from '../trash'
import {
  createDecisionEvidence,
  getDecisionEvidence,
  listDecisionEvidenceForRun,
  listDecisionEvidenceForTask,
  updateDecisionEvidence,
} from '../decisionEvidence'
import type { DecisionProvenance } from '../../src/domain/keyDecision'
import { searchWorkspace } from '../search'
import {
  addDocumentComment,
  createDocument,
  createDocumentPublicLink,
  deleteDocument,
  diffDocumentVersions,
  getDocument,
  getDocumentByShareToken,
  listDocuments,
  listDocumentVersions,
  restoreDocumentVersion,
  revokeDocumentPublicLink,
  rotateDocumentPublicLink,
  rotateDocumentShareToken,
  updateDocument,
} from '../documents'
import {
  canViewDocument,
  DOCUMENT_TEMPLATES,
  type DocumentAccessContext,
} from '../../src/domain/document'
import {
  getEffectiveAgentGuidance,
  getProjectGuidance,
  getWorkspaceGuidance,
  updateAgentGuidance,
} from '../agentGuidance'
import {
  createMcpConnector,
  deleteMcpConnector,
  getMcpConnector,
  listMcpConnectors,
  probeMcpConnector,
  updateMcpConnector,
} from '../mcpConnectors'
import {
  createAutomation,
  deleteAutomation,
  getAutomation,
  listAutomationRuns,
  listAutomations,
  runAutomation,
  triggerTaskEventAutomations,
  updateAutomation,
} from '../automations'
import {
  compareBranchProjectConfig,
  exportProjectConfig,
  importProjectConfig,
  mergeBranchProjectConfig,
} from '../projectConfig'
import {
  abandonProjectBranch,
  createProjectBranch,
  getProject as getProjectRecord,
  listProjectBranches,
  listProjectRevisions,
} from '../projectBranches'
import {
  approveMergeRequest,
  createMergeRequest,
  getBranchDiffPreview,
  getMergeRecord,
  getMergeRequest,
  listMergeRecords,
  listMergeRequests,
  listRollbackRecords,
  mergeProjectBranch,
  refreshMergeRequest,
  rejectMergeRequest,
  rebaseProjectBranch,
  reopenProjectBranch,
  resolveMergeConflict,
  restoreProjectSnapshot,
  rollbackProjectMerge,
  updateMergeSelection,
} from '../projectBranchMerge'
import {
  cancelTimer,
  createWorklog,
  deleteWorklog,
  getActiveTimer,
  getWorklog,
  listWorklogs,
  startTimer,
  stopTimer,
  trackedMinutesForTask,
  updateWorklog,
} from '../worklogs'
import {
  buildWorklogReport,
  filterWorklogs,
  formatWorklogsCsv,
  resolveWorklogFilter,
  type WorklogFilter,
} from '../../src/domain/worklog'
import { documentEntityUri } from '../../src/domain/workingPlaneUri'
import {
  effectiveProjectRoleForContext,
  ensureProjectAccess,
  getProjectMember,
  hasProjectCapabilityNow,
  listProjectMembers,
  removeProjectMember,
  removeProjectMembershipsForUser,
  requireProjectCapability,
  setProjectMember,
} from '../projectMembers'
import { normalizeProjectRole } from '../../src/domain/projectAccess'

/** 高风险分支操作需要 Human（非 Agent Token）。 */
function requireHumanOperator(context: GraphQLContext, message: string) {
  if (context.agent !== null || context.user === null) {
    throw new GraphQLError(message, { extensions: { code: 'FORBIDDEN' } })
  }
  return context.user
}

/** 由当前 GraphQL 上下文派生审计主体（Human 优先，其次 Agent）。 */
function auditActorFromContext(context: GraphQLContext) {
  if (context.user !== null) return auditActorFromUser(context.user)
  if (context.agent !== null) {
    return { id: context.agent.id, name: context.agent.name, kind: 'agent' as const }
  }
  return { id: null, name: context.actor.name || 'anonymous', kind: context.actor.kind }
}

/** Webhook 事件 payload 中的触发者摘要。 */
function webhookActorFromContext(context: GraphQLContext) {
  return {
    id: context.user?.id ?? context.agent?.id ?? null,
    kind: context.user !== null ? ('human' as const) : ('agent' as const),
    name: context.actor.name || context.user?.username || context.agent?.name || 'unknown',
  }
}

/** 发送项目分支相关 Webhook 事件（data 统一带 actor / branchId / mainProjectId）。 */
function emitBranchWebhook(
  context: GraphQLContext,
  event: string,
  projectId: string,
  data: Record<string, unknown>,
): void {
  emitWebhookEventSafe({
    event,
    projectId,
    data: {
      ...data,
      actor: webhookActorFromContext(context),
      occurredAt: new Date().toISOString(),
    },
  })
}

/** 自动订阅任务参与者（创建者 / 负责人 / 评论者等 Human 成员）；失败不影响主流程。 */
async function autoSubscribeTaskParticipantsSafe(
  workspaceId: string,
  task: Task,
  extraUserIds: Array<string | null | undefined> = [],
): Promise<void> {
  try {
    const memberIds = new Set(await getWorkspaceMemberIds(workspaceId))
    const candidates = new Set<string>()
    for (const id of [task.reporterId, task.assigneeId, ...extraUserIds]) {
      if (typeof id === 'string' && id.length > 0 && memberIds.has(id)) candidates.add(id)
    }
    for (const id of candidates) await subscribeTask(id, task.id)
  } catch (cause) {
    console.warn(
      '[inbox] 自动订阅任务参与者失败（不影响主流程）:',
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

/** 任务评论编辑/删除权限：评论作者本人，或 Human 工作区所有者 / 管理员。 */
async function canManageTaskComment(
  context: GraphQLContext,
  principal: { id: string; kind: 'human' | 'agent' },
  comment: { authorId: string; authorKind: 'human' | 'agent' },
): Promise<boolean> {
  if (comment.authorId === principal.id && comment.authorKind === principal.kind) return true
  if (context.user === null) return false
  const record = await getWorkspaceRecord(context.workspaceId)
  return record !== null && canManageWorkspace(record, context.user.id)
}

/** 文档可见性上下文：Agent Token 可读非 private 文档。 */
function documentAccessFromContext(context: GraphQLContext): DocumentAccessContext {
  return {
    userId: context.user?.id ?? null,
    isWorkspaceMember: context.user !== null || context.agent !== null,
  }
}

/** 工作区 / 项目设置写操作仅限 Human 工作区所有者 / 管理员。 */
async function requireWorkspaceManagerAudit(
  context: GraphQLContext,
): Promise<{ account: NonNullable<GraphQLContext['user']>; audit: ReturnType<typeof auditActorFromUser> }> {
  const account = await requireWorkspaceManager(context)
  return { account, audit: auditActorFromUser(account) }
}

/** 把持久化 Agent 运行事件映射为 GraphQL AgentRunEvent 形状（活动流 / 重放共用）。 */
function durableEventToAgentRunEvent(event: DurableAgentRunEvent) {
  return {
    workspaceId: event.workspaceId,
    runId: event.runId,
    taskId: event.taskId,
    role: event.role,
    type: event.type,
    activityType: normalizeAgentActivityType(event.activityType, event.type),
    message: event.message ?? null,
    model: event.model,
    delta: null,
    error: event.error,
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
    durationMs: event.durationMs,
    exitCode: event.exitCode ?? null,
    contentHash: event.contentHash ?? null,
    seq: event.seq,
    durable: true,
    resyncRequired: false,
    stepIndex: event.stepIndex,
    toolName: event.toolName,
    lifecycleState: event.lifecycleState,
    reason: event.reason,
    createdAt: event.at,
  }
}

async function requireVisibleRunRecord(runId: string, context: GraphQLContext) {
  const record = await getAgentRunRecord(runId)
  if (record === null) {
    throw new GraphQLError('运行记录不存在', { extensions: { code: 'BAD_USER_INPUT' } })
  }
  if (record.taskId.startsWith('project:')) {
    await requireVisibleProject(record.taskId.slice('project:'.length), context)
  } else {
    await requireVisibleTarget(record.taskId, context)
  }
  return record
}

/** best-effort 触发任务事件 Automations（不阻断主流程）。 */
function triggerTaskEventAutomationsSafe(event: Parameters<typeof triggerTaskEventAutomations>[0]): void {
  void triggerTaskEventAutomations(event).catch((cause) => {
    console.warn(
      '[automation] 任务事件触发失败:',
      cause instanceof Error ? cause.message : String(cause),
    )
  })
  if (event.type === 'created' || event.type === 'status_changed' || event.type === 'assigned') {
    void triggerTaskEventRules({
      type: event.type,
      task: event.task,
      fromStatus: event.fromStatus ?? null,
      toStatus: event.toStatus ?? null,
      actorKind: event.actorKind,
    }).catch((cause) => {
      console.warn('[rules] 任务事件触发失败:', cause instanceof Error ? cause.message : String(cause))
    })
  }
}

/** 把 ProjectWorkflowSettings 转为 GraphQL 输出。 */
function toGraphQLWorkflowSettings(settings: Awaited<ReturnType<typeof getProjectWorkflowSettings>>) {
  return {
    projectId: settings.projectId,
    triageEnabled: settings.triageEnabled,
    autoCompleteChildrenOnParentDone: settings.autoCompleteChildrenOnParentDone,
    autoCompleteParentOnAllChildrenDone: settings.autoCompleteParentOnAllChildrenDone,
    timeTrackingEnabled: settings.timeTrackingEnabled,
    statusDisplay: orderedTaskStatuses(settings).map((item) => ({
      status: item.status,
      category: item.category,
      label: item.display.label,
      color: item.display.color,
      order: item.display.order,
    })),
    updatedAt: settings.updatedAt,
    version: settings.version,
  }
}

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

/** 审计主体：Human 用账号信息，Agent Token 用 agent actor。 */
function auditActorForPrincipal(
  context: GraphQLContext,
  principal: { id: string; kind: 'human' | 'agent' },
): { id: string | null; name: string; kind: 'human' | 'agent' | 'system' } {
  if (context.user !== null) return auditActorFromUser(context.user)
  return { id: principal.id, name: context.actor.name || principal.id, kind: 'agent' }
}

/** 当前请求主体作为任务状态迁移操作者（校验与审计用）。 */
function transitionActorFor(
  context: GraphQLContext,
  principal: { id: string; kind: 'human' | 'agent' },
): TaskTransitionActor {
  return {
    id: principal.id,
    kind: principal.kind,
    name: context.actor.name || principal.id,
  }
}

/** 状态机硬拒绝错误 → 带明确 code / 允许目标 / 缺失证据的 GraphQL 错误。 */
function toTaskWorkflowGraphQLError(cause: TaskWorkflowError): GraphQLError {
  const extensions: Record<string, unknown> = { code: cause.code }
  if (cause.allowedTargets.length > 0) extensions.allowedTargets = cause.allowedTargets
  if (cause.missingEvidence.length > 0) extensions.missingEvidence = cause.missingEvidence
  return new GraphQLError(cause.message, { extensions })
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

async function loadVisibleWorklogs(
  context: GraphQLContext,
  rawFilter: WorklogFilter | null | undefined,
): Promise<{
  logs: Awaited<ReturnType<typeof listWorklogs>>
  taskTitle: (taskId: string) => string
  projectIdForTask: (taskId: string) => string | null
  userName: (userId: string) => string
  projectName: (projectId: string | null) => string
}> {
  let filter
  try {
    filter = resolveWorklogFilter(rawFilter ?? null)
  } catch (cause) {
    throw toGraphQLError(cause, 'BAD_USER_INPUT')
  }
  const [allLogs, tasks, users, org] = await Promise.all([
    listWorklogs(),
    readTasks(),
    listUsers(),
    getWorkspaceOrg(),
  ])
  const taskById = new Map(tasks.map((task) => [task.id, task]))
  const projectIdForTask = (taskId: string): string | null => taskById.get(taskId)?.projectId ?? null
  const logs = filterWorklogs(allLogs, filter, projectIdForTask).filter((log) => {
    const task = taskById.get(log.taskId)
    return task !== undefined && canViewTask(task, context)
  })
  const userNameById = new Map(users.map((user) => [user.id, user.name.trim() || user.username]))
  const projectNameById = new Map(org.projects.map((project) => [project.id, project.name]))
  return {
    logs,
    taskTitle: (taskId) => taskById.get(taskId)?.title ?? taskId,
    projectIdForTask,
    userName: (userId) => userNameById.get(userId) ?? userId,
    projectName: (projectId) => (projectId === null ? '未归属项目' : (projectNameById.get(projectId) ?? projectId)),
  }
}

async function requireDocumentPublicLinkManager(
  context: GraphQLContext,
  doc: Awaited<ReturnType<typeof getDocument>>,
): Promise<void> {
  if (doc === null) {
    throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
  }
  const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
  if (principal.kind !== 'human' || context.user === null) {
    throw new GraphQLError('只有 Human 文档创建者或工作区管理员可以管理公开链接', {
      extensions: { code: 'FORBIDDEN' },
    })
  }
  await requireProjectCapability(context, doc.projectId, 'write_project_content')
  if (doc.createdBy === context.user.id) return
  const record = await getWorkspaceRecord(context.workspaceId)
  if (record !== null && canManageWorkspace(record, context.user.id)) return
  const role = await effectiveProjectRoleForContext(context, doc.projectId)
  if (role === 'workspace-admin' || role === 'project-admin') return
  throw new GraphQLError('只有文档创建者或工作区 / 项目管理员可以管理公开链接', {
    extensions: { code: 'FORBIDDEN' },
  })
}

async function canManageWorklogForContext(
  context: GraphQLContext,
  worklogUserId: string,
): Promise<boolean> {
  if (context.user !== null) {
    if (context.user.id === worklogUserId) return true
    const record = await getWorkspaceRecord(context.workspaceId)
    return record !== null && canManageWorkspace(record, context.user.id)
  }
  if (context.agent !== null) return context.agent.id === worklogUserId
  return false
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
    const allowed = context.agent?.allowedProjectIds ?? []
    if (context.agent !== null && allowed.length > 0 && !allowed.includes(projectId)) return false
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

/** Skills 读取：工作区成员或 TASKS_READ Agent Token。 */
async function requireSkillReader(context: GraphQLContext): Promise<void> {
  requirePrincipal(context, 'TASKS_READ')
  if (context.agent !== null) return
  if (context.user === null) {
    throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
  }
  const role = await resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
  if (role === null) {
    throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
  }
}

/** Skills 写入：Human owner/admin，或带 WORKSPACE_WRITE 的 Agent Token（只读 Token 自动拒绝）。 */
async function requireSkillWriteActor(context: GraphQLContext): Promise<SkillActor> {
  if (context.agent !== null) {
    requirePrincipal(context, 'WORKSPACE_WRITE')
    return {
      userId: context.agent.id,
      role: 'agent',
      auditActor: { id: context.agent.id, name: context.agent.name, kind: 'agent' },
    }
  }
  if (context.user === null) {
    throw new GraphQLError('请先登录', { extensions: { code: 'UNAUTHENTICATED' } })
  }
  const role = await resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
  if (role === null) {
    throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
  }
  if (role !== 'owner' && role !== 'admin') {
    throw new GraphQLError('只有工作区所有者或管理员可以管理 Skills', {
      extensions: { code: 'FORBIDDEN' },
    })
  }
  return {
    userId: context.user.id,
    role,
    auditActor: auditActorFromUser(context.user),
  }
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

/** 校验并解析任务委派输入：Agent 必须是当前工作区 Agent Token；专家必须可运行。 */
async function resolveTaskDelegateInput(
  context: GraphQLContext,
  raw:
    | { kind: 'agent' | 'expert' | string; id: string }
    | null
    | undefined,
): Promise<Task['delegate'] | undefined> {
  if (raw === undefined) return undefined
  if (raw === null) return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (id.length === 0) {
    throw new GraphQLError('委派对象 id 不能为空', { extensions: { code: 'BAD_USER_INPUT' } })
  }
  if (raw.kind === 'expert') {
    const expert = await resolveRunExpert(context, id)
    if (expert === null) throw new GraphQLError('专家不存在或已被删除', { extensions: { code: 'BAD_USER_INPUT' } })
    return { kind: 'expert', id: expert.id, name: expert.name, modelId: expert.model ?? null }
  }
  if (raw.kind === 'agent') {
    const agents = await listAgents()
    const agent = agents.find((candidate) => candidate.id === id)
    if (agent === undefined) {
      throw new GraphQLError('Agent 不存在或不属于当前工作区', { extensions: { code: 'BAD_USER_INPUT' } })
    }
    return { kind: 'agent', id: agent.id, name: agent.name, modelId: agent.modelId }
  }
  throw new GraphQLError('委派类型不合法（可用：agent / expert）', {
    extensions: { code: 'BAD_USER_INPUT' },
  })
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

type ProjectBranchInfoView = ProjectBranchInfo

interface ResolvedLinkEntityInternal {
  uri: string
  kind: string
  id: string
  title: string | null
  summary: string | null
  exists: boolean
  dangling: boolean
  webPath: string | null
  projectBranch: ProjectBranchInfoView | null
  hidden: boolean
}

async function projectBranchForId(projectId: string | null | undefined): Promise<ProjectBranchInfoView | null> {
  if (typeof projectId !== 'string' || projectId.length === 0) return null
  const org = await getWorkspaceOrg()
  return projectBranchInfoFromProject(org.projects.find((item) => item.id === projectId))
}

function publicLinkEntity(entity: ResolvedLinkEntityInternal) {
  return {
    uri: entity.uri,
    kind: entity.kind,
    id: entity.id,
    title: entity.title,
    summary: entity.summary,
    exists: entity.exists,
    dangling: entity.dangling,
    webPath: entity.webPath,
    projectBranch: entity.projectBranch,
  }
}

function missingEntity(parsed: { kind: EntityUriKind; id: string }, uri: string): ResolvedLinkEntityInternal {
  return {
    uri,
    kind: parsed.kind,
    id: parsed.id,
    title: null,
    summary: null,
    exists: false,
    dangling: true,
    webPath: null,
    projectBranch: null,
    hidden: false,
  }
}

/**
 * 解析实体 URI 为链接查询所需的摘要 + 当前主体可见性。
 * - 跨工作区 / 非法 URI 返回 null；
 * - 存在但当前主体不可见时 hidden=true（调用方必须丢弃关系，不能泄漏标题或存在性）；
 * - 不存在时 exists=false / dangling=true（仅对同工作区 URI）。
 */
async function resolveLinkEntityInternal(
  rawUri: string,
  context: GraphQLContext,
): Promise<ResolvedLinkEntityInternal | null> {
  const normalized = normalizeWorkingPlaneUri(rawUri)
  if (normalized === null) return null
  const parsed = parseWorkingPlaneUri(normalized)
  if (parsed === null || parsed.workspaceId !== context.workspaceId) return null
  const kind = parsed.kind
  const id = parsed.id
  const base = { uri: normalized, kind, id, hidden: false }

  if (kind === 'workspace') {
    const info = await workspaceInfo()
    return {
      ...base,
      title: info.name,
      summary: null,
      exists: true,
      dangling: false,
      webPath: toWebPath(normalized),
      projectBranch: null,
    }
  }
  if (kind === 'area') {
    const org = await getWorkspaceOrg()
    const area = org.areas.find((item) => item.id === id)
    if (area === undefined) return missingEntity(parsed, normalized)
    return {
      ...base,
      title: area.name,
      summary: null,
      exists: true,
      dangling: false,
      webPath: null,
      projectBranch: null,
    }
  }
  if (kind === 'project') {
    const org = await getWorkspaceOrg()
    const project = org.projects.find((item) => item.id === id)
    if (project === undefined) return missingEntity(parsed, normalized)
    return {
      ...base,
      title: project.name,
      summary: project.description || project.overview.slice(0, 200) || null,
      exists: true,
      dangling: false,
      webPath: toWebPath(normalized, { projectId: project.id }),
      projectBranch: projectBranchInfoFromProject(project),
    }
  }
  if (kind === 'proposal') {
    const proposal = await getProposal(id)
    if (proposal === null) return missingEntity(parsed, normalized)
    return {
      ...base,
      title: proposal.title,
      summary: proposal.goal.trim().slice(0, 200) || null,
      exists: true,
      dangling: false,
      webPath: toWebPath(normalized, { projectId: proposal.projectId }),
      projectBranch: await projectBranchForId(proposal.projectId),
    }
  }
  if (kind === 'task') {
    const task = await getTask(id)
    if (task === null) return missingEntity(parsed, normalized)
    if (!canViewTask(task, context)) return { ...missingEntity(parsed, normalized), hidden: true }
    return {
      ...base,
      title: task.title,
      summary: task.notes.trim().slice(0, 200) || null,
      exists: true,
      dangling: false,
      webPath: toWebPath(normalized, { projectId: task.projectId }),
      projectBranch: await projectBranchForId(task.projectId),
    }
  }
  if (kind === 'activity') {
    const taskId = parsed.taskId ?? ''
    const activityKind = parsed.activityKind ?? 'memo'
    const task = await getTask(taskId)
    if (task !== null && !canViewTask(task, context)) return { ...missingEntity(parsed, normalized), hidden: true }
    let activity: Awaited<ReturnType<typeof listActivity>>
    try {
      activity = await listActivity(taskId)
    } catch {
      return missingEntity(parsed, normalized)
    }
    let title: string | null = null
    let summary: string | null = null
    if (activityKind === 'memo') {
      const memo = activity.memos.find((item) => item.id === id)
      if (memo !== undefined) {
        title = memo.title
        summary = memo.summary
      }
    } else if (activityKind === 'review') {
      const review = activity.reviews.find((item) => item.id === id)
      if (review !== undefined) {
        title = `${review.actor.name} 的 ${review.rating} 分评论`
        summary = review.summary
      }
    } else {
      const submission = activity.submissions.find((item) => item.id === id)
      if (submission !== undefined) {
        title = `提交 ${submission.hash || submission.id.slice(0, 8)}`
        summary = submission.note.trim().slice(0, 200) || null
      }
    }
    if (title === null) return missingEntity(parsed, normalized)
    return {
      ...base,
      title,
      summary,
      exists: true,
      dangling: false,
      webPath: toWebPath(normalized, { projectId: task?.projectId ?? null, taskId }),
      projectBranch: await projectBranchForId(task?.projectId),
    }
  }
  if (kind === 'research') {
    const legacy = await getResearch(id)
    if (legacy !== null) {
      return {
        ...base,
        title: legacy.title,
        summary: legacy.summary,
        exists: true,
        dangling: false,
        webPath: null,
        projectBranch: null,
      }
    }
    const researchAttachments = await listAttachments(null, 'research')
    const attachment = researchAttachments.find((item) => item.id === id)
    if (attachment !== undefined) {
      return {
        ...base,
        title: attachment.title || attachment.filename,
        summary: attachment.summary || null,
        exists: true,
        dangling: false,
        webPath: toWebPath(normalized, { projectId: attachment.projectId }),
        projectBranch: await projectBranchForId(attachment.projectId),
      }
    }
    return missingEntity(parsed, normalized)
  }
  if (kind === 'stage') {
    const stages = await listStage()
    const stage = stages.find((item) => item.name === id)
    if (stage === undefined) return missingEntity(parsed, normalized)
    return {
      ...base,
      title: stage.title,
      summary: stage.summary,
      exists: true,
      dangling: false,
      webPath: null,
      projectBranch: null,
    }
  }
  if (kind === 'attachment') {
    const attachments = await listAttachments()
    const attachment = attachments.find((item) => item.id === id)
    if (attachment === undefined) return missingEntity(parsed, normalized)
    return {
      ...base,
      title: attachment.title || attachment.filename,
      summary: attachment.summary || attachment.filename,
      exists: true,
      dangling: false,
      webPath: toWebPath(normalized, { projectId: attachment.projectId }),
      projectBranch: await projectBranchForId(attachment.projectId),
    }
  }
  if (kind === 'expert') {
    const expert = await getExpertById(id)
    if (expert === null) return missingEntity(parsed, normalized)
    if (context.agent === null) {
      const role =
        context.user !== null
          ? await resolveExpertWorkspaceRole(context.workspaceId, context.user.id)
          : null
      if (role === null) return { ...missingEntity(parsed, normalized), hidden: true }
      if (role !== 'owner' && role !== 'admin' && !canUseExpertByRole(expert, role)) {
        return { ...missingEntity(parsed, normalized), hidden: true }
      }
    }
    return {
      ...base,
      title: expert.name,
      summary: expert.description || null,
      exists: true,
      dangling: false,
      webPath: null,
      projectBranch: null,
    }
  }
  if (kind === 'run') {
    const record = await getAgentRunRecord(id)
    if (record === null) return missingEntity(parsed, normalized)
    if (!(await isAgentRunVisible(record.taskId, context))) {
      return { ...missingEntity(parsed, normalized), hidden: true }
    }
    let projectId: string | null = record.projectId
    let taskId: string | null = record.taskId
    if (taskId.startsWith('project:')) {
      projectId = taskId.slice('project:'.length)
      taskId = null
    } else if (projectId === null) {
      const task = await getTask(taskId)
      projectId = task?.projectId ?? null
    }
    return {
      ...base,
      title: `${record.actorName} · ${record.role}`,
      summary: `${record.model} · ${record.status}`,
      exists: true,
      dangling: false,
      webPath: toWebPath(normalized, { projectId, taskId }),
      projectBranch: await projectBranchForId(projectId),
    }
  }
  if (kind === 'memory') {
    const memory = await getMemoryById(id)
    if (memory === null) return missingEntity(parsed, normalized)
    const visible = await filterVisibleMemories(context, [memory])
    if (visible.length === 0) return { ...missingEntity(parsed, normalized), hidden: true }
    return {
      ...base,
      title: `记忆（${memory.kind}）`,
      summary: memory.content.replace(/\s+/g, ' ').slice(0, 200),
      exists: true,
      dangling: false,
      webPath: null,
      projectBranch: null,
    }
  }
  return null
}

function resolveLinkInputUri(
  args: { uri?: string | null; kind?: string | null; id?: string | null },
  workspaceId: string,
): string {
  if (args.uri !== undefined && args.uri !== null && args.uri.trim().length > 0) {
    const normalized = normalizeWorkingPlaneUri(args.uri)
    if (normalized === null) {
      throw new GraphQLError('workingplane URI 格式不合法', { extensions: { code: 'BAD_USER_INPUT' } })
    }
    const parsed = parseWorkingPlaneUri(normalized)
    if (parsed === null || parsed.workspaceId !== workspaceId) {
      throw new GraphQLError('链接 URI 不属于当前工作区', { extensions: { code: 'BAD_USER_INPUT' } })
    }
    return normalized
  }
  const kind = (args.kind ?? '').trim().toLowerCase()
  const id = (args.id ?? '').trim()
  if (kind.length === 0 || id.length === 0) {
    throw new GraphQLError('请提供 uri 或 kind + id', { extensions: { code: 'BAD_USER_INPUT' } })
  }
  const allowed: readonly EntityUriKind[] = [
    'area',
    'project',
    'proposal',
    'task',
    'research',
    'stage',
    'attachment',
    'expert',
    'run',
    'workspace',
    'memory',
  ]
  if (!(allowed as readonly string[]).includes(kind)) {
    throw new GraphQLError(`不支持的实体类型：${kind}`, { extensions: { code: 'BAD_USER_INPUT' } })
  }
  return formatEntityUri({ workspaceId, kind: kind as EntityUriKind, id: kind === 'workspace' ? workspaceId : id })
}

async function buildGraphQLLink(
  link: ContextEntityLink,
  context: GraphQLContext,
  cache: Map<string, ResolvedLinkEntityInternal | null>,
): Promise<ReturnType<typeof graphqlLinkEvent> | null> {
  const load = async (uri: string): Promise<ResolvedLinkEntityInternal | null> => {
    if (cache.has(uri)) return cache.get(uri) ?? null
    const resolved = await resolveLinkEntityInternal(uri, context)
    cache.set(uri, resolved)
    return resolved
  }
  const source = await load(link.fromUri)
  const target = await load(link.toUri)
  if (source === null || target === null) return null
  if (source.hidden || target.hidden) return null
  if (!source.exists) return null
  return graphqlLinkEvent(link, source, target)
}

function graphqlLinkEvent(
  link: ContextEntityLink,
  source: ResolvedLinkEntityInternal,
  target: ResolvedLinkEntityInternal,
) {
  return {
    id: linkKey(link),
    fromUri: link.fromUri,
    toUri: link.toUri,
    linkType: link.linkType,
    origin: link.origin,
    excerpt: link.excerpt,
    source: publicLinkEntity(source),
    target: publicLinkEntity(target),
  }
}

/** 按当前主体过滤 ContextMap（private 任务条目 / 相关链接不泄漏）。 */
async function filterContextMapForContext(
  map: ContextMap,
  context: GraphQLContext,
): Promise<ContextMap> {
  const cache = new Map<string, ResolvedLinkEntityInternal | null>()
  const checkVisible = async (uri: string): Promise<boolean> => {
    if (!cache.has(uri)) cache.set(uri, await resolveLinkEntityInternal(uri, context))
    const resolved = cache.get(uri) ?? null
    return resolved !== null && !resolved.hidden
  }
  const visibleTasks = new Map<string, boolean>()
  const tasks = await readTasks()
  for (const task of tasks) visibleTasks.set(task.id, canViewTask(task, context))
  const entryAllowed = (entry: ContextMap['entries'][number]): boolean => {
    if (entry.taskId === null) return true
    return visibleTasks.get(entry.taskId) === true
  }
  const links: ContextMap['links'] = []
  for (const link of map.links ?? []) {
    const fromVisible = await checkVisible(link.fromUri)
    if (!fromVisible) continue
    const toVisible = await checkVisible(link.toUri)
    if (!toVisible) continue
    links.push(link)
  }
  const entries: ContextMap['entries'] = []
  for (const entry of map.entries) {
    if (!entryAllowed(entry)) continue
    const related: NonNullable<ContextMap['entries'][number]['related']> = []
    for (const item of entry.related ?? []) {
      if (await checkVisible(item.uri)) related.push(item)
    }
    entries.push({ ...entry, related })
  }
  return { ...map, entries, links }
}

function parseJsonLiteral(ast: ValueNode): unknown {
  switch (ast.kind) {
    case Kind.STRING:
    case Kind.BOOLEAN:
      return ast.value
    case Kind.INT:
      return Number.parseInt(ast.value, 10)
    case Kind.FLOAT:
      return Number.parseFloat(ast.value)
    case Kind.NULL:
      return null
    case Kind.LIST:
      return ast.values.map(parseJsonLiteral)
    case Kind.OBJECT:
      return Object.fromEntries(
        ast.fields.map((field) => [field.name.value, parseJsonLiteral(field.value)]),
      )
    default:
      return null
  }
}

const JSONScalar = new GraphQLScalarType({
  name: 'JSON',
  description: 'Arbitrary JSON value',
  serialize: (value) => value,
  parseValue: (value) => value,
  parseLiteral: parseJsonLiteral,
})

/** 本地 daemon Token 鉴权：必须是有效 `wp_daemon_...` 且与当前工作区一致。 */
function requireLocalDaemon(context: GraphQLContext): { id: string; workspaceId: string; name: string } {
  const daemon = context.daemon ?? null
  if (daemon === null) {
    throw new GraphQLError('需要有效的本地 daemon Token（wp_daemon_...）', {
      extensions: { code: 'UNAUTHENTICATED' },
    })
  }
  if (daemon.workspaceId !== context.workspaceId) {
    throw new GraphQLError('daemon Token 与当前工作区不匹配', {
      extensions: { code: 'FORBIDDEN' },
    })
  }
  return daemon
}

export const resolvers = {
  Upload: GraphQLUpload,
  JSON: JSONScalar,
  User: {
    isInstanceAdmin: (user: { role?: UserRole | null; isInstanceAdmin?: boolean }) =>
      typeof user.isInstanceAdmin === 'boolean'
        ? user.isInstanceAdmin
        : isInstanceAdminRole(user.role),
  },
  Agent: {
    ownerless: (agent: { ownerless?: boolean }) => agent.ownerless === true,
    allowedProjectIds: (agent: { allowedProjectIds?: string[] }) => agent.allowedProjectIds ?? [],
    readOnly: (agent: { readOnly?: boolean }) => agent.readOnly === true,
  },
  Document: {
    uri: (document: { id: string }, _args: unknown, context: GraphQLContext) =>
      documentEntityUri(context.workspaceId, document.id),
    comments: (document: { comments?: unknown[] }) => document.comments ?? [],
  },
  TaskRelation: {
    direction: (relation: { direction?: string }) => relation.direction ?? 'outgoing',
  },
  AgentRunRecord: {
    executionMode: (record: { executionMode?: string | null }) => record.executionMode ?? 'server',
    policySnapshot: (record: { policySnapshot?: Record<string, unknown> | null }) =>
      record.policySnapshot === undefined || record.policySnapshot === null
        ? null
        : JSON.stringify(record.policySnapshot),
    retriedBy: (record: { runId: string }) => getAgentRunRetriedBy(record.runId),
    retryable: (record: { lifecycleState: Parameters<typeof isAgentRunRetryable>[0]['lifecycleState'] }) =>
      isAgentRunRetryable(record),
    uri: (record: { runId: string; workspaceId?: string | null }, _args: unknown, context: GraphQLContext) =>
      agentRunEntityUri(record.workspaceId ?? context.workspaceId, record.runId),
  },
  KeyResult: {
    percent: (keyResult: { current: number; target: number }) => keyResultPercent(keyResult),
  },
  Goal: {
    progress: async (
      goal: Parameters<typeof computeGoalProgressPure>[0],
      _args: unknown,
      context: GraphQLContext,
    ) => {
      if (goal.keyResults.length > 0 || goal.projectIds.length === 0) {
        return computeGoalProgressPure(goal)
      }
      const tasks = (await readTasks()).filter((task) => canViewTask(task, context))
      const progress = new Map<string, number>()
      for (const projectId of goal.projectIds) {
        const list = tasks.filter((task) => task.projectId === projectId)
        progress.set(
          projectId,
          list.length === 0
            ? 0
            : Math.round((list.filter((task) => task.status === 'completed').length / list.length) * 100),
        )
      }
      return computeGoalProgressPure(goal, progress)
    },
  },
  IntakeForm: {
    embedSnippet: (form: {
      token: string
      title: string
      embedEnabled: boolean
    }) => {
      if (!form.embedEnabled) return ''
      const base = resolvePublicUrl() ?? ''
      const src = `${base}/intake/${encodeURIComponent(form.token)}`
      const title = form.title.replace(/"/g, '&quot;')
      return `<iframe src="${src}" width="100%" height="720" style="border:1px solid #e5e7eb;border-radius:12px" title="${title}"></iframe>`
    },
  },
  WorkspaceInfo: {
    uri: (info: { workspaceId: string }) => workspaceUri(info.workspaceId),
    publicUrl: () => resolvePublicUrl(),
  },
  Area: {
    uri: (area: { id: string }, _args: unknown, context: GraphQLContext) =>
      areaUri(context.workspaceId, area.id),
  },
  Project: {
    uri: (
      project: { id: string; kind?: string | null; parentProjectId?: string | null },
      _args: unknown,
      context: GraphQLContext,
    ) => scopedProjectUri(context.workspaceId, project),
    kind: (project: { kind?: string }) => project.kind ?? 'main',
    parentProjectId: (project: { parentProjectId?: string | null }) =>
      project.parentProjectId ?? null,
    branch: (project: { branch?: unknown }) => project.branch ?? null,
    opencodeUsage: (project: { opencodeUsage?: unknown }) => project.opencodeUsage ?? null,
  },
  StageFile: {
    uri: (stage: { name: string }, _args: unknown, context: GraphQLContext) =>
      stageEntityUri(context.workspaceId, stage.name),
  },
  ContextMap: {
    links: (map: { links?: Array<{ fromUri: string; toUri: string; linkType: string; origin: string; excerpt: string | null }> }) =>
      map.links ?? [],
  },
  ContextEntry: {
    // 领域层的 'task-note' 映射为合法 GraphQL 枚举值 task_note。
    kind: (entry: { kind: string }) =>
      entry.kind === 'task-note' ? 'task_note' : entry.kind,
    related: (entry: { related?: Array<{ uri: string; linkType: string; direction: string }> }) =>
      entry.related ?? [],
  },
  Task: {
    blockers: (task: Task) =>
      typeof task.blockers === 'number' ? task.blockers : blockersForTask(task),
    engagement: (task: Task & { engagement?: TaskEngagement }) =>
      task.engagement ?? getTaskEngagement(task.id),
    commentCount: (task: Task) => countTaskComments(task.id),
    trackedMinutes: (task: Task) => trackedMinutesForTask(task.id),
    relations: (task: Task) => listTaskRelations(task.id),
    branchMeta: (task: Task) => task.branchMeta ?? null,
    uri: async (task: Task, _args: unknown, context: GraphQLContext) => {
      if (task.projectId === null) return taskEntityUri(context.workspaceId, task.id)
      const org = await getWorkspaceOrg()
      const project = org.projects.find((item) => item.id === task.projectId) ?? null
      return scopedTaskUri(context.workspaceId, task.id, project)
    },
  },
  Initiative: {
    projects: async (
      initiative: Awaited<ReturnType<typeof getInitiative>> & object,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      await ensureProjectAccess(context)
      const org = await getWorkspaceOrg()
      const ids = new Set((initiative as { projectIds: string[] }).projectIds)
      return org.projects
        .filter((project) => ids.has(project.id))
        .filter((project) => hasProjectCapabilityNow(context, project.id, 'view_project'))
    },
  },
  Expert: {
    uri: (expert: Expert, _args: unknown, context: GraphQLContext) =>
      expertEntityUri(context.workspaceId, expert.id),
    skillIds: (expert: Expert) => expert.skillIds ?? [],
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
    uri: (entry: MemoryEntry, _args: unknown, context: GraphQLContext) =>
      memoryEntityUri(context.workspaceId, entry.id),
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
  Milestone: {
    progress: async (milestone: Milestone, _args: unknown, context: GraphQLContext) => {
      const tasks = (await listTasks()).filter(
        (task) => task.milestoneId === milestone.id && canViewTask(task, context),
      )
      return milestoneProgress(tasks)
    },
  },
  Cycle: {
    progress: async (cycle: Cycle, _args: unknown, context: GraphQLContext) => {
      const tasks = (await listCycleTasks(cycle.id)).filter((task) => canViewTask(task, context))
      return cycleProgress(tasks)
    },
  },
  Module: {
    progress: async (module: Module, _args: unknown, context: GraphQLContext) => {
      const tasks = (await listModuleTasks(module.id)).filter((task) => canViewTask(task, context))
      return moduleProgress(tasks)
    },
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
    uri: (attachment: { id: string }, _args: unknown, context: GraphQLContext) =>
      attachmentEntityUri(context.workspaceId, attachment.id),
  },
  ReferenceEntry: {
    // 动态拼接站内固定内容地址（按当前请求的服务器地址 origin）。
    snapshot: (
      entry: {
        id: string
        snapshot?: {
          status: string
          title: string | null
          finalUrl: string | null
          fetchedAt: string
          bytes: number
          hash: string
          error: string | null
        } | null
      },
      _args: unknown,
      context: GraphQLContext,
    ) => {
      if (entry.snapshot === undefined || entry.snapshot === null) return null
      const origin = context.req !== null ? requestOrigin(context.req) : null
      return {
        ...entry.snapshot,
        contentUrl: contentAbsoluteUrl(origin, 'reference', entry.id),
      }
    },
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
      await ensureProjectAccess(context)
      const org = await getWorkspaceOrg()
      const allowed = context.agent?.allowedProjectIds ?? []
      const projects = org.projects
        .filter((project) => hasProjectCapabilityNow(context, project.id, 'view_project'))
        .filter((project) =>
          context.agent !== null && allowed.length > 0 ? allowed.includes(project.id) : true,
        )
      return { ...org, projects }
    },
    exportProjectConfig: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      const exported = await exportProjectConfig(args.projectId)
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project_config.exported',
        targetType: 'project',
        targetId: args.projectId,
        workspaceId: context.workspaceId,
        detail: `schemaVersion=${exported.schemaVersion}; yamlChars=${exported.yaml.length}; jsonChars=${exported.json.length}`,
      })
      return exported
    },
    tasks: async (_parent: unknown, args: TasksArgs, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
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
      await ensureProjectAccess(context)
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
    taskAgentPrompt: async (
      _parent: unknown,
      args: { taskId: string; maxChars?: number | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const task = await requireVisibleTask(args.taskId, context)
      const origin = context.req !== null ? requestOrigin(context.req) : null
      const org = await getWorkspaceOrg()
      const project = task.projectId ? org.projects.find((item) => item.id === task.projectId) ?? null : null
      const taskUriCanonical = scopedTaskUri(context.workspaceId, task.id, project)
      const [activity, backlinks, runs] = await Promise.all([
        listActivity(task.id),
        listBacklinks(taskUriCanonical),
        listAllAgentRunRecordsFiltered({ taskId: task.id, limit: 5 }),
      ])
      const documents: Array<{ id: string; title: string; kind: string; url?: string | null }> = []
      const seenDocIds = new Set<string>()
      await ensureProjectAccess(context)
      for (const link of backlinks) {
        const parsed = parseWorkingPlaneUri(link.fromUri)
        if (parsed === null || parsed.kind !== 'document' || seenDocIds.has(parsed.id)) continue
        seenDocIds.add(parsed.id)
        const doc = await getDocument(parsed.id)
        if (doc === null || !canViewDocument(doc, documentAccessFromContext(context))) continue
        if (
          doc.projectId === null
            ? context.projectAccess?.hasGuestMembership
            : !hasProjectCapabilityNow(context, doc.projectId, 'view_project')
        ) {
          continue
        }
        documents.push({
          id: doc.id,
          title: doc.title,
          kind: 'document',
          url: origin ? `${origin}/content/document/${doc.id}` : null,
        })
      }
      const branchInfo = projectBranchInfoFromProject(project)
      let gitAlignment = null
      if (branchInfo !== null) {
        try {
          const alignment = await detectGitBranchAlignment(branchInfo)
          gitAlignment = alignment.isGitRepo ? alignment : null
        } catch {
          gitAlignment = null
        }
      }
      return buildTaskAgentPrompt({
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
          priority: task.priority,
          bucket: task.bucket,
          notes: task.notes,
          tags: task.tags,
          dueDate: task.dueDate,
          projectId: task.projectId,
          proposalId: task.proposalId,
          estimate: task.estimate,
          delegate: task.delegate,
        },
        workspaceId: context.workspaceId,
        projectName: project?.name ?? null,
        projectBranch: branchInfo,
        gitAlignment,
        contentUrl: origin ? `${origin}/content/task/${task.id}` : null,
        memos: activity.memos.map((memo) => ({
          title: memo.title,
          summary: memo.summary,
          createdAt: memo.createdAt,
        })),
        submissions: activity.submissions.map((submission) => ({
          actorName: submission.actor.name,
          createdAt: submission.createdAt,
          hash: submission.hash,
          machine: submission.machine,
          note: submission.note,
          prUrl: submission.prUrl ?? null,
          commitUrl: submission.commitUrl ?? null,
          branch: submission.branch ?? null,
        })),
        acceptances: activity.acceptances.map((acceptance) => ({
          conclusion: acceptance.conclusion,
          reviewerName: acceptance.reviewer.name,
          createdAt: acceptance.createdAt,
          commit: acceptance.commit ?? null,
          comment: acceptance.comment ?? null,
        })),
        documents,
        recentRuns: runs.map((run) => ({
          runId: run.runId,
          role: run.role,
          status: run.status,
          lifecycleState: run.lifecycleState,
          model: run.model ?? null,
          startedAt: run.startedAt,
        })),
        maxChars: args.maxChars ?? undefined,
      })
    },
    activity: async (_parent: unknown, args: { taskId: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'ACTIVITY_READ')
      const task = await requireVisibleTask(args.taskId, context)
      if (principal.kind === 'agent') {
        await trackAgentTaskEngagementSafe(context, task, { reads: 1 }, 'read')
      }
      return listActivity(args.taskId)
    },
    taskComments: async (
      _parent: unknown,
      args: { taskId: string; limit?: number | null; cursor?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      await requireVisibleTask(args.taskId, context)
      try {
        return await listTaskComments(args.taskId, {
          limit: args.limit ?? null,
          cursor: args.cursor ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    trashTasks: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      await purgeExpiredTrash()
      const [entries, settings] = await Promise.all([listTrashEntries(), getTrashSettings()])
      return entries
        .filter((entry) => canViewTask(entry.task, context))
        .map((entry) => toTaskTrashEntryView(entry, settings.retentionDays))
    },
    trashSettings: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      return getTrashSettings()
    },
    taskAcceptances: async (
      _parent: unknown,
      args: { taskId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      await requireVisibleTask(args.taskId, context)
      const activity = await listActivity(args.taskId)
      return activity.acceptances
    },
    taskDecisionEvidence: async (
      _parent: unknown,
      args: { taskId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      await requireVisibleTask(args.taskId, context)
      return listDecisionEvidenceForTask(args.taskId)
    },
    runDecisionEvidence: async (
      _parent: unknown,
      args: { runId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_READ')
      const record = await requireVisibleRunRecord(args.runId, context)
      return listDecisionEvidenceForRun(record.runId)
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
    contextMap: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const map = await rebuildContextMap()
      return filterContextMapForContext(map, context)
    },
    researchReports: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      if (context.projectAccess?.hasGuestMembership) return []
      return listResearch()
    },
    researchReport: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const legacy = await getResearch(args.id)
      if (legacy !== null) {
        return context.projectAccess?.hasGuestMembership ? null : legacy
      }
      const researchAttachments = await listAttachments(null, 'research')
      const attachment = researchAttachments.find((item) => item.id === args.id)
      if (attachment === undefined) return null
      if (!hasProjectCapabilityNow(context, attachment.projectId, 'view_project')) return null
      return {
        id: attachment.id,
        title: attachment.title || attachment.filename,
        summary: attachment.summary,
        file: `Attachments/${attachment.id}.bin`,
        createdAt: attachment.createdAt,
        bodyUrl: attachment.url,
      }
    },
    researchBody: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const legacy = await getResearch(args.id)
      if (legacy === null) {
        const researchAttachments = await listAttachments(null, 'research')
        const attachment = researchAttachments.find((item) => item.id === args.id)
        if (
          attachment !== undefined &&
          !hasProjectCapabilityNow(context, attachment.projectId, 'view_project')
        ) {
          return null
        }
      } else if (context.projectAccess?.hasGuestMembership) {
        return null
      }
      return readResearchBody(args.id)
    },
    stages: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      await ensureProjectAccess(context)
      if (context.projectAccess?.hasGuestMembership) {
        throw new GraphQLError('访客仅可访问被邀请项目', { extensions: { code: 'FORBIDDEN' } })
      }
      return listStage()
    },
    stageBody: async (_parent: unknown, args: { name: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      await ensureProjectAccess(context)
      if (context.projectAccess?.hasGuestMembership) {
        throw new GraphQLError('访客仅可访问被邀请项目', { extensions: { code: 'FORBIDDEN' } })
      }
      return readStage(args.name)
    },
    gitTree: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      await ensureProjectAccess(context)
      if (context.projectAccess?.hasGuestMembership) {
        throw new GraphQLError('访客仅可访问被邀请项目', { extensions: { code: 'FORBIDDEN' } })
      }
      return gitTree()
    },
    readme: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'REPO_READ')
      await ensureProjectAccess(context)
      if (context.projectAccess?.hasGuestMembership) {
        throw new GraphQLError('访客仅可访问被邀请项目', { extensions: { code: 'FORBIDDEN' } })
      }
      return readReadme()
    },
    attachments: async (
      _parent: unknown,
      args: { projectId?: string | null; kind?: 'general' | 'stage' | 'research' | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const items = await listAttachments(args.projectId ?? null, args.kind ?? null)
      const allowed = context.agent?.allowedProjectIds ?? []
      return items
        .filter((item) => hasProjectCapabilityNow(context, item.projectId, 'view_project'))
        .filter((item) =>
          context.agent !== null && allowed.length > 0 ? allowed.includes(item.projectId) : true,
        )
    },
    referenceEntries: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const items = await listReferences(args.projectId ?? null)
      const allowed = context.agent?.allowedProjectIds ?? []
      return items
        .filter((item) => hasProjectCapabilityNow(context, item.projectId, 'view_project'))
        .filter((item) =>
          context.agent !== null && allowed.length > 0 ? allowed.includes(item.projectId) : true,
        )
    },
    retroEntries: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const items = await listRetroEntries(args.projectId ?? null)
      const allowed = context.agent?.allowedProjectIds ?? []
      return items
        .filter((item) => hasProjectCapabilityNow(context, item.projectId, 'view_project'))
        .filter((item) =>
          context.agent !== null && allowed.length > 0 ? allowed.includes(item.projectId) : true,
        )
    },
    proposals: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const items = await listProposals(args.projectId ?? null)
      const allowed = context.agent?.allowedProjectIds ?? []
      return items
        .filter((proposal) => hasProjectCapabilityNow(context, proposal.projectId, 'view_project'))
        .filter((proposal) =>
          context.agent !== null && allowed.length > 0 ? allowed.includes(proposal.projectId) : true,
        )
    },
    proposal: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const proposal = await getProposal(args.id)
      if (proposal === null) return null
      if (!hasProjectCapabilityNow(context, proposal.projectId, 'view_project')) return null
      const allowed = context.agent?.allowedProjectIds ?? []
      if (context.agent !== null && allowed.length > 0 && !allowed.includes(proposal.projectId)) {
        return null
      }
      return proposal
    },
    projectBranches: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      const branches = await listProjectBranches(args.projectId)
      await ensureProjectAccess(context)
      const allowed = context.agent?.allowedProjectIds ?? []
      return branches
        .filter((branch) => hasProjectCapabilityNow(context, branch.id, 'view_project'))
        .filter((branch) =>
          context.agent !== null && allowed.length > 0 ? allowed.includes(branch.id) : true,
        )
    },
    projectRevisions: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return listProjectRevisions(args.projectId)
    },
    mergeRequests: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      await ensureProjectAccess(context)
      const items = await listMergeRequests(args.projectId)
      const allowed = context.agent?.allowedProjectIds ?? []
      return items.filter((mr) => {
        if (
          !hasProjectCapabilityNow(context, mr.sourceBranchId, 'view_project') ||
          !hasProjectCapabilityNow(context, mr.targetProjectId, 'view_project')
        ) {
          return false
        }
        if (context.agent !== null && allowed.length > 0) {
          return allowed.includes(mr.sourceBranchId) && allowed.includes(mr.targetProjectId)
        }
        return true
      })
    },
    mergeRequest: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const mr = await getMergeRequest(args.id)
      if (mr === null) return null
      await ensureProjectAccess(context)
      if (
        !hasProjectCapabilityNow(context, mr.sourceBranchId, 'view_project') ||
        !hasProjectCapabilityNow(context, mr.targetProjectId, 'view_project')
      ) {
        return null
      }
      const allowed = context.agent?.allowedProjectIds ?? []
      if (
        context.agent !== null &&
        allowed.length > 0 &&
        (!allowed.includes(mr.sourceBranchId) || !allowed.includes(mr.targetProjectId))
      ) {
        return null
      }
      return mr
    },
    mergeRecords: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return listMergeRecords(args.projectId)
    },
    rollbackRecords: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return listRollbackRecords(args.projectId)
    },
    projectBranchDiff: async (
      _parent: unknown,
      args: { branchId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.branchId, context)
      try {
        return await getBranchDiffPreview(args.branchId)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    compareBranchProjectConfig: async (
      _parent: unknown,
      args: { sourceBranchId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const branch = await getProjectRecord(args.sourceBranchId)
      if (branch === null || branch.kind !== 'branch' || branch.parentProjectId === null) {
        throw new GraphQLError('分支不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireVisibleProject(branch.parentProjectId, context)
      await requireVisibleProject(branch.id, context)
      try {
        return await compareBranchProjectConfig(args.sourceBranchId)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },

    savedViews: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      const views = await listSavedViews(args.projectId ?? null)
      return views
        .filter((view) => canViewSavedView(view, principal.id))
        .filter((view) =>
          view.projectId === null
            ? !context.projectAccess?.hasGuestMembership
            : hasProjectCapabilityNow(context, view.projectId, 'view_project'),
        )
    },
    savedView: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_READ')
      const view = await getSavedView(args.id)
      if (view === null || !canViewSavedView(view, principal.id)) return null
      return view
    },

    projectMilestones: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return listMilestones(args.projectId)
    },
    projectCycles: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return listCycles(args.projectId)
    },
    cycle: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const cycle = await getCycle(args.id)
      if (cycle === null) return null
      await requireVisibleProject(cycle.projectId, context)
      return cycle
    },
    projectModules: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return listModules(args.projectId)
    },
    module: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const module = await getModule(args.id)
      if (module === null) return null
      await requireVisibleProject(module.projectId, context)
      return module
    },
    projectTaskTypes: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return listTaskTypes(args.projectId)
    },
    taskType: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const taskType = await getTaskType(args.id)
      if (taskType === null) return null
      await requireVisibleProject(taskType.projectId, context)
      return taskType
    },
    projectCustomFields: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return listCustomFields(args.projectId)
    },
    projectCustomField: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const field = await getCustomField(args.id)
      if (field === null) return null
      await requireVisibleProject(field.projectId, context)
      return field
    },
    projectUpdates: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return listProjectUpdates(args.projectId)
    },
    projectUpdateDraft: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      await requireVisibleProject(args.projectId, context)
      return generateProjectUpdateDraft(context, args.projectId)
    },
    projectUpdateReminder: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return getProjectUpdateReminder(args.projectId)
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
    agentRunEvents: async (
      _parent: unknown,
      args: { runId: string; afterSeq?: number | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const record = await requireVisibleRunRecord(args.runId, context)
      const replay = await listDurableRunEvents(record.runId, args.afterSeq ?? 0)
      if (replay.resyncRequired) {
        return [
          {
            ...buildAgentRunResyncPayload({
              workspaceId: context.workspaceId,
              runId: record.runId,
              taskId: record.taskId,
              role: record.role,
              model: record.model,
              seq: replay.prunedBefore,
              reason: 'event_history_window_exceeded',
            }),
          },
        ]
      }
      return replay.events.map(durableEventToAgentRunEvent)
    },
    localRuntimes: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      // daemon Token 也允许读取当前工作区的 Runtime 列表（供桌面 App 显示 Runtime 状态）。
      if (!context.daemon) requirePrincipal(context, 'TASKS_READ')
      return listLocalRuntimesView()
    },
    localDaemonTokens: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      await requireWorkspaceManager(context)
      return listLocalDaemonTokens()
    },
    projectRepositories: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      return listProjectRepositories()
    },
    projectRepository: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      await requireVisibleProject(args.projectId, context)
      return getProjectRepository(args.projectId)
    },
    taskAgentSession: async (
      _parent: unknown,
      args: { taskId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const task = await requireVisibleTask(args.taskId, context)
      const runs = [...(await listAgentRunRecords(task.id, 50))].sort((a, b) =>
        b.startedAt.localeCompare(a.startedAt),
      )
      const active = runs.find(
        (run) =>
          run.lifecycleState === 'queued' ||
          run.lifecycleState === 'running' ||
          run.lifecycleState === 'waiting_approval' ||
          run.lifecycleState === 'waiting_input',
      )
      const latest = active ?? runs[0] ?? null
      let state = 'idle'
      if (active !== undefined) {
        state =
          active.lifecycleState === 'waiting_approval' ||
          active.lifecycleState === 'waiting_input'
            ? 'waiting_input'
            : 'active'
      } else if (latest !== null) {
        switch (latest.lifecycleState) {
          case 'completed':
            state = 'completed'
            break
          case 'failed':
            state = 'failed'
            break
          case 'cancelled':
            state = 'cancelled'
            break
          default:
            state = 'idle'
        }
      }
      const events =
        latest !== null
          ? (await listDurableRunEvents(latest.runId, 0)).events.map(durableEventToAgentRunEvent)
          : []
      return {
        taskId: task.id,
        delegate: task.delegate ?? null,
        state,
        activeRunId: active?.runId ?? null,
        latestRun: latest,
        runs,
        events,
      }
    },
    // —— Inbox 通知中心 ——
    inbox: async (
      _parent: unknown,
      args: {
        filter?: {
          unreadOnly?: boolean | null
          priority?: NotificationPriority | null
          includeSnoozed?: boolean | null
          mentionsOnly?: boolean | null
          kind?: NotificationKind | null
          bookmarkedOnly?: boolean | null
          archivedOnly?: boolean | null
          includeArchived?: boolean | null
        } | null
      },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      const notifications = await listInboxNotifications(user.id, args.filter ?? {})
      const tasks = new Map<string, Task | null>()
      const visible: typeof notifications = []
      for (const notification of notifications) {
        if (notification.taskId === null) {
          visible.push(notification)
          continue
        }
        if (!tasks.has(notification.taskId)) {
          tasks.set(notification.taskId, await getTask(notification.taskId))
        }
        const task = tasks.get(notification.taskId) ?? null
        if (task === null) continue
        if (!canViewTask(task, { user, agent: null })) continue
        visible.push(notification)
      }
      return visible
    },
    inboxUnreadCount: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const user = requireUser(context)
      // 复用 inbox 过滤后的可见性口径，避免已删除 / 私有任务残留未读数。
      const notifications = await listInboxNotifications(user.id, {})
      let count = 0
      for (const notification of notifications) {
        if (notification.readAt !== null) continue
        if (notification.taskId !== null) {
          const task = await getTask(notification.taskId)
          if (task === null || !canViewTask(task, { user, agent: null })) continue
        }
        count += 1
      }
      return count
    },
    taskSubscriptions: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const user = requireUser(context)
      return listTaskSubscriptions(user.id)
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
    skills: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      await requireSkillReader(context)
      if (args.projectId !== undefined && args.projectId !== null && args.projectId.length > 0) {
        await requireVisibleProject(args.projectId, context)
        return listApplicableSkills(args.projectId)
      }
      return listSkills()
    },
    skill: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ): Promise<Skill | null> => {
      await requireSkillReader(context)
      const skill = await getSkill(args.id)
      if (skill === null) return null
      if (skill.projectId !== null) {
        const allowed = context.agent?.allowedProjectIds ?? []
        if (context.agent !== null && allowed.length > 0 && !allowed.includes(skill.projectId)) {
          return null
        }
      }
      return skill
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
    // —— 上下文链接 / 引用 / 反链 ——
    entityLinks: async (
      _parent: unknown,
      args: { uri?: string | null; kind?: string | null; id?: string | null; linkType?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const uri = resolveLinkInputUri(args, context.workspaceId)
      const requested = await resolveLinkEntityInternal(uri, context)
      if (requested === null || requested.hidden || !requested.exists) return []
      let links = await listOutgoingLinks(uri)
      if (args.linkType !== undefined && args.linkType !== null) {
        links = links.filter((link) => link.linkType === args.linkType)
      }
      const cache = new Map<string, ResolvedLinkEntityInternal | null>()
      const results = await Promise.all(links.map((link) => buildGraphQLLink(link, context, cache)))
      return results.filter((item): item is NonNullable<typeof item> => item !== null)
    },
    entityBacklinks: async (
      _parent: unknown,
      args: { uri?: string | null; kind?: string | null; id?: string | null; linkType?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const uri = resolveLinkInputUri(args, context.workspaceId)
      const requested = await resolveLinkEntityInternal(uri, context)
      if (requested === null || requested.hidden || !requested.exists) return []
      let links = await listBacklinks(uri)
      if (args.linkType !== undefined && args.linkType !== null) {
        links = links.filter((link) => link.linkType === args.linkType)
      }
      const cache = new Map<string, ResolvedLinkEntityInternal | null>()
      const results = await Promise.all(links.map((link) => buildGraphQLLink(link, context, cache)))
      return results.filter((item): item is NonNullable<typeof item> => item !== null)
    },
    resolveEntity: async (
      _parent: unknown,
      args: { uri: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const normalized = normalizeWorkingPlaneUri(args.uri)
      if (normalized === null) {
        throw new GraphQLError('workingplane URI 格式不合法', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const parsed = parseWorkingPlaneUri(normalized)
      if (parsed === null || parsed.workspaceId !== context.workspaceId) {
        throw new GraphQLError('链接 URI 不属于当前工作区', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const resolved = await resolveLinkEntityInternal(normalized, context)
      if (resolved === null || resolved.hidden || !resolved.exists) return null
      return publicLinkEntity(resolved)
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
        projectId?: string | null
        actor?: string | null
        targetType?: string | null
        targetId?: string | null
        from?: string | null
        to?: string | null
        limit?: number | null
        offset?: number | null
      },
      context: GraphQLContext,
    ) => {
      const account = requireInstanceAdmin(context)
      let result
      try {
        result = await getInstanceAuditLog({
          action: args.action ?? null,
          workspaceId: args.workspaceId ?? null,
          projectId: args.projectId ?? null,
          actor: args.actor ?? null,
          targetType: args.targetType ?? null,
          targetId: args.targetId ?? null,
          from: args.from ?? null,
          to: args.to ?? null,
          limit: args.limit ?? null,
          offset: args.offset ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'audit_log.read',
        targetType: 'audit_log',
        targetId: 'instance',
        workspaceId: args.workspaceId ?? context.workspaceId,
        projectId: args.projectId ?? null,
        detail: `scope=instance; action=${args.action ?? '-'}; workspaceId=${args.workspaceId ?? '-'}; projectId=${args.projectId ?? '-'}; actor=${args.actor ?? '-'}; targetType=${args.targetType ?? '-'}; targetId=${args.targetId ?? '-'}; from=${args.from ?? '-'}; to=${args.to ?? '-'}; limit=${args.limit ?? 50}; offset=${args.offset ?? 0}`,
      })
      return {
        total: result.total,
        events: result.events.map((event) => redactAuditEvent(event)),
      }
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
      args: {
        action?: string | null
        projectId?: string | null
        actor?: string | null
        targetType?: string | null
        targetId?: string | null
        from?: string | null
        to?: string | null
        limit?: number | null
        offset?: number | null
      },
      context: GraphQLContext,
    ) => {
      const account = await requireWorkspaceAdminView(context)
      let result
      try {
        result = await listAuditEvents({
          action: args.action ?? null,
          workspaceId: context.workspaceId,
          projectId: args.projectId ?? null,
          actor: args.actor ?? null,
          targetType: args.targetType ?? null,
          targetId: args.targetId ?? null,
          from: args.from ?? null,
          to: args.to ?? null,
          limit: args.limit ?? null,
          offset: args.offset ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'audit_log.read',
        targetType: 'audit_log',
        targetId: context.workspaceId,
        workspaceId: context.workspaceId,
        detail: `scope=workspace; action=${args.action ?? '-'}; projectId=${args.projectId ?? '-'}; actor=${args.actor ?? '-'}; targetType=${args.targetType ?? '-'}; targetId=${args.targetId ?? '-'}; from=${args.from ?? '-'}; to=${args.to ?? '-'}; limit=${args.limit ?? 50}; offset=${args.offset ?? 0}`,
      })
      return {
        total: result.total,
        events: result.events.map((event) => redactAuditEvent(event)),
      }
    },
    exportAuditLog: async (
      _parent: unknown,
      args: {
        format: 'csv' | 'json'
        filter?: {
          projectId?: string | null
          action?: string | null
          actor?: string | null
          targetType?: string | null
          targetId?: string | null
          from?: string | null
          to?: string | null
        } | null
      },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const filter = args.filter ?? {}
      let events
      try {
        events = await exportAuditEvents({
          workspaceId: context.workspaceId,
          projectId: filter.projectId ?? null,
          action: filter.action ?? null,
          actor: filter.actor ?? null,
          targetType: filter.targetType ?? null,
          targetId: filter.targetId ?? null,
          from: filter.from ?? null,
          to: filter.to ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      const content = args.format === 'csv' ? formatAuditCsv(events) : formatAuditJson(events)
      await appendAuditEvent({
        actor: audit,
        action: 'audit_log.exported',
        targetType: 'audit_log',
        targetId: context.workspaceId,
        workspaceId: context.workspaceId,
        detail: `format=${args.format}; count=${events.length}; action=${filter.action ?? '-'}; projectId=${filter.projectId ?? '-'}; actor=${filter.actor ?? '-'}; targetType=${filter.targetType ?? '-'}; targetId=${filter.targetId ?? '-'}; from=${filter.from ?? '-'}; to=${filter.to ?? '-'}`,
      })
      return content
    },
    // —— Plane P2-6a：敏感数据只读扫描 ——
    sensitiveScanResult: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      return getSensitiveScanResult()
    },
    sensitiveScanRules: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listSensitiveRules()
    },
    sensitiveScanAllowlist: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      return getSensitiveScanAllowlist()
    },
    auditForwarders: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      return (await listAuditForwarders()).map(toAuditForwarderView)
    },
    auditForwardDeliveries: async (
      _parent: unknown,
      args: { forwarderId?: string | null; limit?: number | null },
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      return listAuditForwardDeliveries(args.forwarderId ?? null, args.limit ?? 50)
    },
    notificationPreferences: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      return getNotificationPreference(user.id)
    },
    initiatives: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const items = await listInitiatives()
      return items.filter((item) => {
        if (item.projectIds.length === 0) return !context.projectAccess?.hasGuestMembership
        return item.projectIds.some((projectId) =>
          hasProjectCapabilityNow(context, projectId, 'view_project'),
        )
      })
    },
    initiative: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const item = await getInitiative(args.id)
      if (item === null) return null
      if (item.projectIds.length === 0) {
        return context.projectAccess?.hasGuestMembership ? null : item
      }
      return item.projectIds.some((projectId) =>
        hasProjectCapabilityNow(context, projectId, 'view_project'),
      )
        ? item
        : null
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
    // —— Linear P1：搜索 / 洞察 / Review 队列 / Triage / 关系与工作流 / Automations / Guidance / Connectors / Documents ——
    search: async (
      _parent: unknown,
      args: { query: string; limit?: number | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      return searchWorkspace(context, args.query, args.limit ?? null)
    },
    insights: async (
      _parent: unknown,
      args: { filter?: Record<string, unknown> | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      return getTaskInsights(context, (args.filter ?? {}) as never)
    },
    portfolio: async (
      _parent: unknown,
      args: { initiativeId?: string | null; projectIds?: string[] | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      try {
        return await getPortfolioReport(context, {
          initiativeId: args.initiativeId ?? null,
          projectIds: args.projectIds ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    projectBranchAlignment: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      await requireVisibleProject(args.projectId, context)
      const org = await getWorkspaceOrg()
      const project = org.projects.find((item) => item.id === args.projectId)
      const branchInfo = projectBranchInfoFromProject(project)
      if (branchInfo === null) {
        throw new GraphQLError('项目不是 Project Branch', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      return detectGitBranchAlignment(branchInfo)
    },
    rules: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      if (args.projectId !== undefined && args.projectId !== null && args.projectId.length > 0) {
        await requireVisibleProject(args.projectId, context)
        return listRules(args.projectId)
      }
      const list = await listRules()
      return list.filter((rule) =>
        rule.projectId === null || hasProjectCapabilityNow(context, rule.projectId, 'view_project'),
      )
    },
    rule: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      const rule = await getRule(args.id)
      if (rule === null) return null
      if (rule.projectId !== null && !hasProjectCapabilityNow(context, rule.projectId, 'view_project')) return null
      return rule
    },
    ruleTemplates: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      return RULE_TEMPLATES
    },
    ruleRuns: async (
      _parent: unknown,
      args: { ruleId?: string | null; taskId?: string | null; limit?: number | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      return listRuleRuns({ ruleId: args.ruleId ?? null, taskId: args.taskId ?? null, limit: args.limit ?? null })
    },
    taskRecurrences: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      if (args.projectId !== undefined && args.projectId !== null && args.projectId.length > 0) {
        await requireVisibleProject(args.projectId, context)
        return listTaskRecurrences(args.projectId)
      }
      const list = await listTaskRecurrences()
      return list.filter((item) =>
        item.template.projectId === null ||
        hasProjectCapabilityNow(context, item.template.projectId, 'view_project'),
      )
    },
    meetingCaptures: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      if (args.projectId !== undefined && args.projectId !== null && args.projectId.length > 0) {
        await requireVisibleProject(args.projectId, context)
        return listMeetingCaptures(args.projectId)
      }
      const captures = await listMeetingCaptures()
      return captures.filter((capture) =>
        hasProjectCapabilityNow(context, capture.projectId, 'view_project'),
      )
    },
    meetingCapture: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      const capture = await getMeetingCapture(args.id)
      if (capture === null) return null
      await requireVisibleProject(capture.projectId, context)
      return capture
    },
    recordTables: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listRecordTables()
    },
    recordTable: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return getRecordTable(args.id)
    },
    records: async (_parent: unknown, args: { tableId: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listRecords(args.tableId)
    },
    projectTimeline: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      try {
        return await getProjectTimeline(context, args.projectId)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    portfolioTimeline: async (
      _parent: unknown,
      args: { projectIds?: string[] | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      return getPortfolioTimeline(context, args.projectIds ?? null)
    },
    taskApprovals: async (
      _parent: unknown,
      args: { taskId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      await requireVisibleTask(args.taskId, context)
      return listTaskApprovals(args.taskId)
    },
    approval: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      const approval = await getApproval(args.id)
      if (approval === null) return null
      await requireVisibleTask(approval.taskId, context)
      return approval
    },
    attachmentAnnotations: async (
      _parent: unknown,
      args: { attachmentId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const attachments = await listAttachments()
      const attachment = attachments.find((item) => item.id === args.attachmentId)
      if (attachment === undefined) throw new GraphQLError('附件不存在或无权访问', { extensions: { code: 'NOT_FOUND' } })
      if (attachment.projectId !== null) await requireVisibleProject(attachment.projectId, context)
      return listAttachmentAnnotations(args.attachmentId)
    },
    dashboards: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      const dashboards = await listDashboards()
      const visible: typeof dashboards = []
      for (const dashboard of dashboards) {
        if (args.projectId !== undefined && args.projectId !== null && args.projectId.length > 0) {
          if (dashboard.projectId !== args.projectId) continue
        }
        if (await canViewDashboard(context, dashboard)) visible.push(dashboard)
      }
      return visible
    },
    dashboard: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      const dashboard = await getDashboard(args.id)
      if (dashboard === null) return null
      return (await canViewDashboard(context, dashboard)) ? dashboard : null
    },
    dashboardData: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      return getDashboardData(args.id, context)
    },
    goals: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const goals = await listGoals()
      return goals.filter((goal) => {
        if (args.projectId !== undefined && args.projectId !== null && args.projectId.length > 0) {
          if (!goal.projectIds.includes(args.projectId)) return false
        }
        if (goal.projectIds.length === 0) return context.projectAccess?.hasGuestMembership !== true
        return goal.projectIds.some((projectId) =>
          hasProjectCapabilityNow(context, projectId, 'view_project'),
        )
      })
    },
    goal: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const goal = await getGoal(args.id)
      if (goal === null) return null
      if (goal.projectIds.length === 0) {
        return context.projectAccess?.hasGuestMembership === true ? null : goal
      }
      return goal.projectIds.some((projectId) =>
        hasProjectCapabilityNow(context, projectId, 'view_project'),
      )
        ? goal
        : null
    },
    projectTemplates: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listProjectTemplates()
    },
    projectTemplate: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return getProjectTemplatePreview(args.id)
    },
    workload: async (
      _parent: unknown,
      args: { from?: string | null; to?: string | null; projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      await ensureProjectAccess(context)
      if (args.projectId !== undefined && args.projectId !== null && args.projectId.length > 0) {
        await requireVisibleProject(args.projectId, context)
      }
      return getWorkloadReport(context, {
        from: args.from ?? null,
        to: args.to ?? null,
        projectId: args.projectId ?? null,
      })
    },
    workloadCapacity: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return getWorkloadCapacity()
    },
    reviewQueue: async (
      _parent: unknown,
      args: { filter?: { state?: string | null; projectId?: string | null } | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      if (args.filter?.projectId !== undefined && args.filter?.projectId !== null) {
        await requireVisibleProject(args.filter.projectId, context)
      }
      return listReviewQueue(context, {
        state: (args.filter?.state ?? null) as never,
        projectId: args.filter?.projectId ?? null,
      })
    },
    triageQueue: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      if (args.projectId !== undefined && args.projectId !== null) {
        await requireVisibleProject(args.projectId, context)
      }
      const tasks = await listTriageQueue({ projectId: args.projectId ?? null })
      return tasks.filter((task) => canViewTask(task, context))
    },
    triageRules: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listTriageRules()
    },
    taskRelations: async (
      _parent: unknown,
      args: { taskId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      if (args.taskId !== undefined && args.taskId !== null) {
        await requireVisibleTask(args.taskId, context)
      }
      const relations = await listTaskRelations(args.taskId ?? null)
      const tasks = await listTasks()
      const visibleIds = new Set(
        tasks.filter((task) => canViewTask(task, context)).map((task) => task.id),
      )
      return relations.filter(
        (relation) => visibleIds.has(relation.taskId) && visibleIds.has(relation.relatedTaskId),
      )
    },
    projectWorkflowSettings: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      return toGraphQLWorkflowSettings(await getProjectWorkflowSettings(args.projectId))
    },
    automations: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listAutomations()
    },
    automation: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return getAutomation(args.id)
    },
    automationRuns: async (
      _parent: unknown,
      args: { automationId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      const runs = await listAutomationRuns(args.automationId)
      const result = []
      for (const run of runs) {
        if (await isAgentRunVisible(run.taskId, context)) result.push(run)
      }
      return result
    },
    agentGuidance: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      if (args.projectId !== undefined && args.projectId !== null) {
        await requireVisibleProject(args.projectId, context)
      }
      const [workspace, project, effective] = await Promise.all([
        getWorkspaceGuidance(),
        args.projectId !== undefined && args.projectId !== null
          ? getProjectGuidance(args.projectId)
          : Promise.resolve(null),
        getEffectiveAgentGuidance(args.projectId ?? null),
      ])
      return {
        workspace,
        project,
        effective: {
          body: effective.body,
          source: effective.source,
          version: effective.version,
          updatedBy: effective.updatedBy,
          updatedAt: effective.updatedAt,
        },
      }
    },
    mcpConnectors: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return listMcpConnectors()
    },
    webhookEndpoints: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      await requireWorkspaceManager(context)
      const endpoints = await listWebhookEndpoints()
      return endpoints.map(toWebhookEndpointView)
    },
    webhookEndpoint: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      const endpoint = await getWebhookEndpoint(args.id)
      return endpoint === null ? null : toWebhookEndpointView(endpoint)
    },
    shareLinks: async (
      _parent: unknown,
      args: { resourceKind?: string | null; resourceId?: string | null },
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      try {
        const links = await listShareLinks({
          resourceKind: args.resourceKind ?? null,
          resourceId: args.resourceId ?? null,
        })
        return links.map((link) => toShareLinkView(link))
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    intakeForms: async (
      _parent: unknown,
      args: { projectId?: string | null },
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      try {
        return await listIntakeForms({ projectId: args.projectId ?? null })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    intakeForm: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      return getIntakeForm(args.id)
    },
    projectMembers: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await requireVisibleProject(args.projectId, context)
      await requireProjectCapability(context, args.projectId, 'manage_project_members')
      return listProjectMembers({ projectId: args.projectId })
    },
    worklogs: async (
      _parent: unknown,
      args: { filter?: WorklogFilter | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const data = await loadVisibleWorklogs(context, args.filter ?? null)
      return data.logs
    },
    activeTimer: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_READ')
      const timer = await getActiveTimer(principal.id)
      if (timer === null) return null
      const task = await getTask(timer.taskId)
      if (task === null || !canViewTask(task, context)) return null
      return timer
    },
    worklogReport: async (
      _parent: unknown,
      args: { filter?: WorklogFilter | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const data = await loadVisibleWorklogs(context, args.filter ?? null)
      return buildWorklogReport(data.logs, {
        userName: data.userName,
        taskTitle: data.taskTitle,
        projectIdForTask: data.projectIdForTask,
      })
    },
    exportWorklogsCsv: async (
      _parent: unknown,
      args: { filter?: WorklogFilter | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      const data = await loadVisibleWorklogs(context, args.filter ?? null)
      const csv = formatWorklogsCsv(data.logs, {
        userName: data.userName,
        taskTitle: data.taskTitle,
        projectIdForTask: data.projectIdForTask,
        projectName: data.projectName,
      })
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'worklog.csv_exported',
        targetType: 'worklog',
        targetId: context.workspaceId,
        workspaceId: context.workspaceId,
        detail: `count=${data.logs.length}; taskId=${args.filter?.taskId ?? '-'}; userId=${args.filter?.userId ?? '-'}; projectId=${args.filter?.projectId ?? '-'}; from=${args.filter?.from ?? '-'}; to=${args.filter?.to ?? '-'}`,
      })
      return csv
    },
    webhookDeliveries: async (
      _parent: unknown,
      args: { endpointId?: string | null; limit?: number | null; cursor?: string | null },
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      try {
        const page = await listWebhookDeliveries({
          endpointId: args.endpointId ?? null,
          limit: args.limit ?? null,
          cursor: args.cursor ?? null,
        })
        return {
          deliveries: page.deliveries.map(toWebhookDeliveryView),
          totalCount: page.totalCount,
          nextCursor: page.nextCursor,
        }
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    mcpConnector: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return getMcpConnector(args.id)
    },
    probeMcpConnector: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      await requireWorkspaceManager(context)
      const connector = await getMcpConnector(args.id)
      if (connector === null) throw new GraphQLError('MCP connector 不存在', { extensions: { code: 'BAD_USER_INPUT' } })
      try {
        const result = await probeMcpConnector(connector)
        return {
          tools: result.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: JSON.stringify(tool.inputSchema),
            readOnlyHint: tool.annotations?.readOnlyHint ?? null,
          })),
          allowed: result.allowed,
          denied: result.denied,
        }
      } catch (cause) {
        throw new GraphQLError(cause instanceof Error ? cause.message : '探测 MCP connector 失败', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
    },
    documents: async (
      _parent: unknown,
      args: { projectId?: string | null; scope?: 'workspace' | 'project' | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const access = documentAccessFromContext(context)
      const docs = await listDocuments()
      const allowedProjects = context.agent?.allowedProjectIds ?? []
      return docs
        .filter((doc) => canViewDocument(doc, access))
        .filter((doc) =>
          doc.projectId === null
            ? !context.projectAccess?.hasGuestMembership
            : hasProjectCapabilityNow(context, doc.projectId, 'view_project'),
        )
        .filter((doc) => {
          if (context.agent === null || allowedProjects.length === 0) return true
          return doc.projectId === null || allowedProjects.includes(doc.projectId)
        })
        .filter((doc) => (args.scope ? doc.scope === args.scope : true))
        .filter((doc) =>
          args.projectId !== undefined && args.projectId !== null
            ? doc.projectId === args.projectId
            : true,
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    document: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const doc = await getDocument(args.id)
      if (doc === null || !canViewDocument(doc, documentAccessFromContext(context))) return null
      if (
        doc.projectId === null
          ? context.projectAccess?.hasGuestMembership
          : !hasProjectCapabilityNow(context, doc.projectId, 'view_project')
      ) {
        return null
      }
      const allowed = context.agent?.allowedProjectIds ?? []
      if (context.agent !== null && allowed.length > 0 && doc.projectId !== null && !allowed.includes(doc.projectId)) {
        return null
      }
      return doc
    },
    documentByShareToken: async (
      _parent: unknown,
      args: { token: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const doc = await getDocumentByShareToken(args.token)
      if (doc === null || !canViewDocument(doc, documentAccessFromContext(context))) return null
      if (
        doc.projectId === null
          ? context.projectAccess?.hasGuestMembership
          : !hasProjectCapabilityNow(context, doc.projectId, 'view_project')
      ) {
        return null
      }
      return doc
    },
    documentVersions: async (
      _parent: unknown,
      args: { documentId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const doc = await getDocument(args.documentId)
      if (doc === null || !canViewDocument(doc, documentAccessFromContext(context))) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      if (
        doc.projectId === null
          ? context.projectAccess?.hasGuestMembership
          : !hasProjectCapabilityNow(context, doc.projectId, 'view_project')
      ) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      return listDocumentVersions(args.documentId)
    },
    documentDiff: async (
      _parent: unknown,
      args: { documentId: string; fromVersion: number; toVersion: number },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const doc = await getDocument(args.documentId)
      if (doc === null || !canViewDocument(doc, documentAccessFromContext(context))) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      if (
        doc.projectId === null
          ? context.projectAccess?.hasGuestMembership
          : !hasProjectCapabilityNow(context, doc.projectId, 'view_project')
      ) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      try {
        const diff = await diffDocumentVersions(args.documentId, args.fromVersion, args.toVersion)
        return {
          documentId: args.documentId,
          fromVersion: diff.fromVersion.version,
          toVersion: diff.toVersion.version,
          additions: diff.additions,
          deletions: diff.deletions,
          unchanged: diff.unchanged,
          lines: diff.lines,
        }
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    documentExport: async (
      _parent: unknown,
      args: { documentId: string; format?: 'markdown' | 'html' | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_READ')
      await ensureProjectAccess(context)
      const doc = await getDocument(args.documentId)
      if (doc === null || !canViewDocument(doc, documentAccessFromContext(context))) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      if (
        doc.projectId === null
          ? context.projectAccess?.hasGuestMembership
          : !hasProjectCapabilityNow(context, doc.projectId, 'view_project')
      ) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      const format = args.format === 'html' ? 'html' : 'markdown'
      let content: string
      try {
        content =
          format === 'html'
            ? renderDocumentExportHtml({
                title: doc.title,
                body: doc.body,
                version: doc.version,
                updatedAt: doc.updatedAt,
              })
            : renderDocumentExportMarkdown({
                title: doc.title,
                body: doc.body,
                tags: doc.tags,
                version: doc.version,
                updatedAt: doc.updatedAt,
              })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      const safeName =
        doc.title
          .trim()
          .replace(/[\\/:*?"<>|\s]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 80) || 'document'
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'document.exported',
        targetType: 'document',
        targetId: doc.id,
        workspaceId: context.workspaceId,
        projectId: doc.projectId,
        detail: `format=${format}; version=${doc.version}`,
      })
      return {
        documentId: doc.id,
        format,
        filename: `${safeName}-v${doc.version}.${format === 'html' ? 'html' : 'md'}`,
        contentType:
          format === 'html' ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8',
        content,
      }
    },
    documentTemplates: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'WORKSPACE_READ')
      return DOCUMENT_TEMPLATES
    },
    // —— RAG 知识检索（LightRAG）——
    ragStatus: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      requirePrincipal(context, 'TASKS_READ')
      try {
        return await getRagStatus()
      } catch (cause) {
        throw toGraphQLError(cause, 'INTERNAL_SERVER_ERROR')
      }
    },
    ragSearch: async (
      _parent: unknown,
      args: { query: string; mode?: string | null; limit?: number | null },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_READ')
      try {
        return await searchRag(args.query, {
          mode: args.mode ?? null,
          limit: args.limit ?? null,
          allowedProjectIds: context.agent?.allowedProjectIds ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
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
          allowedProjectIds?: string[] | null
          readOnly?: boolean | null
          monthlyTokenBudget?: number | null
          monthlyCostBudgetUsd?: number | null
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
      if (Array.isArray(args.input.allowedProjectIds) && args.input.allowedProjectIds.length > 0) {
        const org = await getWorkspaceOrg()
        const known = new Set(org.projects.map((project) => project.id))
        const unknown = args.input.allowedProjectIds.filter((id) => !known.has(id))
        if (unknown.length > 0) {
          throw new GraphQLError(`项目不存在或无权访问：${unknown.join(', ')}`, {
            extensions: { code: 'BAD_USER_INPUT' },
          })
        }
      }
      const payload = await createAgentToken(args.input, account.id)
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'agent_token.created',
        targetType: 'agent_token',
        targetId: payload.agent.id,
        workspaceId: context.workspaceId,
        detail: `name=${payload.agent.name}; scopes=${payload.agent.scopes.join(',')}; readOnly=${payload.agent.readOnly === true}; projects=${(payload.agent.allowedProjectIds ?? []).join(',') || '*'}`,
      })
      return { ...payload, agent: { ...payload.agent, ownerless: false } }
    },
    updateAgentTokenBudget: async (
      _parent: unknown,
      args: {
        id: string
        monthlyTokenBudget?: number | null
        monthlyCostBudgetUsd?: number | null
      },
      context: GraphQLContext,
    ) => {
      const account = requireAccount(context)
      const record = await getWorkspaceRecord(context.workspaceId)
      if (!record || !canManageWorkspace(record, account.id)) {
        throw new GraphQLError('只有工作区所有者或管理员可以修改 Agent Token 预算', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      let updated
      try {
        updated = await updateAgentTokenBudget(args.id, {
          ...(args.monthlyTokenBudget !== undefined
            ? { monthlyTokenBudget: args.monthlyTokenBudget }
            : {}),
          ...(args.monthlyCostBudgetUsd !== undefined
            ? { monthlyCostBudgetUsd: args.monthlyCostBudgetUsd }
            : {}),
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      if (updated === null) {
        throw new GraphQLError('Agent Token 不存在或不属于当前工作区', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      await appendAuditEvent({
        actor: auditActorFromUser(account),
        action: 'agent_token.budget_updated',
        targetType: 'agent_token',
        targetId: updated.id,
        workspaceId: context.workspaceId,
        detail: `monthlyTokenBudget=${updated.monthlyTokenBudget ?? 'unlimited'}; monthlyCostBudgetUsd=${updated.monthlyCostBudgetUsd ?? 'unlimited'}`,
      })
      return { ...updated, ownerless: false }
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
      args: {
        input: Omit<TaskDraft, 'delegate'> & {
          delegate?: { kind: 'agent' | 'expert' | string; id: string } | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      await requireProjectCapability(context, args.input.projectId ?? null, 'write_task')
      const allowedProjects = context.agent?.allowedProjectIds ?? []
      if (context.agent !== null && allowedProjects.length > 0) {
        const targetProject = args.input.projectId ?? null
        if (targetProject === null || !allowedProjects.includes(targetProject)) {
          throw new GraphQLError('Agent Token 无权在该项目下创建任务', {
            extensions: { code: 'FORBIDDEN' },
          })
        }
      }
      await assertTaskTeamValid(args.input.team)
      if (
        typeof args.input.milestoneId === 'string' &&
        args.input.milestoneId.trim().length > 0
      ) {
        try {
          await assertMilestoneForTask(args.input.milestoneId.trim(), args.input.projectId ?? null)
        } catch (cause) {
          throw toGraphQLError(cause, 'BAD_USER_INPUT')
        }
      }
      if (typeof args.input.cycleId === 'string' && args.input.cycleId.trim().length > 0) {
        try {
          await assertCycleForTask(args.input.cycleId.trim(), args.input.projectId ?? null)
        } catch (cause) {
          throw toGraphQLError(cause, 'BAD_USER_INPUT')
        }
      }
      if (Array.isArray(args.input.moduleIds) && args.input.moduleIds.length > 0) {
        try {
          await assertModulesForTask(args.input.moduleIds, args.input.projectId ?? null)
        } catch (cause) {
          throw toGraphQLError(cause, 'BAD_USER_INPUT')
        }
      }
      let typeFields: Awaited<ReturnType<typeof resolveCreateTaskTypeFields>>
      try {
        typeFields = await resolveCreateTaskTypeFields(args.input.projectId ?? null, {
          typeId: args.input.typeId ?? null,
          customFields: args.input.customFields,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      let estimate: string | null
      try {
        estimate = await resolveTaskEstimate(args.input.projectId ?? null, args.input.estimate)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      const { delegate: rawDelegate, ...draftInput } = args.input
      const delegate = await resolveTaskDelegateInput(context, rawDelegate)
      let matchedRuleIds: string[] = []
      const task = await createTask(
        {
          ...draftInput,
          ...typeFields,
          estimate,
          ...(delegate !== undefined ? { delegate } : {}),
          // Agent 创建的任务默认工作区可见，避免 reporterId 为空导致创建者不可见。
          visibility: draftInput.visibility ?? 'workspace',
        },
        context.user?.id ?? null,
        {
          origin: draftInput.origin ?? undefined,
          actorKind: principal.kind,
          onRuleMatch: (ids) => {
            matchedRuleIds = ids
          },
        },
      )
      if (matchedRuleIds.length > 0) {
        await appendAuditEvent({
          actor:
            context.user !== null
              ? auditActorFromUser(context.user)
              : { id: principal.id, name: context.actor.name || principal.id, kind: 'agent' },
          action: 'triage.rules_applied',
          targetType: 'task',
          targetId: task.id,
          workspaceId: context.workspaceId,
          detail: `rules=${matchedRuleIds.join(',')}`,
        })
      }
      if (task.delegate !== null) {
        void emitAgentSessionWebhook({
          event: 'agent:session',
          workspaceId: context.workspaceId,
          type: 'delegate_changed',
          at: new Date().toISOString(),
          taskId: task.id,
          delegate: task.delegate,
        })
      }
      await autoSubscribeTaskParticipantsSafe(context.workspaceId, task)
      if (task.assigneeId !== null) {
        await notifyTaskEventSafe({
          task,
          kind: 'task_assigned',
          priority: 'high',
          title: `任务已分配：${task.title}`,
          summary: `你被指派为任务负责人（状态 ${task.status}）`,
          actorKind: context.actor.kind,
          actorName: context.actor.name,
          excludeUserId: context.user?.id ?? null,
          dedupeKey: `task_assigned:${task.id}:${task.version}`,
        })
      }
      await refreshLinksIndexSafe()
      await publishTaskChange('CREATED', task)
      emitWebhookEventSafe({
        event: 'task.created',
        projectId: task.projectId,
        data: { task, actor: webhookActorFromContext(context) },
      })
      triggerTaskEventAutomationsSafe({ type: 'created', task, actorKind: context.actor.kind })
      if (task.assigneeId !== null) {
        triggerTaskEventAutomationsSafe({ type: 'assigned', task, actorKind: context.actor.kind })
      }
      if (task.delegate !== null) {
        triggerTaskEventAutomationsSafe({
          type: 'assigned_to_agent',
          task,
          actorKind: context.actor.kind,
        })
      }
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
      await requireProjectCapability(context, previous.projectId, 'write_task')
      const nextProjectId = patch.projectId !== undefined ? patch.projectId : previous.projectId
      if (nextProjectId !== previous.projectId) {
        await requireProjectCapability(context, nextProjectId, 'write_task')
      }
      const allowedAgentProjects = context.agent?.allowedProjectIds ?? []
      if (
        context.agent !== null &&
        allowedAgentProjects.length > 0 &&
        (nextProjectId === null || !allowedAgentProjects.includes(nextProjectId))
      ) {
        throw new GraphQLError('Agent Token 无权将任务移动到该项目', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      if (patch.delegate !== undefined) {
        patch.delegate = (await resolveTaskDelegateInput(
          context,
          patch.delegate as unknown as { kind: string; id: string } | null,
        )) as Task['delegate']
      }
      if (patch.milestoneId !== undefined) {
        if (patch.milestoneId === null || patch.milestoneId.trim().length === 0) {
          patch.milestoneId = null
        } else {
          patch.milestoneId = patch.milestoneId.trim()
          try {
            await assertMilestoneForTask(patch.milestoneId, nextProjectId)
          } catch (cause) {
            throw toGraphQLError(cause, 'BAD_USER_INPUT')
          }
        }
      } else if (
        patch.projectId !== undefined &&
        previous.milestoneId !== null &&
        nextProjectId !== previous.projectId
      ) {
        patch.milestoneId = null
      }
      if (patch.cycleId !== undefined) {
        if (patch.cycleId === null || patch.cycleId.trim().length === 0) {
          patch.cycleId = null
        } else {
          patch.cycleId = patch.cycleId.trim()
          try {
            await assertCycleForTask(patch.cycleId, nextProjectId)
          } catch (cause) {
            throw toGraphQLError(cause, 'BAD_USER_INPUT')
          }
        }
      } else if (
        patch.projectId !== undefined &&
        previous.cycleId !== null &&
        nextProjectId !== previous.projectId
      ) {
        patch.cycleId = null
      }
      if (patch.moduleIds !== undefined) {
        const normalized =
          patch.moduleIds === null
            ? []
            : [...new Set(patch.moduleIds.map((id) => id.trim()).filter((id) => id.length > 0))]
        patch.moduleIds = normalized
        if (normalized.length > 0) {
          try {
            await assertModulesForTask(normalized, nextProjectId)
          } catch (cause) {
            throw toGraphQLError(cause, 'BAD_USER_INPUT')
          }
        }
      } else if (
        patch.projectId !== undefined &&
        (previous.moduleIds ?? []).length > 0 &&
        nextProjectId !== previous.projectId
      ) {
        patch.moduleIds = []
      }
      try {
        const typeFields = await resolveUpdatedTaskTypeFields({
          previous,
          nextProjectId,
          patch,
        })
        if (typeFields.typeId !== undefined) patch.typeId = typeFields.typeId
        if (typeFields.customFields !== undefined) patch.customFields = typeFields.customFields
        const estimateFields = await resolveUpdatedTaskEstimate({
          previous,
          nextProjectId,
          patch,
        })
        if (estimateFields.estimate !== undefined) patch.estimate = estimateFields.estimate
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      let task: Task
      try {
        task = await updateTask(id, patch, {
          expectedVersion: expectedVersion ?? undefined,
          actor: transitionActorFor(context, principal),
          reason: 'update',
        })
      } catch (cause) {
        if (cause instanceof TaskWorkflowError) throw toTaskWorkflowGraphQLError(cause)
        throw cause
      }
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
      const delegateChanged =
        (previous.delegate?.kind ?? null) !== (task.delegate?.kind ?? null) ||
        (previous.delegate?.id ?? null) !== (task.delegate?.id ?? null)
      if (delegateChanged) {
        void emitAgentSessionWebhook({
          event: 'agent:session',
          workspaceId: context.workspaceId,
          type: 'delegate_changed',
          at: new Date().toISOString(),
          taskId: task.id,
          delegate: task.delegate,
        })
      }
      if (task.assigneeId !== null && task.assigneeId !== previous.assigneeId) {
        await autoSubscribeTaskParticipantsSafe(context.workspaceId, task)
        await notifyTaskEventSafe({
          task,
          kind: 'task_assigned',
          priority: 'high',
          title: `任务已分配：${task.title}`,
          summary: `负责人已变更（状态 ${task.status}）`,
          actorKind: context.actor.kind,
          actorName: context.actor.name,
          excludeUserId: context.user?.id ?? null,
          dedupeKey: `task_assigned:${task.id}:${task.version}`,
        })
      }
      if (previous.status !== task.status) {
        const statusKind =
          task.status === 'review'
            ? 'task_review_requested'
            : task.status === 'completed'
              ? 'task_completed'
              : 'task_status_changed'
        await notifyTaskEventSafe({
          task,
          kind: statusKind,
          priority: statusKind === 'task_review_requested' ? 'high' : 'normal',
          title:
            statusKind === 'task_review_requested'
              ? `任务待评审：${task.title}`
              : statusKind === 'task_completed'
                ? `任务已完成：${task.title}`
                : `任务状态变更：${task.title}`,
          summary: `状态 ${previous.status} → ${task.status}`,
          actorKind: context.actor.kind,
          actorName: context.actor.name,
          excludeUserId: context.user?.id ?? null,
          dedupeKey: `task_status:${task.id}:${task.version}`,
        })
      }
      await refreshLinksIndexSafe()
      await publishTaskChange('UPDATED', task)
      const taskPreviousAttributes = diffWebhookAttributes(previous, task)
      emitWebhookEventSafe({
        event: 'task.updated',
        projectId: task.projectId,
        previousAttributes: taskPreviousAttributes,
        data: { task, actor: webhookActorFromContext(context) },
      })
      if (previous.status !== task.status) {
        emitWebhookEventSafe({
          event: 'task.status_changed',
          projectId: task.projectId,
          previousAttributes: { status: previous.status },
          data: {
            task,
            from: previous.status,
            to: task.status,
            reason: 'update',
            actor: webhookActorFromContext(context),
          },
        })
      }
      if (previous.status !== task.status) {
        triggerTaskEventAutomationsSafe({
          type: 'status_changed',
          task,
          fromStatus: previous.status,
          toStatus: task.status,
          actorKind: context.actor.kind,
        })
      }
      if (previous.assigneeId !== task.assigneeId && task.assigneeId !== null) {
        triggerTaskEventAutomationsSafe({ type: 'assigned', task, actorKind: context.actor.kind })
      }
      if (delegateChanged && task.delegate !== null) {
        triggerTaskEventAutomationsSafe({
          type: 'assigned_to_agent',
          task,
          actorKind: context.actor.kind,
        })
      }
      return task
    },
    claimTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const previous = await requireTaskCapability(args.id, context, 'write_task')
      let task: Task
      try {
        task = await claimTask(args.id, principal.id, transitionActorFor(context, principal))
      } catch (cause) {
        if (cause instanceof TaskWorkflowError) throw toTaskWorkflowGraphQLError(cause)
        throw cause
      }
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
      await notifyTaskEventSafe({
        task,
        kind: 'task_claimed',
        priority: 'normal',
        title: `任务已被认领：${task.title}`,
        summary: `认领人：${context.actor.name || principal.id} · 状态 ${previous.status} → ${task.status}`,
        actorKind: context.actor.kind,
        actorName: context.actor.name,
        excludeUserId: context.user?.id ?? null,
        dedupeKey: `task_claimed:${task.id}:${task.version}`,
      })
      await refreshLinksIndexSafe()
      await publishTaskChange('CLAIMED', task)
      emitWebhookEventSafe({
        event: 'task.updated',
        projectId: task.projectId,
        previousAttributes: diffWebhookAttributes(previous, task),
        data: { task, actor: webhookActorFromContext(context) },
      })
      if (previous.status !== task.status) {
        emitWebhookEventSafe({
          event: 'task.status_changed',
          projectId: task.projectId,
          previousAttributes: { status: previous.status },
          data: {
            task,
            from: previous.status,
            to: task.status,
            reason: 'claim',
            actor: webhookActorFromContext(context),
          },
        })
      }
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
      const previous = await requireTaskCapability(args.id, context, 'write_task')
      const task = await releaseTask(args.id, principal.id)
      await publishTaskChange('RELEASED', task)
      emitWebhookEventSafe({
        event: 'task.updated',
        projectId: task.projectId,
        previousAttributes: diffWebhookAttributes(previous, task),
        data: { task, actor: webhookActorFromContext(context) },
      })
      return task
    },
    deleteTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const snapshot = await getTask(args.id)
      if (snapshot !== null) {
        await requireTaskCapability(args.id, context, 'write_task')
        const entry = await trashTask(args.id, context.actor)
        if (entry === null) throw new GraphQLError('任务不存在或已被删除', { extensions: { code: 'BAD_USER_INPUT' } })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'task.trashed',
          targetType: 'task',
          targetId: args.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${snapshot.projectId ?? '-'}; title=${snapshot.title.slice(0, 80)}`,
        })
        await publishTaskChange('DELETED', snapshot)
        emitWebhookEventSafe({
          event: 'task.deleted',
          projectId: snapshot.projectId,
          data: { task: snapshot, actor: webhookActorFromContext(context) },
        })
      } else {
        const trashed = await getTrashEntry(args.id)
        // 已在垃圾箱中的任务重复删除视为幂等；真正缺失的任务只清理遗留关联记录。
        if (trashed === null) await deleteTask(args.id)
      }
      await refreshLinksIndexSafe()
      return true
    },
    restoreTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const entry = await getTrashEntry(args.id)
      if (entry === null) {
        throw new GraphQLError('垃圾箱中没有该任务', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await ensureProjectAccess(context)
      if (!canViewTask(entry.task, context)) {
        throw new GraphQLError('任务不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireProjectCapability(context, entry.task.projectId, 'write_task')
      let restored: Task | null
      try {
        restored = await restoreTrashedTask(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      if (restored === null) {
        throw new GraphQLError('垃圾箱中没有该任务', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task.restored',
        targetType: 'task',
        targetId: restored.id,
        workspaceId: context.workspaceId,
        detail: `projectId=${restored.projectId ?? '-'}; version=${restored.version}`,
      })
      await publishTaskChange('CREATED', restored)
      emitWebhookEventSafe({
        event: 'task.created',
        projectId: restored.projectId,
        data: { task: restored, actor: webhookActorFromContext(context) },
      })
      await refreshLinksIndexSafe()
      return restored
    },
    purgeTrashTask: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const entry = await getTrashEntry(args.id)
      if (entry === null) return false
      await ensureProjectAccess(context)
      if (!canViewTask(entry.task, context)) {
        throw new GraphQLError('任务不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireProjectCapability(context, entry.task.projectId, 'write_task')
      const purged = await purgeTrashEntry(args.id)
      if (purged === null) return false
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task.purged',
        targetType: 'task',
        targetId: args.id,
        workspaceId: context.workspaceId,
        detail: `projectId=${entry.task.projectId ?? '-'}; title=${entry.task.title.slice(0, 80)}`,
      })
      return true
    },
    updateTrashSettings: async (
      _parent: unknown,
      args: { retentionDays: number },
      context: GraphQLContext,
    ) => {
      if (context.user === null) {
        throw new GraphQLError('只有 Human 工作区成员可以修改垃圾箱保留时间', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      let settings
      try {
        settings = await updateTrashSettings(args.retentionDays)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'trash_settings.updated',
        targetType: 'workspace',
        targetId: context.workspaceId,
        workspaceId: context.workspaceId,
        detail: `retentionDays=${settings.retentionDays}`,
      })
      await purgeExpiredTrash()
      return settings
    },
    createMemo: async (
      _parent: unknown,
      args: { input: { taskId: string; title: string; body: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireTaskCapability(args.input.taskId, context, 'write_activity')
      const memo = await createMemo({ ...args.input, actor: context.actor })
      await notifyTaskEventSafe({
        task,
        kind: 'activity_created',
        title: `新备忘录：${memo.title}`,
        summary: memo.summary,
        actorKind: context.actor.kind,
        actorName: context.actor.name,
        excludeUserId: context.user?.id ?? null,
        activityId: memo.id,
        dedupeKey: `activity:memo:${memo.id}`,
      })
      await refreshLinksIndexSafe()
      await publishActivityChange('MEMO_CREATED', memo.taskId)
      emitWebhookEventSafe({
        event: 'activity.created',
        projectId: task.projectId,
        data: {
          task,
          activityKind: 'memo',
          activity: memo,
          actor: webhookActorFromContext(context),
        },
      })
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
      await requireTaskCapability(taskId, context, 'write_activity')
      const memo = await updateMemo(args.input)
      await refreshLinksIndexSafe()
      await publishActivityChange('MEMO_UPDATED', memo.taskId)
      return memo
    },
    createSubmission: async (
      _parent: unknown,
      args: {
        input: {
          taskId: string
          hash: string
          machine: string
          note: string
          prUrl?: string | null
          commitUrl?: string | null
          branch?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireTaskCapability(args.input.taskId, context, 'write_activity')
      let submission
      try {
        submission = await createSubmission({ ...args.input, actor: context.actor })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await notifyTaskEventSafe({
        task,
        kind: 'activity_created',
        title: `新提交记录：${task.title}`,
        summary: submission.note,
        actorKind: context.actor.kind,
        actorName: context.actor.name,
        excludeUserId: context.user?.id ?? null,
        activityId: submission.id,
        dedupeKey: `activity:submission:${submission.id}`,
      })
      await refreshLinksIndexSafe()
      await publishActivityChange('SUBMISSION_CREATED', submission.taskId)
      emitWebhookEventSafe({
        event: 'activity.created',
        projectId: task.projectId,
        data: {
          task,
          activityKind: 'submission',
          activity: submission,
          actor: webhookActorFromContext(context),
        },
      })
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
      const task = await requireTaskCapability(args.input.taskId, context, 'review_task')
      const review = await createReview({ ...args.input, actor: context.actor })
      await notifyTaskEventSafe({
        task,
        kind: 'activity_created',
        title: `新评论：${task.title}`,
        summary: review.summary,
        actorKind: context.actor.kind,
        actorName: context.actor.name,
        excludeUserId: context.user?.id ?? null,
        activityId: review.id,
        dedupeKey: `activity:review:${review.id}`,
      })
      await refreshLinksIndexSafe()
      await publishActivityChange('REVIEW_CREATED', review.taskId)
      emitWebhookEventSafe({
        event: 'activity.created',
        projectId: task.projectId,
        data: {
          task,
          activityKind: 'review',
          activity: review,
          actor: webhookActorFromContext(context),
        },
      })
      return review
    },
    submitTaskAcceptance: async (
      _parent: unknown,
      args: {
        input: {
          taskId: string
          conclusion: string
          comment?: string | null
          evidence?: string | null
          commit?: string | null
          decisionIds?: string[] | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireTaskCapability(args.input.taskId, context, 'accept_task')
      if (task.status !== 'review') {
        throw new GraphQLError('只有待评审（review）状态的任务可以提交验收', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      if (!isReviewConclusion(args.input.conclusion)) {
        throw new GraphQLError('验收结论不合法（可用：approved / changes_requested）', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const decisionIds = [
        ...new Set(
          (args.input.decisionIds ?? [])
            .map((item) => (typeof item === 'string' ? item.trim() : ''))
            .filter((item) => item.length > 0),
        ),
      ]
      for (const decisionId of decisionIds) {
        const decision = await getDecisionEvidence(decisionId)
        if (decision === null || decision.taskId !== task.id) {
          throw new GraphQLError('关联的关键决策证据不存在或不属于该任务', {
            extensions: { code: 'BAD_USER_INPUT' },
          })
        }
      }
      let acceptance
      try {
        acceptance = await createTaskAcceptance({
          taskId: task.id,
          conclusion: args.input.conclusion,
          comment: args.input.comment ?? '',
          evidence: args.input.evidence ?? '',
          commit: args.input.commit ?? null,
          reviewer: context.actor,
          decisionIds,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      let updated: Task
      try {
        updated = await recordTaskAcceptanceResult(task.id, {
          conclusion: acceptance.conclusion,
          reviewer: acceptance.reviewer,
          commit: acceptance.commit,
          at: acceptance.createdAt,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await notifyTaskEventSafe({
        task: updated,
        kind: 'activity_created',
        title: `${acceptance.conclusion === 'approved' ? '审查通过' : '审查驳回'}：${updated.title}`,
        summary:
          acceptance.comment ||
          acceptance.evidence ||
          (acceptance.commit !== null ? `commit ${acceptance.commit}` : '验收结果已记录'),
        actorKind: context.actor.kind,
        actorName: context.actor.name,
        excludeUserId: context.user?.id ?? null,
        activityId: acceptance.id,
        dedupeKey: `acceptance:${acceptance.id}`,
      })
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task.acceptance_submitted',
        targetType: 'task',
        targetId: task.id,
        workspaceId: context.workspaceId,
        detail: `conclusion=${acceptance.conclusion}; commit=${acceptance.commit ?? '-'}; decisions=${acceptance.decisionIds?.length ?? 0}`,
      })
      await publishActivityChange('ACCEPTANCE_CREATED', task.id)
      await publishTaskChange('UPDATED', updated)
      return updated
    },
    createDecisionEvidence: async (
      _parent: unknown,
      args: { input: Parameters<typeof createDecisionEvidence>[0] },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireTaskCapability(args.input.taskId, context, 'write_activity')
      let created
      try {
        const provenanceDefaults: Partial<DecisionProvenance> =
          context.agent !== null
            ? {
                assertedBy: 'model',
                generator: `mcp:${context.agent.name}`,
                modelId: args.input.modelId ?? context.agent.modelId ?? null,
              }
            : {
                assertedBy: 'human',
                generator:
                  typeof (args.input.provenance as { generator?: unknown } | undefined)
                    ?.generator === 'string'
                    ? ((args.input.provenance as { generator: string }).generator)
                    : 'human',
                modelId: args.input.modelId ?? null,
              }
        created = await createDecisionEvidence(args.input, {
          provenanceDefaults,
          requireMcpGenerator: context.agent !== null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'key_decision.created',
        targetType: 'task',
        targetId: task.id,
        workspaceId: context.workspaceId,
        detail: `id=${created.id}; run=${created.runId}; kind=${created.kind}; surfaced=${created.surfaced}; generator=${created.provenance.generator}`,
      })
      return created
    },
    updateDecisionEvidence: async (
      _parent: unknown,
      args: { input: Parameters<typeof updateDecisionEvidence>[0] },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'ACTIVITY_WRITE')
      if (context.user === null) {
        throw new GraphQLError('只有 Human 可以对关键决策证据作出裁定', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      const existing = await getDecisionEvidence(args.input.id)
      if (existing === null) {
        throw new GraphQLError('关键决策证据不存在或已被删除', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const task = await requireTaskCapability(existing.taskId, context, 'write_activity')
      let updated
      try {
        updated = await updateDecisionEvidence(args.input)
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause)
        if (message.includes('版本冲突')) {
          throw new GraphQLError(message, { extensions: { code: 'CONFLICT' } })
        }
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'key_decision.updated',
        targetType: 'task',
        targetId: task.id,
        workspaceId: context.workspaceId,
        detail: `id=${updated.id}; verdict=${updated.humanVerdict}; surfaced=${updated.surfaced}; version=${updated.version}`,
      })
      return updated
    },
    createTaskComment: async (
      _parent: unknown,
      args: {
        input: {
          taskId: string
          parentCommentId?: string | null
          body: string
          mentions?: string[] | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireTaskCapability(args.input.taskId, context, 'comment_task')
      const resolvedMentions = await resolveTaskCommentMentions({
        task,
        body: args.input.body,
        mentions: args.input.mentions ?? null,
        workspaceId: context.workspaceId,
      })
      let comment
      try {
        comment = await createTaskComment(
          { ...args.input, mentions: resolvedMentions.mentions },
          {
            id: principal.id,
            kind: principal.kind,
            name: context.actor.name || principal.id,
          },
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await autoSubscribeTaskParticipantsSafe(
        context.workspaceId,
        task,
        principal.kind === 'human' ? [principal.id] : [],
      )
      const mentionRecipientIds = resolvedMentions.recipients.map((recipient) => recipient.id)
      if (mentionRecipientIds.length > 0) {
        await notifyTaskEventSafe({
          task,
          kind: 'comment_mention',
          priority: 'high',
          title: `在评论中提及了你：${task.title}`,
          summary: comment.body,
          actorKind: context.actor.kind,
          actorName: context.actor.name,
          excludeUserId: principal.kind === 'human' ? principal.id : null,
          recipientUserIds: mentionRecipientIds,
          dedupeKey: `task_comment:mention:${comment.id}`,
        })
      }
      await notifyTaskEventSafe({
        task,
        kind: 'comment_created',
        title: `新评论：${task.title}`,
        summary: comment.body,
        actorKind: context.actor.kind,
        actorName: context.actor.name,
        excludeUserId: principal.kind === 'human' ? principal.id : null,
        excludeUserIds: mentionRecipientIds,
        dedupeKey: `task_comment:subscriber:${comment.id}`,
      })
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task_comment.created',
        targetType: 'task_comment',
        targetId: comment.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${comment.taskId}; parent=${comment.parentCommentId ?? '-'}; mentions=${resolvedMentions.mentions.join(',') || '-'}`,
      })
      const mentionedAgents = resolvedMentions.recipients.filter(
        (recipient) => recipient.kind === 'agent',
      )
      if (mentionedAgents.length > 0) {
        triggerTaskEventAutomationsSafe({
          type: 'comment_mention',
          task,
          actorKind: principal.kind,
          comment: {
            id: comment.id,
            body: comment.body.slice(0, 500),
            authorKind: principal.kind,
            authorName: context.actor.name || principal.id,
            mentionedAgentIds: mentionedAgents.map((recipient) => recipient.id),
          },
        })
      }
      await publishTaskCommentChange('CREATED', task.id, comment)
      emitWebhookEventSafe({
        event: 'task_comment.created',
        projectId: task.projectId,
        data: { task, comment, actor: webhookActorFromContext(context) },
      })
      return comment
    },
    updateTaskComment: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          body: string
          mentions?: string[] | null
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'ACTIVITY_WRITE')
      const existing = await getTaskComment(args.input.id)
      if (!existing || existing.deletedAt !== null) {
        throw new GraphQLError('评论不存在或已被删除', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const task = await requireTaskCapability(existing.taskId, context, 'comment_task')
      if (!(await canManageTaskComment(context, principal, existing))) {
        throw new GraphQLError('只有评论作者或工作区管理员可以编辑该评论', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      const resolvedMentions = await resolveTaskCommentMentions({
        task,
        body: args.input.body,
        mentions: args.input.mentions ?? null,
        workspaceId: context.workspaceId,
      })
      let comment
      try {
        comment = await updateTaskComment(args.input.id, {
          body: args.input.body,
          mentions: resolvedMentions.mentions,
          expectedVersion: args.input.expectedVersion ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task_comment.updated',
        targetType: 'task_comment',
        targetId: comment.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${comment.taskId}; version=${comment.version}; mentions=${resolvedMentions.mentions.join(',') || '-'}`,
      })
      await publishTaskCommentChange('UPDATED', task.id, comment)
      return comment
    },
    deleteTaskComment: async (
      _parent: unknown,
      args: { id: string; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'ACTIVITY_WRITE')
      const existing = await getTaskComment(args.id)
      if (!existing) {
        throw new GraphQLError('评论不存在或已被删除', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const task = await requireTaskCapability(existing.taskId, context, 'comment_task')
      if (!(await canManageTaskComment(context, principal, existing))) {
        throw new GraphQLError('只有评论作者或工作区管理员可以删除该评论', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      let deleted
      try {
        deleted = await deleteTaskComment(args.id, {
          expectedVersion: args.expectedVersion ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task_comment.deleted',
        targetType: 'task_comment',
        targetId: existing.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${existing.taskId}`,
      })
      const deletedComment = (await getTaskComment(args.id)) ?? {
        ...existing,
        body: '',
        mentions: [],
        deletedAt: new Date().toISOString(),
      }
      await publishTaskCommentChange('DELETED', task.id, deletedComment)
      return deleted
    },
    deleteActivity: async (
      _parent: unknown,
      args: { kind: 'memo' | 'submission' | 'review'; id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const ownerTaskId = await activityTaskId(args.kind, args.id)
      if (ownerTaskId === null) throw new Error('协作记录不存在或已被删除')
      await requireTaskCapability(ownerTaskId, context, 'write_activity')
      const taskId = await deleteActivity(args.kind, args.id)
      await refreshLinksIndexSafe()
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
      if (args.workspaceId === context.workspaceId) {
        await removeProjectMembershipsForUser(args.userId)
      }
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
        skillIds?: string[] | null
        monthlyTokenBudget?: number | null
        monthlyCostBudgetUsd?: number | null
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
        skillIds: raw.skillIds ?? undefined,
        monthlyTokenBudget: raw.monthlyTokenBudget ?? null,
        monthlyCostBudgetUsd: raw.monthlyCostBudgetUsd ?? null,
        defaultProjectId: raw.defaultProjectId ?? null,
        defaultWorkdir: raw.defaultWorkdir ?? null,
        permissions: toExpertPermissionsInput(raw.permissions),
        canCallExpertIds: raw.canCallExpertIds ?? undefined,
        enabled: raw.enabled ?? undefined,
        templateId: raw.templateId ?? null,
      }
      try {
        const expert = await createExpert(draft, actor, context.workspaceId)
        await refreshLinksIndexSafe()
        return expert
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
        skillIds?: string[] | null
        monthlyTokenBudget?: number | null
        monthlyCostBudgetUsd?: number | null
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
      if (raw.skillIds !== undefined) patch.skillIds = raw.skillIds ?? []
      if (raw.monthlyTokenBudget !== undefined) patch.monthlyTokenBudget = raw.monthlyTokenBudget
      if (raw.monthlyCostBudgetUsd !== undefined) patch.monthlyCostBudgetUsd = raw.monthlyCostBudgetUsd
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
        const expert = await updateExpert(raw.id, patch, actor, context.workspaceId, { expectedVersion })
        await refreshLinksIndexSafe()
        return expert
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
        await refreshLinksIndexSafe()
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
        const expert = await addExpertFromTemplate(args.input.templateId, overrides, actor, context.workspaceId)
        await refreshLinksIndexSafe()
        return expert
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    createSkill: async (
      _parent: unknown,
      args: {
        input: {
          name: string
          description?: string | null
          instructions: string
          projectId?: string | null
          enabled?: boolean | null
        }
      },
      context: GraphQLContext,
    ) => {
      const actor = await requireSkillWriteActor(context)
      try {
        if (args.input.projectId !== undefined && args.input.projectId !== null && args.input.projectId.length > 0) {
          await requireVisibleProject(args.input.projectId, context)
        }
        return await createSkill(
          {
            name: args.input.name,
            description: args.input.description ?? undefined,
            instructions: args.input.instructions,
            projectId: args.input.projectId ?? null,
            enabled: args.input.enabled ?? undefined,
          },
          actor,
          context.workspaceId,
        )
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    updateSkill: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          name?: string | null
          description?: string | null
          instructions?: string | null
          projectId?: string | null
          enabled?: boolean | null
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const actor = await requireSkillWriteActor(context)
      const { id, expectedVersion, ...raw } = args.input
      const patch: {
        name?: string
        description?: string
        instructions?: string
        projectId?: string | null
        enabled?: boolean
      } = {}
      if (raw.name !== undefined && raw.name !== null) patch.name = raw.name
      if (raw.description !== undefined && raw.description !== null) patch.description = raw.description
      if (raw.instructions !== undefined && raw.instructions !== null) patch.instructions = raw.instructions
      if (raw.projectId !== undefined) patch.projectId = raw.projectId
      if (raw.enabled !== undefined && raw.enabled !== null) patch.enabled = raw.enabled
      try {
        const existing = await getSkill(id)
        if (existing === null) throw new Error('Skill 不存在或已被删除')
        if (patch.projectId !== undefined && patch.projectId !== null) {
          await requireVisibleProject(patch.projectId, context)
        } else if (existing.projectId !== null) {
          await requireVisibleProject(existing.projectId, context)
        }
        return await updateSkill(id, patch, actor, context.workspaceId, {
          expectedVersion: expectedVersion ?? undefined,
        })
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    setSkillEnabled: async (
      _parent: unknown,
      args: { id: string; enabled: boolean; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const actor = await requireSkillWriteActor(context)
      try {
        const existing = await getSkill(args.id)
        if (existing === null) throw new Error('Skill 不存在或已被删除')
        if (existing.projectId !== null) await requireVisibleProject(existing.projectId, context)
        return await setSkillEnabled(args.id, args.enabled, actor, context.workspaceId, {
          expectedVersion: args.expectedVersion ?? undefined,
        })
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    deleteSkill: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const actor = await requireSkillWriteActor(context)
      try {
        const existing = await getSkill(args.id)
        if (existing === null) throw new Error('Skill 不存在或已被删除')
        if (existing.projectId !== null) await requireVisibleProject(existing.projectId, context)
        await deleteSkill(args.id, actor, context.workspaceId)
        await removeSkillFromExperts(args.id)
        return true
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
        const entry = await createMemory(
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
        await refreshLinksIndexSafe()
        return entry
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
        const entry = await createMemory(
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
        await refreshLinksIndexSafe()
        return entry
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
        const entry = await updateMemory(raw.id, patch, actor, {
          expectedVersion:
            raw.expectedVersion !== undefined && raw.expectedVersion !== null
              ? raw.expectedVersion
              : undefined,
        })
        await refreshLinksIndexSafe()
        return entry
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
        await refreshLinksIndexSafe()
        return true
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
    },
    rebuildLinksIndex: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      await requireWorkspaceManager(context)
      const index = await rebuildLinksIndex()
      return index.links.length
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
      args: {
        input: {
          name: string
          areaId?: string | null
          description?: string | null
          estimateSystem?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const project = await createProject(args.input)
      await refreshLinksIndexSafe()
      await publishWorkspaceOrgChange()
      return project
    },
    createProjectBranch: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          name: string
          purpose?: string | null
          proposalId?: string | null
          copyTasks?: boolean | null
          taskIds?: string[] | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      await requireVisibleProject(args.input.projectId, context)
      await requireProjectCapability(context, args.input.projectId, 'write_project_content')
      let project: Awaited<ReturnType<typeof createProjectBranch>>
      try {
        project = await createProjectBranch(
          {
            projectId: args.input.projectId,
            name: args.input.name,
            purpose: args.input.purpose ?? null,
            proposalId: args.input.proposalId ?? null,
            copyTasks: args.input.copyTasks ?? true,
            taskIds: args.input.taskIds ?? null,
          },
          context.user?.id ?? context.agent?.id ?? 'system',
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await publishWorkspaceOrgChange()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.created',
        targetType: 'project',
        targetId: project.id,
        workspaceId: context.workspaceId,
        detail: `parent=${project.parentProjectId ?? ''}; baseRevision=${project.branch?.baseRevisionId ?? ''}; tasks=copy; proposal=${project.branch?.proposalId ?? ''}`,
      })
      emitBranchWebhook(context, 'project_branch.created', project.id, {
        branchId: project.id,
        mainProjectId: project.parentProjectId,
        branchName: project.name,
        baseRevisionId: project.branch?.baseRevisionId ?? null,
        proposalId: project.branch?.proposalId ?? null,
      })
      return project
    },
    abandonProjectBranch: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      await requireVisibleProject(args.id, context)
      await requireProjectCapability(context, args.id, 'write_project_content')
      let project: Awaited<ReturnType<typeof abandonProjectBranch>>
      try {
        project = await abandonProjectBranch(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await publishWorkspaceOrgChange()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.abandoned',
        targetType: 'project',
        targetId: args.id,
        workspaceId: context.workspaceId,
        detail: `parent=${project.parentProjectId ?? ''}`,
      })
      emitBranchWebhook(context, 'project_branch.abandoned', project.id, {
        branchId: project.id,
        mainProjectId: project.parentProjectId,
        branchName: project.name,
      })
      return project
    },
    createMergeRequest: async (
      _parent: unknown,
      args: {
        input: {
          sourceBranchId: string
          title?: string | null
          description?: string | null
          selection?: unknown
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const branch = await getProjectRecord(args.input.sourceBranchId)
      if (branch === null || branch.kind !== 'branch' || branch.parentProjectId === null) {
        throw new GraphQLError('分支不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireVisibleProject(branch.parentProjectId, context)
      await requireVisibleProject(branch.id, context)
      await requireProjectCapability(context, branch.id, 'write_project_content')
      let mr: Awaited<ReturnType<typeof createMergeRequest>>
      try {
        mr = await createMergeRequest(
          {
            sourceBranchId: args.input.sourceBranchId,
            title: args.input.title ?? null,
            description: args.input.description ?? null,
            selection: (args.input.selection ?? null) as never,
          },
          context.user?.id ?? context.agent?.id ?? 'system',
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await publishWorkspaceOrgChange()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.merge_requested',
        targetType: 'project',
        targetId: branch.id,
        workspaceId: context.workspaceId,
        detail: `mergeRequest=${mr.id}; target=${mr.targetProjectId}; conflicts=${mr.diff.conflicts.length}`,
      })
      emitBranchWebhook(context, 'project_branch.merge_requested', branch.id, {
        branchId: branch.id,
        mainProjectId: mr.targetProjectId,
        mergeRequestId: mr.id,
        title: mr.title,
        conflicts: mr.diff.conflicts.length,
        addedTasks: mr.diff.addedTasks.length,
        modifiedTasks: mr.diff.modifiedTasks.length,
      })
      return mr
    },
    refreshMergeRequest: async (
      _parent: unknown,
      args: { id: string; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const existing = await getMergeRequest(args.id)
      if (existing === null) throw new GraphQLError('合并请求不存在', { extensions: { code: 'NOT_FOUND' } })
      await requireVisibleProject(existing.targetProjectId, context)
      await requireVisibleProject(existing.sourceBranchId, context)
      await requireProjectCapability(context, existing.sourceBranchId, 'write_project_content')
      let mr: Awaited<ReturnType<typeof refreshMergeRequest>>
      try {
        mr = await refreshMergeRequest(args.id, { expectedVersion: args.expectedVersion ?? null })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.merge_request_refreshed',
        targetType: 'project',
        targetId: existing.sourceBranchId,
        workspaceId: context.workspaceId,
        detail: `mergeRequest=${mr.id}; conflicts=${mr.diff.conflicts.length}`,
      })
      return mr
    },
    resolveMergeConflict: async (
      _parent: unknown,
      args: {
        input: {
          mergeRequestId: string
          taskId: string
          field: string
          choice: string
          value?: unknown
        }
        expectedVersion?: number | null
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const existing = await getMergeRequest(args.input.mergeRequestId)
      if (existing === null) throw new GraphQLError('合并请求不存在', { extensions: { code: 'NOT_FOUND' } })
      if (args.expectedVersion !== undefined && args.expectedVersion !== null) {
        if (args.expectedVersion !== existing.version) {
          throw new GraphQLError('合并请求版本冲突，请刷新后重试', {
            extensions: { code: 'CONFLICT' },
          })
        }
      }
      await requireVisibleProject(existing.targetProjectId, context)
      await requireVisibleProject(existing.sourceBranchId, context)
      await requireProjectCapability(context, existing.sourceBranchId, 'write_project_content')
      let mr: Awaited<ReturnType<typeof resolveMergeConflict>>
      try {
        mr = await resolveMergeConflict(
          {
            mergeRequestId: args.input.mergeRequestId,
            taskId: args.input.taskId,
            field: args.input.field,
            choice: args.input.choice,
            value: args.input.value,
          },
          context.user?.id ?? context.agent?.id ?? 'system',
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.conflict_resolved',
        targetType: 'project',
        targetId: existing.sourceBranchId,
        workspaceId: context.workspaceId,
        detail: `mergeRequest=${mr.id}; task=${args.input.taskId}; field=${args.input.field}; choice=${args.input.choice}`,
      })
      return mr
    },
    approveMergeRequest: async (
      _parent: unknown,
      args: { id: string; comment?: string | null; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_READ')
      const user = requireHumanOperator(context, '仅 Human 项目管理员/所有者可以批准合并请求')
      const existing = await getMergeRequest(args.id)
      if (existing === null) throw new GraphQLError('合并请求不存在', { extensions: { code: 'NOT_FOUND' } })
      if (args.expectedVersion !== undefined && args.expectedVersion !== null && args.expectedVersion !== existing.version) {
        throw new GraphQLError('合并请求版本冲突，请刷新后重试', { extensions: { code: 'CONFLICT' } })
      }
      await requireVisibleProject(existing.targetProjectId, context)
      await requireProjectCapability(context, existing.targetProjectId, 'manage_project_members')
      let mr: Awaited<ReturnType<typeof approveMergeRequest>>
      try {
        mr = await approveMergeRequest(
          args.id,
          user.id,
          args.comment ?? null,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.merge_request_approved',
        targetType: 'project',
        targetId: existing.sourceBranchId,
        workspaceId: context.workspaceId,
        detail: `mergeRequest=${mr.id}; actor=${user.id}`,
      })
      return mr
    },
    rejectMergeRequest: async (
      _parent: unknown,
      args: { id: string; reason?: string | null; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_READ')
      const user = requireHumanOperator(context, '仅 Human 项目管理员/所有者可以拒绝合并请求')
      const existing = await getMergeRequest(args.id)
      if (existing === null) throw new GraphQLError('合并请求不存在', { extensions: { code: 'NOT_FOUND' } })
      if (args.expectedVersion !== undefined && args.expectedVersion !== null && args.expectedVersion !== existing.version) {
        throw new GraphQLError('合并请求版本冲突，请刷新后重试', { extensions: { code: 'CONFLICT' } })
      }
      await requireVisibleProject(existing.targetProjectId, context)
      await requireProjectCapability(context, existing.targetProjectId, 'manage_project_members')
      let mr: Awaited<ReturnType<typeof rejectMergeRequest>>
      try {
        mr = await rejectMergeRequest(args.id, user.id, args.reason ?? null)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await publishWorkspaceOrgChange()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.merge_request_rejected',
        targetType: 'project',
        targetId: existing.sourceBranchId,
        workspaceId: context.workspaceId,
        detail: `mergeRequest=${mr.id}; reason=${mr.rejectReason ?? ''}`,
      })
      emitBranchWebhook(context, 'project_branch.rejected', existing.sourceBranchId, {
        branchId: existing.sourceBranchId,
        mainProjectId: existing.targetProjectId,
        mergeRequestId: mr.id,
        reason: mr.rejectReason,
      })
      return mr
    },
    mergeProjectBranch: async (
      _parent: unknown,
      args: { id: string; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_READ')
      const user = requireHumanOperator(context, '仅 Human 可以执行分支合并')
      const existing = await getMergeRequest(args.id)
      if (existing === null) throw new GraphQLError('合并请求不存在', { extensions: { code: 'NOT_FOUND' } })
      await requireVisibleProject(existing.targetProjectId, context)
      await requireVisibleProject(existing.sourceBranchId, context)
      await requireProjectCapability(context, existing.targetProjectId, 'write_project_content')
      let result: Awaited<ReturnType<typeof mergeProjectBranch>>
      try {
        result = await mergeProjectBranch(args.id, user.id, {
          expectedVersion: args.expectedVersion ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await publishWorkspaceOrgChange()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.merged',
        targetType: 'project',
        targetId: existing.targetProjectId,
        workspaceId: context.workspaceId,
        detail: `mergeRequest=${result.mergeRequest.id}; branch=${existing.sourceBranchId}; revision=${result.revision.id}; created=${result.mergeRecord.appliedChanges.tasksCreated.length}; updated=${result.mergeRecord.appliedChanges.tasksUpdated.length}`,
      })
      emitBranchWebhook(context, 'project_branch.merged', existing.targetProjectId, {
        branchId: existing.sourceBranchId,
        mainProjectId: existing.targetProjectId,
        mergeRequestId: result.mergeRequest.id,
        mergedRevisionId: result.revision.id,
        proposalId: result.mergeRecord.proposalId ?? null,
        createdTasks: result.mergeRecord.appliedChanges.tasksCreated.length,
        updatedTasks: result.mergeRecord.appliedChanges.tasksUpdated.length,
      })
      return result
    },
    rollbackProjectMerge: async (
      _parent: unknown,
      args: {
        id: string
        input: {
          reason?: string | null
          force?: boolean | null
          mode?: string | null
          targets?: Array<{ taskId: string; fields?: string[] | null }> | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_READ')
      const user = requireHumanOperator(context, '仅 Human 项目管理员/所有者可以回滚合并')
      const record = await getMergeRecord(args.id)
      if (record === null) throw new GraphQLError('合并记录不存在', { extensions: { code: 'NOT_FOUND' } })
      await requireVisibleProject(record.targetProjectId, context)
      await requireProjectCapability(context, record.targetProjectId, 'manage_project_members')
      let result: Awaited<ReturnType<typeof rollbackProjectMerge>>
      try {
        result = await rollbackProjectMerge(
          args.id,
          {
            reason: args.input.reason ?? null,
            force: args.input.force ?? false,
            mode: args.input.mode ?? 'revert_merge',
            targets: args.input.targets ?? null,
          },
          user.id,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await publishWorkspaceOrgChange()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.rollback_applied',
        targetType: 'project',
        targetId: record.targetProjectId,
        workspaceId: context.workspaceId,
        detail: `mergeRequest=${args.id}; rollback=${result.rollbackRecord.id}; mode=${result.rollbackRecord.mode}; deleted=${result.rollbackRecord.inverseChanges.tasksDeleted.length}; restoredFields=${result.rollbackRecord.inverseChanges.fieldsRestored.length}; forced=${result.rollbackRecord.forced}`,
      })
      emitBranchWebhook(context, 'project_branch.rollback_applied', record.targetProjectId, {
        branchId: record.sourceBranchId,
        mainProjectId: record.targetProjectId,
        mergeRequestId: args.id,
        rollbackId: result.rollbackRecord.id,
        mode: result.rollbackRecord.mode,
        forced: result.rollbackRecord.forced,
      })
      return result
    },
    reopenProjectBranch: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const branch = await getProjectRecord(args.id)
      if (branch === null || branch.kind !== 'branch') {
        throw new GraphQLError('分支不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireVisibleProject(branch.id, context)
      await requireProjectCapability(context, branch.id, 'write_project_content')
      let project: Awaited<ReturnType<typeof reopenProjectBranch>>
      try {
        project = await reopenProjectBranch(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await publishWorkspaceOrgChange()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.reopened',
        targetType: 'project',
        targetId: branch.id,
        workspaceId: context.workspaceId,
        detail: `reopenedCount=${project.branch?.reopenedCount ?? 0}`,
      })
      emitBranchWebhook(context, 'project_branch.reopened', project.id, {
        branchId: project.id,
        mainProjectId: project.parentProjectId,
        reopenedCount: project.branch?.reopenedCount ?? 0,
      })
      return project
    },
    updateMergeSelection: async (
      _parent: unknown,
      args: { id: string; selection: unknown; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const existing = await getMergeRequest(args.id)
      if (existing === null) throw new GraphQLError('合并请求不存在', { extensions: { code: 'NOT_FOUND' } })
      await requireVisibleProject(existing.targetProjectId, context)
      await requireVisibleProject(existing.sourceBranchId, context)
      await requireProjectCapability(context, existing.sourceBranchId, 'write_project_content')
      let mr: Awaited<ReturnType<typeof updateMergeSelection>>
      try {
        mr = await updateMergeSelection(args.id, args.selection, {
          expectedVersion: args.expectedVersion ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.merge_selection_updated',
        targetType: 'project',
        targetId: existing.sourceBranchId,
        workspaceId: context.workspaceId,
        detail: `mergeRequest=${mr.id}; added=${mr.diff.addedTasks.length}; modified=${mr.diff.modifiedTasks.length}; conflicts=${mr.diff.conflicts.length}`,
      })
      return mr
    },
    rebaseProjectBranch: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const branch = await getProjectRecord(args.id)
      if (branch === null || branch.kind !== 'branch') {
        throw new GraphQLError('分支不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireVisibleProject(branch.id, context)
      await requireProjectCapability(context, branch.id, 'write_project_content')
      let result: Awaited<ReturnType<typeof rebaseProjectBranch>>
      try {
        result = await rebaseProjectBranch(args.id, context.user?.id ?? context.agent?.id ?? 'system')
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await publishWorkspaceOrgChange()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.rebased',
        targetType: 'project',
        targetId: branch.id,
        workspaceId: context.workspaceId,
        detail: `revision=${result.revision.id}; appliedTasks=${result.appliedTasks}; appliedFields=${result.appliedFields}`,
      })
      emitBranchWebhook(context, 'project_branch.rebased', branch.id, {
        branchId: branch.id,
        mainProjectId: branch.parentProjectId,
        revisionId: result.revision.id,
        appliedTasks: result.appliedTasks,
        appliedFields: result.appliedFields,
      })
      return result
    },
    restoreProjectSnapshot: async (
      _parent: unknown,
      args: { projectId: string; revisionId: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_READ')
      const user = requireHumanOperator(context, '仅 Human 项目管理员/所有者可以恢复历史快照')
      await requireVisibleProject(args.projectId, context)
      await requireProjectCapability(context, args.projectId, 'manage_project_members')
      let revision: Awaited<ReturnType<typeof restoreProjectSnapshot>>
      try {
        revision = await restoreProjectSnapshot(args.projectId, args.revisionId, user.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'project.branch.snapshot_restored',
        targetType: 'project',
        targetId: args.projectId,
        workspaceId: context.workspaceId,
        detail: `restoredFrom=${args.revisionId}; revision=${revision.id}`,
      })
      emitBranchWebhook(context, 'project_branch.snapshot_restored', args.projectId, {
        mainProjectId: args.projectId,
        restoredFromRevisionId: args.revisionId,
        revisionId: revision.id,
      })
      return revision
    },
    mergeBranchProjectConfig: async (
      _parent: unknown,
      args: { sourceBranchId: string; dryRun?: boolean | null; conflictPolicy?: string | null },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      const role = await resolveExpertWorkspaceRole(context.workspaceId, account.id)
      if (role === null) {
        throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
      }
      const branch = await getProjectRecord(args.sourceBranchId)
      if (branch === null || branch.kind !== 'branch' || branch.parentProjectId === null) {
        throw new GraphQLError('分支不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireVisibleProject(branch.parentProjectId, context)
      await requireVisibleProject(branch.id, context)
      const result = await mergeBranchProjectConfig(args.sourceBranchId, {
        dryRun: args.dryRun === true,
        conflictPolicy: args.conflictPolicy ?? 'merge',
        actor: { userId: account.id, role, auditActor: audit },
      })
      if (result.applied) {
        await refreshLinksIndexSafe()
        await publishWorkspaceOrgChange()
      }
      await appendAuditEvent({
        actor: audit,
        action: 'project.branch.config_merged',
        targetType: 'project',
        targetId: branch.parentProjectId,
        workspaceId: context.workspaceId,
        detail: `branch=${args.sourceBranchId}; dryRun=${result.dryRun}; valid=${result.valid}; created=${result.created}; updated=${result.updated}; skipped=${result.skipped}`,
      })
      if (result.applied) {
        emitBranchWebhook(context, 'project_branch.config_merged', branch.id, {
          branchId: branch.id,
          mainProjectId: branch.parentProjectId,
          created: result.created,
          updated: result.updated,
          skipped: result.skipped,
        })
      }
      return result
    },
    updateProjectOverview: async (
      _parent: unknown,
      args: { projectId: string; overview: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const project = await updateProjectOverview(args.projectId, args.overview)
      await refreshLinksIndexSafe()
      await publishWorkspaceOrgChange()
      return project
    },
    importProjectConfig: async (
      _parent: unknown,
      args: {
        projectId: string
        payload: string
        dryRun?: boolean | null
        conflictPolicy?: string | null
      },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      const role = await resolveExpertWorkspaceRole(context.workspaceId, account.id)
      if (role === null) {
        throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
      }
      const result = await importProjectConfig(args.projectId, args.payload, {
        dryRun: args.dryRun === true,
        conflictPolicy: args.conflictPolicy ?? 'merge',
        actor: { userId: account.id, role, auditActor: audit },
      })
      if (result.applied) {
        await refreshLinksIndexSafe()
        await publishWorkspaceOrgChange()
      }
      await appendAuditEvent({
        actor: audit,
        action: result.dryRun
          ? 'project_config.import_preview'
          : result.applied
            ? 'project_config.imported'
            : 'project_config.import_failed',
        targetType: 'project',
        targetId: args.projectId,
        workspaceId: context.workspaceId,
        detail: `conflictPolicy=${result.conflictPolicy}; dryRun=${result.dryRun}; valid=${result.valid}; created=${result.created}; updated=${result.updated}; skipped=${result.skipped}; errors=${result.errors.length}`,
      })
      return result
    },
    createRule: async (
      _parent: unknown,
      args: { input: Parameters<typeof createRule>[0] },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      let rule
      try {
        rule = await createRule(args.input, principal.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'rule.created',
        targetType: 'rule',
        targetId: rule.id,
        workspaceId: context.workspaceId,
        detail: `name=${rule.name}; event=${rule.trigger.event}; actions=${rule.actions.length}`,
      })
      return rule
    },
    createRuleFromTemplate: async (
      _parent: unknown,
      args: { input: { templateId: string; projectId?: string | null } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      let rule
      try {
        rule = await createRuleFromTemplate(args.input.templateId, args.input.projectId ?? null, principal.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'rule.created',
        targetType: 'rule',
        targetId: rule.id,
        workspaceId: context.workspaceId,
        detail: `template=${args.input.templateId}; projectId=${rule.projectId ?? '-'}`,
      })
      return rule
    },
    updateRule: async (
      _parent: unknown,
      args: { input: Parameters<typeof updateRule>[1] & { id: string; expectedVersion?: number | null } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      let rule
      try {
        rule = await updateRule(id, patch, { expectedVersion: expectedVersion ?? undefined })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'rule.updated',
        targetType: 'rule',
        targetId: rule.id,
        workspaceId: context.workspaceId,
        detail: `enabled=${rule.enabled}; version=${rule.version}`,
      })
      return rule
    },
    deleteRule: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const deleted = await deleteRule(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'rule.deleted',
          targetType: 'rule',
          targetId: args.id,
          workspaceId: context.workspaceId,
        })
        return deleted
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    createTaskRecurrence: async (
      _parent: unknown,
      args: { input: Parameters<typeof createTaskRecurrence>[0] },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      if (args.input.template?.projectId) {
        await requireProjectCapability(context, args.input.template.projectId, 'write_task')
      }
      let recurrence
      try {
        recurrence = await createTaskRecurrence(args.input, principal.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task_recurrence.created',
        targetType: 'task_recurrence',
        targetId: recurrence.id,
        workspaceId: context.workspaceId,
        detail: `frequency=${recurrence.frequency}; cron=${recurrence.cron}; timezone=${recurrence.timezone}; nextRunAt=${recurrence.nextRunAt ?? '-'}`,
      })
      return recurrence
    },
    updateTaskRecurrence: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          expectedVersion?: number | null
          name?: string | null
          frequency?: string | null
          cron?: string | null
          timezone?: string | null
          action?: string | null
          template?: unknown
          enabled?: boolean | null
          nextRunAt?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      const templateProjectId =
        typeof patch.template === 'object' && patch.template !== null
          ? (patch.template as { projectId?: unknown }).projectId
          : null
      if (typeof templateProjectId === 'string' && templateProjectId.length > 0) {
        await requireProjectCapability(context, templateProjectId, 'write_task')
      }
      let recurrence
      try {
        recurrence = await updateTaskRecurrence(id, patch, { expectedVersion: expectedVersion ?? undefined })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task_recurrence.updated',
        targetType: 'task_recurrence',
        targetId: recurrence.id,
        workspaceId: context.workspaceId,
        detail: `enabled=${recurrence.enabled}; version=${recurrence.version}`,
      })
      return recurrence
    },
    deleteTaskRecurrence: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      try {
        const deleted = await deleteTaskRecurrence(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'task_recurrence.deleted',
          targetType: 'task_recurrence',
          targetId: args.id,
          workspaceId: context.workspaceId,
        })
        return deleted
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    runTaskRecurrence: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const existing = await getTaskRecurrence(args.id)
      if (!existing) throw new GraphQLError('循环任务规则不存在或已被删除', { extensions: { code: 'NOT_FOUND' } })
      if (existing.template.projectId !== null) {
        await requireProjectCapability(context, existing.template.projectId, 'write_task')
      }
      let result
      try {
        result = await runTaskRecurrence(args.id, principal.kind === 'human' ? principal.id : null)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task_recurrence.run',
        targetType: 'task_recurrence',
        targetId: args.id,
        workspaceId: context.workspaceId,
        detail: `action=${result.recurrence.action}; taskId=${result.taskId ?? '-'}; usage=${result.usage ? `remaining=${result.usage.monthlyRemainingPercent}%` : '-'}; error=${result.error ?? '-'}; nextRunAt=${result.recurrence.nextRunAt ?? '-'}`,
      })
      return result
    },
    extractMeetingCapture: async (
      _parent: unknown,
      args: { input: { projectId: string; title?: string | null; transcript: string } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      await requireProjectCapability(context, args.input.projectId, 'write_task')
      let capture
      try {
        capture = await createMeetingCapture(args.input, principal.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'meeting.capture_created',
        targetType: 'meeting_capture',
        targetId: capture.id,
        workspaceId: context.workspaceId,
        detail: `projectId=${capture.projectId}; suggestions=${capture.suggestions.length}`,
      })
      return capture
    },
    acceptMeetingSuggestions: async (
      _parent: unknown,
      args: { input: { captureId: string; suggestionIds?: string[] | null } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const capture = await getMeetingCapture(args.input.captureId)
      if (capture === null) throw new GraphQLError('会议捕获不存在或已被删除', { extensions: { code: 'NOT_FOUND' } })
      await requireProjectCapability(context, capture.projectId, 'write_task')
      let result
      try {
        result = await acceptMeetingSuggestions(
          args.input.captureId,
          args.input.suggestionIds ?? null,
          principal.kind === 'human' ? principal.id : null,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'meeting.tasks_created',
        targetType: 'meeting_capture',
        targetId: capture.id,
        workspaceId: context.workspaceId,
        detail: `projectId=${capture.projectId}; created=${result.createdTaskIds.length}`,
      })
      return result
    },
    createRecordTable: async (
      _parent: unknown,
      args: { input: { name: string; description?: string | null; fields: unknown } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      let table
      try {
        table = await createRecordTable(args.input)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'record_table.created',
        targetType: 'record_table',
        targetId: table.id,
        workspaceId: context.workspaceId,
        detail: `name=${table.name}; fields=${table.fields.length}`,
      })
      return table
    },
    updateRecordTable: async (
      _parent: unknown,
      args: { input: { id: string; expectedVersion?: number | null; name?: string | null; description?: string | null; fields?: unknown } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      let table
      try {
        table = await updateRecordTable(id, patch, { expectedVersion: expectedVersion ?? undefined })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'record_table.updated',
        targetType: 'record_table',
        targetId: table.id,
        workspaceId: context.workspaceId,
        detail: `name=${table.name}; version=${table.version}`,
      })
      return table
    },
    deleteRecordTable: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const deleted = await deleteRecordTable(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'record_table.deleted',
          targetType: 'record_table',
          targetId: args.id,
          workspaceId: context.workspaceId,
        })
        return deleted
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    createRecord: async (
      _parent: unknown,
      args: { input: { tableId: string; values: unknown } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      let row
      try {
        row = await createRecord(args.input.tableId, args.input.values)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'record.created',
        targetType: 'record',
        targetId: row.id,
        workspaceId: context.workspaceId,
        detail: `tableId=${row.tableId}`,
      })
      return row
    },
    updateRecord: async (
      _parent: unknown,
      args: { input: { id: string; values: unknown; expectedVersion?: number | null } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      let row
      try {
        row = await updateRecord(args.input.id, args.input.values, { expectedVersion: args.input.expectedVersion ?? undefined })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'record.updated',
        targetType: 'record',
        targetId: row.id,
        workspaceId: context.workspaceId,
        detail: `tableId=${row.tableId}; version=${row.version}`,
      })
      return row
    },
    deleteRecord: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const deleted = await deleteRecord(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'record.deleted',
          targetType: 'record',
          targetId: args.id,
          workspaceId: context.workspaceId,
        })
        return deleted
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    importRecordsCsv: async (
      _parent: unknown,
      args: { tableId: string; csv: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      let result
      try {
        result = await importRecordsCsv(args.tableId, args.csv)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'record.imported',
        targetType: 'record_table',
        targetId: args.tableId,
        workspaceId: context.workspaceId,
        detail: `imported=${result.imported}; errors=${result.errors.length}`,
      })
      return result
    },
    rescheduleTimelineTask: async (
      _parent: unknown,
      args: { taskId: string; dueDate?: string | null; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const task = await requireTaskCapability(args.taskId, context, 'write_task')
      try {
        const tasks = await readTasks()
        const visible = new Set(tasks.filter((item) => canViewTask(item, context)).map((item) => item.id))
        const { validateDependencyReschedule } = await import('../../src/domain/timeline')
        validateDependencyReschedule(task, args.dueDate ?? null, tasks, visible)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      let updated
      try {
        updated = await updateTask(
          task.id,
          { dueDate: args.dueDate ?? null },
          {
            expectedVersion: args.expectedVersion ?? undefined,
            actor: { id: principal.id, kind: principal.kind, name: context.actor.name || principal.id },
          },
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'task.timeline_rescheduled',
        targetType: 'task',
        targetId: updated.id,
        workspaceId: context.workspaceId,
        detail: `dueDate=${updated.dueDate ?? '-'}; version=${updated.version}`,
      })
      await refreshLinksIndexSafe()
      await publishTaskChange('UPDATED', updated)
      return updated
    },
    requestTaskApproval: async (
      _parent: unknown,
      args: {
        input: {
          taskId: string
          title?: string | null
          description?: string | null
          approverIds?: string[] | null
          dueDate?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const task = await requireTaskCapability(args.input.taskId, context, 'write_task')
      let approval
      try {
        approval = await requestTaskApproval(
          {
            ...args.input,
            taskTitle: task.title,
            projectId: task.projectId,
          },
          { id: principal.id, name: context.actor.name || principal.id },
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'approval.requested',
        targetType: 'approval',
        targetId: approval.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${task.id}; approvers=${approval.approverIds.length}; due=${approval.dueDate ?? '-'}`,
      })
      return approval
    },
    decideTaskApproval: async (
      _parent: unknown,
      args: { id: string; decision: 'approved' | 'rejected' | 'changes_requested'; comment?: string | null },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      const approval = await getApproval(args.id)
      if (approval === null) throw new GraphQLError('审批不存在或已被删除', { extensions: { code: 'NOT_FOUND' } })
      const task = await requireVisibleTask(approval.taskId, context)
      const record = await getWorkspaceRecord(context.workspaceId)
      const canManage = record !== null && canManageWorkspace(record, user.id)
      let updated
      try {
        updated = await decideTaskApproval(
          args.id,
          { decision: args.decision, comment: args.comment ?? null },
          { id: user.id, name: user.name || user.username, canManage },
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromUser(user),
        action: 'approval.decided',
        targetType: 'approval',
        targetId: updated.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${task.id}; decision=${args.decision}; version=${updated.version}`,
      })
      return updated
    },
    createAttachmentAnnotation: async (
      _parent: unknown,
      args: { input: { taskId: string; attachmentId: string; page?: number | null; x: number; y: number; width: number; height: number; comment: string } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireTaskCapability(args.input.taskId, context, 'comment_task')
      const attachments = task.projectId !== null ? await listAttachments(task.projectId) : []
      const attachment = attachments.find((item) => item.id === args.input.attachmentId)
      if (attachment === undefined) throw new GraphQLError('附件不存在或不属于当前任务项目', { extensions: { code: 'BAD_USER_INPUT' } })
      let commentId: string | null = null
      try {
        const comment = await createTaskComment(
          {
            taskId: task.id,
            body: `[Proofing] 附件「${attachment.filename}」第 ${args.input.page ?? 1} 页区域批注：${args.input.comment.trim()}`,
            mentions: [],
          },
          { id: principal.id, kind: principal.kind, name: context.actor.name || principal.id },
        )
        commentId = comment.id
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      let annotation
      try {
        annotation = await createProofingAnnotation({
          ...args.input,
          projectId: task.projectId,
          authorId: principal.id,
          authorName: context.actor.name || principal.id,
          commentId,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'proofing.annotation_created',
        targetType: 'attachment_annotation',
        targetId: annotation.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${task.id}; attachmentId=${annotation.attachmentId}; page=${annotation.page}; commentId=${commentId ?? '-'}`,
      })
      return annotation
    },
    updateAttachmentAnnotation: async (
      _parent: unknown,
      args: { input: { id: string; expectedVersion?: number | null; page?: number | null; x?: number | null; y?: number | null; width?: number | null; height?: number | null; comment?: string | null } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'ACTIVITY_WRITE')
      const existing = await getProofingAnnotation(args.input.id)
      if (existing === null) throw new GraphQLError('批注不存在或已被删除', { extensions: { code: 'NOT_FOUND' } })
      await requireVisibleTask(existing.taskId, context)
      const record = await getWorkspaceRecord(context.workspaceId)
      const canManage = context.user !== null && record !== null && canManageWorkspace(record, context.user.id)
      const { id, expectedVersion, page, x, y, width, height, comment } = args.input
      let updated
      try {
        updated = await updateProofingAnnotation(
          id,
          {
            ...(page !== undefined && page !== null ? { page } : {}),
            ...(x !== undefined && x !== null ? { x } : {}),
            ...(y !== undefined && y !== null ? { y } : {}),
            ...(width !== undefined && width !== null ? { width } : {}),
            ...(height !== undefined && height !== null ? { height } : {}),
            ...(comment !== undefined && comment !== null ? { comment } : {}),
          },
          { expectedVersion: expectedVersion ?? undefined, actorId: principal.id, canManage },
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'proofing.annotation_updated',
        targetType: 'attachment_annotation',
        targetId: updated.id,
        workspaceId: context.workspaceId,
      })
      return updated
    },
    deleteAttachmentAnnotation: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'ACTIVITY_WRITE')
      const existing = await getProofingAnnotation(args.id)
      if (existing === null) throw new GraphQLError('批注不存在或已被删除', { extensions: { code: 'NOT_FOUND' } })
      await requireVisibleTask(existing.taskId, context)
      const record = await getWorkspaceRecord(context.workspaceId)
      const canManage = context.user !== null && record !== null && canManageWorkspace(record, context.user.id)
      let deleted
      try {
        deleted = await deleteProofingAnnotation(args.id, { id: principal.id, canManage })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'proofing.annotation_deleted',
        targetType: 'attachment_annotation',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    createDashboard: async (
      _parent: unknown,
      args: {
        input: {
          name: string
          description?: string | null
          projectId?: string | null
          widgets?: unknown
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      let dashboard
      try {
        dashboard = await createDashboard(args.input, principal.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'dashboard.created',
        targetType: 'dashboard',
        targetId: dashboard.id,
        workspaceId: context.workspaceId,
        detail: `projectId=${dashboard.projectId ?? '-'}; widgets=${dashboard.widgets.length}`,
      })
      return dashboard
    },
    updateDashboard: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          expectedVersion?: number | null
          name?: string | null
          description?: string | null
          projectId?: string | null
          widgets?: unknown
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      let dashboard
      try {
        dashboard = await updateDashboard(id, patch, { expectedVersion: expectedVersion ?? undefined })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'dashboard.updated',
        targetType: 'dashboard',
        targetId: dashboard.id,
        workspaceId: context.workspaceId,
        detail: `version=${dashboard.version}; widgets=${dashboard.widgets.length}`,
      })
      return dashboard
    },
    deleteDashboard: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      let deleted
      try {
        deleted = await deleteDashboard(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'dashboard.deleted',
        targetType: 'dashboard',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    createGoal: async (
      _parent: unknown,
      args: { input: Parameters<typeof createGoal>[0] },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      let goal
      try {
        goal = await createGoal(args.input, account.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'goal.created',
        targetType: 'goal',
        targetId: goal.id,
        workspaceId: context.workspaceId,
        detail: `status=${goal.status}; projects=${goal.projectIds.length}; keyResults=${goal.keyResults.length}`,
      })
      return goal
    },
    updateGoal: async (
      _parent: unknown,
      args: { input: Parameters<typeof updateGoal>[1] & { id: string } },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const { id, expectedVersion, ...patch } = args.input
      let goal
      try {
        goal = await updateGoal(id, patch, { expectedVersion: expectedVersion ?? undefined })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'goal.updated',
        targetType: 'goal',
        targetId: goal.id,
        workspaceId: context.workspaceId,
        detail: `status=${goal.status}; version=${goal.version}`,
      })
      return goal
    },
    deleteGoal: async (_parent: unknown, args: { id: string }, context: GraphQLContext) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let deleted
      try {
        deleted = await deleteGoal(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'goal.deleted',
        targetType: 'goal',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    createProjectFromTemplate: async (
      _parent: unknown,
      args: {
        input: {
          templateId: string
          name?: string | null
          description?: string | null
          areaId?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      const role = await resolveExpertWorkspaceRole(context.workspaceId, account.id)
      if (role === null) {
        throw new GraphQLError('当前账号不是工作区成员', { extensions: { code: 'FORBIDDEN' } })
      }
      let result
      try {
        result = await createProjectFromTemplate(args.input, {
          userId: account.id,
          role,
          auditActor: audit,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await publishWorkspaceOrgChange()
      await appendAuditEvent({
        actor: audit,
        action: 'project.created_from_template',
        targetType: 'project',
        targetId: result.project.id,
        workspaceId: context.workspaceId,
        detail: `templateId=${args.input.templateId}; valid=${result.importResult.valid}; created=${result.importResult.created}; updated=${result.importResult.updated}; skipped=${result.importResult.skipped}`,
      })
      return result
    },
    updateProjectEstimateSystem: async (
      _parent: unknown,
      args: { projectId: string; estimateSystem: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const project = await updateProjectEstimateSystem(args.projectId, args.estimateSystem)
        await publishWorkspaceOrgChange()
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'project.estimate_system_updated',
          targetType: 'project',
          targetId: project.id,
          workspaceId: context.workspaceId,
          detail: `estimateSystem=${project.estimateSystem}`,
        })
        return project
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    createProposal: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          title: string
          goal?: string | null
          status?: ProposalStatus | null
          parentId?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const proposal = await createProposal(args.input)
      await refreshLinksIndexSafe()
      emitWebhookEventSafe({
        event: 'proposal.created',
        projectId: proposal.projectId,
        data: { proposal, actor: webhookActorFromContext(context) },
      })
      return proposal
    },
    updateProposal: async (
      _parent: unknown,
      args: { input: ProposalPatch & { id: string; expectedVersion?: number | null } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      const previous = await getProposal(id)
      if (previous !== null) {
        await requireProjectCapability(context, previous.projectId, 'write_project_content')
      }
      const proposal = await updateProposal(id, patch, { expectedVersion: expectedVersion ?? undefined })
      await refreshLinksIndexSafe()
      emitWebhookEventSafe({
        event: 'proposal.updated',
        projectId: proposal.projectId,
        previousAttributes: diffWebhookAttributes(previous, proposal),
        data: { proposal, actor: webhookActorFromContext(context) },
      })
      return proposal
    },
    deleteProposal: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const previous = await getProposal(args.id)
      if (previous !== null) {
        await requireProjectCapability(context, previous.projectId, 'write_project_content')
      }
      await deleteProposal(args.id)
      await refreshLinksIndexSafe()
      emitWebhookEventSafe({
        event: 'proposal.deleted',
        projectId: previous?.projectId ?? null,
        data: { proposal: previous, actor: webhookActorFromContext(context) },
      })
      return true
    },

    createSavedView: async (
      _parent: unknown,
      args: { input: SavedViewDraft },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      await requireProjectCapability(
        context,
        args.input.scope === 'project' ? (args.input.projectId ?? null) : null,
        'write_saved_view',
      )
      try {
        const view = await createSavedView(args.input, principal.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'saved_view.created',
          targetType: 'saved_view',
          targetId: view.id,
          workspaceId: context.workspaceId,
          detail: `name=${view.name}; scope=${view.scope}; shared=${view.isShared}`,
        })
        return view
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    updateSavedView: async (
      _parent: unknown,
      args: { input: SavedViewPatch & { id: string; expectedVersion?: number | null } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const current = await getSavedView(args.input.id)
      if (current === null) {
        throw new GraphQLError('保存视图不存在或已被删除', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await requireProjectCapability(context, current.projectId, 'write_saved_view')
      const record = context.user !== null ? await getWorkspaceRecord(context.workspaceId) : null
      const isManager =
        context.user !== null && record !== null && canManageWorkspace(record, context.user.id)
      if (!canManageSavedView(current, principal.id, isManager)) {
        throw new GraphQLError('只有视图所有者或工作区管理者可以修改该视图', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      const { id, expectedVersion, ...patch } = args.input
      try {
        const view = await updateSavedView(id, patch, {
          expectedVersion: expectedVersion ?? undefined,
        })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'saved_view.updated',
          targetType: 'saved_view',
          targetId: view.id,
          workspaceId: context.workspaceId,
          detail: `name=${view.name}; version=${view.version}`,
        })
        return view
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    deleteSavedView: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const current = await getSavedView(args.id)
      if (current === null) {
        throw new GraphQLError('保存视图不存在或已被删除', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await requireProjectCapability(context, current.projectId, 'write_saved_view')
      const record = context.user !== null ? await getWorkspaceRecord(context.workspaceId) : null
      const isManager =
        context.user !== null && record !== null && canManageWorkspace(record, context.user.id)
      if (!canManageSavedView(current, principal.id, isManager)) {
        throw new GraphQLError('只有视图所有者或工作区管理者可以删除该视图', {
          extensions: { code: 'FORBIDDEN' },
        })
      }
      await deleteSavedView(args.id)
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'saved_view.deleted',
        targetType: 'saved_view',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return true
    },

    markNotificationRead: async (
      _parent: unknown,
      args: { id: string; read?: boolean | null },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      try {
        return await markNotificationRead(user.id, args.id, args.read !== false)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    markAllNotificationsRead: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      return markAllNotificationsRead(user.id)
    },
    snoozeNotification: async (
      _parent: unknown,
      args: { id: string; until: string },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      try {
        return await snoozeNotification(user.id, args.id, args.until)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    archiveNotification: async (
      _parent: unknown,
      args: { id: string; archived?: boolean | null },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      try {
        const notification = await archiveNotification(user.id, args.id, args.archived !== false)
        await appendAuditEvent({
          actor: auditActorFromUser(user),
          action: 'inbox.notification_archived',
          targetType: 'notification',
          targetId: notification.id,
          workspaceId: context.workspaceId,
          detail: `archived=${notification.archivedAt !== null}`,
        })
        return notification
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    bookmarkNotification: async (
      _parent: unknown,
      args: { id: string; bookmarked?: boolean | null },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      try {
        const notification = await bookmarkNotification(
          user.id,
          args.id,
          args.bookmarked !== false,
        )
        await appendAuditEvent({
          actor: auditActorFromUser(user),
          action: 'inbox.notification_bookmarked',
          targetType: 'notification',
          targetId: notification.id,
          workspaceId: context.workspaceId,
          detail: `bookmarked=${notification.bookmarkedAt !== null}`,
        })
        return notification
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    archiveAllNotifications: async (
      _parent: unknown,
      args: { onlyRead?: boolean | null },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      const archived = await archiveAllNotifications(user.id, args.onlyRead === true)
      await appendAuditEvent({
        actor: auditActorFromUser(user),
        action: 'inbox.notifications_archived',
        targetType: 'notification',
        targetId: user.id,
        workspaceId: context.workspaceId,
        detail: `archived=${archived}; onlyRead=${args.onlyRead === true}`,
      })
      return archived
    },
    replyToNotification: async (
      _parent: unknown,
      args: { id: string; body: string; parentCommentId?: string | null },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      const principal = requirePrincipal(context, 'ACTIVITY_WRITE')
      const notification = await getInboxNotification(user.id, args.id)
      if (notification === null) {
        throw new GraphQLError('通知不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      if (notification.taskId === null) {
        throw new GraphQLError('该通知未关联任务，无法回复', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const task = await requireTaskCapability(notification.taskId, context, 'comment_task')
      const resolvedMentions = await resolveTaskCommentMentions({
        task,
        body: args.body,
        mentions: null,
        workspaceId: context.workspaceId,
      })
      let comment
      try {
        comment = await createTaskComment(
          {
            taskId: task.id,
            parentCommentId: args.parentCommentId ?? null,
            body: args.body,
            mentions: resolvedMentions.mentions,
          },
          {
            id: principal.id,
            kind: principal.kind,
            name: context.actor.name || principal.id,
          },
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await autoSubscribeTaskParticipantsSafe(
        context.workspaceId,
        task,
        principal.kind === 'human' ? [principal.id] : [],
      )
      const mentionRecipientIds = resolvedMentions.recipients.map((recipient) => recipient.id)
      if (mentionRecipientIds.length > 0) {
        await notifyTaskEventSafe({
          task,
          kind: 'comment_mention',
          priority: 'high',
          title: `在评论中提及了你：${task.title}`,
          summary: comment.body,
          actorKind: context.actor.kind,
          actorName: context.actor.name,
          excludeUserId: principal.kind === 'human' ? principal.id : null,
          recipientUserIds: mentionRecipientIds,
          dedupeKey: `task_comment:mention:${comment.id}`,
        })
      }
      await notifyTaskEventSafe({
        task,
        kind: 'comment_created',
        title: `新评论：${task.title}`,
        summary: comment.body,
        actorKind: context.actor.kind,
        actorName: context.actor.name,
        excludeUserId: principal.kind === 'human' ? principal.id : null,
        excludeUserIds: mentionRecipientIds,
        dedupeKey: `task_comment:subscriber:${comment.id}`,
      })
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'inbox.notification_replied',
        targetType: 'task_comment',
        targetId: comment.id,
        workspaceId: context.workspaceId,
        detail: `notificationId=${notification.id}; taskId=${task.id}; mentions=${resolvedMentions.mentions.join(',') || '-'}`,
      })
      await publishTaskCommentChange('CREATED', task.id, comment)
      emitWebhookEventSafe({
        event: 'task_comment.created',
        projectId: task.projectId,
        data: { task, comment, actor: webhookActorFromContext(context) },
      })
      return comment
    },
    createFollowUpTaskFromNotification: async (
      _parent: unknown,
      args: { id: string; title?: string | null; notes?: string | null },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const notification = await getInboxNotification(user.id, args.id)
      if (notification === null) {
        throw new GraphQLError('通知不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      const projectId = notification.projectId
      if (projectId === null || projectId.trim().length === 0) {
        throw new GraphQLError('该通知未关联项目，无法创建跟进任务', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      await requireProjectCapability(context, projectId, 'write_task')
      let parentId: string | null = null
      if (notification.taskId !== null) {
        const sourceTask = await getTask(notification.taskId)
        if (
          sourceTask !== null &&
          sourceTask.projectId === projectId &&
          canViewTask(sourceTask, { user, agent: null })
        ) {
          parentId = sourceTask.id
        }
      }
      const rawTitle =
        typeof args.title === 'string' && args.title.trim().length > 0
          ? args.title.trim()
          : `跟进：${notification.title}`
      const title = rawTitle.slice(0, 140)
      const body =
        typeof args.notes === 'string' && args.notes.trim().length > 0
          ? args.notes.trim()
          : `来自通知「${notification.title}」的跟进任务。\n\n${notification.summary}\n\n来源任务：${notification.taskId ?? '无'}`
      let task
      try {
        task = await createTask(
          {
            title,
            notes: body,
            projectId,
            parentId,
            bucket: 'inbox',
            visibility: 'workspace',
          },
          user.id,
          { actorKind: 'human' },
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await autoSubscribeTaskParticipantsSafe(context.workspaceId, task, [user.id])
      await refreshLinksIndexSafe()
      await publishTaskChange('CREATED', task)
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'inbox.follow_up_created',
        targetType: 'task',
        targetId: task.id,
        workspaceId: context.workspaceId,
        detail: `notificationId=${notification.id}; projectId=${projectId}; parentId=${parentId ?? '-'}`,
      })
      emitWebhookEventSafe({
        event: 'task.created',
        projectId: task.projectId,
        data: { task, actor: webhookActorFromContext(context) },
      })
      triggerTaskEventAutomationsSafe({ type: 'created', task, actorKind: context.actor.kind })
      return task
    },
    subscribeTask: async (
      _parent: unknown,
      args: { taskId: string },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      await requireVisibleTask(args.taskId, context)
      return subscribeTask(user.id, args.taskId)
    },
    unsubscribeTask: async (
      _parent: unknown,
      args: { taskId: string },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      return unsubscribeTask(user.id, args.taskId)
    },
    createMilestone: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          title: string
          description?: string | null
          targetDate?: string | null
          order?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        await requireVisibleProject(args.input.projectId, context)
        const milestone = await createMilestone(args.input)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'milestone.created',
          targetType: 'milestone',
          targetId: milestone.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${milestone.projectId}; title=${milestone.title}`,
        })
        return milestone
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    updateMilestone: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          title?: string | null
          description?: string | null
          targetDate?: string | null
          order?: number | null
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      try {
        const milestone = await updateMilestone(id, patch, {
          expectedVersion: expectedVersion ?? undefined,
        })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'milestone.updated',
          targetType: 'milestone',
          targetId: milestone.id,
          workspaceId: context.workspaceId,
          detail: `version=${milestone.version}`,
        })
        return milestone
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    deleteMilestone: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        await deleteMilestone(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'milestone.deleted',
          targetType: 'milestone',
          targetId: args.id,
          workspaceId: context.workspaceId,
        })
        return true
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    // —— Plane P1-1a：项目周期（Cycle） ——
    createCycle: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          title: string
          description?: string | null
          startDate?: string | null
          endDate?: string | null
          leadId?: string | null
          status?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        await requireVisibleProject(args.input.projectId, context)
        const cycle = await createCycle(args.input)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'cycle.created',
          targetType: 'cycle',
          targetId: cycle.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${cycle.projectId}; title=${cycle.title}; status=${cycle.status}`,
        })
        return cycle
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    updateCycle: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          title?: string | null
          description?: string | null
          startDate?: string | null
          endDate?: string | null
          leadId?: string | null
          status?: string | null
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      try {
        const existing = await getCycle(id)
        if (existing === null) throw new Error('周期不存在或已被删除')
        await requireVisibleProject(existing.projectId, context)
        const cycle = await updateCycle(id, patch, {
          expectedVersion: expectedVersion ?? undefined,
        })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'cycle.updated',
          targetType: 'cycle',
          targetId: cycle.id,
          workspaceId: context.workspaceId,
          detail: `version=${cycle.version}; status=${cycle.status}`,
        })
        return cycle
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    deleteCycle: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const existing = await getCycle(args.id)
        if (existing === null) throw new Error('周期不存在或已被删除')
        await requireVisibleProject(existing.projectId, context)
        await deleteCycle(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'cycle.deleted',
          targetType: 'cycle',
          targetId: args.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${existing.projectId}`,
        })
        return true
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    completeCycle: async (
      _parent: unknown,
      args: { id: string; migrateToCycleId?: string | null; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const existing = await getCycle(args.id)
        if (existing === null) throw new Error('周期不存在或已被删除')
        await requireVisibleProject(existing.projectId, context)
        const cycle = await completeCycle(args.id, {
          migrateToCycleId: args.migrateToCycleId ?? null,
          expectedVersion: args.expectedVersion ?? undefined,
        })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'cycle.completed',
          targetType: 'cycle',
          targetId: cycle.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${cycle.projectId}; migratedTo=${args.migrateToCycleId ?? '-'}`,
        })
        return cycle
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    // —— Plane P1-2a：Task Type 与 Project Custom Fields ——
    createTaskType: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          name: string
          icon?: string | null
          color?: string | null
          isDefault?: boolean | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        await requireVisibleProject(args.input.projectId, context)
        const taskType = await createTaskType(args.input)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'task_type.created',
          targetType: 'task_type',
          targetId: taskType.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${taskType.projectId}; name=${taskType.name}; default=${taskType.isDefault}`,
        })
        return taskType
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    updateTaskType: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          name?: string | null
          icon?: string | null
          color?: string | null
          isDefault?: boolean | null
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      try {
        const existing = await getTaskType(id)
        if (existing === null) throw new Error('任务类型不存在或已被删除')
        await requireVisibleProject(existing.projectId, context)
        const taskType = await updateTaskType(id, patch, {
          expectedVersion: expectedVersion ?? undefined,
        })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'task_type.updated',
          targetType: 'task_type',
          targetId: taskType.id,
          workspaceId: context.workspaceId,
          detail: `version=${taskType.version}; name=${taskType.name}; default=${taskType.isDefault}`,
        })
        return taskType
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    deleteTaskType: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const existing = await getTaskType(args.id)
        if (existing === null) throw new Error('任务类型不存在或已被删除')
        await requireVisibleProject(existing.projectId, context)
        await deleteTaskType(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'task_type.deleted',
          targetType: 'task_type',
          targetId: args.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${existing.projectId}; name=${existing.name}`,
        })
        return true
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    createProjectCustomField: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          name: string
          type: string
          options?: string[] | null
          required?: boolean | null
          defaultValue?: unknown
          appliesToTypeIds?: string[] | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        await requireVisibleProject(args.input.projectId, context)
        const field = await createCustomField(args.input)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'custom_field.created',
          targetType: 'custom_field',
          targetId: field.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${field.projectId}; name=${field.name}; type=${field.type}; required=${field.required}`,
        })
        return field
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    updateProjectCustomField: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          name?: string | null
          type?: string | null
          options?: string[] | null
          required?: boolean | null
          defaultValue?: unknown
          appliesToTypeIds?: string[] | null
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      try {
        const existing = await getCustomField(id)
        if (existing === null) throw new Error('自定义字段不存在或已被删除')
        await requireVisibleProject(existing.projectId, context)
        const field = await updateCustomField(id, patch, {
          expectedVersion: expectedVersion ?? undefined,
        })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'custom_field.updated',
          targetType: 'custom_field',
          targetId: field.id,
          workspaceId: context.workspaceId,
          detail: `version=${field.version}; name=${field.name}; type=${field.type}; required=${field.required}`,
        })
        return field
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    deleteProjectCustomField: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const existing = await getCustomField(args.id)
        if (existing === null) throw new Error('自定义字段不存在或已被删除')
        await requireVisibleProject(existing.projectId, context)
        await deleteCustomField(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'custom_field.deleted',
          targetType: 'custom_field',
          targetId: args.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${existing.projectId}; name=${existing.name}`,
        })
        return true
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    // —— Plane P1-1b：项目交付模块（Module） ——
    createModule: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          title: string
          description?: string | null
          leadId?: string | null
          memberIds?: string[] | null
          status?: string | null
          startDate?: string | null
          targetDate?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        await requireVisibleProject(args.input.projectId, context)
        const module = await createModule(args.input)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'module.created',
          targetType: 'module',
          targetId: module.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${module.projectId}; title=${module.title}; status=${module.status}`,
        })
        return module
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    updateModule: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          title?: string | null
          description?: string | null
          leadId?: string | null
          memberIds?: string[] | null
          status?: string | null
          startDate?: string | null
          targetDate?: string | null
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      try {
        const existing = await getModule(id)
        if (existing === null) throw new Error('模块不存在或已被删除')
        await requireVisibleProject(existing.projectId, context)
        const module = await updateModule(id, patch, {
          expectedVersion: expectedVersion ?? undefined,
        })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'module.updated',
          targetType: 'module',
          targetId: module.id,
          workspaceId: context.workspaceId,
          detail: `version=${module.version}; status=${module.status}`,
        })
        return module
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    deleteModule: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const existing = await getModule(args.id)
        if (existing === null) throw new Error('模块不存在或已被删除')
        await requireVisibleProject(existing.projectId, context)
        await deleteModule(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'module.deleted',
          targetType: 'module',
          targetId: args.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${existing.projectId}`,
        })
        return true
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    createProjectUpdate: async (
      _parent: unknown,
      args: { input: { projectId: string; health: string; body: string } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        await requireVisibleProject(args.input.projectId, context)
        const update = await createProjectUpdate(args.input, {
          id: principal.id,
          name: context.actor.name || principal.id,
        })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'project_update.created',
          targetType: 'project_update',
          targetId: update.id,
          workspaceId: context.workspaceId,
          detail: `projectId=${update.projectId}; health=${update.health}`,
        })
        return update
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    updateProjectUpdate: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          health?: string | null
          body?: string | null
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, expectedVersion, ...patch } = args.input
      try {
        const update = await updateProjectUpdate(id, patch, {
          expectedVersion: expectedVersion ?? undefined,
        })
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'project_update.updated',
          targetType: 'project_update',
          targetId: update.id,
          workspaceId: context.workspaceId,
          detail: `version=${update.version}`,
        })
        return update
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    deleteProjectUpdate: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        await deleteProjectUpdate(args.id)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'project_update.deleted',
          targetType: 'project_update',
          targetId: args.id,
          workspaceId: context.workspaceId,
        })
        return true
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    updateProjectUpdateReminder: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          enabled?: boolean | null
          cron?: string | null
          timezone?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      await requireVisibleProject(args.input.projectId, context)
      const { projectId, ...patch } = args.input
      try {
        const setting = await updateProjectUpdateReminder(projectId, patch)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'project_update.reminder_updated',
          targetType: 'project',
          targetId: projectId,
          workspaceId: context.workspaceId,
          detail: `enabled=${setting.enabled}; cron=${setting.cron}; timezone=${setting.timezone}`,
        })
        return setting
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    updateWorkloadCapacity: async (
      _parent: unknown,
      args: {
        input: {
          defaultWeeklyHours?: number | null
          memberWeeklyHours?: Record<string, number> | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      try {
        const capacity = await updateWorkloadCapacity(args.input)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'workload.capacity_updated',
          targetType: 'workload_capacity',
          targetId: context.workspaceId,
          workspaceId: context.workspaceId,
          detail: `defaultWeeklyHours=${capacity.defaultWeeklyHours}; members=${Object.keys(capacity.memberWeeklyHours).length}`,
        })
        return capacity
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    createResearch: async (
      _parent: unknown,
      args: { input: { title: string; body: string } },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      await requireProjectCapability(context, null, 'write_project_content')
      const report = await createResearch(args.input)
      await refreshLinksIndexSafe()
      return report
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
      await requireProjectCapability(context, args.projectId, 'write_project_content')
      const file = await args.file
      const attachment = await saveAttachment(
        args.projectId,
        file,
        context.actor.name || principal.id,
        args.kind ?? 'general',
      )
      await refreshLinksIndexSafe()
      return attachment
    },
    deleteAttachment: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const existingAttachment = (await listAttachments(null, null)).find((item) => item.id === args.id)
      if (existingAttachment !== undefined) {
        await requireProjectCapability(context, existingAttachment.projectId, 'write_project_content')
      }
      await deleteAttachment(args.id)
      await refreshLinksIndexSafe()
      return true
    },
    createReference: async (
      _parent: unknown,
      args: { input: ReferenceCreateInput },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      await requireProjectCapability(context, args.input.projectId, 'write_project_content')
      return createReference(args.input, context.actor.name || principal.id)
    },
    updateReference: async (
      _parent: unknown,
      args: { input: ReferenceUpdateInput },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const existingRef = await getReference(args.input.id)
      if (existingRef !== null) {
        await requireProjectCapability(context, existingRef.projectId, 'write_project_content')
      }
      return updateReference(args.input)
    },
    deleteReference: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const existingRef = await getReference(args.id)
      if (existingRef !== null) {
        await requireProjectCapability(context, existingRef.projectId, 'write_project_content')
      }
      await deleteReference(args.id)
      return true
    },
    clipReference: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const existing = await getReference(args.id)
      if (existing === null) {
        throw new GraphQLError('参考资料不存在或已被删除', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await requireProjectCapability(context, existing.projectId, 'write_project_content')
      if (context.agent !== null) {
        const allowed = context.agent.allowedProjectIds ?? []
        if (allowed.length > 0 && !allowed.includes(existing.projectId)) {
          throw new GraphQLError('无权访问该参考资料', { extensions: { code: 'FORBIDDEN' } })
        }
      }
      try {
        const updated = await clipReference(args.id)
        await appendAuditEvent({
          actor: auditActorFromContext(context),
          action: 'reference.clipped',
          targetType: 'reference',
          targetId: updated.id,
          workspaceId: context.workspaceId,
          detail: `status=${updated.snapshot?.status ?? 'none'}; bytes=${updated.snapshot?.bytes ?? 0}`,
        })
        return updated
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    createRetroEntry: async (
      _parent: unknown,
      args: { input: RetroCreateInput },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      await requireProjectCapability(context, args.input.projectId, 'write_project_content')
      return createRetroEntry(args.input, context.actor.name || principal.id)
    },
    updateRetroEntry: async (
      _parent: unknown,
      args: { input: RetroUpdateInput },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      return updateRetroEntry(args.input)
    },
    deleteRetroEntry: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      await deleteRetroEntry(args.id)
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
      const task = await requireTaskCapability(args.input.taskId, context, 'accept_task')
      if (principal.kind === 'agent') {
        await trackAgentTaskEngagementSafe(context, task, { reads: 1 }, 'read')
      }
      const expert = await resolveRunExpert(context, args.input.expertId, 'plan')
      const result = await runPlanAgent({
        taskId: task.id,
        extraInstructions: args.input.extraInstructions ?? null,
        expertId: expert?.id ?? null,
        initiatedByAgentId: principal.kind === 'agent' ? principal.id : null,
        triggerUserId: context.user?.id ?? null,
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
      if (task === null && projectId !== null) await requireVisibleProject(projectId, context)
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
        initiatedByAgentId: principal.kind === 'agent' ? principal.id : null,
        triggerUserId: context.user?.id ?? null,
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
      if (task === null && projectId !== null) await requireVisibleProject(projectId, context)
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
        initiatedByAgentId: principal.kind === 'agent' ? principal.id : null,
        triggerUserId: context.user?.id ?? null,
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
      const record = await getAgentRunRecord(args.runId)
      if (record !== null && record.executionMode === 'local') {
        await requireVisibleTarget(record.taskId, context)
        return cancelLocalRun(record.runId)
      }
      const taskId = getAgentRunTaskId(args.runId)
      if (taskId === null) return false
      await requireVisibleTarget(taskId, context)
      return requestCancelAgentRun(args.runId)
    },
    createLocalDaemonToken: async (
      _parent: unknown,
      args: { input: { name: string } },
      context: GraphQLContext,
    ) => {
      const user = await requireWorkspaceManager(context)
      try {
        const created = await createLocalDaemonToken(args.input, user.id)
        await appendAuditEvent({
          actor: auditActorFromUser(user),
          action: 'local_daemon_token.created',
          targetType: 'local_daemon_token',
          targetId: created.tokenInfo.id,
          workspaceId: context.workspaceId,
          detail: `name=${created.tokenInfo.name}`,
        })
        return created
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    revokeLocalDaemonToken: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const user = await requireWorkspaceManager(context)
      const revoked = await revokeLocalDaemonToken(args.id)
      if (revoked) {
        await appendAuditEvent({
          actor: auditActorFromUser(user),
          action: 'local_daemon_token.revoked',
          targetType: 'local_daemon_token',
          targetId: args.id,
          workspaceId: context.workspaceId,
        })
      }
      return revoked
    },
    setProjectRepository: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          repoUrl: string
          defaultBranch?: string | null
          localPath?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      await requireVisibleProject(args.input.projectId, context)
      await requireProjectCapability(context, args.input.projectId, 'write_project_content')
      try {
        const binding = await setProjectRepository(args.input, { userId: user.id })
        await appendAuditEvent({
          actor: auditActorFromUser(user),
          action: 'project_repository.updated',
          targetType: 'project',
          targetId: binding.projectId,
          workspaceId: context.workspaceId,
          projectId: binding.projectId,
          detail: `repo=${binding.repoUrl}; branch=${binding.defaultBranch}; localPath=${binding.localPath ?? '—'}`,
        })
        return binding
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    clearProjectRepository: async (
      _parent: unknown,
      args: { projectId: string },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      await requireVisibleProject(args.projectId, context)
      await requireProjectCapability(context, args.projectId, 'write_project_content')
      const cleared = await clearProjectRepository(args.projectId)
      if (cleared) {
        await appendAuditEvent({
          actor: auditActorFromUser(user),
          action: 'project_repository.cleared',
          targetType: 'project',
          targetId: args.projectId,
          workspaceId: context.workspaceId,
          projectId: args.projectId,
        })
      }
      return cleared
    },
    startLocalRun: async (
      _parent: unknown,
      args: {
        input: {
          taskId: string
          runtimeId: string
          cliTool: string
          extraInstructions?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireTaskCapability(args.input.taskId, context, 'write_task')
      try {
        const result = await startLocalRun({
          taskId: task.id,
          runtimeId: args.input.runtimeId,
          cliTool: args.input.cliTool,
          extraInstructions: args.input.extraInstructions ?? null,
          actor: {
            id: principal.id,
            kind: principal.kind,
            name: context.actor.name || principal.id,
          },
        })
        await publishTaskChange('UPDATED', { ...task, status: result.taskStatus as Task['status'] })
        return { run: result.run, taskStatus: result.taskStatus }
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    registerLocalRuntime: async (
      _parent: unknown,
      args: {
        input: {
          runtimeId?: string | null
          name: string
          os: string
          arch: string
          tools: Array<{ tool: string; version?: string | null; available?: boolean | null }>
        }
      },
      context: GraphQLContext,
    ) => {
      const daemon = requireLocalDaemon(context)
      try {
        const record = await registerLocalRuntimeRecord(args.input, {
          userId: null,
          userName: `daemon:${daemon.name}`,
        })
        return {
          id: record.id,
          name: record.name,
          os: record.os,
          arch: record.arch,
          tools: record.tools,
          online: true,
          lastHeartbeatAt: record.lastHeartbeatAt,
          createdAt: record.createdAt,
          activeRunCount: 0,
        }
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    heartbeatLocalRuntime: async (
      _parent: unknown,
      args: {
        input: {
          runtimeId: string
          activeRuns?: Array<{ runId: string; leaseId: string }> | null
        }
      },
      context: GraphQLContext,
    ) => {
      requireLocalDaemon(context)
      try {
        return await heartbeatLocalRuntime(
          args.input.runtimeId,
          args.input.activeRuns ?? [],
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    claimLocalRun: async (
      _parent: unknown,
      args: { input: { runtimeId: string } },
      context: GraphQLContext,
    ) => {
      const daemon = requireLocalDaemon(context)
      try {
        return await claimLocalRun(args.input.runtimeId, daemon.name)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    appendLocalRunEvents: async (
      _parent: unknown,
      args: {
        input: {
          runId: string
          leaseId: string
          events: Array<{
            type: string
            delta?: string | null
            error?: string | null
            message?: string | null
            toolName?: string | null
            activityType?: string | null
            durationMs?: number | null
            exitCode?: number | null
            contentHash?: string | null
            stepIndex?: number | null
            reason?: string | null
          }>
        }
      },
      context: GraphQLContext,
    ) => {
      requireLocalDaemon(context)
      const run = await getAgentRunRecord(args.input.runId)
      if (run === null || !run.runtimeId) {
        throw new GraphQLError('本地运行不存在', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      try {
        return await appendLocalRunEvents(run.runtimeId, args.input)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    completeLocalRun: async (
      _parent: unknown,
      args: {
        input: {
          runId: string
          leaseId: string
          output: string
          changedFiles?: string[] | null
          branch?: string | null
          commitHash?: string | null
          pushed?: boolean | null
          cliVersion?: string | null
          worktreePath?: string | null
          durationMs?: number | null
          gitNote?: string | null
          usage?: {
            model?: string | null
            inputTokens?: number | null
            outputTokens?: number | null
            totalTokens?: number | null
            cacheReadTokens?: number | null
            cacheWriteTokens?: number | null
          } | null
        }
      },
      context: GraphQLContext,
    ) => {
      requireLocalDaemon(context)
      const run = await getAgentRunRecord(args.input.runId)
      if (run === null || !run.runtimeId) {
        throw new GraphQLError('本地运行不存在', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      try {
        const result = await completeLocalRun(run.runtimeId, args.input)
        await publishActivityChange('MEMO_CREATED', result.taskId)
        await publishActivityChange('SUBMISSION_CREATED', result.taskId)
        const updatedTask = await getTask(result.taskId)
        if (updatedTask !== null) await publishTaskChange('UPDATED', updatedTask)
        return result
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    failLocalRun: async (
      _parent: unknown,
      args: {
        input: {
          runId: string
          leaseId: string
          error?: string | null
          cancelled?: boolean | null
          failureCategory?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      requireLocalDaemon(context)
      const run = await getAgentRunRecord(args.input.runId)
      if (run === null || !run.runtimeId) {
        throw new GraphQLError('本地运行不存在', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      try {
        return await failLocalRun(run.runtimeId, args.input)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    steerLocalRun: async (
      _parent: unknown,
      args: { input: { runId: string; message: string } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const run = await getAgentRunRecord(args.input.runId)
      if (run === null) {
        throw new GraphQLError('运行记录不存在', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await requireTaskCapability(run.taskId, context, 'write_task')
      try {
        return await steerLocalRun(args.input.runId, args.input.message, {
          kind: principal.kind,
          name: context.actor.name || principal.id,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    pollLocalRunCommands: async (
      _parent: unknown,
      args: { input: { runtimeId: string; activeRuns: Array<{ runId: string; leaseId: string }> } },
      context: GraphQLContext,
    ) => {
      requireLocalDaemon(context)
      try {
        return await pollLocalRunCommands(args.input.runtimeId, args.input.activeRuns)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    runDelegatedAgent: async (
      _parent: unknown,
      args: { input: { taskId: string; extraInstructions?: string | null } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const task = await requireTaskCapability(args.input.taskId, context, 'accept_task')
      const delegate = task.delegate ?? null
      if (delegate === null) {
        throw new GraphQLError('任务尚未委派 Agent 或专家', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      if (delegate.kind !== 'expert') {
        throw new GraphQLError(
          '外部 Agent 委派需由 Agent 通过 MCP / GraphQL 认领处理；当前接口仅直接运行已委派的专家',
          { extensions: { code: 'BAD_USER_INPUT' } },
        )
      }
      const expert = await resolveRunExpert(context, delegate.id)
      if (expert === null) {
        throw new GraphQLError('被委派的专家不存在或已被删除', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      if (principal.kind === 'agent') {
        await trackAgentTaskEngagementSafe(context, task, { reads: 1 }, 'read')
      }
      const result = await runAgent({
        taskId: task.id,
        role: expert.baseRole,
        extraInstructions: args.input.extraInstructions ?? null,
        expertId: expert.id,
        initiatedByAgentId: principal.kind === 'agent' ? principal.id : null,
        triggerUserId: context.user?.id ?? null,
      })
      if (result.memo !== null) await publishActivityChange('MEMO_CREATED', task.id)
      if (result.submission !== null) await publishActivityChange('SUBMISSION_CREATED', task.id)
      if (result.review !== null) await publishActivityChange('REVIEW_CREATED', task.id)
      return result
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
      if (source.executionMode === 'local') {
        throw new GraphQLError('本地 CLI 运行暂不支持 retryAgentRun，请重新发起 startLocalRun', {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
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
        initiatedByAgentId: context.agent?.id ?? null,
        triggerUserId: context.user?.id ?? null,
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
    requestAgentInput: async (
      _parent: unknown,
      args: { runId: string; prompt: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const source = await requireVisibleRunRecord(args.runId, context)
      try {
        const record = await requestAgentInput(source.runId, args.prompt)
        await appendAuditEvent({
          actor: auditActorForPrincipal(context, principal),
          action: 'agent_run.needs_input',
          targetType: 'agent_run',
          targetId: record.runId,
          workspaceId: context.workspaceId,
          detail: `taskId=${record.taskId}; role=${record.role}; promptChars=${args.prompt.trim().length}`,
        })
        return record
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    submitAgentInput: async (
      _parent: unknown,
      args: { runId: string; input: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      requirePrincipal(context, 'ACTIVITY_WRITE')
      const source = await requireVisibleRunRecord(args.runId, context)
      const role = source.role.trim().toLowerCase()
      if (!isAgentRole(role)) {
        throw new GraphQLError(`原运行角色不合法，无法续跑：${source.role}`, {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      let expert = null
      try {
        expert = await resolveRunExpert(context, source.expertId ?? null, role)
      } catch (cause) {
        throw toExpertGraphQLError(cause)
      }
      let result
      try {
        result = await submitAgentInput(source.runId, args.input, {
          expertId: expert?.id ?? null,
          initiatedByAgentId: context.agent?.id ?? null,
          triggerUserId: context.user?.id ?? null,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'agent_run.input_submitted',
        targetType: 'agent_run',
        targetId: source.runId,
        workspaceId: context.workspaceId,
        detail: `taskId=${source.taskId}; role=${source.role}; newRunId=${result.runId}; inputChars=${args.input.trim().length}`,
      })
      if (!result.taskId.startsWith('project:')) {
        if (result.memo !== null) await publishActivityChange('MEMO_CREATED', result.taskId)
        if (result.submission !== null) {
          await publishActivityChange('SUBMISSION_CREATED', result.taskId)
        }
        if (result.review !== null) await publishActivityChange('REVIEW_CREATED', result.taskId)
      }
      return result
    },
    // —— Linear P1：Triage ——
    createTriageRule: async (
      _parent: unknown,
      args: { input: Parameters<typeof createTriageRule>[0] },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let rule
      try {
        rule = await createTriageRule(args.input)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'triage_rule.created',
        targetType: 'triage_rule',
        targetId: rule.id,
        workspaceId: context.workspaceId,
        detail: `name=${rule.name}`,
      })
      return rule
    },
    updateTriageRule: async (
      _parent: unknown,
      args: { input: Parameters<typeof updateTriageRule>[1] & { id: string } },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const { id, ...patch } = args.input
      let rule
      try {
        rule = await updateTriageRule(id, patch)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'triage_rule.updated',
        targetType: 'triage_rule',
        targetId: rule.id,
        workspaceId: context.workspaceId,
        detail: `name=${rule.name}; version=${rule.version}`,
      })
      return rule
    },
    deleteTriageRule: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let deleted: boolean
      try {
        deleted = await deleteTriageRule(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'triage_rule.deleted',
        targetType: 'triage_rule',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    acceptTriageTask: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      await requireTaskCapability(args.id, context, 'write_task')
      let task
      try {
        task = await acceptTriageTask(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await publishTaskChange('UPDATED', task)
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'triage.accepted',
        targetType: 'task',
        targetId: task.id,
        workspaceId: context.workspaceId,
      })
      return task
    },
    declineTriageTask: async (
      _parent: unknown,
      args: { id: string; reason: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      await requireTaskCapability(args.id, context, 'write_task')
      let task
      try {
        task = await declineTriageTask(args.id, args.reason)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await publishTaskChange('UPDATED', task)
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'triage.declined',
        targetType: 'task',
        targetId: task.id,
        workspaceId: context.workspaceId,
        detail: task.triageReason,
      })
      return task
    },
    markTriageDuplicate: async (
      _parent: unknown,
      args: { id: string; primaryTaskId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      await requireTaskCapability(args.id, context, 'write_task')
      await requireVisibleTask(args.primaryTaskId, context)
      let task
      try {
        task = await markTriageDuplicate(args.id, args.primaryTaskId)
        await createTaskRelation(
          { taskId: args.id, relatedTaskId: args.primaryTaskId, type: 'duplicate' },
          context.user?.id ?? context.agent?.id ?? null,
        ).catch(() => undefined)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await publishTaskChange('UPDATED', task)
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'triage.marked_duplicate',
        targetType: 'task',
        targetId: task.id,
        workspaceId: context.workspaceId,
        detail: `primary=${args.primaryTaskId}`,
      })
      return task
    },
    snoozeTriageTask: async (
      _parent: unknown,
      args: { id: string; until: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      await requireTaskCapability(args.id, context, 'write_task')
      let task
      try {
        task = await snoozeTriageTask(args.id, args.until)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await publishTaskChange('UPDATED', task)
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'triage.snoozed',
        targetType: 'task',
        targetId: task.id,
        workspaceId: context.workspaceId,
        detail: `until=${task.triageSnoozedUntil ?? ''}`,
      })
      return task
    },
    // —— Linear P1：任务关系 / 父子自动规则 ——
    createTaskRelation: async (
      _parent: unknown,
      args: { input: Parameters<typeof createTaskRelation>[0] },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      await requireTaskCapability(args.input.taskId, context, 'write_task')
      await requireTaskCapability(args.input.relatedTaskId, context, 'write_task')
      let relation
      try {
        relation = await createTaskRelation(args.input, context.user?.id ?? context.agent?.id ?? null)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'task_relation.created',
        targetType: 'task_relation',
        targetId: relation.id,
        workspaceId: context.workspaceId,
        detail: `${relation.taskId} ${relation.type} ${relation.relatedTaskId}`,
      })
      return relation
    },
    deleteTaskRelation: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      let deleted: boolean
      try {
        deleted = await deleteTaskRelation(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'task_relation.deleted',
        targetType: 'task_relation',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    mergeDuplicateTasks: async (
      _parent: unknown,
      args: { duplicateTaskId: string; primaryTaskId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      await requireTaskCapability(args.duplicateTaskId, context, 'write_task')
      await requireTaskCapability(args.primaryTaskId, context, 'write_task')
      let result
      try {
        result = await mergeDuplicateTasks(
          args.duplicateTaskId,
          args.primaryTaskId,
          context.user?.id ?? context.agent?.id ?? null,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await publishTaskChange('UPDATED', result.duplicate)
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'task.duplicate_merged',
        targetType: 'task',
        targetId: result.duplicate.id,
        workspaceId: context.workspaceId,
        detail: `primary=${result.primary.id}; movedActivity=${result.movedActivity}`,
      })
      return result
    },
    updateProjectWorkflowSettings: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          triageEnabled?: boolean | null
          autoCompleteChildrenOnParentDone?: boolean | null
          autoCompleteParentOnAllChildrenDone?: boolean | null
          timeTrackingEnabled?: boolean | null
          statusDisplay?: Array<{
            status: 'open' | 'in_progress' | 'review' | 'completed'
            label?: string | null
            color?: string | null
            order?: number | null
          }> | null
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      await requireVisibleProject(args.input.projectId, context)
      const patch: ProjectWorkflowSettingsPatch = {}
      if (args.input.triageEnabled !== undefined && args.input.triageEnabled !== null) {
        patch.triageEnabled = args.input.triageEnabled
      }
      if (
        args.input.autoCompleteChildrenOnParentDone !== undefined &&
        args.input.autoCompleteChildrenOnParentDone !== null
      ) {
        patch.autoCompleteChildrenOnParentDone = args.input.autoCompleteChildrenOnParentDone
      }
      if (
        args.input.autoCompleteParentOnAllChildrenDone !== undefined &&
        args.input.autoCompleteParentOnAllChildrenDone !== null
      ) {
        patch.autoCompleteParentOnAllChildrenDone = args.input.autoCompleteParentOnAllChildrenDone
      }
      if (args.input.timeTrackingEnabled !== undefined && args.input.timeTrackingEnabled !== null) {
        patch.timeTrackingEnabled = args.input.timeTrackingEnabled
      }
      if (Array.isArray(args.input.statusDisplay)) {
        const statusDisplay: NonNullable<ProjectWorkflowSettingsPatch['statusDisplay']> = {}
        for (const item of args.input.statusDisplay) {
          statusDisplay[item.status] = {
            ...(item.label !== undefined && item.label !== null ? { label: item.label } : {}),
            ...(item.color !== undefined && item.color !== null ? { color: item.color } : {}),
            ...(item.order !== undefined && item.order !== null ? { order: item.order } : {}),
          }
        }
        patch.statusDisplay = statusDisplay
      }
      let settings
      try {
        settings = await updateProjectWorkflowSettings(args.input.projectId, patch, {
          expectedVersion: args.input.expectedVersion ?? undefined,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'project_workflow.updated',
        targetType: 'project',
        targetId: args.input.projectId,
        workspaceId: context.workspaceId,
        detail: JSON.stringify({
          triageEnabled: settings.triageEnabled,
          autoCompleteChildrenOnParentDone: settings.autoCompleteChildrenOnParentDone,
          autoCompleteParentOnAllChildrenDone: settings.autoCompleteParentOnAllChildrenDone,
          timeTrackingEnabled: settings.timeTrackingEnabled,
          version: settings.version,
        }),
      })
      return toGraphQLWorkflowSettings(settings)
    },
    // —— Linear P1：Automations ——
    createAutomation: async (
      _parent: unknown,
      args: { input: Parameters<typeof createAutomation>[0] },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      let automation
      try {
        automation = await createAutomation(args.input, account.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'automation.created',
        targetType: 'automation',
        targetId: automation.id,
        workspaceId: context.workspaceId,
        detail: `name=${automation.name}; trigger=${automation.trigger.type}; role=${automation.role}`,
      })
      return automation
    },
    updateAutomation: async (
      _parent: unknown,
      args: { input: Parameters<typeof updateAutomation>[1] & { id: string } },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const { id, ...patch } = args.input
      let automation
      try {
        automation = await updateAutomation(id, patch)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'automation.updated',
        targetType: 'automation',
        targetId: automation.id,
        workspaceId: context.workspaceId,
        detail: `name=${automation.name}; enabled=${automation.enabled}; version=${automation.version}`,
      })
      return automation
    },
    deleteAutomation: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let deleted: boolean
      try {
        deleted = await deleteAutomation(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'automation.deleted',
        targetType: 'automation',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    // —— Plane P0-2a：Webhook v2 出站端点 ——
    createWebhookEndpoint: async (
      _parent: unknown,
      args: {
        input: {
          name: string
          url: string
          events: string[]
          projectIds?: string[] | null
          filters?: Record<string, unknown> | null
          enabled?: boolean | null
        }
      },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      let result
      try {
        result = await createWebhookEndpoint(
          {
            name: args.input.name,
            url: args.input.url,
            events: args.input.events,
            projectIds: args.input.projectIds ?? [],
            filters: (args.input.filters ?? null) as never,
            enabled: args.input.enabled ?? true,
          },
          account.id,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'webhook.created',
        targetType: 'webhook_endpoint',
        targetId: result.endpoint.id,
        workspaceId: context.workspaceId,
        detail: `name=${result.endpoint.name}; events=${result.endpoint.events.join(',')}; projects=${result.endpoint.projectIds.join(',') || '*'} ; url=${result.endpoint.url}`,
      })
      return { endpoint: toWebhookEndpointView(result.endpoint), secret: result.secret }
    },
    updateWebhookEndpoint: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          expectedVersion?: number | null
          name?: string | null
          url?: string | null
          events?: string[] | null
          projectIds?: string[] | null
          filters?: Record<string, unknown> | null
          enabled?: boolean | null
        }
      },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const raw = args.input
      let endpoint
      try {
        endpoint = await updateWebhookEndpoint(raw.id, {
          expectedVersion: raw.expectedVersion ?? null,
          ...(raw.name !== undefined && raw.name !== null ? { name: raw.name } : {}),
          ...(raw.url !== undefined && raw.url !== null ? { url: raw.url } : {}),
          ...(raw.events !== undefined && raw.events !== null ? { events: raw.events } : {}),
          ...(raw.projectIds !== undefined && raw.projectIds !== null
            ? { projectIds: raw.projectIds }
            : {}),
          ...(raw.filters !== undefined ? { filters: (raw.filters ?? null) as never } : {}),
          ...(raw.enabled !== undefined && raw.enabled !== null ? { enabled: raw.enabled } : {}),
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'webhook.updated',
        targetType: 'webhook_endpoint',
        targetId: endpoint.id,
        workspaceId: context.workspaceId,
        detail: `name=${endpoint.name}; enabled=${endpoint.enabled}; version=${endpoint.version}; events=${endpoint.events.join(',')}`,
      })
      return toWebhookEndpointView(endpoint)
    },
    deleteWebhookEndpoint: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let deleted: boolean
      try {
        deleted = await deleteWebhookEndpoint(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'webhook.deleted',
        targetType: 'webhook_endpoint',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    rotateWebhookSecret: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let result
      try {
        result = await rotateWebhookSecret(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'webhook.secret_rotated',
        targetType: 'webhook_endpoint',
        targetId: result.endpoint.id,
        workspaceId: context.workspaceId,
        detail: `name=${result.endpoint.name}; version=${result.endpoint.version}`,
      })
      return { endpoint: toWebhookEndpointView(result.endpoint), secret: result.secret }
    },
    testWebhookEndpoint: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let result
      try {
        result = await testWebhookEndpoint(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'webhook.tested',
        targetType: 'webhook_endpoint',
        targetId: args.id,
        workspaceId: context.workspaceId,
        detail: `ok=${result.ok}; status=${result.statusCode ?? '-'}; delivery=${result.deliveryId}`,
      })
      return result
    },
    redeliverWebhookDelivery: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let delivery
      try {
        delivery = await redeliverWebhookDelivery(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'webhook.delivery_redelivered',
        targetType: 'webhook_delivery',
        targetId: delivery.id,
        workspaceId: context.workspaceId,
        detail: `source=${args.id}; endpoint=${delivery.endpointId}; event=${delivery.event}; status=${delivery.status}`,
      })
      return toWebhookDeliveryView(delivery)
    },
    // —— Plane P0-3a：只读分享链接 ——
    createShareLink: async (
      _parent: unknown,
      args: {
        input: {
          resourceKind: string
          resourceId: string
          expiresAt?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      let link
      try {
        link = await createShareLink(
          {
            resourceKind: args.input.resourceKind,
            resourceId: args.input.resourceId,
            expiresAt: args.input.expiresAt ?? null,
          },
          account.id,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'share_link.created',
        targetType: 'share_link',
        targetId: link.id,
        workspaceId: context.workspaceId,
        detail: `resourceKind=${link.resourceKind}; resourceId=${link.resourceId}; expiresAt=${link.expiresAt ?? '-'}`,
      })
      return toShareLinkView(link)
    },
    revokeShareLink: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let link
      try {
        link = await revokeShareLink(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'share_link.revoked',
        targetType: 'share_link',
        targetId: link.id,
        workspaceId: context.workspaceId,
        detail: `resourceKind=${link.resourceKind}; resourceId=${link.resourceId}`,
      })
      return toShareLinkView(link)
    },
    rotateShareLinkToken: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let link
      try {
        link = await rotateShareLinkToken(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'share_link.rotated',
        targetType: 'share_link',
        targetId: link.id,
        workspaceId: context.workspaceId,
        detail: `resourceKind=${link.resourceKind}; resourceId=${link.resourceId}`,
      })
      return toShareLinkView(link)
    },
    // —— Plane P1-5a：外部 Intake Form 管理 ——
    createIntakeForm: async (
      _parent: unknown,
      args: {
        input: {
          projectId: string
          title: string
          description?: string | null
          fields?: unknown
          confirmationMessage?: string | null
          branding?: unknown
          embedEnabled?: boolean | null
          enabled?: boolean | null
          turnstileRequired?: boolean | null
        }
      },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      let form
      try {
        form = await createIntakeForm(
          {
            projectId: args.input.projectId,
            title: args.input.title,
            description: args.input.description ?? null,
            fields: args.input.fields,
            confirmationMessage: args.input.confirmationMessage ?? null,
            branding: args.input.branding ?? null,
            embedEnabled: args.input.embedEnabled ?? null,
            enabled: args.input.enabled ?? null,
            turnstileRequired: args.input.turnstileRequired ?? null,
          },
          account.id,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'intake_form.created',
        targetType: 'intake_form',
        targetId: form.id,
        workspaceId: context.workspaceId,
        detail: `projectId=${form.projectId}; enabled=${form.enabled}; fields=${form.fields.length}`,
      })
      return form
    },
    updateIntakeForm: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          expectedVersion?: number | null
          projectId?: string | null
          title?: string | null
          description?: string | null
          fields?: unknown
          confirmationMessage?: string | null
          branding?: unknown
          embedEnabled?: boolean | null
          enabled?: boolean | null
          turnstileRequired?: boolean | null
        }
      },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const { id, ...patch } = args.input
      let form
      try {
        form = await updateIntakeForm(id, patch)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'intake_form.updated',
        targetType: 'intake_form',
        targetId: form.id,
        workspaceId: context.workspaceId,
        detail: `projectId=${form.projectId}; enabled=${form.enabled}; fields=${form.fields.length}; version=${form.version}`,
      })
      return form
    },
    deleteIntakeForm: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const existing = await getIntakeForm(args.id)
      let deleted
      try {
        deleted = await deleteIntakeForm(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'intake_form.deleted',
        targetType: 'intake_form',
        targetId: args.id,
        workspaceId: context.workspaceId,
        detail: existing ? `projectId=${existing.projectId}` : null,
      })
      return deleted
    },
    rotateIntakeFormToken: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let form
      try {
        form = await rotateIntakeFormToken(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'intake_form.token_rotated',
        targetType: 'intake_form',
        targetId: form.id,
        workspaceId: context.workspaceId,
        detail: `projectId=${form.projectId}; version=${form.version}`,
      })
      return form
    },
    // —— Plane P1-6a：项目级角色管理 ——
    setProjectMember: async (
      _parent: unknown,
      args: { input: { projectId: string; userId: string; role: string } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      await requireVisibleProject(args.input.projectId, context)
      await requireProjectCapability(context, args.input.projectId, 'manage_project_members')
      const role = normalizeProjectRole(args.input.role)
      const existing = await getProjectMember(args.input.projectId, args.input.userId)
      let member
      try {
        member = await setProjectMember(
          { projectId: args.input.projectId, userId: args.input.userId, role },
          principal.id,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: existing === null ? 'project_member.added' : 'project_member.updated',
        targetType: 'project_member',
        targetId: `${member.projectId}:${member.userId}`,
        workspaceId: context.workspaceId,
        detail: `projectId=${member.projectId}; userId=${member.userId}; role=${member.role}`,
      })
      return member
    },
    removeProjectMember: async (
      _parent: unknown,
      args: { projectId: string; userId: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      await requireVisibleProject(args.projectId, context)
      await requireProjectCapability(context, args.projectId, 'manage_project_members')
      const existing = await getProjectMember(args.projectId, args.userId)
      let removed: boolean
      try {
        removed = await removeProjectMember(args.projectId, args.userId)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      if (removed) {
        await appendAuditEvent({
          actor: auditActorFromContext(context),
          action: 'project_member.removed',
          targetType: 'project_member',
          targetId: `${args.projectId}:${args.userId}`,
          workspaceId: context.workspaceId,
          detail: `projectId=${args.projectId}; userId=${args.userId}; previousRole=${existing?.role ?? '-'}`,
        })
      }
      return removed
    },
    // —— Plane P1-5b：轻量 Time Tracking / Worklog ——
    createWorklog: async (
      _parent: unknown,
      args: {
        input: {
          taskId: string
          startedAt: string
          endedAt?: string | null
          durationMinutes?: number | null
          note?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      await requireVisibleTask(args.input.taskId, context)
      let log
      try {
        log = await createWorklog(
          {
            taskId: args.input.taskId,
            startedAt: args.input.startedAt,
            endedAt: args.input.endedAt ?? null,
            durationMinutes: args.input.durationMinutes ?? null,
            note: args.input.note ?? null,
          },
          principal.id,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'worklog.created',
        targetType: 'worklog',
        targetId: log.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${log.taskId}; userId=${log.userId}; durationMinutes=${log.durationMinutes}; startedAt=${log.startedAt}`,
      })
      return log
    },
    updateWorklog: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          expectedVersion?: number | null
          startedAt?: string | null
          endedAt?: string | null
          durationMinutes?: number | null
          note?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const existing = await getWorklog(args.input.id)
      if (existing === null) {
        throw new GraphQLError('Worklog 不存在', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await requireVisibleTask(existing.taskId, context)
      if (!(await canManageWorklogForContext(context, existing.userId))) {
        throw new GraphQLError('无权修改他人的工时记录', { extensions: { code: 'FORBIDDEN' } })
      }
      let log
      try {
        log = await updateWorklog(args.input.id, {
          startedAt: args.input.startedAt ?? undefined,
          endedAt: args.input.endedAt ?? undefined,
          durationMinutes: args.input.durationMinutes ?? undefined,
          note: args.input.note,
          expectedVersion: args.input.expectedVersion ?? undefined,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'worklog.updated',
        targetType: 'worklog',
        targetId: log.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${log.taskId}; userId=${log.userId}; durationMinutes=${log.durationMinutes}; version=${log.version}`,
      })
      return log
    },
    deleteWorklog: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'TASKS_WRITE')
      const existing = await getWorklog(args.id)
      if (existing === null) {
        throw new GraphQLError('Worklog 不存在', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await requireVisibleTask(existing.taskId, context)
      if (!(await canManageWorklogForContext(context, existing.userId))) {
        throw new GraphQLError('无权删除他人的工时记录', { extensions: { code: 'FORBIDDEN' } })
      }
      try {
        await deleteWorklog(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'worklog.deleted',
        targetType: 'worklog',
        targetId: args.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${existing.taskId}; userId=${existing.userId}; durationMinutes=${existing.durationMinutes}`,
      })
      return true
    },
    startTimer: async (
      _parent: unknown,
      args: { input: { taskId: string; note?: string | null } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      await requireVisibleTask(args.input.taskId, context)
      let timer
      try {
        timer = await startTimer(
          { taskId: args.input.taskId, note: args.input.note ?? null },
          principal.id,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'worklog.timer_started',
        targetType: 'worklog_timer',
        targetId: timer.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${timer.taskId}; userId=${timer.userId}`,
      })
      return timer
    },
    stopTimer: async (
      _parent: unknown,
      args: { input?: { note?: string | null } | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const timer = await getActiveTimer(principal.id)
      if (timer === null) {
        throw new GraphQLError('没有进行中的计时器', { extensions: { code: 'BAD_USER_INPUT' } })
      }
      await requireVisibleTask(timer.taskId, context)
      let log
      try {
        log = await stopTimer(principal.id, args.input?.note ?? null)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'worklog.timer_stopped',
        targetType: 'worklog',
        targetId: log.id,
        workspaceId: context.workspaceId,
        detail: `taskId=${log.taskId}; userId=${log.userId}; durationMinutes=${log.durationMinutes}`,
      })
      return log
    },
    cancelTimer: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'TASKS_WRITE')
      const cancelled = await cancelTimer(principal.id)
      if (cancelled) {
        await appendAuditEvent({
          actor: auditActorFromContext(context),
          action: 'worklog.timer_cancelled',
          targetType: 'worklog_timer',
          targetId: principal.id,
          workspaceId: context.workspaceId,
          detail: `userId=${principal.id}`,
        })
      }
      return cancelled
    },
    runAutomation: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      try {
        const result = await runAutomation(args.id, { triggeredBy: 'manual', requireEnabled: false })
        await appendAuditEvent({
          actor: audit,
          action: 'automation.run',
          targetType: 'automation',
          targetId: args.id,
          workspaceId: context.workspaceId,
          detail: `runId=${result.runId}; role=${result.role}`,
        })
        if (!result.taskId.startsWith('project:')) {
          if (result.memo !== null) await publishActivityChange('MEMO_CREATED', result.taskId)
          if (result.submission !== null) {
            await publishActivityChange('SUBMISSION_CREATED', result.taskId)
          }
          if (result.review !== null) await publishActivityChange('REVIEW_CREATED', result.taskId)
        }
        return result
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
    },
    // —— Linear P1：批量更新任务 ——
    batchUpdateTasks: async (
      _parent: unknown,
      args: {
        input: {
          ids: string[]
          patch: {
            status?: string | null
            priority?: string | null
            assigneeId?: string | null
            projectId?: string | null
            proposalId?: string | null
            bucket?: string | null
            tags?: string[] | null
            addTags?: string[] | null
            removeTags?: string[] | null
            typeId?: string | null
            customFields?: Record<string, unknown> | null
            estimate?: string | null
          }
          expectedVersions?: Array<{ id: string; version: number }> | null
        }
      },
      context: GraphQLContext,
    ) => {
      const batchPrincipal = requirePrincipal(context, 'TASKS_WRITE')
      const ids = [...new Set(args.input.ids.map((id) => id.trim()).filter((id) => id.length > 0))]
      if (ids.length === 0) throw new GraphQLError('至少选择一个任务', { extensions: { code: 'BAD_USER_INPUT' } })
      if (ids.length > 100) throw new GraphQLError('单次批量操作最多 100 个任务', { extensions: { code: 'BAD_USER_INPUT' } })
      const expected = new Map(
        (args.input.expectedVersions ?? []).map((item) => [item.id, item.version]),
      )
      const updated: Task[] = []
      const failed: Array<{ id: string; error: string }> = []
      for (const id of ids) {
        try {
          const previous = await requireTaskCapability(id, context, 'write_task')
          const patch: TaskPatch = {}
          const inputPatch = args.input.patch
          if (inputPatch.status !== undefined && inputPatch.status !== null) {
            patch.status = inputPatch.status as Task['status']
          }
          if (inputPatch.priority !== undefined && inputPatch.priority !== null) {
            patch.priority = inputPatch.priority as Task['priority']
          }
          if (inputPatch.assigneeId !== undefined) patch.assigneeId = inputPatch.assigneeId
          if (inputPatch.projectId !== undefined && inputPatch.projectId !== null) {
            patch.projectId = inputPatch.projectId
          }
          if (inputPatch.proposalId !== undefined) patch.proposalId = inputPatch.proposalId
          if (inputPatch.bucket !== undefined && inputPatch.bucket !== null) {
            patch.bucket = inputPatch.bucket as Task['bucket']
          }
          if (inputPatch.tags !== undefined && inputPatch.tags !== null) {
            patch.tags = inputPatch.tags
          } else if (
            (inputPatch.addTags !== undefined && inputPatch.addTags !== null) ||
            (inputPatch.removeTags !== undefined && inputPatch.removeTags !== null)
          ) {
            const removeSet = new Set(
              (inputPatch.removeTags ?? []).map((tag) => tag.trim().toLowerCase()),
            )
            const nextTags = previous.tags.filter((tag) => !removeSet.has(tag.toLowerCase()))
            for (const rawTag of inputPatch.addTags ?? []) {
              const tag = rawTag.trim()
              if (tag.length === 0) continue
              if (!nextTags.some((item) => item.toLowerCase() === tag.toLowerCase())) nextTags.push(tag)
            }
            patch.tags = nextTags
          }
          if (inputPatch.typeId !== undefined) {
            patch.typeId = inputPatch.typeId
          }
          if (inputPatch.customFields !== undefined) {
            patch.customFields = normalizeTaskCustomFields(inputPatch.customFields ?? {})
          }
          if (inputPatch.estimate !== undefined) {
            patch.estimate = inputPatch.estimate
          }
          const batchNextProjectId =
            patch.projectId !== undefined ? patch.projectId : previous.projectId
          if (batchNextProjectId !== previous.projectId) {
            await requireProjectCapability(context, batchNextProjectId, 'write_task')
          }
          try {
            const typeFields = await resolveUpdatedTaskTypeFields({
              previous,
              nextProjectId: batchNextProjectId,
              patch,
            })
            if (typeFields.typeId !== undefined) patch.typeId = typeFields.typeId
            if (typeFields.customFields !== undefined) patch.customFields = typeFields.customFields
            const estimateFields = await resolveUpdatedTaskEstimate({
              previous,
              nextProjectId: batchNextProjectId,
              patch,
            })
            if (estimateFields.estimate !== undefined) patch.estimate = estimateFields.estimate
          } catch (cause) {
            throw toGraphQLError(cause, 'BAD_USER_INPUT')
          }
          const task = await updateTask(id, patch, {
            expectedVersion: expected.get(id),
            actor: transitionActorFor(context, batchPrincipal),
            reason: 'batch_update',
          })
          updated.push(task)
          await appendAuditEvent({
            actor: auditActorFromContext(context),
            action: 'task.batch_update',
            targetType: 'task',
            targetId: task.id,
            workspaceId: context.workspaceId,
            detail: `fields=${Object.keys(patch).join(',')}`,
          })
          if (previous.status !== task.status) {
            await emitTaskStatusChange({
              task,
              from: previous.status,
              to: task.status,
              reason: 'update',
              actor: {
                id: batchPrincipal.id,
                kind: context.actor.kind,
                name: context.actor.name || batchPrincipal.id,
              },
            }).catch(() => undefined)
            triggerTaskEventAutomationsSafe({
              type: 'status_changed',
              task,
              fromStatus: previous.status,
              toStatus: task.status,
              actorKind: context.actor.kind,
            })
          }
          if (previous.assigneeId !== task.assigneeId && task.assigneeId !== null) {
            triggerTaskEventAutomationsSafe({ type: 'assigned', task, actorKind: context.actor.kind })
          }
          const batchDelegateChanged =
            (previous.delegate?.kind ?? null) !== (task.delegate?.kind ?? null) ||
            (previous.delegate?.id ?? null) !== (task.delegate?.id ?? null)
          if (batchDelegateChanged && task.delegate !== null) {
            triggerTaskEventAutomationsSafe({
              type: 'assigned_to_agent',
              task,
              actorKind: context.actor.kind,
            })
          }
          await publishTaskChange('UPDATED', task)
        } catch (cause) {
          failed.push({ id, error: cause instanceof Error ? cause.message : String(cause) })
        }
      }
      await refreshLinksIndexSafe()
      return { updated, failed }
    },
    // —— Linear P1：Agent guidance / MCP connectors ——
    updateAgentGuidance: async (
      _parent: unknown,
      args: {
        input: {
          scope?: 'workspace' | 'project' | null
          projectId?: string | null
          body: string
          expectedVersion?: number | null
        }
      },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      if (args.input.scope === 'project' || (args.input.projectId !== undefined && args.input.projectId !== null)) {
        if (args.input.projectId === undefined || args.input.projectId === null) {
          throw new GraphQLError('项目级 Agent guidance 需要 projectId', { extensions: { code: 'BAD_USER_INPUT' } })
        }
        await requireVisibleProject(args.input.projectId, context)
      }
      let entry
      try {
        entry = await updateAgentGuidance({
          scope: args.input.scope ?? 'workspace',
          projectId: args.input.projectId ?? null,
          body: args.input.body,
          updatedBy: account.name || account.username,
          expectedVersion: args.input.expectedVersion ?? undefined,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'agent_guidance.updated',
        targetType: 'agent_guidance',
        targetId: entry.projectId ?? 'workspace',
        workspaceId: context.workspaceId,
        detail: `scope=${entry.scope}; version=${entry.version}; chars=${entry.body.length}`,
      })
      return entry
    },
    scanSensitiveData: async (
      _parent: unknown,
      args: { maxFindings?: number | null },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const result = await runSensitiveScan({ maxFindings: args.maxFindings ?? null })
      await appendAuditEvent({
        actor: audit,
        action: 'sensitive_scan.completed',
        targetType: 'sensitive_scan',
        targetId: context.workspaceId,
        workspaceId: context.workspaceId,
        detail: `scannedSources=${result.scannedSources}; scannedChars=${result.scannedChars}; findings=${result.findingCount}; durationMs=${result.durationMs}`,
      })
      return result
    },
    updateSensitiveScanAllowlist: async (
      _parent: unknown,
      args: { input: { ruleIds?: string[] | null; valueHashes?: string[] | null } },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const allowlist = await updateSensitiveScanAllowlist(args.input)
      await appendAuditEvent({
        actor: audit,
        action: 'sensitive_scan.allowlist_updated',
        targetType: 'sensitive_scan',
        targetId: context.workspaceId,
        workspaceId: context.workspaceId,
        detail: `ruleIds=${allowlist.ruleIds.length}; valueHashes=${allowlist.valueHashes.length}`,
      })
      return allowlist
    },
    createAuditForwarder: async (
      _parent: unknown,
      args: {
        input: { name: string; url: string; eventPrefixes?: string[] | null; enabled?: boolean | null }
      },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      let created
      try {
        created = await createAuditForwarder(args.input, account.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'audit_forwarder.created',
        targetType: 'audit_forwarder',
        targetId: created.forwarder.id,
        workspaceId: context.workspaceId,
        detail: `name=${created.forwarder.name}; url=${created.forwarder.url}; prefixes=${created.forwarder.eventPrefixes.join(',')}`,
      })
      return { forwarder: toAuditForwarderView(created.forwarder), secret: created.secret }
    },
    updateAuditForwarder: async (
      _parent: unknown,
      args: {
        input: {
          id: string
          name?: string | null
          url?: string | null
          eventPrefixes?: string[] | null
          enabled?: boolean | null
        }
      },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const { id, ...patch } = args.input
      let forwarder
      try {
        forwarder = await updateAuditForwarder(id, patch)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'audit_forwarder.updated',
        targetType: 'audit_forwarder',
        targetId: forwarder.id,
        workspaceId: context.workspaceId,
        detail: `name=${forwarder.name}; enabled=${forwarder.enabled}; prefixes=${forwarder.eventPrefixes.join(',')}`,
      })
      return toAuditForwarderView(forwarder)
    },
    deleteAuditForwarder: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let deleted
      try {
        deleted = await deleteAuditForwarder(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'audit_forwarder.deleted',
        targetType: 'audit_forwarder',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    updateNotificationPreferences: async (
      _parent: unknown,
      args: {
        input: {
          emailEnabled?: boolean | null
          emailAddress?: string | null
          digestMinutes?: number | null
          mutedKinds?: string[] | null
          quietHoursStart?: string | null
          quietHoursEnd?: string | null
        }
      },
      context: GraphQLContext,
    ) => {
      const user = requireUser(context)
      let preference
      try {
        preference = await updateNotificationPreference(user.id, args.input)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromUser(user),
        action: 'notification_preferences.updated',
        targetType: 'notification_preference',
        targetId: user.id,
        workspaceId: context.workspaceId,
        detail: `emailEnabled=${preference.emailEnabled}; digestMinutes=${preference.digestMinutes}; mutedKinds=${preference.mutedKinds.length}`,
      })
      return preference
    },
    createInitiative: async (
      _parent: unknown,
      args: { input: Parameters<typeof createInitiative>[0] },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      let initiative
      try {
        initiative = await createInitiative(args.input, account.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'initiative.created',
        targetType: 'initiative',
        targetId: initiative.id,
        workspaceId: context.workspaceId,
        detail: `title=${initiative.title}; projects=${initiative.projectIds.join(',') || '-'}; status=${initiative.status}`,
      })
      return initiative
    },
    updateInitiative: async (
      _parent: unknown,
      args: { input: Parameters<typeof updateInitiative>[1] & { id: string } },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const { id, ...patch } = args.input
      let initiative
      try {
        initiative = await updateInitiative(id, patch)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'initiative.updated',
        targetType: 'initiative',
        targetId: initiative.id,
        workspaceId: context.workspaceId,
        detail: `title=${initiative.title}; projects=${initiative.projectIds.join(',') || '-'}; version=${initiative.version}`,
      })
      return initiative
    },
    deleteInitiative: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let deleted
      try {
        deleted = await deleteInitiative(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'initiative.deleted',
        targetType: 'initiative',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    createMcpConnector: async (
      _parent: unknown,
      args: { input: Parameters<typeof createMcpConnector>[0] },
      context: GraphQLContext,
    ) => {
      const { account, audit } = await requireWorkspaceManagerAudit(context)
      let connector
      try {
        connector = await createMcpConnector(args.input, account.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'mcp_connector.created',
        targetType: 'mcp_connector',
        targetId: connector.id,
        workspaceId: context.workspaceId,
        detail: `name=${connector.name}; url=${connector.url}; enabled=${connector.enabled}`,
      })
      return connector
    },
    updateMcpConnector: async (
      _parent: unknown,
      args: { input: Parameters<typeof updateMcpConnector>[1] & { id: string } },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      const { id, ...patch } = args.input
      let connector
      try {
        connector = await updateMcpConnector(id, patch)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'mcp_connector.updated',
        targetType: 'mcp_connector',
        targetId: connector.id,
        workspaceId: context.workspaceId,
        detail: `name=${connector.name}; enabled=${connector.enabled}; version=${connector.version}`,
      })
      return connector
    },
    deleteMcpConnector: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const { audit } = await requireWorkspaceManagerAudit(context)
      let deleted: boolean
      try {
        deleted = await deleteMcpConnector(args.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: audit,
        action: 'mcp_connector.deleted',
        targetType: 'mcp_connector',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      return deleted
    },
    // —— Linear P1：Documents ——
    createDocument: async (
      _parent: unknown,
      args: { input: Parameters<typeof createDocument>[0] },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      await requireProjectCapability(context, args.input.projectId ?? null, 'write_project_content')
      let doc
      try {
        doc = await createDocument(args.input, principal.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'document.created',
        targetType: 'document',
        targetId: doc.id,
        workspaceId: context.workspaceId,
        detail: `scope=${doc.scope}; title=${doc.title}`,
      })
      emitWebhookEventSafe({
        event: 'document.created',
        projectId: doc.projectId,
        data: { document: doc, actor: webhookActorFromContext(context) },
      })
      return doc
    },
    updateDocument: async (
      _parent: unknown,
      args: { input: Parameters<typeof updateDocument>[1] & { id: string } },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const { id, ...patch } = args.input
      const existing = await getDocument(id)
      if (existing === null || !canViewDocument(existing, documentAccessFromContext(context))) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireProjectCapability(context, existing.projectId, 'write_project_content')
      let doc
      try {
        doc = await updateDocument(id, patch, principal.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'document.updated',
        targetType: 'document',
        targetId: doc.id,
        workspaceId: context.workspaceId,
        detail: `version=${doc.version}`,
      })
      emitWebhookEventSafe({
        event: 'document.updated',
        projectId: doc.projectId,
        previousAttributes: diffWebhookAttributes(existing, doc),
        data: { document: doc, actor: webhookActorFromContext(context) },
      })
      return doc
    },
    deleteDocument: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      requirePrincipal(context, 'WORKSPACE_WRITE')
      const existing = await getDocument(args.id)
      if (existing === null || !canViewDocument(existing, documentAccessFromContext(context))) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireProjectCapability(context, existing.projectId, 'write_project_content')
      const deleted = await deleteDocument(args.id)
      await refreshLinksIndexSafe()
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'document.deleted',
        targetType: 'document',
        targetId: args.id,
        workspaceId: context.workspaceId,
      })
      emitWebhookEventSafe({
        event: 'document.deleted',
        projectId: existing.projectId,
        data: { document: existing, actor: webhookActorFromContext(context) },
      })
      return deleted
    },
    addDocumentComment: async (
      _parent: unknown,
      args: { documentId: string; body: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const existing = await getDocument(args.documentId)
      if (existing === null || !canViewDocument(existing, documentAccessFromContext(context))) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireProjectCapability(context, existing.projectId, 'write_project_content')
      let doc
      try {
        doc = await addDocumentComment(args.documentId, {
          authorId: principal.id,
          authorName: context.user?.name ?? context.actor.name,
          body: args.body,
        })
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'document.commented',
        targetType: 'document',
        targetId: doc.id,
        workspaceId: context.workspaceId,
      })
      return doc
    },
    rotateDocumentShareToken: async (
      _parent: unknown,
      args: { id: string },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      const existing = await getDocument(args.id)
      if (existing === null || !canViewDocument(existing, documentAccessFromContext(context))) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireProjectCapability(context, existing.projectId, 'write_project_content')
      const doc = await rotateDocumentShareToken(args.id, principal.id)
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'document.share_token_rotated',
        targetType: 'document',
        targetId: doc.id,
        workspaceId: context.workspaceId,
      })
      return doc
    },
    restoreDocumentVersion: async (
      _parent: unknown,
      args: { documentId: string; version: number; expectedVersion?: number | null },
      context: GraphQLContext,
    ) => {
      const principal = requirePrincipal(context, 'WORKSPACE_WRITE')
      await ensureProjectAccess(context)
      const existing = await getDocument(args.documentId)
      if (existing === null || !canViewDocument(existing, documentAccessFromContext(context))) {
        throw new GraphQLError('文档不存在或无权访问', { extensions: { code: 'FORBIDDEN' } })
      }
      await requireProjectCapability(context, existing.projectId, 'write_project_content')
      let doc
      try {
        doc = await restoreDocumentVersion(
          args.documentId,
          args.version,
          principal.id,
          args.expectedVersion ?? null,
        )
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await refreshLinksIndexSafe()
      await appendAuditEvent({
        actor: auditActorForPrincipal(context, principal),
        action: 'document.version_restored',
        targetType: 'document',
        targetId: doc.id,
        workspaceId: context.workspaceId,
        projectId: doc.projectId,
        detail: `restoredFrom=v${args.version}; newVersion=v${doc.version}`,
      })
      emitWebhookEventSafe({
        event: 'document.updated',
        projectId: doc.projectId,
        previousAttributes: diffWebhookAttributes(existing, doc),
        data: { document: doc, actor: webhookActorFromContext(context) },
      })
      return doc
    },
    createDocumentPublicLink: async (
      _parent: unknown,
      args: { documentId: string },
      context: GraphQLContext,
    ) => {
      const existing = await getDocument(args.documentId)
      await requireDocumentPublicLinkManager(context, existing)
      let doc
      try {
        doc = await createDocumentPublicLink(args.documentId, context.user!.id)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      if (existing?.publicShareToken === null) {
        await appendAuditEvent({
          actor: auditActorFromContext(context),
          action: 'document.public_link_created',
          targetType: 'document',
          targetId: doc.id,
          workspaceId: context.workspaceId,
          projectId: doc.projectId,
          detail: `version=${doc.version}`,
        })
      }
      return doc
    },
    rotateDocumentPublicLink: async (
      _parent: unknown,
      args: { documentId: string },
      context: GraphQLContext,
    ) => {
      const existing = await getDocument(args.documentId)
      await requireDocumentPublicLinkManager(context, existing)
      let doc
      try {
        doc = await rotateDocumentPublicLink(args.documentId)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      await appendAuditEvent({
        actor: auditActorFromContext(context),
        action: 'document.public_link_rotated',
        targetType: 'document',
        targetId: doc.id,
        workspaceId: context.workspaceId,
        projectId: doc.projectId,
        detail: `version=${doc.version}`,
      })
      return doc
    },
    revokeDocumentPublicLink: async (
      _parent: unknown,
      args: { documentId: string },
      context: GraphQLContext,
    ) => {
      const existing = await getDocument(args.documentId)
      await requireDocumentPublicLinkManager(context, existing)
      let doc
      try {
        doc = await revokeDocumentPublicLink(args.documentId)
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
      if (existing?.publicShareToken !== null && existing?.publicShareToken !== undefined) {
        await appendAuditEvent({
          actor: auditActorFromContext(context),
          action: 'document.public_link_revoked',
          targetType: 'document',
          targetId: doc.id,
          workspaceId: context.workspaceId,
          projectId: doc.projectId,
          detail: `version=${doc.version}`,
        })
      }
      return doc
    },
    // —— RAG 知识检索（LightRAG）——
    ragSync: async (
      _parent: unknown,
      args: { force?: boolean | null },
      context: GraphQLContext,
    ) => {
      // Human 仅工作区所有者 / 管理员可触发（会调用外部 LLM 产生成本）；Agent Token 需 WORKSPACE_WRITE。
      if (context.user !== null) {
        await requireWorkspaceManager(context)
      } else {
        requirePrincipal(context, 'WORKSPACE_WRITE')
      }
      try {
        const result = await syncRagIndex({ force: args.force === true })
        await appendAuditEvent({
          actor: auditActorFromContext(context),
          action: 'rag.synced',
          targetType: 'rag',
          targetId: context.workspaceId,
          workspaceId: context.workspaceId,
          detail: `total=${result.total}; queued=${result.queued}; removed=${result.removed}; force=${args.force === true}`,
        })
        return result
      } catch (cause) {
        throw toGraphQLError(cause, 'BAD_USER_INPUT')
      }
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
                ...durableEventToAgentRunEvent(event),
                type: event.type as AgentRunEventPayload['type'],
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
        activityType: payload.activityType,
        message: payload.message,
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
    taskCommentChanged: {
      subscribe: (
        _parent: unknown,
        args: { taskId?: string | null },
        context: GraphQLContext,
      ) => {
        requirePrincipal(context, 'ACTIVITY_READ')
        const source = subscribe<TaskCommentChangePayload>(TASK_COMMENT_CHANGED)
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
      resolve: (payload: TaskCommentChangePayload) => ({
        type: payload.type,
        taskId: payload.taskId,
        comment: payload.comment,
        at: payload.at,
      }),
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
    inboxChanged: {
      subscribe: (_parent: unknown, _args: unknown, context: GraphQLContext) => {
        const user = requireUser(context)
        const source = subscribe<InboxChangePayload>(INBOX_CHANGED)
        return filterAsyncIterable(
          source,
          (payload) =>
            payload.workspaceId === context.workspaceId && payload.userId === user.id,
        )
      },
      resolve: (payload: InboxChangePayload) => ({
        type: payload.type,
        userId: payload.userId,
        notification: payload.notification,
        unreadCount: payload.unreadCount,
        at: payload.at,
      }),
    },
  },
}
